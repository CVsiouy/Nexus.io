import * as C from './constants.js';
import { stepKing, stepCrowd, armyRadius, clampToIsland } from './movement.js';
import { PickupGrid } from './PickupGrid.js';
import { thinkBot, newBrain, BOT_NAMES } from './bots.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Small seedable random generator, so a test can replay the same battle. */
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * ArmySim: the whole King + Army game.
 *
 * It tracks each KING and HOW MANY soldiers he has, never individual soldiers;
 * those are drawn by the browser. That is why an arena of 40 armies costs about
 * as much to run as 40 objects, not thousands.
 *
 * Nothing here knows about browsers or networks. The same code runs on the
 * server and, for offline play, inside the player's own browser.
 */
export class ArmySim {
  constructor({ seed = (Math.random() * 2 ** 31) | 0, armies = C.ARMIES } = {}) {
    this.rng = mulberry(seed);
    this.time = 0;
    this.events = [];
    this.pickups = new PickupGrid();
    this.castles = C.CASTLES.map((c, id) => ({ id, x: c.x, y: c.y, owner: -1, by: -1, prog: 0 }));
    this.armies = [];
    for (let i = 0; i < C.PICKUPS; i++) this._spawnPickup();
    for (let id = 0; id < armies; id++) {
      const a = this._blank(id);
      this.armies.push(a);
      this._makeBot(a);
      this._spawn(a, true);
    }
  }

  // ── People coming and going ────────────────────────────────────────────────

  /** Give a person a seat by taking over the least important bot's. */
  join(session, name) {
    let seat = null;
    for (const a of this.armies) {
      if (!a.bot) continue;
      if (!seat || (seat.alive && (!a.alive || a.n < seat.n))) seat = a;
    }
    if (!seat) return null;
    if (seat.alive) this._disband(seat);
    seat.bot = false;
    seat.brain = null;
    seat.session = session;
    seat.name = cleanName(name);
    this._spawn(seat);
    this.events.push({ t: 'roster', id: seat.id });
    return seat;
  }

  leave(id) {
    const a = this.armies[id];
    if (!a || a.bot) return;
    if (a.alive) this._disband(a);
    a.session = null;
    this._makeBot(a);
    a.respawnAt = this.time + 2;
    this.events.push({ t: 'roster', id });
  }

  respawn(id) {
    const a = this.armies[id];
    if (!a || a.alive || a.bot || this.time < a.deadAt + 1) return false;
    this._spawn(a);
    return true;
  }

  input(id, { angle, move, charge }) {
    const a = this.armies[id];
    if (!a) return;
    a.angle = angle;
    a.move = move;
    if (charge) this._charge(a);
  }

  /** Take card number `i` (0-2) from the oldest waiting offer. */
  pickCard(id, i) {
    const a = this.armies[id];
    const offer = a?.offers[0];
    if (!a?.alive || !offer || offer[i] === undefined) return false;
    a.offers.shift();
    const card = C.CARDS[offer[i]].id;
    a.cards[card] = (a.cards[card] ?? 0) + 1;
    if (card === 'swift') a.swift = a.cards.swift;
    if (card === 'armour') { a.maxHp += 25; a.hp += 25; }
    this._refillOffers(a);
    return true;
  }

  humans() { return this.armies.reduce((s, a) => s + (a.bot ? 0 : 1), 0); }

  drainEvents() { const e = this.events; this.events = []; return e; }

  // ── The clock ──────────────────────────────────────────────────────────────

  step(dt = C.TICK_MS / 1000) {
    this.time += dt;
    for (const a of this.armies) {
      if (!a.alive) {
        if (a.bot && this.time >= a.respawnAt) this._spawn(a);
        continue;
      }
      if (a.bot) thinkBot(this, a, dt);
      this._timers(a, dt);
      a.onLand = this._onOwnLand(a);
      stepKing(a, dt);
      stepCrowd(a, dt);
      a.r = armyRadius(a.n);
    }
    this._clashes(dt);
    this._castles(dt);
    for (const a of this.armies) if (a.alive) this._gather(a);
    for (const a of this.armies) if (a.alive && a.hp <= 0) this._kill(a);
    this._refillPickups(dt);
  }

