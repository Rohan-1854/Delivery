import crypto from 'node:crypto';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { TmsClient, type TmsOptions } from './tms/client.ts';
import { LANGS, type Action, type Lang, type Ndr, type Outcome } from './types.ts';
import type { Slot } from './time.ts';
import type { Expecting } from './nlu/address.ts';

export type State = 'open' | 'confirm' | 'done' | 'closed' | 'opted_out';

export interface PendingAction { action: Action; body: Record<string, unknown> }
/** What the agent has gathered so far. */
export interface Memory {
  date?: string; slot?: Slot; line1?: string; landmark?: string; pincode?: string; city?: string;
  prepaid?: boolean; callFirst?: boolean; fixingAddress?: boolean;
  pending?: PendingAction[]; expecting?: Expecting; strikes?: number; tooFar?: number; badPins?: number; ackSent?: boolean;
  /** The readback the customer just said no to: saying yes to the same thing again confirms it. */
  declined?: string;
}

export interface Conversation {
  id: string; token: string; tenant: string; awb: string; ndr_id: string; brand: string; reason: string; source: string; lang: Lang;
  state: State; mode: 'agent' | 'human'; memory: string; outcome: Outcome | null; needs_ops: string | null;
  created_at: number; first_reply_at: number | null; last_in_at: number | null; last_out_at: number | null;
  reminded_at: number | null; resolved_at: number | null; updated_at: number;
}

export interface BrandConfig { tone: 'friendly' | 'formal'; actions: Action[]; languages: Lang[] }
export const ALL_ACTIONS: Action[] = ['reattempt', 'address', 'payment-mode', 'rto'];
export const DEFAULT_BRAND: BrandConfig = { tone: 'friendly', actions: ALL_ACTIONS, languages: LANGS };

export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(12).toString('base64url')}`;

/** Database helpers shared by the engine, the poller and the API. */
export class Store {
  readonly db: Db;
  readonly now: () => number;
  constructor(db: Db, now: () => number = Date.now) { this.db = db; this.now = now; }

  conversation(id: string) { return this.db.get<Conversation>('SELECT * FROM conversations WHERE id = ?', id); }
  shipment(tenant: string, awb: string): Ndr | undefined {
    const row = this.db.get<{ data: string }>('SELECT data FROM shipments WHERE tenant = ? AND awb = ?', tenant, awb);
    return row && (JSON.parse(row.data) as Ndr);
  }
  /** Returns true if this NDR was not known before. */
  saveNdr(tenant: string, n: Ndr, contactState: string, fresh: boolean): boolean {
    const known = this.db.get('SELECT 1 FROM shipments WHERE tenant = ? AND ndr_id = ?', tenant, n.ndr_id);
    if (known) return false;
    this.db.run(`INSERT INTO shipments (tenant, awb, ndr_id, brand, reason, data, phone_hash, fresh, seen_at, contact_state) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (tenant, awb) DO UPDATE SET ndr_id = excluded.ndr_id, reason = excluded.reason, data = excluded.data,
      fresh = excluded.fresh, seen_at = excluded.seen_at, contact_state = excluded.contact_state`,
    tenant, n.awb, n.ndr_id, n.brand, n.reason_code, JSON.stringify(n), sha(n.customer.phone), fresh ? 1 : 0, this.now(), contactState);
    this.event(tenant, n.awb, 'NDR_RECEIVED', n.reason_code);
    return true;
  }
  event(tenant: string, awb: string, type: string, detail = '') {
    this.db.run('INSERT INTO events (tenant, awb, type, detail, at) VALUES (?,?,?,?,?)', tenant, awb, type, detail, this.now());
  }
  message(convId: string, sender: 'agent' | 'customer' | 'ops', text: string) {
    const at = this.now();
    this.db.run('INSERT INTO messages (conv_id, sender, text, at) VALUES (?,?,?,?)', convId, sender, text, at);
    this.db.run(sender === 'customer'
      ? 'UPDATE conversations SET last_in_at = ?1, first_reply_at = coalesce(first_reply_at, ?1), updated_at = ?1 WHERE id = ?2'
      : 'UPDATE conversations SET last_out_at = ?1, updated_at = ?1 WHERE id = ?2', at, convId);
  }
  messages(convId: string) {
    return this.db.all<{ id: number; sender: string; text: string; at: number }>('SELECT id, sender, text, at FROM messages WHERE conv_id = ? ORDER BY id', convId);
  }
  update(id: string, fields: Partial<Omit<Conversation, 'id'>>) {
    const keys = Object.keys(fields) as (keyof typeof fields)[];
    if (!keys.length) return;
    this.db.run(`UPDATE conversations SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      ...keys.map((k) => fields[k] ?? null), this.now(), id);
  }
  brand(name: string): BrandConfig {
    const row = this.db.get<{ config: string }>('SELECT config FROM brands WHERE brand = ?', name);
    return row ? { ...DEFAULT_BRAND, ...(JSON.parse(row.config) as Partial<BrandConfig>) } : DEFAULT_BRAND;
  }
  saveBrand(name: string, c: BrandConfig) {
    this.db.run('INSERT INTO brands VALUES (?,?) ON CONFLICT (brand) DO UPDATE SET config = excluded.config', name, JSON.stringify(c));
  }
  /** Pilot customers opt out by phone, so the choice also covers their other orders. */
  isOptedOut(tenant: string, awb: string, byPhone: boolean): boolean {
    const phone = byPhone ? this.db.get<{ phone_hash: string }>('SELECT phone_hash FROM shipments WHERE tenant = ? AND awb = ?', tenant, awb)?.phone_hash : undefined;
    return !!this.db.get('SELECT 1 FROM optouts WHERE tenant = ? AND scope IN (?, ?)', tenant, `awb:${awb}`, `phone:${phone ?? '-'}`);
  }
  saveOptOut(tenant: string, awb: string, byPhone: boolean) {
    const add = (scope: string) => this.db.run('INSERT OR IGNORE INTO optouts VALUES (?,?,?)', tenant, scope, this.now());
    add(`awb:${awb}`);
    const row = this.db.get<{ phone_hash: string }>('SELECT phone_hash FROM shipments WHERE tenant = ? AND awb = ?', tenant, awb);
    if (byPhone && row) add(`phone:${row.phone_hash}`);
  }
}

