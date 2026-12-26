import { z } from 'zod';
import { listBrands, saveBrand, settingsSchema } from '../brands';
import type { Context } from '../context';
import { isId, problem, readJson, safely } from '../http';
import { allow } from '../limits';
import { hashKey, secretMatches } from '../security/crypto';
import { actionSchema, performAction } from './actions';
import { filterSchema, getDetails, getOverview } from './queries';
import { COOKIE, SESSION_SECONDS, type Session, createSession, readSession } from './session';

/** The console's API. Every route except login and logout goes through withSession(). */

export const sessionOf = (ctx: Context, request: Request): Session | null =>
  readSession(ctx.config, request.headers.get('cookie')?.match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`))?.[1], ctx.now());

export async function withSession(ctx: Context, request: Request, route: string, work: (session: Session) => Promise<Response>): Promise<Response> {
  const session = sessionOf(ctx, request);
  return session ? safely(ctx, route, () => work(session)) : problem(401, 'login_needed');
}

const loginSchema = z.union([z.object({ demo: z.literal(true) }), z.object({ name: z.string().trim().min(2).max(40), password: z.string().min(1).max(200) })]);

export function login(ctx: Context, request: Request): Promise<Response> {
  return safely(ctx, 'console login', async () => {
    const body = loginSchema.safeParse(await readJson(request));
    if (!body.success) return problem(400, 'name_and_password_needed');
    let session: Session;
    if ('demo' in body.data) {
      if (!ctx.config.console.demoAccess) return problem(403, 'demo_is_off');
      session = { name: 'Demo user', demo: true };
    } else {
      // Slows down password guessing. The address is stored only as a keyed hash.
      const visitor = hashKey(request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local', ctx.config.encryptionKey).slice(0, 16);
      if (!(await allow(ctx.db, `login:${visitor}`, 10, 600))) return problem(429, 'too_many_tries');
      if (!secretMatches(body.data.password, ctx.config.console.password)) return problem(401, 'wrong_password');
      session = { name: body.data.name, demo: false };
    }
    return withCookie(request, createSession(ctx.config, session, ctx.now()), SESSION_SECONDS);
  });
}

export const logout = (request: Request) => withCookie(request, '', 0);

function withCookie(request: Request, value: string, seconds: number): Response {
  const secure = (request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol).startsWith('https') ? '; Secure' : '';
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure}` } });
}

export const overview = (ctx: Context, request: Request) =>
  withSession(ctx, request, 'console overview', async () =>
    Response.json(await getOverview(ctx, filterSchema.parse(Object.fromEntries(new URL(request.url).searchParams)))));

export const details = (ctx: Context, request: Request, id: string) =>
  withSession(ctx, request, 'console details', async (session) => {
    const found = isId(id) ? await getDetails(ctx, session, id, new URL(request.url).searchParams.get('version')) : null;
    if (!found) return problem(404, 'unknown_conversation');
    return Response.json(found === 'unchanged' ? { unchanged: true } : found);
  });

export const act = (ctx: Context, request: Request, id: string) =>
  withSession(ctx, request, 'console action', async (session) => {
    const action = actionSchema.safeParse(await readJson(request));
    if (!action.success) return problem(400, 'bad_input');
    const result = isId(id) ? await performAction(ctx, session, id, action.data) : null;
    if (!result) return problem(404, 'unknown_conversation');
    return result.ok ? Response.json(result) : problem(result.error === 'demo_may_not_change' ? 403 : 409, result.error, { suggestion: result.suggestion ?? null });
  });

/** Demo visitors may look at brand settings but never change them, because a setting affects every later chat of the brand. */
const brandsFor = async (ctx: Context, session: Session) => Response.json({ brands: await listBrands(ctx.db), mayEdit: !session.demo });

export const readBrands = (ctx: Context, request: Request) => withSession(ctx, request, 'console brands', (session) => brandsFor(ctx, session));

export const writeBrand = (ctx: Context, request: Request) =>
  withSession(ctx, request, 'console brand change', async (session) => {
    if (session.demo) return problem(403, 'demo_may_not_edit_brands');
    const body = settingsSchema.extend({ brand: z.string().min(1).max(100) }).safeParse(await readJson(request));
    if (!body.success) return problem(400, 'bad_input');
    const { brand, ...settings } = body.data;
    return (await saveBrand(ctx, session, brand, settings)) ? brandsFor(ctx, session) : problem(404, 'unknown_brand');
  });
