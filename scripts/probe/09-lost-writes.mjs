// Question h: after a 5xx or a dropped connection, was the write applied?
// Every write uses its own key and is sent once. A write that lands adds one timeline entry,
// so after any failure we read the shipment and compare the count. Usage: node 09-lost-writes.mjs 90
import { randomUUID as id } from 'node:crypto';
import { call, retry, istNow, istDate } from './lib.mjs';
import { newAwb } from './02-dates.mjs';
const days = [1, 2, 3].map(istDate).filter((d) => new Date(d).getUTCDay() !== 0);
const awb = await newAwb(); const slots = ['morning', 'afternoon', 'evening'];
const count = async () => (await retry('count', 'GET', `/v1/shipments/${awb}`, undefined, { quiet: true })).json.timeline.length;
let expected = await count(); const tally = {}; let maxMs = 0;
console.log(istNow(), awb, 'start', expected);
for (let i = 0; i < Number(process.argv[2] ?? 20); i++) {
  const body = { date: days[i % days.length], slot: slots[i % 3] }, key = id();
  const r = await call('write ' + i, 'POST', `/v1/shipments/${awb}/reattempt`, body, { idem: key, quiet: true });
  maxMs = Math.max(maxMs, r.ms);
  const name = r.status ?? 'network'; tally[name] = (tally[name] ?? 0) + 1;
  if (r.status === 200) { expected++; continue; }
  const n = await count();
  console.log(istNow(), 'write', i, name, r.ms + 'ms', JSON.stringify(r.json) ?? r.error, 'applied anyway?', n > expected);
  tally[n > expected ? 'failedButApplied' : 'failedNotApplied'] = (tally[n > expected ? 'failedButApplied' : 'failedNotApplied'] ?? 0) + 1;
  expected = n;
}
console.log(istNow(), 'end', { tally, maxMs, expected, actual: await count() });
