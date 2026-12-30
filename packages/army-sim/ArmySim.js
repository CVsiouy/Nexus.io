import * as C from './constants.js';
import { stepKing, stepCrowd, armyRadius, clampToIsland } from './movement.js';
import { PickupGrid } from './PickupGrid.js';
import { thinkBot, newBrain, BOT_NAMES } from './bots.js';
import { cleanKit, SKINS } from './progress.js';
import {
  MODES, cleanMode, RESULTS_TIME, CASTLE_POINTS, stormRadius, stormDamage, COIN, XP, CAPTURE_AGAIN,
} from './modes.js';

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
  /**
   * @param mode   one of MODES
   * @param armies seats in the arena (tests use tiny ones)
   * @param wait   seconds to gather players first, for modes that do
   */
  constructor({ seed = (Math.random() * 2 ** 31) | 0, mode = 'endless', armies, wait } = {}) {
    this.mode = cleanMode(mode);
    const m = MODES[this.mode];
    this.teams = m.teams;
    this.rng = mulberry(seed);
    this.time = 0;
    this.events = [];
    this.pickups = new PickupGrid();
    // Whoever keeps the players' records can lend a hand: (army) => buff ids to
    // use up for the life that is starting.
    this.buffsFor = null;
    // A castle's owner is a SIDE: a team in team games, otherwise one army.
    this.castles = C.CASTLES.map((c, id) => ({ id, x: c.x, y: c.y, owner: -1, by: -1, prog: 0, due: 0, paid: {} }));
    this.points = Array(this.teams).fill(0);
    this.zone = C.ISLAND_R;
    this.winner = -1;                  // a side, once a round is over
    // 'wait' = gathering players, 'play' = on, 'over' = showing the result.
    this.phase = 'play';
    this.phaseT = m.round ?? Infinity; // seconds left in this phase
    this.playT = 0;
    this.armies = [];
    for (let i = 0; i < C.PICKUPS; i++) this._spawnPickup();
    for (let id = 0; id < (armies ?? m.armies); id++) {
      const a = this._blank(id);
      this.armies.push(a);
      this._makeBot(a);
      this._spawn(a, true);
    }
    if (m.wait) { this.phase = 'wait'; this.phaseT = wait ?? m.wait; }
  }

  // ── People coming and going ────────────────────────────────────────────────

  /** Give a person a seat by taking over the least important bot's. */
  join(session, name, kit) {
    // A last-one-standing battle can't be entered half way.
    if (this.mode === 'last' && this.phase !== 'wait') return null;
    const people = this._peoplePerTeam();
    let seat = null, best = Infinity;
    for (const a of this.armies) {
      if (!a.bot) continue;
      // The emptiest team first, then the smallest army.
      const s = (this.teams ? people[a.team] * 1e6 : 0) + (a.alive ? a.n : 0);
      if (s < best) { best = s; seat = a; }
    }
    if (!seat) return null;
    if (seat.alive) this._disband(seat);
    Object.assign(seat, {
      bot: false, brain: null, session, name: cleanName(name), kit: cleanKit(kit), score: 0, bankXp: 0, bankCoins: 0, seq: 0, seqAt: this.time,
    });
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
    a.score = 0;
    a.respawnAt = this._oneLife() ? Infinity : this.time + 2;
    this.events.push({ t: 'roster', id });
    this._maybeCrown();
  }

  respawn(id) {
    const a = this.armies[id];
    if (!a || a.alive || a.bot || this.phase === 'over' || this._oneLife() || this.time < a.deadAt + 1) return false;
    this._spawn(a);
    return true;
  }

  _oneLife() { return this.mode === 'last' && this.phase !== 'wait'; }
  _peoplePerTeam() {
    const n = Array(this.teams).fill(0);
    if (this.teams) for (const a of this.armies) if (!a.bot) n[a.team]++;
    return n;
  }

  /** `seq` numbers the message, so the browser can tell which ones have counted. */
  input(id, { angle, move, charge, seq = 0 }) {
    const a = this.armies[id];
    if (!a) return;
    a.angle = angle;
    a.move = move;
    a.seq = seq;
    a.seqAt = this.time;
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
    if (card === 'swift') a.boost = boostOf(a);
    if (card === 'armour') { a.maxHp += 25; a.hp += 25; }
    this._refillOffers(a);
    return true;
  }

  /** How many soldiers this army has room for. */
  room(a) {
    let held = 0;
    for (const c of this.castles) if (c.owner === a.side) held++;
    return C.ROOM_BASE + held * (this.teams ? C.ROOM_TEAM : C.ROOM_CASTLE);
  }

  humans() { return this.armies.reduce((s, a) => s + (a.bot ? 0 : 1), 0); }

  drainEvents() { const e = this.events; this.events = []; return e; }

  // ── The clock ──────────────────────────────────────────────────────────────

  step(dt = C.TICK_MS / 1000) {
    this.time += dt;
    this._phases(dt);
    for (const a of this.armies) {
      if (!a.alive) {
        if (a.bot && this.phase !== 'over' && this.time >= a.respawnAt) this._spawn(a);
        continue;
      }
      a.room = this.room(a);
      if (a.bot) thinkBot(this, a, dt);
      this._timers(a, dt);
      a.onLand = this._onOwnLand(a);
      a.dashing = a.chargeT > 0;
      stepKing(a, dt);
      stepCrowd(a, dt);
      a.r = armyRadius(a.n);
    }
    if (this.phase === 'play') {
      this._clashes(dt);
      this._castles(dt);
      this._storm(dt);
    }
    for (const a of this.armies) if (a.alive) this._gather(a);
    // Weakest first, so if the last two fall together the stronger one wins.
    const fallen = this.armies.filter((a) => a.alive && a.hp <= 0).sort((a, b) => a.hp - b.hp);
    for (const a of fallen) if (this.phase === 'play') this._kill(a);
    this._refillPickups(dt);
  }

  // ── Rounds ─────────────────────────────────────────────────────────────────

  _phases(dt) {
    this.phaseT -= dt;
    if (this.phase === 'wait') {
      // Everybody who can come is already here: don't make them stand about.
      if (this.armies.every((a) => !a.bot)) this.phaseT = Math.min(this.phaseT, 3);
      if (this.phaseT <= 0) this._startRound();
    } else if (this.phase === 'play') {
      this.playT += dt;
      if (this.mode === 'last') this.zone = stormRadius(this.playT, C.ISLAND_R);
      if (this.phaseT <= 0) {
        const top = Math.max(...this.points);
        const tied = this.points.filter((p) => p === top).length > 1;
        // A dead heat plays on until somebody leads.
        if (!tied) this._endRound(this.points.indexOf(top));
      }
    } else if (this.teams && this.phaseT <= 0) this._startRound();
  }

  _startRound() {
    this.phase = 'play';
    this.phaseT = MODES[this.mode].round ?? Infinity;
    this.playT = 0;
    this.winner = -1;
    this.zone = C.ISLAND_R;
    this.points.fill(0);
    for (const c of this.castles) Object.assign(c, { owner: -1, by: -1, prog: 0, due: 0, paid: {} });
    for (const a of this.armies) a.alive = false;       // so nobody avoids a stale position
    for (const a of this.armies) { a.score = 0; this._spawn(a); }
    this.events.push({ t: 'round' });
  }

  _endRound(side) {
    this.phase = 'over';
    this.phaseT = RESULTS_TIME;
    this.winner = side;
    if (this.teams) {
      for (const a of this.armies) {
        // Joining in the last seconds is not a win.
        if (a.bot || a.score <= 0) continue;
        const won = a.team === side;
        this._coins(a, won ? COIN.teamWin : COIN.teamPlay);
        if (won) this._xp(a, XP.teamWin);
      }
    }
    this.events.push({ t: 'over', side });
  }

  _storm(dt) {
    if (this.mode !== 'last' || this.zone >= C.ISLAND_R) return;
    for (const a of this.armies) {
      if (!a.alive || Math.hypot(a.x - C.CENTER, a.y - C.CENTER) < this.zone) continue;
      a.hp -= stormDamage(this.playT) * dt;
      a.hurtAt = this.time;
      if (this.time - (a.foeAt ?? -99) > 6) a.hurtBy = -1;
    }
  }

  // ── Rewards ────────────────────────────────────────────────────────────────

  _coins(a, v) { a.bankCoins += v; }

  _xp(a, v) {
    a.xp += v; a.score += v; a.bankXp += a.wise ? v * 1.5 : v;
    while (a.level < C.CARD_AT.length && a.xp >= C.CARD_AT[a.level]) {
      a.level++;
      a.owed++;
    }
    this._refillOffers(a);
  }

  _timers(a, dt) {
    a.chargeCd = Math.max(0, a.chargeCd - dt);
    a.protectT = Math.max(0, a.protectT - dt);
    if (this.time - a.hurtAt > C.REGEN_DELAY) a.hp = Math.min(a.maxHp, a.hp + C.KING_REGEN * dt);
    const loyal = a.room * C.DESERT_FROM;
    if (a.n > loyal) a.n -= (a.n - loyal) * C.DESERT_RATE * dt;
    if (a.n > a.peak) a.peak = a.n;
  }

  _charge(a) {
    if (!a.alive || a.chargeCd > C.CHARGE_EARLY || a.chargeT > 0) return false;
    // Always the direction asked for, even from a standstill: the player's own
    // screen has already started the dash that way.
    a.dir = a.angle;
    a.chargeT = C.CHARGE_TIME;
    a.chargeCd += C.CHARGE_CD * (1 - 0.15 * (a.cards.horse ?? 0) - 0.02 * a.kit.up.charge);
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
        if (!b.alive || b.protectT > 0 || a.side === b.side) continue;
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
    this._xp(a, lb * XP.soldier); this._xp(b, la * XP.soldier);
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
    this._xp(a, hit * XP.soldier);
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
    if (!a.dashing || a.chargeHits.has(b.id)) return;
    if (Math.hypot(b.x - a.x, b.y - a.y) > C.CHARGE_HIT_R) return;
    a.chargeHits.add(b.id);
    const dmg = (C.CHARGE_DMG + 10 * (a.cards.horse ?? 0)) * (1 - 0.5 * this.cover(b));
    this._hurt(b, a, dmg);
    b.vx += Math.cos(a.dir) * C.KNOCKBACK;
    b.vy += Math.sin(a.dir) * C.KNOCKBACK;
    this.events.push({ t: 'hit', id: b.id, by: a.id, x: Math.round(b.x), y: Math.round(b.y) });
  }

  _hurt(b, by, dmg) {
    b.hp -= b.dashing ? dmg * C.CHARGE_ARMOUR : dmg;
    b.hurtAt = this.time;
    b.hurtBy = by.id;
    b.foeAt = this.time;
  }

  _kill(a) {
    const by = this.armies[a.hurtBy];
    const killer = by && by !== a && by.alive ? by : null;
    const lost = a.n;
    a.alive = false;
    a.deadAt = this.time;
    a.respawnAt = this._oneLife() ? Infinity : this.time + 2 + this.rng() * 4;
    this._drop(a.ax, a.ay, a.r + 60, lost * C.SCATTER);
    if (killer) {
      killer.kills++;
      this._xp(killer, XP.kill(a.score));
      this._coins(killer, COIN.kill);
      this._recruit(killer, C.KILL_BONUS + lost * C.KILL_SHARE);
      killer.hp = Math.min(killer.maxHp, killer.hp + 35);
    }
    if (!this.teams) this._loseCastles(a.side);
    let place = 0, of = 0;
    if (this.mode === 'last') {
      of = this.armies.length;
      place = 1 + this.armies.reduce((k, b) => k + (b.alive ? 1 : 0), 0);
      this._placed(a, place, of);
    }
    this.events.push({
      t: 'death', id: a.id, by: killer ? killer.id : -1, n: Math.round(lost),
      x: Math.round(a.x), y: Math.round(a.y), place, of,
      peak: Math.round(a.peak), kills: a.kills, score: Math.round(a.score), lived: Math.round(this.time - a.bornAt),
    });
    this._maybeCrown();
  }

  /** One king left? Crown him. Also covers the runner-up simply quitting. */
  _maybeCrown() {
    if (!this._oneLife() || this.phase !== 'play') return;
    const left = this.armies.filter((b) => b.alive);
    if (left.length > 1) return;
    if (left[0]) this._placed(left[0], 1, this.armies.length);
    this._endRound(left[0]?.side ?? -1);
  }

  _placed(a, place, of) {
    a.place = place;
    this._xp(a, XP.place(place, of));
    this._coins(a, COIN.place(place, of));
  }

  // ── Growing ────────────────────────────────────────────────────────────────

  _gather(a) {
    const extra = 22 * (a.cards.banner ?? 0);
    const take = (p) => { if (this.pickups.remove(p)) this._recruit(a, p.v); };
    this.pickups.forEachNear(a.ax, a.ay, a.r + C.PICKUP_REACH + extra, take);
    this.pickups.forEachNear(a.x, a.y, 34 + C.PICKUP_REACH + extra, take);
  }

  /** New soldiers join if there is room. Full armies still learn from them. */
  _recruit(a, v) {
    a.n = Math.max(a.n, Math.min(a.room ?? C.ROOM_BASE, a.n + v));
    this._xp(a, v);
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
        if (here && here.side !== a.side) contested = true;
        if (a.side === c.owner) a.hp = Math.min(a.maxHp, a.hp + C.CASTLE_HEAL * dt);
        here = a;
      }
      if (contested) continue;                 // nobody makes progress
      if (!here || here.side === c.owner) {
        c.prog = Math.max(0, c.prog - dt / C.CASTLE_TIME);
        if (c.prog === 0) c.by = -1;
        continue;
      }
      if (c.by !== here.side) { c.by = here.side; c.prog = 0; }
      c.prog += dt / C.CASTLE_TIME;
      if (c.prog >= 1) this._captured(c, here);
    }
    for (const c of this.castles) {
      if (c.owner < 0) continue;
      if (this.teams) this.points[c.owner] += CASTLE_POINTS * dt;
      c.due += dt;
      if (c.due < C.CASTLE_EVERY) continue;
      c.due -= C.CASTLE_EVERY;
      this._payout(c);
    }
  }

  _captured(c, a) {
    this.events.push({ t: 'castle', c: c.id, id: a.id, side: a.side, from: c.owner });
    c.owner = a.side; c.by = -1; c.prog = 0; c.due = 0;
    a.room = this.room(a);
    this._recruit(a, C.CASTLE_SENDS * 2);
    if (this.time - (c.paid[a.id] ?? -1e9) < CAPTURE_AGAIN) return;
    c.paid[a.id] = this.time;
    this._xp(a, XP.capture);
  }

  /** A held castle sends soldiers and a coin. A team shares them out in turn. */
  _payout(c) {
    let o = this.armies[c.owner];
    if (this.teams) {
      const mine = this.armies.filter((a) => a.side === c.owner && a.alive);
      if (!mine.length) return;
      o = mine[(c.turn = ((c.turn ?? 0) + 1) % mine.length)];
      // Everybody on the team gets the coin; only one gets the soldiers.
      for (const a of mine) this._coins(a, COIN.hold / 2);
    } else if (o?.alive) this._coins(o, COIN.hold);
    if (!o?.alive) return;
    const n = C.CASTLE_SENDS * (1 + 0.6 * (o.cards.tax ?? 0));
    this._recruit(o, n);
    if (!o.bot) this.events.push({ t: 'pay', to: o.id, c: c.id, n: Math.round(n), full: o.n >= o.room });
  }

  _loseCastles(side) {
    for (const c of this.castles) if (c.owner === side) { c.owner = -1; c.prog = 0; c.by = -1; }
  }

  _onOwnLand(a) {
    for (const c of this.castles) {
      if (c.owner === a.side && Math.hypot(a.x - c.x, a.y - c.y) < C.LAND_R) return true;
    }
    return false;
  }

  // ── Seats ──────────────────────────────────────────────────────────────────

  _blank(id) {
    const team = this.teams ? id % this.teams : -1;
    return {
      id, team, side: this.teams ? team : id, session: null, bot: true, brain: null, name: '', kit: cleanKit(null),
      alive: false, respawnAt: 0, deadAt: -99, score: 0, bankXp: 0, bankCoins: 0, x: C.CENTER, y: C.CENTER, n: 0, level: 0, xp: 0,
    };
  }

  _makeBot(a) {
    a.bot = true;
    a.name = BOT_NAMES[a.id % BOT_NAMES.length];
    a.brain = newBrain(this.rng);
    // Bots wear every skin, so people see what there is to earn or buy.
    a.kit = { ...cleanKit(null), skin: this.rng() < 0.45 ? 0 : (this.rng() * SKINS.length) | 0 };
  }

  _spawn(a, first = false) {
    const p = this._safeSpot(a), up = a.kit.up;
    if (!this.teams) a.score = 0;          // in a team round your score survives dying
    const n = C.START_ARMY + up.start, hp = C.KING_HP + 4 * up.health;
    Object.assign(a, {
      alive: true, x: p.x, y: p.y, ax: p.x, ay: p.y, vx: 0, vy: 0,
      dir: this.rng() * 6.283, angle: 0, move: 0,
      n, r: armyRadius(n), hp, maxHp: hp, room: this.room(a),
      chargeT: 0, chargeCd: 0, dashing: false, chargeHits: new Set(), protectT: C.PROTECT_TIME,
      xp: 0, level: 0, owed: 0, offers: [], cards: {}, boost: 1, onLand: false, place: 0,
      kills: 0, peak: n, bornAt: this.time, hurtAt: -99, hurtBy: -1,
      fightAt: -99, shootAt: -99, shootTo: -1, seq: a.seq ?? 0, seqAt: a.seqAt ?? 0,
    });
    a.boost = boostOf(a);
    a.wise = false;
    // Not while waiting for a battle to begin: that would waste them.
    const buffs = !a.bot && this.phase === 'play' ? this.buffsFor?.(a) ?? [] : [];
    if (buffs.length) {
      if (buffs.includes('recruits')) { a.n += 10; a.peak = a.n; a.r = armyRadius(a.n); }
      if (buffs.includes('guard')) a.protectT = 10;
      if (buffs.includes('card')) { a.owed++; this._refillOffers(a); }
      a.wise = buffs.includes('xp');
      this.events.push({ t: 'buffs', to: a.id, ids: buffs });
    }
    // An arena that has been "running a while" looks alive to the first person in.
    if (first && !this.teams && this.mode === 'endless') { a.n += this.rng() ** 3 * 70; a.score = a.n * 1.5; a.r = armyRadius(a.n); }
  }

  /** Vanish without dying: the soldiers stay behind, nobody gets a kill. */
  _disband(a) {
    a.alive = false;
    a.deadAt = this.time;
    this._drop(a.ax, a.ay, a.r + 40, a.n * 0.5);
    if (!this.teams) this._loseCastles(a.side);
  }

  _randomSpot(maxR) {
    const ang = this.rng() * Math.PI * 2, d = Math.sqrt(this.rng()) * maxR;
    return { x: C.CENTER + Math.cos(ang) * d, y: C.CENTER + Math.sin(ang) * d };
  }

  /** Of a dozen random places, the one furthest from anybody dangerous. */
  _safeSpot(who) {
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 12; i++) {
      let p = this._randomSpot(ISLAND_EDGE - 100);
      if (this.teams) {
        // Each team has its own shore to start from.
        const ang = ((who.team + (this.rng() - 0.5) * 0.7) / this.teams) * Math.PI * 2 + Math.PI / 8;
        const d = C.ISLAND_R * (0.68 + this.rng() * 0.26);
        p = { x: C.CENTER + Math.cos(ang) * d, y: C.CENTER + Math.sin(ang) * d };
      }
      let near = 2000;
      for (const a of this.armies) {
        if (a.alive && a !== who && a.side !== who.side) near = Math.min(near, Math.hypot(a.ax - p.x, a.ay - p.y) - a.r * 3);
      }
      if (near > bestScore) { bestScore = near; best = p; }
    }
    return best;
  }
}

const ISLAND_EDGE = C.ISLAND_R - 60;
const blades  = (a) => 1 + 0.12 * (a.cards.blades ?? 0) + 0.02 * a.kit.up.attack;
const shields = (a) => 1 - 0.12 * (a.cards.shields ?? 0) - 0.02 * a.kit.up.armour;
const boostOf = (a) => 1 + 0.05 * (a.cards.swift ?? 0) + 0.01 * a.kit.up.speed;

/** Names come from strangers' browsers: plain text, short, never empty. */
export function cleanName(raw) {
  const s = String(raw ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>&"]/g, '').trim();
  return [...s].slice(0, 16).join('') || 'King';
}
