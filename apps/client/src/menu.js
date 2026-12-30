import { SKINS, UPGRADES, UPGRADE_MAX, upgradeCost, MODES } from '@basewar/army-sim';
import { skinPictures } from './skins.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

/** The first screen: who you are, how you want to play, and the shop. */
export class Menu {
  constructor(profile, { onPlay, onChange }) {
    this.p = profile;
    this.onChange = onChange;
    this.pictures = null;
    this.teams = profile.mode === 'team4' ? 4 : 2;
    $('name').value = profile.name;
    this.pick(Object.hasOwn(MODES, profile.mode ?? '') ? profile.mode : 'endless');

    for (const b of document.querySelectorAll('.mode')) b.addEventListener('click', () => this.pick(b.dataset.mode === 'team' ? 'team' + this.teams : b.dataset.mode));
    for (const b of document.querySelectorAll('#teams button')) b.addEventListener('click', () => { this.teams = +b.dataset.n; this.pick('team' + this.teams); });
    $('play').addEventListener('click', onPlay);
    $('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') onPlay(); });
    $('shopbtn').addEventListener('click', () => this.shop(true));
    $('shopclose').addEventListener('click', () => this.shop(false));
    $('shop').addEventListener('click', (e) => { if (e.target === $('shop')) this.shop(false); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape') this.shop(false); });
    for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => { this.tab = b.dataset.tab; this.drawShop(); });
    $('gift').addEventListener('click', () => { if (this.p.takeGift()) this.draw(); });
    this.tab = 'skins';
    this.draw();
  }

  pick(mode) {
    this.mode = mode;
    this.p.mode = mode;
    for (const b of document.querySelectorAll('.mode')) b.setAttribute('aria-pressed', mode.startsWith(b.dataset.mode));
    for (const b of document.querySelectorAll('#teams button')) b.setAttribute('aria-pressed', +b.dataset.n === this.teams);
  }

  draw() {
    const p = this.p;
    $('level').textContent = p.level;
    $('title').textContent = p.title;
    $('levelbar').firstElementChild.style.width = p.progress * 100 + '%';
    $('tonext').textContent = `${p.toNext.toLocaleString()} XP to level ${p.level + 1}`;
    for (const c of document.querySelectorAll('.coins')) c.textContent = '🪙 ' + p.coins.toLocaleString();
    const g = p.gift();
    $('gift').hidden = !g;
    if (g) $('gift').textContent = `🎁 Daily gift: +${g.coins} coins${g.streak > 1 ? ` · day ${g.streak}` : ''}`;
    // A dot on the shop when something new can be bought.
    const can = SKINS.some((_, i) => p.skinState(i) === 'buy') || p.up.some((u) => u < UPGRADE_MAX && p.coins >= upgradeCost(u));
    $('shopbtn').classList.toggle('dot', can);
  }

  shop(open) {
    $('shop').hidden = !open;
    if (open) { this.pictures ??= skinPictures(); this.drawShop(); $('shopclose').focus(); }
  }

  drawShop() {
    const p = this.p, box = $('goods');
    for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-pressed', b.dataset.tab === this.tab);
    const done = (ok) => { if (ok) { this.draw(); this.drawShop(); this.onChange(); } };
    box.className = this.tab;
    if (this.tab === 'skins') {
      // The ones you can earn first, then the premium ones.
      const order = SKINS.map((_, i) => i).sort((a, b) => !!SKINS[a].paid - !!SKINS[b].paid || a - b);
      box.replaceChildren(...order.map((i) => {
        const s = SKINS[i], price = `🪙 ${s.price?.toLocaleString()}`;
        const st = p.skinState(i), b = el('button', 'good ' + st), img = el('img');
        img.src = this.pictures[i]; img.alt = '';
        b.append(img, el('b', '', s.name), el('span', '', { on: 'Wearing', owned: 'Wear', locked: `🔒 Level ${s.level}`, buy: price, poor: price, paid: '💎 Coming soon' }[st]));
        b.disabled = st === 'on' || st === 'locked' || st === 'poor' || st === 'paid';
        b.addEventListener('click', () => done(p.takeSkin(i)));
        return b;
      }));
    } else {
      box.replaceChildren(...UPGRADES.map((u, i) => {
        const have = p.up[i], full = have >= UPGRADE_MAX, cost = upgradeCost(have), b = el('button', 'good');
        const text = el('div');
        text.append(el('small', '', u.who), el('b', '', u.name), el('span', '', u.text));
        b.append(text, el('i', '', '●'.repeat(have) + '○'.repeat(UPGRADE_MAX - have)), el('em', '', full ? 'MAX' : `🪙 ${cost}`));
        b.disabled = full || p.coins < cost;
        b.addEventListener('click', () => done(p.upgrade(i)));
        return b;
      }));
    }
  }
}
