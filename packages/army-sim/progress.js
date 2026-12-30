/**
 * Everything that outlasts a single life: levels, skins and upgrades.
 *
 * The server keeps every player's record and is the only one who changes it.
 * These rules are shared so that a build without a server (and the tests) can
 * run them too. Every upgrade is SMALL and capped: playing for months must not
 * make anyone unbeatable.
 */

/** Total XP needed to reach a level. The first few come fast, then it takes
 *  real time: about 4 hours of play to level 10, 19 to level 20 (tools/earnings.mjs). */
export const xpForLevel = (level) => Math.round(400 * Math.max(0, level - 1) ** 2.2);
export const MAX_LEVEL = 99;
export function levelOf(xp) {
  let l = 1;
  while (l < MAX_LEVEL && xp >= xpForLevel(l + 1)) l++;
  return l;
}
const TITLES = [[1, 'Peasant'], [3, 'Squire'], [6, 'Knight'], [10, 'Baron'], [15, 'Count'], [21, 'Duke'], [28, 'Prince'], [36, 'King'], [50, 'Emperor']];
export const titleOf = (level) => TITLES.filter(([l]) => level >= l).at(-1)[1];

/**
 * Skins change how your king and soldiers LOOK, never how strong they are.
 * Earning them is slow on purpose. `paid` ones can't be earned at all: they are
 * for real money only, and stay locked until there is a way to pay.
 * Saves remember a skin by its place in this list, so only ever add at the end.
 */
export const SKINS = [
  { id: 'royal',   name: 'Royal',     price: 0,     level: 1 },
  { id: 'viking',  name: 'Viking',    price: 800,   level: 4 },
  { id: 'chef',    name: 'Chef',      price: 2000,  level: 6 },
  { id: 'pirate',  name: 'Pirate',    price: 4000,  level: 9 },
  { id: 'wizard',  name: 'Wizard',    price: 7500,  level: 12 },
  { id: 'knight',  name: 'Iron Helm', price: 12000, level: 16 },
  { id: 'ninja',   name: 'Ninja',     paid: true },
  { id: 'pumpkin', name: 'Pumpkin',   price: 20000, level: 20 },
  { id: 'astro',   name: 'Astronaut', paid: true },
  { id: 'gold',    name: 'Midas',     paid: true },
];

/** Bought with coins, kept for ever. Never sold for real money. */
export const UPGRADES = [
  { id: 'health', who: 'King',     name: 'Tougher king',    text: '+4 health per level' },
  { id: 'speed',  who: 'King',     name: 'Lighter boots',   text: '+1% running speed per level' },
  { id: 'charge', who: 'King',     name: 'Fresh horses',    text: 'Charge ready 2% sooner per level' },
  { id: 'attack', who: 'Soldiers', name: 'Sharper spears',  text: 'Cut down 2% more enemies per level' },
  { id: 'armour', who: 'Soldiers', name: 'Thicker shields', text: 'Lose 2% fewer soldiers per level' },
  { id: 'start',  who: 'Soldiers', name: 'Loyal friends',   text: 'Start with +1 soldier per level' },
];
export const UPGRADE_MAX = 5;
/** The first level costs about ten minutes of play (tools/earnings.mjs). */
export const upgradeCost = (have) => Math.round(120 * (have + 1) ** 1.6 / 10) * 10;

/**
 * Buffs: small helps for ONE life, bought with coins only. One of each kind you
 * own is used when a life begins. Cheap, two or three minutes of play each, so
 * there is always something to spend coins on.
 */
export const BUFFS = [
  { id: 'recruits', name: 'Strong start', icon: '🪖', price: 30, text: 'Start with 10 more soldiers' },
  { id: 'guard',    name: 'Royal guard',  icon: '🛡️', price: 15, text: 'Safe for 10 seconds instead of 4' },
  { id: 'card',     name: 'Head start',   icon: '🃏', price: 35, text: 'Begin with an upgrade card' },
  { id: 'xp',       name: 'Wise king',    icon: '📖', price: 40, text: 'Earn 50% more XP towards your level' },
];
export const BUFF_MAX = 20;

