/** Real connections to a real server:  node test/armyLive.mjs */
import { Client } from 'colyseus.js';
import { decodeArmy, AMSG, ARMY_PROTOCOL } from '@basewar/protocol';
const url = process.env.SERVER_URL ?? 'ws://localhost:2567';
let bad = 0;
const ok = (c, m) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) bad++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function person(name, more = {}) {
  const p = { bytes: 0, snaps: 0, roster: [], events: [] };
  p.room = await new Client(url).joinOrCreate('army', { mode: 'endless', name, protocol: ARMY_PROTOCOL, ...more });
  p.room.onMessage(AMSG.WELCOME, (w) => { p.id = w.id; p.roster = w.roster; });
  p.room.onMessage(AMSG.SNAPSHOT, (b) => { p.bytes += b.byteLength; p.snaps++; p.last = decodeArmy(b); });
  p.room.onMessage(AMSG.ROSTER, (l) => l.forEach((r) => { p.roster[r.id] = r; }));
  p.room.onMessage(AMSG.EVENTS, (e) => p.events.push(...e));
  p.room.onMessage(AMSG.PING, () => {});
  p.me = () => p.last.armies.find((a) => a.id === p.id);
  return p;
}
const [a, b, c] = await Promise.all(['Ana', '<img src=x>', ''].map(person));
await wait(800);
ok(a.room.roomId === b.room.roomId && b.room.roomId === c.room.roomId, 'three people land in the same arena');
ok(new Set([a.id, b.id, c.id]).size === 3, 'each has their own king');
ok(a.roster[b.id].name === 'img src=x' && a.roster[c.id].name === 'King', 'names are cleaned: ' + a.roster[b.id].name);
ok(a.roster.filter((r) => !r.bot).length === 3, 'everyone sees three real players');
const x0 = a.me().x, y0 = a.me().y;
const out = Math.atan2(2600 - y0, 2600 - x0);
a.room.send(AMSG.INPUT, [out, 1, 0, 1]);
await wait(1000);
const went = Math.hypot(a.me().x - x0, a.me().y - y0);
ok(went > 150 && went < 280, `steering moves the king (${went.toFixed(0)})`);
for (const junk of [null, [NaN, 1, 1, 1], ['a'], { a: 1 }]) { b.room.send(AMSG.INPUT, junk); b.room.send(AMSG.CARD, junk); b.room.send(AMSG.RESPAWN, junk); }
for (let i = 0; i < 500; i++) b.room.send(AMSG.INPUT, [0, 1, 1, i & 255]);
await wait(700);
ok(b.snaps > 10 && Number.isFinite(b.me()?.x ?? 1), 'junk and flooding are survived');
const s0 = a.snaps, b0 = a.bytes; await wait(5000);
const rate = (a.snaps - s0) / 5, kb = (a.bytes - b0) / 5 / 1024;
ok(rate > 9 && rate < 11, `snapshots ${rate.toFixed(1)}/s`);
ok(kb < 8, `traffic ${kb.toFixed(1)} KB/s`);
// An oversized message gets its sender disconnected, and nobody else.
const d = await person('Big'); let code = 0; d.room.onLeave((c) => { code = c; });
d.room.send(AMSG.INPUT, 'x'.repeat(5000)); await wait(700);
const s1 = a.snaps; await wait(500);
ok(code === 1009 && a.snaps > s1, `an oversized message disconnects only its sender (${code})`);
await b.room.leave(); await wait(500);
ok(a.roster[b.id].bot, 'a bot takes over when someone leaves');
let refused = ''; try { await new Client(url).joinOrCreate('army', { mode: 'endless', protocol: 999 }); await wait(500); } catch (e) { refused = e.message; }
ok(/out of date/.test(refused), 'an outdated page is told to reload');
let odd = ''; try { await new Client(url).joinOrCreate('army', { mode: 'hax', protocol: ARMY_PROTOCOL }); } catch (e) { odd = e.message; }
ok(/Unknown/.test(odd), 'made-up modes are refused');
const [t1, t2, l1, l2] = await Promise.all([person('T1', { mode: 'team2' }), person('T2', { mode: 'team2' }), person('L1', { mode: 'last' }), person('L2', { mode: 'last', kit: { skin: 2, level: 7, up: [99] } })]);
await wait(600);
ok(t1.room.roomId === t2.room.roomId && t1.room.roomId !== a.room.roomId && l1.room.roomId !== t1.room.roomId, 'each mode has its own arenas');
ok(t1.roster[t1.id].team !== t1.roster[t2.id].team, 'two people are put on opposite teams');
ok(l1.last.round.phase === 'wait' && l1.last.round.left > 25 && l1.roster[l2.id].skin === 2, 'the battle waits for more players');
const pal = new Client(url); const joined = await pal.joinById(a.room.roomId, { mode: 'endless', name: 'Pal', protocol: ARMY_PROTOCOL });
ok(joined.roomId === a.room.roomId, 'an invite link leads to the same arena');
await Promise.all([a, c, t1, t2, l1, l2].map((p) => p.room.leave()).concat(joined.leave()));
console.log(bad ? `${bad} FAILED` : 'all good'); process.exit(bad ? 1 : 0);
