import { act, cleanRecord, giftFor, GIFTS, levelOf, skinState, titleOf, xpForLevel } from '@basewar/army-sim';

/**
 * What you have earned: XP, coins, skins, upgrades, buffs.
 *
 * The SERVER keeps the real record and makes every change. This holds the copy
 * we show, plus the secret that proves which record is ours. Only a build made
 * without a server (for sites that want one file and no network) keeps the
 * record here instead, using exactly the same rules.
 */
const TOKEN = 'basewar.token', COPY = 'basewar.record', PREFS = 'basewar.prefs';
const read = (store, key) => { try { return JSON.parse(store.getItem(key)) ?? {}; } catch { return {}; } };
const thisDay = () => Math.floor(Date.now() / 86_400_000);

export class Profile {
  /** @param server "https://api..." or '' to keep everything in this browser. */
  constructor(store, server = '', ask = fetch.bind(globalThis)) {
    Object.assign(this, { store, server, ask });
    const p = { ...read(store, 'basewar.profile'), ...read(store, PREFS) };       // the first is where an older version kept these
    this.name = typeof p.name === 'string' ? p.name.slice(0, 16) : '';
    this.mode = p.mode; this.taught = !!p.taught; this.mute = !!p.mute;
    this.token = store.getItem(TOKEN) || '';
    this.google = null; this.ads = false; this.online = !server;
    this._take(read(store, COPY));
  }
  save() { const { name, mode, taught, mute } = this; this._put(PREFS, JSON.stringify({ name, mode, taught, mute })); }
  _put(key, v) { try { this.store.setItem(key, v); } catch { /* private browsing */ } }

  _take(me) {
    this.r = cleanRecord(me);
    this.signedIn = me?.signedIn ?? null;
    if (this.server) { this.gift = me?.gift ?? null; this.tomorrow = me?.tomorrow ?? GIFTS[1]; }
    this._local();
  }
  _local() {
    if (this.server) return;
    this.gift = giftFor(this.r, thisDay());
    this.tomorrow = GIFTS[Math.min(GIFTS.length, (this.gift?.streak ?? this.r.streak) + 1) - 1];
  }
  _keep(me) { this._take(me); this._put(COPY, JSON.stringify(me)); }

  // ── Talking to the server ──────────────────────────────────────────────────
  async _call(name, body = {}) {
    const res = await this.ask(`${this.server}/api/${name}`, {
      method: 'POST', signal: AbortSignal.timeout(4000), body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(this.token && { Authorization: 'Bearer ' + this.token }) },
    });
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    const d = await res.json();
    this.online = true;
    if (d.token) { this.token = d.token; this._put(TOKEN, d.token); }
    if (d.me) this._keep(d.me);
    return d;
  }
  _lost(err) { this.online = false; console.warn('[game] no record book:', err.message); return false; }

  /** On opening the page. */
  async open(from) {
    if (!this.server) return;
    try {
      const d = await this._call('start', { from });
      this.google = d.google; this.ads = d.ads;
      if (this.token && !d.me) this._blank();            // deleted, or unused for too long
      // Someone new gets their first gift offered before they have a record.
      if (!d.me) this.gift = { streak: 1, coins: GIFTS[0] };
    } catch (err) { this._lost(err); }
  }
  /** Make sure there is a record to save to. Nobody gets one just for looking. */
  async ensure() {
    if (!this.server || this.token) return true;
    try { await this._call('guest'); return true; } catch (err) { return this._lost(err); }
  }
  async refresh() { if (this.server && this.token) try { await this._call('me'); } catch (err) { this._lost(err); } }

  /** Buy, wear or collect something. True if it happened. */
  async do(what, i = 0) {
    if (!this.server) { const ok = act(this.r, what, i, thisDay()); if (ok) { this._local(); this._put(COPY, JSON.stringify(this.r)); } return ok; }
    try { return await this.ensure() && (await this._call('do', { what, i })).ok; } catch (err) { return this._lost(err); }
  }
  async double() { try { return (await this._call('double')).coins; } catch { return 0; } }
  /** Prove who you are with a note signed by Google or a game portal. */
  async signIn({ provider, credential }) { try { return await this._call('login', { provider, credential }); } catch (err) { console.warn('[game] sign-in failed:', err.message); return null; } }
  async signOut() { try { await this._call('logout'); } catch { /* forgetting the secret is enough */ } this._blank(); }
  async forget() { if (this.token) await this._call('forget'); this._blank(); }
  _blank() {
    this.token = ''; this._put(TOKEN, ''); this._put(COPY, '{}'); this._take({});
    if (this.server) this.gift = { streak: 1, coins: GIFTS[0] };
  }

  // ── What the page shows ────────────────────────────────────────────────────
  get xp() { return this.r.xp; }
  get coins() { return this.r.coins; }
  get level() { return levelOf(this.xp); }
  get title() { return titleOf(this.level); }
  /** How far through the current level, 0 to 1. */
  get progress() { const l = this.level, a = xpForLevel(l); return Math.min(1, (this.xp - a) / (xpForLevel(l + 1) - a)); }
  get toNext() { return Math.max(0, xpForLevel(this.level + 1) - this.xp); }
  kit() { return { skin: this.r.skin, level: this.level, up: this.r.up }; }
  skinState(i) { return skinState(this.r, i); }

  /** Show it at once; the server's own count arrives with the next refresh(). */
  earn(xp, coins) { this.r.xp += xp; this.r.coins += coins; if (!this.server) this._put(COPY, JSON.stringify(this.r)); }
  lifeOver(score) { this.r.lives++; this.r.best = Math.max(this.r.best, score); if (!this.server) this._put(COPY, JSON.stringify(this.r)); }
}
