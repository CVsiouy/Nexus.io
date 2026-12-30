import test from 'node:test';
import assert from 'node:assert/strict';
import { ArmySim, cleanName } from '../ArmySim.js';
import * as C from '../constants.js';

/** Two chosen armies face to face, everyone else removed. */
function duel(n1, n2, gap = 0, seed = 7) {
  const s = new ArmySim({ seed, armies: 2 });
  const [a, b] = s.armies;
  for (const p of [...s.pickups.cells].flatMap((c) => [...c])) s.pickups.remove(p);
  s._refillPickups = () => {};
  for (const [k, n, x] of [[a, n1, 1800], [b, n2, 1800 + gap]]) {
    Object.assign(k, { bot: false, n, x, y: 1800, ax: x, ay: 1800, protectT: 0, move: 0, alive: true });
    k.r = 16 + 9 * Math.sqrt(n);
  }
  s.castles = [];
  return { s, a, b };
}
const run = (s, sec, each) => { for (let i = 0; i < sec * 20; i++) { each?.(i); s.step(); } };

test('walking over recruits grows the army', () => {
  const { s, a } = duel(8, 8, 3000);
  s.pickups.add(1850, 1800, 5);
  a.move = 1; a.angle = 0;
  run(s, 1);
  assert.ok(a.n >= 13, `n=${a.n}`);
});

test('the bigger crowd wins and keeps more', () => {
  const { s, a, b } = duel(100, 50, 120);
  a.hp = b.hp = 1e9; a.maxHp = b.maxHp = 1e9;
  run(s, 12);
  assert.ok(b.n < 5, `small army left: ${b.n}`);
  assert.ok(a.n > 55, `big army left: ${a.n}`);
});

test('running exposes the king, standing still hides him', () => {
  const { s, a } = duel(100, 8, 3000);
  const still = s.cover(a);
  a.move = 1; a.angle = 0;
  run(s, 2);
  assert.ok(still > 0.8, `still ${still}`);
  assert.ok(s.cover(a) < 0.55, `running ${s.cover(a)}`);
});

test('a tiny army can topple a giant by striking its king', () => {
  const { s, a, b } = duel(15, 250, 420);
  b.x = b.ax = 2600; a.x = a.ax = 2600; a.y = a.ay = 2200; b.y = b.ay = 2700;
  let lowest = Infinity;
  run(s, 40, () => {
    if (!a.alive || !b.alive) return;
    lowest = Math.min(lowest, b.hp);
    // The giant always chases straight at the small king...
    b.move = 1; b.angle = Math.atan2(a.y - b.y, a.x - b.x);
    const d = Math.hypot(b.x - a.x, b.y - a.y), to = Math.atan2(b.y - a.y, b.x - a.x);
    // ...who runs until the charge is ready, then turns and strikes.
    if (a.chargeT > 0) return;
    if (a.chargeCd <= 0 && d < 250) s.input(a.id, { angle: to, move: 1, charge: true });
    else {
      const home = Math.atan2(2600 - a.y, 2600 - a.x);
      const far = Math.hypot(a.x - 2600, a.y - 2600) > 1900;
      s.input(a.id, { angle: far ? home + 0.8 : to + Math.PI, move: 1, charge: false });
    }
  });
  assert.ok(a.alive && !b.alive, `small alive=${a.alive} giant alive=${b.alive}, giant's lowest health ${lowest.toFixed(0)}`);
});

test('a fallen king scatters his army as recruits', () => {
  const { s, a, b } = duel(20, 200, 40);
  b.hp = -99; b.hurtBy = a.id; b.hurtAt = s.time;
  const before = s.pickups.count;
  s.step();
  assert.equal(b.alive, false);
  assert.ok(a.kills === 1 && a.n > 30, `killer has ${a.n}`);
  assert.ok(s.pickups.count > before);
});

