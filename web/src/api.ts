export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export async function api<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw new ApiError(0, 'No connection to the server.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong.');
  return data as T;
}
export const REASONS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address issue', FUTURE_DELIVERY_REQUESTED: 'Asked for later',
  CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready',
};
export const LANG_NAMES: Record<string, string> = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
export const OUTCOMES: Record<string, string> = {
  reattempt: 'Re-attempt booked', address_update: 'Address fixed', prepaid: 'Switched to prepaid', rto: 'Return confirmed', opt_out: 'Opted out', closed_politely: 'Closed politely',
};
export const time = (at: number) => new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
export const when = (at: number) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export function ago(at: number) {
  const m = Math.floor((Date.now() - at) / 60_000);
  return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`;
}
