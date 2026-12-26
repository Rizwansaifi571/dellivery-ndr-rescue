import { loadConfig } from './config';
import type { Context } from './context';
import { openPglite, openPostgres } from './db/db';
import { createLogger } from './logger';

// One database pool per function instance. Kept on globalThis because `next dev` reloads modules.
const store = globalThis as { appContext?: Promise<Context> };

export function getContext(): Promise<Context> {
  store.appContext ??= createContext().catch((error) => {
    store.appContext = undefined; // do not remember a failed start
    throw error;
  });
  return store.appContext;
}

export async function createContext(): Promise<Context> {
  const config = loadConfig();
  // On Vercel the disk is thrown away, so a missing DATABASE_URL must fail loudly instead of losing data.
  if (!config.databaseUrl && process.env.VERCEL) throw new Error('DATABASE_URL is not set');
  const db = config.databaseUrl ? await openPostgres(config.databaseUrl) : await openPglite('.data/pglite');
  return { db, config, log: createLogger(), now: () => new Date(), fetch: (...args) => fetch(...args) };
}
