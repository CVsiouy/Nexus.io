import {
  KING_SPEED, SIZE_SLOW, SIZE_SLOW_AT, TURN_RATE, TRAIL, CHARGE_MULT,
  CENTER, ISLAND_R, LAND_SPEED,
} from './constants.js';

/**
 * Movement, kept apart from the rest of the rules because BOTH sides run it:
 * the server to decide where a king really is, and the browser to move your own
 * king the instant you steer instead of waiting for the server's answer. Using
 * the very same code is what keeps the two in agreement.
 */

export const armyRadius = (n) => 16 + 9 * Math.sqrt(Math.max(0, n));

export function kingSpeed(a) {
  const slow = 1 - SIZE_SLOW * (a.n / (a.n + SIZE_SLOW_AT));
  return KING_SPEED * slow * (1 + 0.05 * (a.swift ?? 0)) * (a.onLand ? LAND_SPEED : 1);
}

export function clampToIsland(a) {
  const dx = a.x - CENTER, dy = a.y - CENTER;
  const d = Math.hypot(dx, dy);
  if (d > ISLAND_R) {
    a.x = CENTER + (dx / d) * ISLAND_R;
    a.y = CENTER + (dy / d) * ISLAND_R;
  }
}

/** Move the king one step. `a.angle`/`a.move` are what the player is asking for. */
export function stepKing(a, dt) {
  let tx, ty;
  if (a.chargeT > 0) {
    // Direction is locked for the dash, so a charge can be read and dodged.
    const v = kingSpeed(a) * CHARGE_MULT;
    a.vx = Math.cos(a.dir) * v;
    a.vy = Math.sin(a.dir) * v;
  } else {
    const v = kingSpeed(a) * a.move;
    tx = Math.cos(a.angle) * v;
    ty = Math.sin(a.angle) * v;
    const k = 1 - Math.exp(-TURN_RATE * dt);
    a.vx += (tx - a.vx) * k;
    a.vy += (ty - a.vy) * k;
    if (a.move > 0.05) a.dir = Math.atan2(a.vy, a.vx);
  }
  a.x += a.vx * dt;
  a.y += a.vy * dt;
  clampToIsland(a);
}

/** Let the crowd flow after its king. */
export function stepCrowd(a, dt) {
  const lambda = kingSpeed(a) / (TRAIL * armyRadius(a.n));
  const k = 1 - Math.exp(-lambda * dt);
  a.ax += (a.x - a.ax) * k;
  a.ay += (a.y - a.ay) * k;
}
