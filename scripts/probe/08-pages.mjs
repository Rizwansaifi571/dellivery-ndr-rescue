// Question b: pagination limits, ordering, duplicates across pages.
import { call, retry, istNow } from './lib.mjs';
const show = async (q) => { const r = await call('page', 'GET', '/v1/ndr?' + q, undefined, { quiet: true }); const j = r.json; console.log(q.padEnd(38), r.status, j.data ? JSON.stringify({ rows: j.data.length, page: j.page, per_page: j.per_page, total: j.total, next_page: j.next_page }) : JSON.stringify(j)); return j; };
console.log(istNow());
for (const q of ['', 'per_page=100', 'per_page=101', 'per_page=2000', 'per_page=0', 'per_page=-5', 'per_page=abc', 'page=0', 'page=9999', 'status=closed', 'status=open&reason_code=ADDRESS_ISSUE']) await show(q);
const max = (await retry('max', 'GET', '/v1/ndr?per_page=5000', undefined, { quiet: true })).json.per_page;
const rows = []; let page = 1;
while (page && page < 60) { const j = (await retry('walk', 'GET', `/v1/ndr?status=open&per_page=${max}&page=${page}`, undefined, { quiet: true })).json; rows.push(...j.data); page = j.next_page; if (!page) console.log('last page', j.page, 'total', j.total); }
const uniq = (f) => new Set(rows.map((r) => r[f])).size;
const t = rows.map((r) => r.attempted_at);
console.log({ max, rows: rows.length, uniqueNdr: uniq('ndr_id'), uniqueAwb: uniq('awb'), firstTime: t[0], lastTime: t.at(-1), sortedAsc: t.every((x, i) => !i || x >= t[i - 1]), sortedDesc: t.every((x, i) => !i || x <= t[i - 1]), min: [...t].sort()[0], maxT: [...t].sort().at(-1), sandboxRowsAt: rows.map((r, i) => (r.awb.startsWith('DLVS') && r.customer.name === 'Test Person' ? i : -1)).filter((i) => i >= 0).slice(0, 5) });
