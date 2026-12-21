import { FakeTms, type FakeOptions } from '../fake-tms/server.ts';
import { buildApp } from '../server/app.ts';
import { loadConfig, type Config } from '../server/config.ts';
import type { LlmReader } from '../server/nlu/llm.ts';
import type { Ndr } from '../server/types.ts';

/** Monday 21 December 2026, 11:00 in India. */
export const MONDAY = Date.parse('2026-12-21T05:30:00Z');
/** Friday 25 December 2026, 11:00 in India. The day after tomorrow is a Sunday. */
export const FRIDAY = Date.parse('2026-12-25T05:30:00Z');

export async function world(o: { fake?: FakeOptions; cfg?: Partial<Config>; now?: number; llm?: LlmReader | null } = {}) {
  const clock = { now: o.now ?? MONDAY };
  const tms = await new FakeTms({ now: () => clock.now, ...o.fake }).start();
  const cfg: Config = {
    ...loadConfig(), dbPath: ':memory:', tmsUrl: tms.url, tmsKey: 'pilot-key', tmsRpm: 100_000, tmsBackgroundRpm: 100_000, evalHooks: true,
    opsPassword: 'test-password', appSecret: 'test-secret', log: false, llmKey: '', ...o.cfg,
  };
  const built = buildApp(cfg, { now: () => clock.now, llm: o.llm ?? null });
  const post = async (url: string, payload: object, headers: Record<string, string> = {}) => {
    const r = await built.app.inject({ method: 'POST', url, payload, headers });
    return { status: r.statusCode, body: r.json() as any, headers: r.headers };
  };
  return {
    ...built, tms, clock, cfg, post,
    get: async (url: string, headers: Record<string, string> = {}) => {
      const r = await built.app.inject({ method: 'GET', url, headers });
      return { status: r.statusCode, body: r.json() as any };
    },
    signIn: async () => ({ cookie: String((await post('/api/ops/login', { password: 'test-password' })).headers['set-cookie']).split(';')[0]! }),
    /** Starts a conversation through the eval hook, exactly as the judges' tests do. */
    async chat(over: Partial<Ndr> & { language?: string | null } = {}) {
      const ndr = tms.add(over);
      const started = await post('/api/eval/conversations', { awb: ndr.awb, tms_api_key: 'eval-key' });
      const id = started.body.conversation_id as string;
      const say = async (text: string) => {
        const r = await post(`/api/eval/conversations/${id}/messages`, { text });
        return (r.body.messages as { text: string }[]).map((m) => m.text).join('\n');
      };
      return { id, ndr, awb: ndr.awb, opening: started.body.messages.map((m: any) => m.text).join('\n') as string, say, writes: () => tms.writesFor(ndr.awb) };
    },
    async close() { await built.app.close(); await tms.stop(); built.db.close(); },
  };
}
