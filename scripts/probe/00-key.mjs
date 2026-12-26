// Create a sandbox key and store it in .env without printing it.
import fs from 'node:fs';
import { call, istNow, istDate } from './lib.mjs';
if (process.env.TMS_API_KEY) { console.log('key already present'); process.exit(); }
const r = await call('create tenant', 'POST', '/v1/sandbox/tenants', { name: 'sandbox-probe' }, { auth: false });
const field = Object.keys(r.json).find((k) => /key/i.test(k));
console.log('status', r.status, 'fields', Object.keys(r.json), 'key field', field);
for (const [k, v] of Object.entries(r.json)) if (k !== field) console.log(' ', k, JSON.stringify(v));
fs.writeFileSync(new URL('../../.env', import.meta.url), `TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net\nTMS_API_KEY=${r.json[field]}\n`);