  _timers(a, dt) {
    a.chargeT = Math.max(0, a.chargeT - dt);
    a.chargeCd = Math.max(0, a.chargeCd - dt);
    a.protectT = Math.max(0, a.protectT - dt);
    if (this.time - a.hurtAt > C.REGEN_DELAY) a.hp = Math.min(a.maxHp, a.hp + C.KING_REGEN * dt);
    if (a.n > C.DESERT_OVER) a.n -= (a.n - C.DESERT_OVER) * C.DESERT_RATE * dt;
    if (a.n > a.peak) a.peak = a.n;
  }

  _charge(a) {
    if (!a.alive || a.chargeCd > 0 || a.chargeT > 0) return false;
    if (a.move > 0.05) a.dir = a.angle;
    a.chargeT = C.CHARGE_TIME;
    a.chargeCd = C.CHARGE_CD * (1 - 0.15 * (a.cards.horse ?? 0));
    a.chargeHits.clear();
    a.protectT = 0;                       // no charging from behind a shield
    if (a.n >= C.START_ARMY) {
      const left = Math.max(1, Math.round(a.n * C.CHARGE_COST));
      a.n -= left;
      this._drop(a.ax, a.ay, a.r, left);
    }
    return true;
  }

  // ── Fighting ───────────────────────────────────────────────────────────────

  _clashes(dt) {
    const L = this.armies;
    for (let i = 0; i < L.length; i++) {
      const a = L[i];
      if (!a.alive || a.protectT > 0) continue;
      for (let j = i + 1; j < L.length; j++) {
        const b = L[j];
        if (!b.alive || b.protectT > 0) continue;
        const dx = b.ax - a.ax, dy = b.ay - a.ay;
        const d = Math.hypot(dx, dy);
        // Cheap reject: nothing below reaches further than this.
        if (d > a.r + b.r + 600) continue;
        this._crowdVsCrowd(a, b, d, dt);
        this._archers(a, b, d, dt);
        this._archers(b, a, d, dt);
        this._crowdVsKing(a, b, dt);
        this._crowdVsKing(b, a, dt);
        this._kingVsKing(a, b);
        this._kingVsKing(b, a);
      }
    }
  }

  _crowdVsCrowd(a, b, d, dt) {
    if (a.n < 1 || b.n < 1) return;
    const overlap = a.r + b.r - d;
    if (overlap <= 0) return;
    const contact = clamp(overlap / (0.6 * Math.min(a.r, b.r)), 0.15, 1);
    const front = C.CLASH_BASE + C.CLASH_FRONT * Math.min(a.n, b.n);
    const base = C.CLASH_RATE * contact * front * dt;
    // The bigger side loses fewer, but never none: a 2:1 win costs about a
    // quarter of what a fair fight would.
    const edge = clamp(Math.sqrt(b.n / a.n), 0.4, 2.5);
    const la = Math.min(a.n, base * edge * blades(b) * shields(a));
    const lb = Math.min(b.n, (base / edge) * blades(a) * shields(b));
    a.n -= la; b.n -= lb;
    const mx = a.ax + (b.ax - a.ax) * (a.r / (a.r + b.r));
    const my = a.ay + (b.ay - a.ay) * (a.r / (a.r + b.r));
    this._fallen((la + lb) * C.FALLEN_DROP, mx, my, 0.5 * Math.min(a.r, b.r) + 20);
    a.fightAt = b.fightAt = this.time;
  }

  _archers(a, b, d, dt) {
    const lvl = a.cards.archers;
    if (!lvl || a.n < 5 || b.n < 1 || d > a.r + b.r + C.ARCHER_RANGE) return;
    const hit = Math.min(b.n, C.ARCHER_RATE * lvl * dt * shields(b));
    b.n -= hit;
    a.shootAt = this.time; a.shootTo = b.id;
  }

  /** How well a king is hidden inside his own crowd: 0 exposed, 1 buried. */
  cover(a) {
    const d = Math.hypot(a.x - a.ax, a.y - a.ay);
    return (a.n / (a.n + 12)) * clamp(1.15 - d / a.r, 0, 1);
  }

  /** Enemy crowd `a` hacking at king `b`. */
  _crowdVsKing(a, b, dt) {
    if (a.n < 1) return;
    if (Math.hypot(b.x - a.ax, b.y - a.ay) > a.r + 10) return;
    const dmg = C.KING_DPS * (a.n / (a.n + 12)) * (1 - C.COVER_MAX * this.cover(b));
    this._hurt(b, a, dmg * dt);
  }

