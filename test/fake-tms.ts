import { addDays, isSunday, istNow } from '../src/rules/dates';

/** What can go wrong with the next matching request. */
export type Fault =
  | 'lost_response' // applied, key remembered, but the answer never arrives
  | 'lost_response_key_forgotten' // the same, but the TMS does not remember the key
  | 'error_before' // 500, nothing applied
  | 'error_after' // applied, then 500
  | 'rate_limited' // 429 with Retry-After: 1
  | 'slow'; // applied, but answers only after 300 ms

interface FakeShipment {
  brand: string;
  item: string;
  reason_code: string;
  language: string | null;
  created: string;
  status: string;
  payment_mode: string;
  payment_link: string | null;
  next_attempt: { date: string; slot: string } | null;
  address: { line1: string; landmark: string | null; city: string; pincode: string };
  opted_out: boolean;
  closed: boolean;
  timeline: { at: string; event: string; detail: string }[];
}

export const FAKE_CUSTOMER = { name: 'Zubeida Testwala', phone: '9876501234', line1: '77 Imaginary Lane' };

/** Copies the TMS behaviour we verified in docs/tms-findings.md. Used in place of fetch. */
export class FakeTms {
  shipments = new Map<string, FakeShipment>();
  requests: { method: string; path: string; key: string | null; at: number }[] = [];
  /** Requests allowed per key and window. */
  limit = { max: 30, windowMs: 60_000 };
  serviceable = new Set(['400021', '110016', '560038', '600020']);
  private answers = new Map<string, unknown>(); // idempotency keys are shared by the whole account
  private faults: { match: string; fault: Fault }[] = [];
  private sent = new Map<string, number[]>();

  constructor(private now: () => Date = () => new Date()) {}

  add(awb: string, reason_code = 'CUSTOMER_NOT_REACHABLE', more: { language?: string | null; brand?: string; city?: string } = {}): string {
    const at = this.now().toISOString();
    this.shipments.set(awb, {
      reason_code, language: more.language === undefined ? 'en' : more.language, brand: more.brand ?? 'Test Brand', item: 'Kurta', created: at, status: 'NDR', payment_mode: 'COD', payment_link: null, next_attempt: null,
      address: { line1: FAKE_CUSTOMER.line1, landmark: null, city: more.city ?? 'Mumbai', pincode: '400013' },
      opted_out: false, closed: false, timeline: [{ at, event: 'DELIVERY_FAILED', detail: reason_code }],
    });
    return awb;
  }

  /** Queues faults for the next requests whose "METHOD /path" contains `match`. */
  fail(match: string, ...faults: Fault[]): void {
    this.faults.push(...faults.map((fault) => ({ match, fault })));
  }

  /** Clears every fault that is still queued. */
  recover(): void {
    this.faults = [];
  }

  count(awb: string, event: string): number {
    return this.shipments.get(awb)!.timeline.filter((t) => t.event === event).length;
  }

  countRequests(match: string): number {
    return this.requests.filter((r) => `${r.method} ${r.path}`.includes(match)).length;
  }

  fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    const apiKey = headers.get('authorization') ?? '';
    const key = headers.get('idempotency-key');
    this.requests.push({ method, path: url.pathname + url.search, key, at: Date.now() });

    const recent = (this.sent.get(apiKey) ?? []).filter((t) => t > Date.now() - this.limit.windowMs);
    if (recent.length >= this.limit.max) return error(429, 'RATE_LIMITED', { 'Retry-After': '1' });
    this.sent.set(apiKey, [...recent, Date.now()]);

    const index = this.faults.findIndex((f) => `${method} ${url.pathname}`.includes(f.match));
    const fault = index >= 0 ? this.faults.splice(index, 1)[0]!.fault : null;
    if (fault === 'rate_limited') return error(429, 'RATE_LIMITED', { 'Retry-After': '1' });
    if (fault === 'error_before') return error(500, 'INTERNAL');

