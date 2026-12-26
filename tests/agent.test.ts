import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LlmReader } from '../server/nlu/llm.ts';
import { maskDigits, maskForLlm } from '../server/pii.ts';
import { FRIDAY, world } from './helpers.ts';

test('nothing is written before the customer confirms', async () => {
  const w = await world();
  const c = await w.chat();
  assert.match(await c.say('tomorrow evening'), /Is that correct\?/);
  assert.equal(c.writes().length, 0);
  await w.close();
});

test('changing the slot at the read-back books the new one only', async () => {
  const w = await world();
  const c = await w.chat();
  await c.say('tomorrow evening');
  assert.match(await c.say('no, morning instead'), /22 December, morning/);
  await c.say('yes');
  assert.deepEqual(c.writes().map((x) => x.body), [{ date: '2026-12-22', slot: 'morning' }]);
  await w.close();
});

test('a change after booking goes to the desk and does not book again', async () => {
  const w = await world();
  const c = await w.chat();
  await c.say('tomorrow evening'); await c.say('yes');
  const reply = await c.say('actually make it day after tomorrow morning');
  assert.match(reply, /passed your request to a colleague/);
  await c.say('yes');
  assert.equal(c.writes().length, 1);
  assert.equal(w.store.conversation(c.id)!.needs_ops, 'Wants a change after booking');
  await w.close();
});

test('"parso" on a Friday is a Sunday, so another day is offered', async () => {
  const w = await world({ now: FRIDAY });
  const c = await w.chat();
  const reply = await c.say('parso shaam ko bhej do');
  assert.match(reply, /Sunday ko delivery nahi hoti.*Monday/s);
  await c.say('haan');
  assert.deepEqual(c.writes()[0]!.body, { date: '2026-12-28', slot: 'evening' });
  await w.close();
});

test('an unserviceable pincode is refused before any write', async () => {
  const w = await world();
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  assert.match(await c.say('Flat 4, Lake Road, near temple, 999999'), /do not deliver to pincode 999999/);
  await c.say('400021');
  await c.say('yes');
  assert.deepEqual(c.writes().map((x) => [x.action, x.body.pincode]), [['address', '400021']]);
  await w.close();
});

test('address and slot in one message are confirmed together and both written', async () => {
  const w = await world();
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  await c.say('Full address: Flat 4, Lake Road, landmark City Mall, 400021. Come tomorrow evening');
  await c.say('yes');
  assert.deepEqual(c.writes().map((x) => x.action), ['address', 'reattempt']);
  await w.close();
});

test('after an address fix the customer can still choose a slot', async () => {
  const w = await world();
  const c = await w.chat({ reason_code: 'ADDRESS_ISSUE' });
  await c.say('Flat 4, Lake Road, near City Mall, 400021');
  assert.match(await c.say('yes'), /updated.*Which day/s);
  await c.say('tomorrow morning'); await c.say('yes');
  assert.deepEqual(c.writes().map((x) => x.action), ['address', 'reattempt']);
  await w.close();
});

test('STOP: one confirmation, one opt-out, then silence', async () => {
  const w = await world();
  const c = await w.chat();
  assert.match(await c.say('STOP'), /not receive any more/);
  assert.equal(await c.say('hello?'), '');
  assert.equal(await c.say('tomorrow evening'), '');
  assert.deepEqual(c.writes().map((x) => x.action), ['opt-out']);
  w.clock.now += 10 * 3_600_000;
  await w.engine.chase();
  assert.equal(w.store.messages(c.id).filter((m) => m.sender !== 'customer').length, 2);
  await w.close();
});

test('STOP also works while a person has taken over, and blocks the desk', async () => {
  const w = await world();
  const c = await w.chat();
  await w.engine.takeOver(c.id);
  await c.say('stop messaging me');
  assert.equal(await w.engine.opsMessage(c.id, 'hi'), false);
  assert.equal(await w.engine.takeOver(c.id), false);
  await w.close();
});

test('a pilot opt-out covers the same phone number on another order', async () => {
  const w = await world();
  const customer = { name: 'Asha Verma', phone: '9000000001', preferred_language: null };
  w.tms.add({ customer });
  await w.poller!.poll(); await w.poller!.contact();
  const first = w.db.get<{ id: string }>('SELECT id FROM conversations')!;
  await w.engine.receive(first.id, 'STOP');
  w.tms.add({ customer });
  await w.poller!.poll(); await w.poller!.contact();
  assert.equal(w.db.all("SELECT 1 FROM messages WHERE sender = 'agent'").length, 2);
  await w.close();
});

test('one reminder, then the desk, never a second reminder', async () => {
  const w = await world();
  const c = await w.chat({ language: 'hi' });
  const agent = () => w.store.messages(c.id).filter((m) => m.sender === 'agent');
  w.clock.now += 61 * 60_000; await w.engine.chase(); await w.engine.chase();
  assert.equal(agent().length, 2);
  assert.match(agent()[1]!.text, /रिमाइंडर/);
  w.clock.now += 61 * 60_000; await w.engine.chase();
  w.clock.now += 900 * 60_000; await w.engine.chase();
  assert.equal(agent().length, 2);
  assert.equal(w.store.conversation(c.id)!.needs_ops, 'No reply after one reminder');
  assert.equal(c.writes().length, 0);
  await w.close();
});