  /** King `a`, mid-charge, slamming into king `b`. */
  _kingVsKing(a, b) {
    if (a.chargeT <= 0 || a.chargeHits.has(b.id)) return;
    if (Math.hypot(b.x - a.x, b.y - a.y) > C.CHARGE_HIT_R) return;
    a.chargeHits.add(b.id);
    const dmg = (C.CHARGE_DMG + 10 * (a.cards.horse ?? 0)) * (1 - 0.5 * this.cover(b));
    this._hurt(b, a, dmg);
    b.vx += Math.cos(a.dir) * C.KNOCKBACK;
    b.vy += Math.sin(a.dir) * C.KNOCKBACK;
    this.events.push({ t: 'hit', id: b.id, by: a.id, x: Math.round(b.x), y: Math.round(b.y) });
  }

  _hurt(b, by, dmg) {
    b.hp -= b.chargeT > 0 ? dmg * C.CHARGE_ARMOUR : dmg;
    b.hurtAt = this.time;
    b.hurtBy = by.id;
  }

  _kill(a) {
    const by = this.armies[a.hurtBy];
    const killer = by && by !== a && by.alive ? by : null;
    const lost = a.n;
    a.alive = false;
    a.deadAt = this.time;
    a.respawnAt = this.time + 2 + this.rng() * 4;
    this._drop(a.ax, a.ay, a.r + 60, lost * C.SCATTER);
    if (killer) {
      killer.kills++;
      this._recruit(killer, C.KILL_BONUS + lost * C.KILL_SHARE);
      killer.hp = Math.min(killer.maxHp, killer.hp + 35);
    }
    this._loseCastles(a.id);
    this.events.push({
      t: 'death', id: a.id, by: killer ? killer.id : -1, n: Math.round(lost),
      byN: killer ? Math.round(killer.n) : 0,
      x: Math.round(a.x), y: Math.round(a.y),
      peak: Math.round(a.peak), kills: a.kills, lived: Math.round(this.time - a.bornAt),
    });
  }

  // ── Growing ────────────────────────────────────────────────────────────────

  _gather(a) {
    const extra = 22 * (a.cards.banner ?? 0);
    const take = (p) => { if (this.pickups.remove(p)) this._recruit(a, p.v); };
    this.pickups.forEachNear(a.ax, a.ay, a.r + C.PICKUP_REACH + extra, take);
    this.pickups.forEachNear(a.x, a.y, 34 + C.PICKUP_REACH + extra, take);
  }

  _recruit(a, v) {
    a.n += v;
    a.xp += v;
    while (a.level < C.CARD_AT.length && a.xp >= C.CARD_AT[a.level]) {
      a.level++;
      a.owed++;
    }
    this._refillOffers(a);
  }

  /** Only one offer waits at a time, so it is never built from stale choices. */
  _refillOffers(a) {
    if (a.offers.length || !a.owed) return;
    const pool = C.CARDS.map((c, i) => i).filter((i) => (a.cards[C.CARDS[i].id] ?? 0) < C.CARDS[i].max);
    if (!pool.length) { a.owed = 0; return; }
    const offer = [];
    while (offer.length < 3 && pool.length) {
      offer.push(pool.splice((this.rng() * pool.length) | 0, 1)[0]);
    }
    a.owed--;
    a.offers.push(offer);
  }

  _fallen(v, x, y, spread) {
    this._debris = (this._debris ?? 0) + v;
    while (this._debris >= 1) {
      this._debris -= 1;
      this._drop(x, y, spread, 1);
    }
  }

  /** Scatter `total` soldiers as recruits, in at most 45 groups. */
  _drop(x, y, spread, total) {
    total = Math.round(total);
    if (total <= 0) return;
    const groups = Math.min(45, total);
    for (let i = 0; i < groups && this.pickups.count < C.MAX_PICKUPS; i++) {
      const v = Math.floor(total / groups) + (i < total % groups ? 1 : 0);
      const ang = this.rng() * Math.PI * 2, d = Math.sqrt(this.rng()) * spread;
      const p = { x: x + Math.cos(ang) * d, y: y + Math.sin(ang) * d };
      clampToIsland(p);
      this.pickups.add(p.x, p.y, Math.min(255, v));
    }
  }

  _spawnPickup() {
    const p = this._randomSpot(ISLAND_EDGE);
    this.pickups.add(p.x, p.y, this.rng() < 0.06 ? 3 : 1);
  }

  _refillPickups(dt) {
    if (this.pickups.count >= C.PICKUPS) return;
    this._due = (this._due ?? 0) + C.PICKUP_RATE * dt;
    while (this._due >= 1) { this._due--; this._spawnPickup(); }
  }

  // ── Castles ────────────────────────────────────────────────────────────────

