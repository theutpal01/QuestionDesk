import {
  createHash,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
  webcrypto,
} from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { inTransaction, isDatabaseConfigured, query } from './db.js';

type RoleAssignment = {
  role: 'MEMBER' | 'DOMAIN_LEAD' | 'ADMIN' | 'COMMUNITY_LEAD';
  scope: 'NONE' | 'R0_GENERAL' | 'R1_SUBDOMAIN';
  domainId: string | null;
  subdomainId: string | null;
};
class MembershipSelectionError extends Error {}
export type AuthContext = {
  userId: string;
  email: string;
  displayName: string;
  roles: RoleAssignment[];
  csrfHash: Buffer;
  sessionHash: Buffer;
};

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export type OAuthConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  webOrigin: string;
};
export type GoogleJwk = {
  kid: string;
  kty: string;
  use?: string;
  alg?: string;
  n: string;
  e: string;
};
export type GoogleClaims = {
  iss?: string;
  aud?: string | string[];
  azp?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  nonce?: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  picture?: string;
};

const router = Router();
let jwksCache: { keys: GoogleJwk[]; expiresAt: number } | undefined;
let rateLimitCleanupCounter = 0;

router.get(
  '/google/start',
  rateLimit('google-oauth-start', 10, 900),
  async (_request, response) => {
    response.set('Cache-Control', 'no-store');
    const config = oauthConfig();
    if (!config)
      return authError(
        response,
        503,
        'OAUTH_NOT_CONFIGURED',
        'Google sign-in is not configured.',
      );
    if (!isDatabaseConfigured())
      return authError(
        response,
        503,
        'DATABASE_NOT_CONFIGURED',
        'Authentication storage is not configured.',
      );

    const state = randomBytes(32).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');

    try {
      await inTransaction(async (client) => {
        await client.query(
          'DELETE FROM oauth_transactions WHERE expires_at <= now()',
        );
        await client.query(
          `INSERT INTO oauth_transactions (state_hash, nonce, pkce_verifier, expires_at)
         VALUES ($1, $2, $3, now() + interval '10 minutes')`,
          [hash(state), nonce, verifier],
        );
      });
    } catch {
      return authError(
        response,
        503,
        'AUTH_STORAGE_UNAVAILABLE',
        'Sign-in is temporarily unavailable.',
      );
    }

    setCookie(response, oauthCookieName(), state, 600, true);
    const authorization = new URL(
      'https://accounts.google.com/o/oauth2/v2/auth',
    );
    authorization.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    response.redirect(302, authorization.toString());
  },
);

