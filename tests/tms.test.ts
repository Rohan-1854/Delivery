import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FakeTms } from '../fake-tms/server.ts';
import { buildApp } from '../server/app.ts';
import { RateLimiter, TmsClient, TmsError } from '../server/tms/client.ts';
import { MONDAY, world } from './helpers.ts';

const client = (tms: FakeTms, over = {}) => new TmsClient({ baseUrl: tms.url, key: 'k', rpm: 1000, backgroundRpm: 1000, baseDelayMs: 5, ...over });

test('a lost response leads to one booking, retried with the same key', async () => {
  const w = await world({ fake: { loseWriteResponses: 1 } });
  const c = await w.chat();
  await c.say('tomorrow evening');
  const reply = await c.say('Yes, correct');
  assert.match(reply, /Done.*22 December.*evening/);
  assert.equal(c.writes().length, 1);
  const posts = w.tms.requests.filter((r) => r.method === 'POST');
  assert.deepEqual(posts.map((r) => r.status), [500, 200]);
  await w.close();
});

test('every kind of write survives a lost response exactly once', async () => {
  const w = await world({ fake: { loseWriteResponses: 2 } });
  const runs: [string, string[], string][] = [
    ['CUSTOMER_REFUSED', ['cancel it', 'yes'], 'rto'], ['COD_NOT_READY', ['send upi link', 'yes'], 'payment-mode'],
    ['ADDRESS_ISSUE', ['Flat 9, Hill Road, near City Mall, 400021', 'yes'], 'address'], ['CUSTOMER_NOT_REACHABLE', ['STOP'], 'opt-out'],
  ];
  await Promise.all(runs.map(async ([reason_code, turns, action]) => {
    const c = await w.chat({ reason_code });
    for (const t of turns) await c.say(t);
    assert.deepEqual(c.writes().map((x) => x.action), [action]);
  }));
  await w.close();
});

test('when the TMS stays down the customer is told the truth, and the write finishes later', async () => {
  const w = await world({ fake: { failWrites: 5 }, cfg: { writeWaitMs: 50 } });
  const c = await w.chat();
  await c.say('tomorrow evening');
  const reply = await c.say('yes');
  assert.match(reply, /once it is confirmed/);
  assert.doesNotMatch(reply, /Done/);
  w.tms.options.failWrites = 0;
  w.db.run('UPDATE outbox SET next_at = 0');
  await w.outbox.drain();
  await w.engine.exclusive(c.id, async () => {});
  assert.equal(c.writes().length, 1);
  assert.match(w.store.messages(c.id).at(-1)!.text, /Done\./);
  await w.close();
});

test('a crash after the TMS applied the write does not book twice', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ndr-'));
  const dbPath = path.join(dir, 'a.db');
  const w = await world({ cfg: { dbPath } });
  const c = await w.chat();
  await c.say('tomorrow evening');
  await c.say('yes');
  // Rewind to the moment before the answer arrived, then start a new process on the same database.
  w.db.run("UPDATE outbox SET status = 'sending', response = NULL");
  await w.app.close(); w.db.close();
  const again = buildApp(w.cfg, { now: () => MONDAY, llm: null });
  await again.outbox.drain();
  assert.equal(c.writes().length, 1);
  assert.equal(again.db.get<{ status: string }>('SELECT status FROM outbox')!.status, 'done');
  await again.app.close(); again.db.close(); await w.tms.stop();
  fs.rmSync(dir, { recursive: true });
});

/** Stops the server at a chosen moment and starts a new one on the same database. */
async function crash(change: string, turns: string[], over: object = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ndr-'));
  const w = await world({ cfg: { dbPath: path.join(dir, 'a.db') } });
  const c = await w.chat(over);
  for (const t of turns) await c.say(t);
  for (const sql of change.split(';').filter((x) => x.trim())) w.db.run(sql);
  await w.app.close(); w.db.close();
  const again = buildApp(w.cfg, { now: () => MONDAY, llm: null });
  await again.outbox.drain();
  await new Promise((r) => setImmediate(r));
  const last = again.db.get<{ sender: string; text: string }>('SELECT sender, text FROM messages ORDER BY id DESC LIMIT 1')!;
  const conv = again.store.conversation(c.id)!;
  await again.app.close(); again.db.close(); await w.tms.stop();
  fs.rmSync(dir, { recursive: true });
  return { writes: c.writes(), last, conv };
}
const LOSE_REPLY = "DELETE FROM messages WHERE id = (SELECT max(id) FROM messages); UPDATE outbox SET status = 'sending', response = NULL;";

test('after a crash mid-write, the customer still gets the confirmation', async () => {
  const r = await crash(`${LOSE_REPLY} UPDATE conversations SET state = 'confirm', outcome = NULL`, ['tomorrow evening', 'yes']);
  assert.equal(r.writes.length, 1);
  assert.equal(r.last.sender, 'agent');
  assert.match(r.last.text, /Done\. We will come on Tuesday, 22 December, evening/);
  assert.equal(r.conv.state, 'done');
});

test('after a crash mid-address-update, the customer is still offered a slot', async () => {
  const r = await crash(`${LOSE_REPLY} UPDATE conversations SET outcome = NULL`, ['Flat 302, Shanti Apartments, near SBI ATM, 400021', 'yes'], { reason_code: 'ADDRESS_ISSUE' });
  assert.equal(r.writes.length, 1);
  assert.match(r.last.text, /address is updated[\s\S]*Which day and time/);
});

