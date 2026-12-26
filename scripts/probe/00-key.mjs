// Create a sandbox key and store it in .env without printing it.
import fs from 'node:fs';
import { call, istNow, istDate } from './lib.mjs';
if (process.env.TMS_API_KEY) { console.log('key already present'); process.exit(); }
const r = await call('create tenant', 'POST', '/v1/sandbox/tenants', { name: 'sandbox-probe' }, { auth: false });
const field = Object.keys(r.json).find((k) => /key/i.test(k));
console.log('status', r.status, 'fields', Object.keys(r.json), 'key field', field);
for (const [k, v] of Object.entries(r.json)) if (k !== field) console.log(' ', k, JSON.stringify(v));
// Replace only the key line, so other settings in .env stay.
const file = new URL('../../.env', import.meta.url);
const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const rest = old.split(/\r?\n/).filter((line) => line && !line.startsWith('TMS_API_KEY='));
fs.writeFileSync(file, [...rest, `TMS_API_KEY=${r.json[field]}`, ''].join('\n'));
