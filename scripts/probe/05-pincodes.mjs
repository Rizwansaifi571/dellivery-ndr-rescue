// Question g, plus address validation.
import { randomUUID as id } from 'node:crypto';
import { call, retry, istNow } from './lib.mjs';
import { newAwb } from './02-dates.mjs';
console.log(istNow());
for (const p of process.argv.slice(2)) {
  const r = await call('pin', 'GET', `/v1/pincodes/${p}`, undefined, { quiet: true });
  console.log(p.padEnd(9), r.status, JSON.stringify(r.json));
}