/** One TMS client per API key. Keys are encrypted at rest so interrupted writes can resume after a restart. */
export class Tenants {
  private clients = new Map<string, TmsClient>();
  private readonly secret: Buffer;
  private readonly db: Db;
  private readonly cfg: Config;
  constructor(db: Db, cfg: Config) { this.db = db; this.cfg = cfg; this.secret = crypto.scryptSync(cfg.appSecret, 'dellivery-tenant-keys', 32); }

  /** `over` points one key at another TMS. Only demo mode uses it. */
  open(key: string, kind: 'pilot' | 'eval', over: Partial<TmsOptions> = {}): string {
    const id = sha(key).slice(0, 16);
    if (!this.clients.has(id)) {
      this.clients.set(id, this.client(key, over));
      this.db.run('INSERT INTO tenants VALUES (?,?,?) ON CONFLICT (id) DO UPDATE SET sealed_key = excluded.sealed_key', id, this.seal(key), kind);
    }
    return id;
  }
  get(id: string): TmsClient {
    let c = this.clients.get(id);
    if (!c) {
      const row = this.db.get<{ sealed_key: string }>('SELECT sealed_key FROM tenants WHERE id = ?', id);
      if (!row) throw new Error('Unknown TMS tenant');
      c = this.client(this.unseal(row.sealed_key));
      this.clients.set(id, c);
    }
    return c;
  }
  private client(key: string, over: Partial<TmsOptions> = {}) {
    return new TmsClient({ baseUrl: this.cfg.tmsUrl, key, rpm: this.cfg.tmsRpm, backgroundRpm: this.cfg.tmsBackgroundRpm, ...over });
  }
  private seal(text: string) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.secret, iv);
    const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  }
  private unseal(sealed: string) {
    const b = Buffer.from(sealed, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', this.secret, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  }
}
