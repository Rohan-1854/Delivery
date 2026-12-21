/**
 * Our own stand-in for the Dellivery TMS, written from its documented behaviour, for tests and offline development.
 * It can lose the response of a write that succeeded, which is the failure that causes double bookings.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Ndr } from '../server/types.ts';
import { addDays, istDate, weekday } from '../server/time.ts';

export interface FakeOptions {
  rpm?: number;
  readFailRate?: number;
  /** Apply the write, then answer 500, this many times per shipment and action. */
  loseWriteResponses?: number;
  /** Answer 500 without applying, this many times per shipment and action. */
  failWrites?: number;
  now?: () => number;
}
interface Write { awb: string; action: string; body: any; key: string | null }
const PREFIXES = ['4000', '1100', '5600', '6000', '2260', '3020', '6410', '4110', '8000', '5000'];

export class FakeTms {
  options: FakeOptions;
  readonly ndrs = new Map<string, Ndr & { status: string }>();
  readonly shipments = new Map<string, any>();
  readonly writes: Write[] = [];
  readonly requests: { method: string; path: string; at: number; status: number }[] = [];
  private byKey = new Map<string, unknown>();
  private failures = new Map<string, number>();
  private server: http.Server;
  private seq = 0;
  url = '';

  constructor(options: FakeOptions = {}) {
    this.options = options;
    this.server = http.createServer((req, res) => { void this.handle(req, res); });
  }
  async start(port = 0) {
    await new Promise<void>((r) => this.server.listen(port, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop() { this.server.closeAllConnections(); return new Promise((r) => this.server.close(r)); }

  add(over: Partial<Ndr> & { language?: string | null } = {}): Ndr {
    const n = ++this.seq;
    const { language, ...rest } = over;
    const ndr: Ndr = {
      ndr_id: `NDRT${n}`, awb: `DLVT${n}`, brand: 'Bewakoof', reason_code: 'CUSTOMER_NOT_REACHABLE', courier_remark: '', attempt_no: 1,
      attempted_at: new Date(this.now()).toISOString(), payment_mode: 'COD', cod_amount: 599,
      customer: { name: 'Asha Verma', phone: `98${String(n).padStart(8, '0')}`, preferred_language: language ?? null },
      address: { line1: '12, Station Road', city: 'Mumbai', pincode: '400021' },
      items: [{ sku: 'SKU1', name: 'Kurta', qty: 1 }], ...rest,
    };
    this.ndrs.set(ndr.awb, { ...ndr, status: 'open' });
    this.shipments.set(ndr.awb, {
      awb: ndr.awb, status: 'NDR', payment_mode: 'COD', address: ndr.address, next_attempt: null, opted_out: false,
      timeline: [{ at: ndr.attempted_at, event: 'DELIVERY_FAILED', detail: ndr.reason_code }],
    });
    return ndr;
  }
  writesFor(awb: string) { return this.writes.filter((w) => w.awb === awb); }
  private now() { return this.options.now?.() ?? Date.now(); }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    let raw = '';
    for await (const c of req) raw += c;
    const url = new URL(req.url!, 'http://x');
    const send = (status: number, body: unknown, headers = {}) => {
      this.requests.push({ method: req.method!, path: url.pathname, at: Date.now(), status });
      res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
    };
    const fail = (status: number, code: string, headers = {}) => send(status, { error: { code, message: code } }, headers);
    if (url.pathname === '/v1/sandbox/tenants') return send(201, { api_key: `fake_${Date.now()}_${this.requests.length}` });
    if (!req.headers.authorization) return fail(401, 'UNAUTHORIZED');
    const recent = this.requests.filter((r) => Date.now() - r.at < 60_000 && r.status !== 429 && !r.path.startsWith('/v1/sandbox/')).length;
    if (this.options.rpm && !url.pathname.startsWith('/v1/sandbox/') && recent >= this.options.rpm) return fail(429, 'RATE_LIMITED', { 'retry-after': '1' });
    const body = raw ? JSON.parse(raw) : {};
    if (req.method === 'GET' && !url.pathname.startsWith('/v1/sandbox/') && Math.random() < (this.options.readFailRate ?? 0)) return fail(500, 'INTERNAL');

    if (url.pathname === '/v1/ndr') {
      const awb = url.searchParams.get('awb');
      if (awb) return send(200, { data: this.ndrs.has(awb) ? [this.ndrs.get(awb)] : [], page: 1, total: 1, next_page: null });
      const page = Number(url.searchParams.get('page') ?? 1);
      const open = [...this.ndrs.values()].filter((n) => n.status === 'open');
      return send(200, { data: open.slice((page - 1) * 50, page * 50), page, total: open.length, next_page: page * 50 < open.length ? page + 1 : null });
    }
    if (url.pathname === '/v1/webhooks') return send(200, body);
    if (url.pathname === '/v1/sandbox/ndr') {
      return send(201, this.add({ reason_code: body.reason_code, language: body.language, awb: `DLVS${this.seq + 1}`, ndr_id: `NDRS${this.seq + 1}` }));
    }
    if (url.pathname === '/v1/sandbox/failure-mode') { this.options.loseWriteResponses = body.mode === 'write-500-after-apply' ? 1 : 0; return send(200, body); }
    const audited = url.pathname.match(/^\/v1\/sandbox\/audit\/(\w+)$/)?.[1];
    if (audited) return send(200, { awb: audited, writes: this.writesFor(audited).map((w) => ({ action: w.action, body: w.body, idem_key: w.key })) });
    const pin = url.pathname.match(/^\/v1\/pincodes\/(\d+)$/)?.[1];
    if (pin) return send(200, { pincode: pin, valid: pin.length === 6, serviceable: this.serviceable(pin) });
    const m = url.pathname.match(/^\/v1\/shipments\/(\w+)(?:\/([\w-]+))?$/);
    const s = m && this.shipments.get(m[1]!);
    if (!m || !s) return fail(404, 'NOT_FOUND');
    if (!m[2]) return send(200, s);

    const action = m[2];
    const key = (req.headers['idempotency-key'] as string) ?? null;
    const flake = `${s.awb}:${action}`;
    const failed = this.failures.get(flake) ?? 0;
    if (failed < (this.options.failWrites ?? 0)) { this.failures.set(flake, failed + 1); return fail(500, 'INTERNAL'); }
    if (key && this.byKey.has(key)) return send(200, this.byKey.get(key), { 'idempotent-replay': 'true' });
    if (s.opted_out && action !== 'opt-out') return fail(409, 'OPTED_OUT');
    const today = istDate(this.now());
    if (action === 'reattempt') {
      if (!(body.date >= today && body.date <= addDays(today, 3))) return fail(422, 'BAD_DATE');
      if (weekday(body.date) === 0) return fail(422, 'SUNDAY');
      if (!['morning', 'afternoon', 'evening'].includes(body.slot)) return fail(422, 'BAD_SLOT');
      s.status = 'REATTEMPT_SCHEDULED'; s.next_attempt = { date: body.date, slot: body.slot };
    } else if (action === 'address') {
      if (!/^\d{6}$/.test(body.pincode ?? '')) return fail(422, 'BAD_PINCODE');
      if (!this.serviceable(body.pincode)) return fail(422, 'NOT_SERVICEABLE');
      if ((body.line1 ?? '').length < 5) return fail(422, 'BAD_ADDRESS');
      s.address = { line1: body.line1, landmark: body.landmark ?? null, city: body.city ?? s.address.city, pincode: body.pincode };
    } else if (action === 'payment-mode') {
      s.payment_mode = 'PREPAID_PENDING'; s.payment_link = `https://pay.example/${s.awb}`;
    } else if (action === 'rto') s.status = 'RTO_CONFIRMED';
    else if (action === 'opt-out') s.opted_out = true;
    else return fail(404, 'NOT_FOUND');
    if (action === 'reattempt' || action === 'rto') this.ndrs.get(s.awb)!.status = 'closed';
    s.timeline.push({ at: new Date(this.now()).toISOString(), event: action.toUpperCase(), detail: '' });
    const { timeline: _t, ...result } = structuredClone(s);
    this.writes.push({ awb: s.awb, action, body, key });
    if (key) this.byKey.set(key, result);
    if (failed < (this.options.loseWriteResponses ?? 0)) { this.failures.set(flake, failed + 1); return fail(500, 'INTERNAL'); }
    return send(200, result);
  }
  private serviceable(pin: string) { return pin.length === 6 && PREFIXES.includes(pin.slice(0, 4)) && Number(pin.slice(4)) >= 10; }
}
