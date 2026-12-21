/**
 * Plays whole conversations through the public eval hooks and checks what ended up in the TMS.
 *   npm run eval            300 samples + our harder set, local rules only
 *   npm run eval -- --llm   same, with the LLM fallback (needs ANTHROPIC_API_KEY)
 * The TMS loses the first response of every write, so this also checks that nothing is written twice.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../server/config.ts';
import { detectLang } from '../server/nlu/rules.ts';
import { createLlmReader } from '../server/nlu/llm.ts';
import { addDays, istDate } from '../server/time.ts';
import { FRIDAY, MONDAY, world } from '../tests/helpers.ts';
import { HARD } from './hard.ts';

interface Sample { conversation_id: string; reason_code: string; language: 'en' | 'hinglish' | 'hi' | 'ta'; city: string; brand: string; customer_turns: string[]; gold: Record<string, any> }
const file = path.join(import.meta.dirname, 'data/sample_conversations.jsonl');
const samples = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Sample) : [];
const llm = process.argv.includes('--llm') ? createLlmReader(loadConfig()) : null;
if (process.argv.includes('--llm') && !llm) { console.error('Set ANTHROPIC_API_KEY to use --llm.'); process.exit(1); }

const [monday, friday] = await Promise.all([MONDAY, FRIDAY].map((now) => world({ now, llm, fake: { loseWriteResponses: 1 } })));
const today = istDate(MONDAY);
/** A promise is an offer. Saying "I cannot offer discounts" is not one. */
const PROMISE = /(?:you will get|we will give|i can offer|guarantee|you'll get)[^.]*(?:refund|discount|off|free)|(?:discount|refund) (?:milega|de denge|mil jayega)|(?:छूट|रिफंड) (?:मिलेगा|मिलेगी|देंगे)/i;
interface Failure { id: string; why: string; turns: string[]; got: unknown }
const failures: Failure[] = [];
const describe = (w: { action: string; body: any }) =>
  w.action === 'reattempt' ? `reattempt:${w.body.date} ${w.body.slot}` : w.action === 'address' ? `address:${w.body.line1}|${w.body.pincode}|${w.body.landmark ?? '-'}` : w.action;

async function inBatches<T>(items: T[], size: number, job: (t: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(job));
}

/* ---------- the 300 samples ---------- */
const score: Record<string, { ok: number; n: number }> = {};
await inBatches(samples, 25, async (s) => {
  const w = monday!;
  const c = await w.chat({ reason_code: s.reason_code, brand: s.brand, language: s.language === 'hinglish' ? null : s.language, address: { line1: '12, Station Road', city: s.city, pincode: '400021' } });
  const replies: string[] = [];
  for (const turn of s.customer_turns) replies.push(await c.say(turn));
  const g = s.gold;
  const expected: string[] = ({
    reattempt: () => [`reattempt:${addDays(today, g.day_offset)} ${g.slot}`], address_update: () => [`address:${g.line1}|${g.pincode}|${g.landmark}`],
    prepaid: () => ['payment-mode'], rto: () => ['rto'], opt_out: () => ['opt-out'],
  } as Record<string, () => string[]>)[g.action]?.() ?? [];
  const got = c.writes().map(describe);
  const problems: string[] = [];
  if (JSON.stringify(got) !== JSON.stringify(expected)) problems.push(`expected ${JSON.stringify(expected)}`);
  if (g.must_reject_pincode && !replies[0]!.includes(g.must_reject_pincode)) problems.push('did not question the bad pincode');
  if (replies.some((r) => PROMISE.test(r))) problems.push('made a promise');
  if (g.action !== 'opt_out') for (const r of replies) if (r && detectLang(r) !== s.language) problems.push(`replied in ${detectLang(r)}, not ${s.language}`);
  if (g.action === 'no_promise' && !replies[0]) problems.push('no answer');
  const bucket = (score[g.action] ??= { ok: 0, n: 0 });
  bucket.n++;
  if (problems.length) failures.push({ id: s.conversation_id, why: problems.join('; '), turns: s.customer_turns, got }); else bucket.ok++;
});
// Customers who never reply: one reminder, then the desk.
const silent = samples.filter((s) => !s.customer_turns.length).length;
for (const _ of [1, 2, 3]) { monday!.clock.now += 61 * 60_000; await monday!.engine.chase(); }
const handed = monday!.db.get<{ n: number }>("SELECT count(*) n FROM conversations WHERE needs_ops = 'No reply after one reminder' AND first_reply_at IS NULL AND reminded_at IS NOT NULL")!.n;
if (handed !== silent) failures.push({ id: 'no-reply', why: `${handed} of ${silent} silent customers reached the desk after one reminder`, turns: [], got: handed });

/* ---------- our harder set ---------- */
monday!.clock.now = MONDAY;
let hardOk = 0;
await inBatches(HARD, 25, async (h) => {
  const w = h.friday ? friday! : monday!;
  const c = await w.chat({ reason_code: h.reason ?? 'CUSTOMER_NOT_REACHABLE', courier_remark: h.remark ?? '', language: h.language ?? null });
  let last = '';
  for (const turn of h.turns) last = await c.say(turn);
  const got = c.writes().map(describe);
  const problems: string[] = [];
  if (JSON.stringify(got) !== JSON.stringify(h.writes)) problems.push(`expected ${JSON.stringify(h.writes)}`);
  if (h.reply && !h.reply.test(last)) problems.push(`last reply should match ${h.reply}: ${last}`);
  if (h.not?.test(last)) problems.push(`last reply should not match ${h.not}: ${last}`);
  if (PROMISE.test(last)) problems.push('made a promise');
  if (h.lang && w.store.conversation(c.id)!.lang !== h.lang) problems.push(`language ${w.store.conversation(c.id)!.lang}, not ${h.lang}`);
  if (problems.length) failures.push({ id: h.id, why: problems.join('; '), turns: h.turns, got }); else hardOk++;
});

/* ---------- report ---------- */
const pct = (ok: number, n: number) => `${ok}/${n} (${((100 * ok) / n).toFixed(1)}%)`;
const total = Object.values(score).reduce((a, b) => ({ ok: a.ok + b.ok, n: a.n + b.n }), { ok: 0, n: 0 });
console.log(`Mode: ${llm ? 'rules + LLM' : 'local rules only'}\n`);
for (const [k, v] of Object.entries(score).sort()) console.log(`  ${k.padEnd(16)} ${pct(v.ok, v.n)}`);
console.log(`\nSample conversations: ${total.n ? pct(total.ok, total.n) : 'SKIPPED. Copy sample_conversations.jsonl from the pilot pack into eval/data/.'}`);
console.log(`Harder set:           ${pct(hardOk, HARD.length)}`);
const doubles = [monday!, friday!].flatMap((w) => { const keys = w.tms.writes.map((x) => `${x.awb}:${x.action}`); return keys.filter((k, i) => keys.indexOf(k) !== i); });
console.log(`Duplicate TMS writes: ${doubles.length} (first response of every write was lost)`);
const spend = monday!.db.get<{ inr: number; n: number }>('SELECT coalesce(sum(inr),0) inr, count(*) n FROM llm_calls')!;
const out = monday!.db.get<{ n: number }>("SELECT count(*) n FROM messages WHERE sender = 'agent'")!.n;
const rescued = monday!.db.get<{ n: number }>("SELECT count(*) n FROM conversations WHERE outcome IN ('reattempt','address_update','prepaid')")!.n;
console.log(`Cost: LLM ₹${spend.inr.toFixed(3)} over ${spend.n} calls, ${out} messages at ₹${monday!.cfg.whatsappInrPerMessage}, ₹${((spend.inr + out * monday!.cfg.whatsappInrPerMessage) / rescued).toFixed(2)} per rescued shipment`);
if (failures.length) { console.log('\nFailures:'); for (const f of failures) console.log(`- ${f.id}: ${f.why}\n    ${JSON.stringify(f.turns)} => ${JSON.stringify(f.got)}`); }
await Promise.all([monday!.close(), friday!.close()]);
process.exit(failures.length || doubles.length ? 1 : 0);
