import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db';

const MIGRATIONS_DIR = join(process.cwd(), 'src/db/migrations');

/** Applies new migrations in order, all in one transaction. Safe to run twice or from two places at once. */
export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  return db.tx(async (q) => {
    // This lock ends with the transaction, so it is safe with pooled connections (session locks are not).
    await q.query('select pg_advisory_xact_lock(727001)');
    await q.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await q.query('select name from schema_migrations')).map((r) => r.name));
    const fresh = files.filter((f) => !done.has(f));
    for (const file of fresh) {
      await q.exec(readFileSync(join(dir, file), 'utf8'));
      await q.query('insert into schema_migrations (name) values ($1)', [file]);
    }
    return fresh;
  });
}
