import { Writer, Reader } from './bytes.js';

/**
 * King + Army messages.
 *
 * Each player is sent only what is near them. Recruits lying on the ground are
 * the bulk of the world and they don't move, so instead of repeating them ten
 * times a second the server remembers which ones each player already knows about
 * and sends only the changes.
 */

/** Bump on ANY change to the layout below or to the message shapes. */
export const ARMY_PROTOCOL = 2;
export const ARMY_ROOM = 'army';
/** A snapshot every 2nd tick = 10 a second. The browser fills in between. */
export const ARMY_SNAPSHOT_TICKS = 2;
export const ARMY_RATE_LIMIT = 40;

export const AMSG = {
  INPUT: 'i', CARD: 'k', RESPAWN: 'r', PING: 'l',
  WELCOME: 'w', SNAPSHOT: 's', EVENTS: 'e', ROSTER: 'p',
} as const;

const Q = 10;                    // a tenth of a unit is far below a pixel
const FAR = 65535 / Q;
const q16 = (v: number) => Math.round(Math.max(0, Math.min(FAR, v)) * Q);
const TAU = Math.PI * 2;
const ang8 = (a: number) => Math.round((((a % TAU) + TAU) % TAU) / TAU * 256) & 255;

const F_CHARGE = 1, F_SAFE = 2, F_FIGHT = 4, F_SHOOT = 8, F_LAND = 16;
const S_ALIVE = 1, S_BOARD = 2;
const PHASES = ['wait', 'play', 'over'];
const cap16 = (v: number) => Math.min(65535, Math.max(0, Math.round(v)));

/** What one viewer has already been told about. Keep one per connection. */
export class Viewer {
  known = new Map<number, object>();
  sent = 0;
  /** Whose surroundings to show. Your own, or once you are out, somebody else's. */
  eye: number;
  constructor(public id: number) { this.eye = id; }
}

export const viewRadius = (n: number) => 1050 + 34 * Math.sqrt(Math.max(0, n));

export function encodeArmy(sim: any, v: Viewer): Uint8Array {
  const me = sim.armies[v.id];
  if (me.alive || sim.mode !== 'last') v.eye = v.id;
  else if (v.eye === v.id || !sim.armies[v.eye].alive) {
    // Out for good: watch whoever beat you, then whoever is strongest.
    const by = sim.armies[me.hurtBy];
    v.eye = v.eye === v.id && by?.alive ? by.id
      : (sim.armies.filter((a: any) => a.alive).sort((a: any, b: any) => b.n - a.n)[0] ?? me).id;
  }
  const eye = sim.armies[v.eye];
  const R = viewRadius(eye.n ?? 0);
  const board = v.sent++ % 5 === 0;             // leaderboard + map twice a second
  const w = new Writer(16000);

  w.u8(ARMY_PROTOCOL);
  w.u32(Math.round(sim.time * 1000));
  w.u8((me.alive ? S_ALIVE : 0) | (board ? S_BOARD : 0));

  // The round.
  w.u8(PHASES.indexOf(sim.phase));
  w.u16(sim.phaseT === Infinity ? 65535 : Math.min(65534, cap16(sim.phaseT * 10)));
  w.u8(sim.winner + 1);
  w.u16(q16(sim.zone));
  w.u8(sim.armies.reduce((k: number, a: any) => k + (a.alive ? 1 : 0), 0));
  w.u8(sim.points.length);
  for (const p of sim.points) w.u16(cap16(p));

  // Private to this player.
  w.u8(v.eye);
  w.u8(me.seq ?? 0);
  w.u16(cap16((sim.time - (me.seqAt ?? 0)) * 1000));
  w.u16(cap16((me.chargeCd ?? 0) * 1000));
  w.u8(me.level);
  w.u32(Math.round(me.xp)); w.u32(Math.round(me.score));
  w.u32(Math.floor(me.bankXp)); w.u32(Math.floor(me.bankCoins));
  w.u8(Math.min(255, me.maxHp ?? 100));
  w.u8(Math.round(((me.boost ?? 1) - 1) * 500));
  w.u16(cap16(me.room ?? 0));
  const offer: number[] = me.alive ? (me.offers[0] ?? []) : [];
  w.u8(offer.length);
  for (const c of offer) w.u8(c);

  // Armies in sight. A big one is included as soon as its edge is.
  const near = sim.armies.filter((a: any) => a.alive
    && Math.hypot(a.ax - eye.x, a.ay - eye.y) < R + a.r);
  w.u8(near.length);
  for (const a of near) {
    w.u8(a.id);
    w.u16(q16(a.x)); w.u16(q16(a.y)); w.u16(q16(a.ax)); w.u16(q16(a.ay));
    w.u16(Math.min(65535, Math.round(a.n)));
    w.u8(Math.max(1, Math.round((a.hp / a.maxHp) * 255)));
    w.u8(ang8(a.dir));
    w.u8((a.chargeT > 0 ? F_CHARGE : 0) | (a.protectT > 0 ? F_SAFE : 0)
      | (sim.time - a.fightAt < 0.25 ? F_FIGHT : 0)
      | (sim.time - a.shootAt < 0.25 ? F_SHOOT : 0) | (a.onLand ? F_LAND : 0));
    if (sim.time - a.shootAt < 0.25) w.u8(a.shootTo);
  }

  for (const c of sim.castles) {
    w.u8(c.owner + 1); w.u8(c.by + 1); w.u8(Math.round(Math.min(1, c.prog) * 255));
  }

  // Recruits: only what changed. Ids are reused, so compare the object itself
  // rather than the number, or a new recruit could be mistaken for an old one.
  const now = new Map<number, any>();
  sim.pickups.forEachNear(eye.x, eye.y, R, (p: any) => { now.set(p.id, p); });
  const gone: number[] = [], fresh: any[] = [];
  for (const [id, p] of v.known) if (now.get(id) !== p) gone.push(id);
  for (const [id, p] of now) if (v.known.get(id) !== p) fresh.push(p);
  v.known = now;
  w.u16(gone.length);
  for (const id of gone) w.u16(id);
  w.u16(fresh.length);
  for (const p of fresh) { w.u16(p.id); w.u16(q16(p.x)); w.u16(q16(p.y)); w.u8(p.v); }

  if (board) {
    const alive = sim.armies.filter((a: any) => a.alive).sort((a: any, b: any) => b.score - a.score);
    w.u8(alive.length);
    for (const a of alive) {
      w.u8(a.id); w.u32(Math.round(a.score)); w.u16(cap16(a.n));
      w.u8(Math.round((a.x / 5200) * 255)); w.u8(Math.round((a.y / 5200) * 255));
    }
  }
  return w.done();
}

