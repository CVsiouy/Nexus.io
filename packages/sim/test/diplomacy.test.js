import test from 'node:test';
import assert from 'node:assert/strict';

import { Simulation, TICK_MS } from '../Simulation.js';
import { GameState } from '../GameState.js';
import { Soldier } from '../entities.js';
import { addSoldierToNearestGroup } from '../systems/GroupSystem.js';
import { PACT_MS, MAX_PACTS, PROPOSAL_MS, TRUCE_REFUSE_RATIO } from '../constants.js';

const quiet = { error() {}, warn() {} };

/**
 * Diplomacy.
 *
 * What is actually being guarded here is not "does a truce exist" but the
 * three rules that stop it being a win button:
 *
 *   • the leader can never buy peace,
 *   • a bot that likes its odds says no,
 *   • you may hold only MAX_PACTS at once.
 *
 * Plus the one that makes a truce mean anything mechanically: while it holds,
 * the two sides' soldiers genuinely will not fight.
 */

/** Seat p0 as the human and quieten everyone else so nothing drifts. */
function stage(mode = 'ffa') {
  const sim = new Simulation({ mode, logger: quiet });
  const me = sim.state.players.get('p0');
  me.isBot = false;
  return { sim, me };
}

/** Give a player an army of `n` soldiers standing on their own base. */
function army(sim, playerId, n) {
  const base = sim.state.players.get(playerId).base;
  for (let i = 0; i < n; i++) {
    const s = new Soldier(sim.state.newId(), playerId, 'grunt',
      base.position.x + (i % 5) * 6, base.position.y + Math.floor(i / 5) * 6);
    sim.state.soldiers.set(s.id, s);
  }
}

/** Nobody is ahead, so the leader rule never decides a test by accident. */
function levelScores(sim) {
  for (const [, p] of sim.state.players) p.base.xpEarned = 0;
}

test('a bot that is behind accepts a truce, and the truce stops the fighting', () => {
  const { sim, me } = stage();
  levelScores(sim);
  // They are weaker than us, so by the ratio rule they take the deal.
  army(sim, 'p0', 10);
  army(sim, 'p1', 2);

  assert.ok(sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' }).ok);
  assert.ok(sim.state.hasPact('p0', 'p1'), 'a truce should have been struck');

  // The point of the pact: the engine no longer considers them enemies, so
  // every combat scan, threat count and targeting pass says the same thing.
  assert.equal(sim.state.areEnemies('p0', 'p1'), false);
  assert.equal(sim.state.areEnemies('p1', 'p0'), false, 'and from their side too');
  assert.equal(sim.state.areEnemies('p0', 'p2'), true, 'others are unaffected');
});

test('a bot that likes its odds refuses', () => {
  const { sim } = stage();
  levelScores(sim);
  army(sim, 'p0', 1);
  army(sim, 'p1', 30);      // far beyond TRUCE_REFUSE_RATIO

  // The command itself succeeds — asking is always allowed. What we are
  // checking is the answer, not whether the message was accepted.
  assert.ok(sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' }).ok);
  assert.equal(sim.state.hasPact('p0', 'p1'), false, 'a winning bot has no reason to agree');
  assert.ok(TRUCE_REFUSE_RATIO > 1, 'and the threshold is above parity by design');
});

test('the leader cannot buy peace', () => {
  const { sim } = stage();
  levelScores(sim);
  // Weak in soldiers, so the ratio rule alone would say yes…
  army(sim, 'p0', 1);
  army(sim, 'p1', 5);
  // …but clearly ahead on the board, which is the rule that decides.
  sim.state.players.get('p0').base.xpEarned = 9999;

  sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' });
  assert.equal(sim.state.hasPact('p0', 'p1'), false,
    'whoever is winning must not be able to truce their way to the clock');
});

test('you may only hold MAX_PACTS truces at once', () => {
  const { sim } = stage();
  levelScores(sim);
  army(sim, 'p0', 6);
  for (const id of ['p1', 'p2', 'p3', 'p4']) army(sim, id, 1);

  let struck = 0;
  for (const id of ['p1', 'p2', 'p3', 'p4']) {
    sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: id });
    if (sim.state.hasPact('p0', id)) struck++;
  }
  assert.equal(struck, MAX_PACTS, 'the cap is what stops peace with everybody');
  assert.equal(sim.state.pactCount('p0'), MAX_PACTS);

  const res = sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p5' });
  assert.equal(res.ok, false);
  assert.match(res.reason, /truces/, 'and the refusal says why, in words');
});

test('a truce lapses on its own, and cannot be renewed straight away', () => {
  const { sim } = stage();
  levelScores(sim);
  army(sim, 'p0', 6);
  army(sim, 'p1', 2);

  sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' });
  assert.ok(sim.state.hasPact('p0', 'p1'));

  for (let t = 0; t < PACT_MS + TICK_MS * 2; t += TICK_MS) sim.step(TICK_MS);

  assert.equal(sim.state.hasPact('p0', 'p1'), false, 'it should have run out');
  assert.equal(sim.state.areEnemies('p0', 'p1'), true, 'and hostility resumes');

  const res = sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' });
  assert.equal(res.ok, false, 'the cooldown stops an instant renewal');
});

