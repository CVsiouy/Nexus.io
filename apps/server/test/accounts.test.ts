import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateKeyPair, SignJWT } from 'jose';
import { Accounts, view } from '../src/accounts.js';
import { whoIs } from '../src/identity.js';
import { createApi } from '../src/api.js';
// @ts-expect-error plain JavaScript
import { SKINS, GIFTS, upgradeCost, BUFFS, xpForLevel } from '@basewar/army-sim';

const DAY = 86_400_000, T = 20_000 * DAY;
const book = () => new Accounts(':memory:');
const counts = (b: Accounts, now: number) => Object.fromEntries((b.stats(30, now).rows as any[]).filter((r) => r.day === Math.floor(now / DAY)).map((r) => [r.name, r.n]));

test('a guest is found again by their secret and by nothing else', () => {
  const b = book(), g = b.createGuest(T);
  assert.equal(b.byToken(g.token, T)?.id, g.account.id);
  for (const no of ['', null, undefined, 5, {}, g.token + 'x', g.token.slice(1), 'A'.repeat(43)]) assert.equal(b.byToken(no, T), null);
});

test('buying is decided by the record, not by asking nicely', () => {
  const b = book(), { account: { id } } = b.createGuest(T), r = () => b.byId(id)!.record;
  assert.equal(b.act(id, 'skin', 1), false, 'no level, no coins');
  assert.equal(b.act(id, 'upgrade', 0), false);
  b.earn(id, xpForLevel(4), SKINS[1].price + upgradeCost(0) + BUFFS[1].price);
  assert.ok(b.act(id, 'skin', 1) && b.act(id, 'upgrade', 0) && b.act(id, 'buff', 1));
  assert.deepEqual([r().coins, r().skin, r().up[0], r().buffs[1]], [0, 1, 1, 1]);
  assert.equal(b.act(id, 'buff', 1), false, 'broke');
  b.earn(id, 1e9, 1e9);
  for (const [what, i] of [['skin', SKINS.findIndex((s: any) => s.paid)], ['skin', 99], ['skin', -1], ['buff', 99], ['upgrade', -1], ['coins', 5]] as const) assert.equal(b.act(id, what, i), false, `${what} ${i}`);
  assert.deepEqual(b.takeBuffs(id), ['guard']);
  assert.deepEqual(b.takeBuffs(id), [], 'used up');
});

test('daily gift: once a day, 5 to 20 over a week, gentle with missed days', () => {
  const b = book(), { account: { id } } = b.createGuest(T), take = (d: number) => { const c = b.byId(id)!.record.coins; b.act(id, 'gift', 0, T + d * DAY); return b.byId(id)!.record.coins - c; };
  assert.deepEqual([0, 0, 1, 2, 3, 4, 5, 6, 7].map(take), [5, 0, 7, 9, 12, 14, 17, 20, 20]);
  assert.equal(take(9), 20, 'one day missed: no further, but no loss');
  assert.equal(take(12), 17, 'two missed: one step back');
  assert.equal(take(60), GIFTS[0]);
  assert.equal(take(20), 0, 'a clock set back earns nothing');
});

test('signing in keeps the guest record, then merges the next one', () => {
  const b = book(), phone = b.createGuest(T), pc = b.createGuest(T);
  b.earn(phone.account.id, 1000, 50);
  const one = b.signIn('google', 'G1', phone.token, T);
  assert.ok(one.fresh && one.account.id === phone.account.id && one.account.record.coins === 50);
  assert.equal(b.byToken(phone.token, T), null, 'the old secret stops working');
  b.earn(pc.account.id, 500, 30); b.act(pc.account.id, 'gift', 0, T);
  const two = b.signIn('google', 'G1', pc.token, T);
  assert.equal(two.fresh, false);
  assert.deepEqual([two.account.id, two.account.record.xp, two.account.record.coins], [one.account.id, 1500, 80], 'the gift is not added');
  assert.equal(b.byId(pc.account.id), null, 'the guest record is gone, so it cannot be merged twice');
  // Somebody else at the same computer must not take over the first person's record.
  const other = b.signIn('google', 'G2', two.token, T);
  assert.notEqual(other.account.id, two.account.id);
  assert.equal(other.account.record.coins, 0);
  assert.equal(b.byId(two.account.id)!.google, 'G1');
});

