/**
 * The ways to play. `armies` is people + bots; bots fill whatever is empty.
 */
export const MODES = {
  endless: { name: 'Endless War', armies: 40, teams: 0 },
  last:    { name: 'Last King Standing', armies: 30, teams: 0, wait: 30 },
  team2:   { name: 'Castle War: 2 teams', armies: 32, teams: 2, round: 150 },
  team4:   { name: 'Castle War: 4 teams', armies: 32, teams: 4, round: 150 },
};
export const cleanMode = (m) => (Object.hasOwn(MODES, m) ? m : 'endless');
export const TEAM_NAMES = ['Blue', 'Red', 'Green', 'Gold'];

/** How long the results stay up before a team arena starts its next round. */
export const RESULTS_TIME = 12;
/** Castle War: points a team earns each second for every castle it holds. */
export const CASTLE_POINTS = 0.5;

/** Last King Standing: the storm. It starts late, then never stops. */
export const STORM_START = 40;
export const STORM_CLOSE = 170;      // seconds from first movement to its small ring
export const STORM_SMALL = 380;
export const STORM_END   = 50;       // seconds from the small ring to nothing at all
export function stormRadius(t, full) {
  if (t < STORM_START) return full;
  const k = (t - STORM_START) / STORM_CLOSE;
  if (k < 1) return full + (STORM_SMALL - full) * k;
  return Math.max(0, STORM_SMALL * (1 - (t - STORM_START - STORM_CLOSE) / STORM_END));
}
/** King damage per second outside. Later storms hurt more, so it always ends. */
export const stormDamage = (t) => 9 + t * 0.06;

// Coins. Holding castles is the steady income; the rest are bonuses. Taking a
// castle is easy, so by itself it pays none.
export const COIN = {
  hold: 1, kill: 5, teamWin: 25, teamPlay: 8,
  place: (p, of) => (p === 1 ? 100 : p === 2 ? 60 : p === 3 ? 40 : p <= of / 2 ? 15 : 5),
};
/** Taking the same castle again this soon pays nothing: no farming with a friend. */
export const CAPTURE_AGAIN = 60;

// XP decides the leaderboard and, added up over every game, your level.
export const XP = {
  soldier: 0.5,                      // each enemy soldier your army beats
  capture: 10,
  kill: (score) => 25 + Math.min(300, score * 0.15),
  place: (p, of) => Math.round((of - p) * 6) + (p === 1 ? 150 : 0),
  teamWin: 50,
};
