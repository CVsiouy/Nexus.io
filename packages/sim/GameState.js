import { POP_BASE, POP_PER_LEVEL, WORLD_SIZE } from './constants.js';
import { IdAllocator } from './IdAllocator.js';
import { HashGrid } from './spatial/HashGrid.js';

export class GameState {
  constructor(playerId) {
    this.time       = 0;       // ms since game start
    this.playerId   = playerId;
    this.mode       = 'ffa';   // 'ffa' | 'team' | 'mining' (set by buildWorld)

    /**
     * Entity IDs for THIS match only. Every `new Soldier(...)` etc. takes its
     * id from here via `state.newId()`, and every delete must hand it back via
     * `state.freeId()`. See IdAllocator.js for why this can't be a global.
     */
    this.ids        = new IdAllocator();

    /**
     * Spatial index over living soldiers, rebuilt twice per tick (once before
     * the systems run, once after movement). Every "who is near me?" question
     * goes through this instead of scanning all soldiers — see spatial/HashGrid.js
     * for why that matters so much.
     */
    this.grid       = new HashGrid(WORLD_SIZE);

    /** @type {Map<string, import('./entities').Base>} */
    this.bases      = new Map();

    /** @type {Map<string, { id, isBot, botTier, base, color, alive, pendingXP, buffs }>} */
    this.players    = new Map();

    /** @type {Map<string, import('./entities').Soldier>} */
    this.soldiers   = new Map();

    /** @type {Map<string, import('./entities').Group>} */
    this.groups     = new Map();

    /** @type {Map<string, import('./entities').Turret>} */
    this.turrets    = new Map();

    /** @type {Map<string, import('./entities').Projectile>} */
    this.projectiles = new Map();

    /** @type {Map<string, import('./entities').Eatable>} */
    this.eatables   = new Map();

    /** @type {Map<string, import('./entities').Wildling>} */
    this.wildlings  = new Map();

    /** @type {Map<string, import('./entities').MineNode>} */
    this.mineNodes  = new Map();

    /**
     * Fortified neutral objectives in the middle of the map.
     * @type {Map<number, import('./entities').Boss>}
     */
    this.bosses     = new Map();

    /** How many have appeared so far — they spawn on a fixed schedule. */
    this.bossesSpawned = 0;
    this.eatTimer   = 0;
    this.wildTimer  = 0;

    this._notifs    = [];  // active notifications
    this._events    = [];  // queued events for renderer

    // ── Diplomacy ───────────────────────────────────────────────────────────
    //
    // A truce is stored once, under a key that does not care who asked, so
    // there is exactly one fact about any pair of players rather than two
    // that can disagree with each other.

    /** Active truces: pactKey → the time they lapse. @type {Map<string, number>} */
    this.pacts      = new Map();

    /** pactKey → the earliest time that pair may make another truce. */
    this.pactCool   = new Map();

    /**
     * Pairs where one side broke a truce, and so may never make another.
     *
     * This is the entire cost of betrayal, and it is permanent on purpose: if
     * breaking your word were free, the optimal play would be to truce with
     * everyone and stab each in turn, and every pact in the match would be
     * worth nothing to anybody.
     */
    this.betrayals  = new Set();

    /** Offers waiting on a human to answer. @type {Array<object>} */
    this.proposals  = [];
  }

  /**
   * The one key for a pair of players, in a fixed order.
   *
   * Sorted so that `pactKey(a,b)` and `pactKey(b,a)` are the same string —
   * without that, a truce would exist from one side and not the other, which
   * is the kind of bug that shows up as soldiers refusing to shoot in one
   * direction only.
   */
  static pactKey(a, b) { return a < b ? `${a}|${b}` : `${b}|${a}`; }

  hasPact(a, b) { return this.pacts.size > 0 && this.pacts.has(GameState.pactKey(a, b)); }

  /** When a truce lapses, or null if there isn't one. */
  pactEndsAt(a, b) { return this.pacts.get(GameState.pactKey(a, b)) ?? null; }

  /** How many truces this player currently holds. */
  pactCount(id) {
    let n = 0;
    for (const key of this.pacts.keys()) {
      const [a, b] = key.split('|');
      if (a === id || b === id) n++;
    }
    return n;
  }

