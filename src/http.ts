import { z } from 'zod';
import { BusyError } from './agent/service';
import type { Context } from './context';
import { errorFields } from './logger';
import { TmsApiError, TmsDeadlineError, TmsNoAnswerError } from './tms/errors';

/** Small helpers that all our API routes share. */

export const problem = (status: number, error: string, more: Record<string, unknown> = {}) => Response.json({ error, ...more }, { status });

export const isId = (id: string) => z.uuid().safeParse(id).success;

export async function readJson(request: Request): Promise<unknown> {
  try {
    // Postgres cannot store the character 0, and nobody types it.
    return JSON.parse(await request.text(), (_, value) => (typeof value === 'string' ? value.replaceAll('\0', '') : value));
  } catch {
    return null;
  }
}

export const isTmsProblem = (error: unknown) => [TmsApiError, TmsNoAnswerError, TmsDeadlineError].some((type) => error instanceof type);

/** Runs a request and turns errors into a plain answer. The caller never sees a stack trace. */
export async function safely(ctx: Context, route: string, work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    ctx.log.error('request failed', { route, ...errorFields(error) });
    if (error instanceof BusyError) return problem(409, 'busy');
    return isTmsProblem(error) ? problem(503, 'tms_unavailable') : problem(500, 'internal_error');
  }
}
