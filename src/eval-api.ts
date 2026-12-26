import { z } from 'zod';
import { BusyError, receiveMessage, startConversation } from './agent/service';
import type { Context } from './context';
import { errorFields } from './logger';
import { lookupNdr } from './ndr/import';
import { tenantForKey } from './tenants';
import { TmsApiError, TmsDeadlineError, TmsNoAnswerError } from './tms/errors';

/** The two hooks that the hidden tests call. The contract is in CLAUDE.md. */

const startSchema = z.object({ awb: z.string().trim().min(1).max(100), tms_api_key: z.string().trim().min(1).max(500) });
const messageSchema = z.object({ text: z.string().trim().min(1).max(4_000) });
const answer = (status: number, error: string) => Response.json({ error }, { status });

export function startEval(ctx: Context, request: Request): Promise<Response> {
  return guarded(ctx, 'eval start', async () => {
    const body = startSchema.safeParse(await readJson(request));
    if (!body.success) return answer(400, 'expected {"awb", "tms_api_key"}');
    const { awb, tms_api_key: apiKey } = body.data;
    // The header must be plain ASCII, so any other key cannot be right.
    if (!/^[\x21-\x7e]+$/.test(apiKey)) return answer(401, 'the TMS did not accept this key');

    const tenant = await tenantForKey(ctx, apiKey, { name: 'eval' });
    const ndr = await lookupNdr(ctx, tenant, awb, { priority: 'live', deadline: Date.now() + ctx.config.tms.deadlineMs });
    if (!ndr) return answer(404, 'no NDR for this awb');
    const { conversationId, messages } = await startConversation(ctx, tenant, ndr);
    return Response.json({ conversation_id: conversationId, messages });
  });
}

export function messageEval(ctx: Context, request: Request, conversationId: string): Promise<Response> {
  return guarded(ctx, 'eval message', async () => {
    const body = messageSchema.safeParse(await readJson(request));
    if (!body.success) return answer(400, 'expected {"text"}');
    if (!z.uuid().safeParse(conversationId).success) return answer(404, 'unknown conversation');
    const messages = await receiveMessage(ctx, conversationId, body.data.text);
    return messages ? Response.json({ messages }) : answer(404, 'unknown conversation');
  });
}

/** Turns errors into the agreed status codes. The caller never sees a stack trace. */
async function guarded(ctx: Context, route: string, work: () => Promise<Response>): Promise<Response> {
  if (!ctx.config.evalHooksEnabled) return answer(404, 'not found');
  try {
    return await work();
  } catch (error) {
    ctx.log.error('request failed', { route, ...errorFields(error) });
    if (error instanceof TmsApiError && (error.status === 401 || error.status === 403)) return answer(401, 'the TMS did not accept this key');
    if (error instanceof TmsApiError && error.status === 404) return answer(404, 'no NDR for this awb');
    const unavailable = [TmsApiError, TmsNoAnswerError, TmsDeadlineError, BusyError].some((type) => error instanceof type);
    return unavailable ? answer(503, 'the TMS is not available, please try again') : answer(500, 'internal error');
  }
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
