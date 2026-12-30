/**
 * Every sound in the game, made by the browser from simple waves and noise.
 * Nothing to download. Browsers only allow sound after the first click or key,
 * so nothing exists until then.
 */
let ctx = null, out = null, hiss = null, muted = false, quiet = false;
const lastAt = {};

function wake() {
  if (!ctx) {
    const Kind = window.AudioContext ?? window.webkitAudioContext;
    if (!Kind) return;
    ctx = new Kind();
    const squash = ctx.createDynamicsCompressor();          // many sounds at once must not crackle
    out = ctx.createGain();
    out.connect(squash).connect(ctx.destination);
    hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = hiss.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    level();
  }
  if (ctx.state === 'suspended' && !document.hidden) ctx.resume().catch(() => {});
}
for (const e of ['pointerdown', 'keydown', 'touchend']) addEventListener(e, wake, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) ctx?.suspend(); else ctx?.resume().catch(() => {}); });
const level = () => { if (out) out.gain.value = muted || quiet ? 0 : 0.5; };

/** One note: starts at `f`, slides to `to`, fades over `len` seconds. */
function note(f, len, { to = f, type = 'triangle', vol = 0.3, at = 0 } = {}) {
  const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + len);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.02);
}
/** A burst of noise through a filter: wind, thuds, crashes. */
function puff(f, len, { to = f, vol = 0.3, q = 1, at = 0, kind = 'bandpass' } = {}) {
  const t = ctx.currentTime + at, s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = hiss; b.type = kind; b.Q.value = q;
  b.frequency.setValueAtTime(f, t); b.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + len);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  s.connect(b).connect(g).connect(out); s.start(t, Math.random() * 0.5, len + 0.02);
}
const tune = (notes, step, o) => notes.forEach((f, i) => note(f, step * 2.4, { ...o, at: i * step }));

let run = 0;                                                // recruits in quick succession climb in pitch
const SOUNDS = {
  recruit: [70, () => { run = performance.now() - (lastAt.recruitRun ?? 0) < 600 ? Math.min(run + 1, 14) : 0; lastAt.recruitRun = performance.now(); note(420 * 1.05946 ** run, 0.09, { to: 640 * 1.05946 ** run, vol: 0.1 }); }],
  charge:  [150, () => { puff(500, 0.42, { to: 2400, vol: 0.32, q: 0.8 }); note(130, 0.3, { to: 260, type: 'sawtooth', vol: 0.09 }); }],
  clash:   [90, () => { note(1500 + Math.random() * 1700, 0.07, { type: 'square', vol: 0.025 }); puff(2600 + Math.random() * 1500, 0.06, { vol: 0.09, q: 3 }); }],
  hit:     [120, () => { puff(180, 0.25, { to: 60, vol: 0.7, kind: 'lowpass' }); note(900, 0.18, { to: 300, type: 'square', vol: 0.09 }); }],
  topple:  [200, () => { puff(300, 0.6, { to: 50, vol: 0.6, kind: 'lowpass' }); tune([392, 523, 659, 784], 0.09, { type: 'square', vol: 0.09 }); }],
  castle:  [300, () => { tune([330, 415, 494, 659], 0.11, { type: 'sawtooth', vol: 0.08 }); }],
  coin:    [120, () => { note(988, 0.08, { type: 'square', vol: 0.05 }); note(1319, 0.22, { type: 'square', vol: 0.05, at: 0.07 }); }],
  alarm:   [2000, () => { for (const at of [0, 0.22]) note(620, 0.18, { to: 520, type: 'square', vol: 0.07, at }); }],
  lost:    [500, () => tune([392, 330, 262], 0.13, { vol: 0.16 })],
  card:    [200, () => tune([523, 784], 0.08, { vol: 0.14 })],
  level:   [500, () => tune([523, 659, 784, 1047, 1319], 0.1, { type: 'square', vol: 0.07 })],
  death:   [500, () => { puff(240, 0.9, { to: 40, vol: 0.6, kind: 'lowpass' }); tune([330, 294, 247, 196], 0.2, { type: 'sawtooth', vol: 0.08 }); }],
  horn:    [1000, () => { for (const [f, at] of [[196, 0], [294, 0.28]]) note(f, 0.6, { type: 'sawtooth', vol: 0.12, at }); }],
  win:     [1000, () => tune([523, 523, 523, 698, 880, 1047], 0.13, { type: 'square', vol: 0.08 })],
  click:   [50, () => note(700, 0.05, { to: 500, vol: 0.12 })],
};

export const sound = {
  /** Play one by name. Each has a shortest gap, so crowds don't become a roar. */
  play(name) {
    if (!ctx || ctx.state !== 'running' || muted || quiet) return;
    const [gap, make] = SOUNDS[name], now = performance.now();
    if (now - (lastAt[name] ?? -1e9) < gap) return;
    lastAt[name] = now;
    make();
  },
  set muted(v) { muted = v; level(); },
  get muted() { return muted; },
  /** While an advert plays, or when the portal's own mute button is on. */
  hush(v) { quiet = v; level(); },
  get state() { return ctx?.state ?? 'none'; },
};