export interface ArmySeen {
  id: number; x: number; y: number; ax: number; ay: number; n: number;
  hp: number; dir: number; charging: boolean; safe: boolean; fighting: boolean;
  onLand: boolean; shootTo: number;
}

export function decodeArmy(bytes: ArrayBuffer | Uint8Array) {
  const r = new Reader(bytes);
  const version = r.u8();
  if (version !== ARMY_PROTOCOL) throw new Error('This page is out of date. Please reload.');
  const time = r.u32() / 1000;
  const flags = r.u8();
  const round = {
    phase: PHASES[r.u8()], left: r.u16() / 10, winner: r.u8() - 1, zone: r.u16() / Q, alive: r.u8(), points: [] as number[],
  };
  if (round.left === 6553.5) round.left = Infinity;
  for (let i = r.u8(); i > 0; i--) round.points.push(r.u16());
  const me = {
    alive: !!(flags & S_ALIVE), eye: r.u8(), seq: r.u8(), since: r.u16() / 1000, chargeCd: r.u16() / 1000,
    level: r.u8(), xp: r.u32(), score: r.u32(), bankXp: r.u32(), bankCoins: r.u32(),
    maxHp: r.u8(), boost: 1 + r.u8() / 500, room: r.u16(), offer: [] as number[],
  };
  for (let i = r.u8(); i > 0; i--) me.offer.push(r.u8());

  const armies: ArmySeen[] = [];
  for (let i = r.u8(); i > 0; i--) {
    const id = r.u8();
    const x = r.u16() / Q, y = r.u16() / Q, ax = r.u16() / Q, ay = r.u16() / Q;
    const n = r.u16(), hp = r.u8() / 255, dir = (r.u8() / 256) * TAU, f = r.u8();
    armies.push({
      id, x, y, ax, ay, n, hp, dir,
      charging: !!(f & F_CHARGE), safe: !!(f & F_SAFE), fighting: !!(f & F_FIGHT),
      onLand: !!(f & F_LAND), shootTo: f & F_SHOOT ? r.u8() : -1,
    });
  }
  const castles = [];
  for (let i = 0; i < 9; i++) castles.push({ owner: r.u8() - 1, by: r.u8() - 1, prog: r.u8() / 255 });

  const gone: number[] = [];
  for (let i = r.u16(); i > 0; i--) gone.push(r.u16());
  const fresh = [];
  for (let i = r.u16(); i > 0; i--) fresh.push({ id: r.u16(), x: r.u16() / Q, y: r.u16() / Q, v: r.u8() });

  let board: { id: number; score: number; n: number; mx: number; my: number }[] | null = null;
  if (flags & S_BOARD) {
    board = [];
    for (let i = r.u8(); i > 0; i--) board.push({ id: r.u8(), score: r.u32(), n: r.u16(), mx: r.u8() / 255, my: r.u8() / 255 });
  }
  return { time, round, me, armies, castles, gone, fresh, board };
}

/**
 * Steering, as sent by a browser. Never trust it: anything can be typed into a
 * socket. Returns null for nonsense rather than letting a NaN into the rules,
 * where it would spread to every army it touched.
 */
export function readInput(raw: any): { angle: number; move: number; charge: boolean; seq: number } | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const [angle, move, charge, seq] = raw;
  if (!Number.isInteger(seq) || seq < 0 || seq > 255) return null;
  if (typeof angle !== 'number' || !Number.isFinite(angle) || Math.abs(angle) > 1000) return null;
  if (typeof move !== 'number' || !Number.isFinite(move)) return null;
  return { angle, move: Math.max(0, Math.min(1, move)), charge: charge === 1, seq };
}

export const rosterOf = (sim: any) =>
  sim.armies.map((a: any) => ({
    id: a.id, name: a.name, bot: a.bot, team: a.team, skin: a.kit.skin, level: a.bot ? 0 : a.kit.level,
  }));

/** Events meant for one player carry `to`; the rest are for everybody. */
export const eventsFor = (events: any[], id: number) => events.filter((e) => e.to === undefined || e.to === id);
