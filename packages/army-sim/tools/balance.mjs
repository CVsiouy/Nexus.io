/**
 * Watch bots play and report whether the battles are any good.
 *   node packages/army-sim/tools/balance.mjs [minutes] [seeds]
 */
import { ArmySim } from '../ArmySim.js';
const MIN = +(process.argv[2] ?? 15), SEEDS = +(process.argv[3] ?? 4);
let deaths = 0, topples = 0, giant = 0, giantTopple = 0, lives = [], peaks = [], tops = [], reigns = [], ms = 0, starved = 0;
for (let seed = 1; seed <= SEEDS; seed++) {
  const s = new ArmySim({ seed: seed * 101 });
  let king = -1, since = 0;
  const t0 = performance.now();
  for (let i = 0; i < MIN * 60 * 20; i++) {
    const before = new Map(); if (i % 1 === 0) for (const a of s.armies) before.set(a.id, a.n);
    s.step();
    for (const e of s.drainEvents()) if (e.t === 'death' && s.time > 60) {
      deaths++; lives.push(e.lived); peaks.push(e.peak);
      if (e.by < 0) { starved++; continue; }
      const kb = before.get(e.by);
      if (kb < e.n) topples++;
      if (e.n >= 80) { giant++; if (kb < e.n * 0.6) giantTopple++; }
    }
    if (i % 20 === 0) {
      const top = s.armies.filter((a) => a.alive).sort((a, b) => b.n - a.n)[0];
      if (s.time > 60) tops.push(top.n);
      if (top.id !== king) { if (king >= 0) reigns.push(s.time - since); king = top.id; since = s.time; }
    }
  }
  reigns.push(s.time - since);
  ms += performance.now() - t0;
}
const q = (a, p) => a.sort((x, y) => x - y)[Math.floor(a.length * p)]?.toFixed(0);
console.log(`minutes ${MIN} x ${SEEDS} arenas, ${(ms / (MIN * 1200 * SEEDS)).toFixed(3)} ms per tick`);
console.log(`deaths/min/arena   ${(deaths / SEEDS / (MIN - 1)).toFixed(1)}   (unattributed ${starved})`);
console.log(`life seconds       p10 ${q(lives, .1)}  median ${q(lives, .5)}  p90 ${q(lives, .9)}`);
console.log(`peak army          median ${q(peaks, .5)}  p90 ${q(peaks, .9)}`);
console.log(`leader size        median ${q(tops, .5)}  p90 ${q(tops, .9)}  max ${q(tops, .9999)}`);
console.log(`leader reign secs  median ${q(reigns, .5)}  longest ${q(reigns, .9999)}`);
console.log(`killed by smaller  ${(100 * topples / deaths).toFixed(0)}%`);
console.log(`giants (80+) dead  ${giant}, of which toppled by someone under 60% their size: ${giantTopple}`);
