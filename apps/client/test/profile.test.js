import test from 'node:test';
import assert from 'node:assert/strict';
import { Profile } from '../src/profile.js';
import { SKINS, UPGRADE_MAX, upgradeCost, xpForLevel } from '../../../packages/army-sim/index.js';

const shelf = (start) => { let v = start ?? null; return { getItem: () => v, setItem: (_, x) => { v = x; }, get raw() { return v; } }; };

test('progress survives a reload', () => {
  const s = shelf(), p = new Profile(s);
  p.earn(xpForLevel(5), 1000 + upgradeCost(0));
  assert.equal(p.level, 5);
  assert.ok(p.takeSkin(1) && p.upgrade(0));
  const q = new Profile(s);
  assert.equal(q.coins, 1000 - SKINS[1].price);
  assert.deepEqual([q.skin, q.up[0], q.level, q.owned.has(1)], [1, 1, 5, true]);
  assert.deepEqual(q.kit().up[0], 1);
});

test('nothing is bought without the level and the coins', () => {
  const p = new Profile(shelf());
  p.earn(0, 1e6);
  assert.equal(p.skinState(7), 'locked');
  assert.equal(p.takeSkin(7), false);
  p.coins = 5; p.xp = xpForLevel(50);
  assert.equal(p.skinState(7), 'poor');
  assert.equal(p.takeSkin(7), false);
  assert.equal(p.upgrade(0), false);
  p.coins = 1e6;
  for (let i = 0; i < UPGRADE_MAX; i++) assert.ok(p.upgrade(0));
  assert.equal(p.upgrade(0), false, 'capped');
});

test('premium skins cannot be earned, or claimed by editing the save', () => {
  const paid = SKINS.findIndex((s) => s.paid);
  const p = new Profile(shelf(JSON.stringify({ xp: 1e9, coins: 1e9, owned: [paid, 1], skin: paid })));
  assert.equal(p.skinState(paid), 'paid');
  assert.equal(p.takeSkin(paid), false);
  assert.deepEqual([p.skin, p.owned.has(paid), p.owned.has(1)], [0, false, true]);
});

test('damaged or hostile saves become a fresh start, not a crash', () => {
  for (const raw of ['', '{', 'null', '5', '[]', '{"xp":"x","coins":-5,"owned":"abc","skin":99,"up":{"0":900},"name":7}']) {
    const p = new Profile(shelf(raw));
    assert.ok(p.level >= 1 && p.coins >= 0 && p.skin === 0 && p.up.every((u) => u <= UPGRADE_MAX), raw);
  }
});

test('a daily gift, once a day, growing with a streak', () => {
  const p = new Profile(shelf()), day = (d) => new Date(2026, 0, d, 12);
  assert.equal(p.takeGift(day(30)), 40);
  assert.equal(p.takeGift(day(30)), 0);
  assert.equal(p.takeGift(day(31)), 50);
  assert.equal(p.takeGift(day(32)), 60, 'across the end of a month');
  assert.equal(p.takeGift(day(35)), 40, 'missed days start again');
});
