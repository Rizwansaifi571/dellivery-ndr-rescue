// Questions raised by the earlier runs.
import { randomUUID as id } from 'node:crypto';
import { call, retry, istNow, istDate } from './lib.mjs';
import { newAwb } from './02-dates.mjs';
const days = [1, 2, 3].map(istDate).filter((d) => new Date(d).getUTCDay() !== 0);
const A = { date: days[0], slot: 'morning' }, B = { date: days[1], slot: 'evening' };
const q = async (s) => { const r = await call(s, 'GET', '/v1/ndr?' + s, undefined, { quiet: true }); return `${s} -> ${r.status} ` + (r.json.data ? JSON.stringify({ rows: r.json.data.length, per_page: r.json.per_page, page: r.json.page, total: r.json.total }) : JSON.stringify(r.json)); };
console.log(istNow(), '\n# are the odd-parameter 500s random or permanent?');
for (const s of ['per_page=0', 'per_page=0', 'per_page=abc', 'per_page=abc', 'page=0', 'page=0', 'per_page=10']) console.log(await q(s));

console.log('\n# customer changes A -> B -> back to A, reusing the key first used for A');
const awb = await newAwb(), kA = id();
const w = (b, k) => retry('w', 'POST', `/v1/shipments/${awb}/reattempt`, b, { idem: k, quiet: true });
await w(A, kA); await w(B, id()); const r = await w(A, kA);
const s = (await retry('g', 'GET', `/v1/shipments/${awb}`, undefined, { quiet: true })).json;
console.log('wanted', A, '\nresponse said', r.json.next_attempt, '\nactual', s.next_attempt, 'timeline entries', s.timeline.length);

console.log('\n# close one NDR on page 1 between reading page 1 and page 2');
const get = async (p) => (await retry('p', 'GET', `/v1/ndr?status=open&page=${p}`, undefined, { quiet: true })).json.data.map((x) => x.awb);
const p1 = await get(1), p2 = await get(2);
await retry('close', 'POST', `/v1/shipments/${p1[0]}/rto`, { reason: 'probe' }, { idem: id(), quiet: true });
const p2after = await get(2);
console.log('first row of page 2 moved to page 1, so a reader would miss it:', !p2after.includes(p2[0]));
console.log(istNow(), 'END');
