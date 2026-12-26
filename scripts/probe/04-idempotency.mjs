// Question d. A write that changes something adds a timeline entry, so counting them shows duplicates.
import { randomUUID as id } from 'node:crypto';
import { call, retry, istNow } from './lib.mjs';
import { newAwb } from './02-dates.mjs';
const A = { date: '2026-12-28', slot: 'morning' }, B = { date: '2026-12-29', slot: 'evening' };
const re = (n, awb, body, idem) => call(n, 'POST', `/v1/shipments/${awb}/reattempt`, body, { idem });
const show = async (n, awb) => { const s = (await retry(n, 'GET', `/v1/shipments/${awb}`, undefined, { quiet: true })).json; console.log(`   == ${n}:`, s.status, JSON.stringify(s.next_attempt), JSON.stringify(s.timeline)); };
console.log(istNow());
let awb = await newAwb(), k = id();
await re('same key, same body #1', awb, A, k); await re('same key, same body #2', awb, A, k); await show('after 2x same key', awb);
await re('same key, DIFFERENT body', awb, B, k); await show('after same key diff body', awb);
awb = await newAwb();
await re('key1', awb, A, id()); await re('key2 same body', awb, A, id()); await show('two keys same body', awb);
await re('key3 other date', awb, B, id()); await show('third key, other date', awb);
awb = await newAwb();
await re('no key #1', awb, A); await re('no key #2', awb, A); await show('no key twice', awb);
awb = await newAwb(); k = id();
await re('invalid body with key', awb, { date: '2026-12-27', slot: 'morning' }, k); await re('fixed body, same key', awb, A, k); await show('422 then fixed, same key', awb);