    const answer = this.handle(method, url, init.body ? JSON.parse(String(init.body)) : {}, key, fault !== 'lost_response_key_forgotten');
    if (fault === 'lost_response' || fault === 'lost_response_key_forgotten') throw new TypeError('fetch failed');
    if (fault === 'error_after') return error(500, 'INTERNAL');
    if (fault === 'slow') await wait(300, init.signal);
    return answer;
  }) as typeof fetch;

  private handle(method: string, url: URL, body: any, key: string | null, rememberKey: boolean): Response {
    const [, , kind, id, action] = url.pathname.split('/');
    if (kind === 'ndr') return this.ndrs(url);
    if (kind === 'sandbox') return ok({ awb: this.add(`SBX${this.shipments.size + 1}`, body.reason_code, { language: body.language }) });
    if (kind === 'pincodes') {
      const valid = /^\d{6}$/.test(id!);
      return ok({ pincode: id, valid, serviceable: this.serviceable.has(id!) });
    }
    const s = kind === 'shipments' ? this.shipments.get(id!) : undefined;
    if (!s) return error(404, 'NOT_FOUND');
    if (method === 'GET') return ok({ ...this.view(id!, s), timeline: s.timeline });

    // A known key replays the old answer, whatever the body, endpoint or even shipment is.
    if (key && this.answers.has(key)) return ok(this.answers.get(key));
    const problem = this.apply(id!, s, action!, body);
    if (problem) return error(problem === 'OPTED_OUT' ? 409 : 422, problem);
    const answer = structuredClone(this.view(id!, s));
    if (key && rememberKey) this.answers.set(key, answer);
    return ok(answer);
  }

  private apply(awb: string, s: FakeShipment, action: string, body: any): string | null {
    const log = (event: string, detail: string) => s.timeline.push({ at: new Date(this.now().getTime() + s.timeline.length).toISOString(), event, detail });
    if (action === 'opt-out') {
      s.opted_out = true;
      log('CUSTOMER_OPTED_OUT', '');
      return null;
    }
    if (s.opted_out) return 'OPTED_OUT';
    if (action === 'reattempt') {
      const today = istNow(this.now()).date;
      if (!/^\d{4}-\d\d-\d\d$/.test(body.date ?? '') || body.date < today || body.date > addDays(today, 3)) return 'BAD_DATE';
      if (isSunday(body.date)) return 'SUNDAY';
      if (!['morning', 'afternoon', 'evening'].includes(body.slot)) return 'BAD_SLOT';
      Object.assign(s, { status: 'REATTEMPT_SCHEDULED', next_attempt: { date: body.date, slot: body.slot }, closed: true });
      log('REATTEMPT_SCHEDULED', `${body.date} ${body.slot}${body.note ? `: ${body.note}` : ''}`);
    } else if (action === 'address') {
      if (!/^\d{6}$/.test(body.pincode ?? '')) return 'BAD_PINCODE';
      if (!this.serviceable.has(body.pincode)) return 'NOT_SERVICEABLE';
      if (!body.line1) return 'BAD_ADDRESS';
      s.address = { line1: body.line1, landmark: body.landmark ?? null, city: body.city ?? s.address.city, pincode: body.pincode };
      log('ADDRESS_UPDATED', `${body.line1}, ${body.pincode}`);
    } else if (action === 'payment-mode') {
      if (body.mode !== 'prepaid') return 'BAD_MODE';
      Object.assign(s, { payment_mode: 'PREPAID_PENDING', payment_link: `https://pay.example/${awb}` });
      log('PAYMENT_LINK_SENT', s.payment_link!);
    } else if (action === 'rto') {
      Object.assign(s, { status: 'RTO_CONFIRMED', closed: true });
      log('RTO_CONFIRMED', body.reason ?? '');
    }
    return null;
  }

  private view(awb: string, s: FakeShipment) {
    const { status, payment_mode, payment_link, next_attempt, address, opted_out } = s;
    return { awb, status, next_attempt, address, payment_mode, payment_link, opted_out };
  }

  private ndrs(url: URL): Response {
    const awb = url.searchParams.get('awb');
    const all = [...this.shipments].filter(([id, s]) => (awb ? id === awb : !s.closed));
    const perPage = Math.min(Number(url.searchParams.get('per_page') ?? 50), 50);
    const page = Number(url.searchParams.get('page') ?? 1);
    const data = all.slice((page - 1) * perPage, page * perPage).map(([id, s]) => ({
      ndr_id: `NDR-${id}`, awb: id, brand: s.brand, reason_code: s.reason_code, courier_remark: 'Test remark', attempt_no: 1,
      attempted_at: s.created, payment_mode: s.payment_mode, cod_amount: 499,
      customer: { name: FAKE_CUSTOMER.name, phone: FAKE_CUSTOMER.phone, preferred_language: s.language },
      address: s.address, items: [{ sku: 'SKU1', name: s.item, qty: 1 }],
      ...(awb ? { status: s.closed ? 'closed' : 'open' } : {}), // the real TMS leaves status out of list pages
    }));
    return ok({ data, page, per_page: perPage, total: all.length, next_page: page * perPage < all.length ? page + 1 : null });
  }
}

const ok = (body: unknown) => Response.json(body);
const error = (status: number, code: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { code, message: 'fake error' } }, { status, headers });

const wait = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason)));
  });
