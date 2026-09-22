import test from 'node:test';
import assert from 'node:assert/strict';
import { Simulation, TICK_MS } from '../Simulation.js';
import { AISystem } from '../systems/AISystem.js';
import {
  WORLD_SIZE, BOSS_COUNT, BOSS_FIRST_MS, BOSS_STAGGER_MS, BOSS_GOLD_REWARD,
  BOSS_GOLD_REWARD_RICH, BOSS_REWARD_RICH_AT,
  BOSS_MAX_SQUADS, BOSS_SQUAD_SIZE, GROUP_MAX_SIZE,
} from '../constants.js';
import { goldRate } from '../systems/ProgressionSystem.js';

const quiet = { error: () => {}, warn: () => {}, log: () => {} };
const run = (sim, sec) => { for (let i = 0; i < (sec * 1000) / TICK_MS; i++) sim.step(TICK_MS); };

/*
 * This file was walls-and-bosses. Walls were removed from the game entirely on
 * 2026-09-22, and with them eleven tests that covered ring geometry, breaching
 * and collision:
 *
 *   every slot of an intact ring is solid
 *   destroying one cell opens exactly that sector and no other
 *   an enemy cannot walk through a standing section
 *   an enemy CAN walk through the breach
 *   somebody already inside is free to move around
 *   leaving is never blocked
 *   an incomplete ring still blocks where it stands (the old bug)
 *   soldiers do not end up inside a walled base in a real match
 *   after breaching the outer ring, the NEXT ring becomes the obstacle
 *   a ring only blocks the bearings where it still stands
 *   a defending squad stays inside its own wall instead of marching out
 *   a boss starts walled and never repairs or rebuilds it
 *
 * Listed rather than quietly dropped: several encoded bugs that took real
 * effort to find — partial rings that stopped blocking once one cell fell, and
 * defenders marching out in front of their own wall so a big squad fared worse
 * than a small one. If walls ever return, they return with these.
 *
 * What remains is the boss, which no longer has a ring of its own.
 */

/**
 * Run with the players unable to interfere.
 *
 * Bots genuinely go for bosses, which is the point — but a test that wants to
 * observe a boss over several minutes has to stop them killing it first.
 * Sweeping away non-boss soldiers each tick leaves the boss alone without
 * disabling any of its own behaviour.
 */
function runUndisturbed(sim, sec) {
  for (let i = 0; i < (sec * 1000) / TICK_MS; i++) {
    sim.step(TICK_MS);
    for (const [id, s] of sim.state.soldiers) {
      if (s.ownerId !== 'boss') { sim.state.soldiers.delete(id); sim.state.freeId(id); }
    }
  }
}

test('bosses appear on schedule, not on a repeating timer', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  assert.equal(sim.state.bosses.size, 0, 'no boss should exist at the start');

  runUndisturbed(sim, (BOSS_FIRST_MS / 1000) - 5);
  assert.equal(sim.state.bossesSpawned, 0, 'the first boss arrived early');

  runUndisturbed(sim, 10);
  assert.equal(sim.state.bossesSpawned, 1, 'the first boss should have appeared');
  assert.equal(sim.state.bosses.size, 1);

  runUndisturbed(sim, BOSS_STAGGER_MS / 1000);
  assert.equal(sim.state.bossesSpawned, BOSS_COUNT, 'the second boss should have appeared');

  // And no more, ever — they are a fixed set, not a repeating spawn.
  runUndisturbed(sim, 400);
  assert.equal(sim.state.bossesSpawned, BOSS_COUNT, 'more bosses spawned than BOSS_COUNT');
});

test('a boss never moves', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  run(sim, (BOSS_FIRST_MS / 1000) + 5);
  const boss = [...sim.state.bosses.values()][0];
  const at0 = { ...boss.position };

  run(sim, 180);
  assert.equal(boss.position.x, at0.x, 'the boss drifted in x');
  assert.equal(boss.position.y, at0.y, 'the boss drifted in y');
});

test('a boss never heals', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  runUndisturbed(sim, (BOSS_FIRST_MS / 1000) + 5);
  const boss = [...sim.state.bosses.values()][0];

  boss.hp = boss.maxHp * 0.4;
  const hurt = boss.hp;
  runUndisturbed(sim, 200);
  assert.ok(boss.hp <= hurt, `the boss regenerated: ${hurt} → ${boss.hp}`);
});

test('a boss garrison is defensive, capped, and never leaves', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  runUndisturbed(sim, (BOSS_FIRST_MS / 1000) + 400);

  const bossGroups = [...sim.state.groups.values()].filter(g => g.ownerId === 'boss');
  assert.ok(bossGroups.length > 0, 'the boss never grew a garrison');
  assert.ok(bossGroups.length <= BOSS_COUNT * BOSS_MAX_SQUADS,
    `boss garrison exceeded its cap: ${bossGroups.length} squads`);

  for (const g of bossGroups) {
    assert.equal(g.status, 'defending', 'a boss squad went on the offensive');
    assert.equal(g.formed, false, 'a boss squad became deployable');
    assert.ok(g.guardPos, 'a boss squad has no point to guard');
  }
});