test('deleting removes the record and every way in; old guests go by themselves', () => {
  const b = book(), g = b.createGuest(T), old = b.createGuest(T), m = b.signIn('google', 'X', undefined, T);
  b.forget(g.account.id);
  assert.equal(b.byToken(g.token, T), null);
  b.tidy(T + 181 * DAY);
  assert.equal(b.byId(old.account.id), null);
  assert.ok(b.byId(m.account.id), 'people who signed in are kept longer');
});

test('people who come back the next day are counted once', () => {
  const b = book(), g = b.createGuest(T + 1000), me = () => b.byId(g.account.id)!;
  b.playing(me(), T + 1000); b.playing(me(), T + 2000);
  assert.equal(counts(b, T).players, 1);
  b.playing(me(), T + DAY); b.playing(me(), T + DAY + 5);
  assert.deepEqual([counts(b, T + DAY).players, counts(b, T + DAY)['back next day']], [1, 1]);
  b.playing(me(), T + 2 * DAY);
  assert.equal(counts(b, T + 2 * DAY)['back next day'], undefined);
});

test('the browser is not shown our bookkeeping', () => {
  const v: any = view(book().createGuest(T).account, T);
  assert.deepEqual(v.gift, { streak: 1, coins: 5 });
  assert.equal(v.tomorrow, 7);
  for (const k of ['gifts', 'google', 'id']) assert.ok(!(k in v), k);
});

// ── Sign-in notes ────────────────────────────────────────────────────────────
const real = await generateKeyPair('RS256'), fake = await generateKeyPair('RS256');
const issuers = {
  google: { audience: 'us', issuer: ['https://accounts.google.com', 'accounts.google.com'], keys: async () => real.publicKey as any },
  crazygames: { audience: '77', keys: async () => real.publicKey as any },
};
const now = Math.floor(Date.now() / 1000);
const note = (claims: any, key = real.privateKey, exp = now + 600) => new SignJWT(claims).setProtectedHeader({ alg: 'RS256' }).setIssuedAt(now).setExpirationTime(exp).sign(key);
const good = { iss: 'https://accounts.google.com', aud: 'us', sub: '123' };

test('only a genuine, current note written for us is believed', async () => {
  assert.equal(await whoIs(issuers, 'google', await note(good)), '123');
  assert.equal(await whoIs(issuers, 'crazygames', await note({ gameId: '77', userId: 'u' })), 'u');
  const none = Buffer.from('{"alg":"none"}').toString('base64url') + '.' + Buffer.from(JSON.stringify({ ...good, exp: now + 600, iat: now })).toString('base64url') + '.';
  const bad: [any, string, string][] = [
    ['google', await note(good, fake.privateKey), 'signed by someone else'], ['google', await note({ ...good, aud: 'other site' }), 'for another site'],
    ['google', await note({ ...good, iss: 'https://evil.com' }), 'wrong issuer'], ['google', await note(good, real.privateKey, now - 600), 'expired'],
    ['google', await note({ ...good, sub: undefined }), 'nobody'], ['google', none, 'unsigned'], ['google', 'junk', 'junk'],
    ['crazygames', await note({ gameId: '78', userId: 'u' }), 'another game'], ['constructor', await note(good), 'made-up provider'], ['toString', 'x', 'made-up provider'],
  ];
  for (const [p, c, why] of bad) await assert.rejects(whoIs(issuers, p, c), why);
});

