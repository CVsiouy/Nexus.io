import { Writer, Reader } from './snapshot.js';

/**
 * King + Army messages.
 *
 * Each player is sent only what is near them. Recruits lying on the ground are
 * the bulk of the world and they don't move, so instead of repeating them ten
 * times a second the server remembers which ones each player already knows about
 * and sends only the changes.
 */

/** Bump on ANY change to the layout below or to the message shapes. */
export const ARMY_PROTOCOL = 1;
export const ARMY_ROOM = 'army';
/** A snapshot every 2nd tick = 10 a second. The browser fills in between. */
export const ARMY_SNAPSHOT_TICKS = 2;
export const ARMY_RATE_LIMIT = 40;

export const AMSG = {
  INPUT: 'i', CARD: 'k', RESPAWN: 'r', PING: 'l',
  WELCOME: 'w', SNAPSHOT: 's', EVENTS: 'e', ROSTER: 'p', BYE: 'b',
} as const;

const Q = 10;                    // a tenth of a unit is far below a pixel
const FAR = 65535 / Q;
const q16 = (v: number) => Math.round(Math.max(0, Math.min(FAR, v)) * Q);
const TAU = Math.PI * 2;
const ang8 = (a: number) => Math.round((((a % TAU) + TAU) % TAU) / TAU * 256) & 255;

const F_CHARGE = 1, F_SAFE = 2, F_FIGHT = 4, F_SHOOT = 8, F_LAND = 16;
const S_ALIVE = 1, S_BOARD = 2;

/** What one viewer has already been told about. Keep one per connection. */
export class Viewer {
  known = new Map<number, object>();
  sent = 0;
  constructor(public id: number) {}
}

export const viewRadius = (n: number) => 1050 + 34 * Math.sqrt(Math.max(0, n));

export function encodeArmy(sim: any, v: Viewer): Uint8Array {
  const me = sim.armies[v.id];
  const R = viewRadius(me.n ?? 0);
  const board = v.sent++ % 5 === 0;             // leaderboard + map twice a second
  const w = new Writer(16000);

  w.u8(ARMY_PROTOCOL);
  w.u32(Math.round(sim.time * 1000));
  w.u8((me.alive ? S_ALIVE : 0) | (board ? S_BOARD : 0));

  // Private to this player.
  w.u8(Math.round((me.chargeCd / 3.5) * 255));
  w.u8(me.level);
  w.u16(Math.min(65535, Math.round(me.xp)));
  w.u8(Math.min(255, me.maxHp));
  w.u8(me.swift ?? 0);
  const offer: number[] = me.alive ? (me.offers[0] ?? []) : [];
  w.u8(offer.length);
  for (const c of offer) w.u8(c);

  // Armies in sight. A big one is included as soon as its edge is.
  const near = sim.armies.filter((a: any) => a.alive
    && Math.hypot(a.ax - me.x, a.ay - me.y) < R + a.r);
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
  sim.pickups.forEachNear(me.x, me.y, R, (p: any) => { now.set(p.id, p); });
  const gone: number[] = [], fresh: any[] = [];
  for (const [id, p] of v.known) if (now.get(id) !== p) gone.push(id);
  for (const [id, p] of now) if (v.known.get(id) !== p) fresh.push(p);
  v.known = now;
  w.u16(gone.length);
  for (const id of gone) w.u16(id);
  w.u16(fresh.length);
  for (const p of fresh) { w.u16(p.id); w.u16(q16(p.x)); w.u16(q16(p.y)); w.u8(p.v); }

  if (board) {
    const alive = sim.armies.filter((a: any) => a.alive).sort((a: any, b: any) => b.n - a.n);
    w.u8(alive.length);
    for (const a of alive) {
      w.u8(a.id); w.u16(Math.min(65535, Math.round(a.n)));
      w.u8(Math.round((a.x / 5200) * 255)); w.u8(Math.round((a.y / 5200) * 255));
    }
  }
  return new Uint8Array(w.done());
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
  const me = {
    alive: !!(flags & S_ALIVE), chargeCd: (r.u8() / 255) * 3.5, level: r.u8(), xp: r.u16(),
    maxHp: r.u8(), swift: r.u8(), offer: [] as number[],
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

  let board: { id: number; n: number; mx: number; my: number }[] | null = null;
  if (flags & S_BOARD) {
    board = [];
    for (let i = r.u8(); i > 0; i--) board.push({ id: r.u8(), n: r.u16(), mx: r.u8() / 255, my: r.u8() / 255 });
  }
  return { time, me, armies, castles, gone, fresh, board };
}

/**
 * Steering, as sent by a browser. Never trust it: anything can be typed into a
 * socket. Returns null for nonsense rather than letting a NaN into the rules,
 * where it would spread to every army it touched.
 */
export function readInput(raw: any): { angle: number; move: number; charge: boolean } | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const [angle, move, charge] = raw;
  if (typeof angle !== 'number' || !Number.isFinite(angle) || Math.abs(angle) > 1000) return null;
  if (typeof move !== 'number' || !Number.isFinite(move)) return null;
  return { angle, move: Math.max(0, Math.min(1, move)), charge: charge === 1 };
}

export const rosterOf = (sim: any) =>
  sim.armies.map((a: any) => ({ id: a.id, name: a.name, bot: a.bot }));