  _castles(dt) {
    for (const c of this.castles) {
      let here = null, contested = false;
      for (const a of this.armies) {
        if (!a.alive) continue;
        if (Math.hypot(a.x - c.x, a.y - c.y) > C.CASTLE_R) continue;
        if (here) contested = true;
        here = a;
      }
      if (contested) continue;                 // nobody makes progress
      if (!here || here.id === c.owner) {
        c.prog = Math.max(0, c.prog - dt / C.CASTLE_TIME);
        if (c.prog === 0) c.by = -1;
        if (here) here.hp = Math.min(here.maxHp, here.hp + C.CASTLE_HEAL * dt);
        continue;
      }
      if (c.by !== here.id) { c.by = here.id; c.prog = 0; }
      c.prog += dt / C.CASTLE_TIME;
      if (c.prog >= 1) {
        this.events.push({ t: 'castle', c: c.id, id: here.id, from: c.owner });
        c.owner = here.id; c.by = -1; c.prog = 0;
      }
    }
    for (const c of this.castles) {
      const o = this.armies[c.owner];
      if (o?.alive) this._recruit(o, C.CASTLE_INCOME * (1 + 0.6 * (o.cards.tax ?? 0)) * dt);
    }
  }

  _loseCastles(id) {
    for (const c of this.castles) if (c.owner === id) { c.owner = -1; c.prog = 0; c.by = -1; }
  }

  _onOwnLand(a) {
    for (const c of this.castles) {
      if (c.owner === a.id && Math.hypot(a.x - c.x, a.y - c.y) < C.LAND_R) return true;
    }
    return false;
  }

  // ── Seats ──────────────────────────────────────────────────────────────────

  _blank(id) {
    return { id, session: null, bot: true, brain: null, name: '', alive: false, respawnAt: 0, deadAt: -99 };
  }

  _makeBot(a) {
    a.bot = true;
    a.name = BOT_NAMES[a.id % BOT_NAMES.length];
    a.brain = newBrain(this.rng);
  }

  _spawn(a, first = false) {
    const p = this._safeSpot();
    Object.assign(a, {
      alive: true, x: p.x, y: p.y, ax: p.x, ay: p.y, vx: 0, vy: 0,
      dir: this.rng() * 6.283, angle: 0, move: 0,
      n: C.START_ARMY, r: armyRadius(C.START_ARMY), hp: C.KING_HP, maxHp: C.KING_HP,
      chargeT: 0, chargeCd: 0, chargeHits: new Set(), protectT: C.PROTECT_TIME,
      xp: 0, level: 0, owed: 0, offers: [], cards: {}, swift: 0, onLand: false,
      kills: 0, peak: C.START_ARMY, bornAt: this.time, hurtAt: -99, hurtBy: -1,
      fightAt: -99, shootAt: -99, shootTo: -1,
    });
    // An arena that has been "running a while" looks alive to the first person in.
    if (first) { a.n += this.rng() ** 3 * 110; a.xp = 0; a.r = armyRadius(a.n); }
  }

  /** Vanish without dying: the soldiers stay behind, nobody gets a kill. */
  _disband(a) {
    a.alive = false;
    a.deadAt = this.time;
    this._drop(a.ax, a.ay, a.r + 40, a.n * 0.5);
    this._loseCastles(a.id);
  }

  _randomSpot(maxR) {
    const ang = this.rng() * Math.PI * 2, d = Math.sqrt(this.rng()) * maxR;
    return { x: C.CENTER + Math.cos(ang) * d, y: C.CENTER + Math.sin(ang) * d };
  }

  /** Of a dozen random places, the one furthest from anybody dangerous. */
  _safeSpot() {
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 12; i++) {
      const p = this._randomSpot(ISLAND_EDGE - 100);
      let near = Infinity;
      for (const a of this.armies) {
        if (a.alive) near = Math.min(near, Math.hypot(a.ax - p.x, a.ay - p.y) - a.r * 3);
      }
      if (near > bestScore) { bestScore = near; best = p; }
    }
    return best;
  }
}

const ISLAND_EDGE = C.ISLAND_R - 60;
const blades  = (a) => 1 + 0.12 * (a.cards.blades ?? 0);
const shields = (a) => 1 - 0.12 * (a.cards.shields ?? 0);

/** Names come from strangers' browsers: plain text, short, never empty. */
export function cleanName(raw) {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>&"]/g, '').trim();
  return [...s].slice(0, 16).join('') || 'King';
}
