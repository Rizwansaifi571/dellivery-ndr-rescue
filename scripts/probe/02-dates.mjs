// Re-attempt date and slot rules. Run once before and once after IST midnight.
import { randomUUID } from 'node:crypto';
import { call, retry, istNow, istDate } from './lib.mjs';
export const slim = (s) => JSON.stringify({ status: s.status, next: s.next_attempt, tl: s.timeline?.length });
export async function newAwb(reason = 'CUSTOMER_NOT_REACHABLE', language = 'en') {
  return (await retry('setup', 'POST', '/v1/sandbox/ndr', { reason_code: reason, language, customer_name: 'Test Person' }, { quiet: true })).json.awb;
}
if (process.argv[1].endsWith('02-dates.mjs')) {
  const cases = [-1, 0, 1, 2, 3, 4].map((d) => [`day ${d >= 0 ? '+' : ''}${d}`, { date: istDate(d), slot: 'evening' }]);
  cases.push(['today morning (already past)', { date: istDate(0), slot: 'morning' }]);
  if (process.argv[2] === 'all') cases.push(
    ['bad slot', { date: istDate(2), slot: 'night' }], ['slot uppercase', { date: istDate(2), slot: 'Morning' }],
    ['no slot', { date: istDate(2) }], ['no date', { slot: 'morning' }], ['bad date format', { date: '28-12-2026', slot: 'morning' }],
    ['impossible date', { date: '2026-13-45', slot: 'morning' }], ['with note', { date: istDate(2), slot: 'morning', note: 'call before' }]);
  console.log('START', istNow());
  for (const [name, body] of cases) {
    const awb = await newAwb();
    const key = randomUUID();
    let r = await call(name, 'POST', `/v1/shipments/${awb}/reattempt`, body, { idem: key });
    let after = await retry('after', 'GET', `/v1/shipments/${awb}`, undefined, { quiet: true });
    console.log('   shipment after:', slim(after.json));
    if (r.status >= 500) {
      r = await retry(name + ' RETRY same key', 'POST', `/v1/shipments/${awb}/reattempt`, body, { idem: key });
      after = await retry('after', 'GET', `/v1/shipments/${awb}`, undefined, { quiet: true });
      console.log('   shipment after retry:', slim(after.json));
    }
  }
  console.log('END', istNow());
}
