// What does the TMS do with the "note" of a re-attempt? Uses its own throwaway account, about 14 requests.
const T = 'https://d2fx6o52qv8n2b.cloudfront.net';
const call = async (method, path, body, headers = {}) => {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(T + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
    if (r.status >= 500) continue;
    return { status: r.status, body: await r.json() };
  }
  throw new Error('only 5xx');
};
const made = (await call('POST', '/v1/sandbox/tenants', { name: 'note probe' })).body;
const auth = { Authorization: `Bearer ${made.api_key}` };
const newAwb = async () => {
  const b = (await call('POST', '/v1/sandbox/ndr', { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Test Customer' }, auth)).body;
  return (b.ndr ?? b.data ?? b).awb;
};
const day = new Date(Date.now() + 5.5 * 3600e3 + 86400e3); // tomorrow in India
if (day.getUTCDay() === 0) day.setUTCDate(day.getUTCDate() + 1);
const slot = { date: day.toISOString().slice(0, 10), slot: 'evening' };
const show = (name, r) => console.log(name, r.status, JSON.stringify({ error: r.body.error?.code, next_attempt: r.body.next_attempt, note: r.body.note, keys: Object.keys(r.body).join() }));
const timeline = async (name, awb) => console.log(name, JSON.stringify((await call('GET', `/v1/shipments/${awb}`, null, auth)).body.timeline.map((t) => [t.event, t.detail])));

const a = await newAwb();
const key = { ...auth, 'Idempotency-Key': `note-${Date.now()}` };
show('with note', await call('POST', `/v1/shipments/${a}/reattempt`, { ...slot, note: 'Use the back gate' }, key));
show('same key again', await call('POST', `/v1/shipments/${a}/reattempt`, { ...slot, note: 'Use the back gate' }, key));
show('read', await call('GET', `/v1/shipments/${a}`, null, auth));
await timeline('timeline a', a);

const b = await newAwb();
show('Hindi note', await call('POST', `/v1/shipments/${b}/reattempt`, { ...slot, note: 'पड़ोसी को दे देना' }, auth));
show('300 characters', await call('POST', `/v1/shipments/${b}/reattempt`, { ...slot, note: 'x'.repeat(300) }, auth));
show('empty', await call('POST', `/v1/shipments/${b}/reattempt`, { ...slot, note: '' }, auth));
await timeline('timeline b', b);
