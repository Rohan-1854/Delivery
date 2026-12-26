import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ago, api, ApiError, LANG_NAMES, OUTCOMES, REASONS, time, when } from './api.ts';
import { LINES, type Kind, type TownRow } from './town/layout.ts';
import type { Facts } from './town/script.ts';
import type { Town } from './town/Town.ts';
import { TownView } from './town/TownView.tsx';

interface Metrics {
  contacted: number; replied: number; resolved: number; rescued: number; rescuedPct: number | null; returned: number; optedOut: number;
  needsOps: number; withOps: number; medianResolveMs: number | null; unsentWrites: number; llmInr: number; llmCalls: number; messagingInr: number;
  inrPerRescue: number | null; byReason: { reason: string; contacted: number; rescued: number }[]; knownNdrs: number;
  feed: { lastSync: number; lastError: string; openInTms: number } | null;
  demo: boolean; guest: boolean;
}
interface Row {
  id: string; awb: string; brand: string; reason: string; lang: string; state: string; mode: string; outcome: string | null; needs_ops: string | null;
  source: string; updated_at: number; name: string; last_text: string | null; last_sender: string | null;
}
interface Detail {
  conversation: Row & { token: string; created_at: number };
  ndr: { customer: { name: string; phone: string }; address: { line1: string; city: string; pincode: string; landmark?: string }; cod_amount: number; attempt_no: number; courier_remark: string; items: { name: string; qty: number }[] };
  messages: { id: number; sender: string; text: string; at: number }[];
  timeline: { type: string; detail: string; at: number }[];
  writes: { action: string; status: string; attempts: number; actor: string; body: Record<string, string> }[];
}
interface Brand { brand: string; tone: 'friendly' | 'formal'; actions: string[]; languages: string[] }

const VIEWS: [string, string][] = [['', 'All'], ['needs_ops', 'Needs desk'], ['human', 'With desk'], ['active', 'With agent'], ['resolved', 'Resolved']];
const EVENTS: Record<string, string> = {
  DELIVERY_FAILED: 'Delivery failed', NDR_RECEIVED: 'NDR received', CUSTOMER_CONTACTED: 'Customer contacted', CUSTOMER_REPLIED: 'Customer replied', REMINDER_SENT: 'Reminder sent',
  TMS_UPDATED: 'TMS updated', TMS_RETRY: 'TMS retry', TMS_REJECTED: 'TMS refused', TMS_KEPT_EARLIER_BOOKING: 'TMS kept the earlier booking', NEEDS_OPS: 'Sent to desk',
  OPS_TOOK_OVER: 'Desk took over', OPS_RELEASED: 'Handed back to agent', OPTED_OUT: 'Customer opted out', CLOSED_POLITELY: 'Closed politely', NOT_CONTACTED: 'Not contacted',
};
const ACTIONS: Record<string, string> = { reattempt: 'Re-attempt', address: 'Address update', 'payment-mode': 'Prepaid', rto: 'Return', 'opt-out': 'Opt-out' };
const duration = (ms: number | null) => (ms === null ? '–' : ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

export function Ops() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { api('/api/ops/metrics').then(() => setSignedIn(true), (e: ApiError) => setSignedIn(e.status === 401 ? false : true)); }, []);
  const [open, setOpen] = useState<string | null>(null);
  const [line, setLine] = useState('');
  const [rows, setRows] = useState<TownRow[]>([]);
  const [film, setFilm] = useState(false);
  const [touring, setTouring] = useState(false);
  const [voice, setVoice] = useState(true);
  const town = useRef<Town | null>(null);
  useEffect(() => {
    if (!film) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') town.current?.skip(); };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [film]);
  const signOut = useCallback(() => { setSignedIn(false); setOpen(null); setRows([]); }, []);
  return (
    <div className={`stage ${open ? 'open' : ''} ${film ? 'film' : ''}`}>
      <TownView town={town} rows={rows} selected={open} line={line} entered={signedIn === true} onPick={setOpen} onFilm={setFilm} />
      {film && <button className="skip" autoFocus onClick={() => town.current?.skip()}>Skip</button>}
      {film && touring && <button className="skip voice" onClick={() => { town.current?.setVoice(!voice); setVoice(!voice); }}>{voice ? 'Turn voice off' : 'Turn voice on'}</button>}
      {signedIn && <Desk open={open} setOpen={setOpen} onRows={setRows} onLine={setLine} onPlay={(id) => { setTouring(false); town.current?.rescue(id); }} onTour={(f) => { setOpen(null); setTouring(true); town.current?.play(f); }} onSignedOut={signOut} />}
      {signedIn === false && <Login onDone={() => setSignedIn(true)} />}
    </div>
  );
}

const RESCUED = ['reattempt', 'address_update', 'prepaid'];
const statusOf = (r: Row): { kind: Kind; text: string } =>
  r.mode === 'human' ? { kind: 'desk', text: 'With desk' }
    : r.needs_ops ? { kind: 'desk', text: r.needs_ops }
      : r.outcome ? { kind: RESCUED.includes(r.outcome) ? 'booked' : 'closed', text: OUTCOMES[r.outcome] ?? r.outcome }
        : r.state === 'done' || r.state === 'opted_out' ? { kind: 'closed', text: 'Done' }
          : { kind: 'waiting', text: r.state === 'confirm' ? 'Awaiting yes' : 'Waiting for a reply' };
const toTown = (r: Row): TownRow => { const s = statusOf(r); return { id: r.id, name: r.name, reason: r.reason, kind: s.kind, note: s.text }; };

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [guest, setGuest] = useState<boolean | null>(null);
  useEffect(() => { api<{ guest: boolean }>('/api/ops/access').then((a) => setGuest(a.guest), () => setGuest(false)); }, []);
  const enter = async (url: string, body?: unknown) => { try { await api(url, 'POST', body); onDone(); } catch (err) { setError((err as Error).message); } };
  const submit = (e: FormEvent) => { e.preventDefault(); void enter('/api/ops/login', { password }); };
  if (guest === null) return null;
  return (
    <main className="login">
      <form onSubmit={submit}>
        <h1>NDR desk</h1>
        <p>{guest ? 'Try the desk with 20 made-up customers. No password needed.' : 'Sign in to see every failed delivery and help it home.'}</p>
        {guest && <button type="button" className="primary" autoFocus onClick={() => void enter('/api/ops/guest')}>Open the demo</button>}
        <label>{guest ? 'Team password' : 'Password'}<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus={!guest} autoComplete="current-password" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className={guest ? '' : 'primary'} disabled={!password}>Sign in</button>
      </form>
    </main>
  );
}