test('killing a boss grants permanent income, bounded by the number of bosses', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  run(sim, (BOSS_FIRST_MS / 1000) + 5);

  const boss = [...sim.state.bosses.values()][0];
  const killer = sim.state.players.get('p0');
  const rateBefore = goldRate(killer.base);

  boss.hp = 0;
  boss.lastAttackerId = 'p0';
  sim.step(TICK_MS);

  assert.equal(sim.state.bosses.size, 0, 'the boss was not removed');
  assert.equal(killer.base.bossBonus, BOSS_GOLD_REWARD);
  assert.ok(goldRate(killer.base) > rateBefore, 'the reward did not raise income');

  // The ceiling is what makes ongoing income safe here: only BOSS_COUNT exist.
  assert.ok(killer.base.bossBonus <= BOSS_COUNT * BOSS_GOLD_REWARD);
});

test('a boss garrison dies with its boss', () => {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  runUndisturbed(sim, (BOSS_FIRST_MS / 1000) + 120);

  const boss = [...sim.state.bosses.values()][0];
  const before = [...sim.state.soldiers.values()].filter(s => s.ownerId === 'boss').length;
  assert.ok(before > 0, 'expected a garrison to exist');

  boss.hp = 0;
  boss.lastAttackerId = 'p0';
  sim.step(TICK_MS);
  sim.step(TICK_MS);

  const after = [...sim.state.soldiers.values()].filter(s => s.ownerId === 'boss').length;
  assert.ok(after < before, 'the garrison outlived its boss');
});

test('bots do commit to bosses, and bosses are beatable', () => {
  // The old boss was effectively unkillable: it wandered away from whoever was
  // fighting it and the bots had no notion of it at all.
  let killed = 0, spawned = 0;
  for (let m = 0; m < 4; m++) {
    const sim = new Simulation({ mode: 'ffa', logger: quiet });
    for (let t = 0; t < (16 * 60 * 1000) / TICK_MS; t++) {
      sim.step(TICK_MS);
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'bossSpawned') spawned++;
        if (ev.type === 'bossKilled') killed++;
      }
      if (sim.matchResult()) break;
    }
  }
  assert.ok(spawned > 0, 'no bosses spawned at all');
  assert.ok(killed > 0, `bots never killed a boss (${killed}/${spawned}) — it is not beatable`);
});

test('boss kill credit stays with the killing blow, not the last swing of the tick', () => {
  // Deaths are reaped at the END of the tick, so every attacker still swinging
  // at a boss keeps landing hits on the corpse first. Credit used to be
  // overwritten by each of them, which handed the reward to whoever happened
  // to resolve last — the reason the boss bonus seemed to arrive at random.
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  run(sim, (BOSS_FIRST_MS / 1000) + 5);

  const boss   = [...sim.state.bosses.values()][0];
  const combat = sim._systems.combat;
  const [a, b] = [...sim.state.players.keys()];
  assert.ok(a && b, 'expected at least two players');

  const blow = { ownerId: a, damage: boss.hp, groupId: null, type: 'grunt' };
  const late = { ownerId: b, damage: 500,     groupId: null, type: 'grunt' };

  combat._dealDamage(sim.state, blow, boss, 0, false);
  assert.equal(boss.hp, 0, 'the first hit should have killed the boss');
  assert.equal(boss.lastAttackerId, a, 'the killing blow was not credited');

  combat._dealDamage(sim.state, late, boss, 0, false);
  assert.equal(boss.lastAttackerId, a, 'a hit on a corpse stole the kill credit');
  assert.ok(!boss.contrib.has(b), 'damage to a corpse counted toward the XP split');

  // And the reward must follow the real killer through the death sweep.
  sim.step(TICK_MS);
  assert.equal(sim.state.players.get(a).base.bossBonus, BOSS_GOLD_REWARD);
  assert.equal(sim.state.players.get(b).base.bossBonus, 0, 'the corpse-hitter was paid');
});

/*
 * The +2 / +1 boundary, pinned in both directions.
 *
 * Reported as unreliable twice. It was, once: `lastAttackerId` was overwritten
 * by every hit including hits on an already-dead boss, so credit went to
 * whoever resolved last in the tick (fixed in f85f750). The taper itself was
 * always correct, and this test exists so nobody has to take that on trust
 * again — measured across the boundary rather than read off the source.
 *
 * The exact-6.00 case is the one worth having: BOSS_REWARD_RICH_AT is a `>=`
 * comparison, so landing exactly on it must give the REDUCED reward. An
 * accidental `>` would pass every other case here and fail only that one.
 */
test('the boss reward tapers at exactly BOSS_REWARD_RICH_AT, not near it', () => {
  for (const target of [3.2, 5.99, 6.0, 6.01, 9.0]) {
    const sim = new Simulation({ mode: 'ffa', logger: quiet });
    run(sim, (BOSS_FIRST_MS / 1000) + 5);

    const boss = [...sim.state.bosses.values()][0];
    assert.ok(boss, 'no boss spawned to kill');
    const killer = sim.state.players.get('p0');

    // Solve for the miningBonus that puts goldRate exactly on `target`,
    // whatever level and multipliers the run happened to produce.
    const mult = killer.base.goldMult ?? 1;
    const withoutMining = goldRate(killer.base) - (killer.base.miningBonus ?? 0) * mult;
    killer.base.miningBonus = (target - withoutMining) / mult;
    killer.base.bossBonus = 0;

    const before = goldRate(killer.base);
    boss.hp = 0;
    boss.lastAttackerId = 'p0';
    sim.step(TICK_MS);

    const expected = before >= BOSS_REWARD_RICH_AT ? BOSS_GOLD_REWARD_RICH : BOSS_GOLD_REWARD;
    assert.equal(killer.base.bossBonus, expected,
      `at ${before.toFixed(2)} gold/sec the reward should be ${expected}`);
  }
});
