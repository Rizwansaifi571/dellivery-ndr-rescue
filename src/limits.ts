import type { Context } from './context';
import type { Queryable } from './db/db';
import { hashKey } from './security/crypto';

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

/** Windows start at fixed times, so an hourly limit is free again at the next full hour (UTC). */
export const minutesUntilNextWindow = (now: Date, windowSeconds: number): number => Math.ceil((windowSeconds - ((now.getTime() / 1000) % windowSeconds)) / 60);

/** Tells visitors apart by network address, which is stored only as a keyed hash. Vercel sets this header itself, so it cannot be forged. */
export const visitorOf = (ctx: Context, request: Request): string =>
  hashKey(request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local', ctx.config.encryptionKey).slice(0, 16);

export const forgetOldCounts = (db: Queryable) => db.query(`delete from action_counts where window_start < clock_timestamp() - interval '1 day'`);
