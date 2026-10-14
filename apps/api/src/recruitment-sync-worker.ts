import { createHash } from 'node:crypto';
import type { Pool } from 'pg';

type DeliveryJob = {
  id: string;
  source_batch_id: string;
  request_payload: Record<string, unknown>;
  attempts: number;
};
type WithdrawalJob = {
  id: string;
  source_operation_id: string;
  source_question_id: string;
  scope: 'QUESTION' | 'REVISION';
  source_revision_id: string | null;
  reason: string;
  attempts: number;
};

const lockClass = 1_273_478_503;
const lockObject = 82_222;
const maxAttempts = 10;

export function recruitmentIntegrationConfigured() {
  return Boolean(
    process.env.RECRUITMENT_API_BASE_URL && process.env.RECRUITMENT_API_TOKEN,
  );
}

export function recruitmentIntegrationEnabled() {
  return process.env.RECRUITMENT_INTEGRATION_ENABLED === 'true';
}

export async function processRecruitmentSyncJobs(
  pool: Pool,
  maxJobs = 5,
): Promise<{ processed: number; lockAcquired: boolean }> {
  if (!recruitmentIntegrationEnabled() || !recruitmentIntegrationConfigured())
    return { processed: 0, lockAcquired: false };
  const lockClient = await pool.connect();
  let acquired = false;
  try {
    const lock = await lockClient.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1, $2) AS acquired',
      [lockClass, lockObject],
    );
    acquired = Boolean(lock.rows[0]?.acquired);
    if (!acquired) return { processed: 0, lockAcquired: false };
    let processed = 0;
    while (processed < maxJobs) {
      const kind = await nextRecruitmentJobKind(pool);
      if (!kind) break;
      const didWork =
        kind === 'BATCH'
          ? await processOneBatch(pool)
          : await processOneWithdrawal(pool);
      if (!didWork) break;
      processed += 1;
    }
    return { processed, lockAcquired: true };
  } finally {
    if (acquired) {
      try {
        await lockClient.query('SELECT pg_advisory_unlock($1, $2)', [lockClass, lockObject]);
      } finally {
        lockClient.release();
      }
    } else lockClient.release();
  }
}

