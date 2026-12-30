/**
 * Everything that outlasts a single life: levels, skins and upgrades.
 *
 * It is saved in the player's own browser, so the server cannot know whether a
 * claim is honest. That is why every upgrade is SMALL and capped here: someone
 * who cheats gains no more than someone who has played a lot.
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
export const upgradeCost = (have) => Math.round(80 * (have + 1) ** 1.6 / 10) * 10;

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