router.get(
  '/google/callback',
  rateLimit('google-oauth-callback', 20, 900),
  async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const config = oauthConfig();
    if (!config)
      return authError(
        response,
        503,
        'OAUTH_NOT_CONFIGURED',
        'Google sign-in is not configured.',
      );
    if (!isDatabaseConfigured())
      return authError(
        response,
        503,
        'DATABASE_NOT_CONFIGURED',
        'Authentication storage is not configured.',
      );

    const state = singleQueryValue(request, 'state');
    const code = singleQueryValue(request, 'code');
    const cookieState = readCookie(request, oauthCookieName());
    clearCookie(response, oauthCookieName());
    if (
      !state ||
      !code ||
      !cookieState ||
      !constantStringEqual(state, cookieState)
    ) {
      return authError(
        response,
        400,
        'INVALID_OAUTH_STATE',
        'The sign-in response could not be verified. Start sign-in again.',
      );
    }

    let transaction: { nonce: string; pkce_verifier: string } | undefined;
    try {
      const consumed = await query<{ nonce: string; pkce_verifier: string }>(
        'DELETE FROM oauth_transactions WHERE state_hash = $1 AND expires_at > now() RETURNING nonce, pkce_verifier',
        [hash(state)],
      );
      transaction = consumed.rows[0];
    } catch {
      return authError(
        response,
        503,
        'AUTH_STORAGE_UNAVAILABLE',
        'Sign-in is temporarily unavailable.',
      );
    }
    if (!transaction)
      return authError(
        response,
        400,
        'EXPIRED_OAUTH_STATE',
        'The sign-in attempt expired. Start sign-in again.',
      );

    try {
      const claims = await exchangeAndVerifyGoogleCode(
        code,
        transaction,
        config,
      );
      const email = claims.email!.trim().toLowerCase();
      const sessionToken = randomBytes(32).toString('base64url');
      const csrfToken = randomBytes(32).toString('base64url');
      const sessionHash = hash(sessionToken);
      const csrfHash = hash(csrfToken);

      const user = await inTransaction(async (client) => {
        const allowlisted = await client.query(
          'SELECT 1 FROM membership_allowlist WHERE email = $1 AND enabled = true',
          [email],
        );
        if (allowlisted.rowCount !== 1 && !isAllowedEmailDomain(email)) {
          throw new AuthFailure(
            403,
            'NOT_ALLOWLISTED',
            'This Google account is not on the recruitment allowlist.',
          );
        }

        let found = await client.query<{
          id: string;
          google_sub: string | null;
          enabled: boolean;
        }>(
          `SELECT id, google_sub, enabled FROM users
         WHERE google_sub = $1 OR email_normalized = $2 FOR UPDATE`,
          [claims.sub, email],
        );
        if (found.rows.length > 1)
          throw new AuthFailure(
            409,
            'ACCOUNT_LINK_CONFLICT',
            'Ask an administrator to review this account.',
          );

        let userId = found.rows[0]?.id;
        if (
          found.rows[0]?.google_sub &&
          found.rows[0].google_sub !== claims.sub
        ) {
          throw new AuthFailure(
            409,
            'ACCOUNT_LINK_CONFLICT',
            'Ask an administrator to review this account.',
          );
        }
        if (found.rows[0] && !found.rows[0].enabled)
          throw new AuthFailure(
            403,
            'ACCOUNT_DISABLED',
            'This account is disabled.',
          );

        if (!userId) {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO users (google_sub, email, email_verified, display_name, avatar_url)
           VALUES ($1, $2, true, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
            [
              claims.sub,
              email,
              claims.name?.trim() || email,
              safeAvatarUrl(claims.picture),
            ],
          );
          userId = inserted.rows[0]?.id;
          if (!userId) {
            found = await client.query<{
              id: string;
              google_sub: string | null;
              enabled: boolean;
            }>(
              `SELECT id, google_sub, enabled FROM users
             WHERE google_sub = $1 OR email_normalized = $2 FOR UPDATE`,
              [claims.sub, email],
            );
            const raced = found.rows[0];
            if (
              !raced ||
              found.rows.length > 1 ||
              (raced.google_sub && raced.google_sub !== claims.sub)
            ) {
              throw new AuthFailure(
                409,
                'ACCOUNT_LINK_CONFLICT',
                'Ask an administrator to review this account.',
              );
            }
            if (!raced.enabled)
              throw new AuthFailure(
                403,
                'ACCOUNT_DISABLED',
                'This account is disabled.',
              );
            userId = raced.id;
          }
        }

        await client.query(
          `UPDATE users SET google_sub = $1, email = $2, email_verified = true,
         display_name = $3, avatar_url = $4, updated_at = now() WHERE id = $5`,
          [
            claims.sub,
            email,
            claims.name?.trim() || email,
            safeAvatarUrl(claims.picture),
            userId,
          ],
        );
        await client.query(
          `INSERT INTO role_assignments (user_id, role, scope) VALUES ($1, 'MEMBER', 'NONE') ON CONFLICT DO NOTHING`,
          [userId],
        );
        const membershipState = await client.query<{ needs_membership: boolean }>(
          `SELECT
             NOT EXISTS (
               SELECT 1 FROM role_assignments
               WHERE user_id = $1 AND role = 'MEMBER'
                 AND scope IN ('R0_GENERAL', 'R1_SUBDOMAIN')
             ) AND NOT EXISTS (
               SELECT 1 FROM role_assignments
               WHERE user_id = $1 AND role IN ('ADMIN', 'COMMUNITY_LEAD', 'DOMAIN_LEAD')
             ) AS needs_membership`,
          [userId],
        );
        await client.query(
          `INSERT INTO auth_sessions (token_hash, csrf_token_hash, user_id, expires_at)
         VALUES ($1, $2, $3, now() + interval '8 hours')`,
          [sessionHash, csrfHash, userId],
        );
        await client.query(
          `INSERT INTO audit_events (actor_id, action, entity_type, entity_id, summary)
         VALUES ($1, 'AUTH_LOGIN', 'USER', $1, '{}'::jsonb)`,
          [userId],
        );
        return {
          userId,
          email,
          displayName: claims.name?.trim() || email,
          needsMembership: membershipState.rows[0]?.needs_membership ?? false,
        };
      });

      setCookie(response, sessionCookieName(), sessionToken, 8 * 60 * 60, true);
      setCookie(response, csrfCookieName(), csrfToken, 8 * 60 * 60, false);
      response.redirect(
        303,
        new URL(user.needsMembership ? '/membership' : '/questions/new', config.webOrigin).toString(),
      );
    } catch (error) {
      if (error instanceof AuthFailure)
        return authError(response, error.status, error.code, error.message);
      return authError(
        response,
        401,
        'GOOGLE_SIGN_IN_FAILED',
        'Google sign-in could not be verified. Try again.',
      );
    }
  },
);

