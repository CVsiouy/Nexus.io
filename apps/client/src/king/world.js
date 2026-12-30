import { stepKing, stepCrowd, armyRadius } from '@basewar/army-sim';

/** Others are drawn this far in the past, so there are always two known
 *  positions to glide between instead of guessing. */
const DELAY = 0.13;

const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/** Everything the browser knows about the battle, smoothed for drawing. */
export class World {
  constructor() { this.reset(); }

  reset() {
    this.myId = -1; this.watching = true;
    this.roster = [];
    this.tracks = new Map();         // army id -> recent snapshots of it
    this.pickups = new Map();
    this.castles = [];
    this.board = [];
    this.me = { alive: false, chargeCd: 0, level: 0, xp: 0, offer: [], maxHp: 100, swift: 0 };
    this.mine = null;                // my own king, moved instantly
    this.trail = [];
    this.offset = null;
    this.focus = { x: 2600, y: 2600, n: 8 };
  }

  welcome({ id, roster, watching }) {
    const f = this.focus;
    this.reset();
    this.focus = f;
    this.myId = id; this.roster = roster; this.watching = !!watching;
  }

  mergeRoster(list) { for (const r of list) this.roster[r.id] = r; }
  humans() { return this.roster.reduce((s, r) => s + (r && !r.bot ? 1 : 0), 0); }

  snapshot(s, ping) {
    const now = performance.now() / 1000;
    const off = now - s.time;
    // Take the fastest delivery as the truth, and drift slowly if things slow down.
    this.offset = this.offset === null || off < this.offset ? off : lerp(this.offset, off, 0.02);
    this.me = s.me;
    this.castles = s.castles;
    if (s.board) this.board = s.board;
    for (const id of s.gone) this.pickups.delete(id);
    for (const p of s.fresh) this.pickups.set(p.id, p);

    const seen = new Set();
    for (const a of s.armies) {
      seen.add(a.id);
      let t = this.tracks.get(a.id);
      // A big jump is a respawn, not movement: start again rather than glide.
      if (t && Math.hypot(t.at(-1).x - a.x, t.at(-1).y - a.y) > 500) t = null;
      if (!t) this.tracks.set(a.id, (t = []));
      a.time = s.time;
      t.push(a);
      if (t.length > 8) t.shift();
    }
    for (const id of this.tracks.keys()) if (!seen.has(id)) this.tracks.delete(id);
    this._reconcile(s, ping, now);
  }

  /**
   * My king moves here the moment I steer. The server stays in charge: when its
   * answer arrives we compare it with where we had put him at the time it is
   * talking about, and quietly close the gap.
   */
  _reconcile(s, ping, now) {
    const a = s.armies.find((k) => k.id === this.myId);
    if (!a || !s.me.alive || this.watching) { this.mine = null; this.trail = []; return; }
    if (!this.mine) {
      this.mine = { x: a.x, y: a.y, ax: a.ax, ay: a.ay, vx: 0, vy: 0, dir: a.dir, angle: a.dir, move: 0, chargeT: 0 };
      this.trail = [];
    }
    const m = this.mine;
    m.n = a.n; m.swift = s.me.swift; m.onLand = a.onLand;
    const when = now - ping / 1000 - 0.04;
    let past = null;
    for (const p of this.trail) { if (p.t > when) break; past = p; }
    if (!past) return;
    const ex = a.x - past.x, ey = a.y - past.y;
    const gap = Math.hypot(ex, ey);
    const k = gap > 260 ? 1 : gap > 60 ? 0.3 : 0.12;
    m.x += ex * k; m.y += ey * k;
    for (const p of this.trail) { p.x += ex * k; p.y += ey * k; }
    if (k === 1) { m.ax = a.ax; m.ay = a.ay; }
  }

  steer(angle, move) { if (this.mine) { this.mine.angle = angle; this.mine.move = move; } }

  canCharge() { return !!this.mine && this.me.chargeCd <= 0.05 && this.mine.chargeT <= 0; }
  charge() {
    if (!this.canCharge()) return false;
    const m = this.mine;
    if (m.move > 0.05) m.dir = m.angle;
    m.chargeT = 0.5;
    this.me.chargeCd = 3.5;
    return true;
  }

  /** Advance to this frame and return every army ready to draw. */
  frame(dt) {
    const now = performance.now() / 1000;
    this.me.chargeCd = Math.max(0, this.me.chargeCd - dt);
    if (this.mine) {
      stepKing(this.mine, dt);
      stepCrowd(this.mine, dt);
      this.mine.chargeT = Math.max(0, this.mine.chargeT - dt);
      this.trail.push({ t: now, x: this.mine.x, y: this.mine.y });
      if (this.trail.length > 150) this.trail.shift();
    }
    const at = now - (this.offset ?? now) - DELAY;
    const out = [];
    for (const [id, t] of this.tracks) {
      let i = t.length - 1;
      while (i > 0 && t[i - 1].time > at) i--;
      const b = t[i], a = t[Math.max(0, i - 1)];
      const k = b === a ? 1 : Math.max(0, Math.min(1.25, (at - a.time) / (b.time - a.time)));
      const v = {
        ...t.at(-1),
        x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), ax: lerp(a.ax, b.ax, k), ay: lerp(a.ay, b.ay, k),
        dir: lerpAngle(a.dir, b.dir, k), mine: id === this.myId && !this.watching,
        name: this.roster[id]?.name ?? '', bot: this.roster[id]?.bot ?? true,
      };
      if (v.mine && this.mine) {
        Object.assign(v, { x: this.mine.x, y: this.mine.y, ax: this.mine.ax, ay: this.mine.ay, dir: this.mine.dir, charging: this.mine.chargeT > 0 });
      }
      v.r = armyRadius(v.n);
      v.speed = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.05, b.time - a.time || 0.1);
      if (id === this.myId) this.focus = { x: v.x, y: v.y, n: v.n };
      out.push(v);
    }
    return out;
  }
}
