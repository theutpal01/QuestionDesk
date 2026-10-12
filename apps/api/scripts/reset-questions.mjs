import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const localEnvPath = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(localEnvPath)) process.loadEnvFile(localEnvPath);

const connection = process.env.DATABASE_URL;
if (!connection)
  throw new Error('Set DATABASE_URL before running the question reset.');
if (!/^postgres(?:ql)?:\/\//i.test(connection))
  throw new Error(
    'DATABASE_URL must contain a postgres:// or postgresql:// URL. Check that the value does not repeat DATABASE_URL=.',
  );

const args = process.argv.slice(2);
let confirm = false;
let expectedQuestionCount;
if (args.length) {
  if (args.length !== 2 || args[0] !== '--confirm' || !/^\d+$/.test(args[1]))
    throw new Error(
      'Usage: npm run db:reset-questions --workspace @gdg/api -- [--confirm <question-count-from-dry-run>]',
    );
  confirm = true;
  expectedQuestionCount = args[1];
}

const url = new URL(connection);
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

const scriptPath = fileURLToPath(new URL('./reset-questions.sql', import.meta.url));
const psqlArgs = [
  '--no-psqlrc',
  '--set=ON_ERROR_STOP=1',
  '--host',
  url.hostname,
  '--port',
  url.port || '5432',
];
if (url.username) psqlArgs.push('--username', decodeURIComponent(url.username));
if (url.pathname.length > 1)
  psqlArgs.push('--dbname', decodeURIComponent(url.pathname.slice(1)));
if (confirm) {
  psqlArgs.push(
    '--set=confirm_question_reset=true',
    `--set=expected_question_count=${expectedQuestionCount}`,
  );
}
psqlArgs.push('--file', scriptPath);

const result = spawnSync('psql', psqlArgs, {
  env,
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