export const requireAuth: RequestHandler = async (request, response, next) => {
  if (!isDatabaseConfigured())
    return authError(
      response,
      503,
      'DATABASE_NOT_CONFIGURED',
      'Authentication storage is not configured.',
    );
  const sessionToken = readCookie(request, sessionCookieName());
  if (!sessionToken)
    return authError(response, 401, 'SIGN_IN_REQUIRED', 'Sign in to continue.');

  try {
    const result = await query<{
      user_id: string;
      email: string;
      display_name: string;
      csrf_token_hash: Buffer;
      roles: RoleAssignment[];
    }>(
      `SELECT u.id AS user_id, u.email, u.display_name, s.csrf_token_hash,
         COALESCE(json_agg(json_build_object('role', ra.role, 'scope', ra.scope, 'domainId', ra.domain_id, 'subdomainId', ra.subdomain_id))
           FILTER (WHERE ra.id IS NOT NULL), '[]'::json) AS roles
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id AND u.enabled = true
       LEFT JOIN role_assignments ra ON ra.user_id = u.id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
         AND (EXISTS (SELECT 1 FROM membership_allowlist al WHERE al.email = u.email_normalized AND al.enabled = true)
           OR split_part(u.email_normalized, '@', 2) = ANY($2::text[]))
       GROUP BY u.id, u.email, u.display_name, s.csrf_token_hash`,
      [hash(sessionToken), allowedEmailDomains()],
    );
    const session = result.rows[0];
    if (!session)
      return authError(
        response,
        401,
        'SESSION_EXPIRED',
        'Your session expired. Sign in again.',
      );

    const sessionHash = hash(sessionToken);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      const csrfCookie = readCookie(request, csrfCookieName());
      const csrfHeader = request.get('x-csrf-token');
      if (
        !csrfCookie ||
        !csrfHeader ||
        !constantStringEqual(csrfCookie, csrfHeader) ||
        !timingSafeEqual(hash(csrfCookie), session.csrf_token_hash)
      ) {
        return authError(
          response,
          403,
          'CSRF_CHECK_FAILED',
          'Refresh the page and try again.',
        );
      }
    }
    request.auth = {
      userId: session.user_id,
      email: session.email,
      displayName: session.display_name,
      roles: session.roles,
      csrfHash: session.csrf_token_hash,
      sessionHash,
    };
    next();
  } catch {
    authError(
      response,
      503,
      'AUTH_STORAGE_UNAVAILABLE',
      'Authentication is temporarily unavailable.',
    );
  }
};

router.get('/me', requireAuth, (request, response) => {
  response.json({
    data: {
      user: {
        id: request.auth!.userId,
        email: request.auth!.email,
        displayName: request.auth!.displayName,
      },
      roles: request.auth!.roles,
      csrfToken: readCookie(request, csrfCookieName()),
    },
  });
});