test('a message left unanswered by a crash goes to the desk', async () => {
  const r = await crash("DELETE FROM messages WHERE id = (SELECT max(id) FROM messages); UPDATE conversations SET last_in_at = last_out_at + 1", ['tomorrow']);
  assert.equal(r.conv.needs_ops, 'Not answered because of a restart');
});

test('even a lost database cannot move an existing booking', async () => {
  const w = await world();
  const c = await w.chat();
  await c.say('tomorrow evening'); await c.say('yes');
  for (const table of ['outbox', 'conversations', 'shipments']) w.db.run(`DELETE FROM ${table}`);
  w.tms.shipments.get(c.awb).status = 'NDR'; // Worst case: the shipment status is stale too.
  const r = await w.post('/api/eval/conversations', { awb: c.awb, tms_api_key: 'eval-key' });
  const say = (text: string) => w.post(`/api/eval/conversations/${r.body.conversation_id}/messages`, { text });
  await say('day after tomorrow morning');
  const reply = (await say('yes')).body.messages[0].text;
  assert.equal(c.writes().length, 1);
  assert.match(reply, /booked for Tuesday, 22 December/);
  await say('ok then day after tomorrow afternoon'); await say('yes');
  assert.equal(c.writes().length, 1);
  await w.close();
});

test('two confirmations at the same moment book once', async () => {
  const w = await world({ fake: { loseWriteResponses: 1 } });
  const c = await w.chat();
  await c.say('tomorrow evening');
  await Promise.all([c.say('yes'), c.say('yes'), c.say('yes')]);
  assert.equal(c.writes().length, 1);
  await w.close();
});

test('reads retry through random 500s', async () => {
  const tms = await new FakeTms({ readFailRate: 0.4 }).start();
  const ndr = tms.add();
  const c = client(tms, { maxAttempts: 12 });
  for (let i = 0; i < 20; i++) assert.equal((await c.ndrByAwb(ndr.awb))!.awb, ndr.awb);
  await tms.stop();
});

test('a clear refusal is not retried', async () => {
  const tms = await new FakeTms().start();
  const ndr = tms.add();
  await assert.rejects(client(tms).write(ndr.awb, 'reattempt', { date: '2020-01-01', slot: 'morning' }, 'k1', Infinity), (e: TmsError) => e.code === 'BAD_DATE');
  assert.equal(tms.requests.length, 1);
  await tms.stop();
});

test('429 waits for Retry-After and then succeeds', async () => {
  const tms = await new FakeTms({ rpm: 1 }).start();
  const ndr = tms.add();
  const c = client(tms);
  await c.shipment(ndr.awb);
  const started = Date.now();
  setTimeout(() => { tms.options.rpm = 10; }, 300);
  await c.shipment(ndr.awb);
  assert.ok(Date.now() - started >= 950);
  assert.deepEqual(tms.requests.map((r) => r.status), [200, 429, 200]);
  await tms.stop();
});

test('the limiter never exceeds its window, and customers go before polling', async () => {
  const limiter = new RateLimiter(5, 3, 400);
  const log: { lane: string; at: number }[] = [];
  const go = (lane: 'customer' | 'background') => limiter.take(lane).then(() => log.push({ lane, at: Date.now() }));
  await Promise.all([...Array.from({ length: 6 }, () => go('background')), ...Array.from({ length: 6 }, () => go('customer'))]);
  // Timestamps are read just after the slot is granted, so allow a few milliseconds.
  for (const a of log) assert.ok(log.filter((b) => b.at >= a.at && b.at < a.at + 390).length <= 5);
  assert.ok(log.slice(0, 5).filter((x) => x.lane === 'background').length <= 3);
  assert.equal(log.length, 12);
});

test('the poller reads every page, contacts only the allowed backlog, and picks up new failures', async () => {
  const w = await world({ cfg: { backlogContacts: 7 } });
  for (let i = 0; i < 130; i++) w.tms.add({ reason_code: 'COD_NOT_READY' });
  await w.poller!.poll();
  const count = (sql: string) => w.db.get<{ n: number }>(`SELECT count(*) n FROM ${sql}`)!.n;
  assert.equal(count('shipments'), 130);
  await w.poller!.contact(50);
  assert.equal(count('conversations'), 7);
  w.tms.add();
  await w.poller!.poll();
  await w.poller!.contact(50);
  assert.equal(count('conversations'), 8);
  // A second look at the same feed messages nobody again.
  await w.poller!.poll(); await w.poller!.contact(50);
  assert.equal(count('messages'), 8);
  await w.close();
});

test('a first sync that breaks halfway does not message the whole backlog', async () => {
  const w = await world({ cfg: { backlogContacts: 3 } });
  for (let i = 0; i < 130; i++) w.tms.add();
  const real = w.tenants.get(w.poller!.tenant);
  const page = real.ndrPage.bind(real);
  real.ndrPage = async (p, lane) => { if (p === 3) throw new Error('down'); return page(p, lane); };
  await w.poller!.poll();
  real.ndrPage = page;
  await w.poller!.poll(); await w.poller!.contact(200);
  assert.equal(w.db.get<{ n: number }>('SELECT count(*) n FROM conversations')!.n, 3);
  await w.close();
});

test('a clear yes to a readback the customer just declined books it, but a bare no never does', async () => {
  const w = await world();
  const a = await w.chat({ reason_code: 'COD_NOT_READY' });
  for (const t of ['can I pay online instead?', 'no wait', 'ok yes switch to online']) await a.say(t);
  assert.deepEqual(a.writes().map((x) => x.action), ['payment-mode']);
  const b = await w.chat();
  for (const t of ['tomorrow evening', 'no', 'tomorrow morning']) await b.say(t);
  assert.deepEqual(b.writes(), []);
  await w.close();
});