// ── Over the wire ────────────────────────────────────────────────────────────
async function serve(ads = false) {
  const accounts = book();
  const api = createApi({ accounts, issuers, googleClientId: 'us', statsKey: 'secret', ads, originAllowed: (o) => o === 'https://basewar.io' });
  const s = http.createServer(async (q, r) => { if (!await api(q, r, q.url!.split('?')[0])) { r.writeHead(404); r.end(); } });
  await new Promise<void>((ok) => s.listen(0, ok));
  const base = `http://127.0.0.1:${(s.address() as any).port}`;
  const call = async (name: string, body: any = {}, token = '', origin = 'https://basewar.io', more = {}) => {
    const r = await fetch(`${base}/api/${name}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { Origin: origin, ...(token && { Authorization: 'Bearer ' + token }), ...more } });
    return { status: r.status, ...(await r.json() as any) };
  };
  return { accounts, base, call, stop: () => s.close() };
}

test('a whole visit over HTTP', async () => {
  const { accounts, call, base, stop } = await serve();
  try {
    const s = await call('start', { from: 'reddit.com' });
    assert.deepEqual([s.google, s.me], ['us', null], 'looking around creates no record');
    const g = await call('guest');
    assert.equal(g.token.length, 43);
    assert.equal((await call('guest', {}, g.token)).token, undefined, 'one is enough');
    assert.equal((await call('do', { what: 'gift' }, g.token)).me.coins, 5);
    assert.equal((await call('do', { what: 'gift' }, g.token)).ok, false);
    for (const i of ['1', 1.5, null, { a: 1 }, 1e99]) assert.equal((await call('do', { what: 'skin', i }, g.token)).ok, i === 1.5 ? false : false);
    const id = accounts.byToken(g.token)!.id;
    accounts.lifeOver(id, 10, 40);
    assert.equal((await call('double', {}, g.token)).coins, 0, 'no adverts, nothing to double');
    const l = await call('login', { provider: 'google', credential: await note(good) }, g.token);
    assert.deepEqual([l.status, l.me.coins, l.me.signedIn], [200, 5, 'google']);
    assert.equal((await call('login', { provider: 'google', credential: 'x' }, l.token)).status, 401);
    assert.equal((await call('me', {}, g.token)).me, null);
    await call('forget', {}, l.token);
    assert.equal((await call('me', {}, l.token)).me, null);
    // The owner's numbers.
    assert.equal((await fetch(base + '/api/stats')).status, 403);
    assert.equal((await fetch(base + '/api/stats', { headers: { Authorization: 'Bearer nope' } })).status, 403);
    const st: any = await (await fetch(base + '/api/stats', { headers: { Authorization: 'Bearer secret' } })).json();
    const n = Object.fromEntries(st.rows.map((r: any) => [r.name, r.n]));
    assert.deepEqual([n.visitors, n['from reddit.com'], n.new, n['signed up']], [1, 1, 1, 1]);
  } finally { stop(); }
});

test('strangers and nonsense are turned away', async () => {
  const { call, base, accounts, stop } = await serve(true);
  try {
    assert.equal((await call('guest', {}, '', 'https://evil.com')).status, 403);
    assert.equal((await call('do', { what: 'gift' })).status, 401);
    assert.equal((await call('constructor')).status, 404);
    assert.equal((await call('start', '{bad')).status, 400);
    assert.equal((await call('start', 'x'.repeat(9000))).status, 413);
    assert.equal((await fetch(base + '/api/start')).status, 404);
    await call('start', { from: '<script>' }, '', undefined, { 'user-agent': 'b' }); await call('start', { from: { a: 1 } }, '', undefined, { 'user-agent': 'c' });
    assert.ok(!(accounts.stats().rows as any[]).some((r) => r.name.startsWith('from ')));
    const g = await call('guest'), id = accounts.byToken(g.token)!.id;
    accounts.lifeOver(id, 10, 40);
    assert.deepEqual([(await call('double', {}, g.token)).coins, (await call('double', {}, g.token)).coins], [40, 0], 'an advert doubles one life, once');
    // The real address is the last one: the first can be made up to dodge limits.
    let last = 200; for (let i = 0; i < 305 && last === 200; i++) last = (await call('guest', {}, '', undefined, { 'x-forwarded-for': `9.9.9.${i}, 1.2.3.4` })).status;
    assert.equal(last, 429);
    assert.equal((await call('guest', {}, '', undefined, { 'x-forwarded-for': '5.6.7.8' })).status, 200);
  } finally { stop(); }
});
