/**
 * Everything that outlasts a single life: levels, skins and upgrades.
 *
 * It is saved in the player's own browser, so the server cannot know whether a
 * claim is honest. That is why every upgrade is SMALL and capped here: someone
 * who cheats gains no more than someone who has played a lot.
 */

/** Total XP needed to reach a level. Early levels come fast, later ones don't. */
export const xpForLevel = (level) => Math.round(250 * Math.max(0, level - 1) ** 1.7);
export const MAX_LEVEL = 99;
export function levelOf(xp) {
  let l = 1;
  while (l < MAX_LEVEL && xp >= xpForLevel(l + 1)) l++;
  return l;
}
const TITLES = [[1, 'Peasant'], [3, 'Squire'], [6, 'Knight'], [10, 'Baron'], [15, 'Count'], [21, 'Duke'], [28, 'Prince'], [36, 'King'], [50, 'Emperor']];
export const titleOf = (level) => TITLES.filter(([l]) => level >= l).at(-1)[1];

/** Skins change how your king and soldiers LOOK, never how strong they are. */
export const SKINS = [
  { id: 'royal',   name: 'Royal',     price: 0,    level: 1 },
  { id: 'viking',  name: 'Viking',    price: 150,  level: 2 },
  { id: 'chef',    name: 'Chef',      price: 250,  level: 3 },
  { id: 'pirate',  name: 'Pirate',    price: 400,  level: 4 },
  { id: 'wizard',  name: 'Wizard',    price: 600,  level: 6 },
  { id: 'knight',  name: 'Iron Helm', price: 900,  level: 8 },
  { id: 'ninja',   name: 'Ninja',     price: 1300, level: 10 },
  { id: 'pumpkin', name: 'Pumpkin',   price: 1800, level: 13 },
  { id: 'astro',   name: 'Astronaut', price: 2600, level: 16 },
  { id: 'gold',    name: 'Midas',     price: 5000, level: 20 },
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
  return {
    skin: int(raw?.skin, 0, SKINS.length - 1),
    level: int(raw?.level, 1, MAX_LEVEL),
    up: Object.fromEntries(UPGRADES.map((u, i) => [u.id, int(up[i], 0, UPGRADE_MAX)])),
  };
}
