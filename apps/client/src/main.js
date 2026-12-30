import { View } from './view.js';
import { World } from './world.js';
import { Input } from './input.js';
import { Hud, clock, TEAM_NAMES } from './hud.js';
import { Menu } from './menu.js';
import { Profile } from './profile.js';
import { openPlatform } from './platform.js';
import { LocalGame, OnlineGame } from './net.js';
import { css } from './colors.js';
import { ROOM_CASTLE, ROOM_TEAM, CASTLES } from '@basewar/army-sim';

const SERVER = import.meta.env.VITE_SERVER_URL || (import.meta.env.DEV ? 'ws://localhost:2567' : '');
const $ = (id) => document.getElementById(id);

const portal = await openPlatform();
const profile = new Profile(portal.store);
const view = new View($('game'));
const world = new World();
const hud = new Hud({ onCard: pick, onCharge: charge });
const input = new Input($('game'), { onCard: pick, onCharge: charge });
const menu = new Menu(profile, { onPlay: play, onChange() {} });
const guest = portal.invited();              // did a friend's link bring us here?
if (guest.mode) menu.pick(guest.mode in { endless: 1, last: 1, team2: 1, team4: 1 } ? guest.mode : 'endless');

let game = null;
let playing = false;                         // false while the menu is up
let waiting = false;                         // for my king to (re)appear
let banked = { xp: 0, coins: 0 };            // how much of this game is already saved
let life = { xp: 0, coins: 0, level: 1 };    // totals when this life began
let finished = false;                        // a Last King battle that is over for me

// ── What the game tells us ───────────────────────────────────────────────────
const handlers = {
  welcome(w) { world.welcome(w); banked = { xp: 0, coins: 0 }; },
  roster(list) { world.mergeRoster(list); },
  snapshot(s) {
    world.snapshot(s);
    if (s.board) hud.drawBoard(world);
    if (!playing || world.watching) return;
    bank(s.me);
    if (s.me.alive && waiting) {
      waiting = false;
      life = { xp: banked.xp, coins: banked.coins, level: profile.level };
      hud.mode('playing');
      input.enabled = true;
      portal.start();
    }
    warnAboutCastles();
  },
  events(list) { for (const e of list) onEvent(e); },
  /** The server went away, most likely for an update. Carry on by ourselves,
   *  then try to get back in: nobody should be stuck on a frozen screen. */
  lost() {
    game = null;
    if (!playing || finished) return;        // a finished battle's arena just closes
    hud.hint('Reconnecting...');
    setTimeout(() => { if (playing && !game) { waiting = true; enter().then(() => hud.hint('')); } }, 1200);
  },
};

/** Save XP and coins as they are earned, so closing the tab loses nothing. */
let savedAt = 0, unsaved = false;
function bank(me) {
  const xp = me.bankXp - banked.xp, coins = me.bankCoins - banked.coins;
  if (xp <= 0 && coins <= 0) return;
  banked = { xp: me.bankXp, coins: me.bankCoins };
  profile.earn(xp, coins);
  unsaved = true;
  if (performance.now() - savedAt > 3000) { savedAt = performance.now(); unsaved = false; profile.save(); }
}
// Only if there is something new: an idle second tab must not write its old
// copy over what this one has earned.
addEventListener('pagehide', () => { if (unsaved) profile.save(); });

const who = (id) => (id === world.myId && !world.watching ? 'You' : world.roster[id]?.name ?? '?');

function onEvent(e) {
  const live = playing && !world.watching, mine = live && e.id === world.myId, m = world.mine;
  switch (e.t) {
    case 'hit':
      view.puff(e.x, 24, e.y, 0xffc928, 10, 130);
      if (live && (mine || e.by === world.myId)) view.shake(0.8);
      break;
    case 'castle': {
      view.castleTaken(e.c, world.sideColor(e.side));
      if (!live) break;
      const ours = e.side === world.mySide;
      if (mine) {
        hud.toast('🏰 Castle captured!', `Room for ${world.team >= 0 ? `${ROOM_TEAM} more soldiers each` : `${ROOM_CASTLE} more soldiers`}, and it sends you troops and coins`, 'good');
        hud.float(view, CASTLES[e.c].x, 130, CASTLES[e.c].y, '+10 🪙  +25 XP', '#ffe27a');
      } else if (ours) hud.feed(`🏰 ${who(e.id)} took a castle for us`);
      else if (e.from === world.mySide) hud.toast('Castle lost!', `${who(e.id)} took it`, 'bad');
      break;
    }
    case 'pay':
      if (!live) break;
      hud.float(view, CASTLES[e.c].x, 130, CASTLES[e.c].y, `+${e.n}`, '#bfe0ff');
      if (m) hud.float(view, m.x, 110, m.y, e.full ? '🏰 Army full' : `🏰 +${e.n} soldiers`, e.full ? '#ffe27a' : '#bfe0ff');
      break;
    case 'round':
      if (live) { hud.toast(world.mode === 'last' ? 'Fight! One life only' : 'New round!', world.mode === 'last' ? 'Be the last king standing' : 'Hold castles to score', 'good'); waiting = true; }
      break;
    case 'over':
      if (live) onOver(e);
      break;
    case 'death':
      view.puff(e.x, 20, e.y, 0xffffff, 26, 190);
      if (live) onDeath(e, mine);
      break;
  }
}

