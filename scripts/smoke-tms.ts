/**
 * Runs every write through our own service against the REAL TMS sandbox, then reads the shipment back.
 * Uses TMS_API_KEY from .env, an in-memory database, and about 22 requests, so it fits in one rate-limit window.
 */
import { existsSync } from 'node:fs';
import { loadConfig } from '../src/config';
import type { Context } from '../src/context';
import { openPglite } from '../src/db/db';
import { migrate } from '../src/db/migrate';
import { createLogger } from '../src/logger';
import { lookupNdr } from '../src/ndr/import';
import { availableSlots } from '../src/rules/dates';
import { checkPincode } from '../src/rules/pincode';
import { tenantForKey } from '../src/tenants';
import { createTmsClient } from '../src/tms/client';
import { type Decision, buildBody, hasLanded } from '../src/writeback/decision';
import { performDecision } from '../src/writeback/service';

if (existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig();
if (!config.tms.apiKey) throw new Error('Set TMS_API_KEY in .env first');

const db = await openPglite();
await migrate(db);
const ctx: Context = { db, config, log: createLogger(() => {}), now: () => new Date(), fetch };
const tenant = await tenantForKey(ctx, config.tms.apiKey, { name: 'smoke' });
const client = createTmsClient(ctx, tenant);
const slot = availableSlots(ctx.now(), config.cutoffs)[0]!;

const cases: { reason: string; decision: Decision; event: string }[] = [
  { reason: 'CUSTOMER_NOT_REACHABLE', decision: { action: 'reattempt', ...slot }, event: 'REATTEMPT_SCHEDULED' },
  { reason: 'ADDRESS_ISSUE', decision: { action: 'address', line1: 'Flat 1, Test Apartments', landmark: 'Test ATM', pincode: '400021' }, event: 'ADDRESS_UPDATED' },
  { reason: 'COD_NOT_READY', decision: { action: 'prepaid' }, event: 'PAYMENT_LINK_SENT' },
  { reason: 'CUSTOMER_REFUSED', decision: { action: 'rto', reason: 'smoke test' }, event: 'RTO_CONFIRMED' },
  { reason: 'CUSTOMER_NOT_REACHABLE', decision: { action: 'opt_out' }, event: 'CUSTOMER_OPTED_OUT' },
];

let failed = 0;
const pincode = await checkPincode(client, '400021');
console.log(`pincode check: ${JSON.stringify(pincode)}`);
if (!pincode.ok) failed++;

// List pages have a slightly different format from single lookups, so check one of those too.
const { value: firstPage } = await client.ndrPages(1, { priority: 'live' }).next();
console.log(`NDR list page: ${firstPage?.data.length} readable rows`);
if (firstPage?.data.length !== 50) failed++;

for (const { reason, decision, event } of cases) {
  const { awb } = await client.createSandboxNdr({ reason_code: reason, language: 'en', customer_name: 'Test Person' });
  const ndr = await lookupNdr(ctx, tenant, awb);
  const started = Date.now();
  const first = await performDecision(ctx, tenant, { awb, decision });
  const ms = Date.now() - started;
  const again = await performDecision(ctx, tenant, { awb, decision }); // a second "yes" must change nothing

  const shipment = await client.getShipment(awb);
  const entries = shipment.timeline!.filter((t) => t.event === event).length;
  const ok = ndr?.reason_code === reason && first.status === 'confirmed' && again.status === 'confirmed' && entries === 1
    && hasLanded(shipment, awb, decision.action, buildBody(decision));
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${decision.action.padEnd(9)} ${awb} result=${first.status} (${ms} ms) second=${again.status} timeline entries=${entries}`);
}
await db.close();
console.log(failed ? `${failed} FAILED` : 'All smoke checks passed');
process.exit(failed ? 1 : 0);
