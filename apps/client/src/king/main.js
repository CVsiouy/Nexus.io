import { View } from './view.js';
import { World } from './world.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { LocalGame, OnlineGame } from './net.js';

const SERVER = import.meta.env.VITE_SERVER_URL || (import.meta.env.DEV ? 'ws://localhost:2567' : '');
const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private browsing */ } },
};

const view = new View($('game'));
const world = new World();
const hud = new Hud({ onCard: pick, onCharge: charge });
const input = new Input($('game'), { onCard: pick, onCharge: charge });
let game = null, playing = false, waiting = false, name = '';

const handlers = {
  welcome(w) { world.welcome(w); },
  roster(list) { world.mergeRoster(list); },
  snapshot(s) {
    world.snapshot(s, game?.ping ?? 0);
    if (s.board) hud.drawBoard(world);
    if (!playing || world.watching) return;
    if (s.me.alive && waiting) { waiting = false; hud.mode('playing'); input.enabled = true; }
  },
  events(list) { for (const e of list) onEvent(e); },
  /** The server went away, most likely for an update. Carry on by ourselves,
   *  then try to get back in: nobody should be stuck on a frozen screen. */
  lost() {
    game = null;
    if (!playing) return;
    hud.hint('Reconnecting...');
    setTimeout(() => enter().then(() => hud.hint('')), 1200);
  },
};

function onEvent(e) {
  const who = (id) => (id === world.myId && !world.watching ? 'You' : world.roster[id]?.name ?? '?');
  if (e.t === 'hit') {
    view.puff(e.x, 24, e.y, 0xffc928, 10, 130);
    if (e.id === world.myId || e.by === world.myId) view.shake(0.8);
  }
  if (e.t === 'castle' && e.id === world.myId && playing) hud.feed('🏰 You took a castle');
  if (e.t !== 'death') return;
  view.puff(e.x, 20, e.y, 0xffffff, 26, 190);
  const mine = playing && !world.watching;
  if (e.n >= 60 || (mine && (e.by === world.myId || e.id === world.myId))) {
    hud.feed(e.by >= 0 ? `👑 ${who(e.by)} toppled ${who(e.id)} (${e.n})` : `${who(e.id)} fell`);
  }
  if (mine && e.by === world.myId) view.shake(0.9);
  if (!mine || e.id !== world.myId) return;
  const best = Math.max(e.peak, +(store.get('king.best') || 0));
  store.set('king.best', best);
  hud.death(e.by >= 0 ? `Toppled by ${who(e.by)}` : 'Your king has fallen',
    [[e.peak, 'biggest army'], [e.kills, 'kings toppled'], [`${Math.floor(e.lived / 60)}:${String(e.lived % 60).padStart(2, '0')}`, 'survived'], [best, 'your best']]);
  waiting = true;
  input.enabled = false;
  $('again').disabled = true;
  setTimeout(() => hud.mode('dead'), 700);
  setTimeout(() => { $('again').disabled = false; }, 1200);
}

/** Online if we can, offline if we can't. Either way the player gets a game. */
async function enter() {
  if (SERVER) {
    try {
      const next = await OnlineGame.connect(SERVER, name, handlers);
      if (game && game !== next) game.close();
      game = next;
      return;
    } catch (err) { console.warn('[king] playing offline:', err.message); }
  }
  if (!game || game.online) game = new LocalGame().on(handlers);
  game.join(name);
}

async function play() {
  if (playing) return;
  playing = waiting = true;
  name = $('name').value.trim();
  store.set('basewar.name', name);
  $('play').disabled = true;
  $('play').textContent = 'JOINING...';
  await enter();
  firstHints();
}

function charge() {
  if (!playing || !world.charge()) return;
  const m = world.mine;
  game?.input([m.dir, m.move, 1]);
  sentAt = performance.now();
  tried.charge = true;
}

function pick(i) { if (playing && world.me.offer[i] !== undefined) { game?.card(i); tried.card = true; } }

$('play').addEventListener('click', play);
$('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') play(); });
$('again').addEventListener('click', () => {
  $('again').disabled = true;
  // Fell back to offline earlier? Each new life is a chance to get back online.
  if (SERVER && !game?.online) enter(); else game.respawn();
});
addEventListener('keydown', (e) => {
  if ((e.code === 'Enter' || e.code === 'Space') && waiting && !$('again').disabled && document.body.className === 'dead') $('again').click();
});
$('name').value = store.get('basewar.name') || '';

// ── Learning by doing: one short line at a time, first visit only ────────────
const tried = {};
function firstHints() {
  if (store.get('king.taught')) return;
  const touch = matchMedia('(pointer: coarse)').matches;
  const steps = [
    [touch ? 'Drag anywhere to run' : 'Your king runs to your pointer', () => world.me.xp >= 4],
    ['Run into people to recruit them', () => world.me.xp >= 12],
    ['Pick an upgrade', () => tried.card || !world.me.offer.length],
    [touch ? 'Tap CHARGE to dash' : 'Click to CHARGE', () => tried.charge],
    ['Hit an enemy KING and his whole army scatters!', (t) => t > 6],
    ['Stand still and your army closes around you', (t) => t > 5],
  ];
  let i = 0, since = performance.now();
  hud.hint(steps[0][0]);
  const timer = setInterval(() => {
    if (!world.me.alive) return;
    if (!steps[i][1]((performance.now() - since) / 1000)) return;
    since = performance.now();
    if (++i < steps.length) { hud.hint(steps[i][0]); return; }
    clearInterval(timer);
    hud.hint('');
    store.set('king.taught', '1');
  }, 300);
}

// ── The loop ─────────────────────────────────────────────────────────────────
let last = performance.now(), sentAt = 0, sent = '';
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
  last = now;
  if (playing && world.mine) {
    const ask = input.read(view, world.mine);
    if (ask) {
      world.steer(ask.angle, ask.move);
      const key = `${ask.angle.toFixed(2)}|${ask.move.toFixed(1)}`;
      // Twenty times a second at most, and only when something changed.
      if ((key !== sent && now - sentAt > 48) || now - sentAt > 1000) {
        game?.input([+ask.angle.toFixed(3), +ask.move.toFixed(2), 0]);
        sent = key; sentAt = now;
      }
    }
  }
  const armies = world.frame(dt);
  view.render(world, armies, dt);
  hud.drawLabels(armies, view);
  if (playing) hud.update(world, armies, game);
}

game = new LocalGame().on(handlers);
requestAnimationFrame(frame);

// Read-only peek for automated tests; harmless in production.
window.__king = { world, view, get game() { return game; }, input };
