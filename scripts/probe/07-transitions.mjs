// Question f: which writes are allowed in which state, and does each write close the NDR?
// Usage: node 07-transitions.mjs "address,reattempt" "rto,reattempt,..." (each argument is one fresh shipment)
import { randomUUID as id } from 'node:crypto';
import { call, retry, istNow, istDate } from './lib.mjs';
import { newAwb } from './02-dates.mjs';
const day = [1, 2, 3].map(istDate).find((d) => new Date(d).getUTCDay() !== 0);
const later = [2, 3].map(istDate).filter((d) => new Date(d).getUTCDay() !== 0).at(-1);
const bodies = {
  reattempt: { date: day, slot: 'morning' }, reattempt2: { date: later, slot: 'evening' },
  address: { line1: 'Flat 1, Test Apartments', landmark: 'Test ATM', city: 'Mumbai', pincode: '400021' },
  'payment-mode': { mode: 'prepaid' }, rto: { reason: 'customer refused' }, 'opt-out': {}, rto0: {}, cod: { mode: 'COD' },
};
const route = { reattempt2: 'reattempt', rto0: 'rto', cod: 'payment-mode' };
console.log(istNow());
for (const flow of process.argv.slice(2)) {
  const awb = await newAwb();
  console.log(`\n### ${flow}  (${awb})`);
  for (const step of flow.split(',')) {
    if (step === 'ndr') { const n = (await retry('ndr', 'GET', `/v1/ndr?awb=${awb}`, undefined, { quiet: true })).json.data; console.log('   ndr status:', n.map((x) => x.status)); continue; }
    if (step === 'get') { console.log('   shipment:', JSON.stringify((await retry('get', 'GET', `/v1/shipments/${awb}`, undefined, { quiet: true })).json)); continue; }
    const key = id(), send = () => call(step, 'POST', `/v1/shipments/${awb}/${route[step] ?? step}`, bodies[step], { idem: key, quiet: true });
    let r = await send(); if (r.status >= 500) { console.log('  ', step, r.status, '-> retry same key'); r = await send(); }
    console.log('  ', step.padEnd(13), r.status, JSON.stringify(r.json));
  }
}