test('breaking a truce is permanent: they never make another with you', () => {
  const { sim } = stage();
  levelScores(sim);
  army(sim, 'p0', 6);
  army(sim, 'p1', 2);

  sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' });
  assert.ok(sim.state.hasPact('p0', 'p1'));

  assert.ok(sim.applyCommand('p0', { t: 'diplo', kind: 'break', to: 'p1' }).ok);
  assert.equal(sim.state.hasPact('p0', 'p1'), false);
  assert.equal(sim.state.areEnemies('p0', 'p1'), true);

  // Not merely on cooldown — gone for the rest of the match. The clock is
  // pushed forward rather than stepped, so the wait cannot quietly end the
  // match: six soldiers against two settles long before any cooldown does,
  // and then the refusal would read "they are eliminated" and prove nothing.
  sim.state.time += PACT_MS * 2;
  const res = sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' });
  assert.equal(res.ok, false);
  assert.match(res.reason, /trust/, 'the reason should name the betrayal');
});

test('a bot takes on a target it can handle, and refuses one it cannot', () => {
  const { sim } = stage();
  levelScores(sim);
  army(sim, 'p0', 4);
  army(sim, 'p1', 10);   // the one being asked
  army(sim, 'p2', 3);    // a target it can beat
  army(sim, 'p3', 40);   // a target far beyond it

  assert.ok(sim.applyCommand('p0', { t: 'diplo', kind: 'sic', to: 'p1', at: 'p2' }).ok);
  assert.equal(sim.state.players.get('p1')._urgeId, 'p2', 'it should take the easy one');

  sim.applyCommand('p0', { t: 'diplo', kind: 'sic', to: 'p1', at: 'p3' });
  assert.equal(sim.state.players.get('p1')._urgeId, 'p2',
    'and refusing leaves the earlier agreement untouched rather than overwriting it');
});

test('a bot will not turn on someone it has its own truce with', () => {
  const { sim } = stage();
  levelScores(sim);
  army(sim, 'p0', 4);
  army(sim, 'p1', 10);
  army(sim, 'p2', 2);

  // p1 and p2 make peace directly, without us in it.
  sim.state.pacts.set(GameState.pactKey('p1', 'p2'), sim.state.time + PACT_MS);

  sim.applyCommand('p0', { t: 'diplo', kind: 'sic', to: 'p1', at: 'p2' });
  assert.equal(sim.state.players.get('p1')._urgeId, undefined,
    'a bot that broke its word on request would make every pact worthless');
});

