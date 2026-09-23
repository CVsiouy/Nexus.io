import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, TICK_MS } from '../Simulation.js';
import {
  upgradeCost, buyUpgrade, buildSpeedMult, fortifyEdge,
} from '../systems/ProgressionSystem.js';
import { goldRate } from '../systems/ProgressionSystem.js';
import {
  SQUAD_BATCH, MAX_FORTIFY_LEVEL, BOSS_FIRST_MS, BOSS_WARN_MS,
} from '../constants.js';

const quiet = { error: () => {}, warn: () => {}, log: () => {} };
const seat = (sim, id = 'p0') => sim.state.players.get(id);

/*
 * Three repeatable upgrades competing for one pool of gold, plus batch release
 * and the boss warning.
 *
 * FORTIFY is the one that carries weight beyond its own numbers: it is the only
 * thing in the game that rewards defending, and it exists because combat was
 * otherwise pure arithmetic — whoever brought more soldiers won, and there was
 * nothing to spend gold on that changed that.
 */

test('each upgrade raises the thing it claims to, and costs more each time', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  const base = seat(sim).base;
  base.gold = 1e6;

  const rate0  = goldRate(base);
  const speed0 = buildSpeedMult(base);
  const hp0    = base.maxHp;

  assert.ok(buyUpgrade(sim.state, base, 'mine'));
  assert.ok(goldRate(base) > rate0, 'mine should raise gold/sec');

  assert.ok(buyUpgrade(sim.state, base, 'barracks'));
  assert.ok(buildSpeedMult(base) < speed0, 'barracks should shorten build time');

  assert.ok(buyUpgrade(sim.state, base, 'fortify'));
  assert.ok(base.maxHp > hp0, 'fortify should raise max HP');

  // Granted, not derived: buying protection while damaged must actually help.
  // Deriving maxHp from the level would leave a base at 40% still at 40%.
  const before = base.hp;
  buyUpgrade(sim.state, base, 'fortify');
  assert.ok(base.hp > before, 'fortify should heal by what it adds');

  // Rising cost, so nobody maxes everything.
  const c1 = upgradeCost(base, 'mine');
  buyUpgrade(sim.state, base, 'mine');
  assert.ok(upgradeCost(base, 'mine') > c1, 'each purchase should cost more');
});

test('an upgrade is refused when it is unaffordable or maxed', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  const base = seat(sim).base;

  base.gold = 0;
  assert.equal(buyUpgrade(sim.state, base, 'mine'), false, 'bought with no gold');

  base.gold = 1e6;
  for (let i = 0; i < MAX_FORTIFY_LEVEL; i++) assert.ok(buyUpgrade(sim.state, base, 'fortify'));
  assert.equal(upgradeCost(base, 'fortify'), null, 'a maxed branch should report no cost');
  assert.equal(buyUpgrade(sim.state, base, 'fortify'), false, 'bought past the cap');

  // An unknown branch must fail rather than silently doing nothing expensive.
  assert.equal(buyUpgrade(sim.state, base, 'nonsense'), false);
  assert.equal(upgradeCost(base, 'nonsense'), null);
});

test('fortify only helps at your own base, and only if you bought it', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  const base = seat(sim).base;

  const [atk0, def0] = fortifyEdge(base);
  assert.equal(atk0, 1, 'an unfortified base must fight exactly as before');
  assert.equal(def0, 1);

  base.gold = 1e6;
  buyUpgrade(sim.state, base, 'fortify');
  const [atk1, def1] = fortifyEdge(base);
  assert.ok(atk1 > 1, 'fortify should raise damage dealt at home');
  assert.ok(def1 < 1, 'fortify should lower damage taken at home');
});

// NOTE: a test named "a rally point sends new batches out instead of massing
// at home" stood here from a4dbfb6 until the diplomacy pass. It planted a
// flag, waited for a batch, and asserted the squad left home. Rally points
// were removed as unused; what replaces it is the inverse check — that a new
// batch now always guards home, and that the command is gone for good.
test('a new batch guards home, and rally is no longer a command', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  const me = seat(sim);
  me.isBot = false;
  me.base.gold = 1e6;

  sim.applyCommand('p0', { t: 'queue', unit: 'grunt', n: 1 });
  const mine = () => [...sim.state.groups.values()].filter(g => g.ownerId === 'p0');
  for (let i = 0; i < 600 && mine().length === 0; i++) sim.step(TICK_MS);

  const g = mine()[0];
  assert.ok(g, 'a batch should have come out');
  assert.equal(g.memberIds.length, SQUAD_BATCH);
  assert.equal(g.status, 'defending', 'a fresh batch holds the base');

  // The sim must not quietly still honour the old command: a stale client
  // sending it should be rejected, not silently succeed.
  const res = sim.applyCommand('p0', { t: 'rally', x: 100, y: 100 });
  assert.equal(res.ok, false, 'rally is no longer a command the sim accepts');
  assert.equal(me.base.rallyX, undefined, 'and it leaves no field behind');
});

test('a boss is announced before it exists, at the place it will appear', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  let warn = null, spawn = null;

  for (let t = 0; t < (BOSS_FIRST_MS + 5000) / TICK_MS; t++) {
    sim.step(TICK_MS);
    for (const ev of sim.drainEvents()) {
      if (ev.type === 'bossIncoming' && !warn) warn = { at: sim.state.time, ...ev.data };
      if (ev.type === 'bossSpawned' && !spawn) spawn = { at: sim.state.time, ...ev.data };
    }
  }

  assert.ok(warn, 'no warning was ever emitted');
  assert.ok(spawn, 'the boss never spawned');
  assert.equal(spawn.at - warn.at, BOSS_WARN_MS, 'the lead time should be exactly BOSS_WARN_MS');

  // The warning is only useful if you can march at it — so it must name the
  // place the boss actually turns up.
  assert.ok(Math.abs(warn.x - spawn.x) < 1 && Math.abs(warn.y - spawn.y) < 1,
    'the warned position did not match the spawn');
});
