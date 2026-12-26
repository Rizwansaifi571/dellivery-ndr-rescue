import type { Context } from './context';
import { decrypt, encrypt, hashKey } from './security/crypto';
import type { TmsTenant } from './tms/client';

/** Finds the tenant for a TMS key, or creates it. Safe to call on every request. */
export async function tenantForKey(ctx: Context, apiKey: string, options: { name: string; poll?: boolean }): Promise<TmsTenant> {
  const { encryptionKey } = ctx.config;
  const [row] = await ctx.db.query(
    `insert into tenants (name, key_encrypted, key_hash, poll_enabled) values ($1, $2, $3, $4)
     on conflict (key_hash) do update set poll_enabled = tenants.poll_enabled or excluded.poll_enabled
     returning id`,
    [options.name, encrypt(apiKey, encryptionKey), hashKey(apiKey, encryptionKey), options.poll ?? false],
  );
  return { id: row!.id, apiKey };
}

export async function getTenant(ctx: Context, id: number): Promise<TmsTenant> {
  const [row] = await ctx.db.query('select key_encrypted from tenants where id = $1', [id]);
  if (!row) throw new Error('unknown tenant');
  return { id, apiKey: decrypt(row.key_encrypted, ctx.config.encryptionKey) };
}

/** The tenants whose NDRs we import. The one from TMS_API_KEY is created the first time. */
export async function polledTenants(ctx: Context): Promise<TmsTenant[]> {
  if (ctx.config.tms.apiKey) await tenantForKey(ctx, ctx.config.tms.apiKey, { name: 'pilot', poll: true });
  const rows = await ctx.db.query('select id from tenants where poll_enabled order by id');
  return Promise.all(rows.map((r) => getTenant(ctx, r.id)));
}
