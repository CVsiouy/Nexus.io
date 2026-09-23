/**
 * Everything the diplomacy panel's BUTTONS depend on, as one string.
 *
 * ── Why this exists as its own function ─────────────────────────────────────
 *
 * The panel repaints every frame, because the truce countdown in it is live.
 * The first version rebuilt the button list on every one of those frames, and
 * that made the whole panel unclickable.
 *
 * The reason is worth knowing, because it produces no error and looks exactly
 * like a CSS or z-index problem: a browser fires `click` only when the
 * pointerdown and the pointerup land on the SAME element. Replace the buttons
 * sixty times a second and they never do — the element you pressed is gone by
 * the time you lift your finger. Every press silently goes nowhere.
 *
 * So the panel now compares this signature and rebuilds only when it moves.
 * Between rebuilds the buttons are the same DOM nodes you pressed, and the
 * countdown is written into existing text instead.
 *
 * It lives in its own file so the property that makes the panel clickable —
 * "this does not change from frame to frame on its own" — can be tested
 * without a browser. That property is the whole fix, and it is not otherwise
 * observable from outside a running game.
 *
 * @param {object} world  a WorldView
 * @param {string} id     the player whose panel is open
 * @returns {string}
 */
export function diploSignature(world, id) {
  if (!world || !id) return '';
  const me = world.playerId;

  // Who you could ask them to attack. Sorted, so that a change in Map
  // iteration order is not mistaken for a change in the choices on offer.
  const others = [...world.players.values()]
    .filter(p => p.alive && p.id !== id && p.id !== me)
    .map(p => p.id)
    .sort();

  return [
    id,
    world.hasPact(me, id) ? 'peace' : 'war',
    world.myPacts().length,
    others.join(','),
  ].join('|');
}
