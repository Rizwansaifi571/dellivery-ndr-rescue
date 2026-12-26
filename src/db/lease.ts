import { randomUUID } from 'node:crypto';
import type { Queryable } from './db';

/**
 * A lock stored as a row with an expiry time. If the function holding it dies, the lease simply runs out.
 * Returns an owner id, or null when somebody else holds it.
 */
export async function acquireLease(db: Queryable, name: string, ttlMs: number): Promise<string | null> {
  const owner = randomUUID();
  // One statement, so two instances can never both win.
  const rows = await db.query(
    `insert into leases (name, owner, expires_at) values ($1, $2, clock_timestamp() + $3 * interval '1 millisecond')
     on conflict (name) do update set owner = excluded.owner, expires_at = excluded.expires_at
       where leases.expires_at < clock_timestamp()
     returning owner`,
    [name, owner, ttlMs],
  );
  return rows.length ? owner : null;
}

/** Releases only our own lease, never one that somebody took over after ours expired. */
export async function releaseLease(db: Queryable, name: string, owner: string): Promise<void> {
  await db.query('delete from leases where name = $1 and owner = $2', [name, owner]);
}
