import { call, retry } from './lib.mjs';
const n = await retry('create ndr', 'POST', '/v1/sandbox/ndr', { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Test Person' });
const awb = n.json.awb ?? n.json.ndr?.awb;
await retry('ndr by awb', 'GET', `/v1/ndr?awb=${awb}`);
await retry('shipment', 'GET', `/v1/shipments/${awb}`);
