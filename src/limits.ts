import type { Queryable } from './db/db';

/** Counts one action and returns false when `max` in this time window is reached. One statement, so it holds across instances. */
export async function allow(db: Queryable, name: string, max: number, windowSeconds: number): Promise<boolean> {
  if (max <= 0) return false;
  const rows = await db.query(
    `insert into action_counts (name, window_start, count)
     values ($1, to_timestamp(floor(extract(epoch from clock_timestamp()) / $3::int) * $3::int), 1)
     on conflict (name, window_start) do update set count = action_counts.count + 1 where action_counts.count < $2
     returning count`,
    [name, max, windowSeconds],
  );
  return rows.length > 0;
}

export const forgetOldCounts = (db: Queryable) => db.query(`delete from action_counts where window_start < clock_timestamp() - interval '1 day'`);
