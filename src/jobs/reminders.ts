import type { Context } from '../context';

/**
 * HOOK for the conversation agent (next step). It will find conversations where reminder_due_at has passed, send the one
 * reminder and later hand over to the desk. The unique index on messages already makes a second reminder impossible.
 */
export async function runDueReminders(_ctx: Context, _stopAt: number): Promise<number> {
  return 0;
}
