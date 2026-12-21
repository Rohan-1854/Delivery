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
  await built.app.close(); await demo.tms.stop(); await real.stop(); built.db.close();
});
