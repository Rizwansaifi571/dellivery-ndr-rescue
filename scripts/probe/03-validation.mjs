// Question a: valid reason_code / language values, error format, status codes.
import { call, istNow, retry } from './lib.mjs';
const mk = (label, body) => call(label, 'POST', '/v1/sandbox/ndr', body, { quiet: true }).then((r) =>
  console.log(label.padEnd(26), r.status, r.status === 201 ? JSON.stringify({ reason: r.json.reason_code, remark: r.json.courier_remark, lang: r.json.customer.preferred_language, name: r.json.customer.name }) : JSON.stringify(r.json)));
console.log(istNow());
const N = 'Test Person', C = 'ADDRESS_ISSUE';
for (const reason_code of ['ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY', 'OTHER']) await mk('reason ' + reason_code.slice(0, 18), { reason_code, language: 'en', customer_name: N });
for (const language of ['hi', 'ta', 'hinglish', 'te', null]) await mk('lang ' + language, { reason_code: C, language, customer_name: N });
await mk('empty body', {});
await call('no auth', 'GET', '/v1/ndr?per_page=1', undefined, { auth: false });
await call('bad key', 'GET', '/v1/ndr?per_page=1', undefined, { auth: 'not-a-real-key' });
await call('unknown awb', 'GET', '/v1/shipments/NOPE123');
await call('write unknown awb', 'POST', '/v1/shipments/NOPE123/reattempt', { date: '2026-12-28', slot: 'morning' });
await call('unknown route', 'GET', '/v1/nothing');
await call('malformed json', 'POST', '/v1/sandbox/ndr', undefined, { rawBody: '{"reason_code":' });
await call('sample awb', 'GET', '/v1/shipments/DLVSAMPLE100000');
await call('ndr unknown awb', 'GET', '/v1/ndr?awb=NOPE123');
await call('bad status filter', 'GET', '/v1/ndr?status=banana&per_page=1');
