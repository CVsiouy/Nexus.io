import { stepKing, stepCrowd, armyRadius, CHARGE_TIME, CHARGE_CD } from '@basewar/army-sim';
import { armyColor, TEAM_COLORS } from './colors.js';

/** Others are drawn this far in the past, so there are always two known
 *  positions to glide between instead of guessing. */
const DELAY = 0.13;

const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/** Everything the browser knows about the battle, smoothed for drawing. */
export class World {
  constructor(clock = () => performance.now() / 1000) { this.clock = clock; this.reset(); }

  reset() {
    this.myId = -1; this.watching = true;
    this.roster = [];
    this.tracks = new Map();         // army id -> recent snapshots of it
    this.pickups = new Map();
    this.castles = [];
    this.board = [];
    this.mode = 'endless';
    this.round = { phase: 'play', left: Infinity, winner: -1, zone: 9999, alive: 0, points: [] };
    this.me = { alive: false, level: 0, xp: 0, score: 0, offer: [], maxHp: 100, boost: 1, room: 0, bankXp: 0, bankCoins: 0 };
    this.mine = null;                // my own king, moved instantly
    this.trail = [];                 // where I had put him, and when
    this.seq = 0;                    // number of the last message sent...
    this.sentAt = [];                // ...and when each was sent
    this.cd = 0; this.chargeSeq = -1; this.dashAt = -9;
    this.offset = null;
    this.focus = { x: 2600, y: 2600, n: 8 };
  }

  welcome({ id, roster, watching, mode }) {
    const f = this.focus;
    this.reset();
    this.focus = f;
    this.myId = id; this.roster = roster; this.watching = !!watching;
    this.mode = mode ?? 'endless';
  }

  mergeRoster(list) { for (const r of list) this.roster[r.id] = r; }
  get team() { return this.watching ? -1 : this.roster[this.myId]?.team ?? -1; }
  get mySide() { return this.watching ? -1 : this.team >= 0 ? this.team : this.myId; }
  color(id) {
    const t = this.roster[id]?.team ?? -1;
    return t >= 0 ? TEAM_COLORS[t] : armyColor(id, id === this.myId && !this.watching);
  }
  /** A side is a team in team games and a single army otherwise. */
  sideColor(side) { return this.roster[0]?.team >= 0 ? TEAM_COLORS[side] : this.color(side); }
  castlesHeld() { return this.castles.reduce((n, c) => n + (c.owner === this.mySide ? 1 : 0), 0); }
  humans() { return this.roster.reduce((s, r) => s + (r && !r.bot ? 1 : 0), 0); }

  snapshot(s) {
    const now = this.clock();
    const off = now - s.time;
    // Take the fastest delivery as the truth, and drift slowly if things slow down.
    this.offset = this.offset === null || off < this.offset ? off : lerp(this.offset, off, 0.02);
    this.me = s.me;
    this.round = s.round;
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
    this._reconcile(s, now);
  }

