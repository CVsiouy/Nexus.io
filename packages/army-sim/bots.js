import * as C from './constants.js';

/**
 * Bots. Their job is to make an empty arena worth playing in, NOT to win: they
 * should gather, squabble with each other, pick fights they can win, and be
 * beatable by someone who has just learned to charge.
 *
 * They play by the same rules and through the same controls as a person: a
 * direction, a speed, and a charge. They get no hidden bonuses.
 */

// Plainly not people. The client also marks every bot with an icon.
export const BOT_NAMES = [
  'Sir Loin', 'King Ramen', 'Lord Fluff', 'Baron Bread', 'Duke Dumpling', 'Queen Bea',
  'Count Spud', 'Sir Render', 'King Kebab', 'Lady Luck', 'Sir Cumference', 'Baron Waste',
  'King Crab', 'Duke Box', 'Sir Prise', 'Lord Lard', 'Queen Quiche', 'Count Down',
  'King Pin', 'Sir Vival', 'Dame Danger', 'Baron Bacon', 'Lord Mop', 'King Tut-Tut',
  'Sir Tainly', 'Duchess Dough', 'Count Crouton', 'King Prawn', 'Sir Kit', 'Lady Bug',
  'Lord Of Fries', 'Baron Von Bun', 'King Size', 'Sir Plus', 'Queen Bean', 'Duke Duck',
  'Count Me In', 'Sir Mountable', 'King Conker', 'Lord Nugget',
];

