import { createSign } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { recruitmentMcqSheets, type RecruitmentMcqExport } from '@gdg/shared';

type JsonObject = Record<string, unknown>;
type ServiceAccount = {
  client_email: string;
  private_key: string;
  token_uri?: string;
};
type Integration = {
  id: string;
  spreadsheet_id: string;
  round0_tab: string;
  round1_tab: string;
  export_answer_keys: boolean | null;
  export_explanations: boolean | null;
  export_attachment_urls: boolean | null;
};
type OutboxEvent = {
  id: string;
  event_type: string;
  aggregate_id: string;
  payload: { questionId?: string; revisionId?: string; round?: 'R0' | 'R1' };
};

const lockClass = 1_273_478_503;
const lockObject = 82_221;
const headers = [
  'question_id',
  'revision_id',
  'round',
  'subdomain',
  'question_type',
  'title',
  'prompt_markdown',
  'difficulty',
  'duration_seconds',
  'tags',
  'candidate_image_urls',
  'option_1_text',
  'option_2_text',
  'option_3_text',
  'option_4_text',
  'answer_mode',
  'correct_option_ids',
  'correct_answer',
  'explanation',
  'language',
  'constraints',
  'sample_input',
  'sample_output',
  'code_block_language',
  'code_block',
];

export async function testSheetsConnection(
  spreadsheetId: string,
  tabs: string[],
): Promise<void> {
  const metadata = await sheetsRequest<{
    sheets?: Array<{ properties?: { title?: string } }>;
  }>(spreadsheetId, '?fields=sheets.properties(title)', 'GET');
  const available = new Set(
    metadata.sheets
      ?.map((sheet) => sheet.properties?.title)
      .filter((title): title is string => Boolean(title)) ?? [],
  );
  const missing = tabs.filter((tab) => !available.has(tab));
  if (missing.length)
    throw new Error(
      `Google spreadsheet is missing configured tab(s): ${missing.join(', ')}`,
    );
}

export async function syncRecruitmentWorkbook(
  spreadsheetId: string,
  data: RecruitmentMcqExport,
): Promise<{ syncedSheets: number; questions: number }> {
  const sourceSheets = recruitmentMcqSheets(data);
  const metadata = await sheetsRequest<{
    sheets?: Array<{ properties?: { title?: string; sheetId?: number; gridProperties?: { rowCount?: number } } }>;
  }>(spreadsheetId, '?fields=sheets.properties(title,sheetId,gridProperties(rowCount))', 'GET');
  const existing = new Map(
    (metadata.sheets ?? []).map((sheet) => [sheet.properties?.title ?? '', sheet.properties]),
  );
  const missing = sourceSheets.filter((sheet) => !existing.has(sheet.name));
  if (missing.length) {
    await sheetsRequest(spreadsheetId, ':batchUpdate', 'POST', {
      requests: missing.map((sheet) => ({ addSheet: { properties: { title: sheet.name } } })),
    });
  }

  const tabs = ['Domains', 'Subdomains', 'Tests', 'Questions', 'Options'];
  const oldValues = await Promise.all(tabs.map(async (tab) => {
    const result = await sheetsRequest<{ values?: Array<Array<string | number | boolean>> }>(
      spreadsheetId,
      `/values/${encodeURIComponent(`${quoteTab(tab)}!A:Z`)}`,
      'GET',
    );
    return result.values ?? [];
  }));
  const oldByTab = new Map(tabs.map((tab, index) => [tab, oldValues[index] ?? []]));
  const rowsByTab = new Map(sourceSheets.map((sheet) => [sheet.name, sheet.rows]));
  preserveMappedValues(rowsByTab.get('Domains')!, oldByTab.get('Domains')!, 0, [1]);
  preserveMappedValues(rowsByTab.get('Subdomains')!, oldByTab.get('Subdomains')!, 0, [1]);
  preserveMappedValues(rowsByTab.get('Tests')!, oldByTab.get('Tests')!, 0, [1, 9, 10, 11, 12, 13]);
  preserveMappedValues(rowsByTab.get('Questions')!, oldByTab.get('Questions')!, 0, [2]);

  const writes = sourceSheets.map((sheet) => ({
    range: `${quoteTab(sheet.name)}!A1`,
    values: rowsByTab.get(sheet.name)!,
  }));
  await sheetsRequest(spreadsheetId, '/values:batchUpdate', 'POST', {
    valueInputOption: 'RAW',
    data: writes,
  });

  const clears = sourceSheets.flatMap((sheet) => {
    const oldRowCount = oldByTab.get(sheet.name)?.length ?? 0;
    const firstExtraRow = sheet.rows.length + 1;
    return oldRowCount >= firstExtraRow
      ? [`${quoteTab(sheet.name)}!A${firstExtraRow}:Z${oldRowCount}`]
      : [];
  });
  if (clears.length)
    await sheetsRequest(spreadsheetId, '/values:batchClear', 'POST', { ranges: clears });
  return { syncedSheets: sourceSheets.length, questions: data.questions.length };
}

