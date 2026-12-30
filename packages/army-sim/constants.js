/**
 * Every tuning number for King + Army, in one place.
 *
 * Distances are "world units" (a soldier is about 14 across), times are in
 * seconds, and `n` always means "how many soldiers".
 */

export const TICK_MS = 50;              // 20 rule updates a second

// ── The island ───────────────────────────────────────────────────────────────
// Round on purpose: square maps have corners, and corners are where both bots
// and frightened players get stuck.
export const WORLD   = 5200;            // the square the island sits in
export const CENTER  = WORLD / 2;
export const ISLAND_R = 2550;

export const ARMIES = 40;               // people + bots in one arena

// ── Moving ───────────────────────────────────────────────────────────────────
export const KING_SPEED   = 235;
export const SIZE_SLOW    = 0.32;       // a huge army is up to this much slower
export const SIZE_SLOW_AT = 160;        // …and is halfway there at this size
export const TURN_RATE    = 11;         // how quickly a king changes direction
/**
 * How far the crowd trails its king while running, as a share of its radius.
 *
 * This one number is the heart of the game. Running puts the king at the FRONT
 * of his army, exposed; standing still lets the crowd close around him. So
 * chasing is dangerous and stopping is safe, without a single extra button.
 */
export const TRAIL = 0.8;

// ── Charge ───────────────────────────────────────────────────────────────────
export const CHARGE_TIME  = 0.5;
export const CHARGE_MULT  = 2.5;
export const CHARGE_CD    = 3.5;
/**
 * A charge arriving this little too early is allowed, and the difference added
 * to the next wait. Connections speed up and slow down, so a press that was on
 * time on the player's screen can reach the server a moment before it is due.
 */
export const CHARGE_EARLY = 0.3;
export const CHARGE_COST  = 0.05;       // share of the army left behind
export const CHARGE_HIT_R = 50;
export const CHARGE_DMG   = 60;
export const CHARGE_ARMOUR = 0.5;       // damage taken while dashing
export const KNOCKBACK    = 420;

// ── Kings ────────────────────────────────────────────────────────────────────
export const KING_HP       = 100;
export const KING_REGEN    = 9;         // per second…
export const REGEN_DELAY   = 4;         // …after this long unhurt
export const KING_DPS      = 35;        // from a large enemy crowd, unshielded
export const COVER_MAX     = 0.85;      // best protection your own crowd gives
export const START_ARMY    = 8;
export const PROTECT_TIME  = 4;
// Bots won't hunt a person this new, or this small. Other people still can.
export const GRACE_TIME   = 90;
export const GRACE_ARMY   = 60;

// ── Crowd against crowd ──────────────────────────────────────────────────────
export const CLASH_RATE   = 1.0;
export const CLASH_BASE   = 4;
export const CLASH_FRONT  = 0.35;       // share of the smaller army that can reach
export const FALLEN_DROP  = 0.45;       // share of the fallen who become recruits
export const SCATTER      = 0.7;        // share of a dead king's army that scatters
export const KILL_SHARE   = 0.1;        // …and that joins the killer at once
export const KILL_BONUS   = 3;

// ── How big an army may get ──────────────────────────────────────────────────
// An army has ROOM for so many soldiers, and every castle held adds more. Once
// it is more than half full, soldiers slowly drift home, so a big army has to
// keep recruiting. Full armies still get XP from recruits. That is what stops
// one leader sitting safe for ever, and makes castles worth fighting for.
export const ROOM_BASE    = 80;
export const ROOM_CASTLE  = 35;
export const ROOM_TEAM    = 12;         // per castle, for each member of a team
export const DESERT_FROM  = 0.5;        // share of the room that stays loyal
export const DESERT_RATE  = 0.01;       // of everyone beyond that, per second

// ── Recruits lying around ────────────────────────────────────────────────────
export const PICKUPS       = 720;
export const PICKUP_RATE   = 45;        // most that can appear per second
export const PICKUP_REACH  = 26;
export const MAX_PICKUPS   = 1600;      // including those dropped in battle

// ── Castles ──────────────────────────────────────────────────────────────────
export const CASTLE_RING   = 1500;
export const CASTLES = [
  { x: CENTER, y: CENTER },
  ...Array.from({ length: 8 }, (_, i) => ({
    x: CENTER + Math.cos((i / 8) * Math.PI * 2) * CASTLE_RING,
    y: CENTER + Math.sin((i / 8) * Math.PI * 2) * CASTLE_RING,
  })),
];
export const CASTLE_R       = 140;      // stand inside this to capture
export const CASTLE_TIME    = 3;        // seconds to flip
export const CASTLE_EVERY   = 6;        // every this many seconds a held castle sends…
export const CASTLE_SENDS   = 2;        // …this many soldiers (and a coin)
export const CASTLE_HEAL    = 20;
export const LAND_R         = 430;      // painted ground around a castle
export const LAND_SPEED     = 1.08;     // bonus on your own ground

// ── Upgrade cards ────────────────────────────────────────────────────────────
// `max` levels each. Numbers are per level.
export const CARDS = [
  { id: 'shields', name: 'Shields',  text: 'Lose 12% fewer soldiers', max: 3 },
  { id: 'blades',  name: 'Blades',   text: 'Cut down 12% more enemies', max: 3 },
  { id: 'armour',  name: 'Armour',   text: 'King gets +25 health', max: 3 },
  { id: 'swift',   name: 'Swift',    text: 'Run 5% faster', max: 3 },
  { id: 'horse',   name: 'Warhorse', text: 'Charge hits harder, ready sooner', max: 3 },
  { id: 'banner',  name: 'Banner',   text: 'Gather recruits from further away', max: 3 },
  { id: 'archers', name: 'Archers',  text: 'Shoot enemies before they reach you', max: 3 },
  { id: 'tax',     name: 'Tribute',  text: 'Castles send 60% more soldiers', max: 3 },
];
export const CARD_INDEX = Object.fromEntries(CARDS.map((c, i) => [c.id, i]));
/** XP earned this life at which each card is offered. */
export const CARD_AT = [12, 40, 90, 165, 270, 400, 570, 780, 1050, 1400, 1850, 2400];

export const ARCHER_RANGE = 150;
export const ARCHER_RATE  = 1.1;        // enemy soldiers a second, per level
