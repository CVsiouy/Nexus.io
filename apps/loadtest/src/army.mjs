/** Processor cost of one completely full arena (40 people).  node apps/loadtest/src/army.mjs */
import { ArmySim } from '../../../packages/army-sim/index.js';
import { Viewer, encodeArmy } from '../../../packages/protocol/src/index.ts';
const s = new ArmySim({ seed: 2 });
const views = [];
for (let i = 0; i < 40; i++) views.push(new Viewer(s.join('p' + i, 'P' + i).id));
const SEC = 60; let bytes = 0;
const drive = (i) => { for (const a of s.armies) { if (!a.alive) s.respawn(a.id); else if ((i + a.id) % 10 === 0) { s.input(a.id, { angle: Math.random() * 6.28, move: 1, charge: Math.random() < 0.05, seq: i & 255 }); if (a.offers.length) s.pickCard(a.id, 0); } } };
for (let i = 0; i < 400; i++) { drive(i); s.step(); }
const t = performance.now(); let worst = 0;
for (let i = 0; i < SEC * 20; i++) {
  const t1 = performance.now();
  drive(i); s.step(); s.drainEvents();
  if (i % 2 === 0) for (const v of views) bytes += encodeArmy(s, v).byteLength;
  worst = Math.max(worst, performance.now() - t1);
}
const ms = (performance.now() - t) / SEC;
console.log(`full arena: ${ms.toFixed(1)} ms of processor per second -> about ${Math.floor(1000 / ms)} full arenas per core (rules + encoding only)`);
console.log(`worst tick ${worst.toFixed(1)} ms of 50; traffic ${(bytes / SEC / 40 / 1024).toFixed(1)} KB/s per player`);