function onDeath(e, mine) {
  const iDid = e.by === world.myId;
  if (e.n >= 60 || mine || iDid || world.mode === 'last') {
    hud.feed(e.by >= 0 ? `👑 ${who(e.by)} toppled ${who(e.id)} (${e.n})` : `${who(e.id)} fell to the storm`);
  }
  if (iDid) { view.shake(0.9); hud.float(view, e.x, 60, e.y, 'KING TOPPLED! +5 🪙', '#ffe27a'); }
  if (!mine) return;
  waiting = true;
  input.enabled = false;
  portal.stop();
  profile.best = Math.max(profile.best, e.score);
  profile.lives++;
  finished = world.mode === 'last';
  // The rewards for this life arrive in the next snapshot: wait for it.
  setTimeout(() => showDeath({
    title: e.place ? `You came ${nth(e.place)} of ${e.of}` : e.by >= 0 ? `Toppled by ${who(e.by)}` : 'Your king has fallen',
    stats: [[e.score.toLocaleString(), 'XP this life'], [e.peak, 'biggest army'], [e.kills, 'kings toppled'], [clock(e.lived), 'survived'], [profile.best.toLocaleString(), 'your best']],
  }), 700);
}

function onOver(e) {
  if (world.mode !== 'last') {
    const won = e.side === world.team;
    hud.toast(`${TEAM_NAMES[e.side]} team wins!`, won ? 'Victory! +50 🪙  +100 XP' : 'Next round starts soon. +15 🪙', won ? 'good' : '', 9000);
    return;
  }
  if (e.side !== world.myId) return;         // the losers already have their screen
  finished = waiting = true;
  input.enabled = false;
  portal.stop();
  setTimeout(() => showDeath({
    title: '👑 LAST KING STANDING!',
    stats: [[world.me.score.toLocaleString(), 'XP this battle'], [world.roster.length - 1, 'kings outlived']],
  }), 1200);
}

const nth = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');

function showDeath({ title, stats }) {
  if (!playing || (!finished && !waiting) || world.me.alive && !finished) return;     // a new round has already begun
  const xp = banked.xp - life.xp, coins = banked.coins - life.coins;
  profile.save();
  hud.death({ title, stats, xp, coins, profile, levelUp: profile.level > life.level, again: finished ? 'NEW BATTLE' : 'PLAY AGAIN' });
  // Offered now and then, not after every life: asking each time is a nuisance.
  const offer = portal.ads && coins >= 10 && profile.lives % 3 === 0;
  $('double').hidden = !offer;
  $('double').textContent = `▶ Watch an ad: +${coins} 🪙 more`;
  $('double').onclick = async () => {
    $('double').hidden = true;
    if (await portal.rewarded()) { profile.earn(0, coins); profile.save(); $('earntext').textContent += ` · +${coins} 🪙 bonus`; }
  };
  $('again').disabled = true;
  setTimeout(() => { $('again').disabled = false; }, 500);
  hud.mode('dead');
}

let alarmAt = 0;
function warnAboutCastles() {
  // In team games castles change hands all the time; the map shows it well enough.
  if (world.team >= 0 || performance.now() - alarmAt < 6000 || !world.me.alive) return;
  if (world.castles.some((c) => c.owner === world.mySide && c.by >= 0 && c.by !== world.mySide && c.prog > 0.15)) {
    alarmAt = performance.now();
    hud.toast('⚠️ Your castle is under attack', 'It is flashing on the map', 'bad', 2500);
  }
}

// ── Coming and going ─────────────────────────────────────────────────────────

/** Online if we can, offline if we can't. Either way the player gets a game. */
async function enter(room) {
  const me = { mode: menu.mode, name: profile.name, kit: profile.kit(), room };
  const old = game;
  let next = null;
  if (SERVER) {
    try { next = await OnlineGame.connect(SERVER, me, handlers); } catch (err) { console.warn('[game] playing offline:', err?.message ?? err); }
    // Went back to the menu while we were still connecting?
    if (!playing) { next?.close(); return; }
  }
  old?.close();
  game = next ?? new LocalGame(handlers, me);
}

