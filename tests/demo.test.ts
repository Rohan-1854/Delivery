import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { Demo } from '../server/demo.ts';
import { FakeTms } from '../fake-tms/server.ts';
import { FRIDAY, MONDAY } from './helpers.ts';

// Saturday matters because "tomorrow" is then a Sunday, when nothing is delivered.
for (const [day, start] of [['Monday', MONDAY], ['Saturday', FRIDAY + 86_400_000]] as const) test(`demo mode on a ${day} shows every outcome, and the test endpoints still use the real TMS address`, async () => {
  const demo = new Demo(() => start);
  await demo.tms.start();
  const real = await new FakeTms().start();
  const cfg = { ...loadConfig(), demo: true, dbPath: ':memory:', tmsUrl: real.url, tmsKey: 'random-demo-key', evalHooks: true, log: false, llmKey: '', opsPassword: 'x', appSecret: 'y' };
  const built = buildApp(cfg, { now: demo.now, llm: null, pilotTms: { baseUrl: demo.tms.url, rpm: 1000, backgroundRpm: 900, baseDelayMs: 5 } });
  assert.equal(await demo.play(built), 20);
  assert.equal(real.requests.length, 0);
  const rows = built.db.all<{ outcome: string | null; needs_ops: string | null }>('SELECT outcome, needs_ops FROM conversations');
  const outcomes = rows.map((r) => r.outcome);
  assert.deepEqual([outcomes.filter((o) => o === 'reattempt').length, outcomes.filter((o) => o === 'rto').length, outcomes.filter((o) => o === 'opt_out').length], [7, 1, 1]);
  const desk = rows.map((r) => r.needs_ops);
  for (const why of ['Customer asked for a person', 'Wants a change after booking', 'No reply after one reminder']) assert.ok(desk.includes(why), why);
  const keys = demo.tms.writes.map((w) => w.awb + w.action);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(demo.now(), start);

  const ndr = real.add();
  const r = await built.app.inject({ method: 'POST', url: '/api/eval/conversations', payload: { awb: ndr.awb, tms_api_key: 'judge-key' } });
  assert.equal(r.statusCode, 201);
  assert.ok(real.requests.length > 0);

  // A visitor opens the console without a password, but cannot reach the judges' chats or the rules they run on.
  const call = async (method: 'GET' | 'POST' | 'PUT', url: string, cookie = '', payload?: object) => {
    const x = await built.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
    return { status: x.statusCode, body: x.json() as any, cookie: String(x.headers['set-cookie']).split(';')[0]! };
  };
  assert.equal((await call('GET', '/api/ops/metrics')).status, 401);
  const guest = (await call('POST', '/api/ops/guest')).cookie, staff = (await call('POST', '/api/ops/login', '', { password: 'x' })).cookie;
  const evalId = r.json().conversation_id as string;
  assert.equal((await call('GET', '/api/ops/conversations?source=all', guest)).body.total, 20);
  assert.equal((await call('GET', '/api/ops/conversations?source=all', staff)).body.total, 21);
  assert.equal((await call('GET', `/api/ops/conversations/${evalId}`, guest)).status, 404);
  assert.equal((await call('POST', `/api/ops/conversations/${evalId}/takeover`, guest)).status, 404);
  assert.equal((await call('GET', `/api/ops/conversations/${evalId}`, staff)).status, 200);
  assert.equal((await call('PUT', '/api/ops/brands/boAt', guest, { languages: ['en'], actions: [] })).status, 403);
  assert.equal((await call('GET', '/api/ops/metrics', guest.replace('guest-', ''))).status, 401);
  const own = rows.length && built.db.get<{ id: string }>("SELECT id FROM conversations WHERE source != 'eval' AND outcome IS NULL AND needs_ops IS NULL")!.id;
  assert.equal((await call('POST', `/api/ops/conversations/${own}/takeover`, guest)).status, 200);
  await built.app.close(); await demo.tms.stop(); await real.stop(); built.db.close();
});
