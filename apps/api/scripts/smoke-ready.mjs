import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const port = '43179';
const child = spawn(process.execPath, ['apps/api/dist/server.js'], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: port },
  stdio: 'inherit',
});
const readyUrl = `http://127.0.0.1:${port}/api/v1/ready`;
let passed = false;

try {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (child.exitCode !== null)
      throw new Error(
        `API server exited before readiness (code ${child.exitCode}).`,
      );
    try {
      const response = await fetch(readyUrl, {
        signal: AbortSignal.timeout(1_000),
      });
      const body = await response.json();
      if (
        response.ok &&
        body?.data?.database === 'up' &&
        body?.data?.schema === 'ready'
      ) {
        process.stdout.write(
          'API readiness smoke check passed against PostgreSQL and the required schema migrations.\n',
        );
        passed = true;
        break;
      }
      if (attempt === 39)
        throw new Error(
          `API readiness returned ${response.status}: ${JSON.stringify(body)}`,
        );
    } catch (error) {
      if (attempt === 39) throw error;
    }
    await delay(250);
  }
} finally {
  if (child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      delay(5_000).then(() => {
        child.kill('SIGKILL');
      }),
    ]);
  }
}

if (!passed) process.exitCode = 1;