  /**
   * Notifications are disabled (toasts were noisy). Kept as a no-op so existing
   * call sites still work; base-under-attack is surfaced by the blinking Base
   * button instead (see HUDRenderer._updateBaseAlert).
   */
  /**
   * Tell ONE player something worth reading.
   *
   * This used to be an intentional no-op stub, which meant every call site was
   * writing messages into a void — including "🏆 Boss slain! +N gold/sec", so
   * the single most rewarding moment in the game produced no feedback at all
   * and looked like the reward had not been granted.
   *
   * It is now an ordinary event. `targetId` matters: eight players share one
   * event stream, so the client must filter or everyone reads everyone else's
   * private news.
   */
  notify(msg, type = 'info', targetId = 'player') {
    this.event('notify', { msg, type, targetId });
  }

  /** Queue a one-frame event for the renderer (explosions, bloom, etc.) */
  event(type, data) {
    this._events.push({ type, data });
  }

  flushEvents() {
    const ev = this._events;
    this._events = [];
    return ev;
  }

  /** Take a fresh entity ID. */
  newId() { return this.ids.alloc(); }

  /** Return an entity ID after deleting the entity. Always pair with a delete. */
  freeId(id) { this.ids.free(id); }

  /** Resolve a target ID to an entity (soldier, base, boss, eatable, wildling) */
  resolve(id) {
    // NOTE: `id == null` rather than `!id` — IDs are numbers now, and while the
    // allocator never issues 0, a `!id` test would silently swallow it if it ever did.
    if (id == null) return null;
    if (this.soldiers.has(id))  return this.soldiers.get(id);
    if (this.bases.has(id))     return this.bases.get(id);
    if (this.bosses.has(id))    return this.bosses.get(id);
    if (this.eatables.has(id))  return this.eatables.get(id);
    if (this.wildlings.has(id)) return this.wildlings.get(id);
    return null;
  }

  getPlayer(id) { return this.players.get(id); }
  getPlayerBase(playerId) { return this.players.get(playerId)?.base; }

  /**
   * Are two owner-ids hostile to each other? Same owner → no. In Team mode,
   * teammates (same team) → no. Everything else (incl. neutral wildlings) → yes.
   */
  areEnemies(a, b) {
    if (!a || !b || a === b) return false;
    const pa = this.players.get(a), pb = this.players.get(b);
    if (pa && pb && pa.team && pb.team && pa.team === pb.team) return false;
    // A truce is hostility, answered here and nowhere else.
    //
    // This one predicate is what every combat scan, every AI threat count and
    // every targeting decision already asks, so a pact reaches all of them at
    // once and cannot be honoured by half the engine. The `.size` guard keeps
    // the usual case — no pacts in the match — at one property read, which
    // matters because CombatSystem calls this per soldier per neighbour per
    // tick.
    if (this.pacts.size > 0 && this.pacts.has(GameState.pactKey(a, b))) return false;
    return true;
  }

  teamOf(playerId) { return this.players.get(playerId)?.team ?? null; }

  /** Alive teams remaining (Team mode) — used for win checks. */
  aliveTeams() {
    const s = new Set();
    for (const [, p] of this.players) if (p.alive && p.team) s.add(p.team);
    return [...s];
  }

  /** Returns soldier count for a player */
  soldierCount(playerId) {
    let n = 0;
    for (const [, s] of this.soldiers) if (s.ownerId === playerId) n++;
    return n;
  }

  /** Returns total population used by a player's soldiers (pop-weighted). */
  soldierPop(playerId) {
    let n = 0;
    for (const [, s] of this.soldiers) if (s.ownerId === playerId) n += (s.pop ?? 1);
    return n;
  }

  /** Population budget (cap) for a player, scaling with base level. */
  popCap(player) {
    return POP_BASE + player.base.level * POP_PER_LEVEL;
  }

  /** All groups owned by a player. */
  groupsOf(playerId) {
    const out = [];
    for (const [, g] of this.groups) if (g.ownerId === playerId) out.push(g);
    return out;
  }

  /** Turret count on a base. */
  turretCount(baseId) {
    let n = 0;
    for (const [, t] of this.turrets) if (t.baseId === baseId) n++;
    return n;
  }
}
