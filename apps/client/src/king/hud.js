import { CARDS, CARD_AT, CASTLES, WORLD, ISLAND_R } from '@basewar/army-sim';
import { armyColor } from './view.js';

const $ = (id) => document.getElementById(id);
const css = (id, mine) => '#' + armyColor(id, mine).toString(16).padStart(6, '0');

/** Every readout that isn't part of the 3D picture. */
export class Hud {
  constructor({ onCard, onCharge }) {
    this.onCard = onCard;
    this.labels = new Map();
    this.offer = '';
    this.map = $('map').getContext('2d');
    $('charge').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); onCharge(); });
  }

  mode(m) { document.body.className = m; }

  // ── Names and numbers floating over each army ──────────────────────────────
  drawLabels(armies, view) {
    const live = new Set();
    for (const a of armies) {
      const p = view.toScreen(a.x, 78, a.y);
      if (!p.on) continue;
      live.add(a.id);
      let l = this.labels.get(a.id);
      if (!l) {
        const el = document.createElement('div');
        el.className = 'lab';
        el.innerHTML = '<span></span><b></b><i><u></u></i>';
        $('labels').append(el);
        this.labels.set(a.id, (l = { el, name: el.children[0], n: el.children[1], bar: el.children[2], hp: el.children[2].firstChild, was: '' }));
      }
      l.el.style.transform = `translate(${p.x | 0}px,${p.y | 0}px) translate(-50%,-100%)`;
      const key = `${a.name}|${a.n}|${Math.round(a.hp * 25)}|${a.bot}`;
      if (key === l.was) continue;
      l.was = key;
      l.name.textContent = (a.bot ? '🤖 ' : '') + a.name;     // textContent: names are never HTML
      l.n.textContent = a.n;
      l.bar.style.visibility = a.hp < 0.995 ? 'visible' : 'hidden';
      l.hp.style.width = a.hp * 100 + '%';
      l.el.classList.toggle('low', a.hp < 0.4);
    }
    for (const [id, l] of this.labels) if (!live.has(id)) { l.el.remove(); this.labels.delete(id); }
  }

  // ── The rest ───────────────────────────────────────────────────────────────
  update(world, armies, game) {
    const me = armies.find((a) => a.mine);
    if (me) $('count').textContent = me.n;
    const lv = world.me.level, from = lv ? CARD_AT[lv - 1] : 0, to = CARD_AT[lv] ?? from + 1;
    $('xp').firstElementChild.style.width = Math.max(0, Math.min(100, ((world.me.xp - from) / (to - from)) * 100)) + '%';
    const people = world.humans();
    $('status').textContent = !game?.online ? 'Offline: just you and bots'
      : `${people} real player${people === 1 ? '' : 's'} here · ${Math.round(game.ping)} ms`;
    const ready = world.me.chargeCd <= 0.05;
    $('charge').classList.toggle('ready', ready);
    $('charge').style.setProperty('--p', `${(1 - world.me.chargeCd / 3.5) * 100}%`);
    $('hurt').style.opacity = me && me.hp < 0.6 ? (0.6 - me.hp) * 1.2 : 0;
    this._cards(world.me.offer);
  }

  _cards(offer) {
    const key = offer.join();
    if (key === this.offer) return;
    this.offer = key;
    const box = $('cards');
    box.style.display = offer.length ? 'flex' : 'none';
    box.replaceChildren(...offer.map((c, i) => {
      const b = document.createElement('button');
      b.innerHTML = `<b>${i + 1}. ${CARDS[c].name}</b><span>${CARDS[c].text}</span>`;
      b.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.onCard(i); });
      return b;
    }));
  }

  drawBoard(world) {
    const rows = world.board.slice(0, 8);
    const at = world.board.findIndex((r) => r.id === world.myId);
    const el = $('board');
    const line = (r, rank) => {
      const d = document.createElement('div'), who = world.roster[r.id];
      if (r.id === world.myId) d.className = 'me'; else if (rank > 5) d.className = 'far';
      for (const t of [rank, (who?.bot ? '🤖 ' : '') + (who?.name ?? ''), r.n]) {
        const s = document.createElement('span'); s.textContent = t; d.append(s);
      }
      return d;
    };
    const h = document.createElement('h2'); h.textContent = 'Biggest armies';
    el.replaceChildren(h, ...rows.map((r, i) => line(r, i + 1)), ...(at >= 8 ? [line(world.board[at], at + 1)] : []));
    this._map(world);
  }

  _map(world) {
    const g = this.map, S = 280, k = S / WORLD;
    g.clearRect(0, 0, S, S);
    g.fillStyle = '#7fc458'; g.beginPath(); g.arc(S / 2, S / 2, ISLAND_R * k, 0, 7); g.fill();
    CASTLES.forEach((c, i) => {
      const o = world.castles[i]?.owner ?? -1;
      g.fillStyle = o >= 0 ? css(o, o === world.myId) : '#fff';
      g.fillRect(c.x * k - 7, c.y * k - 7, 14, 14);
    });
    world.board.forEach((r, i) => {
      const mine = r.id === world.myId;
      g.fillStyle = css(r.id, mine);
      g.beginPath(); g.arc(r.mx * S, r.my * S, mine ? 8 : 3 + Math.sqrt(r.n) * 0.4, 0, 7); g.fill();
      if (mine || i === 0) { g.lineWidth = 3; g.strokeStyle = mine ? '#fff' : '#ffc928'; g.stroke(); }
    });
  }

  feed(text) {
    const d = document.createElement('div'); d.textContent = text;
    $('feed').append(d);
    while ($('feed').childElementCount > 4) $('feed').firstChild.remove();
    setTimeout(() => d.remove(), 6000);
  }

  hint(text) { $('hint').textContent = text || $('hint').textContent; $('hint').style.opacity = text ? 1 : 0; }

  death(title, stats) {
    $('killer').textContent = title;
    $('stats').replaceChildren(...stats.map(([v, l]) => {
      const d = document.createElement('div'), b = document.createElement('b');
      b.textContent = v; d.append(b, l);
      return d;
    }));
  }
}
