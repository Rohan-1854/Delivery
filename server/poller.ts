import type { Config } from './config.ts';
import type { Engine } from './engine.ts';
import type { Store, Tenants } from './store.ts';
import type { Ndr } from './types.ts';

const FULL_SCAN_EVERY = 30 * 60_000;

/** Reads the NDR feed and starts conversations. The webhook is only a hint: it drops events, so polling is the source of truth. */
export class Poller {
  private lastFull = 0;
  private busy = false;
  private contacting = false;
  status = { lastSync: 0, lastError: '', openInTms: 0 };
  private readonly cfg: Config; private readonly store: Store; private readonly tenants: Tenants; private readonly engine: Engine;
  readonly tenant: string;
  constructor(cfg: Config, store: Store, tenants: Tenants, engine: Engine, tenant: string) {
    this.cfg = cfg; this.store = store; this.tenants = tenants; this.engine = engine; this.tenant = tenant;
  }

  async poll() {
    if (this.busy) return;
    this.busy = true;
    try {
      // Until one full sync has finished, everything in the feed is backlog. A restart halfway must not turn it into "new".
      const first = !this.store.db.get('SELECT 1 FROM meta WHERE name = ?', `synced:${this.tenant}`);
      const full = first || Date.now() - this.lastFull > FULL_SCAN_EVERY;
      const client = this.tenants.get(this.tenant);
      const head = await client.ndrPage(1);
      this.status.openInTms = head.total;
      const save = (rows: Ndr[]) => this.store.db.tx(() => {
        for (const n of rows) this.store.saveNdr(this.tenant, n, first ? 'backlog' : 'waiting', !first);
      });
      save(head.data);
      // New NDRs are added at the end of the feed, so between full scans the last pages are enough.
      // Rows shift forward as NDRs close, which can hide some from one pass. The regular full scan picks those up.
      const pages = Math.ceil(head.total / 50);
      for (let p = full ? 2 : Math.max(2, pages - 1); p <= pages; p++) save((await client.ndrPage(p)).data);
      if (full) this.lastFull = Date.now();
      if (first) {
        this.store.db.run(`UPDATE shipments SET contact_state = 'waiting' WHERE tenant = ?1 AND awb IN (
          SELECT awb FROM shipments WHERE tenant = ?1 AND contact_state = 'backlog' ORDER BY json_extract(data, '$.attempted_at') DESC LIMIT ?2)`, this.tenant, this.cfg.backlogContacts);
        this.store.db.run('INSERT INTO meta VALUES (?, ?)', `synced:${this.tenant}`, String(Date.now()));
      }
      this.status.lastSync = Date.now();
      this.status.lastError = '';
    } catch (e) {
      this.status.lastError = (e as Error).message;
    } finally { this.busy = false; }
  }

  /** Contacts waiting customers, newest NDRs first. */
  async contact(limit = 20) {
    if (this.contacting) return;
    this.contacting = true;
    try {
      const rows = this.store.db.all<{ awb: string; data: string }>(
        "SELECT awb, data FROM shipments WHERE tenant = ? AND contact_state = 'waiting' ORDER BY fresh DESC, json_extract(data, '$.attempted_at') DESC LIMIT ?", this.tenant, limit);
      for (const r of rows) {
        // The TMS is asked first, because an opt-out or a booking may exist that this database does not know about.
        const shipment = await this.tenants.get(this.tenant).shipment(r.awb, 'background');
        this.engine.start(this.tenant, JSON.parse(r.data) as Ndr, shipment, 'pilot');
      }
    } catch (e) {
      this.status.lastError = (e as Error).message;
    } finally { this.contacting = false; }
  }

  /** The webhook body is not trusted. We only take the AWB from it and read the NDR from the TMS. */
  async onWebhook(awb: string) {
    const ndr = await this.tenants.get(this.tenant).ndrByAwb(awb);
    if (ndr && this.store.saveNdr(this.tenant, ndr, 'waiting', true)) await this.contact(1);
  }
}
