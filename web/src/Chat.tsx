import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, time } from './api.ts';

interface Message { id: number; sender: string; text: string; at: number }
interface ChatData { brand: string; optedOut: boolean; withPerson: boolean; messages: Message[] }

const withLinks = (text: string) => text.split(/(https?:\/\/[^\s]+)/).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part));

/** A small van that keeps driving past, so the page feels like a delivery and not a form. */
const Street = () => (
  <svg className="street" viewBox="0 0 560 150" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <circle cx="452" cy="46" r="20" fill="#fff3c4" />
    <path d="M0 104Q90 62 190 96T400 88T560 98V150H0z" fill="#a9d6a0" /><path d="M0 116Q150 84 300 112T560 106V150H0z" fill="#7fbd86" />
    {[[42, 40, '#e98b6f', '#c66a50'], [128, 56, '#f2cf86', '#d2a955'], [330, 46, '#9cc6c0', '#76a59e'], [470, 60, '#e7b0a0', '#c98a78']].map(([x, h, a, b]) => (
      <g key={x as number} transform={`translate(${x} ${124 - (h as number)})`}>
        <path d={`M0 0h34v${h}H0z`} fill={a as string} /><path d={`M34 0h14v${h}H34z`} fill={b as string} /><path d="M-3-4h54v5H-3z" fill="#fff8ea" /><path d="M8 9h7v9H8zM20 9h7v9h-7z" fill="#ffe08a" /><path d={`M13 ${h}v-14h9v14z`} fill="#7a3f22" /><path d="M32-13h11v9H32z" fill="#2b3138" />
      </g>
    ))}
    <path d="M0 122h560v28H0z" fill="#596169" /><path d="M0 121h560v3H0z" fill="#e4dfd3" /><path d="M0 138h560" stroke="#ffb400" strokeWidth="3" />
    <g className="drive"><ellipse cx="33" cy="140" rx="34" ry="3" fill="#3e444a" /><path d="M2 109q0-4 4-4h38v31H2z" fill="#fff" /><path d="M44 111h9q4 0 6 4l5 9q2 2 2 5v7H44z" fill="#fff" /><path d="M48 114h6l5 10H48z" fill="#22323c" /><path d="M2 126h64v6H2z" fill="#d8450f" /><path d="M13 111h16v12H13z" fill="#c98f56" /><path d="M19 111h4v12h-4z" fill="#f0dcb4" /><circle cx="15" cy="136" r="5.5" fill="#1d2023" /><circle cx="53" cy="136" r="5.5" fill="#1d2023" /><circle cx="15" cy="136" r="2.3" fill="#cfd3d6" /><circle cx="53" cy="136" r="2.3" fill="#cfd3d6" /></g>
  </svg>
);

export function Chat({ token }: { token: string }) {
  const [data, setData] = useState<ChatData | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api<ChatData>(`/api/chat/${token}`).then((d) => { setData(d); setError(''); }, (e: Error) => setError(e.message)), [token]);
  useEffect(() => { void load(); const t = setInterval(load, 2500); return () => clearInterval(t); }, [load]);
  useEffect(() => { document.title = data ? `Dellivery for ${data.brand}` : 'Dellivery'; }, [data?.brand]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [data?.messages.length, sending]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const message = text.trim();
    if (!message || sending) return;
    setSending(message); setText('');
    try { await api(`/api/chat/${token}`, 'POST', { text: message }); await load(); } catch (err) { setError((err as Error).message); setText(message); }
    setSending('');
  };

  if (!data) return <main className="chat"><p className="chat-note">{error || 'Opening chat…'}</p></main>;
  const shown = sending && data.messages.at(-1)?.text !== sending;
  return (
    <main className="chat">
      <header className="chat-head">
        <Street />
        <div><strong>Dellivery</strong><small>{data.withPerson ? 'You are chatting with our team' : `Delivery help for ${data.brand}`}</small></div>
      </header>
      <div className="chat-body" aria-live="polite">
        {data.messages.map((m) => <p key={m.id} className={`bubble ${m.sender === 'customer' ? 'mine' : 'theirs'}`}>{withLinks(m.text)}<time>{time(m.at)}</time></p>)}
        {shown && <p className="bubble mine pending">{sending}</p>}
        {!!sending && <p className="dots" aria-label="Dellivery is replying"><i /><i /><i /></p>}
        {data.optedOut && <p className="chat-note">You will not get any more messages here.</p>}
        <div ref={end} />
      </div>
      {error && <p className="chat-error" role="alert">{error}</p>}
      <form className="chat-form" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message" aria-label="Message" maxLength={1000} autoFocus disabled={data.optedOut} />
        <button disabled={!text.trim() || !!sending || data.optedOut}>Send</button>
      </form>
    </main>
  );
}
