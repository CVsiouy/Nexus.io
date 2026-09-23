import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Simulation, TICK_MS } from '@basewar/sim';
import { Soldier } from '@basewar/sim/entities.js';
import { WorldView } from '../src/net/WorldView.js';
import { diploSignature } from '../src/ui/diploSignature.js';

/**
 * The diplomacy panel's buttons must not be rebuilt on every frame.
 *
 * WHY THIS EXISTS
 *
 * The first version of the panel repainted every frame — reasonably, since it
 * shows a live countdown — and rebuilt its buttons each time. That made the
 * entire panel unclickable, and it reported nothing: no error, no warning,
 * just presses that did nothing. A browser fires `click` only when the
 * pointerdown and pointerup land on the SAME element, and an element replaced
 * sixty times a second is never the same element twice.
 *
 * The fix is a signature: rebuild only when what the buttons say changes.
 * So the property this file guards is "the signature is stable while the world
 * is only ticking" — which is exactly the property that makes the panel
 * usable, and which nothing else can observe outside a real browser.
 *
 * Driven through a real simulation and a real WorldView rather than a
 * hand-built fake, because a fake world would trivially be stable and would
 * prove nothing about the real one.
 *
 * The binary encode/decode step is skipped here only because this suite runs
 * under plain `node --test`, which cannot load the TypeScript protocol
 * package. That the truces survive the wire is checked where the other wire
 * tests live, in apps/server/test/snapshot.test.ts.
 */

const quiet = { error() {}, warn() {} };

function staged() {
  const sim = new Simulation({ mode: 'ffa', logger: quiet });
  for (const [, p] of sim.state.players) p.base.xpEarned = 0;
  sim.state.players.get('p0').isBot = false;

  const put = (id, n) => {
    const b = sim.state.players.get(id).base;
    for (let i = 0; i < n; i++) {
      const s = new Soldier(sim.state.newId(), id, 'grunt',
        b.position.x + (i % 5) * 6, b.position.y + Math.floor(i / 5) * 6);
      sim.state.soldiers.set(s.id, s);
    }
  };
  put('p0', 10);
  put('p1', 2);

  const view = new WorldView();
  view.setLocalId('p0');

  let t = 0;
  const push = () => { view.ingest(sim.getSnapshot(), t); t += 100; };
  return { sim, view, push };
}

test('the panel signature holds still while the world just ticks', () => {
  const { sim, view, push } = staged();
  push(); push();
  view.sample(1e9);

  const first = diploSignature(view, 'p1');
  assert.ok(first, 'there should be a signature to compare');

  // Thirty snapshots of ordinary play. Gold moves, soldiers move, the truce
  // countdown ticks — none of which changes what the buttons offer.
  let stable = true;
  for (let i = 0; i < 30; i++) {
    for (let k = 0; k < 4; k++) sim.step(TICK_MS);
    push();
    view.sample(1e9);
    if (diploSignature(view, 'p1') !== first) stable = false;
  }
  assert.ok(stable, 'the buttons would have been rebuilt mid-click');
});

test('but it does move when a truce is struck', () => {
  const { sim, view, push } = staged();
  push(); push();
  view.sample(1e9);
  const before = diploSignature(view, 'p1');

  assert.ok(sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' }).ok);
  assert.ok(sim.state.hasPact('p0', 'p1'), 'the bot should have agreed');
  sim.step(TICK_MS);
  push();
  view.sample(1e9);

  assert.notEqual(diploSignature(view, 'p1'), before,
    'making peace changes what the panel offers, so it must repaint');
});

test('and when somebody you could point them at is eliminated', () => {
  const { sim, view, push } = staged();
  push(); push();
  view.sample(1e9);
  const before = diploSignature(view, 'p1');

  sim.state.players.get('p3').alive = false;
  sim.step(TICK_MS);
  push();
  view.sample(1e9);

  assert.notEqual(diploSignature(view, 'p1'), before,
    'a dead player must leave the "ask them to attack" list');
});

test('a truce is visible on the map, not only in the HUD', () => {
  const { sim, view, push } = staged();
  sim.applyCommand('p0', { t: 'diplo', kind: 'truce', to: 'p1' });
  push(); push();
  view.sample(1e9);

  // What GameRenderer._drawPeaceMark asks before drawing the handshake.
  assert.ok(view.hasPact('p0', 'p1'), 'yours, drawn solid');
  assert.ok(view.hasAnyPact('p1'), 'and theirs, drawn faint');
  assert.equal(view.hasAnyPact('p2'), false, 'nobody else gets a mark');
});

test('_paintDiplomacy returns before it rebuilds anything', () => {
  // A source check, in the same spirit as simImports.test.js.
  //
  // The tests above prove the SIGNATURE is stable. They cannot prove the panel
  // consults it — and the original bug was precisely that nothing did. If a
  // later change drops the guard, every button goes silently dead again with
  // no test failing anywhere, because the damage only exists in a browser.
  const src = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/Game.js'), 'utf8');

  // The DEFINITION, not the first mention: searching for the bare name finds
  // a call site several hundred lines earlier and then checks the wrong code.
  const start = src.indexOf('\n  _paintDiplomacy() {');
  assert.ok(start > 0, 'the method should exist');
  const body = src.slice(start, start + 4000);

  const guard = body.indexOf('=== this._diploSig');
  const rebuild = body.indexOf('replaceChildren');
  assert.ok(guard > 0, '_paintDiplomacy must compare against a stored signature');
  assert.ok(rebuild > 0, 'and it must be the thing that rebuilds the buttons');
  assert.ok(guard < rebuild,
    'the early return has to come BEFORE any rebuild, or it guards nothing');
});