interface DeskProps { open: string | null; setOpen: (id: string | null) => void; onRows: (rows: TownRow[]) => void; onLine: (reason: string) => void; onPlay: (id: string) => void; onTour: (f: Facts) => void; onSignedOut: () => void }
function Desk({ open, setOpen, onRows, onLine, onPlay, onTour, onSignedOut }: DeskProps) {
  const [filters, setFilters] = useState<Record<string, string>>({ view: '' });
  const [page, setPage] = useState(1);
  const [list, setList] = useState<{ total: number; rows: Row[] } | null>(null);
  const [m, setM] = useState<Metrics | null>(null);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [more, setMore] = useState(false);
  const [panel, setPanel] = useState<'' | 'brands' | 'demo'>('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const q = new URLSearchParams({ ...filters, page: String(page) });
    try {
      const [l, x] = await Promise.all([api<{ total: number; rows: Row[] }>(`/api/ops/conversations?${q}`), api<Metrics>(`/api/ops/metrics?source=${filters.source === 'all' ? 'all' : 'pilot'}`)]);
      setList(l); setM(x); setError('');
      // The town always shows everyone, whatever the list is filtered to.
      const filtered = page > 1 || Object.entries(filters).some(([k, v]) => v && k !== 'source');
      const all = filtered ? await api<{ rows: Row[] }>(`/api/ops/conversations?${new URLSearchParams({ source: filters.source ?? '' })}`) : l;
      onRows(all.rows.map(toTown));
    } catch (e) { if ((e as ApiError).status === 401) onSignedOut(); else setError((e as Error).message); }
  }, [filters, page, onRows, onSignedOut]);
  useEffect(() => { void load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);
  useEffect(() => onLine(filters.reason ?? ''), [filters.reason, onLine]);
  const loadBrands = useCallback(() => { api<Brand[]>('/api/ops/brands').then(setBrands, () => {}); }, []);
  useEffect(loadBrands, [loadBrands, m?.knownNdrs]);
  const set = (k: string, v: string) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); };
  const pick = (k: string, label: string, options: [string, string][]) => (
    <select aria-label={label} value={filters[k] ?? ''} onChange={(e) => set(k, e.target.value)}>
      <option value="">{label}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );

  const extra = ['outcome', 'lang', 'brand', 'source'].filter((k) => filters[k]).length;

  return (
    <div className="console">
      <header className="top">
        <h1>NDR desk</h1>
        {m?.demo && <p className="demo">Demo data: these customers are made up</p>}
        <p className={m?.feed?.lastError ? 'feed bad' : 'feed'}>
          {!m ? '' : !m.feed ? 'TMS feed not connected' : m.feed.lastError ? `TMS problem: ${m.feed.lastError}` : m.feed.lastSync ? `TMS synced ${ago(m.feed.lastSync)} · ${m.feed.openInTms.toLocaleString('en-IN')} open` : 'Reading the TMS feed…'}
          {!!m?.unsentWrites && ` · Updates waiting for the TMS: ${m.unsentWrites}`}
        </p>
      </header>

      <section className="strip" aria-label="Metrics">
        <Metric label="Contacted" value={m?.contacted ?? '–'} note={m ? `${m.replied} replied` : ''} />
        <Metric label="Resolved" value={m?.resolved ?? '–'} note={m ? `${m.returned} returned, ${m.optedOut} opt-out` : ''} />
        <Metric label="Rescued" value={m?.rescuedPct == null ? '–' : `${m.rescuedPct.toFixed(0)}%`} note={m ? `${m.rescued} shipments` : ''} strong />
        <Metric label="Time to resolve" value={duration(m?.medianResolveMs ?? null)} note="median" />
        <Metric label="Cost per rescue" value={m?.inrPerRescue == null ? '–' : `₹${m.inrPerRescue.toFixed(2)}`} note={m ? `AI ₹${m.llmInr.toFixed(2)}, messages ₹${m.messagingInr.toFixed(2)} (estimate)` : ''} />
        <div className="tools">
          <button className="primary" onClick={() => setPanel('demo')}>New test delivery</button>
          <button onClick={() => setPanel('brands')}>Brand rules</button>
          <button className="play" disabled={!m} onClick={() => m && onTour(m)}>Town tour</button>
        </div>
      </section>

      <nav className="lines" aria-label="Failure reasons">
        {LINES.map((l) => {
          const n = m?.byReason.find((r) => r.reason === l.reason), on = filters.reason === l.reason;
          return <button key={l.reason} aria-pressed={on} title={n ? `${n.rescued} of ${n.contacted} rescued. Click to show only these.` : 'None yet'} onClick={() => set('reason', on ? '' : l.reason)}><i style={{ background: l.color }} /><span>{REASONS[l.reason]}</span><em>{n ? `${n.rescued} of ${n.contacted}` : '0'}</em></button>;
        })}
      </nav>
      <p className="legend"><span><b className="k-waiting">…</b>Waiting</span><span><b className="k-desk">!</b>Needs desk</span><span><b className="k-booked">✓</b>Booked</span></p>

      <div className={open ? 'work open' : 'work'}>
        <section className="list" aria-label="Conversations">
          <nav className="views">
            {VIEWS.map(([v, l]) => <button key={v} aria-pressed={filters.view === v} onClick={() => set('view', v)}>{l}{v === 'needs_ops' && !!m?.needsOps && <b>{m.needsOps}</b>}{v === 'human' && !!m?.withOps && <b>{m.withOps}</b>}</button>)}
          </nav>
          <div className="filters">
            <input type="search" placeholder="Name or AWB" aria-label="Search by name or AWB" value={filters.search ?? ''} onChange={(e) => set('search', e.target.value)} />
            <button aria-expanded={more} onClick={() => setMore(!more)}>Filters{!!extra && <b>{extra}</b>}</button>
            {more && <>
            {pick('reason', 'Any reason', Object.entries(REASONS))}
            {pick('outcome', 'Any outcome', Object.entries(OUTCOMES))}
            {pick('lang', 'Any language', Object.entries(LANG_NAMES))}
            {pick('brand', 'Any brand', brands.map((b) => [b.brand, b.brand]))}
            {!m?.guest && <label className="check"><input type="checkbox" checked={filters.source === 'all'} onChange={(e) => set('source', e.target.checked ? 'all' : '')} />Include automated tests</label>}
            </>}
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <ul>
            {list?.rows.map((r) => (
              <li key={r.id}>
                <button className={`row is-${statusOf(r).kind}`} aria-current={open === r.id} onClick={() => setOpen(r.id)}>
                  <span className="who"><strong>{r.name}</strong><time>{ago(r.updated_at)}</time></span>
                  <span className="last">{r.last_sender === 'customer' ? '' : r.last_sender === 'ops' ? 'Desk: ' : 'Agent: '}{r.last_text}</span>
                  <span className="meta"><Status r={r} /><span>{r.brand} · {REASONS[r.reason] ?? r.reason} · {LANG_NAMES[r.lang]}</span></span>
                </button>
              </li>
            ))}
          </ul>
          {list && !list.rows.length && <p className="empty">No conversations match. {Object.values(filters).some(Boolean) ? 'Clear a filter to see more.' : 'They appear here as failed deliveries arrive.'}</p>}
          {list && list.total > 50 && (
            <footer className="pager"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>{(page - 1) * 50 + 1}–{Math.min(page * 50, list.total)} of {list.total}</span><button disabled={page * 50 >= list.total} onClick={() => setPage(page + 1)}>Next</button></footer>
          )}
        </section>
        {open ? <Conversation key={open} id={open} onClose={() => setOpen(null)} onChange={load} onPlay={() => onPlay(open)} /> : null}
      </div>
      {panel === 'brands' && <Brands brands={brands} onClose={() => setPanel('')} onSaved={loadBrands} />}
      {panel === 'demo' && <Demo onClose={() => setPanel('')} onMade={(id) => { setPanel(''); setOpen(id); void load(); }} />}
    </div>
  );
}

