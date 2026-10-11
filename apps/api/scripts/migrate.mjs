import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const localEnvPath = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(localEnvPath)) process.loadEnvFile(localEnvPath);

const connection = process.env.DATABASE_URL;
if (!connection)
  throw new Error('Set DATABASE_URL before running database migrations.');
if (!/^postgres(?:ql)?:\/\//i.test(connection))
  throw new Error(
    'DATABASE_URL must contain a postgres:// or postgresql:// URL. In .env, write DATABASE_URL=postgresql://… without repeating DATABASE_URL= in the value.',
  );

const url = new URL(connection);
if (!['postgres:', 'postgresql:'].includes(url.protocol))
  throw new Error(
    'DATABASE_URL must use the postgres:// or postgresql:// scheme.',
  );

const env = { ...process.env };
if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
for (const [parameter, variable] of [
  ['sslmode', 'PGSSLMODE'],
  ['sslrootcert', 'PGSSLROOTCERT'],
  ['sslcert', 'PGSSLCERT'],
  ['sslkey', 'PGSSLKEY'],
]) {
  const value = url.searchParams.get(parameter);
  if (value) env[variable] = value;
}

const args = [
  '--no-psqlrc',
  '--quiet',
  '--set=ON_ERROR_STOP=1',
  '--host',
  url.hostname,
  '--port',
  url.port || '5432',
];
if (url.username) args.push('--username', decodeURIComponent(url.username));
if (url.pathname.length > 1)
  args.push('--dbname', decodeURIComponent(url.pathname.slice(1)));

function psql(commandArgs) {
  const result = spawnSync('psql', [...args, ...commandArgs], {
    env,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (result.stderr) process.stderr.write(result.stderr);
    throw new Error(`psql exited with status ${result.status ?? 'unknown'}.`);
  }
  return result.stdout.trim();
}

const migrationDirectory = fileURLToPath(
  new URL('../migrations/', import.meta.url),
);
const files = readdirSync(migrationDirectory)
  .filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name))
  .sort();
const hasLedger =
  psql([
    '--tuples-only',
    '--no-align',
    '--command',
    "SELECT to_regclass('public.schema_migrations') IS NOT NULL",
  ]) === 't';
const applied = new Set(
  hasLedger
    ? psql([
        '--tuples-only',
        '--no-align',
        '--command',
        'SELECT version FROM public.schema_migrations',
      ])
        .split('\n')
        .filter(Boolean)
    : [],
);

for (const file of files) {
  const version = file.slice(0, -4);
  if (applied.has(version)) {
    process.stdout.write(`Already applied: ${version}\n`);
    continue;
  }
  process.stdout.write(`Applying: ${version}\n`);
  psql(['--file', `${migrationDirectory}/${file}`]);
}

process.stdout.write('Database migrations are current.\n');
