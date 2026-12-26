import type { Config } from './config.ts';
import { cityForPincode, isHouseOnly, type Expecting } from './nlu/address.ts';
import type { LlmReader } from './nlu/llm.ts';
import { normalise, understand, type Understanding } from './nlu/rules.ts';
import type { Outbox, OutboxRow, WriteResult } from './outbox.ts';
import { maskForLlm } from './pii.ts';
import { newId, type Conversation, type Memory, type PendingAction, type Store, type Tenants } from './store.ts';
import { say, type OrderFacts, type Say } from './templates.ts';
import { dateProblem, firstSlot, istDate, openDates, type Slot } from './time.ts';
import type { Action, Address, Lang, Ndr, Outcome, TmsShipment } from './types.ts';

const OUTCOME: Record<Action, Outcome> = { reattempt: 'reattempt', address: 'address_update', 'payment-mode': 'prepaid', rto: 'rto', 'opt-out': 'opt_out' };

/** Everything one turn needs. Handlers read and change `mem`, and return the replies. */
interface Turn { c: Conversation; ndr: Ndr; mem: Memory; t: Say; facts: OrderFacts; u: Understanding; text: string }

export class Engine {
  private readonly cfg: Config;
  private readonly store: Store;
  private readonly tenants: Tenants;
  private readonly outbox: Outbox;
  private readonly llm: LlmReader | null;
  private queues = new Map<string, Promise<unknown>>();

  constructor(cfg: Config, store: Store, tenants: Tenants, outbox: Outbox, llm: LlmReader | null) {
    this.cfg = cfg; this.store = store; this.tenants = tenants; this.outbox = outbox; this.llm = llm;
    outbox.onSettled = (row, result) => { void this.exclusive(row.conv_id, async () => this.tellSettled(row, result)); };
    // Messages that arrived just before a restart and were never answered. A person picks these up, unless a queued write will answer.
    for (const c of store.db.all<Conversation>(`SELECT * FROM conversations c WHERE state IN ('open','confirm') AND mode = 'agent' AND needs_ops IS NULL
      AND last_in_at > coalesce(last_out_at, 0) AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.conv_id = c.id AND o.status IN ('pending','sending'))`)) {
      this.toOps(c, 'Not answered because of a restart');
    }
  }

