import { ArmySim, TICK_MS } from '@basewar/army-sim';
import { ARMY_SNAPSHOT_TICKS, Viewer, encodeArmy, readInput, rosterOf } from '@basewar/protocol';

/**
 * The whole game running inside the player's own browser, on a background
 * thread. It does two jobs: the live battle behind the menu, and offline play
 * when the server can't be reached. It speaks exactly the same messages as the
 * real server, so nothing above it can tell the difference.
 */
const sim = new ArmySim();
let me = null;                 // null while only watching
let viewer = new Viewer(pickStar());
let last = performance.now(), due = 0, ticks = 0;

const say = (t, d, transfer) => self.postMessage({ t, d }, transfer ?? []);

/** Somebody interesting to follow behind the menu. */
function pickStar() {
  const alive = sim.armies.filter((a) => a.alive).sort((a, b) => b.n - a.n);
  return (alive[2] ?? alive[0] ?? sim.armies[0]).id;
}

function follow(id) {
  viewer = new Viewer(id);
  say('w', { id, room: null, roster: rosterOf(sim), watching: !me });
}

self.onmessage = ({ data }) => {
  switch (data.t) {
    case 'join': if (!me) { me = sim.join('local', data.d); follow(me.id); } break;
    case 'i': { const i = me && readInput(data.d); if (i) sim.input(me.id, i); break; }
    case 'k': if (me) sim.pickCard(me.id, data.d); break;
    case 'r': if (me) sim.respawn(me.id); break;
  }
};

follow(viewer.id);

setInterval(() => {
  const now = performance.now();
  // A tab left in the background must not fast-forward when it comes back.
  due = Math.min(250, due + now - last);
  last = now;
  while (due >= TICK_MS) {
    due -= TICK_MS;
    sim.step();
    const ev = sim.drainEvents();
    const rest = ev.filter((e) => e.t !== 'roster');
    if (rest.length) say('e', rest);
    if (ev.length !== rest.length) say('p', rosterOf(sim));
    if (++ticks % ARMY_SNAPSHOT_TICKS === 0) {
      if (!me && !sim.armies[viewer.id].alive && sim.time - sim.armies[viewer.id].deadAt > 1.5) follow(pickStar());
      const bytes = encodeArmy(sim, viewer);
      say('s', bytes, [bytes.buffer]);
    }
  }
}, TICK_MS / 2);
