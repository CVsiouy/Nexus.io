/**
 * How long does it take to earn things? Seats "people" who play like good bots,
 * counts the XP and coins they bank, and turns that into hours per level and skin.
 *   node packages/army-sim/tools/earnings.mjs [minutes] [seeds]
 */
import { ArmySim } from '../ArmySim.js';
import { thinkBot, newBrain } from '../bots.js';
import { MODES } from '../modes.js';
import { SKINS, UPGRADES, UPGRADE_MAX, upgradeCost, xpForLevel } from '../progress.js';
const MIN = +(process.argv[2] ?? 10), SEEDS = +(process.argv[3] ?? 3), PEOPLE = 6, DT = 0.05;
const rates = [];
for (const mode of Object.keys(MODES)) {
  let xp = 0, coins = 0, minutes = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    let left = MIN * 60;
    while (left > 0) {
      const s = new ArmySim({ seed: seed * 91 + Math.round(left), mode }), me = [];
      for (let i = 0; i < PEOPLE; i++) { const a = s.join('p' + i, 'P' + i, null); a.brain = newBrain(s.rng); me.push(a); }
      const t0 = s.time;
      while (left > 0 && !(mode === 'last' && (s.phase === 'over' || me.every((a) => !a.alive)))) {
        for (const a of me) if (a.alive) thinkBot(s, a, DT); else if (s.time > a.deadAt + 4) s.respawn(a.id);
        s.step(DT); left -= DT;
      }
      for (const a of me) { xp += a.bankXp; coins += a.bankCoins; }
      minutes += PEOPLE * (s.time - t0) / 60;
    }
  }
  rates.push([xp / minutes, coins / minutes]);
  console.log(`${mode.padEnd(8)} ${(xp / minutes).toFixed(0).padStart(4)} XP/min  ${(coins / minutes).toFixed(1).padStart(5)} coins/min`);
}
const X = rates.reduce((t, r) => t + r[0], 0) / rates.length, G = rates.reduce((t, r) => t + r[1], 0) / rates.length;
const hours = (n, rate) => (n / rate / 60).toFixed(1) + ' h';
console.log(`average  ${X.toFixed(0)} XP/min, ${G.toFixed(1)} coins/min`);
console.log('levels   ' + [2, 3, 5, 8, 10, 15, 20, 30, 50].map((l) => `L${l} ${hours(xpForLevel(l), X)}`).join(', '));
let sum = 0;
for (const s of SKINS) if (!s.paid) { sum += s.price; console.log(`${s.name.padEnd(10)} coins ${hours(s.price, G)} (all so far ${hours(sum, G)}), level ${hours(xpForLevel(s.level), X)}`); }
let up = 0; for (let i = 0; i < UPGRADE_MAX; i++) up += upgradeCost(i);
console.log(`every upgrade: ${hours(up * UPGRADES.length, G)}`);
