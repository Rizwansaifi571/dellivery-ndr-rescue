import { after } from 'next/server';
import { errorFields } from '@/src/logger';
import { lookupNdr } from '@/src/ndr/import';
import { awbFromWebhook } from '@/src/ndr/webhook';
import { getContext } from '@/src/runtime';
import { secretMatches } from '@/src/security/crypto';
import { polledTenants } from '@/src/tenants';

export const maxDuration = 60;

export async function POST(request: Request) {
  const ctx = await getContext();
  // The TMS signs nothing, so the secret is part of the URL we register. It stops strangers from using up our quota.
  if (!secretMatches(new URL(request.url).searchParams.get('secret'), ctx.config.webhookSecret)) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const awb = awbFromWebhook(await request.json().catch(() => null));
  if (!awb) return Response.json({ error: 'no awb' }, { status: 400 });

  after(async () => {
    try {
      for (const tenant of await polledTenants(ctx)) await lookupNdr(ctx, tenant, awb, { priority: 'polling' });
    } catch (error) {
      ctx.log.warn('webhook re-read failed, the sweep will pick it up', { awb, ...errorFields(error) });
    }
  });
  return Response.json({ accepted: true }, { status: 202 });
}
