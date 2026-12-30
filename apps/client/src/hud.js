import {
  CARDS, CARD_AT, CASTLES, CASTLE_EVERY, CASTLE_SENDS, CHARGE_CD, COIN, ISLAND_R, ROOM_CASTLE, ROOM_TEAM, TEAM_NAMES, WORLD, STORM_START,
} from '@basewar/army-sim';
import { css, TEAM_COLORS, TEAM_TEXT } from './colors.js';

const $ = (id) => document.getElementById(id);
const clock = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const small = (n) => (n >= 10000 ? (n / 1000).toFixed(1) + 'k' : String(n));
const node = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

/** Every readout that isn't part of the 3D picture. */
export class Hud {
  constructor({ onCard, onCharge }) {
    this.onCard = onCard;
    this.labels = new Map();
    this.offer = '';
    this.map = $('map').getContext('2d');
    this.said = {};
    $('charge').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); onCharge(); });
  }

  mode(m) { document.body.className = m; }
  /** Change text only when it differs: touching the page 60 times a second is slow. */
  set(id, text) { if (this.said[id] !== text) { this.said[id] = text; $(id).textContent = text; } }

  /** Is this spot under one of the panels? Names there would be unreadable. */
  _covered(x, y) {
    const now = performance.now();
    if (now - (this.panelsAt ?? -1e9) > 500) {
      this.panelsAt = now;
      this.panels = ['top', 'board', 'castles'].map((id) => $(id).getBoundingClientRect());
    }
    return this.panels.some((r) => x > r.left - 45 && x < r.right + 45 && y > r.top - 5 && y < r.bottom + 42);
  }

  // ── Names and numbers floating over armies and castles ────────────────────
  drawLabels(world, armies, view) {
    const live = new Set();
    for (const a of armies) {
      const p = view.toScreen(a.x, 84, a.y);
      if (!p.on || this._covered(p.x, p.y)) continue;
      live.add(a.id);
      let l = this.labels.get(a.id);
      if (!l) {
        const el = node('div', 'lab');
        el.innerHTML = '<span></span><b></b><i><u></u></i>';
        $('labels').append(el);
        this.labels.set(a.id, (l = { el, name: el.children[0], n: el.children[1], bar: el.children[2], hp: el.children[2].firstChild, was: '' }));
      }
      l.el.style.transform = `translate(${p.x | 0}px,${p.y | 0}px) translate(-50%,-100%)`;
      const key = `${a.name}|${a.n}|${Math.round(a.hp * 25)}|${a.bot}|${a.ally}|${a.level}`;
      if (key === l.was) continue;
      l.was = key;
      l.name.textContent = (a.bot ? '🤖 ' : `Lv ${a.level} `) + a.name;     // textContent: names are never HTML
      l.n.textContent = a.n;
      l.bar.style.visibility = a.hp < 0.995 ? 'visible' : 'hidden';
      l.hp.style.width = a.hp * 100 + '%';
      l.el.classList.toggle('low', a.hp < 0.4);
      l.el.classList.toggle('ally', a.ally);
    }
    if (!world.watching) CASTLES.forEach((c, i) => {
      const k = world.castles[i], p = view.toScreen(c.x, 175, c.y);
      if (!k || !p.on || this._covered(p.x, p.y)) return;
      const id = 'c' + i, mine = k.owner === world.mySide;
      live.add(id);
      let l = this.labels.get(id);
      if (!l) { const el = node('div', 'lab place'); $('labels').append(el); this.labels.set(id, (l = { el, was: '' })); }
      l.el.style.transform = `translate(${p.x | 0}px,${p.y | 0}px) translate(-50%,-100%)`;
      const taking = k.by >= 0 && k.prog > 0;
      const text = mine ? (taking ? 'Under attack!' : world.team >= 0 ? '🏰 Ours' : '🏰 Yours')
        : k.by === world.mySide && taking ? 'Capturing...'
        : k.owner < 0 ? 'Stand here to capture' : 'Stand here to steal it';
      if (text !== l.was) l.el.textContent = l.was = text;
    });
    for (const [id, l] of this.labels) if (!live.has(id)) { l.el.remove(); this.labels.delete(id); }
  }

  /** A short message that rises from a spot in the world. */
  float(view, x, h, y, text, color = '#fff') {
    const p = view.toScreen(x, h, y);
    if (!p.on || $('floats').childElementCount > 14) return;
    const d = node('div', 'float', text);
    d.style.cssText = `left:${p.x | 0}px;top:${p.y | 0}px;color:${color}`;
    $('floats').append(d);
    setTimeout(() => d.remove(), 1500);
  }

  // ── The rest ───────────────────────────────────────────────────────────────
  update(world, armies, game) {
    const me = armies.find((a) => a.mine), w = world.me, full = !!me && me.n >= w.room;
    if (me) { this.setIn('count', 0, String(me.n)); this.setIn('count', 1, full ? ` / ${w.room} FULL` : ` / ${w.room}`); }
    $('count').classList.toggle('full', full);
    const from = w.level ? CARD_AT[w.level - 1] : 0, to = CARD_AT[w.level] ?? from + 1;
    $('xp').firstElementChild.style.width = Math.max(0, Math.min(100, ((w.xp - from) / (to - from)) * 100)) + '%';
    const people = world.humans();
    this.set('status', !game?.online ? world.unsaved ? 'Offline: this game is not saved' : 'Offline: just you and bots'
      : `${people} real player${people === 1 ? '' : 's'} here · ${Math.round(game.ping)} ms`);
    const ready = world.cd <= 0;
    $('charge').classList.toggle('ready', ready);
    $('charge').style.setProperty('--p', `${(1 - world.cd / CHARGE_CD) * 100}%`);
    $('hurt').style.opacity = me && me.hp < 0.6 ? (0.6 - me.hp) * 1.2 : 0;
    this._cards(w.offer);
    this._round(world);
    this._castles(world);
  }
  setIn(id, i, text) { const k = id + i; if (this.said[k] !== text) { this.said[k] = text; $(id).children[i].textContent = text; } }

  _castles(world) {
    const held = world.castlesHeld(), team = world.team >= 0, every = ` every ${CASTLE_EVERY}s`;
    const key = `${held}|${team}`;
    if (this.said.castles === key) return;
    this.said.castles = key;
    const more = (team ? ROOM_TEAM : ROOM_CASTLE) * held;
    const lines = !held ? ['Capture one for soldiers, coins and a bigger army.']
      : team ? [`+${more} army room`, `+${held * COIN.hold / 2} 🪙${every}`, 'Points for the team']
      : [`+${more} army room`, `+${held * CASTLE_SENDS} soldiers${every}`, `+${held * COIN.hold} 🪙${every}`];
    $('castles').replaceChildren(node('b', '', `🏰 ${held} castle${held === 1 ? '' : 's'}`), ...lines.map((t) => node('div', '', t)));
  }

  _round(world) {
    const r = world.round, bits = [];
    if (world.mode === 'last') {
      if (r.phase === 'wait') bits.push([`Battle starts in ${Math.ceil(r.left)}`, 'hot']);
      else bits.push([`👑 ${r.alive} left`, '']);
      if (r.phase === 'play' && r.zone < ISLAND_R) bits.push(['Storm closing in', 'hot']);
    } else if (r.points.length) {
      r.points.forEach((p, i) => bits.push([String(p), i === world.team ? 'mine' : '', css(TEAM_COLORS[i])]));
      bits.push([r.phase === 'over' ? `Next round in ${Math.ceil(r.left)}` : r.left > 0 ? clock(r.left) : 'Next point wins!', '']);
    }
    const key = JSON.stringify(bits);
    if (this.said.round === key) return;
    this.said.round = key;
    $('round').replaceChildren(...bits.map(([t, c, bg]) => { const s = node('span', c, t); if (bg) s.style.background = bg; return s; }));
  }

  _cards(offer) {
    const key = offer.join();
    if (key === this.offer) return;
    this.offer = key;
    const box = $('cards');
    box.style.display = offer.length ? 'flex' : 'none';
    box.replaceChildren(...offer.map((c, i) => {
      const b = node('button');
      b.append(node('b', '', `${i + 1}. ${CARDS[c].name}`), node('span', '', CARDS[c].text));
      b.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.onCard(i); });
      return b;
    }));
  }

  drawBoard(world) {
    const at = world.board.findIndex((r) => r.id === world.myId);
    const line = (r, rank) => {
      const d = node('div'), who = world.roster[r.id];
      if (r.id === world.myId) d.className = 'me'; else if (rank > 5) d.className = 'far';
      const name = node('span', '', (who?.bot ? '🤖 ' : '') + (who?.name ?? ''));
      if (who?.team >= 0) name.style.color = TEAM_TEXT[who.team];
      d.append(node('span', '', rank), name, node('span', '', small(r.score)));
      return d;
    };
    $('board').replaceChildren(node('h2', '', 'Leaderboard · XP'), ...world.board.slice(0, 8).map((r, i) => line(r, i + 1)),
      ...(at >= 8 ? [line(world.board[at], at + 1)] : []));
    this._map(world);
  }

  _map(world) {
    const g = this.map, S = 280, k = S / WORLD, blink = performance.now() % 700 < 350;
    g.clearRect(0, 0, S, S);
    const disc = (r, c) => { g.fillStyle = c; g.beginPath(); g.arc(S / 2, S / 2, r * k, 0, 7); g.fill(); };
    disc(ISLAND_R, world.round.zone < ISLAND_R ? '#7a4fc0' : '#7fc458');
    if (world.round.zone < ISLAND_R) disc(world.round.zone, '#7fc458');
    CASTLES.forEach((c, i) => {
      const o = world.castles[i] ?? { owner: -1 };
      const alarm = o.owner === world.mySide && o.by >= 0 && o.prog > 0 && blink;
      g.fillStyle = alarm ? '#ff2a1a' : o.owner >= 0 ? css(world.sideColor(o.owner)) : '#fff';
      g.fillRect(c.x * k - 7, c.y * k - 7, 14, 14);
    });
    world.board.forEach((r, i) => {
      const mine = r.id === world.myId;
      g.fillStyle = css(world.color(r.id));
      g.beginPath(); g.arc(r.mx * S, r.my * S, mine ? 8 : 3 + Math.sqrt(r.n) * 0.4, 0, 7); g.fill();
      if (mine || i === 0) { g.lineWidth = 3; g.strokeStyle = mine ? '#fff' : '#ffc928'; g.stroke(); }
    });
  }

  /** The one place for messages: plain white lines at the left, two at most. */
  say(text, ms = 5000) {
    const box = $('feed'), d = node('div', '', text);
    for (const old of [...box.children]) if (old.textContent === text) old.remove();
    box.append(d);
    while (box.childElementCount > 2) box.firstChild.remove();
    setTimeout(() => d.remove(), ms);
  }

  hint(text) { if (text) $('hint').textContent = text; $('hint').style.opacity = text ? 1 : 0; }

  /** The screen after a life: what happened, and what it earned you. */
  death({ title, stats, xp, coins, profile, levelUp, again }) {
    $('killer').textContent = title;
    $('stats').replaceChildren(...stats.map(([v, l]) => { const d = node('div'); d.append(node('b', '', v), l); return d; }));
    $('earned').classList.toggle('up', levelUp);
    $('earnlevel').textContent = levelUp ? `LEVEL UP! You are level ${profile.level}` : `Level ${profile.level} ${profile.title}`;
    $('earntext').textContent = `+${Math.round(xp).toLocaleString()} XP · +${coins} 🪙`;
    $('earned').querySelector('u').style.width = profile.progress * 100 + '%';
    $('again').textContent = again;
  }
}
export { clock, TEAM_NAMES, STORM_START };
