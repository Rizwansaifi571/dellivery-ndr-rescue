import { randomUUID } from 'node:crypto';
import { type Config, loadConfig } from '../src/config';
import type { Context } from '../src/context';
import { type Db, openPglite, openPostgres } from '../src/db/db';
import { migrate } from '../src/db/migrate';
import { createLogger } from '../src/logger';
import { tenantForKey } from '../src/tenants';
import type { TmsTenant } from '../src/tms/client';
import { FakeTms } from './fake-tms';

export const TUESDAY = new Date('2026-12-29T05:00:00Z'); // 10:30 IST, so the morning slot has passed

/**
 * Returns a function that opens "one more instance" of the same database.
 * PGlite has a single connection, so instances share it. With TEST_DATABASE_URL each instance gets its own pool.
 */
export async function testDatabase(): Promise<{ open: () => Promise<Db>; close: () => Promise<void> }> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const db = await openPglite();
    await migrate(db);
    return { open: async () => db, close: () => db.close() };
  }
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const admin = await openPostgres(url);
  await admin.exec(`create schema ${schema}`);
  const opened: Db[] = [];
  const open = async () => {
    const db = await openPostgres(url, { schema });
    opened.push(db);
    return db;
  };
  await migrate(await open());
  return {
    open,
    close: async () => {
      await Promise.all(opened.map((db) => db.close()));
      await admin.exec(`drop schema ${schema} cascade`);
      await admin.close();
    },
  };
}

export function testConfig(): Config {
  const config = loadConfig({ APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), TMS_BASE_URL: 'https://tms.test' });
  Object.assign(config.tms, { timeoutMs: 200, deadlineMs: 5_000, retryBaseMs: 5 });
  config.outreachTotal = 1_000;
  config.outreachPerTick = 0; // tests that are about outreach turn it on
  return config;
}

export interface World {
  tms: FakeTms;
  tenant: TmsTenant;
  logs: string[];
  clock: { now: Date };
  /** A separate service instance on the same database and TMS. */
  instance: (changes?: Partial<Context>) => Context;
}

/** A fresh TMS account per test, so tests in one file never see each other's data. */
export async function newWorld(db: Db, now = TUESDAY): Promise<World> {
  const clock = { now };
  const logs: string[] = [];
  const tms = new FakeTms(() => clock.now);
  const config = testConfig();
  const instance = (changes: Partial<Context> = {}): Context => ({
    db, config, log: createLogger((line) => logs.push(line)), now: () => clock.now, fetch: tms.fetch, ...changes,
  });
  const tenant = await tenantForKey(instance(), 'tms_' + randomUUID().replaceAll('-', ''), { name: 'test' });
  return { tms, tenant, logs, clock, instance };
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const never = () => new Promise<never>(() => {});
