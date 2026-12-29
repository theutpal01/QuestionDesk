import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { resolve } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { databasePool, isDatabaseConfigured } from './db.js';
import authRouter, { requireAuth, rateLimit } from './auth.js';
import questionRouter from './questions.js';
import adminRouter from './admin.js';
import dashboardRouter from './dashboard.js';
import { processSheetsSyncCycle, startSheetsSyncWorker } from './sheets-worker.js';
import {
  processRecruitmentSyncJobs,
  recruitmentIntegrationConfigured,
  recruitmentIntegrationEnabled,
  startRecruitmentSyncWorker,
} from './recruitment-sync-worker.js';
import {
  hasImageSignature,
  ImgBBRejectedError,
  uploadImageToImgBB,
} from './image-upload.js';
import { fetchRemoteImage, RemoteImageError } from './image-fetch.js';

const app = express();
const port = Number(process.env.PORT ?? 3000);
const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:5173';
const imgbbApiKey = process.env.IMGBB_API_KEY;
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: webOrigin, credentials: true }));
app.use((request, response, next) => {
  if (/%00/.test(request.url)) return invalidRequest(response);
  next();
});
app.use(
  express.json({
    limit: '256kb',
    // PostgreSQL cannot store null characters. Throwing here gives a 400.
    reviver: (key, value: unknown) => {
      if (key.includes('\0') || (typeof value === 'string' && value.includes('\0')))
        throw new SyntaxError('Null characters are not allowed.');
      return value;
    },
  }),
);
app.use('/api/v1/auth', (_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
});
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/questions', questionRouter);
app.use('/api/v1/admin', adminRouter);
app.use('/api/v1/dashboard', dashboardRouter);

