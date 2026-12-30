import { ArmySim, TICK_MS } from '@basewar/army-sim';
import { AMSG, ARMY_SNAPSHOT_TICKS, Viewer, encodeArmy, eventsFor, readInput, rosterOf } from '@basewar/protocol';

/**
 * The whole game running inside the player's own browser, on a background
 * thread. It does two jobs: the live battle behind the menu, and offline play
 * when the server can't be reached. It speaks exactly the same messages as the
 * real server, so nothing above it can tell the difference.
 */
let sim = null, me = null, viewer = null;      // `me` stays null while only watching
let last = 0, due = 0, ticks = 0;

const say = (t, d, transfer) => self.postMessage({ t, d }, transfer ?? []);

/** Somebody interesting to follow behind the menu. */
function pickStar() {
  const alive = sim.armies.filter((a) => a.alive).sort((a, b) => b.n - a.n);
  return (alive[2] ?? alive[0] ?? sim.armies[0]).id;
}

function follow(id) {
  viewer = new Viewer(id);
  say(AMSG.WELCOME, { id, room: null, mode: sim.mode, roster: rosterOf(sim), watching: !me });
}

function start(who) {
  // Nobody else can turn up offline, so don't wait half a minute for them.
  sim = new ArmySim({ mode: who?.mode, wait: 5 });
  if (who) me = sim.join('local', who.name, who.kit);
  follow(me?.id ?? pickStar());
  last = performance.now();
  setInterval(run, TICK_MS / 2);
}

self.onmessage = ({ data }) => {
  switch (data.t) {
    case 'start': if (!sim) start(data.d); break;
    case AMSG.INPUT: { const i = me && readInput(data.d); if (i) sim.input(me.id, i); break; }
    case AMSG.CARD: if (me) sim.pickCard(me.id, data.d); break;
    case AMSG.RESPAWN: if (me) sim.respawn(me.id); break;
  }
};

function run() {
  const now = performance.now();
  // A tab left in the background must not fast-forward when it comes back.
  due = Math.min(250, due + now - last);
  last = now;
  while (due >= TICK_MS) {
    due -= TICK_MS;
    sim.step();
    const ev = sim.drainEvents();
    const rest = eventsFor(ev, viewer.id).filter((e) => e.t !== 'roster');
    if (rest.length) say(AMSG.EVENTS, rest);
    if (ev.some((e) => e.t === 'roster')) say(AMSG.ROSTER, rosterOf(sim));
    if (++ticks % ARMY_SNAPSHOT_TICKS === 0) {
      if (!me && !sim.armies[viewer.id].alive && sim.time - sim.armies[viewer.id].deadAt > 1.5) follow(pickStar());
      const bytes = encodeArmy(sim, viewer);
      say(AMSG.SNAPSHOT, bytes, [bytes.buffer]);
    }
  }
}
