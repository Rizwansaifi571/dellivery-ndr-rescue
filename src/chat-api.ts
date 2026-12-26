import { z } from 'zod';
import type { Language } from './agent/language';
import { quickReplies } from './agent/quick-replies';
import { receiveMessage } from './agent/service';
import type { Context } from './context';
import { isId, problem, readJson } from './http';
import { allow } from './limits';

/** The web chat of the customer. Whoever has the link sees the messages and nothing else. */

export const MAX_MESSAGE_LENGTH = 1_000;
const MESSAGES_PER_MINUTE = 20;

export interface ChatMessage {
  id: number;
  from: 'you' | 'assistant' | 'person';
  text: string;
  at: string;
  /** The id our browser gave its own message, so it can replace the waiting bubble. */
  clientId: string | null;
}
export interface ChatView {
  brand: string;
  language: Language;
  messages: ChatMessage[];
  quickReplies: string[];
}

const FROM = { customer: 'you', agent: 'assistant', human: 'person' } as const;

/** Only fields listed here can reach the customer. Internal state, phone and address are never selected into the answer. */
export async function getChat(ctx: Context, id: string, after = 0): Promise<ChatView | null> {
  if (!isId(id)) return null;
  const [chat] = await ctx.db.query(
    `select n.brand, c.language, c.agent_state, c.human_takeover or c.closed_at is not null
              or exists (select 1 from opt_outs o where o.tenant_id = c.tenant_id and o.awb = c.awb) as silent,
            last.kind = 'opening' as opening, last.sender = 'agent' as agent_was_last
     from conversations c join ndrs n on n.tenant_id = c.tenant_id and n.ndr_id = c.ndr_id
     left join lateral (select kind, sender from messages where conversation_id = c.id order by id desc limit 1) last on true
     where c.id = $1`,
    [id],
  );
  if (!chat) return null;
  const messages = await ctx.db.query(
    'select id::int as id, sender, body, created_at, client_id from messages where conversation_id = $1 and id > $2 order by messages.id limit 500',
    [id, after],
  );
  return {
    brand: chat.brand,
    language: chat.language,
    messages: messages.map((m) => ({ id: m.id, from: FROM[m.sender as keyof typeof FROM], text: m.body, at: m.created_at.toISOString(), clientId: m.client_id })),
    quickReplies: chat.silent || !chat.agent_was_last ? []
      : quickReplies(chat.agent_state, chat.language as Language, { now: ctx.now(), cutoffs: ctx.config.cutoffs, opening: chat.opening }),
  };
}

export const afterId = (request: Request) => Number(new URL(request.url).searchParams.get('after')?.match(/^\d{1,9}$/)?.[0] ?? 0);

export async function readChat(ctx: Context, request: Request, id: string): Promise<Response> {
  const chat = await getChat(ctx, id, afterId(request));
  return chat ? Response.json(chat) : problem(404, 'unknown_chat');
}

const messageSchema = z.object({ client_id: z.uuid(), text: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH) });

/** Stores and answers one message. Sending the same client_id again only returns the chat. */
export async function sendChat(ctx: Context, request: Request, id: string): Promise<Response> {
  if (!isId(id) || !(await ctx.db.query('select 1 from conversations where id = $1', [id])).length) return problem(404, 'unknown_chat');
  const body = messageSchema.safeParse(await readJson(request));
  if (!body.success) return problem(400, 'bad_message');
  if (!(await allow(ctx.db, `message:${id}`, MESSAGES_PER_MINUTE, 60))) return problem(429, 'too_many_messages');

  await receiveMessage(ctx, id, body.data.text, body.data.client_id);
  return readChat(ctx, request, id);
}