router.post('/me/membership', requireAuth, async (request, response) => {
  const parsed = z
    .object({ domainId: z.uuid(), subdomainId: z.uuid().nullable().optional() })
    .safeParse(request.body);
  if (!parsed.success)
    return response.status(422).json({
      error: { code: 'INVALID_MEMBERSHIP', message: 'Choose a valid domain and subdomain.' },
    });

  try {
    await inTransaction(async (client) => {
      const domain = await client.query<{ id: string }>(
        'SELECT id FROM domains WHERE id = $1 AND enabled',
        [parsed.data.domainId],
      );
      if (!domain.rows[0])
        throw new MembershipSelectionError('Choose an enabled domain.');

      let subdomainId: string | null = null;
      if (parsed.data.subdomainId) {
        const subdomain = await client.query<{ id: string }>(
          `SELECT sd.id FROM subdomains sd
           JOIN round_subdomains rs ON rs.subdomain_id = sd.id
           JOIN rounds r ON r.id = rs.round_id AND r.code = 'R1' AND r.enabled
           WHERE sd.id = $1 AND sd.domain_id = $2 AND sd.enabled`,
          [parsed.data.subdomainId, domain.rows[0].id],
        );
        if (!subdomain.rows[0])
          throw new MembershipSelectionError(
            'Choose a subdomain belonging to the selected domain.',
          );
        subdomainId = subdomain.rows[0].id;
      }

      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [request.auth!.userId]);
      const privilegedAssignment = await client.query(
        `SELECT 1 FROM role_assignments
         WHERE user_id = $1 AND role IN ('ADMIN', 'COMMUNITY_LEAD', 'DOMAIN_LEAD')
         LIMIT 1`,
        [request.auth!.userId],
      );
      if (privilegedAssignment.rowCount)
        throw new MembershipSelectionError(
          'Your role assignment is managed by an administrator. Contact an administrator to change it.',
        );

      const existingMembership = await client.query(
        `SELECT 1 FROM role_assignments
         WHERE user_id = $1 AND role = 'MEMBER' AND scope <> 'NONE'
         LIMIT 1`,
        [request.auth!.userId],
      );
      if (existingMembership.rowCount)
        throw new MembershipSelectionError(
          'Your domain assignment is already set. Contact an administrator to change it.',
        );
      await client.query(
        `INSERT INTO role_assignments (user_id, role, scope, domain_id, created_by)
         VALUES ($1, 'MEMBER', 'R0_GENERAL', $2, $1)
         ON CONFLICT DO NOTHING`,
        [request.auth!.userId, domain.rows[0].id],
      );
      if (subdomainId) {
        await client.query(
          `INSERT INTO role_assignments (user_id, role, scope, domain_id, subdomain_id, created_by)
           VALUES ($1, 'MEMBER', 'R1_SUBDOMAIN', $2, $3, $1)
           ON CONFLICT DO NOTHING`,
          [request.auth!.userId, domain.rows[0].id, subdomainId],
        );
      }
      await client.query(
        `INSERT INTO audit_events (actor_id, action, entity_type, entity_id, summary)
         VALUES ($1, 'MEMBER_SCOPE_SELECTED', 'USER', $1, $2::jsonb)`,
        [request.auth!.userId, JSON.stringify({ domainId: domain.rows[0].id, subdomainId })],
      );
    });
    response.json({ data: { saved: true } });
  } catch (error) {
    const invalid = error instanceof MembershipSelectionError;
    const databaseError =
      error && typeof error === 'object'
        ? (error as { code?: string; constraint?: string })
        : undefined;
    const schemaPending =
      databaseError?.code === '23514' &&
      databaseError.constraint === 'role_assignments_check';
    if (!invalid) {
      console.error('[auth] membership save failed', {
        code: databaseError?.code,
        constraint: databaseError?.constraint,
      });
    }
    response.status(invalid ? 422 : 503).json({
      error: {
        code: invalid
          ? 'INVALID_MEMBERSHIP'
          : schemaPending
            ? 'MEMBERSHIP_SCHEMA_PENDING'
            : 'MEMBERSHIP_SAVE_FAILED',
        message:
          error instanceof MembershipSelectionError
            ? error.message
            : schemaPending
              ? 'The membership database update has not been applied yet. Ask an administrator to run the database migrations, then try again.'
              : 'Membership could not be saved. Try again.',
      },
    });
  }
});

router.post('/logout', requireAuth, async (request, response) => {
  try {
    await inTransaction(async (client) => {
      await client.query(
        'UPDATE auth_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL',
        [request.auth!.sessionHash],
      );
      await client.query(
        `INSERT INTO audit_events (actor_id, action, entity_type, entity_id, summary)
         VALUES ($1, 'AUTH_LOGOUT', 'USER', $1, '{}'::jsonb)`,
        [request.auth!.userId],
      );
    });
    clearCookie(response, sessionCookieName());
    clearCookie(response, csrfCookieName());
    response.status(204).end();
  } catch {
    authError(
      response,
      503,
      'AUTH_STORAGE_UNAVAILABLE',
      'Sign-out is temporarily unavailable.',
    );
  }
});

export default router;

export function isAuthContext(
  request: Request,
): request is Request & { auth: AuthContext } {
  return request.auth !== undefined;
}