test('human takeover silences the agent; release drops the old read-back', async () => {
  const w = await world();
  const c = await w.chat();
  await c.say('tomorrow evening');
  const auth = await w.signIn();
  assert.equal((await w.post(`/api/ops/conversations/${c.id}/takeover`, {}, auth)).status, 200);
  assert.equal(await c.say('yes'), '');
  assert.equal(c.writes().length, 0);
  assert.equal((await w.post(`/api/ops/conversations/${c.id}/messages`, { text: 'Hello, Fatima here' }, auth)).status, 200);
  await w.post(`/api/ops/conversations/${c.id}/release`, {}, auth);
  await c.say('yes');
  assert.equal(c.writes().length, 0);
  await w.close();
});

test('the desk cannot double-book either', async () => {
  const w = await world();
  const c = await w.chat();
  await c.say('tomorrow evening'); await c.say('yes');
  const auth = await w.signIn();
  await w.post(`/api/ops/conversations/${c.id}/takeover`, {}, auth);
  const r = await w.post(`/api/ops/conversations/${c.id}/action`, { action: 'reattempt', body: { date: '2026-12-23', slot: 'morning' } }, auth);
  assert.equal(r.status, 409);
  assert.equal(c.writes().length, 1);
  await w.close();
});

test('ops routes and customer data need a sign-in', async () => {
  const w = await world();
  const c = await w.chat();
  for (const url of ['/api/ops/metrics', '/api/ops/conversations', `/api/ops/conversations/${c.id}`]) assert.equal((await w.get(url)).status, 401);
  assert.equal((await w.get('/api/ops/metrics', { cookie: 'ops=99999999999999.forged' })).status, 401);
  assert.equal((await w.post('/api/ops/login', { password: 'nope' })).status, 401);
  assert.equal((await w.post('/api/ops/guest', {})).status, 404, 'no guest entry outside demo mode');
  assert.equal((await w.get('/api/ops/metrics', await w.signIn())).status, 200);
  await w.close();
});

test('eval hooks are off unless enabled', async () => {
  const w = await world({ cfg: { evalHooks: false } });
  assert.equal((await w.post('/api/eval/conversations', { awb: 'x', tms_api_key: 'y' })).status, 404);
  await w.close();
});

test('brand rules: a disallowed action goes to the desk', async () => {
  const w = await world();
  w.store.saveBrand('Bewakoof', { tone: 'formal', actions: ['reattempt'], languages: ['en'] });
  const c = await w.chat({ reason_code: 'CUSTOMER_REFUSED', language: 'hi' });
  assert.match(c.opening, /^Dear Asha/);
  assert.match(await c.say('cancel it'), /colleague/);
  await c.say('yes');
  assert.equal(c.writes().length, 0);
  await w.close();
});

test('no phone number, address or name reaches the LLM', async () => {
  const seen: string[] = [];
  const llm: LlmReader = async (masked, topic) => { seen.push(`${masked} ${topic}`); return { understanding: null, output: '', inputTokens: 100, outputTokens: 10 }; };
  const w = await world({ llm });
  const secrets = ['9876543210', '98765 43210', 'Lake Road', 'Shanti', '400021', 'Asha', 'asha@example.com'];
  const lines = ['hmm my number is 9876543210 lol', 'reach me on +91 98765 43210 whatever dude', 'Asha speaking wassup', 'mail asha@example.com ok whatever then',
    'umm Flat 4 Shanti Apartments Lake Road', 'near Lake Road temple dunno', 'xyz 400021 abc', 'blah Shanti Apartments, Lake Road blah'];
  for (const reason_code of ['ADDRESS_ISSUE', 'CUSTOMER_NOT_REACHABLE']) for (const line of lines) await (await w.chat({ reason_code })).say(line);
  assert.ok(seen.length >= 4, `the LLM was called ${seen.length} times`);
  for (const s of secrets) assert.ok(!seen.some((x) => x.toLowerCase().includes(s.toLowerCase())), `${s} leaked`);
  await w.close();
});

test('masking', () => {
  assert.equal(maskDigits('call +91 98765-43210 or a.b@c.in, pin 400 021'), 'call [PHONE] or [EMAIL], pin [PINCODE]');
  assert.equal(maskForLlm('Flat 4, Lake Road'), null);
});

test('an LLM outage falls back to the local rules', async () => {
  const w = await world({ llm: async () => { throw new Error('down'); } });
  const c = await w.chat();
  assert.match(await c.say('blorp glorp zlorp'), /did not understand/);
  await c.say('tomorrow evening'); await c.say('yes');
  assert.equal(c.writes().length, 1);
  await w.close();
});

test('starting the same conversation twice does not message the customer twice', async () => {
  const w = await world();
  const c = await w.chat();
  const again = await w.post('/api/eval/conversations', { awb: c.awb, tms_api_key: 'eval-key' });
  assert.equal(again.body.conversation_id, c.id);
  assert.equal(w.store.messages(c.id).length, 1);
  assert.equal((await w.post('/api/eval/conversations', { awb: 'NOPE', tms_api_key: 'eval-key' })).status, 404);
  await w.close();
});
