import test from 'node:test';
import assert from 'node:assert/strict';
import { ArmySim } from '../../../packages/army-sim/index.js';
import { Viewer, encodeArmy, decodeArmy, readInput, rosterOf } from '../../../packages/protocol/src/index.ts';
import { World } from '../src/world.js';

/**
 * A browser and a server joined by a bad connection. Plays for `secs` seconds
 * and measures how far the king ever jumps from where smooth movement would
 * have put him: that jump is what a player sees as a glitch.
 */
function play({ delay, jitter, secs = 40, seed = 3, still = false }) {
  let now = 0, r = seed;
  const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const sim = new ArmySim({ seed, armies: 2 });
  sim.castles.forEach((c) => { c.x = c.y = 0; });
  const me = sim.join('me', 'Me'), foe = sim.armies.find((a) => a !== me);
  const viewer = new Viewer(me.id), world = new World(() => now);
  world.welcome({ id: me.id, roster: rosterOf(sim) });
  const up = [], down = []; let upAt = 0, downAt = 0, tick = 0, n = 0, dashes = 0, worst = 0, prev = null, lastSend = -1;
  const post = (q, m, last) => { const t = Math.max(last, now + delay + rnd() * jitter); q.push([t, m]); return t; };
  for (let i = 0; now < secs; i++) {
    const dt = 1 / 60 + (rnd() - 0.5) * 0.004;
    now += dt;
    foe.hp = me.hp = 100; foe.protectT = 9;
    while (up[0]?.[0] <= now) sim.input(me.id, readInput(up.shift()[1]));
    while (tick <= now) { tick += 0.05; sim.step(); sim.drainEvents(); if (++n % 2 === 0) downAt = post(down, encodeArmy(sim, viewer), downAt); }
    while (down[0]?.[0] <= now) world.snapshot(decodeArmy(down.shift()[1]));
    if (!world.mine) continue;
    const angle = Math.sin(now * 0.9) * 3, move = still ? 0 : 1;
    if (now - lastSend > 0.033) { upAt = post(up, world.steer(angle, move), upAt); lastSend = now; }
    // Press charge constantly, so some presses land just before it is ready.
    if (i % 5 === 0) { const c = world.charge(angle + (still ? 1.5 : 0), move); if (c) { dashes++; upAt = post(up, c, upAt); lastSend = now; } }
    const v = world.frame(dt).find((a) => a.id === me.id);
    // Fastest honest movement: a dash is about 590 a second.
    if (prev && now > 1) worst = Math.max(worst, Math.hypot(v.x - prev.x, v.y - prev.y) - 620 * dt);
    prev = v;
  }
  return { dashes, worst };
}

for (const [label, o] of [
  ['good connection', { delay: 0.02, jitter: 0.005 }],
  ['ordinary connection', { delay: 0.05, jitter: 0.03 }],
  ['far away and unsteady', { delay: 0.18, jitter: 0.09 }],
  ['charging from a standstill', { delay: 0.05, jitter: 0.03, still: true }],
]) test('the king never jumps while charging: ' + label, () => {
  let dashes = 0, worst = 0;
  for (let seed = 1; seed <= 5; seed++) { const r = play({ ...o, seed: seed * 7 }); dashes += r.dashes; worst = Math.max(worst, r.worst); }
  console.log(`  ${label}: ${dashes} dashes, biggest jump ${worst.toFixed(1)} units`);
  assert.ok(dashes > 40);
  assert.ok(worst < 6, `jumped ${worst.toFixed(1)}`);
});