export function newBrain(rng) {
  return {
    wait: rng() * 0.3,
    brave: rng(),                      // chance-taking: goes for bigger kings
    greed: 0.55 + rng() * 0.35,        // how much smaller prey has to be
    sharp: rng(),                      // aim and timing
    // How far it will go looking for a fight. Squared, so most bots are farmers
    // and only a few are hunters: when all of them hunted, a typical life
    // lasted 21 seconds.
    hunt: 110 + rng() ** 2 * 480,
    wander: rng() * 6.283,
    prey: -1, preyUntil: 0,
  };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function thinkBot(sim, me, dt) {
  const b = me.brain;
  b.wait -= dt;
  if (b.wait > 0) return;
  b.wait = 0.18 + sim.rng() * 0.2;

  if (me.offers.length) sim.pickCard(me.id, (sim.rng() * me.offers[0].length) | 0);

  // The storm beats every other concern.
  if (sim.zone < C.ISLAND_R) {
    const out = Math.hypot(me.x - C.CENTER, me.y - C.CENTER);
    if (out > sim.zone - 130) return steer(sim, me, Math.atan2(C.CENTER - me.y, C.CENTER - me.x) + (b.sharp - 0.5) * 0.5, 1, false);
  }

  let fx = 0, fy = 0, fear = 0;
  let prey = null, preyScore = 0;

  for (const e of sim.armies) {
    if (e.side === me.side || !e.alive || e.protectT > 0) continue;
    const dx = e.ax - me.x, dy = e.ay - me.y;
    const gap = Math.hypot(dx, dy) - e.r;
    if (gap > 750) continue;
    const ratio = (e.n + 4) / (me.n + 4);

    if (ratio > 1.25 && gap < 330) {
      const w = (330 - gap) / 330 * Math.min(3, ratio);
      const d = Math.hypot(dx, dy) || 1;
      fx -= (dx / d) * w; fy -= (dy / d) * w; fear += w;
    }

    // Newcomers get a grace period from bots, so a first life isn't over at once.
    const age = sim.time - e.bornAt;
    const fresh = e.bot ? age < 10 : age < C.GRACE_TIME && e.n < C.GRACE_ARMY;
    const exposed = Math.hypot(e.x - e.ax, e.y - e.ay) / e.r > 0.55;
    const weak = ratio < b.greed;
    const upset = ratio > 1 && ratio < 6 && exposed && b.brave > 0.72 && me.n >= 8 && gap < 260;
    if (!fresh && (upset || (weak && gap < b.hunt))) {
      const s = (upset ? 1.4 : 1) * (1 + e.n / 60) / (120 + gap);
      if (s > preyScore) { preyScore = s; prey = e; }
    }
  }

  // Don't chase one runaway for ever.
  if (prey) {
    if (b.prey !== prey.id) { b.prey = prey.id; b.preyUntil = sim.time + 5 + b.brave * 5; }
    else if (sim.time > b.preyUntil + 6) b.prey = -1;
    else if (sim.time > b.preyUntil) prey = null;
  }

  const huntingBig = prey && prey.n > me.n;
  if (fear > 0.35 && !huntingBig) {
    let ang = Math.atan2(fy, fx);
    ang = awayFromSea(me, ang);
    // Cornered and about to be caught: spend a charge on escaping.
    const run = fear > 1.6 && me.chargeCd <= 0 && sim.rng() < 0.25 + b.sharp * 0.4;
    return steer(sim, me, ang, 1, run);
  }

  if (prey) {
    const d = Math.hypot(prey.x - me.x, prey.y - me.y);
    const lead = Math.min(0.6, d / 500) * b.sharp;
    const tx = prey.x + prey.vx * lead, ty = prey.y + prey.vy * lead;
    const ang = Math.atan2(ty - me.y, tx - me.x) + (sim.rng() - 0.5) * 0.35 * (1 - b.sharp);
    const reach = 150 + 90 * b.sharp;
    return steer(sim, me, ang, 1, d < reach && me.chargeCd <= 0 && sim.rng() < 0.35 + b.sharp * 0.4);
  }

  // A castle worth walking to?
  const team = sim.teams > 0, full = me.n >= sim.room(me) - 2;
  if (me.n > 14) {
    let goal = null, best = team || full ? 2600 : 1000;
    for (const c of sim.castles) {
      if (c.owner === me.side || Math.hypot(c.x - C.CENTER, c.y - C.CENTER) > sim.zone - 200) continue;
      // Each bot sees the distances a little differently, so they spread out.
      const d = Math.hypot(c.x - me.x, c.y - me.y) * (0.7 + ((me.id * 7 + c.id * 13) % 10) * 0.06);
      if (d < best) { best = d; goal = c; }
    }
    if (goal && (team || full || best < 450 || b.greed > 0.7)) {
      if (Math.hypot(goal.x - me.x, goal.y - me.y) < C.CASTLE_R * 0.5) return steer(sim, me, me.angle, 0, false);
      return steer(sim, me, Math.atan2(goal.y - me.y, goal.x - me.x), 1, false);
    }
  }

  // Otherwise gather: head for the best nearby recruit.
  let tx = 0, ty = 0, top = 0;
  sim.pickups.forEachNear(me.x, me.y, 420, (p) => {
    const d = Math.hypot(p.x - me.x, p.y - me.y);
    const turn = Math.abs(wrap(Math.atan2(p.y - me.y, p.x - me.x) - me.dir));
    const s = p.v / (90 + d + turn * 60);
    if (s > top) { top = s; tx = p.x; ty = p.y; }
  });
  if (top > 0) return steer(sim, me, Math.atan2(ty - me.y, tx - me.x), 1, false);

  b.wander += (sim.rng() - 0.5) * 0.8;
  return steer(sim, me, awayFromSea(me, b.wander), 1, false);
}

function steer(sim, me, angle, move, charge) { sim.input(me.id, { angle, move, charge }); }

/** Near the shore, bend a heading along the coast instead of into the water. */
function awayFromSea(me, ang) {
  const dx = me.x - C.CENTER, dy = me.y - C.CENTER;
  const d = Math.hypot(dx, dy);
  if (d < C.ISLAND_R - 260) return ang;
  const out = Math.atan2(dy, dx);
  const off = wrap(ang - out);
  if (Math.abs(off) > Math.PI / 2) return ang;
  return out + (off >= 0 ? 1 : -1) * (Math.PI / 2 + 0.25);
}