  /** One thing at a time per conversation, so a double-tap or an ops takeover cannot interleave with a reply. */
  exclusive<T>(convId: string, job: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(convId) ?? Promise.resolve()).catch(() => {}).then(job);
    const settled = next.catch(() => {});
    this.queues.set(convId, settled);
    void settled.then(() => { if (this.queues.get(convId) === settled) this.queues.delete(convId); });
    return next;
  }

  /* ---------- starting ---------- */

  /** Starts, or returns, the single conversation for an NDR. */
  start(tenant: string, ndr: Ndr, shipment: TmsShipment, source: 'pilot' | 'eval' | 'demo'): Conversation {
    const { store } = this;
    const existing = store.db.get<Conversation>('SELECT * FROM conversations WHERE tenant = ? AND ndr_id = ?', tenant, ndr.ndr_id);
    if (existing) return existing;
    const brand = store.brand(ndr.brand);
    const preferred: Lang = ndr.customer.preferred_language === 'hi' || ndr.customer.preferred_language === 'ta' ? ndr.customer.preferred_language : 'en';
    const lang = brand.languages.includes(preferred) ? preferred : 'en';
    const id = newId('conv');
    const now = store.now();
    store.saveNdr(tenant, ndr, 'contacted', true);
    store.db.run(`INSERT INTO conversations (id, token, tenant, awb, ndr_id, brand, reason, source, lang, state, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, id, newId('chat'), tenant, ndr.awb, ndr.ndr_id, ndr.brand, ndr.reason_code, source, lang, 'open', now, now);
    store.db.run("UPDATE shipments SET contact_state = 'contacted' WHERE tenant = ? AND awb = ?", tenant, ndr.awb);

    if (shipment.opted_out || store.isOptedOut(tenant, ndr.awb, source === 'pilot')) {
      store.update(id, { state: 'opted_out', outcome: 'opt_out', resolved_at: now });
      store.event(tenant, ndr.awb, 'NOT_CONTACTED', 'Customer opted out earlier');
      return store.conversation(id)!;
    }
    const t = say(lang, brand.tone === 'formal');
    if (shipment.status === 'REATTEMPT_SCHEDULED' && shipment.next_attempt) {
      store.update(id, { state: 'done', needs_ops: null });
      store.message(id, 'agent', t.alreadyBooked(shipment.next_attempt.date, shipment.next_attempt.slot));
      return store.conversation(id)!;
    }
    if (shipment.status === 'RTO_CONFIRMED') {
      store.update(id, { state: 'done' });
      store.message(id, 'agent', t.doneRto());
      return store.conversation(id)!;
    }
    const mem: Memory = { fixingAddress: ndr.reason_code === 'ADDRESS_ISSUE', expecting: ndr.reason_code === 'ADDRESS_ISSUE' ? 'address' : ndr.reason_code === 'CUSTOMER_REFUSED' || ndr.reason_code === 'COD_NOT_READY' ? 'choice' : 'slot' };
    store.update(id, { memory: JSON.stringify(mem) });
    store.message(id, 'agent', t.opening(ndr.reason_code, facts(ndr), ndr.courier_remark ?? ''));
    store.event(tenant, ndr.awb, 'CUSTOMER_CONTACTED', source === 'pilot' ? '' : source);
    return store.conversation(id)!;
  }

  /* ---------- one customer message ---------- */

  receive(convId: string, text: string): Promise<string[]> {
    return this.exclusive(convId, () => this.handle(convId, text.trim().slice(0, 1000)));
  }

  private async handle(convId: string, text: string): Promise<string[]> {
    const { store } = this;
    const c = store.conversation(convId);
    if (!c || !text) return [];
    store.message(c.id, 'customer', text);
    store.event(c.tenant, c.awb, 'CUSTOMER_REPLIED');
    if (c.state === 'opted_out') return [];

    const ndr = store.shipment(c.tenant, c.awb)!;
    const mem = JSON.parse(c.memory) as Memory;
    const brand = store.brand(c.brand);
    let u = understand(text, { now: store.now(), expecting: mem.expecting ?? null });
    if (u.unsure && c.mode === 'agent') u = await this.askLlm(c, ndr, mem, text, u);
    const lang = u.lang && brand.languages.includes(u.lang) ? u.lang : c.lang;
    if (lang !== c.lang) store.update(c.id, { lang });
    const t = say(lang, brand.tone === 'formal');
    const turn: Turn = { c: { ...c, lang }, ndr, mem, t, facts: facts(ndr), u, text };

    // STOP works at any point, including while a person has taken over.
    if (u.intent === 'opt_out') return this.optOut(turn);
    if (c.mode === 'human') return [];

    const replies = await this.decide(turn);
    const latest = store.conversation(c.id)!;
    if (latest.state === 'open' || latest.state === 'confirm') store.update(c.id, { state: mem.pending?.length ? 'confirm' : 'open' });
    store.update(c.id, { memory: JSON.stringify(mem) });
    for (const r of replies) store.message(c.id, 'agent', r);
    return replies;
  }

  /** Second opinion for unclear messages. Sees masked text only, and can never see an address. */
  private async askLlm(c: Conversation, ndr: Ndr, mem: Memory, text: string, u: Understanding): Promise<Understanding> {
    if (!this.llm) return u;
    const masked = maskForLlm(normalise(text), { name: ndr.customer.name });
    if (masked === null || mem.expecting === 'address' || mem.expecting === 'line1') return u;
    const topic = mem.pending?.length ? `confirming: ${mem.pending.map((p) => p.action).join(' and ')}`
      : ({ slot: 'which day and time to deliver', choice: 'whether they still want the parcel, and how', pincode: 'the pincode', landmark: 'a landmark' } as Record<string, string>)[mem.expecting ?? ''] ?? 'the failed delivery';
    const started = Date.now();
    const log = (ok: boolean, output: string, i = 0, o = 0) => this.store.db.run(
      'INSERT INTO llm_calls (conv_id, masked_input, output, ok, input_tokens, output_tokens, inr, ms, at) VALUES (?,?,?,?,?,?,?,?,?)', c.id, masked, output, ok ? 1 : 0, i, o,
      ((i * this.cfg.llmInputUsdPerMTok + o * this.cfg.llmOutputUsdPerMTok) / 1e6) * this.cfg.usdInr, Date.now() - started, this.store.now());
    try {
      const r = await this.llm(masked, topic, this.store.now());
      log(!!r.understanding, r.output, r.inputTokens, r.outputTokens);
      const v = r.understanding;
      if (!v || v.intent === 'unknown') return u;
      return { ...u, date: undefined, slot: undefined, anySlot: undefined, badSlot: undefined, wantsPrepaid: v.intent === 'prepaid', ...v, unsure: false };
    } catch (e) {
      log(false, `error: ${(e as Error).name}`);
      return u;
    }
  }

  private async decide(turn: Turn): Promise<string[]> {
    const { c, mem, t, u, facts: f } = turn;
    if (c.state === 'done') return this.afterDone(turn);
    if (c.state === 'closed') {
      // We ended the chat politely. Only a real request reopens it.
      if (!['reattempt', 'address', 'prepaid', 'rto', 'not_ordered', 'human'].includes(u.intent)) return [];
      this.store.update(c.id, { state: 'open', outcome: null, resolved_at: null });
      c.state = 'open';
    }

    switch (u.intent) {
      case 'discount': return [t.noPromise() + (mem.pending?.length ? ` ${this.currentQuestion(turn)}` : '')];
      case 'abuse':
        mem.pending = undefined;
        this.store.update(c.id, { state: 'closed', outcome: c.outcome ?? 'closed_politely', resolved_at: c.resolved_at ?? this.store.now() });
        this.store.event(c.tenant, c.awb, 'CLOSED_POLITELY');
        return [t.abuse()];
      case 'human': this.toOps(c, 'Customer asked for a person'); return [t.human()];
      case 'already_paid': this.toOps(c, 'Customer says the order is already paid'); return [t.alreadyPaid()];
    }

    const pending = mem.pending ?? [];
    if (pending.length) {
      const settled = await this.answerToReadback(turn, pending);
      if (settled) return settled;
    }
    switch (u.intent) {
      case 'rto': case 'not_ordered': return this.offerRto(turn, u.intent === 'not_ordered');
      case 'order_info': return [`${t.orderInfo(f)} ${this.currentQuestion(turn)}`];
      case 'greeting': return [this.currentQuestion(turn)];
      case 'thanks': return [t.welcome()];
      case 'off_topic': return this.lost(turn, t.offTopic());
      case 'reattempt': case 'address': case 'prepaid': return this.collect(turn);
    }
    // No clear request. A bare yes or no still answers the question we asked.
    if (u.confirm === 'yes') {
      if (mem.expecting === 'choice' && c.reason === 'COD_NOT_READY') return [this.currentQuestion(turn)];
      if (mem.expecting === 'choice') { mem.expecting = 'slot'; return [t.askWhen()]; }
      if (c.outcome) return this.lost(turn, '');
      return [this.currentQuestion(turn)];
    }
    if (u.confirm === 'no') {
      if (mem.expecting === 'choice' && c.reason === 'CUSTOMER_REFUSED') return this.offerRto(turn, false);
      if (c.outcome) return [t.welcome()];
    }
    return this.lost(turn, t.notClear());
  }

  /** The customer is replying to "is that correct?". Returns null when the message is a new request instead. */
  private async answerToReadback(turn: Turn, pending: PendingAction[]): Promise<string[] | null> {
    const { mem, t, u, text } = turn;
    const isRto = pending[0]!.action === 'rto';
    if (isRto) {
      const choice = normalise(text).replace(/\W/g, '');
      if (choice === '1') return this.execute(turn, pending);
      if (choice === '2') { mem.pending = undefined; mem.expecting = 'slot'; return [t.askWhen()]; }
      // "Vendaam" alone could mean "do not want it" or "do not return it".
      if (/^[\s.!]*(?:வேண்டாம்|venda+m)[\s.!]*$/i.test(normalise(text))) return [t.clarifyRto()];
      if (u.intent === 'rto' || u.intent === 'not_ordered') return this.execute(turn, pending);
      if (u.intent === 'reattempt' || u.intent === 'address' || u.intent === 'prepaid') { mem.pending = undefined; return null; }
      if (u.confirm === 'yes') return this.execute(turn, pending);
      if (u.confirm === 'no') { mem.pending = undefined; mem.expecting = 'slot'; return [t.askWhen()]; }
      return null;
    }
    if (u.intent === 'rto' || u.intent === 'not_ordered') return null;
    const changed = this.differs(turn, pending);
    if (!changed && u.confirm !== 'no' && (u.confirm === 'yes' || (u.intent === 'prepaid' && pending.some((p) => p.action === 'payment-mode')))) return this.execute(turn, pending);
    if (changed) return null;
    if (u.confirm === 'no') {
      const kinds = pending.map((p) => p.action);
      if (kinds.includes('reattempt')) { mem.date = undefined; mem.slot = undefined; }
      if (kinds.includes('payment-mode')) mem.prepaid = false;
      mem.declined = JSON.stringify(pending);
      mem.pending = undefined;
      mem.expecting = kinds.includes('address') ? 'address' : 'slot';
      return [t.whatToChange()];
    }
    return null;
  }

  /** Does the message contain anything other than what we just read back? */
  private differs({ u, mem }: Turn, pending: PendingAction[]): boolean {
    const a = u.address;
    if (u.date && u.date !== mem.date) return true;
    if (u.slot && u.slot !== mem.slot) return true;
    if (u.badSlot || (a.pincode && a.pincode !== mem.pincode) || a.badPincode) return true;
    if ((a.line1 && a.line1 !== mem.line1) || (a.landmark && a.landmark !== mem.landmark)) return true;
    return !!u.wantsPrepaid && !pending.some((p) => p.action === 'payment-mode');
  }

  /* ---------- gathering details ---------- */

  private async collect(turn: Turn): Promise<string[]> {
    const { c, ndr, mem, t, u } = turn;
    const now = this.store.now();
    mem.pending = undefined;
    mem.strikes = 0;
    const a = u.address;
    const gaveAddress = !!(a.line1 || a.landmark || a.pincode || a.badPincode);
    if (u.intent === 'address' || gaveAddress) mem.fixingAddress = true;
    if (u.addressOk && !gaveAddress) mem.fixingAddress = false;
    if (a.line1) mem.line1 = isHouseOnly(a.line1) && /house number/i.test(ndr.courier_remark ?? '')
      ? `${a.line1}, ${ndr.address.line1.replace(/^\d+\s*,\s*/, '')}` : a.line1;
    if (a.landmark) mem.landmark = a.landmark;
    if (a.city) mem.city = a.city;
    if (a.pincode) mem.pincode = a.pincode;
    if (u.wantsPrepaid || u.intent === 'prepaid') mem.prepaid = true;
    if (u.callFirst) mem.callFirst = true;
    if (u.date) mem.date = u.date;
    if (u.slot) mem.slot = u.slot;
    if (u.anySlot) {
      mem.date ??= openDates(now).find((d) => d > istDate(now)) ?? openDates(now)[0];
      if (mem.date && !dateProblem(mem.date, undefined, now)) mem.slot ??= firstSlot(mem.date, now);
    }

    const blocked = this.blocked(turn);
    if (blocked) return blocked;
    const ready: PendingAction[] = [];
    const readback: string[] = [];

    if (mem.fixingAddress && !this.has(c, 'address')) {
      if (a.badPincode) { mem.pincode = undefined; mem.expecting = 'pincode'; return [t.badPincode(a.badPincode)]; }
      const remark = ndr.courier_remark ?? '';
      if (!mem.line1 && ((mem.pincode && /pincode/i.test(remark)) || (mem.landmark && /landmark/i.test(remark)))) mem.line1 = ndr.address.line1;
      if (!mem.pincode && mem.landmark && !a.line1 && /landmark/i.test(remark)) mem.pincode = ndr.address.pincode;
      if (!mem.line1 && !mem.pincode && !mem.landmark) { mem.expecting = 'address'; return [t.askAddress()]; }
      if (!mem.line1) { mem.expecting = 'line1'; return [t.askLine1()]; }
      if (!mem.pincode) { mem.expecting = 'pincode'; return [t.askPincode()]; }
      const ok = await this.serviceable(c.tenant, mem.pincode);
      if (ok === false) {
        const bad = mem.pincode;
        mem.pincode = undefined; mem.expecting = 'pincode';
        mem.badPins = (mem.badPins ?? 0) + 1;
        if (mem.badPins >= 3) this.toOps(c, 'No serviceable pincode after 3 tries');
        return [t.notServiceable(bad) + (mem.badPins >= 3 ? ` ${t.human()}` : '')];
      }
      const body: Address = { line1: mem.line1, landmark: mem.landmark ?? null, city: cityForPincode(mem.pincode) ?? mem.city ?? ndr.address.city, pincode: mem.pincode };
      ready.push({ action: 'address', body: { ...body } });
      readback.push(t.readAddress(body));
    }
    if (mem.prepaid && !this.has(c, 'payment-mode')) {
      ready.push({ action: 'payment-mode', body: { mode: 'prepaid' } });
      readback.push(t.readPrepaid(ndr.cod_amount));
    }
    const wantsSlot = !!(mem.date || mem.slot || u.badSlot || (!ready.length && u.intent === 'reattempt'));
    if (wantsSlot && !this.has(c, 'reattempt')) {
      const problem = this.slotQuestion(turn);
      if (typeof problem === 'string' && !ready.length) return [problem];
      if (typeof problem !== 'string') {
        ready.push({ action: 'reattempt', body: { date: problem.date, slot: problem.slot, ...(mem.callFirst ? { note: 'Customer asks for a call before arrival' } : {}) } });
        readback.push(t.readReattempt(problem.date, problem.slot));
        if (problem.why) return this.propose(mem, ready, `${problem.why} ${t.confirm(readback)}`);
      }
    }
    if (!ready.length) { mem.expecting = 'slot'; return [t.askWhen()]; }
    // "No wait... ok yes, switch to online": a clear yes to the very readback they just saw is the confirmation.
    const again = u.confirm === 'yes' && mem.declined === JSON.stringify(ready);
    mem.declined = undefined;
    if (again) return this.execute(turn, ready);
    return this.propose(mem, ready, t.confirm(readback));
  }
  private propose(mem: Memory, ready: PendingAction[], text: string): string[] {
    mem.pending = ready; mem.expecting = null;
    return [text];
  }

  /** A bookable date and slot, or the next question to ask. Suggests the nearest open day when the wish is not possible. */
  private slotQuestion({ mem, t, u, c }: Turn): string | { date: string; slot: Slot; why?: string } {
    const now = this.store.now();
    const dates = openDates(now);
    mem.expecting = 'slot';
    if (u.badSlot && !u.slot) { mem.slot = undefined; return t.badSlot(); }
    if (!mem.date) return mem.slot ? t.askDay(mem.slot, dates.filter((d) => !dateProblem(d, mem.slot, now)).slice(0, 3)) : t.askWhen();
    const problem = dateProblem(mem.date, mem.slot, now);
    if (!problem) return mem.slot ? { date: mem.date, slot: mem.slot } : t.askSlot(mem.date);
    const wished = mem.date;
    if (problem === 'too_far') {
      mem.date = undefined;
      mem.tooFar = (mem.tooFar ?? 0) + 1;
      if (mem.tooFar >= 2) { this.toOps(c, 'Customer wants a date more than 3 days away'); return `${t.tooFar(dates.slice(-3))} ${t.human()}`; }
      return t.tooFar(dates.slice(-3));
    }
    if (problem === 'past') { mem.date = undefined; return t.askWhen(); }
    const nearest = dates.find((d) => d > wished) ?? dates.at(-1);
    const why = problem === 'sunday' ? t.sunday() : t.slotOver();
    mem.date = nearest;
    if (!nearest) return t.askWhen();
    return mem.slot ? { date: nearest, slot: mem.slot, why } : `${why} ${t.askSlot(nearest)}`;
  }

  private async offerRto(turn: Turn, notOrdered: boolean): Promise<string[]> {
    const { c, mem, t } = turn;
    if (this.has(c, 'reattempt') || this.has(c, 'rto')) { this.toOps(c, 'Wants a change after booking'); return [t.changeToOps()]; }
    if (!this.store.brand(c.brand).actions.includes('rto')) { this.toOps(c, 'Return requested, not allowed for this brand'); return [t.notAllowed()]; }
    mem.pending = [{ action: 'rto', body: { reason: notOrdered ? 'Customer says not ordered' : 'Customer does not want the order' } }];
    mem.expecting = null;
    return [t.confirmRto(notOrdered)];
  }

  /** Requests we must not carry out: a brand rule, or something already written to the TMS. */
  private blocked({ c, mem, t, u }: Turn): string[] | null {
    const allowed = this.store.brand(c.brand).actions;
    const wanted: Action[] = [];
    if (u.intent === 'address' || u.address.line1 || u.address.pincode || u.address.landmark) wanted.push('address');
    if (u.intent === 'prepaid' || u.wantsPrepaid) wanted.push('payment-mode');
    if (u.date || u.slot || u.anySlot) wanted.push('reattempt');
    if (wanted.some((a) => this.has(c, a)) || (wanted.length && this.has(c, 'rto'))) { this.toOps(c, 'Wants a change after booking'); return [t.changeToOps()]; }
    const denied = wanted.filter((a) => !allowed.includes(a));
    if (!denied.length) { if (!allowed.includes('address')) mem.fixingAddress = false; return null; }
    if (denied.includes('payment-mode')) mem.prepaid = false;
    this.toOps(c, `Not allowed for this brand: ${denied.join(', ')}`);
    return [t.notAllowed()];
  }
  private has(c: Conversation, action: Action) { return this.outbox.live(c.tenant, c.ndr_id).some((r) => r.action === action); }

  private async serviceable(tenant: string, pin: string): Promise<boolean | null> {
    const { db } = this.store;
    const known = db.get<{ serviceable: number }>('SELECT serviceable FROM pincodes WHERE pincode = ? AND at > ?', pin, Date.now() - 86_400_000);
    if (known) return !!known.serviceable;
    try {
      const r = await this.tenants.get(tenant).pincode(pin);
      db.run('INSERT OR REPLACE INTO pincodes VALUES (?,?,?)', pin, r.valid && r.serviceable ? 1 : 0, Date.now());
      return r.valid && r.serviceable;
    } catch {
      return null; // The TMS checks again on write, so a failed lookup only delays the answer.
    }
  }

  /* ---------- writing to the TMS ---------- */

  private async execute(turn: Turn, pending: PendingAction[]): Promise<string[]> {
    const { c, mem, t } = turn;
    mem.pending = undefined;
    // The confirmation may arrive a day after the question.
    const slot = pending.find((p) => p.action === 'reattempt')?.body as { date: string; slot: Slot } | undefined;
    if (slot && dateProblem(slot.date, slot.slot, this.store.now())) return this.collect({ ...turn, u: { ...turn.u, intent: 'reattempt', date: slot.date, slot: slot.slot } });
    // Save the plan before the first network call, so a crash cannot lose or repeat it.
    this.store.update(c.id, { memory: JSON.stringify(mem) });
    const rows = this.store.db.tx(() => {
      const made = pending.map((p) => this.outbox.enqueue(c, p.action, p.body, 'agent'));
      return made;
    });
    if (rows.some((r) => !r)) this.toOps(c, 'Wants a change after booking');
    const queued = rows.filter((r): r is OutboxRow => !!r);
    if (!queued.length) return [t.changeToOps()];

    const said: string[] = [];
    const deadline = Date.now() + this.cfg.writeWaitMs;
    for (const [i, row] of queued.entries()) {
      const result = await this.outbox.send(row, Math.max(1, deadline - Date.now()));
      if (result.status === 'waiting') {
        for (const r of queued.slice(i)) this.store.db.run('UPDATE outbox SET notify = 1 WHERE id = ?', r.id);
        return [[...said, t.saving()].join('\n')];
      }
      if (result.status === 'rejected') {
        this.outbox.cancelUnsent(c.tenant, c.ndr_id);
        return [[...said, this.explainReject(turn, row, result.code)].filter(Boolean).join('\n')];
      }
      said.push(this.recordDone(c, row, result.shipment, t));
    }
    // An address or payment fix alone does not bring the courier back, so offer a slot.
    if (!this.has(c, 'reattempt') && !this.has(c, 'rto')) {
      mem.fixingAddress = false; mem.prepaid = false; mem.expecting = 'slot';
      said.push(mem.date && !dateProblem(mem.date, undefined, this.store.now()) ? t.askSlot(mem.date) : t.askWhen());
    }
    return [said.join('\n')];
  }

  /** Updates the conversation for a write the TMS accepted and returns the sentence that says so. */
  private recordDone(c: Conversation, row: OutboxRow, s: TmsShipment, t: Say): string {
    const final = row.action === 'reattempt' || row.action === 'rto';
    const current = this.store.conversation(c.id)!;
    this.store.update(c.id, {
      outcome: OUTCOME[row.action], resolved_at: current.resolved_at ?? this.store.now(),
      ...(final && current.state !== 'opted_out' ? { state: 'done' as const } : {}),
    });
    const body = JSON.parse(row.body) as { date: string; slot: Slot };
    switch (row.action) {
      case 'reattempt': return t.doneReattempt(body.date, body.slot);
      case 'address': return t.doneAddress();
      case 'payment-mode': return t.donePrepaid(s.payment_link ?? null);
      case 'rto': return t.doneRto();
      default: return '';
    }
  }

  private explainReject({ c, mem, t }: Turn, row: OutboxRow, code: string): string {
    if (code === 'OPTED_OUT') { this.silence(c); return ''; }
    if (code === 'NOT_SERVICEABLE' || code === 'BAD_PINCODE') {
      const pin = mem.pincode ?? '';
      this.store.db.run('INSERT OR REPLACE INTO pincodes VALUES (?,0,?)', pin, Date.now());
      mem.pincode = undefined; mem.expecting = 'pincode'; mem.fixingAddress = true;
      return t.notServiceable(pin);
    }
    if (code === 'BAD_ADDRESS') { mem.line1 = undefined; mem.expecting = 'line1'; mem.fixingAddress = true; return t.askLine1(); }
    if (code === 'BAD_DATE' || code === 'SUNDAY' || code === 'BAD_SLOT') { mem.date = undefined; mem.expecting = 'slot'; return t.tooFar(openDates(this.store.now()).slice(0, 3)); }
    if (code === 'ALREADY_BOOKED') {
      const kept = JSON.parse(this.outbox.row(row.id)!.body) as { date: string; slot: Slot };
      this.store.update(c.id, { state: 'done', outcome: 'reattempt', resolved_at: this.store.now() });
      this.toOps(c, 'Wants a change after booking');
      return `${t.alreadyBooked(kept.date, kept.slot)} ${t.changeToOps()}`;
    }
    this.toOps(c, `TMS rejected the update: ${code}`);
    return t.human();
  }

  /** A write the customer was waiting for has settled in the background. */
  private tellSettled(row: OutboxRow, result: WriteResult) {
    const c = this.store.conversation(row.conv_id);
    if (!c || result.status === 'waiting') return;
    this.store.db.run('UPDATE outbox SET notify = 0 WHERE id = ?', row.id);
    const t = say(c.lang, this.store.brand(c.brand).tone === 'formal');
    if (row.action === 'opt-out') return;
    let text: string;
    if (result.status === 'done') {
      text = this.recordDone(c, row, result.shipment, t);
      const more = this.outbox.live(c.tenant, c.ndr_id).some((r) => r.status !== 'done' || r.action === 'reattempt' || r.action === 'rto');
      if (!more && c.mode === 'agent') {
        const mem = JSON.parse(c.memory) as Memory;
        mem.fixingAddress = false; mem.prepaid = false; mem.expecting = 'slot';
        this.store.update(c.id, { memory: JSON.stringify(mem) });
        text = [text, t.askWhen()].filter(Boolean).join('\n');
      }
    } else {
      const mem = JSON.parse(c.memory) as Memory;
      text = this.explainReject({ c, mem, t } as Turn, row, result.code);
      this.store.update(c.id, { memory: JSON.stringify(mem) });
    }
    if (text && this.store.conversation(c.id)!.state !== 'opted_out') this.store.message(c.id, 'agent', text);
  }

  private async optOut({ c, t, mem }: Turn): Promise<string[]> {
    mem.pending = undefined;
    this.outbox.cancelUnsent(c.tenant, c.ndr_id);
    this.silence(c);
    this.store.event(c.tenant, c.awb, 'OPTED_OUT');
    this.store.update(c.id, { memory: JSON.stringify(mem), mode: 'agent', needs_ops: null });
    // The single confirmation. Everything after this point stays silent, whatever the TMS does.
    this.store.message(c.id, 'agent', t.optedOut());
    this.outbox.enqueue(c, 'opt-out', {}, 'agent');
    // A booking the customer already confirmed goes first: the TMS refuses other writes after an opt-out.
    const deadline = Date.now() + this.cfg.writeWaitMs;
    for (const row of this.outbox.live(c.tenant, c.ndr_id).filter((r) => r.status !== 'done')) {
      const result = await this.outbox.send(row, Math.max(1, deadline - Date.now()));
      if (result.status === 'waiting') break;
      if (result.status === 'done' && row.action !== 'opt-out') this.recordDone(c, row, result.shipment, t);
    }
    return [t.optedOut()];
  }
  private silence(c: Conversation) {
    this.store.saveOptOut(c.tenant, c.awb, c.source === 'pilot');
    this.store.update(c.id, { state: 'opted_out', outcome: c.outcome ?? 'opt_out', resolved_at: c.resolved_at ?? this.store.now() });
  }

  /* ---------- after a booking, and when lost ---------- */

  private async afterDone(turn: Turn): Promise<string[]> {
    const { c, mem, t, u } = turn;
    const booked = this.outbox.live(c.tenant, c.ndr_id).find((r) => r.action === 'reattempt');
    const b = booked && (JSON.parse(booked.body) as { date: string; slot: Slot });
    const status = b ? t.alreadyBooked(b.date, b.slot) : '';
    if (mem.pending?.length && b) {
      const settled = await this.answerToReadback(turn, mem.pending);
      if (settled) return settled;
    }
    if (u.intent === 'thanks' || u.intent === 'greeting' || (u.intent === 'unknown' && u.confirm === 'yes')) {
      if (mem.ackSent) return [];
      mem.ackSent = true;
      return [[status, t.welcome()].filter(Boolean).join(' ')];
    }
    if (u.intent === 'abuse') return mem.ackSent ? [] : ((mem.ackSent = true), [t.abuse()]);
    if (u.intent === 'discount') return [t.noPromise()];
    if (u.intent === 'off_topic') return [[t.offTopic(), status].filter(Boolean).join(' ')];
    if (u.intent === 'order_info') return [status || t.orderInfo(turn.facts)];
    if (b && u.intent === 'reattempt' && (!u.date || u.date === b.date) && (!u.slot || u.slot === b.slot)) return [status];
    // An address or payment fix is still useful after a re-attempt is booked, and does not touch the booking.
    if (b && u.intent === 'address' && !this.has(c, 'address') && !u.date && !u.slot) return this.collect(turn);
    if (b && u.intent === 'prepaid' && !this.has(c, 'payment-mode') && !u.date && !u.slot) return this.collect(turn);
    this.toOps(c, u.intent === 'human' ? 'Customer asked for a person' : 'Wants a change after booking');
    return [u.intent === 'human' ? t.human() : [status, t.changeToOps()].filter(Boolean).join(' ')];
  }

  /** Repeats what we need, and brings in a person after three messages that led nowhere. */
  private lost(turn: Turn, lead: string): string[] {
    const { c, mem, t } = turn;
    mem.strikes = (mem.strikes ?? 0) + 1;
    if (mem.strikes === 3) { this.toOps(c, 'Agent could not understand the customer'); return [`${lead} ${t.human()}`.trim()]; }
    if (mem.strikes > 3) return [];
    return [`${lead} ${this.currentQuestion(turn)}`.trim()];
  }

  private currentQuestion({ c, mem, t, facts: f, ndr }: Turn): string {
    if (mem.pending?.length) {
      const p = mem.pending;
      if (p[0]!.action === 'rto') return t.confirmRto(false);
      return t.confirm(p.map((x) => x.action === 'address' ? t.readAddress(x.body as unknown as Address)
        : x.action === 'payment-mode' ? t.readPrepaid(ndr.cod_amount) : t.readReattempt(x.body.date as string, x.body.slot as Slot)));
    }
    const ask: Record<Exclude<Expecting, null>, () => string> = {
      line1: t.askLine1, pincode: t.askPincode, landmark: t.askAddress, address: t.askAddress,
      choice: () => t.question(c.reason, f, ndr.courier_remark), slot: () => (mem.date && !dateProblem(mem.date, undefined, this.store.now()) ? t.askSlot(mem.date) : t.askWhen()),
    };
    return mem.expecting ? ask[mem.expecting]() : t.question(c.reason, f, ndr.courier_remark);
  }

  toOps(c: Conversation, why: string) {
    if (this.store.conversation(c.id)?.needs_ops === why) return;
    this.store.update(c.id, { needs_ops: why });
    this.store.event(c.tenant, c.awb, 'NEEDS_OPS', why);
  }

  /* ---------- ops desk ---------- */

  takeOver(convId: string) {
    return this.exclusive(convId, async () => {
      const c = this.store.conversation(convId);
      if (!c || c.state === 'opted_out') return false;
      this.store.update(convId, { mode: 'human' });
      this.store.event(c.tenant, c.awb, 'OPS_TOOK_OVER');
      return true;
    });
  }
  release(convId: string) {
    return this.exclusive(convId, async () => {
      const c = this.store.conversation(convId);
      if (!c) return false;
      const mem = JSON.parse(c.memory) as Memory;
      // The person may have agreed something else, so never act on an old read-back.
      mem.pending = undefined; mem.strikes = 0;
      this.store.update(convId, { mode: 'agent', needs_ops: null, memory: JSON.stringify(mem), ...(c.state === 'confirm' ? { state: 'open' as const } : {}) });
      this.store.event(c.tenant, c.awb, 'OPS_RELEASED');
      return true;
    });
  }
  opsMessage(convId: string, text: string) {
    return this.exclusive(convId, async () => {
      const c = this.store.conversation(convId);
      if (!c || c.mode !== 'human' || c.state === 'opted_out') return false;
      this.store.message(convId, 'ops', text.trim().slice(0, 1000));
      return true;
    });
  }
  /** A write made by a person. Same outbox, same one-booking rule. */
  opsAction(convId: string, action: Action, body: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
    return this.exclusive(convId, async () => {
      const c = this.store.conversation(convId);
      if (!c || c.mode !== 'human') return { ok: false, message: 'Take over the conversation first.' };
      if (c.state === 'opted_out') return { ok: false, message: 'This customer opted out.' };
      if (action === 'reattempt') {
        const problem = dateProblem(String(body.date), body.slot as Slot, this.store.now());
        if (problem) return { ok: false, message: { sunday: 'No deliveries on Sunday.', past: 'That date has passed.', too_far: 'Choose a date within 3 days.', slot_over: 'That slot is over for today.' }[problem] };
      }
      const row = this.outbox.enqueue(c, action, body, 'ops');
      if (!row) return { ok: false, message: 'This shipment already has a booking. A second one would send the courier twice.' };
      const r = await this.outbox.send(row, this.cfg.writeWaitMs);
      if (r.status === 'rejected') return { ok: false, message: `The TMS refused: ${r.code}` };
      if (r.status === 'waiting') {
        this.store.db.run('UPDATE outbox SET notify = 1 WHERE id = ?', row.id);
        return { ok: true, message: 'The TMS is slow. This is saved and will finish by itself.' };
      }
      const text = this.recordDone(c, row, r.shipment, say(c.lang, this.store.brand(c.brand).tone === 'formal'));
      this.store.update(convId, { needs_ops: null });
      this.store.message(convId, 'agent', text);
      return { ok: true, message: 'Saved in the TMS.' };
    });
  }

  /* ---------- silence from the customer ---------- */

  /** One reminder, then the desk takes it. Never a second reminder. */
  async chase() {
    const now = this.store.now();
    const quiet = this.store.db.all<Conversation>(`SELECT * FROM conversations WHERE state IN ('open','confirm') AND mode = 'agent' AND needs_ops IS NULL
      AND last_out_at >= coalesce(last_in_at, 0) AND last_out_at <= ?`, now - Math.min(this.cfg.reminderMinutes, this.cfg.handoffMinutes) * 60_000);
    for (const row of quiet) {
      await this.exclusive(row.id, async () => {
        const c = this.store.conversation(row.id)!;
        if (!['open', 'confirm'].includes(c.state) || c.mode !== 'agent' || c.needs_ops || (c.last_in_at ?? 0) > (c.last_out_at ?? 0)) return;
        const waited = (now - c.last_out_at!) / 60_000;
        if (c.outcome) { if (waited >= this.cfg.handoffMinutes) this.toOps(c, 'Fixed, but no delivery slot chosen'); return; }
        if (c.reminded_at) { if (waited >= this.cfg.handoffMinutes) this.toOps(c, c.first_reply_at ? 'Customer went quiet' : 'No reply after one reminder'); return; }
        if (waited < this.cfg.reminderMinutes) return;
        const ndr = this.store.shipment(c.tenant, c.awb)!;
        const t = say(c.lang, this.store.brand(c.brand).tone === 'formal');
        const mem = JSON.parse(c.memory) as Memory;
        this.store.message(c.id, 'agent', `${t.reminder()} ${this.currentQuestion({ c, ndr, mem, t, facts: facts(ndr) } as Turn)}\n${t.stop}`);
        this.store.update(c.id, { reminded_at: now });
        this.store.event(c.tenant, c.awb, 'REMINDER_SENT');
      });
    }
  }
}

const facts = (n: Ndr): OrderFacts => ({ brand: n.brand, item: n.items.map((i) => i.name).join(', '), amount: n.cod_amount, name: n.customer.name.split(' ')[0]! });

