import {
  Pool,
  type PoolClient,
  type QueryResult,
  type QueryResultRow,
} from 'pg';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const localEnvPath = resolve(__dirname, '../../../.env');
if (existsSync(localEnvPath) && typeof process.loadEnvFile === 'function')
  process.loadEnvFile(localEnvPath);

const connectionString = process.env.DATABASE_URL;
const poolConnectionString = connectionString
  ? withRemoteSsl(connectionString)
  : undefined;

export const databasePool = connectionString
  ? new Pool({
      connectionString: poolConnectionString,
      max: 10,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      application_name: 'gdg-question-platform-api',
    })
  : null;

function withRemoteSsl(connectionString: string): string {
  const url = new URL(connectionString);
  if (
    !url.searchParams.has('sslmode') &&
    !['localhost', '127.0.0.1', '::1'].includes(url.hostname)
  )
    url.searchParams.set('sslmode', 'require');
  return url.toString();
}

export function isDatabaseConfigured(): boolean {
  return databasePool !== null;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  statement: string,
  values: readonly unknown[] = [],
): Promise<QueryResult<T>> {
  if (!databasePool) throw new Error('DATABASE_URL is not configured.');
  return databasePool.query<T>(statement, [...values]);
}

export async function inTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (!databasePool) throw new Error('DATABASE_URL is not configured.');
  const client = await databasePool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
