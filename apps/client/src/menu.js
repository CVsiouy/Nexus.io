import { BUFFS, BUFF_MAX, MODES, SKINS, UPGRADES, UPGRADE_MAX, upgradeCost } from '@basewar/army-sim';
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
    $('gift').addEventListener('click', async () => { $('gift').disabled = true; const ok = await this.p.do('gift'); $('gift').disabled = false; if (ok) onChange('coin'); this.draw(); });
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
    const g = p.gift;
    $('gift').hidden = !g;
    if (g) $('gift').textContent = `🎁 Daily gift: +${g.coins} coins${g.streak > 1 ? ` · day ${g.streak}` : ''}`;
    $('tomorrow').hidden = !!g || !p.r.giftDay && !p.token;
    $('tomorrow').textContent = `🎁 Come back tomorrow for +${p.tomorrow} coins`;
    // A dot on the shop when something new can be bought.
    const can = SKINS.some((_, i) => p.skinState(i) === 'buy') || p.r.up.some((u) => u < UPGRADE_MAX && p.coins >= upgradeCost(u));
    $('shopbtn').classList.toggle('dot', can);
  }

  shop(open) {
    $('shop').hidden = !open;
    if (open) { this.pictures ??= skinPictures(); this.drawShop(); $('shopclose').focus(); }
  }

  drawShop() {
    const p = this.p, box = $('goods');
    for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-pressed', b.dataset.tab === this.tab);
    const buy = async (what, i) => {
      if (this.buying) return;                     // a double click must not buy two
      this.buying = true;
      const ok = await p.do(what, i);
      this.buying = false;
      if (ok) this.onChange('coin');
      this.draw(); this.drawShop();
    };
    box.className = this.tab;
    $('shopnote').textContent = !p.online ? 'The shop needs the game server, which can\'t be reached right now.'
      : { skins: 'Earn coins by holding castles and toppling kings. Skins only change your look.',
        upgrades: 'Upgrades are kept for ever.', buffs: 'One of each buff you own is used at the start of your next life.' }[this.tab];
    if (this.tab === 'skins') {
      // The ones you can earn first, then the premium ones.
      const order = SKINS.map((_, i) => i).sort((a, b) => !!SKINS[a].paid - !!SKINS[b].paid || a - b);
      box.replaceChildren(...order.map((i) => {
        const s = SKINS[i], price = `🪙 ${s.price?.toLocaleString()}`;
        const st = p.skinState(i), b = el('button', 'good ' + st), img = el('img');
        img.src = this.pictures[i]; img.alt = '';
        b.append(img, el('b', '', s.name), el('span', '', { on: 'Wearing', owned: 'Wear', locked: `🔒 Level ${s.level}`, buy: price, poor: price, paid: '💎 Coming soon' }[st]));
        b.disabled = !p.online || st === 'on' || st === 'locked' || st === 'poor' || st === 'paid';
        b.addEventListener('click', () => buy('skin', i));
        return b;
      }));
    } else if (this.tab === 'upgrades') {
      box.replaceChildren(...UPGRADES.map((u, i) => {
        const have = p.r.up[i], full = have >= UPGRADE_MAX, cost = upgradeCost(have), b = el('button', 'good');
        const text = el('div');
        text.append(el('small', '', u.who), el('b', '', u.name), el('span', '', u.text));
        b.append(text, el('i', '', '●'.repeat(have) + '○'.repeat(UPGRADE_MAX - have)), el('em', '', full ? 'MAX' : `🪙 ${cost}`));
        b.disabled = !p.online || full || p.coins < cost;
        b.addEventListener('click', () => buy('upgrade', i));
        return b;
      }));
    } else {
      box.replaceChildren(...BUFFS.map((f, i) => {
        const have = p.r.buffs[i], full = have >= BUFF_MAX, b = el('button', 'good'), text = el('div');
        text.append(el('small', '', 'For one life'), el('b', '', `${f.icon} ${f.name}`), el('span', '', f.text));
        b.append(text, el('i', '', have ? `× ${have}` : ''), el('em', '', full ? 'MAX' : `🪙 ${f.price}`));
        b.disabled = !p.online || full || p.coins < f.price;
        b.addEventListener('click', () => buy('buff', i));
        return b;
      }));
    }
  }
}