/** Daily gift: small, and a little bigger each day you come back. */
export const GIFTS = [5, 7, 9, 12, 14, 17, 20];

const int = (v, lo, hi) => (Number.isInteger(v) ? Math.max(lo, Math.min(hi, v)) : lo);

/** Turn whatever a browser claims to own into something safe to use. */
export function cleanKit(raw) {
  const up = Array.isArray(raw?.up) ? raw.up : [];
  const skin = int(raw?.skin, 0, SKINS.length - 1);
  return {
    skin: SKINS[skin].paid ? 0 : skin,      // nobody can have bought one yet, so it's a false claim
    level: int(raw?.level, 1, MAX_LEVEL),
    up: Object.fromEntries(UPGRADES.map((u, i) => [u.id, int(up[i], 0, UPGRADE_MAX)])),
  };
}

// ── A player's record, and everything that may be done with it ───────────────

const count = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** A record that is safe to use, whatever was stored. `day` counts whole days. */
export function cleanRecord(p) {
  const owned = Array.isArray(p?.owned) ? p.owned.filter((i) => SKINS[i] && !SKINS[i].paid) : [];
  const r = {
    xp: count(p?.xp), coins: count(p?.coins), best: count(p?.best), lives: count(p?.lives),
    owned: [...new Set([0, ...owned])], skin: 0,
    up: UPGRADES.map((_, i) => Math.min(UPGRADE_MAX, count(p?.up?.[i]))),
    buffs: BUFFS.map((_, i) => Math.min(BUFF_MAX, count(p?.buffs?.[i]))),
    giftDay: count(p?.giftDay), streak: Math.min(GIFTS.length, count(p?.streak)), gifts: count(p?.gifts),
  };
  if (r.owned.includes(p?.skin)) r.skin = p.skin;
  return r;
}

export function skinState(p, i) {
  if (!SKINS[i]) return 'none';
  if (p.skin === i) return 'on';
  if (p.owned.includes(i)) return 'owned';
  if (SKINS[i].paid) return 'paid';
  if (levelOf(p.xp) < SKINS[i].level) return 'locked';
  return p.coins >= SKINS[i].price ? 'buy' : 'poor';
}

/**
 * Today's gift, or null if it has been taken. Coming back every day climbs to
 * the largest; each day missed holds you back a step instead of starting again
 * from nothing, so a busy weekend is no reason to give up.
 */
export function giftFor(p, day) {
  if (day <= p.giftDay) return null;
  const missed = p.giftDay ? day - p.giftDay - 1 : 0;
  const streak = Math.max(1, Math.min(GIFTS.length, p.streak + 1 - missed));
  return { streak, coins: GIFTS[streak - 1] };
}

/** Do one thing to a record. Returns false, changing nothing, if not allowed. */
export function act(p, what, i, day) {
  const pay = (price) => { if (!(p.coins >= price)) return false; p.coins -= price; return true; };
  switch (what) {
    case 'skin': {
      const st = skinState(p, i);
      if (st === 'buy') { if (!pay(SKINS[i].price)) return false; p.owned.push(i); } else if (st !== 'owned') return false;
      p.skin = i;
      return true;
    }
    case 'upgrade':
      if (!UPGRADES[i] || p.up[i] >= UPGRADE_MAX || !pay(upgradeCost(p.up[i]))) return false;
      p.up[i]++;
      return true;
    case 'buff':
      if (!BUFFS[i] || p.buffs[i] >= BUFF_MAX || !pay(BUFFS[i].price)) return false;
      p.buffs[i]++;
      return true;
    case 'gift': {
      const g = giftFor(p, day);
      if (!g) return false;
      p.giftDay = day; p.streak = g.streak; p.coins += g.coins; p.gifts += g.coins;
      return true;
    }
    default: return false;
  }
}

/** Use up one of each buff owned. Returns the ids now in force. */
export function useBuffs(p) {
  return BUFFS.filter((b, i) => p.buffs[i] > 0 && p.buffs[i]--).map((b) => b.id);
}
