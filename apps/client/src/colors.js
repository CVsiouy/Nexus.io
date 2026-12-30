/** Colours only, no 3D library, so the rest of the page can use them too. */
export const MY_COLOR = 0x2f7bff;
export const TEAM_COLORS = [0x2f7bff, 0xf0443a, 0x2fae48, 0xf0a818];
/** The same colours, light enough to read as words on a dark panel. */
export const TEAM_TEXT = ['#8fc1ff', '#ffa198', '#93e6a2', '#ffd684'];

/** A steady colour per army. Blues are skipped: blue always means you. */
export function armyColor(id, mine) {
  if (mine) return MY_COLOR;
  let h = (id * 0.381966) % 1;
  h = h * 0.76 + (h * 0.76 > 0.5 ? 0.24 : 0);
  const l = 0.5 + (id % 3) * 0.05, s = 0.72, a = s * Math.min(l, 1 - l);
  const c = (n) => { const k = (n + h * 12) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return (c(0) << 16) | (c(8) << 8) | c(4);
}
export const css = (hex) => '#' + hex.toString(16).padStart(6, '0');
