import { SKINS, UPGRADES, UPGRADE_MAX, upgradeCost, levelOf, xpForLevel, titleOf } from '@basewar/army-sim';

/**
 * What you have earned: XP, coins, skins, upgrades. Kept in this browser, so
 * no account is needed (and clearing the browser's data clears it too).
 * `store` is localStorage here, or the portal's own saving system there.
 */
const KEY = 'basewar.profile';
const num = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

export class Profile {
  constructor(store) {
    this.store = store;
    let p = {};
    try { p = JSON.parse(store.getItem(KEY)) ?? {}; } catch { /* first visit, or damaged: start fresh */ }
    this.xp = num(p.xp); this.coins = num(p.coins); this.best = num(p.best); this.lives = num(p.lives);
    this.owned = new Set([0, ...(Array.isArray(p.owned) ? p.owned.filter((i) => SKINS[i] && !SKINS[i].paid) : [])]);
    this.skin = this.owned.has(p.skin) ? p.skin : 0;
    this.up = UPGRADES.map((_, i) => Math.min(UPGRADE_MAX, num(p.up?.[i])));
    this.name = typeof p.name === 'string' ? p.name.slice(0, 16) : '';
    this.mode = p.mode; this.taught = !!p.taught;
    this.giftDay = p.giftDay ?? ''; this.streak = num(p.streak);
  }
  save() {
    const { xp, coins, best, lives, skin, up, name, mode, taught, giftDay, streak } = this;
    try { this.store.setItem(KEY, JSON.stringify({ xp, coins, best, lives, skin, up, name, mode, taught, giftDay, streak, owned: [...this.owned] })); } catch { /* private browsing */ }
  }

  get level() { return levelOf(this.xp); }
  get title() { return titleOf(this.level); }
  /** How far through the current level, 0 to 1. */
  get progress() { const l = this.level, a = xpForLevel(l); return Math.min(1, (this.xp - a) / (xpForLevel(l + 1) - a)); }
  get toNext() { return Math.max(0, xpForLevel(this.level + 1) - this.xp); }
  /** What the server is told. It caps everything in it. */
  kit() { return { skin: this.skin, level: this.level, up: this.up }; }

  earn(xp, coins) { this.xp += num(xp); this.coins += num(coins); }

  skinState(i) {
    if (this.skin === i) return 'on';
    if (this.owned.has(i)) return 'owned';
    if (SKINS[i].paid) return 'paid';
    if (this.level < SKINS[i].level) return 'locked';
    return this.coins >= SKINS[i].price ? 'buy' : 'poor';
  }
  takeSkin(i) {
    const st = this.skinState(i);
    if (st === 'buy') { this.coins -= SKINS[i].price; this.owned.add(i); } else if (st !== 'owned') return false;
    this.skin = i; this.save();
    return true;
  }
  upgrade(i) {
    const cost = upgradeCost(this.up[i]);
    if (this.up[i] >= UPGRADE_MAX || this.coins < cost) return false;
    this.coins -= cost; this.up[i]++; this.save();
    return true;
  }

  // ── A small present each day, larger for coming back several days running ──
  gift(today = new Date()) {
    const day = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    if (this.giftDay === day(today)) return null;
    const y = new Date(today); y.setDate(y.getDate() - 1);
    const streak = this.giftDay === day(y) ? this.streak + 1 : 1;
    return { day: day(today), streak, coins: 30 + 10 * Math.min(7, streak) };
  }
  takeGift(today) {
    const g = this.gift(today);
    if (!g) return 0;
    this.giftDay = g.day; this.streak = g.streak; this.coins += g.coins; this.save();
    return g.coins;
  }
}