const Metric = ({ label, value, note, strong }: { label: string; value: ReactNode; note?: string; strong?: boolean }) => <div className={strong ? 'metric strong' : 'metric'}><span>{label}</span><strong key={String(value)}>{value}</strong><small>{note}</small></div>;

function Status({ r }: { r: Row }) {
  const s = statusOf(r);
  return <b className={`tag ${s.kind} ${r.mode === 'human' ? 'desk-tag' : ''}`}>{s.text}</b>;
}

function Conversation({ id, onClose, onChange, onPlay }: { id: string; onClose: () => void; onChange: () => void; onPlay: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api<Detail>(`/api/ops/conversations/${id}`).then(setD, (e: Error) => setNote({ ok: false, text: e.message })), [id]);
  useEffect(() => { void load(); const t = setInterval(load, 2500); return () => clearInterval(t); }, [load]);
  useEffect(() => { const box = end.current?.parentElement; if (box) box.scrollTop = box.scrollHeight; }, [d?.messages.length]);
  const run = async (url: string, body: unknown = {}) => {
    setBusy(true); setNote(null);
    try {
      const r = await api<{ message?: string }>(`/api/ops/conversations/${id}/${url}`, 'POST', body);
      if (r.message) setNote({ ok: true, text: r.message });
      return true;
    } catch (e) { setNote({ ok: false, text: (e as Error).message }); return false; } finally { setBusy(false); await load(); onChange(); }
  };
  if (!d) return <section className="conv"><p className="hint">{note?.text ?? 'Loading…'}</p></section>;
  const c = d.conversation;
  const human = c.mode === 'human';
  return (
    <section className="conv" aria-label={`Conversation with ${d.ndr.customer.name}`}>
      <div className="thread">
        <header>
          <button className="back" onClick={onClose}>Close</button>
          <div><h2>{d.ndr.customer.name}</h2><Status r={c} /></div>
          {statusOf(c).kind === 'booked' && <button className="play" onClick={onPlay}>Play the visit</button>}
          <a href={`/c/${c.token}`} target="_blank" rel="noreferrer">Customer view</a>
          {c.state !== 'opted_out' && <button className={human ? '' : 'primary'} disabled={busy} onClick={() => run(human ? 'release' : 'takeover')}>{human ? 'Hand back to agent' : 'Take over'}</button>}
        </header>
        <div className="messages">
          {d.messages.map((x) => <p key={x.id} className={`bubble ${x.sender === 'customer' ? 'theirs' : 'mine'} ${x.sender}`}>{x.text}<time>{x.sender === 'ops' ? 'Desk ' : ''}{time(x.at)}</time></p>)}
          <div ref={end} />
        </div>
        {human ? (
          <form className="reply" onSubmit={async (e) => { e.preventDefault(); if (await run('messages', { text })) setText(''); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Reply in ${LANG_NAMES[c.lang]}`} aria-label="Reply" maxLength={1000} />
            <button className="primary" disabled={!text.trim() || busy}>Send</button>
          </form>
        ) : <p className="reply-note">{c.state === 'opted_out' ? 'This customer opted out. Nobody can message them.' : 'The agent is handling this. Take over to reply.'}</p>}
      </div>
      <aside>
        {note && <p className={note.ok ? 'ok' : 'error'} role="status">{note.text}</p>}
        {human && <DeskActions key={c.id} busy={busy} current={d.ndr.address} run={(action, body) => run('action', { action, body })} />}
        <h3>Shipment</h3>
        <dl>
          <dt>AWB</dt><dd>{c.awb}</dd><dt>Brand</dt><dd>{c.brand}</dd><dt>Item</dt><dd>{d.ndr.items.map((i) => i.name).join(', ')}</dd><dt>Cash due</dt><dd>₹{d.ndr.cod_amount}</dd>
          <dt>Phone</dt><dd>{d.ndr.customer.phone}</dd><dt>Address</dt><dd>{d.ndr.address.line1}, {d.ndr.address.city} {d.ndr.address.pincode}</dd>
          <dt>Failure</dt><dd>{d.ndr.courier_remark || REASONS[c.reason]} (attempt {d.ndr.attempt_no})</dd>
        </dl>
        {!!d.writes.length && <><h3>TMS updates</h3><ul className="writes">{d.writes.map((w) => (
          <li key={w.action}><strong>{ACTIONS[w.action]}</strong> {w.body.date ? `${w.body.date}, ${w.body.slot}` : w.body.line1 ? `${w.body.line1}, ${w.body.pincode}` : ''}<small>{w.status === 'done' ? `Saved${w.attempts > 1 ? ` after ${w.attempts} tries` : ''}` : 'Waiting for the TMS'}{w.actor === 'ops' ? ', by desk' : ''}</small></li>
        ))}</ul></>}
        <h3>Timeline</h3>
        <ol className="timeline">{d.timeline.map((t, i) => <li key={i}><time>{when(t.at)}</time><span>{EVENTS[t.type] ?? t.type}</span>{t.detail && <small>{REASONS[t.detail] ?? t.detail}</small>}</li>)}</ol>
      </aside>
    </section>
  );
}

function DeskActions({ busy, current, run }: { busy: boolean; current: { line1: string; pincode: string }; run: (action: string, body: object) => Promise<boolean> }) {
  const [tab, setTab] = useState('reattempt');
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('evening');
  const [line1, setLine1] = useState(current.line1);
  const [landmark, setLandmark] = useState('');
  const [pincode, setPincode] = useState(current.pincode);
  const days = [0, 1, 2, 3].map((n) => new Date(Date.now() + 330 * 60_000 + n * 86_400_000)).filter((x) => x.getUTCDay() !== 0);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(tab, tab === 'reattempt' ? { date: date || days[0]!.toISOString().slice(0, 10), slot } : tab === 'address' ? { line1, landmark, pincode } : {});
  };
  return (
    <form className="desk-actions" onSubmit={submit}>
      <h3>Record the outcome</h3>
      <select aria-label="Outcome" value={tab} onChange={(e) => setTab(e.target.value)}>
        <option value="reattempt">Book a re-attempt</option><option value="address">Correct the address</option><option value="payment-mode">Switch to prepaid</option><option value="rto">Return to brand</option>
      </select>
      {tab === 'reattempt' && <div className="pair">
        <select aria-label="Day" value={date} onChange={(e) => setDate(e.target.value)}>{days.map((x) => <option key={x.toISOString()} value={x.toISOString().slice(0, 10)}>{x.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}</option>)}</select>
        <select aria-label="Slot" value={slot} onChange={(e) => setSlot(e.target.value)}><option>morning</option><option>afternoon</option><option>evening</option></select>
      </div>}
      {tab === 'address' && <>
        <label>House and street<input value={line1} onChange={(e) => setLine1(e.target.value)} required minLength={5} /></label>
        <div className="pair"><label>Landmark<input value={landmark} onChange={(e) => setLandmark(e.target.value)} /></label><label>Pincode<input value={pincode} onChange={(e) => setPincode(e.target.value)} required pattern="[1-9][0-9]{5}" title="6 digits" inputMode="numeric" /></label></div>
      </>}
      <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save to TMS'}</button>
      <small>The customer gets a message when it is saved.</small>
    </form>
  );
}

function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onClose={onClose}><header><h2>{title}</h2><button onClick={() => ref.current?.close()}>Close</button></header>{children}</dialog>;
}

function Brands({ brands, onClose, onSaved }: { brands: Brand[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(brands[0]?.brand ?? '');
  const [draft, setDraft] = useState<Brand | null>(null);
  const [note, setNote] = useState('');
  const b = draft?.brand === name ? draft : brands.find((x) => x.brand === name);
  if (!b) return <Panel title="Brand rules" onClose={onClose}><p>Brands appear here once their shipments arrive.</p></Panel>;
  const change = (x: Partial<Brand>) => { setDraft({ ...b, ...x }); setNote(''); };
  const toggle = (key: 'actions' | 'languages', v: string) => change({ [key]: b[key].includes(v) ? b[key].filter((x) => x !== v) : [...b[key], v] });
  const save = async () => { try { await api(`/api/ops/brands/${encodeURIComponent(name)}`, 'PUT', b); setNote('Saved. New messages use these rules.'); onSaved(); } catch (e) { setNote((e as Error).message); } };
  return (
    <Panel title="Brand rules" onClose={onClose}>
      <label>Brand<select value={name} onChange={(e) => { setName(e.target.value); setNote(''); }}>{brands.map((x) => <option key={x.brand}>{x.brand}</option>)}</select></label>
      <label>Tone<select value={b.tone} onChange={(e) => change({ tone: e.target.value as Brand['tone'] })}><option value="friendly">Friendly: "Hi Asha"</option><option value="formal">Formal: "Dear Asha"</option></select></label>
      <fieldset><legend>The agent may</legend>{[['reattempt', 'Book re-attempts'], ['address', 'Correct addresses'], ['payment-mode', 'Switch to prepaid'], ['rto', 'Confirm returns']].map(([v, l]) => <label key={v} className="check"><input type="checkbox" checked={b.actions.includes(v!)} onChange={() => toggle('actions', v!)} />{l}</label>)}</fieldset>
      <fieldset><legend>Languages</legend>{Object.entries(LANG_NAMES).map(([v, l]) => <label key={v} className="check"><input type="checkbox" checked={b.languages.includes(v)} onChange={() => toggle('languages', v)} />{l}</label>)}</fieldset>
      <p>Anything not allowed here goes to the desk. No brand can turn on discounts or refunds.</p>
      <button className="primary" onClick={save}>Save rules</button> <span role="status">{note}</span>
    </Panel>
  );
}

function Demo({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [reason, setReason] = useState('CUSTOMER_NOT_REACHABLE');
  const [language, setLanguage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true); setError('');
    // Open the tab during the click, or the browser blocks it.
    const tab = window.open('', '_blank');
    try {
      const r = await api<{ id: string; token: string }>('/api/ops/demo', 'POST', { reason, language: language || null });
      if (tab) tab.location.href = `/c/${r.token}`;
      onMade(r.id);
    } catch (e) { tab?.close(); setError((e as Error).message); setBusy(false); }
  };
  return (
    <Panel title="New test delivery" onClose={onClose}>
      <p>Creates a failed delivery in the TMS sandbox and opens the customer's chat in a new tab.</p>
      <label>Why it failed<select value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(REASONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>Language on file<select value={language} onChange={(e) => setLanguage(e.target.value)}><option value="">None</option><option value="en">English</option><option value="hi">Hindi</option><option value="ta">Tamil</option></select></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy} onClick={make}>{busy ? 'Creating…' : 'Create and open chat'}</button>
    </Panel>
  );
}
