import type { Config } from './config.ts';
import type { Store } from './store.ts';

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function metrics(store: Store, cfg: Config, source: string) {
  const where = source === 'all' ? '' : "WHERE source != 'eval'";
  const rows = store.db.all<{ id: string; reason: string; outcome: string | null; needs_ops: string | null; mode: string; first_reply_at: number | null; created_at: number; resolved_at: number | null; state: string }>(
    `SELECT id, reason, outcome, needs_ops, mode, first_reply_at, created_at, resolved_at, state FROM conversations ${where}`);
  const rescued = (o: string | null) => o === 'reattempt' || o === 'address_update' || o === 'prepaid';
  const contacted = rows.length;
  const rescuedCount = rows.filter((r) => rescued(r.outcome)).length;
  const inWhere = source === 'all' ? '' : "AND conv_id IN (SELECT id FROM conversations WHERE source != 'eval')";
  const llm = store.db.get<{ inr: number; calls: number }>(`SELECT coalesce(sum(inr),0) inr, count(*) calls FROM llm_calls WHERE 1 ${inWhere}`)!;
  const sent = store.db.get<{ n: number }>(`SELECT count(*) n FROM messages WHERE sender != 'customer' ${inWhere}`)!.n;
  const messagingInr = sent * cfg.whatsappInrPerMessage;
  const byReason = [...new Set(rows.map((r) => r.reason))].sort().map((reason) => {
    const mine = rows.filter((r) => r.reason === reason);
    return { reason, contacted: mine.length, rescued: mine.filter((r) => rescued(r.outcome)).length };
  });
  return {
    contacted,
    replied: rows.filter((r) => r.first_reply_at).length,
    resolved: rows.filter((r) => r.resolved_at).length,
    rescued: rescuedCount,
    rescuedPct: contacted ? (100 * rescuedCount) / contacted : null,
    returned: rows.filter((r) => r.outcome === 'rto').length,
    optedOut: rows.filter((r) => r.state === 'opted_out').length,
    needsOps: rows.filter((r) => r.needs_ops && r.mode === 'agent').length,
    withOps: rows.filter((r) => r.mode === 'human').length,
    medianResolveMs: median(rows.filter((r) => r.resolved_at).map((r) => r.resolved_at! - r.created_at)),
    unsentWrites: store.db.get<{ n: number }>("SELECT count(*) n FROM outbox WHERE status IN ('pending','sending')")!.n,
    llmCalls: llm.calls, llmInr: llm.inr, messagesSent: sent, messagingInr,
    inrPerRescue: rescuedCount ? (llm.inr + messagingInr) / rescuedCount : null,
    byReason,
  };
}
