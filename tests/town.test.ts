import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { assign, HOUSE_GAP, LINES, LOTS, mood, onHub, onLake, toRoad, type TownRow } from '../web/src/town/layout.ts';
import { LINES_SPOKEN, script, seconds } from '../web/src/town/script.ts';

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

test('tour titles carry the live totals and read well for one or none', () => {
  const titles = (f: Parameters<typeof script>[0], count: number) => script(f, { reason: 'ADDRESS_ISSUE', count }).map((s) => s.title).join('|');
  const full = titles({ contacted: 20, rescued: 8, needsOps: 3, inrPerRescue: 0.91 }, 7);
  for (const s of ['20 failed deliveries', 'Address issue: 7 customers', '3 customers need a person', '8 of 20 rescued so far, about ₹0.91 each']) assert.ok(full.includes(s), s);
  const quiet = titles({ contacted: 1, rescued: 0, needsOps: 0, inrPerRescue: null }, 1);
  for (const s of ['1 failed delivery.', ': 1 customer|', 'A person can always step in', '0 of 1 rescued so far']) assert.ok(quiet.includes(s), s);
  assert.doesNotMatch(quiet, /null|₹/);
});

test('the recorded voice matches the script', () => {
  const dir = new URL('../web/src/town/voice/', import.meta.url);
  assert.deepEqual(JSON.parse(fs.readFileSync(new URL('lines.json', dir), 'utf8')).lines, LINES_SPOKEN, 'run scripts/record-tour.mjs again');
  for (const [name, say] of Object.entries(LINES_SPOKEN)) {
    assert.ok(fs.statSync(new URL(`${name}.mp3`, dir)).size > 20_000, name);
    assert.doesNotMatch(say, /\d/, 'a recorded line cannot hold a live number');
  }
  const total = Object.values(LINES_SPOKEN).reduce((n, s) => n + seconds(s), 0);
  assert.ok(total > 60 && total < 110, `the tour lasts ${total} s`);
});
