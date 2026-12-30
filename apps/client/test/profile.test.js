import test from 'node:test';
import assert from 'node:assert/strict';
import { Profile } from '../src/profile.js';
import { SKINS, UPGRADE_MAX, upgradeCost, xpForLevel } from '../../../packages/army-sim/index.js';

const shelf = (start = {}) => { const v = { ...start }; return { v, getItem: (k) => v[k] ?? null, setItem: (k, x) => { v[k] = x; } }; };

test('without a server, progress is kept in the browser and survives a reload', async () => {
  const s = shelf(), p = new Profile(s);
  p.earn(xpForLevel(5), SKINS[1].price + upgradeCost(0));
  assert.equal(p.level, 5);
  assert.ok(await p.do('skin', 1) && await p.do('upgrade', 0) && await p.do('gift'));
  assert.equal(await p.do('gift'), false);
  const q = new Profile(s);
  assert.deepEqual([q.coins, q.r.skin, q.r.up[0], q.level, q.gift, q.tomorrow], [5, 1, 1, 5, null, 7]);
});

test('damaged or hostile saves become a fresh start, not a crash', () => {
  for (const raw of ['', '{', 'null', '5', '[]', '{"xp":"x","coins":-5,"owned":"abc","skin":99,"up":{"0":900},"buffs":7,"name":7}']) {
    const p = new Profile(shelf({ 'basewar.record': raw, 'basewar.prefs': raw, 'basewar.profile': raw }));
    assert.ok(p.level >= 1 && p.coins >= 0 && p.r.skin === 0 && p.r.up.every((u) => u <= UPGRADE_MAX) && p.name === '', raw);
  }
});

test('premium skins cannot be claimed by editing the save', async () => {
  const paid = SKINS.findIndex((s) => s.paid);
  const p = new Profile(shelf({ 'basewar.record': JSON.stringify({ xp: 1e9, coins: 1e9, owned: [paid, 1], skin: paid }) }));
  assert.equal(p.skinState(paid), 'paid');
  assert.equal(await p.do('skin', paid), false);
  assert.deepEqual([p.r.skin, p.r.owned.includes(1)], [0, true]);
});

test('with a server, it decides; without an answer nothing is bought', async () => {
  const s = shelf(); let up = true; const asked = [];
  const p = new Profile(s, 'https://x', async (url, o) => {
    asked.push([url.split('/').pop(), o.headers.Authorization]);
    if (!up) throw new TypeError('offline');
    return { ok: true, json: async () => (url.endsWith('guest') ? { token: 'T', me: { coins: 0 } } : { ok: true, me: { coins: 7, buffs: [1] } }) };
  });
  assert.ok(await p.do('buff', 0));
  assert.deepEqual(asked, [['guest', undefined], ['do', 'Bearer T']]);
  assert.deepEqual([p.coins, p.r.buffs[0], s.v['basewar.token']], [7, 1, 'T']);
  up = false;
  p.r.coins = 1e6;
  assert.equal(await p.do('buff', 0), false);
  assert.equal(p.online, false);
  assert.equal(new Profile(s, 'https://x').coins, 7, 'the last known record is shown meanwhile');
});
