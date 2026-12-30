import { WORLD } from './constants.js';

/**
 * Recruits standing around the map, bucketed into squares so "which ones are
 * near me?" only looks at nearby squares instead of all of them.
 */
const CELL = 200;
const SIDE = Math.ceil(WORLD / CELL);

export class PickupGrid {
  constructor() {
    this.cells = Array.from({ length: SIDE * SIDE }, () => new Set());
    this.count = 0;
    this._free = [];
    this._next = 1;
  }

  _cell(x, y) {
    const cx = Math.max(0, Math.min(SIDE - 1, (x / CELL) | 0));
    const cy = Math.max(0, Math.min(SIDE - 1, (y / CELL) | 0));
    return cy * SIDE + cx;
  }

  add(x, y, v) {
    const id = this._free.length > 200 ? this._free.shift() : this._next++;
    const p = { id, x, y, v, cell: this._cell(x, y) };
    this.cells[p.cell].add(p);
    this.count++;
    return p;
  }

  remove(p) {
    if (!this.cells[p.cell].delete(p)) return false;
    this._free.push(p.id);
    this.count--;
    return true;
  }

  forEachNear(x, y, r, fn) {
    const x0 = Math.max(0, ((x - r) / CELL) | 0), x1 = Math.min(SIDE - 1, ((x + r) / CELL) | 0);
    const y0 = Math.max(0, ((y - r) / CELL) | 0), y1 = Math.min(SIDE - 1, ((y + r) / CELL) | 0);
    const r2 = r * r;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (const p of this.cells[cy * SIDE + cx]) {
          const dx = p.x - x, dy = p.y - y;
          if (dx * dx + dy * dy <= r2) fn(p);
        }
      }
    }
  }
}
