import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error plain JavaScript
import { ArmySim } from '@basewar/army-sim';
import { Viewer, encodeArmy, decodeArmy, readInput, rosterOf, viewRadius } from '@basewar/protocol';
import { originAllowed } from '../src/config.js';

/** Replays snapshots the way a browser does, to check it ends up with the truth. */
function follow(sim: any, id: number, seconds: number) {
  const v = new Viewer(id), seen = new Map<number, any>();
  let bytes = 0, last: any = null;
  for (let i = 0; i <= seconds * 20; i++) {   // ends ON a snapshot, not after one
    sim.step(); sim.drainEvents();
    if (i % 2) continue;
    const b = encodeArmy(sim, v);
    bytes += b.byteLength;
    last = decodeArmy(b);
    for (const g of last.gone) seen.delete(g);
    for (const p of last.fresh) seen.set(p.id, p);
  }
  return { seen, bytes, last };
}

test('what the browser rebuilds matches the server exactly', () => {
  const sim = new ArmySim({ seed: 5 });
  const me = sim.join('s', 'Me');
  const { seen, last } = follow(sim, me.id, 40);
  const truth = new Map<number, any>();
  sim.pickups.forEachNear(me.x, me.y, viewRadius(me.n), (p: any) => truth.set(p.id, p));
  assert.equal(seen.size, truth.size);
  for (const [id, p] of truth) {
    assert.ok(Math.abs(seen.get(id).x - p.x) < 0.1 && seen.get(id).v === p.v, 'recruit ' + id);
  }
  for (const a of last.armies) {
    const t = sim.armies[a.id];
    assert.ok(Math.abs(a.x - t.x) <= 0.06 && Math.abs(a.ay - t.ay) <= 0.06 && a.n === Math.round(t.n));
  }
  assert.equal(last.castles.length, 9);
});

test('round, teams and rewards reach the browser intact', () => {
  const sim = new ArmySim({ seed: 5, mode: 'team4' });
  const me = sim.join('s', 'Me', { skin: 3, level: 12, up: [1, 5, 0, 0, 0, 0] });
  sim.input(me.id, { angle: 1, move: 1, charge: false, seq: 77 });
  const { last } = follow(sim, me.id, 120);
  assert.equal(last.round.phase, 'play');
  assert.ok(Math.abs(last.round.left - sim.phaseT) < 0.11);
  assert.deepEqual(last.round.points, sim.points.map((p: number) => Math.round(p)));
  assert.equal(last.me.seq, 77);
  assert.equal(last.me.bankXp, Math.floor(me.bankXp));
  assert.equal(last.me.bankCoins, Math.floor(me.bankCoins));
  assert.ok(Math.abs(last.me.boost - me.boost) < 0.002);
  const r = rosterOf(sim)[me.id];
  assert.deepEqual([r.team, r.skin, r.level], [me.team, 3, 12]);
});

test('someone who is out watches whoever is left', () => {
  const sim = new ArmySim({ seed: 5, mode: 'last', wait: 1 });
  const me = sim.join('s', 'Me');
  for (let i = 0; i < 40; i++) sim.step();
  me.protectT = 0; me.hp = -1; sim.step();
  const { last } = follow(sim, me.id, 20);
  assert.equal(last.me.alive, false);
  assert.notEqual(last.me.eye, me.id);
  assert.ok(last.armies.some((a: any) => a.id === last.me.eye), 'and can see them');
});

test('traffic per player stays under 8 KB/s', () => {
  const sim = new ArmySim({ seed: 9 });
  const me = sim.join('s', 'Me');
  sim.step = sim.step.bind(sim);
  const { bytes } = follow(sim, me.id, 60);
  assert.ok(bytes / 60 / 1024 < 8, `${(bytes / 60 / 1024).toFixed(1)} KB/s`);
});

test('nonsense steering is refused', () => {
  for (const bad of [null, 5, 'x', [], [1, 1, 0], [NaN, 1, 0, 1], [Infinity, 1, 0, 1], ['1', 1, 0, 1], [1, NaN, 0, 1], [1e9, 1, 0, 1], [1, 1, 0, 'x'], [1, 1, 0, 256], [1, 1, 0, 1.5], { 0: 1 }]) {
    assert.equal(readInput(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(readInput([1, 99, 1, 9]), { angle: 1, move: 1, charge: true, seq: 9 });
  assert.deepEqual(readInput([1, -5, 'yes', 0]), { angle: 1, move: 0, charge: false, seq: 0 });
});

test('website allow-list, including portal sub-addresses', () => {
  const list = ['https://basewar.io', 'https://*.crazygames.com'];
  for (const ok of ['https://basewar.io', 'https://king.crazygames.com', 'https://a.b.crazygames.com']) assert.ok(originAllowed(ok, list), ok);
  for (const no of ['http://basewar.io', 'https://basewar.io.evil.com', 'https://evilcrazygames.com', 'https://crazygames.com.evil.com',
    'http://x.crazygames.com', 'https://.crazygames.com', 'https://evil.com/.crazygames.com', undefined, '']) assert.ok(!originAllowed(no, list), String(no));
});