app.get('/api/v1/health', (_request, response) =>
  response.json({ data: { process: 'up' } }),
);
app.get('/api/v1/cron/recruitment-sync', async (request, response) => {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '');
  const expected = Buffer.from(secret ?? '');
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    response.status(401).json({ error: { code: 'CRON_UNAUTHORIZED', message: 'A valid worker credential is required.' } });
    return;
  }
  if (!databasePool) {
    response.status(503).json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'The worker database is unavailable.' } });
    return;
  }
  if (!recruitmentIntegrationEnabled()) {
    response.json({ data: { enabled: false, processed: 0 } });
    return;
  }
  if (!recruitmentIntegrationConfigured()) {
    response.status(503).json({ error: { code: 'RECRUITMENT_CREDENTIAL_MISSING', message: 'The Recruitment API URL and token are not configured.' } });
    return;
  }
  try {
    const result = await processRecruitmentSyncJobs(databasePool, 1);
    response.json({ data: result });
  } catch {
    response.status(503).json({ error: { code: 'RECRUITMENT_WORKER_FAILED', message: 'The sync worker could not process queued jobs.' } });
  }
});
app.get('/api/v1/cron/sheets-sync', async (request, response) => {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '');
  const expected = Buffer.from(secret ?? '');
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    response.status(401).json({ error: { code: 'CRON_UNAUTHORIZED', message: 'A valid worker credential is required.' } });
    return;
  }
  if (!databasePool) {
    response.status(503).json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'The worker database is unavailable.' } });
    return;
  }
  try {
    const lockAcquired = await processSheetsSyncCycle(databasePool);
    response.json({ data: { lockAcquired } });
  } catch (error) {
    console.error('Sheets cron cycle failed:', error);
    response.status(503).json({ error: { code: 'SHEETS_WORKER_FAILED', message: 'The Sheets sync worker could not process queued jobs.' } });
  }
});
app.get('/api/v1/ready', async (_request, response) => {
  if (!isDatabaseConfigured()) {
    response
      .status(503)
      .json({ data: { process: 'up', database: 'not_configured' } });
    return;
  }
  try {
    await databasePool!.query('SELECT 1');
    const migrations = await databasePool!.query<{
      migration_table: string | null;
    }>(
      `SELECT to_regclass('public.schema_migrations')::text AS migration_table`,
    );
    if (!migrations.rows[0]?.migration_table) {
      response.status(503).json({
        data: { process: 'up', database: 'up', schema: 'migrations_pending' },
      });
      return;
    }
    const requiredMigrations = await databasePool!.query<{
      coreApplied: boolean;
      seedCatalogApplied: boolean;
      editorPayloadApplied: boolean;
      userCohortApplied: boolean;
      rate_limits_applied: boolean;
      globalSubdomainSlugsApplied: boolean;
      roundSubdomainEligibilityApplied: boolean;
      roundDurationLimitsApplied: boolean;
      answer_modes_applied: boolean;
      domain_roles_applied: boolean;
      round_zero_domain_scope_applied: boolean;
      all_domain_scopes_applied: boolean;
      draft_scope_edits_applied: boolean;
      scoped_member_assignments_applied: boolean;
      round_zero_written_applied: boolean;
      codingQuestionTypeRemoved: boolean;
      recruitment_import_applied: boolean;
      difficulty_marks_applied: boolean;
    }>(`SELECT
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '001_core') AS "coreApplied",
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '002_seed_catalog') AS "seedCatalogApplied",
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '003_editor_payload') AS "editorPayloadApplied",
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '004_user_cohort') AS "userCohortApplied",
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '005_rate_limits') AS rate_limits_applied,
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '006_global_subdomain_slugs') AS "globalSubdomainSlugsApplied",
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '007_round_subdomain_eligibility') AS "roundSubdomainEligibilityApplied",
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '008_round_duration_limits') AS "roundDurationLimitsApplied",
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '009_mcq_answer_modes') AS answer_modes_applied,
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '010_domain_roles_and_catalog') AS domain_roles_applied,
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '011_round_zero_domain_scope') AS round_zero_domain_scope_applied,
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '012_all_domain_question_scopes') AS all_domain_scopes_applied,
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '013_draft_scope_edits') AS draft_scope_edits_applied,
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '015_scoped_member_assignments') AS scoped_member_assignments_applied,
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '015_round_zero_written_questions') AS round_zero_written_applied,
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '014_remove_coding_question_type') AS "codingQuestionTypeRemoved",
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '016_recruitment_import') AS recruitment_import_applied,
      EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = '017_difficulty_mark_mapping') AS difficulty_marks_applied`);
    if (
      !requiredMigrations.rows[0]?.coreApplied ||
      !requiredMigrations.rows[0]?.seedCatalogApplied ||
      !requiredMigrations.rows[0]?.editorPayloadApplied ||
      !requiredMigrations.rows[0]?.userCohortApplied ||
      !requiredMigrations.rows[0]?.rate_limits_applied ||
      !requiredMigrations.rows[0]?.globalSubdomainSlugsApplied ||
      !requiredMigrations.rows[0]?.roundSubdomainEligibilityApplied ||
      !requiredMigrations.rows[0]?.roundDurationLimitsApplied ||
      !requiredMigrations.rows[0]?.answer_modes_applied ||
      !requiredMigrations.rows[0]?.domain_roles_applied ||
      !requiredMigrations.rows[0]?.round_zero_domain_scope_applied ||
      !requiredMigrations.rows[0]?.all_domain_scopes_applied ||
      !requiredMigrations.rows[0]?.draft_scope_edits_applied ||
      !requiredMigrations.rows[0]?.scoped_member_assignments_applied ||
      !requiredMigrations.rows[0]?.round_zero_written_applied ||
      !requiredMigrations.rows[0]?.codingQuestionTypeRemoved ||
      !requiredMigrations.rows[0]?.recruitment_import_applied ||
      !requiredMigrations.rows[0]?.difficulty_marks_applied
    ) {
      response.status(503).json({
        data: { process: 'up', database: 'up', schema: 'migrations_pending' },
      });
      return;
    }
    response.json({ data: { process: 'up', database: 'up', schema: 'ready' } });
  } catch (error) {
    response
      .status(503)
      .json({ data: { process: 'up', database: 'unavailable' } });
  }
});

