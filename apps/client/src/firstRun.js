/**
 * firstRun.js — the in-match tutorial.
 * ────────────────────────────────────
 *
 * Three teaching surfaces exist and they do different jobs:
 *
 *   tutorial.js  Cards read BEFORE playing, from HOW TO PLAY. Ideas, not
 *                controls. Never opens by itself.
 *   firstRun.js  THIS. A short walkthrough during the match that POINTS AT the
 *                button it is talking about.
 *   tips.js      Afterwards. Fires each lesson the first time it is true for
 *                that player, in whatever order that happens.
 *
 * IT RENDERS WHERE MESSAGES RENDER, and while it is running messages are
 * silenced entirely (the gate is in Game.showNotice). Two things that look
 * identical arriving in the same corner read as one contradictory thing.
 *
 * TEXT WAS NOT ENOUGH. Every step may name a `target` — the id of a real HUD
 * element — and an arrow plus a highlight ring is drawn against that element's
 * LIVE bounding box. Measuring the real element is the point: the arrow lands
 * wherever the button actually is, so it cannot drift the next time the HUD
 * moves, and it survives a rotation because it re-measures.
 *
 * ADVANCING. A step that asks for an action clears itself when the player does
 * it; explanation steps wait for Next. But a step must have been SHOWN before
 * it may auto-retire — see `_seen`. Without that, a player who acted ahead of
 * the script (very easy now that the opening is fast) saw the step flash past,
 * which reads as the tutorial skipping a step. That was the reported bug.
 *
 * EVERY CONDITION READS ONLY THE PLAYER'S OWN STATE, through
 * `groupsOf(playerId)` — a naive scan over `world.groups` would tick the attack
 * step over the instant any *bot* attacked anyone.
 *
 * Advisory only: nothing here sends a command.
 */

import { SQUAD_BATCH } from '@basewar/sim';

const TOGGLE_KEY = 'basewar.tutorial';

/** The menu toggle. Default ON — only an explicit "off" is remembered. */
export function tutorialEnabled() {
  try { return localStorage.getItem(TOGGLE_KEY) !== 'off'; }
  catch { return true; }
}
export function setTutorialEnabled(on) {
  try { localStorage.setItem(TOGGLE_KEY, on ? 'on' : 'off'); } catch { /* private browsing */ }
}

/**
 * The script.
 *
 * Much shorter than it was, because the garrison is gone: there is no hidden
 * counter to explain and no rule about needing fifteen before you may move.
 *
 * `target` is a CSS selector for the thing being talked about. `keys` is shown
 * only on desktop — telling a phone player to press WASD is worse than saying
 * nothing.
 */
const STEPS = [
  {
    text: 'This is your <b>mother base</b>. It mines gold on its own, and everything you build comes from here.',
  },
  {
    text: 'Tap <b>⛏ UPGRADE</b> first — it raises your gold per second permanently, and pays for everything after it.',
    target: '#mine-btn',
    done: (w) => w.mineLevel > w.mineLevel0,
  },
  {
    text: `Now tap <b>🔺 SOLDIER</b>. Soldiers come out in ${SQUAD_BATCH}s, as a squad you can move straight away.`,
    target: '#build-panel [data-unit="grunt"]',
    done: (w) => w.squads > 0,
  },
  {
    text: 'Look around the map to find your neighbours.',
    target: '#joystick',
    keys: 'WASD',
    done: (w) => w.looked,
  },
  {
    text: 'To attack: <b>tap your squad to select it, then tap an enemy base</b>. It marches there and fights whatever it meets.',
    done: (w) => w.attacking,
  },
  {
    text: 'Last thing — a <b>boss</b> appears in the centre mid-match. Killing it grants permanent gold per second, but it takes several squads. Good luck.',
  },
];

export class FirstRun {
  constructor() {
    this.el     = document.getElementById('firstrun');
    this.textEl = document.getElementById('fr-text');
    this.stepEl = document.getElementById('fr-step');
    this.prevEl = document.getElementById('fr-prev');
    this.nextEl = document.getElementById('fr-next');
    this.keysEl = document.getElementById('fr-keys');
    this.arrowEl = document.getElementById('fr-arrow');
    this.ringEl  = document.getElementById('fr-ring');

    this.i = 0;
    this.active = false;
    this._base = null;       // opening values, so "did it go UP" is answerable
    this._holdAuto = false;  // set by Back — see update()
    this._seen = new Set();  // steps that have actually been on screen

    // Back parks the tutorial where the player put it. Without _holdAuto the
    // next frame re-advanced past the step they had just returned to, because
    // that step is complete and its `done` is still true.
    this.prevEl?.addEventListener('click', () => {
      if (this.i > 0) { this.i--; this._holdAuto = true; this._render(); }
    });
    // Next hands control back to the auto-advance.
    this.nextEl?.addEventListener('click', () => { this._holdAuto = false; this._advance(); });
    document.getElementById('fr-skip')?.addEventListener('click', () => this.finish());

    // The pointer is measured from live elements, so anything that moves the
    // HUD has to re-measure it.
    const reposition = () => this._position();
    window.addEventListener('resize', reposition);
    screen.orientation?.addEventListener?.('change', reposition);
  }

  /**
   * Start of a match. MUST be called from startMatch() — wiring it only to the
   * Play Again path is what once stopped it appearing at all.
   */
  reset() {
    this.i = 0;
    this._base = null;
    this._holdAuto = false;
    this._seen.clear();
    this.active = !!this.el && tutorialEnabled();
    if (this.active) this._render();
    else this._hide();
  }