test('charging costs soldiers and has a cooldown', () => {
  const { s, a } = duel(100, 8, 3000);
  s.input(a.id, { angle: 0, move: 1, charge: true });
  assert.ok(a.n < 100);
  const n = a.n;
  s.input(a.id, { angle: 0, move: 1, charge: true });
  assert.equal(a.n, n, 'second charge refused');
  run(s, C.CHARGE_CD + 0.1);
  s.input(a.id, { angle: 0, move: 1, charge: true });
  assert.ok(a.chargeT > 0, 'ready again');
});

test('castles are captured, pay out, and are lost on death', () => {
  const { s, a } = duel(20, 8, 3000);
  s.castles = [{ id: 0, x: 1800, y: 1800, owner: -1, by: -1, prog: 0 }];
  run(s, C.CASTLE_TIME + 0.2);
  assert.equal(s.castles[0].owner, a.id);
  const n = a.n; run(s, 10);
  assert.ok(a.n > n + 2, 'income');
  a.hp = -99; s.step();
  assert.equal(s.castles[0].owner, -1);
});

test('upgrade cards: offered as you grow, validated, applied', () => {
  const { s, a } = duel(8, 8, 3000);
  s._recruit(a, 40);
  assert.equal(a.offers.length, 1);
  assert.equal(s.pickCard(a.id, 9), false, 'nonsense index refused');
  assert.equal(s.pickCard(a.id, 0), true);
  assert.equal(a.offers.length, 1, 'second owed card follows');
  s.pickCard(a.id, 1);
  assert.equal(a.offers.length, 0);
  assert.equal(Object.values(a.cards).reduce((x, y) => x + y, 0), 2);
});

test('nobody leaves the island', () => {
  const { s, a } = duel(8, 8, 1000);
  a.move = 1; a.angle = Math.PI;
  run(s, 30, (i) => { if (i % 80 === 0) s.input(a.id, { angle: Math.PI, move: 1, charge: true }); });
  assert.ok(Math.hypot(a.x - C.CENTER, a.y - C.CENTER) <= C.ISLAND_R + 0.01);
});

test('people replace bots, and bots return when people leave', () => {
  const s = new ArmySim({ seed: 3 });
  assert.equal(s.humans(), 0);
  const seats = [];
  for (let i = 0; i < C.ARMIES; i++) seats.push(s.join('s' + i, 'P' + i));
  assert.ok(seats.every(Boolean));
  assert.equal(s.join('late', 'x'), null, 'full');
  assert.equal(new Set(seats.map((a) => a.id)).size, C.ARMIES);
  s.leave(seats[0].id);
  assert.equal(s.humans(), C.ARMIES - 1);
  run(s, 3);
  assert.ok(s.armies[seats[0].id].alive && s.armies[seats[0].id].bot);
});

test('dead people wait for a respawn request; the request cannot be spammed', () => {
  const s = new ArmySim({ seed: 4 });
  const a = s.join('me', 'Me');
  a.hp = -99; a.protectT = 0; s.step();
  assert.equal(a.alive, false);
  assert.equal(s.respawn(a.id), false, 'too soon');
  run(s, 6);
  assert.equal(a.alive, false, 'no automatic respawn');
  assert.equal(s.respawn(a.id), true);
  assert.equal(s.respawn(a.id), false, 'already alive');
  assert.ok(a.protectT > 0);
});

test('names are made safe', () => {
  assert.equal(cleanName('<b>hi</b>'), 'bhi/b');
  assert.equal(cleanName('   '), 'King');
  assert.equal(cleanName(null), 'King');
  assert.equal([...cleanName('x'.repeat(99))].length, 16);
});

test('five minutes of bots: numbers stay sane', () => {
  const s = new ArmySim({ seed: 11 });
  run(s, 300);
  for (const a of s.armies) {
    if (!a.alive) continue;
    assert.ok(Number.isFinite(a.x + a.y + a.ax + a.ay + a.n + a.hp), a.name);
    assert.ok(a.n >= 0 && a.hp > 0);
  }
  assert.ok(s.pickups.count <= C.MAX_PICKUPS);
});
