import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as sim from '@basewar/sim';

/**
 * Every name the client imports from @basewar/sim must actually be exported.
 *
 * WHY THIS EXISTS
 *
 * Removing walls deleted `cellPositions` from the sim's exports, but
 * GameRenderer.js still imported it. In an ES module a missing named export is
 * a HARD failure at load time — the browser refuses the module, the renderer
 * never constructs, and the game shows a blank screen. The whole client was
 * unbootable.
 *
 * The suite passed 139/139 through all of it, because nothing here loads the
 * renderer: the tests exercise the simulation, and the simulation was fine. So
 * "tests are green" said nothing at all about whether the game ran.
 *
 * `vite build` did not catch it either — it completed without failing.
 *
 * This is the cheapest thing that would have caught it: read every client
 * source file, pull the names out of its `@basewar/sim` imports, and check each
 * one against what the package really exports. No bundler, no browser, no
 * module loading.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC  = path.resolve(HERE, '../src');

/** Every .js file under apps/client/src. */
function sourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(p));
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

/**
 * Named imports from '@basewar/sim' in one file.
 *
 * Deliberately a regex rather than a parser: this has to stay cheap enough that
 * nobody is tempted to delete it, and the import syntax it looks for is the
 * only form the client actually uses. A namespace import would be missed, and
 * that is an acceptable blind spot — `import * as sim` cannot fail this way.
 */
function namedSimImports(src) {
  const names = [];
  const re = /import\s*\{([^}]+)\}\s*from\s*['"]@basewar\/sim['"]/g;
  let m;
  while ((m = re.exec(src))) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (name) names.push(name);
    }
  }
  return names;
}

test('every name the client imports from @basewar/sim is exported', () => {
  const exported = new Set(Object.keys(sim));
  assert.ok(exported.size > 0, 'the sim package exported nothing — the test itself is broken');

  const missing = [];
  for (const file of sourceFiles(SRC)) {
    const rel = path.relative(SRC, file);
    for (const name of namedSimImports(fs.readFileSync(file, 'utf8'))) {
      if (!exported.has(name)) missing.push(`${rel} imports '${name}'`);
    }
  }

  assert.deepEqual(missing, [],
    `these imports would throw at module load in the browser:\n  ${missing.join('\n  ')}`);
});