  /** Finished or skipped — as far as memory goes they are the same. */
  finish() {
    this.active = false;
    this._hide();
    // No persistent "done" flag: the menu toggle is the only switch.
  }

  _hide() {
    this.el?.classList.remove('vis');
    this.arrowEl?.classList.remove('vis');
    this.ringEl?.classList.remove('vis');
  }

  _advance() {
    this.i++;
    if (this.i >= STEPS.length) this.finish();
    else this._render();
  }

  /** Every frame, like Tips.update. Cheap, and mostly a no-op. */
  update(world, cam) {
    if (!this.active) return;

    // The pointer tracks a live element, so it is re-measured every frame —
    // the build strip shifts when a badge appears, and a stale arrow pointing
    // at empty space is worse than no arrow.
    this._position();

    if (this._holdAuto) return;   // the player pressed Back; leave them there

    // Re-baseline whenever the current step changes.
    //
    // "Has the view moved?" has to be measured from where the view was when the
    // step was ASKED, not from where it was at match start. The camera eases
    // from the middle of the map onto your base over the first second, which is
    // hundreds of units — so a baseline taken once at spawn made the look-around
    // step true before it was ever shown, and it vanished the instant it
    // appeared. That is the step-4-skips-to-5 report.
    if (this._armedFor !== this.i) {
      this._armedFor = this.i;
      this._stepBase = { camX: cam?.x ?? 0, camY: cam?.y ?? 0 };
    }

    const w = this._sample(world, cam);
    if (!w) return;               // dead, or not ready — hold this step

    let moved = false;
    while (this.i < STEPS.length) {
      const step = STEPS[this.i];
      if (!step.done) break;                 // explanation — waits for Next
      // MUST have been seen. A step the player satisfied before it was ever
      // displayed is indistinguishable from one they completed deliberately,
      // so without this it flashes past and reads as a skipped step.
      if (!this._seen.has(this.i)) break;
      let hit = false;
      try { hit = !!step.done(w); } catch { hit = false; }
      if (!hit) break;
      this.i++;
      moved = true;
    }

    if (this.i >= STEPS.length) { this.finish(); return; }
    if (moved) this._render();
  }

  _render() {
    if (!this.el) return;
    const step = STEPS[this.i];
    this.el.classList.add('vis');
    this._seen.add(this.i);
    if (this.textEl) this.textEl.innerHTML = step.text;
    if (this.stepEl) this.stepEl.textContent = `${this.i + 1}/${STEPS.length}`;
    if (this.prevEl) this.prevEl.disabled = this.i === 0;
    if (this.nextEl) this.nextEl.textContent = this.i === STEPS.length - 1 ? 'Done' : 'Next ›';

    // Keyboard hints are desktop-only: body.touch is set on the first real
    // touch pointer and never removed.
    if (this.keysEl) {
      const show = step.keys && !document.body.classList.contains('touch');
      this.keysEl.textContent = show ? step.keys : '';
      this.keysEl.classList.toggle('vis', !!show);
    }

    this._position();
  }

  /**
   * Put the arrow and ring on this step's target.
   *
   * Measured from getBoundingClientRect rather than from coordinates written
   * down here, so it points at wherever the button actually is. A hidden or
   * missing target simply gets no pointer — a step is still readable without
   * one, and an arrow aimed at a zero-size box would sit in the corner.
   */
  _position() {
    if (!this.active || !this.arrowEl || !this.ringEl) return;
    const sel = STEPS[this.i]?.target;
    const el = sel ? document.querySelector(sel) : null;
    const r = el?.getBoundingClientRect();

    if (!r || r.width === 0 || r.height === 0) {
      this.arrowEl.classList.remove('vis');
      this.ringEl.classList.remove('vis');
      return;
    }

    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    this.ringEl.style.left   = `${r.left - 6}px`;
    this.ringEl.style.top    = `${r.top - 6}px`;
    this.ringEl.style.width  = `${r.width + 12}px`;
    this.ringEl.style.height = `${r.height + 12}px`;
    this.ringEl.classList.add('vis');

    // Approach from whichever side has room: an arrow above a button at the
    // top of the screen would be off-screen.
    const above = cy > window.innerHeight / 2;
    this.arrowEl.style.left = `${cx}px`;
    this.arrowEl.style.top  = `${above ? r.top - 10 : r.bottom + 10}px`;
    this.arrowEl.classList.toggle('below', !above);
    this.arrowEl.classList.add('vis');
  }

  /**
   * Flatten the world to the few facts the steps ask about.
   *
   * Opening values are captured on the first sample so a step can ask "did this
   * go UP" rather than "is this non-zero".
   */
  _sample(world, cam) {
    const me = world?.players?.get(world.playerId);
    if (!me?.alive || !me.base) return null;
    const base = me.base;

    if (!this._base) this._base = { mineLevel: base.mineLevel ?? 0 };

    let squads = 0;
    let attacking = false;
    for (const g of world.groupsOf(world.playerId)) {   // MINE only — see header
      if (g.memberIds.length === 0) continue;
      squads++;
      if (g.status === 'attacking') attacking = true;
    }

    // Measured from the per-STEP baseline (see update), not the match baseline.
    const dx = (cam?.x ?? 0) - (this._stepBase?.camX ?? 0);
    const dy = (cam?.y ?? 0) - (this._stepBase?.camY ?? 0);

    return {
      mineLevel:  base.mineLevel ?? 0,
      mineLevel0: this._base.mineLevel,
      squads,
      attacking,
      looked: Math.hypot(dx, dy) > 260,
    };
  }
}