export function rateLimit(
  scope: string,
  maximum: number,
  windowSeconds: number,
  identity: 'ip' | 'user' = 'ip',
): RequestHandler {
  return async (request, response, next) => {
    const actor =
      identity === 'user' && request.auth
        ? request.auth.userId
        : (request.ip || 'unknown');
    const bucketHash = hash(`${scope}:${actor}`);
    try {
      const bucket = await query<{ request_count: number }>(
        `INSERT INTO auth_rate_limits (key_hash, window_started_at, request_count, expires_at)
         VALUES ($1, to_timestamp((floor(extract(epoch from now()) / $2::int) * $2::int)::double precision), 1,
                 now() + make_interval(secs => $2::double precision))
         ON CONFLICT (key_hash) DO UPDATE SET
           request_count = CASE WHEN auth_rate_limits.window_started_at < EXCLUDED.window_started_at THEN 1 ELSE auth_rate_limits.request_count + 1 END,
           window_started_at = GREATEST(auth_rate_limits.window_started_at, EXCLUDED.window_started_at),
           expires_at = EXCLUDED.expires_at
         RETURNING request_count`,
        [bucketHash, windowSeconds],
      );
      rateLimitCleanupCounter += 1;
      if (rateLimitCleanupCounter % 256 === 0)
        void query(
          'DELETE FROM auth_rate_limits WHERE expires_at <= now()',
        ).catch(() => undefined);
      const count = bucket.rows[0]?.request_count ?? maximum + 1;
      if (count > maximum) {
        response.set(
          'Retry-After',
          String(
            Math.max(
              1,
              Math.ceil(windowSeconds - ((Date.now() / 1000) % windowSeconds)),
            ),
          ),
        );
        return authError(
          response,
          429,
          'RATE_LIMITED',
          'Too many requests. Wait before trying again.',
        );
      }
      next();
    } catch (error) {
      const databaseError = error as { code?: unknown; message?: unknown };
      console.error('Rate limit storage query failed', {
        code: databaseError.code,
        message: databaseError.message,
      });
      authError(
        response,
        503,
        'RATE_LIMIT_STORAGE_UNAVAILABLE',
        'Portal storage is unavailable. Check PostgreSQL readiness and apply pending migrations.',
      );
    }
  };
}

export async function exchangeAndVerifyGoogleCode(
  code: string,
  transaction: { nonce: string; pkce_verifier: string },
  config: OAuthConfig,
  dependencies: {
    fetcher: typeof fetch;
    loadJwks: () => Promise<GoogleJwk[]>;
  } = {
    fetcher: fetch,
    loadJwks: googleJwks,
  },
): Promise<GoogleClaims> {
  const tokenResponse = await dependencies.fetcher(
    'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: transaction.pkce_verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!tokenResponse.ok) throw new Error('Google token exchange failed.');
  const tokenBody: unknown = await tokenResponse.json();
  if (!isObject(tokenBody) || typeof tokenBody.id_token !== 'string')
    throw new Error('Google did not return an ID token.');

  const pieces = tokenBody.id_token.split('.');
  if (pieces.length !== 3) throw new Error('Malformed Google ID token.');
  const header = parseJwtPart(pieces[0]!);
  const claims = parseJwtPart(pieces[1]!) as GoogleClaims;
  if (
    header.alg !== 'RS256' ||
    typeof header.kid !== 'string' ||
    header.crit !== undefined
  )
    throw new Error('Unsupported Google ID token signature.');

  const jwk = (await dependencies.loadJwks()).find(
    (key) =>
      key.kid === header.kid &&
      key.kty === 'RSA' &&
      (!key.use || key.use === 'sig') &&
      (!key.alg || key.alg === 'RS256'),
  );
  if (!jwk) throw new Error('Google signing key was not found.');
  const publicKey = createPublicKey({
    key: jwk as webcrypto.JsonWebKey,
    format: 'jwk',
  });
  const signed = Buffer.from(`${pieces[0]}.${pieces[1]}`);
  const signature = Buffer.from(pieces[2]!, 'base64url');
  if (!verify('RSA-SHA256', signed, publicKey, signature))
    throw new Error('Invalid Google ID token signature.');

  const now = Math.floor(Date.now() / 1000);
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    !['https://accounts.google.com', 'accounts.google.com'].includes(
      claims.iss ?? '',
    ) ||
    !audience.includes(config.clientId) ||
    (claims.azp && claims.azp !== config.clientId) ||
    (audience.length > 1 && claims.azp !== config.clientId) ||
    typeof claims.exp !== 'number' ||
    claims.exp <= now ||
    typeof claims.iat !== 'number' ||
    claims.iat > now + 300 ||
    !claims.sub ||
    !claims.email ||
    ![true, 'true'].includes(claims.email_verified as boolean | string) ||
    !claims.nonce ||
    !constantStringEqual(claims.nonce, transaction.nonce)
  ) {
    throw new Error('Google ID token claims did not pass validation.');
  }
  return claims;
}