function preserveMappedValues(
  freshRows: Array<Array<string | number | boolean>>,
  oldRows: Array<Array<string | number | boolean>>,
  keyColumn: number,
  preservedColumns: number[],
): void {
  const oldByKey = new Map(oldRows.slice(1).map((row) => [String(row[keyColumn] ?? ''), row]));
  for (const row of freshRows.slice(1)) {
    const old = oldByKey.get(String(row[keyColumn] ?? ''));
    if (!old) continue;
    for (const column of preservedColumns)
      if (old[column] !== undefined && old[column] !== '') row[column] = old[column]!;
  }
}

export function startSheetsSyncWorker(
  pool: Pool,
  onError: (message: string) => void,
): () => Promise<void> {
  let stopping = false;
  let running = false;
  let lockClient: PoolClient | null = null;

  const tick = async () => {
    if (stopping || running) return;
    running = true;
    try {
      if (!lockClient) {
        const candidate = await pool.connect();
        const lock = await candidate.query<{ acquired: boolean }>(
          'SELECT pg_try_advisory_lock($1, $2) AS acquired',
          [lockClass, lockObject],
        );
        if (!lock.rows[0]?.acquired) candidate.release();
        else lockClient = candidate;
      }
      if (lockClient) {
        await processOneOutbox(pool);
        await processOneJob(pool);
      }
    } catch (error) {
      onError(`Sheets worker cycle failed: ${safeError(error)}`);
      if (lockClient) {
        lockClient.release(true);
        lockClient = null;
      }
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, 4_000);
  timer.unref();
  void tick();
  return async () => {
    stopping = true;
    clearInterval(timer);
    while (running) await new Promise((resolve) => setTimeout(resolve, 20));
    if (lockClient) {
      try {
        await lockClient.query('SELECT pg_advisory_unlock($1, $2)', [
          lockClass,
          lockObject,
        ]);
      } finally {
        lockClient.release();
        lockClient = null;
      }
    }
  };
}

export async function processSheetsSyncCycle(pool: Pool): Promise<boolean> {
  const client = await pool.connect();
  let lockAcquired = false;
  try {
    const lock = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1, $2) AS acquired',
      [lockClass, lockObject],
    );
    lockAcquired = Boolean(lock.rows[0]?.acquired);
    if (!lockAcquired) return false;
    await processOneOutbox(pool);
    await processOneJob(pool);
    return true;
  } finally {
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1, $2)', [
          lockClass,
          lockObject,
        ]);
      } finally {
        client.release();
      }
    } else {
      client.release();
    }
  }
}

async function processOneOutbox(pool: Pool): Promise<void> {
  const event = await withTransaction(pool, async (client) => {
    const result = await client.query<OutboxEvent>(
      `SELECT id, event_type, aggregate_id, payload FROM outbox_events
       WHERE processed_at IS NULL AND available_at <= now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`,
    );
    const row = result.rows[0];
    if (!row) return null;
    await client.query(
      `UPDATE outbox_events SET attempts = attempts + 1, available_at = now() + interval '1 minute' WHERE id = $1`,
      [row.id],
    );
    return row;
  });
  if (!event) return;

  try {
    if (event.event_type === 'QUESTION_UNPUBLISHED') {
      const integration = await getIntegration(pool);
      if (!integration?.enabled) {
        await pool.query(
          `UPDATE outbox_events SET available_at = now() + interval '5 minutes' WHERE id = $1`,
          [event.id],
        );
        return;
      }
      await removePublishedRow(integration, event);
    } else if (event.event_type === 'QUESTION_APPROVED') {
      const integration = await getIntegration(pool);
      if (!integration?.enabled) {
        await pool.query(
          `UPDATE outbox_events SET available_at = now() + interval '5 minutes' WHERE id = $1`,
          [event.id],
        );
        return;
      }
      if (event.payload.questionId && event.payload.revisionId) {
        await pool.query(
          `INSERT INTO sheet_sync_jobs (integration_id, question_id, revision_id)
           VALUES ($1, $2, $3) ON CONFLICT (integration_id, question_id, revision_id) DO NOTHING`,
          [integration.id, event.payload.questionId, event.payload.revisionId],
        );
      }
    }
    await pool.query(
      'UPDATE outbox_events SET processed_at = now(), last_error = NULL WHERE id = $1',
      [event.id],
    );
  } catch (error) {
    const delay = Math.min(60, 2 ** Math.min(5, 1));
    await pool.query(
      `UPDATE outbox_events SET last_error = $2, available_at = now() + ($3 * interval '1 minute') WHERE id = $1`,
      [event.id, safeError(error), delay],
    );
  }
}