export function startRecruitmentSyncWorker(
  pool: Pool,
  onError: (message: string) => void,
): () => Promise<void> {
  let stopping = false;
  let running = false;
  const tick = async () => {
    if (
      stopping ||
      running ||
      !recruitmentIntegrationEnabled() ||
      !recruitmentIntegrationConfigured()
    ) return;
    running = true;
    try {
      await processRecruitmentSyncJobs(pool, 1);
    } catch {
      onError('Recruitment sync worker cycle failed.');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 5_000);
  timer.unref();
  void tick();
  return async () => {
    stopping = true;
    clearInterval(timer);
    while (running) await new Promise((resolve) => setTimeout(resolve, 20));
  };
}

async function nextRecruitmentJobKind(
  pool: Pool,
): Promise<'BATCH' | 'WITHDRAWAL' | null> {
  const result = await pool.query<{ kind: 'BATCH' | 'WITHDRAWAL' }>(
    `SELECT kind FROM (
       SELECT 'BATCH'::text AS kind, created_at FROM recruitment_sync_jobs
       WHERE status IN ('QUEUED', 'SENDING') AND next_attempt_at <= now()
         AND (status = 'QUEUED' OR updated_at < now() - interval '2 minutes')
       UNION ALL
       SELECT 'WITHDRAWAL'::text AS kind, created_at FROM recruitment_withdrawal_jobs
       WHERE status IN ('QUEUED', 'SENDING') AND next_attempt_at <= now()
         AND (status = 'QUEUED' OR updated_at < now() - interval '2 minutes')
     ) AS pending ORDER BY created_at, kind LIMIT 1`,
  );
  return result.rows[0]?.kind ?? null;
}

async function processOneBatch(pool: Pool): Promise<boolean> {
  const job = await claim<DeliveryJob>(pool, `
    SELECT id, source_batch_id, request_payload, attempts
    FROM recruitment_sync_jobs
    WHERE status IN ('QUEUED', 'SENDING') AND next_attempt_at <= now()
      AND (status = 'QUEUED' OR updated_at < now() - interval '2 minutes')
    ORDER BY created_at
    FOR UPDATE SKIP LOCKED LIMIT 1`,
    (client, id) => client.query(
      `UPDATE recruitment_sync_jobs SET status = 'SENDING', attempts = attempts + 1,
         updated_at = now(), next_attempt_at = now() + interval '2 minutes' WHERE id = $1`, [id]),
  );
  if (!job) return false;
  try {
    const response = await sendRequest(
      '/api/integrations/questiondesk/v1/import-batches/',
      job.request_payload,
      job.source_batch_id,
    );
    if (!response.ok) {
      const code = response.status === 409 ? 'IDEMPOTENCY_CONFLICT' : `HTTP_${response.status}`;
      await failOrRetry(pool, 'recruitment_sync_jobs', job.id, job.attempts + 1, code, response.status >= 500 || response.status === 429);
      return true;
    }
    const receipt = await response.json() as {
      source_batch_id?: string;
      status?: string;
      results?: Array<{
        item_index: number;
        status: 'STAGED' | 'ALREADY_STAGED' | 'REJECTED';
        item_id?: string;
        error?: { code?: string; field?: string };
      }>;
    };
    const results = Array.isArray(receipt.results) ? receipt.results : [];
    const expected = Number((job.request_payload.items as unknown[] | undefined)?.length ?? 0);
    const validResults = results.length === expected
      && new Set(results.map((item) => item.item_index)).size === expected
      && results.every((item) => item.item_index >= 0 && item.item_index < expected);
    if (receipt.source_batch_id !== job.source_batch_id || !validResults) {
      await failOrRetry(pool, 'recruitment_sync_jobs', job.id, job.attempts + 1, 'INVALID_RECEIPT', true);
      return true;
    }
    const client = await pool.connect();
    await client.query('BEGIN');
    try {
      for (const result of results) {
        await client.query(
          `UPDATE recruitment_sync_items SET status = $3, target_item_id = $4,
             error_code = $5, error_detail = $6, updated_at = now()
           WHERE job_id = $1 AND item_index = $2`,
          [job.id, result.item_index, result.status, result.item_id ?? null,
            result.error?.code ?? null, result.error?.field ?? null],
        );
      }
      const rejected = results.filter((result) => result.status === 'REJECTED').length;
      const status = rejected === expected ? 'REJECTED' : rejected ? 'PARTIAL' : 'STAGED';
      await client.query(
        `UPDATE recruitment_sync_jobs SET status = $2, response_payload = $3::jsonb,
           last_error_code = NULL, last_error_detail = NULL, updated_at = now() WHERE id = $1`,
        [job.id, status, JSON.stringify(receipt)],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch {
    await failOrRetry(pool, 'recruitment_sync_jobs', job.id, job.attempts + 1, 'DELIVERY_FAILED', true);
  }
  return true;
}

async function processOneWithdrawal(pool: Pool): Promise<boolean> {
  const job = await claim<WithdrawalJob>(pool, `
    SELECT id, source_operation_id, source_question_id, scope, source_revision_id, reason, attempts
    FROM recruitment_withdrawal_jobs
    WHERE status IN ('QUEUED', 'SENDING') AND next_attempt_at <= now()
      AND (status = 'QUEUED' OR updated_at < now() - interval '2 minutes')
    ORDER BY created_at
    FOR UPDATE SKIP LOCKED LIMIT 1`,
    (client, id) => client.query(
      `UPDATE recruitment_withdrawal_jobs SET status = 'SENDING', attempts = attempts + 1,
         updated_at = now(), next_attempt_at = now() + interval '2 minutes' WHERE id = $1`, [id]),
  );
  if (!job) return false;
  const payload = {
    source_operation_id: job.source_operation_id,
    source_question_id: job.source_question_id,
    scope: job.scope,
    source_revision_id: job.source_revision_id,
    reason: job.reason,
  };
  try {
    const response = await sendRequest(
      `/api/integrations/questiondesk/v1/questions/${job.source_question_id}/withdraw/`,
      payload,
      job.source_operation_id,
    );
    if (!response.ok) {
      await failOrRetry(pool, 'recruitment_withdrawal_jobs', job.id, job.attempts + 1,
        `HTTP_${response.status}`, response.status >= 500 || response.status === 429);
      return true;
    }
    const receipt = await response.json();
    if ((receipt as { source_operation_id?: string }).source_operation_id !== job.source_operation_id) {
      await failOrRetry(pool, 'recruitment_withdrawal_jobs', job.id, job.attempts + 1, 'INVALID_RECEIPT', true);
      return true;
    }
    await pool.query(
      `UPDATE recruitment_withdrawal_jobs SET status = 'SENT', response_payload = $2::jsonb,
         last_error_code = NULL, last_error_detail = NULL, updated_at = now() WHERE id = $1`,
      [job.id, JSON.stringify(receipt)],
    );
  } catch {
    await failOrRetry(pool, 'recruitment_withdrawal_jobs', job.id, job.attempts + 1, 'DELIVERY_FAILED', true);
  }
  return true;
}

async function claim<T extends { id: string }>(
  pool: Pool,
  selectSql: string,
  markSending: (client: import('pg').PoolClient, id: string) => Promise<unknown>,
): Promise<T | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const selected = await client.query<T>(selectSql);
    const row = selected.rows[0];
    if (!row) {
      await client.query('COMMIT');
      return null;
    }
    await markSending(client, row.id);
    await client.query('COMMIT');
    return row;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function sendRequest(path: string, body: unknown, idempotencyKey: string) {
  const baseUrl = process.env.RECRUITMENT_API_BASE_URL;
  const token = process.env.RECRUITMENT_API_TOKEN;
  if (!baseUrl || !token || !recruitmentIntegrationEnabled())
    throw new Error('Recruitment API integration is not configured.');
  const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  if (url.protocol !== 'https:' && process.env.NODE_ENV === 'production')
    throw new Error('Recruitment API URL must use HTTPS.');
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(1_000, Number(process.env.RECRUITMENT_API_TIMEOUT_MS ?? 20_000)),
  );
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': idempotencyKey,
      },
      body: canonicalJson(body),
      signal: controller.signal,
    });
    return response;
  } finally {
    clearTimeout(timer);
  }
}

async function failOrRetry(
  pool: Pool,
  table: 'recruitment_sync_jobs' | 'recruitment_withdrawal_jobs',
  id: string,
  attempts: number,
  code: string,
  retryable: boolean,
) {
  const terminal = !retryable || attempts >= maxAttempts;
  const backoff = Math.min(60, 2 ** Math.min(attempts, 6));
  await pool.query(
    `UPDATE ${table} SET status = $2, last_error_code = $3,
       last_error_detail = $4, next_attempt_at = now() + ($5 * interval '1 minute'), updated_at = now()
     WHERE id = $1`,
    [id, terminal ? 'FAILED' : 'QUEUED', code, `Recruitment API delivery failed (${code}).`, backoff],
  );
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

export function payloadDigest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}
