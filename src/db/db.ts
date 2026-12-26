import type { Pool } from 'pg';

export type Row = Record<string, any>;
export interface Queryable {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs a whole SQL file. */
  exec(sql: string): Promise<void>;
}
export interface Db extends Queryable {
  /** Runs fn in one transaction. Never call the TMS inside it: that would hold a connection and row locks. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Neon in production. Works through its pooled URL because we use no session state. */
export async function openPostgres(url: string, options: { schema?: string } = {}): Promise<Db> {
  const { default: pg } = await import('pg');
  const pool: Pool = new pg.Pool({
    connectionString: url,
    max: 5,
    idleTimeoutMillis: 10_000, // let Neon go to sleep
    connectionTimeoutMillis: 10_000, // long enough for Neon to wake up
    // Only tests set a schema. Neon's pooler does not support startup options.
    ...(options.schema ? { options: `-c search_path=${options.schema}` } : {}),
  });
  // Neon closes idle connections when it sleeps. Without a listener that would crash the process.
  pool.on('error', () => {});
  return {
    query: async (sql, params) => (await pool.query(sql, params as any[])).rows,
    exec: async (sql) => void (await pool.query(sql)),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await fn({
          query: async (sql, params) => (await client.query(sql, params as any[])).rows,
          exec: async (sql) => void (await client.query(sql)),
        });
        await client.query('commit');
        client.release();
        return result;
      } catch (error) {
        // If even the rollback fails the connection is broken, so drop it instead of reusing it.
        await client.query('rollback').then(() => client.release(), () => client.release(true));
        throw error;
      }
    },
    close: () => pool.end(),
  };
}

/** In-process Postgres for tests (no dir) and local development (with a dir). */
export async function openPglite(dir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const pglite = await PGlite.create(dir);
  return {
    query: async (sql, params) => (await pglite.query(sql, params as any[])).rows as any[],
    exec: async (sql) => void (await pglite.exec(sql)),
    tx: (fn) =>
      pglite.transaction((t) =>
        fn({
          query: async (sql, params) => (await t.query(sql, params as any[])).rows as any[],
          exec: async (sql) => void (await t.exec(sql)),
        }),
      ),
    close: () => pglite.close(),
  };
}
