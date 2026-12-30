import test from 'node:test';
import assert from 'node:assert/strict';
import { ArmySim, cleanName } from '../ArmySim.js';
import * as C from '../constants.js';
import { stepKing } from '../movement.js';
import { MODES, XP } from '../modes.js';
import { cleanKit, levelOf, xpForLevel, SKINS, MAX_LEVEL } from '../progress.js';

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
  s.castles0 = s.castles;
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
  s.castles = [{ ...s.castles0[0], x: 1800, y: 1800 }];
  run(s, C.CASTLE_TIME + 0.2);
  assert.equal(s.castles[0].owner, a.id);
  assert.equal(a.bankCoins, 0, 'capturing is easy, so it pays no coins');
  assert.ok(a.bankXp >= XP.capture && a.bankXp < XP.capture + 8, 'only a little XP');
  const n = a.n, coins = a.bankCoins, room = s.room(a);
  assert.equal(room, C.ROOM_BASE + C.ROOM_CASTLE, 'a castle makes room for more');
  s.events = [];
  run(s, 13);
  assert.ok(a.n > n + 2 * C.CASTLE_SENDS - 0.01, 'soldiers arrive');
  assert.equal(a.bankCoins, coins + 2, 'and coins');
  assert.equal(s.events.filter((e) => e.t === 'pay' && e.to === a.id).length, 2, 'and the player is told');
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

test('big armies slowly shrink, small ones do not, and full ones stop growing', () => {
  const { s, a, b } = duel(C.ROOM_BASE, 30, 3000);
  run(s, 30);
  assert.ok(a.n < 75 && a.n > 65, `slowly: ${a.n}`);
  assert.equal(b.n, 30, 'under half full: nobody leaves');
  a.n = C.ROOM_BASE;
  const xp = a.score;
  s._recruit(a, 10);
  assert.equal(a.n, C.ROOM_BASE, 'no room');
  assert.equal(a.score, xp + 10, 'but still XP');
});

test('XP counts recruits, fighting and king kills', () => {
  const { s, a, b } = duel(50, 40, 60);
  a.hp = b.hp = 1e9; a.maxHp = b.maxHp = 1e9;
  run(s, 2);
  assert.ok(a.score > 1 && b.score > 1, 'both learn from fighting');
  const before = a.score;
  b.hp = -1; b.hurtBy = a.id; s.step();
  assert.ok(a.score >= before + 25);
});

test('a slightly early charge is allowed but not free, and goes where asked', () => {
  const { s, a } = duel(50, 8, 3000);
  a.chargeCd = 0.2; a.dir = 0;
  s.input(a.id, { angle: 2, move: 0, charge: true });
  assert.ok(a.chargeT > 0 && Math.abs(a.dir - 2) < 1e-9);
  assert.ok(Math.abs(a.chargeCd - (C.CHARGE_CD + 0.2)) < 1e-9);
});

test('a dash covers the same ground at any frame rate', () => {
  const far = (dt) => { const a = { x: 2600, y: 2600, vx: 0, vy: 0, dir: 0, angle: 0, move: 1, n: 50, chargeT: C.CHARGE_TIME }; for (let t = 0; t < 1 - 1e-9; t += dt) stepKing(a, dt); return a.x; };
  assert.ok(Math.abs(far(1 / 20) - far(1 / 60)) < 0.5, `${far(1 / 20)} vs ${far(1 / 60)}`);
});

test('last king standing: gathers, starts fresh, ends with one winner', () => {
  const s = new ArmySim({ seed: 5, mode: 'last', wait: 3 });
  const me = s.join('me', 'Me');
  run(s, 2.5);
  assert.equal(s.phase, 'wait');
  assert.ok(s.armies.every((a) => a.alive), 'nobody dies while waiting');
  run(s, 1);
  assert.equal(s.phase, 'play');
  assert.equal(s.join('late', 'x'), null, 'no late entry');
  me.move = 0;
  let deaths = 0;
  run(s, 300, () => { deaths += s.drainEvents().filter((e) => e.t === 'death').length; });
  assert.equal(s.phase, 'over', `still ${s.armies.filter((a) => a.alive).length} alive`);
  assert.equal(s.armies.filter((a) => a.alive).length, 1);
  assert.equal(new Set(s.armies.map((a) => a.place)).size, s.armies.length, 'everyone has their own place');
  assert.ok(!me.alive && s.respawn(me.id) === false, 'one life');
  assert.ok(me.bankCoins >= 5);
});

