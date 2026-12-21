import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assign, HOUSE_GAP, LINES, LOTS, mood, onHub, onLake, toRoad, type TownRow } from '../web/src/town/layout.ts';
import { script, seconds } from '../web/src/town/script.ts';

const row = (id: string, reason: string): TownRow => ({ id, name: id, reason, kind: 'waiting', note: '' });

test('house plots never sit on a road, the depot, the lake or each other', () => {
  for (const [i, a] of LOTS.entries()) {
    assert.ok(toRoad(a.house) >= 4.4 && !onHub(a.house, 2) && !onLake(a.house, 2));
    for (const b of LOTS.slice(i + 1)) assert.ok(Math.hypot(a.house.x - b.house.x, a.house.z - b.house.z) >= HOUSE_GAP);
  }
  LINES.forEach((l, i) => assert.ok(LOTS.filter((x) => x.line === i).length >= 10, `${l.reason} has too few plots`));
});

test('customers live on the road of their reason and keep their house', () => {
  const first = assign([row('a', 'ADDRESS_ISSUE'), row('b', 'COD_NOT_READY')], new Map());
  assert.equal(LINES[LOTS[first.get('a')!]!.line]!.reason, 'ADDRESS_ISSUE');
  const next = assign([row('c', 'ADDRESS_ISSUE'), row('a', 'ADDRESS_ISSUE'), row('d', 'NEW_REASON')], first);
  assert.equal(next.get('a'), first.get('a'));
  assert.ok(!next.has('b'));
  assert.equal(new Set(next.values()).size, next.size);
});

test('a full road leaves out the oldest and never shares a house', () => {
  const many = Array.from({ length: 80 }, (_, i) => row(`n${i}`, 'CUSTOMER_REFUSED'));
  const got = assign(many, new Map());
  assert.equal(got.size, LOTS.filter((l) => l.line === 4).length);
  assert.ok(got.has('n0') && !got.has('n79'));
  assert.equal(new Set([...got.values()]).size, got.size);
});

test('sky follows the hour', () => assert.deepEqual([12, 17, 22, 6].map(mood), ['day', 'golden', 'night', 'golden']));

test('the tour script is short, matches the totals and reads well for one or none', () => {
  const full = script({ contacted: 20, rescued: 8, needsOps: 3, inrPerRescue: 0.91 }, { reason: 'ADDRESS_ISSUE', count: 7 });
  const text = full.map((s) => s.say).join(' ');
  assert.match(text, /20 deliveries failed/); assert.match(text, /with 7 customers/); assert.match(text, /3 customers are waiting/); assert.match(text, /8 of 20 deliveries are rescued, at an estimated 91 paise each/);
  for (const s of full) assert.ok(seconds(s.say) < 15, `${s.name} is too long for one breath`); // Chrome cuts long speech
  const total = full.reduce((n, s) => n + seconds(s.say), 0);
  assert.ok(total > 60 && total < 110, `the tour lasts ${total} s`);
  const quiet = script({ contacted: 1, rescued: 0, needsOps: 0, inrPerRescue: null }, { reason: 'COD_NOT_READY', count: 1 }).map((s) => s.say).join(' ');
  assert.match(quiet, /1 delivery failed/); assert.match(quiet, /with 1 customer\./); assert.match(quiet, /Nobody is waiting/); assert.doesNotMatch(quiet, /null|estimated/);
});
