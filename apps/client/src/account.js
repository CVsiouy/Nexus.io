/**
 * The "your account" window: what is saved where, signing in, signing out, and
 * deleting everything. Google's button is only fetched when this is opened, so
 * people who never sign in never talk to Google.
 */
const $ = (id) => document.getElementById(id);
const GSI = 'https://accounts.google.com/gsi/client';
// Google only signs people in on addresses we registered with it.
const ours = /(^|\.)basewar\.io$|^localhost$/.test(location.hostname);

let loading = null;
const loadGoogle = () => (loading ??= new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = GSI; s.async = true; s.onload = () => ok(window.google.accounts.id); s.onerror = () => { loading = null; no(new Error('blocked')); };
  document.head.append(s);
}));

export class AccountWindow {
  constructor(profile, portal, onChange) {
    Object.assign(this, { p: profile, portal, onChange });
    $('who').addEventListener('click', () => this.open(true));
    $('signin').addEventListener('click', () => this.open(true));
    $('savehint').addEventListener('click', () => this.open(true));
    $('accclose').addEventListener('click', () => this.open(false));
    $('account').addEventListener('click', (e) => { if (e.target === $('account')) this.open(false); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape') this.open(false); });
    $('signout').addEventListener('click', async () => { await this.p.signOut(); this._done(); });
    $('forget').addEventListener('click', () => this._forget());
    $('portalin').addEventListener('click', async () => this._with(await this.portal.askSignIn()));
  }
  /** Is there any way to sign in from here? */
  get possible() { return this.portal.signsIn || (!!this.p.google && ours); }

  open(on) {
    $('account').hidden = !on;
    this.sure = false;
    if (on) { this.draw(); $('accclose').focus(); }
  }
  _done(text = '') { this.onChange(); if (!$('account').hidden) this.draw(text); }

  draw(text = '') {
    const p = this.p, member = !!p.signedIn;
    $('acctitle').textContent = member ? 'Your progress is safe' : 'Playing as a guest';
    $('acctext').textContent = text || (!p.server ? 'Your progress is saved in this browser.'
      : member ? `Saved to your ${p.signedIn === 'google' ? 'Google' : 'CrazyGames'} sign-in. Sign in on any device to carry on.`
      : `Your level, coins and skins are saved for this browser only. Clear it, or change device, and they are gone.${this.possible ? ' Sign in to keep them.' : ''}`);
    $('accin').hidden = member || !this.possible;
    $('portalin').hidden = !this.portal.signsIn;
    $('googlein').hidden = this.portal.signsIn;
    $('signout').hidden = !member || this.portal.signsIn;
    $('forget').hidden = !p.token;
    $('forget').textContent = 'Delete my data';
    if (!$('accin').hidden && !this.portal.signsIn) this._google();
  }

  async _google() {
    try {
      const g = await loadGoogle();
      if (!this.ready) {
        this.ready = true;
        g.initialize({ client_id: this.p.google, callback: ({ credential }) => this._with({ provider: 'google', credential }), auto_select: false });
      }
      g.renderButton($('googlein'), { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'continue_with', width: 260 });
    } catch { $('acctext').textContent = 'Google could not be reached. An ad blocker, or a browser inside another app, can cause this: try Chrome or Safari.'; }
  }

  async _with(proof) {
    if (!proof) return;
    const d = await this.p.signIn(proof);
    this._done(d ? '' : 'That did not work. Please try again.');
  }

  /** Two presses: there is no way back. */
  async _forget() {
    if (!this.sure) { this.sure = true; $('forget').textContent = 'Really delete everything? Press again'; return; }
    try { await this.p.forget(); this._done('Everything we had about you has been deleted.'); } catch { this._done('The server could not be reached, so nothing was deleted. Please try again.'); }
  }
}