  /**
   * My king moves here the moment I steer; the server stays in charge.
   *
   * Every message I send is numbered. The server says which one it was obeying
   * and for how long, so I know EXACTLY which moment of mine its answer is
   * about, and compare the two there. (Working it out from the ping instead was
   * a guess, and during a dash a guess that is 50 ms out is 30 steps wrong:
   * that was the king "glitching".)
   *
   * Whatever gap remains is closed at once in the numbers but glided away on
   * screen, so a correction is never seen as a jump.
   */
  _reconcile(s, now) {
    const a = s.armies.find((k) => k.id === this.myId);
    if (!a || !s.me.alive || this.watching) { this.mine = null; this.trail = []; return; }
    if (!this.mine) {
      this.mine = { x: a.x, y: a.y, ax: a.ax, ay: a.ay, vx: 0, vy: 0, dir: a.dir, angle: a.dir, move: 0, chargeT: 0, slipX: 0, slipY: 0 };
      this.trail = [];
      this.cd = s.me.chargeCd; this.chargeSeq = -1;
    }
    const m = this.mine;
    m.n = a.n; m.boost = s.me.boost; m.onLand = a.onLand;

    const sent = this.sentAt[s.me.seq];
    if (sent === undefined) return;
    const when = sent + s.me.since;
    // A charge the server hasn't heard about yet: my own countdown knows better.
    const pending = this.chargeSeq >= 0 && ((this.chargeSeq - s.me.seq) & 255) < 128 && this.chargeSeq !== s.me.seq;
    if (!pending) {
      this.chargeSeq = -1;
      this.cd = Math.max(0, s.me.chargeCd - Math.max(0, now - when));
      // I dashed but the server says no (perhaps I had just died): stop.
      if (m.chargeT > 0 && !a.charging && when > this.dashAt + 0.06 && when < this.dashAt + CHARGE_TIME - 0.06) m.chargeT = 0;
    }

    const past = this._was(when);
    if (!past) return;
    const ex = a.x - past.x, ey = a.y - past.y, gap = Math.hypot(ex, ey);
    if (gap < 0.5) return;
    m.x += ex; m.y += ey; m.ax += ex; m.ay += ey;
    for (const p of this.trail) { p.x += ex; p.y += ey; }
    if (gap > 260) { m.ax = a.ax; m.ay = a.ay; m.slipX = m.slipY = 0; }     // moved elsewhere entirely
    else { m.slipX -= ex; m.slipY -= ey; }
  }

  /** Where I had my king at time `t`. */
  _was(t) {
    const L = this.trail;
    if (!L.length || t < L[0].t) return null;
    for (let i = L.length - 1; i >= 0; i--) {
      if (L[i].t > t) continue;
      const a = L[i], b = L[i + 1];
      if (!b) return a;
      const k = (t - a.t) / (b.t - a.t || 1);
      return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k) };
    }
    return null;
  }

  /** Steer, and return the message that tells the server the same thing. */
  steer(angle, move, charge = 0) {
    if (this.mine) { this.mine.angle = angle; this.mine.move = move; }
    this.seq = (this.seq + 1) & 255;
    this.sentAt[this.seq] = this.clock();
    if (charge) this.chargeSeq = this.seq;
    return [angle, move, charge, this.seq];
  }

  /** Dash towards `angle`. Returns the message to send, or null if not ready. */
  charge(angle, move) {
    const m = this.mine;
    if (!m || m.chargeT > 0 || this.cd > 0) return null;
    const msg = this.steer(angle, move, 1);
    m.dir = m.angle;
    m.chargeT = CHARGE_TIME;
    this.cd = CHARGE_CD;
    this.dashAt = this.clock();
    return msg;
  }

  /** Advance to this frame and return every army ready to draw. */
  frame(dt) {
    const now = this.clock();
    this.cd = Math.max(0, this.cd - dt);
    if (this.mine) {
      stepKing(this.mine, dt);
      stepCrowd(this.mine, dt);
      const fade = Math.exp(-dt * 9);
      this.mine.slipX *= fade; this.mine.slipY *= fade;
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
        name: '', bot: true, skin: 0, level: 0, team: -1, ...this.roster[id], color: this.color(id),
      };
      v.ally = v.mine || (v.team >= 0 && v.team === this.team);
      if (v.mine && this.mine) {
        const m = this.mine;
        Object.assign(v, {
          x: m.x + m.slipX, y: m.y + m.slipY, ax: m.ax + m.slipX, ay: m.ay + m.slipY,
          dir: m.dir, charging: m.chargeT > 0,
        });
      }
      v.r = armyRadius(v.n);
      v.speed = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.05, b.time - a.time || 0.1);
      if (id === (this.watching ? this.myId : this.me.eye)) this.focus = { x: v.x, y: v.y, n: v.n };
      out.push(v);
    }
    return out;
  }
}