test('last king standing ends if the runner-up quits', () => {
  const s = new ArmySim({ seed: 5, mode: 'last', wait: 0.1, armies: 2 });
  const a = s.join('a', 'A'), b = s.join('b', 'B');
  run(s, 3.2);
  assert.equal(s.phase, 'play');
  s.leave(b.id);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, a.side);
});

for (const mode of ['team2', 'team4']) test(`${mode}: friends don't fight, castles score, rounds repeat`, () => {
  const s = new ArmySim({ seed: 9, mode });
  const people = Array.from({ length: s.teams }, (_, i) => s.join('p' + i, 'P'));
  assert.equal(new Set(people.map((p) => p.team)).size, s.teams, 'people are spread over the teams');
  const [a, b] = s.armies.filter((x) => x.team === 0);
  Object.assign(b, { x: a.x, y: a.y, ax: a.x, ay: a.y, protectT: 0 }); a.protectT = 0;
  const hp = b.hp; s.step(); assert.equal(b.hp, hp);
  run(s, MODES[mode].round - 10);
  assert.ok(s.points.every((p) => p > 0), s.points.join());
  run(s, 12);
  assert.equal(s.phase, 'over');
  assert.equal(s.points[s.winner], Math.max(...s.points));
  assert.ok(s.drainEvents().some((e) => e.t === 'over'));
  run(s, 13);
  assert.equal(s.phase, 'play');
  assert.ok(s.points.every((p) => p < 10) && people.every((p) => p.alive), 'a fresh round for everyone');
});

test('claims from a browser are cut down to size', () => {
  const k = cleanKit({ skin: 999, level: 1e9, up: [99, -5, 2.5, 'x', null, 5] });
  assert.equal(k.skin, 0, 'the last skin is a paid one: never on a browser\'s word');
  assert.equal(cleanKit({ skin: 7 }).skin, 7);
  assert.equal(k.level, MAX_LEVEL);
  assert.deepEqual(Object.values(k.up), [5, 0, 0, 0, 0, 5]);
  for (const junk of [null, 5, 'x', [], { up: {} }]) assert.equal(cleanKit(junk).skin, 0);
  const s = new ArmySim({ seed: 1 });
  const a = s.join('x', 'x', { up: [99, 99, 99, 99, 99, 99] });
  assert.ok(a.maxHp <= 120 && a.n <= C.START_ARMY + 5 && a.boost <= 1.0501);
});

test('levels need more XP each time', () => {
  assert.equal(levelOf(0), 1);
  for (let l = 1; l < 40; l++) { assert.equal(levelOf(xpForLevel(l)), l); assert.ok(xpForLevel(l + 1) > xpForLevel(l)); }
});

test('buffs help for one life, and wait for the battle to start', () => {
  const s = new ArmySim({ seed: 3 }); let bag = ['recruits', 'guard', 'card', 'xp'];
  s.buffsFor = () => { const b = bag; bag = []; return b; };
  const a = s.join('me', 'Me');
  assert.deepEqual([a.n, a.protectT, a.offers.length, a.wise], [C.START_ARMY + 10, 10, 1, true]);
  assert.ok(s.drainEvents().some((e) => e.t === 'buffs' && e.to === a.id));
  s._xp(a, 10);
  assert.deepEqual([a.bankXp, a.score], [15, 10], 'more towards the level, not on the leaderboard');
  a.hp = -99; a.protectT = 0; s.step(); run(s, 2); s.respawn(a.id);
  assert.deepEqual([a.n < C.START_ARMY + 5, a.wise], [true, false], 'gone in the next life');
  const w = new ArmySim({ seed: 3, mode: 'last', wait: 1 }); let asked = 0;
  w.buffsFor = () => { asked++; return []; };
  w.join('me', 'Me'); assert.equal(asked, 0);
  run(w, 2); assert.equal(asked, 1);
});