async function processOneJob(pool: Pool): Promise<void> {
  const job = await withTransaction(pool, async (client) => {
    const result = await client.query<{
      id: string;
      attempts: number;
      integration_id: string;
      question_id: string;
      revision_id: string;
      spreadsheet_id: string;
      round0_tab: string;
      round1_tab: string;
      export_answer_keys: boolean | null;
      export_explanations: boolean | null;
      export_attachment_urls: boolean | null;
    }>(
      `SELECT j.id, j.attempts, j.integration_id, j.question_id, j.revision_id,
         i.spreadsheet_id, i.round0_tab, i.round1_tab, i.export_answer_keys, i.export_explanations, i.export_attachment_urls
       FROM sheet_sync_jobs j JOIN sheet_integrations i ON i.id = j.integration_id
       WHERE i.enabled AND j.status IN ('PENDING', 'SYNCING') AND j.next_attempt_at <= now()
       ORDER BY j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 1`,
    );
    const row = result.rows[0];
    if (!row) return null;
    await client.query(
      `UPDATE sheet_sync_jobs SET status = 'SYNCING', attempts = attempts + 1, next_attempt_at = now() + interval '2 minutes' WHERE id = $1`,
      [row.id],
    );
    return row;
  });
  if (!job) return;

  const integration: Integration = {
    id: job.integration_id,
    spreadsheet_id: job.spreadsheet_id,
    round0_tab: job.round0_tab,
    round1_tab: job.round1_tab,
    export_answer_keys: job.export_answer_keys,
    export_explanations: job.export_explanations,
    export_attachment_urls: job.export_attachment_urls,
  };
  try {
    const exported = await loadApprovedQuestion(
      pool,
      job.question_id,
      job.revision_id,
      integration,
    );
    if (!exported) {
      await pool.query(
        `UPDATE sheet_sync_jobs SET status = 'FAILED', last_error = 'Revision is no longer the current approved revision', next_attempt_at = now() WHERE id = $1`,
        [job.id],
      );
      return;
    }
    const result = await upsertRow(
      integration,
      exported.round,
      exported.questionId,
      exported.revisionId,
      exported.row,
    );
    await pool.query(
      `UPDATE sheet_sync_jobs SET status = 'SYNCED', remote_row_key = $2, synced_at = now(), last_error = NULL WHERE id = $1`,
      [job.id, result.rowNumber ? String(result.rowNumber) : null],
    );
  } catch (error) {
    const failed = job.attempts + 1 >= 5;
    const delayMinutes = Math.min(60, 2 ** Math.min(job.attempts, 5));
    await pool.query(
      `UPDATE sheet_sync_jobs SET status = $2::sheet_job_status, last_error = $3, next_attempt_at = now() + ($4 * interval '1 minute') WHERE id = $1`,
      [job.id, failed ? 'FAILED' : 'PENDING', safeError(error), delayMinutes],
    );
  }
}

