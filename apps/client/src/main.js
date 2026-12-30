import { View } from './view.js';
import { World } from './world.js';
import { Input } from './input.js';
import { Hud, clock, TEAM_NAMES } from './hud.js';
import { Menu } from './menu.js';
import { Profile } from './profile.js';
import { openPlatform } from './platform.js';
import { LocalGame, OnlineGame } from './net.js';
import { css } from './colors.js';
import { sound } from './sound.js';
import { AccountWindow } from './account.js';
import { BUFFS, CASTLES, CAPTURE_AGAIN, COIN, XP } from '@basewar/army-sim';

const SERVER = import.meta.env.VITE_SERVER_URL || (import.meta.env.DEV ? 'ws://localhost:2567' : '');
const $ = (id) => document.getElementById(id);

const portal = await openPlatform();
const profile = new Profile(portal.store, SERVER.replace(/^ws/, 'http'));
const view = new View($('game'));
const world = new World();
const hud = new Hud({ onCard: pick, onCharge: charge });
const input = new Input($('game'), { onCard: pick, onCharge: charge });
const menu = new Menu(profile, { onPlay: play, onChange: (s) => sound.play(s) });
const account = new AccountWindow(profile, portal, () => { menu.draw(); drawSignIn(); });
portal.onQuiet = (v) => sound.hush(v);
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
    if (playing && !world.watching) listen(s);
    if (s.board) hud.drawBoard(world);
    if (!playing || world.watching) return;
    bank(s.me);
    if (s.me.alive && waiting) {
      waiting = false;
      life = { xp: banked.xp, coins: banked.coins, level: profile.level };
      hud.mode('playing');
      if (first) { first = false; sound.play('horn'); }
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

/** Show XP and coins as they are earned. The server writes them down itself. */
let first = true;                            // the first life of a visit gets a fanfare
function bank(me) {
  const xp = me.bankXp - banked.xp, coins = me.bankCoins - banked.coins;
  if (xp <= 0 && coins <= 0) return;
  banked = { xp: me.bankXp, coins: me.bankCoins };
  if (world.unsaved) return;                 // nobody to keep the score for us
  const level = profile.level;
  profile.earn(xp, coins);
  if (profile.level > level) sound.play('level');
}

/** Sounds for things that have no event of their own: we notice the change. */
let heard = { xp: 0, offer: 0, n: 0 };
function listen(s) {
  const me = s.armies.find((a) => a.id === world.myId), now = { xp: s.me.xp, offer: s.me.offer.length, n: me?.n ?? 0 };
  if (me?.fighting) sound.play('clash');
  else if (now.n > heard.n && now.xp > heard.xp) sound.play('recruit');
  if (now.offer && !heard.offer) sound.play('card');
  heard = now;
}

const who = (id) => (id === world.myId && !world.watching ? 'You' : world.roster[id]?.name ?? '?');

function onEvent(e) {
  const live = playing && !world.watching, mine = live && e.id === world.myId;
  switch (e.t) {
    case 'hit':
      view.puff(e.x, 24, e.y, 0xffc928, 10, 130);
      if (live && (mine || e.by === world.myId)) { view.shake(0.8); sound.play('hit'); }
      break;
    case 'castle': {
      view.castleTaken(e.c, world.sideColor(e.side));
      if (!live) break;
      const now = performance.now();
      if (mine) {
        sound.play('castle');
        // Taking the same one back at once earns nothing, so don't promise it.
        const paid = now - (took[e.c] ?? -1e9) >= CAPTURE_AGAIN * 1000;
        if (paid) took[e.c] = now;
        hud.float(view, CASTLES[e.c].x, 130, CASTLES[e.c].y, paid ? `Castle captured  +${XP.capture} XP` : 'Castle captured', '#ffe27a');
      } else if (world.team < 0 && e.from === world.mySide) { hud.say('You lost a castle'); sound.play('lost'); }
      break;
    }
    case 'pay':
      if (!live) break;
      hud.float(view, CASTLES[e.c].x, 130, CASTLES[e.c].y, `+${e.n}`, '#bfe0ff');
      break;
    case 'buffs':
      if (live) hud.say('Used: ' + e.ids.map((id) => BUFFS.find((b) => b.id === id)?.name).join(', '));
      break;
    case 'round':
      if (live) { sound.play('horn'); hud.say(world.mode === 'last' ? 'The battle has begun. One life only!' : 'New round. Hold castles to score!'); waiting = true; }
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
  if (iDid) { view.shake(0.9); sound.play('topple'); hud.float(view, e.x, 60, e.y, `KING TOPPLED! +${COIN.kill} 🪙`, '#ffe27a'); }
  if (!mine) return;
  waiting = true;
  input.enabled = false;
  portal.stop();
  sound.play('death');
  if (!world.unsaved) profile.lifeOver(e.score);
  finished = world.mode === 'last';
  // The rewards for this life arrive in the next snapshot: wait for it.
  setTimeout(() => showDeath({
    title: e.place ? `You came ${nth(e.place)} of ${e.of}` : e.by >= 0 ? `Toppled by ${who(e.by)}` : 'Your king has fallen',
    stats: [[e.score.toLocaleString(), 'XP this life'], [e.peak, 'biggest army'], [e.kills, 'kings toppled'], [clock(e.lived), 'survived'], [profile.r.best.toLocaleString(), 'your best']],
  }), 700);
}

function onOver(e) {
  if (world.mode !== 'last') {
    const won = e.side === world.team;
    sound.play(won ? 'win' : 'lost');
    hud.say(won ? `Victory! ${TEAM_NAMES[e.side]} team wins. +${COIN.teamWin} 🪙 +${XP.teamWin} XP` : `${TEAM_NAMES[e.side]} team wins. +${COIN.teamPlay} 🪙`, 10000);
    return;
  }
  if (e.side !== world.myId) return;         // the losers already have their screen
  sound.play('win');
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
  const levelUp = profile.level > life.level;
  profile.refresh();                         // the server has the final word
  hud.death({ title, stats, xp, coins, profile, levelUp, again: finished ? 'NEW BATTLE' : 'PLAY AGAIN' });
  // Offered now and then, not after every life: asking each time is a nuisance.
  const offer = portal.ads && profile.ads && !world.unsaved && coins >= 10 && profile.r.lives % 3 === 0;
  $('double').hidden = !offer;
  $('double').textContent = `▶ Watch an ad: +${coins} 🪙 more`;
  $('double').onclick = async () => {
    $('double').hidden = true;
    if (!await portal.rewarded()) return;
    const got = await profile.double();
    if (got) { $('earntext').textContent += ` · +${got} 🪙 bonus`; sound.play('coin'); }
  };
  // Worth saying only once there is something to lose.
  $('savehint').hidden = !account.possible || !!profile.signedIn || profile.level < 3;
  $('again').disabled = true;
  setTimeout(() => { $('again').disabled = false; }, 500);
  hud.mode('dead');
}

const took = {};                             // when each castle last paid me
let alarmAt = -1e9;
function warnAboutCastles() {
  // In team games castles change hands all the time; the map shows it well enough.
  if (world.team >= 0 || performance.now() - alarmAt < 15000 || !world.me.alive) return;
  if (world.castles.some((c) => c.owner === world.mySide && c.by >= 0 && c.by !== world.mySide && c.prog > 0.15)) {
    alarmAt = performance.now();
    hud.say('Your castle is under attack');
    sound.play('alarm');
  }
}

// ── Coming and going ─────────────────────────────────────────────────────────

/** Online if we can, offline if we can't. Either way the player gets a game. */
async function enter(room) {
  if (SERVER) await profile.ensure();
  const me = { mode: menu.mode, name: profile.name, kit: profile.kit(), token: profile.token, room };
  const old = game;
  let next = null;
  if (SERVER) {
    try { next = await OnlineGame.connect(SERVER, me, handlers); } catch (err) { console.warn('[game] playing offline:', err?.message ?? err); }
    // Went back to the menu while we were still connecting?
    if (!playing) { next?.close(); return; }
  }
  old?.close();
  world.unsaved = !next && !!SERVER;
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
  drawSignIn();
  // Leaving makes the server write the last points down: then read them.
  setTimeout(async () => { await profile.refresh(); if (!playing) menu.draw(); }, 600);
  portal.banner($('adslot'));
}

function drawSignIn() { $('signin').hidden = !account.possible || !!profile.signedIn; }
function setMute(v) {
  sound.muted = profile.mute = v;
  for (const b of document.querySelectorAll('.mute')) { b.textContent = v ? '🔇' : '🔊'; b.setAttribute('aria-label', v ? 'Turn sound on' : 'Turn sound off'); }
}
for (const b of document.querySelectorAll('.mute')) b.addEventListener('click', () => { setMute(!profile.mute); profile.save(); sound.play('click'); });
$('again').addEventListener('click', again);
$('tomenu').addEventListener('click', toMenu);
$('quit').addEventListener('click', toMenu);
$('invite').addEventListener('click', async () => {
  if (!game?.roomId) { hud.say('You are offline: invites need the server'); return; }
  const link = portal.invite({ room: game.roomId, mode: world.mode });
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'BaseWar.io', url: link });
    else { await navigator.clipboard.writeText(link); hud.say('Invite link copied. Send it to a friend!'); }
  } catch (err) { if (err?.name !== 'AbortError') hud.say(`Copy this link: ${link}`, 15000); }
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
  sound.play('charge');
  sentAt = performance.now();
  tried.charge = true;
}

function pick(i) { if (playing && world.me.offer[i] !== undefined) { game?.card(i); sound.play('click'); tried.card = true; } }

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
    ['Big armies slowly lose soldiers, so keep recruiting', (t) => t > 6],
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

setMute(profile.mute);
toMenu();
requestAnimationFrame(frame);

// Who are we? The menu is already up and playable while we find out.
(async () => {
  let from = '';
  try { const h = new URL(document.referrer).hostname; if (h !== location.hostname) from = h; } catch { /* typed the address */ }
  await profile.open(from);
  const proof = await portal.signedIn();
  if (proof) await profile.signIn(proof);
  // Signed out of the portal since last time? Then this isn't their record now.
  else if (proof === null && portal.signsIn && profile.signedIn) await profile.signOut();
  if (!playing) menu.draw();
  drawSignIn();
})();

// Read-only peek for automated tests; harmless in production.
window.__king = { world, view, profile, portal, sound, account, get game() { return game; }, input, css };