const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const imageUploadBody = express.raw({ type: [...imageTypes], limit: '5mb' });
app.post(
  '/api/v1/attachments/image',
  requireAuth,
  rateLimit('image-upload-ip', 60, 3600),
  rateLimit('image-upload-user', 20, 3600, 'user'),
  (request, response, next) => {
    if (!imgbbApiKey) {
      response.status(503).json({
        error: {
          code: 'UPLOAD_NOT_CONFIGURED',
          message:
            'Configure IMGBB_API_KEY on the API server to enable image uploads.',
        },
      });
      return;
    }
    const mediaType = request.headers['content-type']
      ?.split(';')[0]
      ?.trim()
      .toLowerCase();
    if (!mediaType || !imageTypes.has(mediaType)) {
      response.status(415).json({
        error: {
          code: 'UNSUPPORTED_IMAGE_TYPE',
          message: 'Use a PNG, JPEG, or WebP image.',
        },
      });
      return;
    }
    imageUploadBody(request, response, (error) => {
      if (error) return next(error);
      void (async () => {
        const bytes = Buffer.isBuffer(request.body)
          ? request.body
          : Buffer.alloc(0);
        if (!hasImageSignature(bytes, mediaType)) {
          response.status(415).json({
            error: {
              code: 'INVALID_IMAGE',
              message: 'The uploaded file does not match its image type.',
            },
          });
          return;
        }

        try {
          const url = await uploadImageToImgBB(bytes, mediaType, imgbbApiKey);
          response
            .status(201)
            .json({ data: { url, mediaType, byteSize: bytes.length } });
        } catch (error) {
          if (error instanceof ImgBBRejectedError) {
            response.status(502).json({
              error: {
                code: 'IMAGE_PROVIDER_FAILED',
                message: 'ImgBB could not store the image. Retry the upload.',
              },
            });
          } else {
            response.status(502).json({
              error: {
                code: 'IMAGE_PROVIDER_UNAVAILABLE',
                message: 'ImgBB is unavailable. Retry the upload.',
              },
            });
          }
        }
      })();
    });
  },
);