async function loadApprovedQuestion(
  pool: Pool,
  questionId: string,
  revisionId: string,
  integration: Integration,
) {
  const result = await pool.query<{
    question_id: string;
    revision_id: string;
    round: 'R0' | 'R1';
    subdomain: string | null;
    type: string;
    candidate_payload: JsonObject;
    private_payload: JsonObject;
    difficulty: string;
    tags: string[];
  }>(
    `SELECT q.id AS question_id, r.id AS revision_id, rd.code AS round, sd.name AS subdomain, q.type,
       r.candidate_payload, r.private_payload, r.difficulty, r.tags
     FROM questions q JOIN rounds rd ON rd.id = q.round_id JOIN question_revisions r ON r.id = q.published_revision_id
     LEFT JOIN subdomains sd ON sd.id = q.subdomain_id
     WHERE q.id = $1 AND r.id = $2 AND q.published_revision_id = r.id AND q.deleted_at IS NULL`,
    [questionId, revisionId],
  );
  const record = result.rows[0];
  if (!record) return null;
  const candidate = record.candidate_payload;
  const privateData = record.private_payload;
  const options = Array.isArray(candidate.options)
    ? (candidate.options as JsonObject[])
    : [];
  const images = [candidate.image, ...options.map((option) => option.image)]
    .filter(
      (image): image is JsonObject =>
        isObject(image) && typeof image.url === 'string',
    )
    .map((image) => image.url as string);
  const correctIds = Array.isArray(privateData.correctOptionIds)
    ? privateData.correctOptionIds.filter(
        (value): value is string => typeof value === 'string',
      )
    : typeof privateData.correctOptionId === 'string'
      ? [privateData.correctOptionId]
      : [];
  const correctOptions = options.filter(
    (option) => typeof option.id === 'string' && correctIds.includes(option.id),
  );
  const codeBlock = isObject(candidate.codeBlock) ? candidate.codeBlock : {};
  const row = [
    record.question_id,
    record.revision_id,
    record.round,
    record.subdomain ?? '',
    record.type,
    string(candidate.title),
    string(candidate.prompt),
    record.difficulty,
    string(candidate.durationSeconds),
    record.tags.join(', '),
    integration.export_attachment_urls ? images.join('\n') : '',
    ...[0, 1, 2, 3].map((index) => string(options[index]?.text)),
    integration.export_answer_keys ? string(candidate.answerMode) : '',
    integration.export_answer_keys ? correctIds.join(', ') : '',
    integration.export_answer_keys
      ? correctOptions.map((option) => string(option.text)).join('; ')
      : '',
    integration.export_explanations ? string(privateData.explanation) : '',
    string(candidate.language),
    string(candidate.constraints),
    string(candidate.sampleInput),
    string(candidate.sampleOutput),
    string(codeBlock.language),
    string(codeBlock.code),
  ];
  return {
    questionId: record.question_id,
    revisionId: record.revision_id,
    round: record.round,
    row,
  };
}

export async function upsertRow(
  integration: Integration,
  round: 'R0' | 'R1',
  questionId: string,
  revisionId: string,
  row: string[],
) {
  const tab = round === 'R0' ? integration.round0_tab : integration.round1_tab;
  const range = `${quoteTab(tab)}!A:Z`;
  const sheetId = await ensureHeaders(integration, tab);
  const data = await sheetsRequest<{ values?: string[][] }>(
    integration.spreadsheet_id,
    `/values/${encodeURIComponent(range)}`,
    'GET',
  );
  const values = data.values ?? [];
  const index = values.findIndex((existing) => existing[0] === questionId);
  if (index >= 1) {
    const rowNumber = index + 1;
    await sheetsRequest(
      integration.spreadsheet_id,
      `/values/${encodeURIComponent(`${quoteTab(tab)}!A${rowNumber}:Y${rowNumber}`)}?valueInputOption=RAW`,
      'PUT',
      { values: [row] },
    );
    return { rowNumber };
  }
  const appended = await sheetsRequest<{ updates?: { updatedRange?: string } }>(
    integration.spreadsheet_id,
    `/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    'POST',
    { values: [row] },
  );
  const match = appended.updates?.updatedRange?.match(/![A-Z]+(\d+):/);
  void revisionId;
  return { rowNumber: match ? Number(match[1]) : null };
}

async function ensureHeaders(
  integration: Integration,
  tab: string,
): Promise<number> {
  const metadata = await sheetsRequest<{
    sheets?: Array<{ properties?: { title?: string; sheetId?: number } }>;
  }>(
    integration.spreadsheet_id,
    '?fields=sheets.properties(sheetId,title)',
    'GET',
  );
  const sheetId = metadata.sheets?.find(
    (sheet) => sheet.properties?.title === tab,
  )?.properties?.sheetId;
  if (sheetId === undefined)
    throw new Error(`Configured Google Sheet tab not found: ${tab}`);
  const range = `${quoteTab(tab)}!A1:Y1`;
  const current = await sheetsRequest<{ values?: string[][] }>(
    integration.spreadsheet_id,
    `/values/${encodeURIComponent(range)}`,
    'GET',
  );
  if (current.values?.[0]?.[0] !== 'question_id') {
    await sheetsRequest(
      integration.spreadsheet_id,
      `/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      'PUT',
      { values: [headers] },
    );
  }
  return sheetId;
}

