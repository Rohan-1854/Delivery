import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, time } from './api.ts';

interface Message { id: number; sender: string; text: string; at: number }
interface ChatData { brand: string; optedOut: boolean; withPerson: boolean; messages: Message[] }

const withLinks = (text: string) => text.split(/(https?:\/\/[^\s]+)/).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part));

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
        <span className="avatar" aria-hidden>D</span>
        <div><strong>Dellivery</strong><small>{sending ? 'typing…' : data.withPerson ? 'You are chatting with our team' : `Delivery help for ${data.brand}`}</small></div>
      </header>
      <div className="chat-body" aria-live="polite">
        {data.messages.map((m) => <p key={m.id} className={`bubble ${m.sender === 'customer' ? 'mine' : 'theirs'}`}>{withLinks(m.text)}<time>{time(m.at)}</time></p>)}
        {shown && <p className="bubble mine pending">{sending}</p>}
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