// Re-hosts an author-supplied EXTERNAL image URL: the server fetches it once
// (SSRF-hardened in image-fetch) and uploads the bytes to ImgBB. The original
// URL is never echoed back to the client as the image.
const imageFromUrlBody = express.json({ limit: '2kb' });
app.post(
  '/api/v1/attachments/image-from-url',
  requireAuth,
  rateLimit('image-from-url-ip', 60, 3600),
  rateLimit('image-from-url-user', 20, 3600, 'user'),
  (request, response, next) => {
    if (!imgbbApiKey) {
      response.status(503).json({
        error: {
          code: 'UPLOAD_NOT_CONFIGURED',
          message:
            'Configure IMGBB_API_KEY on the API server to enable image uploads.',
        },
      });
      return;
    }
    imageFromUrlBody(request, response, (parseError) => {
      if (parseError) return next(parseError);
      void (async () => {
        const body: unknown = request.body;
        const url =
          typeof body === 'object' && body !== null && 'url' in body
            ? (body as { url: unknown }).url
            : undefined;
        // The global JSON parser accepts up to 256kb, so bound the url here
        // rather than rely on the (no-op) route-level 2kb parser.
        if (typeof url !== 'string' || url.length > 2048) {
          response.status(400).json({
            error: {
              code: 'INVALID_URL',
              message: 'Provide a valid image URL.',
            },
          });
          return;
        }
        try {
          const { bytes, mediaType } = await fetchRemoteImage(url);
          let hostedUrl: string;
          try {
            hostedUrl = await uploadImageToImgBB(bytes, mediaType, imgbbApiKey);
          } catch (uploadError) {
            // Any upload-side failure (including a generic network throw) is a
            // provider failure, not a fetch failure. Normalize to
            // ImgBBRejectedError so the outer catch maps it to
            // IMAGE_PROVIDER_FAILED; the outer catch stays the backstop so
            // nothing can still slip through to a 500.
            throw uploadError instanceof ImgBBRejectedError
              ? uploadError
              : new ImgBBRejectedError();
          }
          response
            .status(201)
            .json({ data: { url: hostedUrl, mediaType, byteSize: bytes.length } });
        } catch (error) {
          // Treat ANY thrown value as failure. A redirect or timeout from the
          // real fetch throws a generic TypeError/DOMException, not a
          // RemoteImageError, and is caught by the final branch. Never leak the
          // fetched URL or internal error text to the client.
          if (error instanceof RemoteImageError) {
            const mapped = {
              BAD_URL: [400, 'INVALID_URL', 'Provide a valid image URL.'],
              BLOCKED_HOST: [
                400,
                'BLOCKED_HOST',
                'That image host is not allowed.',
              ],
              TOO_LARGE: [
                413,
                'IMAGE_TOO_LARGE',
                'Images must be 5 MB or smaller.',
              ],
              NOT_IMAGE: [
                415,
                'UNSUPPORTED_IMAGE_TYPE',
                'Use a PNG, JPEG, or WebP image.',
              ],
            } as const;
            const [status, code, message] = mapped[error.code];
            response.status(status).json({ error: { code, message } });
          } else if (error instanceof ImgBBRejectedError) {
            response.status(502).json({
              error: {
                code: 'IMAGE_PROVIDER_FAILED',
                message: 'ImgBB could not store the image. Retry the upload.',
              },
            });
          } else {
            response.status(502).json({
              error: {
                code: 'IMAGE_FETCH_FAILED',
                message:
                  'The image could not be fetched. Check the URL and try again.',
              },
            });
          }
        }
      })();
    });
  },
);

app.use((_request, response) =>
  response.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'The requested resource was not found.',
    },
  }),
);

function invalidRequest(response: express.Response): void {
  response.status(400).json({
    error: {
      code: 'INVALID_REQUEST',
      message: 'The request could not be read. Check it and try again.',
    },
  });
}

const errors: ErrorRequestHandler = (error, request, response, _next) => {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === 413
  ) {
    const isImageUpload =
      request.path === '/api/v1/attachments/image' ||
      request.path === '/api/v1/attachments/image-from-url';
    response.status(413).json({
      error: {
        code: isImageUpload ? 'IMAGE_TOO_LARGE' : 'REQUEST_TOO_LARGE',
        message: isImageUpload
          ? 'Images must be 5 MB or smaller.'
          : 'The request body is too large.',
      },
    });
    return;
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof error.status === 'number' &&
    error.status >= 400 &&
    error.status < 500
  )
    return invalidRequest(response);
  console.error('Unhandled API error');
  response.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    },
  });
};
app.use(errors);

export { app };
export default app;

const isStandaloneProcess =
  !process.env.VERCEL &&
  process.argv[1] !== undefined &&
  (resolve(process.argv[1]).replaceAll('\\', '/').endsWith('/src/server.ts') ||
    resolve(process.argv[1]).replaceAll('\\', '/').endsWith('/dist/server.js'));
if (isStandaloneProcess) {
  const host =
    process.env.HOST ??
    (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
  const server = app.listen(port, host, () =>
    console.info(`API listening on ${host}:${port}`),
  );
  const stopSheetsWorker = databasePool
    ? startSheetsSyncWorker(databasePool, (message) => console.error(message))
    : async () => undefined;
  const stopRecruitmentWorker = databasePool
    ? startRecruitmentSyncWorker(databasePool, (message) => console.error(message))
    : async () => undefined;

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      server.close(() => {
        void (async () => {
          await stopSheetsWorker();
          await stopRecruitmentWorker();
          await databasePool?.end();
          process.exit(0);
        })();
      });
    });
  }
}