async function removePublishedRow(
  integration: Integration,
  event: OutboxEvent,
): Promise<void> {
  if (!event.payload.questionId || !event.payload.revisionId) return;
  const result = await fetchApprovedQuestionIdentifiers(integration, event);
  if (!result) return;
  const { tab, sheetId, rowNumber } = result;
  await sheetsRequest(integration.spreadsheet_id, ':batchUpdate', 'POST', {
    requests: [
      {
        deleteDimension: {
          range: {
            sheetId,
            dimension: 'ROWS',
            startIndex: rowNumber - 1,
            endIndex: rowNumber,
          },
        },
      },
    ],
  });
  void tab;
}

async function fetchApprovedQuestionIdentifiers(
  integration: Integration,
  event: OutboxEvent,
) {
  const idResult = await withQuestionRound(event);
  if (!idResult) return null;
  const tab =
    idResult.round === 'R0' ? integration.round0_tab : integration.round1_tab;
  const sheetId = await ensureHeaders(integration, tab);
  const result = await sheetsRequest<{ values?: string[][] }>(
    integration.spreadsheet_id,
    `/values/${encodeURIComponent(`${quoteTab(tab)}!A:B`)}`,
    'GET',
  );
  const index = (result.values ?? []).findIndex(
    (row) =>
      row[0] === event.payload.questionId &&
      row[1] === event.payload.revisionId,
  );
  return index < 1 ? null : { tab, sheetId, rowNumber: index + 1 };
}

async function withQuestionRound(
  event: OutboxEvent,
): Promise<{ round: 'R0' | 'R1' } | null> {
  return event.payload.round ? { round: event.payload.round } : null;
}

async function getIntegration(
  pool: Pool,
): Promise<(Integration & { enabled: boolean }) | null> {
  const result = await pool.query<Integration & { enabled: boolean }>(
    `SELECT id, spreadsheet_id, round0_tab, round1_tab, export_answer_keys, export_explanations, export_attachment_urls, enabled
     FROM sheet_integrations ORDER BY updated_at DESC LIMIT 1`,
  );
  return result.rows[0] ?? null;
}

let cachedToken: { value: string; expiresAt: number } | null = null;
async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000)
    return cachedToken.value;
  const account = parseServiceAccount();
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: string) => Buffer.from(value).toString('base64url');
  const unsigned = `${encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${encode(
    JSON.stringify({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: account.token_uri ?? 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  )}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const assertion = `${unsigned}.${signer.sign(account.private_key).toString('base64url')}`;
  const tokenResponse = await fetch(
    account.token_uri ?? 'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(20_000),
    },
  );
  const payload = (await tokenResponse.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!tokenResponse.ok || !payload.access_token)
    throw new Error(
      `Google token request failed (${tokenResponse.status}${payload.error ? `, ${payload.error}` : ''}${payload.error_description ? `: ${payload.error_description}` : ''})`,
    );
  cachedToken = {
    value: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
  };
  return cachedToken.value;
}

async function sheetsRequest<T>(
  spreadsheetId: string,
  path: string,
  method: string,
  body?: unknown,
): Promise<T> {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await accessToken()}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => undefined)) as
      | {
          error?: {
            message?: string;
            errors?: Array<{ reason?: string }>;
          };
        }
      | undefined;
    const reasons = payload?.error?.errors
      ?.map((error) => error.reason)
      .filter((reason): reason is string => Boolean(reason));
    const reason = reasons?.length ? `, ${[...new Set(reasons)].join(', ')}` : '';
    const message = payload?.error?.message;
    throw new Error(
      `Google Sheets API request failed (${response.status}${reason})${message ? `: ${message}` : ''}`,
    );
  }
  return (await response.json()) as T;
}

function parseServiceAccount(): ServiceAccount {
  const raw = process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Google Sheets service account is not configured');
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Google Sheets service account JSON is invalid');
  }
  if (
    !isObject(value) ||
    typeof value.client_email !== 'string' ||
    typeof value.private_key !== 'string'
  ) {
    throw new Error(
      'Google Sheets service account must include client_email and private_key',
    );
  }
  return {
    client_email: value.client_email,
    private_key: value.private_key,
    ...(typeof value.token_uri === 'string'
      ? { token_uri: value.token_uri }
      : {}),
  };
}

async function withTransaction<T>(
  pool: Pool,
  callback: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function quoteTab(tab: string): string {
  return `'${tab.replaceAll("'", "''")}'`;
}
function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function string(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}
function safeError(error: unknown): string {
  return (
    error instanceof Error ? error.message : 'Unknown provider error'
  ).slice(0, 1000);
}
