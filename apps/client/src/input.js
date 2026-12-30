import { isTypingInto } from './dom.js';

/**
 * One idea, three devices: point where you want to go, press to charge.
 *   mouse     king runs toward the pointer, click = charge
 *   keyboard  WASD / arrows, space = charge
 *   touch     drag anywhere, second finger or the button = charge
 */
const KEYS = {
  KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};

export class Input {
  constructor(el, { onCharge, onCard }) {
    this.held = new Set();
    this.mouse = null;
    this.stick = null;
    this.enabled = false;
    this.knob = document.getElementById('stick');

    addEventListener('keydown', (e) => {
      if (!this.enabled || isTypingInto(e)) return;
      if (KEYS[e.code]) { this.held.add(e.code); e.preventDefault(); }
      if (e.code === 'Space') { if (!e.repeat) onCharge(); e.preventDefault(); }
      const n = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
      if (n >= 0) onCard(n);
    });
    addEventListener('keyup', (e) => this.held.delete(e.code));
    // Alt-tabbing away with a key down would otherwise leave the king running.
    addEventListener('blur', () => { this.held.clear(); this._drop(); });

    el.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') { this.mouse = { x: e.clientX, y: e.clientY }; this.held.clear(); }
      else if (this.stick?.id === e.pointerId) this._drag(e);
    });
    el.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      if (e.pointerType === 'mouse') { this.mouse = { x: e.clientX, y: e.clientY }; if (e.button === 0) onCharge(); return; }
      this.mouse = null;
      el.setPointerCapture?.(e.pointerId);
      if (this.stick) { onCharge(); return; }
      this.stick = { id: e.pointerId, ox: e.clientX, oy: e.clientY, dx: 0, dy: 0 };
      this.knob.style.cssText = `display:block;left:${e.clientX}px;top:${e.clientY}px`;
      this.knob.firstElementChild.style.transform = '';
    });
    const up = (e) => { if (this.stick?.id === e.pointerId) this._drop(); };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _drag(e) {
    const s = this.stick;
    s.dx = e.clientX - s.ox; s.dy = e.clientY - s.oy;
    const d = Math.hypot(s.dx, s.dy);
    // Dragging past the edge pulls the base along, so reversing is instant.
    if (d > 60) { s.ox += s.dx * (1 - 60 / d); s.oy += s.dy * (1 - 60 / d); }
    const k = Math.min(1, 45 / (d || 1));
    this.knob.style.left = s.ox + 'px'; this.knob.style.top = s.oy + 'px';
    this.knob.firstElementChild.style.transform = `translate(${s.dx * k}px,${s.dy * k}px)`;
  }
  _drop() { this.stick = null; this.knob.style.display = 'none'; }

  /** @returns {{angle:number|null, move:number}} angle null = no direction in mind. */
  read(view, king) {
    let x = 0, y = 0;
    for (const k of this.held) { x += KEYS[k][0]; y += KEYS[k][1]; }
    if (this.held.size) return x || y ? { angle: Math.atan2(y, x), move: 1 } : { angle: null, move: 0 };
    if (this.stick) {
      const d = Math.hypot(this.stick.dx, this.stick.dy);
      return d < 9 ? { angle: null, move: 0 } : { angle: Math.atan2(this.stick.dy, this.stick.dx), move: 1 };
    }
    if (this.mouse && king) {
      const p = view.groundAt(this.mouse.x, this.mouse.y);
      const d = Math.hypot(p.x - king.x, p.y - king.y);
      // Pointer on your own king = stand still and let the army close round you.
      return { angle: Math.atan2(p.y - king.y, p.x - king.x), move: d < 30 ? 0 : Math.min(1, d / 80) };
    }
    return { angle: null, move: 0 };
  }
}