async function googleJwks(): Promise<GoogleJwk[]> {
  if (jwksCache && jwksCache.expiresAt > Date.now()) return jwksCache.keys;
  const response = await fetch('https://www.googleapis.com/oauth2/v3/certs', {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('Google signing keys are unavailable.');
  const body: unknown = await response.json();
  if (!isObject(body) || !Array.isArray(body.keys))
    throw new Error('Google signing keys have an invalid format.');
  const keys = body.keys.filter(
    (key): key is GoogleJwk =>
      isObject(key) &&
      typeof key.kid === 'string' &&
      typeof key.kty === 'string' &&
      typeof key.n === 'string' &&
      typeof key.e === 'string',
  );
  if (keys.length === 0)
    throw new Error('No Google signing keys were returned.');
  const maxAge = Number(
    response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] ?? 3600,
  );
  jwksCache = {
    keys,
    expiresAt: Date.now() + Math.min(Math.max(maxAge, 60), 24 * 60 * 60) * 1000,
  };
  return keys;
}

function oauthConfig(): OAuthConfig | null {
  const {
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI,
    WEB_ORIGIN,
  } = process.env;
  if (
    !GOOGLE_CLIENT_ID ||
    !GOOGLE_CLIENT_SECRET ||
    !GOOGLE_REDIRECT_URI ||
    !WEB_ORIGIN
  )
    return null;
  try {
    const redirect = new URL(GOOGLE_REDIRECT_URI);
    const origin = new URL(WEB_ORIGIN);
    if (
      process.env.NODE_ENV === 'production' &&
      (redirect.protocol !== 'https:' || origin.protocol !== 'https:')
    )
      return null;
    return {
      clientId: GOOGLE_CLIENT_ID,
      clientSecret: GOOGLE_CLIENT_SECRET,
      redirectUri: redirect.toString(),
      webOrigin: origin.origin,
    };
  } catch {
    return null;
  }
}

export function allowedEmailDomains(): string[] {
  return [
    ...new Set(
      (process.env.GOOGLE_ALLOWED_DOMAINS ?? '')
        .split(',')
        .map((domain) => domain.trim().toLowerCase().replace(/^@/, ''))
        .filter((domain) =>
          /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(
            domain,
          ),
        ),
    ),
  ];
}

export function isAllowedEmailDomain(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@').at(-1);
  return domain !== undefined && allowedEmailDomains().includes(domain);
}

function cookiePrefix(): string {
  return process.env.NODE_ENV === 'production' ? '__Host-gdg' : 'gdg';
}
function sessionCookieName(): string {
  return `${cookiePrefix()}_session`;
}
function csrfCookieName(): string {
  return `${cookiePrefix()}_csrf`;
}
function oauthCookieName(): string {
  return `${cookiePrefix()}_oauth_state`;
}
function cookieAttributes(maxAge: number): string {
  return `Path=/; Max-Age=${maxAge}; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
}
function setCookie(
  response: import('express').Response,
  name: string,
  value: string,
  maxAge: number,
  httpOnly: boolean,
): void {
  response.append(
    'Set-Cookie',
    `${name}=${value}; ${cookieAttributes(maxAge)}${httpOnly ? '; HttpOnly' : ''}`,
  );
}
function clearCookie(response: import('express').Response, name: string): void {
  response.append('Set-Cookie', `${name}=; ${cookieAttributes(0)}; HttpOnly`);
}
function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const item of header.split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0 || item.slice(0, separator).trim() !== name) continue;
    return item.slice(separator + 1).trim();
  }
  return undefined;
}
function singleQueryValue(request: Request, key: string): string | undefined {
  const value = request.query[key];
  return typeof value === 'string' ? value : undefined;
}
function hash(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}
function constantStringEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
function parseJwtPart(value: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(
    Buffer.from(value, 'base64url').toString('utf8'),
  );
  if (!isObject(parsed)) throw new Error('Malformed Google ID token.');
  return parsed;
}
function isObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null;
}
function safeAvatarUrl(value?: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}
function authError(
  response: import('express').Response,
  status: number,
  code: string,
  message: string,
): void {
  response.status(status).json({ error: { code, message } });
}

class AuthFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
