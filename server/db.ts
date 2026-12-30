import pg from 'pg';
import { schema } from './schema.ts';

pg.types.setTypeParser(pg.types.builtins.INT8, Number);

// Login is by Linux user, over the local socket, so there's no password
export const pool = new pg.Pool({
  host: process.env.PGHOST ?? '/var/run/postgresql',
  database: process.env.DATABASE ?? 'vocabulaire_dev',
});
pool.on('error', (error) => console.error('Database connection lost:', error.message));

export type Db = Pick<pg.PoolClient, 'query'>;

export async function rows<T>(db: Db, sql: string, values: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, values)).rows as T[];
}

export async function transaction<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function setUp(): Promise<void> {
  await pool.query(schema);
}

export async function setting(key: string): Promise<string | undefined> {
  return (await rows<{ value: string }>(pool, 'select value from settings where key = $1', [key]))[0]?.value;
}

export async function saveSetting(db: Db, key: string, value: string): Promise<void> {
  await db.query('insert into settings values ($1, $2) on conflict (key) do update set value = $2', [key, value]);
}
