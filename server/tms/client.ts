import type { Action, Ndr, TmsShipment } from '../types.ts';

export class TmsError extends Error {
  readonly status: number;
  readonly code: string;
  /** True when we cannot know whether the TMS applied the request (5xx, timeout, dropped connection). */
  readonly ambiguous: boolean;
  constructor(status: number, code: string, message: string, ambiguous: boolean) {
    super(message);
    this.status = status; this.code = code; this.ambiguous = ambiguous;
  }
}

export type Lane = 'customer' | 'background';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Rolling 60 second window, so any clock-aligned window the TMS uses also stays under the limit.
 * Customer calls go first; background calls only get a share of the budget.
 */
export class RateLimiter {
  private sent: { at: number; lane: Lane }[] = [];
  private queues: Record<Lane, (() => void)[]> = { customer: [], background: [] };
  private timer: NodeJS.Timeout | null = null;
  private pausedUntil = 0;
  private readonly rpm: number;
  private readonly backgroundRpm: number;
  private readonly windowMs: number;
  constructor(rpm: number, backgroundRpm: number, windowMs = 60_000) {
    this.rpm = rpm; this.backgroundRpm = Math.min(backgroundRpm, rpm); this.windowMs = windowMs;
  }
  take(lane: Lane): Promise<void> {
    return new Promise((resolve) => { this.queues[lane].push(resolve); this.pump(); });
  }
  /** Calls left in the current window. */
  spare() {
    const now = Date.now();
    if (this.pausedUntil > now) return 0;
    return this.rpm - this.sent.filter((s) => now - s.at < this.windowMs).length - this.queues.customer.length;
  }
  pause(ms: number) { this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms); }

  private pump() {
    if (this.timer) return;
    for (;;) {
      const now = Date.now();
      this.sent = this.sent.filter((s) => now - s.at < this.windowMs);
      const lane = this.queues.customer.length ? 'customer' : this.queues.background.length ? 'background' : null;
      if (!lane) return;
      const mine = lane === 'background' ? this.sent.filter((s) => s.lane === 'background') : this.sent;
      const cap = lane === 'background' ? this.backgroundRpm : this.rpm;
      let wait = this.pausedUntil - now;
      if (this.sent.length >= this.rpm) wait = Math.max(wait, this.sent[0]!.at + this.windowMs - now);
      if (mine.length >= cap) wait = Math.max(wait, mine[0]!.at + this.windowMs - now);
      if (wait > 0) {
        // Re-check at least every 250 ms, so a customer call that arrives meanwhile is not stuck behind polling.
        this.timer = setTimeout(() => { this.timer = null; this.pump(); }, Math.min(wait + 5, 250));
        return;
      }
      this.sent.push({ at: now, lane });
      this.queues[lane].shift()!();
    }
  }
}

export interface TmsOptions {
  baseUrl: string; key: string; rpm: number; backgroundRpm: number; timeoutMs?: number; maxAttempts?: number; baseDelayMs?: number;
}

export interface NdrPage { data: Ndr[]; page: number; total: number; next_page: number | null }

export class TmsClient {
  private readonly o: Required<TmsOptions>;
  private readonly limiter: RateLimiter;
  constructor(o: TmsOptions) {
    this.o = { timeoutMs: 10_000, maxAttempts: 5, baseDelayMs: 300, ...o };
    this.limiter = new RateLimiter(o.rpm, o.backgroundRpm);
  }

  spareCalls() { return this.limiter.spare(); }

  /** One HTTP attempt. */
  private async once<T>(method: string, path: string, body: unknown, lane: Lane, idemKey?: string): Promise<T> {
    await this.limiter.take(lane);
    let res: Response;
    let text: string;
    try {
      res = await fetch(this.o.baseUrl + path, {
        method,
        headers: {
          authorization: `Bearer ${this.o.key}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(idemKey ? { 'idempotency-key': idemKey } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.o.timeoutMs),
      });
      text = await res.text();
    } catch {
      throw new TmsError(0, 'NETWORK', 'TMS unreachable or timed out', true);
    }
    let json: any;
    try { json = JSON.parse(text); } catch { json = null; }
    if (res.ok && json !== null) return json as T;
    if (res.ok) throw new TmsError(res.status, 'BAD_RESPONSE', 'TMS sent an unreadable response', true);
    if (res.status === 429) {
      const after = Number(res.headers.get('retry-after'));
      this.limiter.pause(Math.min(Number.isFinite(after) && after > 0 ? after : 5, 60) * 1000);
    }
    throw new TmsError(res.status, json?.error?.code ?? `HTTP_${res.status}`, json?.error?.message ?? 'TMS error', res.status >= 500);
  }

  private async retrying<T>(attempt: () => Promise<T>, deadline = Infinity, onRetry?: (e: TmsError) => void): Promise<T> {
    for (let i = 1; ; i++) {
      try { return await attempt(); } catch (e) {
        const err = e as TmsError;
        const retryable = err.ambiguous || err.status === 429 || err.status === 408;
        // Full jitter keeps parallel conversations from retrying in step. 429s wait inside the limiter instead.
        const delay = err.status === 429 ? 0 : Math.random() * Math.min(8_000, this.o.baseDelayMs * 2 ** i);
        if (!retryable || i >= this.o.maxAttempts || Date.now() + delay > deadline) throw err;
        onRetry?.(err);
        await sleep(delay);
      }
    }
  }

  private read<T>(path: string, lane: Lane): Promise<T> {
    return this.retrying(() => this.once<T>('GET', path, undefined, lane));
  }

  ndrPage(page: number, lane: Lane = 'background') { return this.read<NdrPage>(`/v1/ndr?status=open&page=${page}&per_page=50`, lane); }
  async ndrByAwb(awb: string, lane: Lane = 'customer'): Promise<Ndr | null> {
    return (await this.read<NdrPage>(`/v1/ndr?awb=${encodeURIComponent(awb)}`, lane)).data[0] ?? null;
  }
  shipment(awb: string, lane: Lane = 'customer') { return this.read<TmsShipment>(`/v1/shipments/${encodeURIComponent(awb)}`, lane); }
  pincode(pin: string) { return this.read<{ valid: boolean; serviceable: boolean }>(`/v1/pincodes/${pin}`, 'customer'); }

  /** Every write must carry a key that was saved before the first attempt. All retries reuse it. */
  write(awb: string, action: Action, body: unknown, idemKey: string, deadline: number, onRetry?: (e: TmsError) => void) {
    return this.retrying(
      () => this.once<TmsShipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/${action}`, body, 'customer', idemKey), deadline, onRetry);
  }

  registerWebhook(url: string) { return this.retrying(() => this.once('POST', '/v1/webhooks', { url }, 'background')); }
  sandboxNdr(body: { reason_code: string; language: string | null; customer_name?: string }) {
    return this.once<Ndr>('POST', '/v1/sandbox/ndr', body, 'customer');
  }
}
