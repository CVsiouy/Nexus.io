/**
 * What is a first life like? Drops scripted "people" of two skill levels into
 * arenas of bots and reports how long they last and how big they get.
 *   node packages/army-sim/tools/newcomer.mjs [lives per type]
 */
import { ArmySim } from '../ArmySim.js';
const LIVES = +(process.argv[2] ?? 60);

/** Gathers the nearest recruit; notices danger late; never charges. */
function beginner(s, me) {
  let best = 0, ang = me.angle;
  s.pickups.forEachNear(me.x, me.y, 380, (p) => {
    const q = p.v / (40 + Math.hypot(p.x - me.x, p.y - me.y));
    if (q > best) { best = q; ang = Math.atan2(p.y - me.y, p.x - me.x); }
  });
  for (const e of s.armies) {
    if (e === me || !e.alive || e.n < me.n) continue;
    if (Math.hypot(e.ax - me.x, e.ay - me.y) - e.r < 90) ang = Math.atan2(me.y - e.ay, me.x - e.ax);
  }
  return [ang, false];
}
/** Sees danger early, hunts exposed kings, charges, stands its ground. */
function skilled(s, me) {
  let [ang] = beginner(s, me), charge = false, prey = null, score = 0;
  for (const e of s.armies) {
    if (e === me || !e.alive || e.protectT > 0) continue;
    const d = Math.hypot(e.x - me.x, e.y - me.y), open = 1 - s.cover(e);
    const gap = Math.hypot(e.ax - me.x, e.ay - me.y) - e.r;
    if (e.n > me.n * 1.3 && gap < 200 && !(open > 0.55 && me.chargeCd <= 0)) return [Math.atan2(me.y - e.ay, me.x - e.ax), gap < 40 && me.chargeCd <= 0];
    if (d < 420 && me.chargeCd < 1 && (open > 0.5 || e.n < me.n)) { const q = e.n * open / (d + 80); if (q > score) { score = q; prey = e; } }
  }
  if (prey && me.n > 12) { ang = Math.atan2(prey.y - me.y, prey.x - me.x); charge = Math.hypot(prey.x - me.x, prey.y - me.y) < 230; }
  return [ang, charge];
}
const q = (a, p) => a.sort((x, y) => x - y)[Math.floor(a.length * p)];
for (const [label, brain] of [['beginner', beginner], ['skilled', skilled]]) {
  const lived = [], peak = [], kills = [], score = [];
  let coins = 0, xp = 0, secs = 0;
  for (let seed = 1; lived.length < LIVES; seed++) {
    const s = new ArmySim({ seed: seed * 31 });
    for (let i = 0; i < 1200; i++) s.step();
    const me = s.join('x', 'x'), t0 = s.time;
    for (let i = 0, lives = 0; lives < 5 && i < 20 * 900; i++) {
      if (!me.alive) { if (s.respawn(me.id)) lives++; }
      else if (i % 4 === 0) {
        const [angle, charge] = brain(s, me);
        s.input(me.id, { angle, move: 1, charge });
        if (me.offers.length) s.pickCard(me.id, 0);
      }
      s.step();
      for (const e of s.drainEvents()) if (e.t === 'death' && e.id === me.id) { lived.push(e.lived); peak.push(e.peak); kills.push(e.kills); score.push(e.score); }
    }
    coins += me.bankCoins; xp += me.bankXp; secs += s.time - t0;
  }
  console.log(`${label.padEnd(9)} life p10/50/90 ${q(lived, .1)}/${q(lived, .5)}/${q(lived, .9)} s   peak army ${q(peak, .5)} (best ${q(peak, .99)})   kings toppled per life ${(kills.reduce((a, b) => a + b, 0) / kills.length).toFixed(1)}   xp per life ${q(score, .5)}   per minute: ${(coins / secs * 60).toFixed(0)} coins, ${(xp / secs * 60).toFixed(0)} xp`);
}
