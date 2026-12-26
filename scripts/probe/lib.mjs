// Throwaway helper for probing the TMS sandbox. Not app code.
// Sends one request at a time, never faster than 24/min, and logs every exchange
// (without the API key) to scripts/probe/out/log.jsonl, which git ignores.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const envFile = root + '.env';
const outDir = root + 'scripts/probe/out/';
const lastFile = outDir + 'last-request.txt';
const GAP_MS = 2500;
export const BASE = 'https://d2fx6o52qv8n2b.cloudfront.net';

fs.mkdirSync(outDir, { recursive: true });
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Current India time, independent of the system clock's timezone.
export function istNow() {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date());
  const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'medium' }).format(new Date());
  return `${day} ${stamp} IST`;
}

export function istDate(offsetDays = 0) {
  const d = new Date(Date.now() + 5.5 * 3600e3 + offsetDays * 86400e3);
  return d.toISOString().slice(0, 10);
}

export async function call(label, method, path, body, { idem, auth = true, quiet = false, rawBody } = {}) {
  const last = fs.existsSync(lastFile) ? Number(fs.readFileSync(lastFile, 'utf8')) : 0;
  await sleep(Math.max(0, last + GAP_MS - Date.now()));
  fs.writeFileSync(lastFile, String(Date.now()));

  const headers = {};
  if (auth) headers.Authorization = `Bearer ${auth === true ? process.env.TMS_API_KEY : auth}`;
  if (idem) headers['Idempotency-Key'] = idem;
  if (body !== undefined || rawBody !== undefined) headers['Content-Type'] = 'application/json';

  const sentAt = istNow();
  const started = Date.now();
  let res, text, error;
  try {
    res = await fetch(BASE + path, { method, headers, body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)), signal: AbortSignal.timeout(60000) });
    text = await res.text();
  } catch (e) { error = String(e.cause ?? e); }
  const ms = Date.now() - started;
  let json; try { json = JSON.parse(text); } catch { json = text; }
  const interesting = {};
  for (const h of ['retry-after', 'content-type', 'idempotent-replayed', 'idempotency-replayed', 'x-request-id'])
    if (res?.headers.get(h)) interesting[h] = res.headers.get(h);

  const safe = path.includes('tenants') ? '[response hidden: contains key]' : json;
  fs.appendFileSync(outDir + 'log.jsonl', JSON.stringify({ sentAt, label, method, path, body: body ?? rawBody, idem, status: res?.status, ms, headers: interesting, response: safe, error }) + '\n');
  if (!quiet) console.log(`[${sentAt}] ${label}: ${method} ${path} ${body ? JSON.stringify(body) : rawBody ?? ''}${idem ? ' idem=' + idem : ''}\n   -> ${res?.status ?? 'NETWORK ' + error} (${ms}ms) ${JSON.stringify(safe)?.slice(0, 900)}`);
  return { status: res?.status, json, headers: res?.headers, ms, error };
}

// Retry 5xx/429. Only used where a repeat is harmless (reads, creating test NDRs).
export async function retry(...args) {
  for (let i = 0; i < 6; i++) {
    const r = await call(...args);
    if (r.status && r.status < 500 && r.status !== 429) return r;
    if (r.status === 429) await sleep(1000 * Number(r.headers.get('retry-after') ?? 5));
  }
  throw new Error('gave up: ' + args[0]);
}
