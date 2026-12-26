import { getContext } from './runtime';

/** PLACEHOLDER: the conversation agent replaces this in the next step. Hidden unless EVAL_HOOKS_ENABLED=true. */
export async function evalNotReady(): Promise<Response> {
  const { config } = await getContext();
  if (!config.evalHooksEnabled) return Response.json({ error: 'not found' }, { status: 404 });
  return Response.json({ error: 'the conversation agent is not built yet' }, { status: 501 });
}
