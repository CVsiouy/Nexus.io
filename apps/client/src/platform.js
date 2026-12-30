/**
 * Where the game is running, and what that place offers: ads, saving, invites.
 *
 *   (nothing)    our own site: no ads until an ad company has approved it
 *   crazygames   built with VITE_PLATFORM=crazygames
 *   ads=test     development only: pretend ads, to see where they would go
 *
 * The rest of the game only uses the methods below, so adding another ad
 * company later means adding one more entry here and nothing else.
 */
const MIDGAME_GAP = 180_000;           // never more often than every 3 minutes

const memory = new Map();
const safeStore = {
  getItem: (k) => { try { return localStorage.getItem(k); } catch { return memory.get(k) ?? null; } },
  setItem: (k, v) => { try { localStorage.setItem(k, v); } catch { memory.set(k, v); } },
};

class Platform {
  ads = false;
  store = safeStore;
  lastAd = Date.now();                 // so nobody meets an ad in their first minutes
  busy = false;
  /** Does the portal sign people in itself? Then our own ways must stay hidden. */
  signsIn = false;
  /** Already signed in there: a signed note to prove it. Or null. */
  async signedIn() { return null; }
  async askSignIn() { return null; }
  /** Told true when the game must be silent, false when it may be heard again. */
  onQuiet = () => {};
  async init() {}
  /** Fighting has begun / stopped. Portals use this to know when to stay quiet. */
  start() {} stop() {}
  banner() {} noBanner() {}
  async show() { return false; }

  /** A full-screen ad at a natural break. Resolves when play can go on. */
  async midgame() {
    if (!this.ads || this.busy || Date.now() - this.lastAd < MIDGAME_GAP) return;
    if (await this._run('midgame')) this.lastAd = Date.now();
  }
  /** An ad the player asked for. True only if it was watched to the end. */
  async rewarded() {
    if (!this.ads || this.busy) return false;
    const seen = await this._run('rewarded');
    if (seen) this.lastAd = Date.now();
    return seen;
  }
  async _run(kind) {
    this.busy = true; this._quiet();
    try { return await this.show(kind); } catch { return false; } finally { this.busy = false; this._quiet(); }
  }

  _quiet() { this.onQuiet(this.busy || !!this.muted); }

  invite(params) { const u = new URL(location.href); u.search = new URLSearchParams(params); u.hash = ''; return u.href; }
  invited() { return Object.fromEntries(new URLSearchParams(location.search)); }
}

class CrazyGames extends Platform {
  async init() {
    await new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
      s.onload = ok; s.onerror = () => no(new Error('portal kit blocked'));
      document.head.append(s);
      setTimeout(() => no(new Error('portal kit slow')), 5000);
    });
    this.sdk = window.CrazyGames.SDK;
    await this.sdk.init();
    if (this.sdk.environment === 'disabled') return;
    this.ads = true;
    this.store = this.sdk.data;
    this.signsIn = !!this.sdk.user?.isUserAccountAvailable;
    // Signing in or out over there changes whose game this is.
    if (this.signsIn) this._try((k) => k.user.addAuthListener(() => location.reload()));
    const heed = (s) => { this.muted = !!s?.muteAudio; this._quiet(); };
    this._try((k) => { heed(k.game.settings); k.game.addSettingsChangeListener(heed); });
  }
  async signedIn() {
    if (!this.signsIn) return null;
    try {
      if (!await this.sdk.user.getUser()) return null;
      return { provider: 'crazygames', credential: await this.sdk.user.getUserToken({ signingKeyType: 'IN_GAME_AUTH' }) };
    } catch { return undefined; }           // couldn't tell: not the same as signed out
  }
  async askSignIn() { try { await this.sdk.user.showAuthPrompt(); return await this.signedIn(); } catch { return null; } }
  /** Ask the portal for something we can live without: it may refuse now or later. */
  _try(f) { try { Promise.resolve(f(this.sdk)).catch(() => {}); } catch { /* not vital */ } }
  start() { this._try((k) => k?.game.gameplayStart()); }
  stop() { this._try((k) => k?.game.gameplayStop()); }
  show(kind) {
    return new Promise((done) => this.sdk.ad.requestAd(kind, {
      adStarted() {}, adFinished: () => done(true), adError: () => done(false),   // includes ad blockers
    }));
  }
  banner(el) {
    if (!this.ads) return;
    el.classList.add('on');              // the portal measures the slot before filling it
    this._try((k) => k.banner.requestResponsiveBanner(el.id));
  }
  noBanner() { if (this.ads) this._try((k) => k.banner.clearAllBanners()); }
  invite(params) { return this.sdk?.game.inviteLink(params) ?? super.invite(params); }
  invited() { return this.sdk?.game.inviteParams ?? super.invited(); }
}

class PretendAds extends Platform {
  ads = true;
  show(kind) {
    return new Promise((done) => {
      const d = document.createElement('div');
      d.className = 'fakead';
      let left = 3;
      const say = () => { d.textContent = `PRETEND ${kind.toUpperCase()} AD · ${left}`; };
      say(); document.body.append(d);
      const t = setInterval(() => { if (--left > 0) return say(); clearInterval(t); d.remove(); done(true); }, 1000);
    });
  }
  banner(el) { el.textContent = 'Pretend banner ad'; el.classList.add('on', 'fakebanner'); }
  noBanner() { document.getElementById('adslot').textContent = ''; }
}

export async function openPlatform() {
  let p = new Platform();
  if (import.meta.env.VITE_PLATFORM === 'crazygames') p = new CrazyGames();
  else if (import.meta.env.DEV && new URLSearchParams(location.search).get('ads') === 'test') p = new PretendAds();
  // A portal that fails to load must never stop anyone playing.
  try { await p.init(); } catch (err) { console.warn('[game] no portal:', err.message); }
  return p;
}
