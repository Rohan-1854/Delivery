import type { Store, Tenants } from './store.ts';
import { TmsError } from './tms/client.ts';
import type { Action, TmsShipment } from './types.ts';

export interface OutboxRow {
  id: number; tenant: string; awb: string; ndr_id: string; conv_id: string; action: Action; body: string; idem_key: string;
  status: 'pending' | 'sending' | 'done' | 'rejected' | 'cancelled'; attempts: number; next_at: number; notify: number;
  response: string | null; error: string | null; actor: string; created_at: number; done_at: number | null;
}
export type WriteResult =
  | { status: 'done'; shipment: TmsShipment }
  | { status: 'rejected'; code: string }
  /** The TMS has not confirmed yet. We keep trying with the same key. */
  | { status: 'waiting' };

const LABEL: Record<Action, string> = {
  reattempt: 'Re-attempt', address: 'Address update', 'payment-mode': 'Switch to prepaid', rto: 'Return to origin', 'opt-out': 'Opt-out',
};

/**
 * Every TMS write is saved here, with its idempotency key, before the first network call.
 * A lost response, a timeout or a crash leaves a row that is retried with the same key, so the TMS applies it once.
 */
export class Outbox {
  private readonly store: Store;
  private readonly tenants: Tenants;
  private running = new Map<number, Promise<WriteResult>>();
  /** Called when a write that a customer was told to wait for settles in the background. */
  onSettled: (row: OutboxRow, result: WriteResult) => void = () => {};

  constructor(store: Store, tenants: Tenants) {
    this.store = store; this.tenants = tenants;
    // A crash mid-send leaves "sending". We cannot know if the TMS applied it; retrying with the same key is safe.
    // The request that was going to answer the customer died with the old process, so the queue has to tell them.
    store.db.run("UPDATE outbox SET status = 'pending', next_at = 0, notify = 1 WHERE status IN ('pending','sending')");
  }

  /** Returns null when a live write of this kind already exists. The database enforces this, not just this check. */
  enqueue(c: { id: string; tenant: string; awb: string; ndr_id: string }, action: Action, body: unknown, actor: string): OutboxRow | null {
    const { db } = this.store;
    const used = db.get<{ n: number }>('SELECT count(*) n FROM outbox WHERE tenant = ? AND ndr_id = ? AND action = ?', c.tenant, c.ndr_id, action)!.n;
    try {
      // The key comes from the NDR and the action, never from a random value, so even a lost database cannot book twice.
      const { lastInsertRowid } = db.run(
        'INSERT INTO outbox (tenant, awb, ndr_id, conv_id, action, body, idem_key, actor, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        c.tenant, c.awb, c.ndr_id, c.id, action, JSON.stringify(body), `${c.ndr_id}:${action}:${used + 1}`, actor, this.store.now());
      return this.row(Number(lastInsertRowid))!;
    } catch (e) {
      if (/UNIQUE constraint/.test((e as Error).message)) return null;
      throw e;
    }
  }
  row(id: number) { return this.store.db.get<OutboxRow>('SELECT * FROM outbox WHERE id = ?', id); }
  live(tenant: string, ndrId: string) {
    return this.store.db.all<OutboxRow>("SELECT * FROM outbox WHERE tenant = ? AND ndr_id = ? AND status NOT IN ('rejected','cancelled') ORDER BY id", tenant, ndrId);
  }
  /** Drops writes that never left this server. Anything already attempted may have been applied, so it must finish. */
  cancelUnsent(tenant: string, ndrId: string) {
    this.store.db.run("UPDATE outbox SET status = 'cancelled' WHERE tenant = ? AND ndr_id = ? AND status = 'pending' AND attempts = 0", tenant, ndrId);
  }

  send(row: OutboxRow, waitMs: number): Promise<WriteResult> {
    const existing = this.running.get(row.id);
    if (existing) return existing;
    const job = this.attempt(row, waitMs).finally(() => this.running.delete(row.id));
    this.running.set(row.id, job);
    return job;
  }

  private async attempt(row: OutboxRow, waitMs: number): Promise<WriteResult> {
    const { db } = this.store;
    const bump = () => db.run("UPDATE outbox SET status = 'sending', attempts = attempts + 1 WHERE id = ?", row.id);
    bump();
    try {
      const shipment = await this.tenants.get(row.tenant).write(row.awb, row.action, JSON.parse(row.body), row.idem_key, Date.now() + waitMs, (e) => {
        this.store.event(row.tenant, row.awb, 'TMS_RETRY', `${LABEL[row.action]}: ${e.code}, same key`);
        bump();
      });
      const body = JSON.parse(row.body) as { date?: string; slot?: string };
      const booked = shipment.next_attempt;
      if (row.action === 'reattempt' && booked && (booked.date !== body.date || booked.slot !== body.slot)) {
        // The key was used before for another slot. The TMS kept the first booking, so we must not claim the new one.
        // The row stays "done" so the one-booking rule still blocks any further attempt.
        db.run("UPDATE outbox SET status = 'done', body = ?, response = ?, error = 'ALREADY_BOOKED', done_at = ? WHERE id = ?",
          JSON.stringify(booked), JSON.stringify(shipment), this.store.now(), row.id);
        this.store.event(row.tenant, row.awb, 'TMS_KEPT_EARLIER_BOOKING', `${booked.date} ${booked.slot}`);
        return { status: 'rejected', code: 'ALREADY_BOOKED' };
      }
      db.run("UPDATE outbox SET status = 'done', response = ?, error = NULL, done_at = ? WHERE id = ?", JSON.stringify(shipment), this.store.now(), row.id);
      this.store.event(row.tenant, row.awb, 'TMS_UPDATED', LABEL[row.action] + (body.date ? `: ${body.date} ${body.slot}` : ''));
      return { status: 'done', shipment };
    } catch (e) {
      const err = e instanceof TmsError ? e : new TmsError(0, 'INTERNAL', 'Unexpected error', true);
      if (!err.ambiguous && err.status !== 429 && err.status !== 408) return this.reject(row, err.code);
      const attempts = this.row(row.id)!.attempts;
      const delay = Math.min(300_000, 2_000 * 2 ** Math.floor(attempts / 5));
      db.run("UPDATE outbox SET status = 'pending', next_at = ?, error = ? WHERE id = ?", Date.now() + delay, err.code, row.id);
      return { status: 'waiting' };
    }
  }
  private reject(row: OutboxRow, code: string): WriteResult {
    this.store.db.run("UPDATE outbox SET status = 'rejected', error = ?, done_at = ? WHERE id = ?", code, this.store.now(), row.id);
    this.store.event(row.tenant, row.awb, 'TMS_REJECTED', `${LABEL[row.action]}: ${code}`);
    return { status: 'rejected', code };
  }

  /** Resends unfinished writes, oldest first and one at a time per shipment so their order is kept. */
  async drain() {
    const due = this.store.db.all<OutboxRow>(`SELECT * FROM outbox o WHERE status = 'pending' AND next_at <= ? AND NOT EXISTS (
      SELECT 1 FROM outbox p WHERE p.tenant = o.tenant AND p.ndr_id = o.ndr_id AND p.id < o.id AND p.status IN ('pending','sending')) ORDER BY id LIMIT 10`, Date.now());
    await Promise.all(due.filter((r) => !this.running.has(r.id)).map(async (r) => {
      const result = await this.send(r, 30_000);
      if (result.status !== 'waiting' && this.row(r.id)!.notify) this.onSettled(r, result);
    }));
  }
}
