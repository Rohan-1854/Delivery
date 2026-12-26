import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import type { Config } from './config.ts';
import { Db } from './db.ts';
import { Engine } from './engine.ts';
import { metrics } from './metrics.ts';
import { createLlmReader, type LlmReader } from './nlu/llm.ts';
import { Outbox } from './outbox.ts';
import { maskDigits } from './pii.ts';
import { Poller } from './poller.ts';
import { ALL_ACTIONS, Store, Tenants, type BrandConfig, type Conversation } from './store.ts';
import { TmsError, type TmsOptions } from './tms/client.ts';
import { LANGS, type Action, type Lang, type TmsShipment } from './types.ts';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const same = (a: string, b: string) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());

export function buildApp(cfg: Config, deps: { now?: () => number; llm?: LlmReader | null; pilotTms?: Partial<TmsOptions> } = {}) {
  const db = new Db(cfg.dbPath);
  const store = new Store(db, deps.now);
  const tenants = new Tenants(db, cfg);
  const outbox = new Outbox(store, tenants);
  const engine = new Engine(cfg, store, tenants, outbox, deps.llm === undefined ? createLlmReader(cfg) : deps.llm);
  const pilot = cfg.tmsKey ? tenants.open(cfg.tmsKey, 'pilot', deps.pilotTms) : null;
  const poller = pilot ? new Poller(cfg, store, tenants, engine, pilot) : null;

  // Request logs carry the route pattern only. URLs hold chat tokens and bodies hold customer text and TMS keys.
  const app = Fastify({
    logger: cfg.log ? { serializers: { req: (r: FastifyRequest) => ({ method: r.method, route: r.routeOptions?.url }), err: (e: Error) => ({ type: e.name, message: maskDigits(e.message), stack: '' }) } } : false,
    bodyLimit: 64 * 1024, trustProxy: true,
  });
  app.setErrorHandler((e: Error & { statusCode?: number }, _req, reply) => {
    if (e instanceof TmsError) return reply.code(502).send({ error: `TMS is not responding (${e.code}). Try again.` });
    const code = e.statusCode ?? 500;
    if (code >= 500) app.log.error(e);
    return reply.code(code).send({ error: code >= 500 ? 'Something went wrong on our side.' : e.message });
  });

  /* ---------- small in-memory limiter for public routes ---------- */
  const hits = new Map<string, number[]>();
  const tooMany = (key: string, max: number, windowMs = 60_000) => {
    const now = Date.now();
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    list.push(now);
    hits.set(key, list);
    if (hits.size > 10_000) hits.clear();
    return list.length > max;
  };

  /* ---------- eval hooks: exact contract from the brief ---------- */
  if (cfg.evalHooks) {
    const texts = (list: string[]) => ({ messages: list.map((text) => ({ text })) });
    app.post<{ Body: { awb?: string; tms_api_key?: string } }>('/api/eval/conversations', async (req, reply) => {
      const { awb, tms_api_key: key } = req.body ?? {};
      if (typeof awb !== 'string' || typeof key !== 'string' || !awb || !key) return reply.code(400).send({ error: 'awb and tms_api_key are required' });
      const tenant = tenants.open(key, 'eval');
      const client = tenants.get(tenant);
      const ndr = await client.ndrByAwb(awb);
      if (!ndr) return reply.code(404).send({ error: 'No NDR for this AWB' });
      // The shipment read catches opt-outs and bookings made elsewhere. When many chats share one key it would make customers wait
      // for the 30/min limit, so an open NDR skips it. The TMS still refuses writes after an opt-out, and we then go silent.
      const shipment: TmsShipment = ndr.status === 'open' && client.spareCalls() < 12
        ? { awb, status: 'NDR', payment_mode: ndr.payment_mode, address: ndr.address, next_attempt: null, opted_out: false }
        : await client.shipment(awb);
      const c = engine.start(tenant, ndr, shipment, 'eval');
      return reply.code(201).send({ conversation_id: c.id, ...texts(store.messages(c.id).filter((m) => m.sender !== 'customer').map((m) => m.text)) });
    });
    app.post<{ Params: { id: string }; Body: { text?: string } }>('/api/eval/conversations/:id/messages', async (req, reply) => {
      const c = store.conversation(req.params.id);
      if (!c || c.source !== 'eval') return reply.code(404).send({ error: 'No such conversation' });
      if (typeof req.body?.text !== 'string') return reply.code(400).send({ error: 'text is required' });
      return texts(await engine.receive(c.id, req.body.text));
    });
  }

  /* ---------- customer chat ---------- */
  const byToken = (token: string) => db.get<Conversation>('SELECT * FROM conversations WHERE token = ?', token);
  app.get<{ Params: { token: string } }>('/api/chat/:token', async (req, reply) => {
    const c = byToken(req.params.token);
    if (!c) return reply.code(404).send({ error: 'This chat link is not valid.' });
    return { brand: c.brand, optedOut: c.state === 'opted_out', withPerson: c.mode === 'human', messages: store.messages(c.id) };
  });
  app.post<{ Params: { token: string }; Body: { text?: string } }>('/api/chat/:token', async (req, reply) => {
    const c = byToken(req.params.token);
    if (!c) return reply.code(404).send({ error: 'This chat link is not valid.' });
    if (typeof req.body?.text !== 'string' || !req.body.text.trim()) return reply.code(400).send({ error: 'Write a message first.' });
    if (tooMany(`chat:${c.id}`, 20)) return reply.code(429).send({ error: 'Too many messages. Wait a minute.' });
    await engine.receive(c.id, req.body.text);
    return { ok: true };
  });

  /* ---------- webhook ---------- */
  const webhookSecret = crypto.createHmac('sha256', cfg.appSecret).update('webhook').digest('hex').slice(0, 24);
  app.post<{ Params: { secret: string }; Body: { data?: { awb?: string } } }>('/api/tms/webhook/:secret', async (req, reply) => {
    if (!same(req.params.secret, webhookSecret) || !poller) return reply.code(404).send({ error: 'Not found' });
    const awb = req.body?.data?.awb;
    if (typeof awb === 'string') void poller.onWebhook(awb).catch(() => {}); // The next poll will find it anyway.
    return { ok: true };
  });

  /* ---------- ops desk ---------- */
  // A session is "<expiry>" for the desk, or "guest-<expiry>" for a visitor to the demo. The signature covers both parts.
  const sign = (session: string) => crypto.createHmac('sha256', cfg.appSecret).update(`ops:${session}`).digest('base64url');
  const role = (req: FastifyRequest): 'desk' | 'guest' | null => {
    const v = /(?:^|;\s*)ops=((guest-)?(\d+))\.([\w-]+)/.exec(req.headers.cookie ?? '');
    if (!v || Number(v[3]) <= Date.now() || !same(v[4]!, sign(v[1]!))) return null;
    return !v[2] ? 'desk' : cfg.demo ? 'guest' : null;
  };
  const startSession = (req: FastifyRequest, reply: FastifyReply, prefix: '' | 'guest-') => {
    const session = `${prefix}${Date.now() + 12 * 3_600_000}`;
    const secure = req.protocol === 'https' ? '; Secure' : '';
    return reply.header('set-cookie', `ops=${session}.${sign(session)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${secure}`).send({ ok: true });
  };
  app.get('/api/ops/access', async () => ({ guest: cfg.demo }));
  /** Demo mode only: anyone may open the console, because its customers are made up. */
  app.post('/api/ops/guest', async (req, reply) => cfg.demo ? startSession(req, reply, 'guest-') : reply.code(404).send({ error: 'Not found' }));
  app.post<{ Body: { password?: string } }>('/api/ops/login', async (req, reply) => {
    if (tooMany(`login:${req.ip}`, 10)) return reply.code(429).send({ error: 'Too many tries. Wait a minute.' });
    if (typeof req.body?.password !== 'string' || !same(req.body.password, cfg.opsPassword)) return reply.code(401).send({ error: 'Wrong password.' });
    return startSession(req, reply, '');
  });
  app.register(async (ops) => {
    ops.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
      const who = role(req);
      if (!who) return reply.code(401).send({ error: 'Sign in first.' });
      // Guests share this server with the judges' test chats, so they may only touch the demo's own customers.
      const id = (req.params as { id?: string }).id;
      if (who === 'guest' && id !== undefined && store.conversation(id)?.tenant !== pilot) return reply.code(404).send({ error: 'No such conversation' });
    });

    ops.get<{ Querystring: { source?: string } }>('/metrics', async (req) => ({ ...metrics(store, cfg, role(req) === 'guest' ? 'pilot' : req.query.source ?? 'pilot'), feed: poller?.status ?? null, demo: cfg.demo, guest: role(req) === 'guest', knownNdrs: db.get<{ n: number }>("SELECT count(*) n FROM shipments")!.n }));
    ops.get<{ Querystring: Record<string, string | undefined> }>('/conversations', async (req) => {
      const q = req.query;
      const where = ['1 = 1'];
      const args: string[] = [];
      const add = (sql: string, v: string | undefined) => { if (v) { where.push(sql); args.push(v); } };
      if (q.source !== 'all' || role(req) === 'guest') where.push("c.source != 'eval'");
      if (q.view === 'needs_ops') where.push("c.needs_ops IS NOT NULL AND c.mode = 'agent'");
      if (q.view === 'human') where.push("c.mode = 'human'");
      if (q.view === 'active') where.push("c.state IN ('open','confirm') AND c.needs_ops IS NULL AND c.mode = 'agent'");
      if (q.view === 'resolved') where.push('c.resolved_at IS NOT NULL');
      add('c.reason = ?', q.reason); add('c.brand = ?', q.brand); add('c.lang = ?', q.lang); add('c.outcome = ?', q.outcome);
      if (q.search) { where.push("(c.awb LIKE ? OR json_extract(s.data, '$.customer.name') LIKE ?)"); args.push(`%${q.search}%`, `%${q.search}%`); }
      const from = `FROM conversations c JOIN shipments s ON s.tenant = c.tenant AND s.awb = c.awb WHERE ${where.join(' AND ')}`;
      const total = db.get<{ n: number }>(`SELECT count(*) n ${from}`, ...args)!.n;
      const page = Math.max(1, Number(q.page) || 1);
      const rows = db.all(`SELECT c.id, c.awb, c.brand, c.reason, c.lang, c.state, c.mode, c.outcome, c.needs_ops, c.source, c.updated_at, c.reminded_at,
        json_extract(s.data, '$.customer.name') name, (SELECT text FROM messages m WHERE m.conv_id = c.id ORDER BY id DESC LIMIT 1) last_text,
        (SELECT sender FROM messages m WHERE m.conv_id = c.id ORDER BY id DESC LIMIT 1) last_sender
        ${from} ORDER BY (c.needs_ops IS NOT NULL AND c.mode = 'agent') DESC, c.updated_at DESC LIMIT 50 OFFSET ?`, ...args, (page - 1) * 50);
      return { total, page, rows };
    });
    ops.get<{ Params: { id: string } }>('/conversations/:id', async (req, reply) => {
      const c = store.conversation(req.params.id);
      if (!c) return reply.code(404).send({ error: 'No such conversation' });
      const ndr = store.shipment(c.tenant, c.awb)!;
      return {
        conversation: { id: c.id, token: c.token, awb: c.awb, brand: c.brand, reason: c.reason, lang: c.lang, state: c.state, mode: c.mode, outcome: c.outcome, needs_ops: c.needs_ops, source: c.source, created_at: c.created_at },
        ndr, messages: store.messages(c.id),
        timeline: [{ type: 'DELIVERY_FAILED', detail: ndr.courier_remark || ndr.reason_code, at: Date.parse(ndr.attempted_at) },
          ...db.all<{ type: string; detail: string; at: number }>('SELECT type, detail, at FROM events WHERE tenant = ? AND awb = ? ORDER BY id', c.tenant, c.awb)],
        writes: outbox.live(c.tenant, c.ndr_id).map((w) => ({ action: w.action, status: w.status, attempts: w.attempts, actor: w.actor, body: JSON.parse(w.body) })),
      };
    });
    /** What the TMS itself says, on demand, so the desk can check that both sides agree. */
    ops.get<{ Params: { id: string } }>('/conversations/:id/tms', async (req, reply) => {
      const c = store.conversation(req.params.id);
      if (!c) return reply.code(404).send({ error: 'No such conversation' });
      return tenants.get(c.tenant).shipment(c.awb);
    });
    const act = (url: string, run: (id: string, body: any) => Promise<boolean>, why: string) => ops.post<{ Params: { id: string } }>(`/conversations/:id/${url}`, async (req, reply) =>
      ((await run(req.params.id, req.body ?? {})) ? { ok: true } : reply.code(409).send({ error: why })));
    act('takeover', (id) => engine.takeOver(id), 'This customer opted out, so nobody can message them.');
    act('release', (id) => engine.release(id), 'No such conversation.');
    act('messages', async (id, b) => typeof b.text === 'string' && !!b.text.trim() && engine.opsMessage(id, b.text), 'Take over the conversation before you reply.');
    ops.post<{ Params: { id: string }; Body: { action?: Action; body?: Record<string, unknown> } }>('/conversations/:id/action', async (req, reply) => {
      const { action, body } = req.body ?? {};
      if (!action || !ALL_ACTIONS.includes(action)) return reply.code(400).send({ error: 'Unknown action' });
      const clean = action === 'reattempt' ? { date: String(body?.date ?? ''), slot: String(body?.slot ?? '') }
        : action === 'address' ? { line1: String(body?.line1 ?? ''), landmark: body?.landmark ? String(body.landmark) : null, pincode: String(body?.pincode ?? '') }
        : action === 'rto' ? { reason: 'Confirmed with customer by ops desk' } : { mode: 'prepaid' };
      const r = await engine.opsAction(req.params.id, action, clean);
      return r.ok ? r : reply.code(409).send({ error: r.message });
    });

    ops.get('/brands', async () => db.all<{ brand: string }>('SELECT DISTINCT brand FROM shipments ORDER BY brand').map((b) => ({ brand: b.brand, ...store.brand(b.brand) })));
    ops.put<{ Params: { brand: string }; Body: Partial<BrandConfig> }>('/brands/:brand', async (req, reply) => {
      // Brand rules also steer the judges' test chats, so a visitor must not change them.
      if (role(req) === 'guest') return reply.code(403).send({ error: 'Brand rules are read-only in the open demo.' });
      const b = req.body ?? {};
      const actions = ALL_ACTIONS.filter((a) => b.actions?.includes(a));
      const languages = LANGS.filter((l: Lang) => b.languages?.includes(l));
      if (!languages.length) return reply.code(400).send({ error: 'Keep at least one language.' });
      store.saveBrand(req.params.brand, { tone: b.tone === 'formal' ? 'formal' : 'friendly', actions, languages });
      return { ok: true };
    });
    /** Creates a fresh failed delivery in the sandbox and opens the customer side of it. */
    ops.post<{ Body: { reason?: string; language?: string | null } }>('/demo', async (req, reply) => {
      if (!pilot) return reply.code(409).send({ error: 'Set TMS_API_KEY to create sandbox deliveries.' });
      if (role(req) === 'guest' && tooMany(`demo:${req.ip}`, 10)) return reply.code(429).send({ error: 'Too many test deliveries. Wait a minute.' });
      const ndr = await tenants.get(pilot).sandboxNdr({ reason_code: String(req.body?.reason ?? 'CUSTOMER_NOT_REACHABLE'), language: req.body?.language ?? null });
      const c = engine.start(pilot, ndr, await tenants.get(pilot).shipment(ndr.awb), 'demo');
      return { id: c.id, token: c.token };
    });
  }, { prefix: '/api/ops' });

  /* ---------- pages ---------- */
  app.get('/health', async () => ({ ok: true }));
  const dist = path.resolve(import.meta.dirname, '../web/dist');
  app.get('/*', async (req, reply) => {
    const url = decodeURIComponent(req.url.split('?')[0]!);
    if (url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
    const file = path.resolve(dist, `.${url}`);
    const inside = file.startsWith(dist + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile();
    const target = inside ? file : path.join(dist, 'index.html');
    if (!fs.existsSync(target)) return reply.code(503).send('The web app is not built. Run: npm run build');
    return reply.type(TYPES[path.extname(target)] ?? 'application/octet-stream')
      .header('cache-control', url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
      .header('referrer-policy', 'no-referrer').header('x-content-type-options', 'nosniff').header('x-frame-options', 'DENY').send(fs.readFileSync(target));
  });

  return { app, db, store, tenants, outbox, engine, poller, webhookPath: `/api/tms/webhook/${webhookSecret}` };
}
