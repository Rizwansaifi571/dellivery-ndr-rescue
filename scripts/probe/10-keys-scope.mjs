// Is an Idempotency-Key scoped per shipment and per endpoint? Also webhook registration (unroutable URL, so nothing is delivered).
import { randomUUID as id } from 'node:crypto';
import { call, retry, istNow, istDate } from './lib.mjs';
import { newAwb } from './02-dates.mjs';
const date = [2, 3].map(istDate).find((d) => new Date(d).getUTCDay() !== 0);
console.log(istNow());
const a = await newAwb(), b = await newAwb(), k = id();
await call('awb A', 'POST', `/v1/shipments/${a}/reattempt`, { date, slot: 'morning' }, { idem: k });
await call('awb B, same key', 'POST', `/v1/shipments/${b}/reattempt`, { date, slot: 'evening' }, { idem: k });
await retry('B', 'GET', `/v1/shipments/${b}`);
await call('awb A, same key, prepaid', 'POST', `/v1/shipments/${a}/payment-mode`, { mode: 'prepaid' }, { idem: k });
await retry('A', 'GET', `/v1/shipments/${a}`);
await call('webhook no url', 'POST', '/v1/webhooks', {});
await call('webhook bad url', 'POST', '/v1/webhooks', { url: 'not-a-url' });
await call('webhook ok', 'POST', '/v1/webhooks', { url: 'https://probe.invalid/hook' });