test('a human is sent an offer rather than answered on the spot', () => {
  const { sim } = stage();
  levelScores(sim);
  const them = sim.state.players.get('p1');
  them.isBot = false;                       // two humans in the match
  army(sim, 'p0', 5);
  army(sim, 'p1', 5);

  assert.ok(sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' }).ok);
  assert.equal(sim.state.hasPact('p0', 'p1'), false, 'nothing is agreed until they answer');
  assert.equal(sim.state.proposals.length, 1);

  assert.ok(sim.applyCommand('p1', { t: 'diplo', kind: 'accept', to: 'p0' }).ok);
  assert.ok(sim.state.hasPact('p0', 'p1'), 'accepting is what makes it real');
  assert.equal(sim.state.proposals.length, 0, 'and the offer leaves the table');
});

test('an unanswered offer expires instead of hanging there forever', () => {
  const { sim } = stage();
  levelScores(sim);
  sim.state.players.get('p1').isBot = false;

  sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' });
  assert.equal(sim.state.proposals.length, 1);

  for (let t = 0; t < PROPOSAL_MS + TICK_MS * 2; t += TICK_MS) sim.step(TICK_MS);
  assert.equal(sim.state.proposals.length, 0);

  // And answering a dead offer is refused rather than quietly forming a pact
  // the proposer stopped expecting minutes ago.
  const res = sim.applyCommand('p1', { t: 'diplo', kind: 'accept', to: 'p0' });
  assert.equal(res.ok, false);
});

/**
 * The two behavioural claims, measured rather than asserted about.
 *
 * Everything above checks the bookkeeping — that a pact exists, that a rule
 * refused. These two check that any of it reaches the game.
 */

test('under a truce, two armies standing on each other do not fight', () => {
  // Counted by ID, not by total headcount: p1 is a bot and keeps building
  // through the twenty seconds, so "how many soldiers exist at the end" can
  // come out ABOVE what was placed and says nothing about who died.
  const fight = (truce) => {
    const placed = [];
    const { sim } = stage();
    levelScores(sim);
    // Both armies in one heap midway between the bases, well inside every
    // engagement radius there is — so if hostility survives anywhere, here is
    // where it shows.
    const a = sim.state.players.get('p0').base.position;
    const b = sim.state.players.get('p1').base.position;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    for (const [id, off] of [['p0', -30], ['p1', 30]]) {
      for (let i = 0; i < 12; i++) {
        const s = new Soldier(sim.state.newId(), id, 'grunt',
          mx + off + (i % 4) * 7, my + Math.floor(i / 4) * 7);
        sim.state.soldiers.set(s.id, s);
        placed.push(s.id);
      }
    }
    if (truce) {
      sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' });
      assert.ok(sim.state.hasPact('p0', 'p1'), 'the truce must hold for this to mean anything');
    }
    for (let t = 0; t < 20000; t += TICK_MS) sim.step(TICK_MS);
    return placed.filter(id => (sim.state.soldiers.get(id)?.hp ?? 0) > 0).length;
  };

  const atWar = fight(false);
  const atPeace = fight(true);
  assert.ok(atWar < 24, `without a truce somebody should die (24 -> ${atWar})`);
  assert.equal(atPeace, 24, 'under a truce nobody should, however close they stand');
});

test('an honoured request changes who a bot marches on', () => {
  // Only p1 thinks, so every other base's defence stays exactly as placed.
  // Left as bots they out-build each other, and then the force budget — not
  // the request — is what decides, which measures nothing.
  const build = () => {
    const sim = new Simulation({ mode: 'ffa', logger: quiet });
    for (const [, p] of sim.state.players) { p.base.xpEarned = 0; p.isBot = (p.id === 'p1'); }
    const put = (id, n) => {
      const b = sim.state.players.get(id).base;
      for (let i = 0; i < n; i++) {
        const s = new Soldier(sim.state.newId(), id, 'grunt',
          b.position.x + (i % 6) * 7, b.position.y + Math.floor(i / 6) * 7);
        sim.state.soldiers.set(s.id, s);
        // Through the real group path: the AI commands squads, and loose
        // soldiers are invisible to its force budget, so it never attacks.
        addSoldierToNearestGroup(sim.state, s);
      }
      for (const [, g] of sim.state.groups) if (g.ownerId === id) g.formed = true;
    };
    put('p1', 40);
    for (const id of ['p0', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']) put(id, 2);
    return sim;
  };

  const firstTarget = (sim) => {
    for (let t = 0; t < 30000; t += TICK_MS) {
      sim.step(TICK_MS);
      for (const [, g] of sim.state.groups) {
        if (g.ownerId !== 'p1' || g.status !== 'attacking') continue;
        const owner = sim.state.resolve(g.targetId)?.ownerId;
        if (owner && owner !== 'p1') return owner;
      }
    }
    return null;
  };

  // The FURTHEST base, worked out from the map rather than hard-coded: bases
  // are laid out per match, and an earlier version of this asserted the
  // unprompted pick was p0 — which held until a run where p2 happened to sit
  // three units nearer.
  const layout = build();
  const home = layout.state.players.get('p1').base.position;
  const far = [...layout.state.players.values()]
    .filter(p => p.id !== 'p1')
    .sort((a, b) => {
      const da = (a.base.position.x - home.x) ** 2 + (a.base.position.y - home.y) ** 2;
      const db = (b.base.position.x - home.x) ** 2 + (b.base.position.y - home.y) ** 2;
      return db - da;
    })[0].id;

  const unprompted = firstTarget(build());
  assert.ok(unprompted, 'it should attack somebody');
  assert.notEqual(unprompted, far, 'unprompted, it does not cross the map for the furthest base');

  const asked = build();
  assert.ok(asked.applyCommand('p0', { t: 'diplo', kind: 'sic', to: 'p1', at: far }).ok);
  assert.equal(firstTarget(asked), far, 'asked, it crosses the map instead');
});

test('a pact reads the same from either direction', () => {
  const { sim } = stage();
  // The key is sorted, so this is really a test that one fact is stored once.
  sim.state.pacts.set(GameState.pactKey('p3', 'p1'), sim.state.time + PACT_MS);
  assert.ok(sim.state.hasPact('p1', 'p3'));
  assert.ok(sim.state.hasPact('p3', 'p1'));
  assert.equal(GameState.pactKey('p1', 'p3'), GameState.pactKey('p3', 'p1'));
});

test('truces ride the snapshot so every client can see them', () => {
  const { sim } = stage();
  levelScores(sim);
  army(sim, 'p0', 6);
  army(sim, 'p1', 2);
  sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' });

  const pacts = sim.getSnapshot().pacts;
  assert.equal(pacts.length, 1);
  assert.deepEqual([pacts[0].a, pacts[0].b].sort(), ['p0', 'p1']);
  assert.ok(pacts[0].msLeft > 0 && pacts[0].msLeft <= PACT_MS);
});

test('you cannot speak for someone else, or to nobody', () => {
  const { sim } = stage();
  assert.equal(sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p0' }).ok, false);
  assert.equal(sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p99' }).ok, false);
  assert.equal(sim.applyCommand('p0', { t: 'diplo', kind: 'sic', to: 'p1', at: 'p1' }).ok, false);
  assert.equal(sim.applyCommand('p0', { t: 'diplo', kind: 'nonsense', to: 'p1' }).ok, false);
});