async function play() {
  if (playing) return;
  playing = waiting = true;
  finished = false;
  profile.name = $('name').value.trim();
  profile.save();
  menu.shop(false);
  portal.noBanner();
  $('play').disabled = true;
  $('play').textContent = 'JOINING...';
  await enter(guest.room);
  guest.room = undefined;                    // a friend's link counts once
  firstHints();
}

async function again() {
  $('again').disabled = true;
  await portal.midgame();
  if (!playing) return;
  // A finished battle needs a new arena; and if we fell back to playing
  // offline, each new life is a chance to get back online.
  if (finished || (SERVER && !game?.online)) { finished = false; waiting = true; await enter(); } else game.respawn();
}

function toMenu() {
  playing = waiting = finished = false;
  input.enabled = false;
  portal.stop();
  profile.save();
  game?.close();
  game = new LocalGame(handlers, null);
  hud.hint('');
  $('play').disabled = false;
  $('play').textContent = 'PLAY';
  hud.mode('menu');
  menu.draw();
  portal.banner($('adslot'));
}

$('again').addEventListener('click', again);
$('tomenu').addEventListener('click', toMenu);
$('quit').addEventListener('click', toMenu);
$('invite').addEventListener('click', async () => {
  if (!game?.roomId) { hud.toast('You are playing offline', 'Invites need the server'); return; }
  const link = portal.invite({ room: game.roomId, mode: world.mode });
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'BaseWar.io', url: link });
    else { await navigator.clipboard.writeText(link); hud.toast('Invite link copied', 'Send it to a friend to play in this arena', 'good'); }
  } catch (err) { if (err?.name !== 'AbortError') hud.toast('Could not copy the link', link); }
});
addEventListener('keydown', (e) => {
  if ((e.code === 'Enter' || e.code === 'Space') && document.body.className === 'dead' && !$('again').disabled) { e.preventDefault(); again(); }
});

// ── Steering ─────────────────────────────────────────────────────────────────
let sentAt = 0, sent = '';
const SEND_EVERY = 33;                       // ms: 30 times a second at most

function charge() {
  if (!playing || !world.mine) return;
  const ask = input.read(view, world.mine);
  const msg = world.charge(+(ask.angle ?? world.mine.dir).toFixed(3), +ask.move.toFixed(2));
  if (!msg) return;
  game?.input(msg);
  sentAt = performance.now();
  tried.charge = true;
}

function pick(i) { if (playing && world.me.offer[i] !== undefined) { game?.card(i); tried.card = true; } }

function steer(now) {
  if (now - sentAt < SEND_EVERY) return;
  const ask = input.read(view, world.mine);
  const angle = +(ask.angle ?? world.mine.dir).toFixed(3), move = +ask.move.toFixed(2);
  const key = `${angle.toFixed(2)}|${move.toFixed(1)}`;
  if (key === sent && now - sentAt < 500) return;
  game?.input(world.steer(angle, move));
  sent = key; sentAt = now;
}

// ── Learning by doing: one short line at a time, first visit only ────────────
const tried = {};
let lessons = null;
function firstHints() {
  if (profile.taught || lessons) return;
  const touch = matchMedia('(pointer: coarse)').matches;
  const steps = [
    [touch ? 'Drag anywhere to run' : 'Your king runs to your pointer', () => world.me.xp >= 4],
    ['Run into people to recruit them', () => world.me.xp >= 12],
    ['Pick an upgrade', () => tried.card || !world.me.offer.length],
    [touch ? 'Tap CHARGE to dash' : 'Click to CHARGE', () => tried.charge],
    ['Hit an enemy KING and his whole army scatters!', (t) => t > 6],
    ['Stand still and your army closes around you', (t) => t > 5],
    ['Stand by a castle to capture it: soldiers, coins, bigger army', (t) => t > 9 || world.castlesHeld() > 0],
  ];
  let i = 0, since = performance.now();
  hud.hint(steps[0][0]);
  lessons = setInterval(() => {
    if (!playing || !world.me.alive || !steps[i][1]((performance.now() - since) / 1000)) return;
    since = performance.now();
    if (++i < steps.length) { hud.hint(steps[i][0]); return; }
    clearInterval(lessons);
    hud.hint('');
    profile.taught = true; profile.save();
  }, 300);
}

// ── The loop ─────────────────────────────────────────────────────────────────
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
  last = now;
  if (playing && world.mine && input.enabled) steer(now);
  const armies = world.frame(dt);
  view.render(world, armies, dt);
  if (!playing) return;
  hud.drawLabels(world, armies, view);
  hud.update(world, armies, game);
}

toMenu();
requestAnimationFrame(frame);

// Read-only peek for automated tests; harmless in production.
window.__king = { world, view, profile, portal, get game() { return game; }, input, css };
