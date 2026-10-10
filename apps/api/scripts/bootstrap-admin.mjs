import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const localEnvPath = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(localEnvPath)) process.loadEnvFile(localEnvPath);

const email = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
if (!process.env.DATABASE_URL)
  throw new Error(
    'Set DATABASE_URL before bootstrapping the first administrator.',
  );
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  throw new Error(
    'Set INITIAL_ADMIN_EMAIL to the first administrator’s Google email.',
  );

const connectionUrl = new URL(process.env.DATABASE_URL);
if (
  !connectionUrl.searchParams.has('sslmode') &&
  !['localhost', '127.0.0.1', '::1'].includes(connectionUrl.hostname)
)
  connectionUrl.searchParams.set('sslmode', 'require');

const pool = new pg.Pool({
  connectionString: connectionUrl.toString(),
  max: 1,
  application_name: 'gdg-bootstrap-admin',
});
const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(1273478503, 82222)');
  const existingAdmin = await client.query(
    `SELECT 1 FROM role_assignments WHERE role = 'ADMIN' LIMIT 1`,
  );
  if (existingAdmin.rowCount)
    throw new Error(
      'An administrator is already configured; use the authenticated admin console for future role changes.',
    );
  const inserted = await client.query(
    `INSERT INTO users (email, email_verified, display_name) VALUES ($1, false, $1)
     ON CONFLICT (email_normalized) DO NOTHING`,
    [email],
  );
  const user = await client.query(
    'SELECT id, enabled FROM users WHERE email_normalized = $1 FOR UPDATE',
    [email],
  );
  if (!user.rows[0] || !user.rows[0].enabled)
    throw new Error('The bootstrap account is disabled or unavailable.');
  await client.query(
    'INSERT INTO membership_allowlist (email, enabled) VALUES ($1, true) ON CONFLICT (email) DO UPDATE SET enabled = true',
    [email],
  );
  await client.query(
    `INSERT INTO role_assignments (user_id, role, scope) VALUES ($1, 'MEMBER', 'NONE') ON CONFLICT DO NOTHING`,
    [user.rows[0].id],
  );
  await client.query(
    `INSERT INTO role_assignments (user_id, role, scope) VALUES ($1, 'ADMIN', 'NONE') ON CONFLICT DO NOTHING`,
    [user.rows[0].id],
  );
  await client.query(
    `INSERT INTO audit_events (action, entity_type, entity_id, summary)
     VALUES ('INITIAL_ADMIN_BOOTSTRAPPED', 'USER', $1, jsonb_build_object('email', $2::text))`,
    [user.rows[0].id, email],
  );
  await client.query('COMMIT');
  process.stdout.write(
    `Initial administrator allowlisted: ${email}${inserted.rowCount ? ' (provisioned; Google login will link the account)' : ''}\n`,
  );
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
