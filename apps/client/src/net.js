import { Client } from 'colyseus.js';
import { AMSG, ARMY_PROTOCOL, ARMY_ROOM, decodeArmy } from '@basewar/protocol';

/**
 * Two ways to play behind one interface: LocalGame (inside this browser) and
 * OnlineGame (the real server). Everything above only uses these methods.
 */
class Game {
  ping = 0;
  roomId = null;
  constructor(handlers) { this.handlers = handlers; }
  emit(name, ...a) { if (!this.closed) this.handlers[name]?.(...a); }
  input(msg) { if (msg) this.send(AMSG.INPUT, msg); }
  card(i) { this.send(AMSG.CARD, i); }
  respawn() { this.send(AMSG.RESPAWN, 0); }
  receive(t, d) {
    if (t === AMSG.SNAPSHOT) {
      let snap;
      try { snap = decodeArmy(d); } catch (err) { this.emit('lost', err.message); return; }
      this.emit('snapshot', snap);
    } else if (t === AMSG.WELCOME) { this.roomId = d.room; this.emit('welcome', d); }
    else if (t === AMSG.ROSTER) this.emit('roster', d);
    else if (t === AMSG.EVENTS) this.emit('events', d);
  }
}

export class LocalGame extends Game {
  online = false;
  /** @param who `{ mode, name, kit }` to play, or null to just watch bots. */
  constructor(handlers, who) {
    super(handlers);
    this.worker = new Worker(new URL('./game.worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => this.receive(data.t, data.d);
    this.worker.onerror = (e) => console.error('[game] game thread failed:', e.message);
    this.send('start', who);
  }
  send(t, d) { this.worker.postMessage({ t, d }); }
  close() { this.closed = true; this.worker.terminate(); }
}

export class OnlineGame extends Game {
  online = true;
  /** Resolves with a connected game, or throws within `timeout` ms. */
  static async connect(url, { mode, name, token, room }, handlers, timeout = 5000) {
    const g = new OnlineGame(handlers), client = new Client(url), options = { mode, name, token, protocol: ARMY_PROTOCOL };
    let late = false;
    const anywhere = () => client.joinOrCreate(ARMY_ROOM, options);
    // A friend's arena may have filled up or finished by now: play anyway.
    const joining = room ? client.joinById(room, options).catch(anywhere) : anywhere();
    // If we already gave up, don't leave a ghost king standing on the server.
    joining.then((r) => { if (late) r.leave(); }, () => {});
    g.room = await Promise.race([
      joining,
      new Promise((_, no) => setTimeout(() => { late = true; no(new Error('timed out')); }, timeout)),
    ]);
    for (const t of [AMSG.WELCOME, AMSG.SNAPSHOT, AMSG.EVENTS, AMSG.ROSTER]) {
      g.room.onMessage(t, (d) => g.receive(t, d));
    }
    g.room.onMessage(AMSG.PING, (t) => {
      const rtt = performance.now() - t;
      g.ping = g.ping ? g.ping * 0.7 + rtt * 0.3 : rtt;
    });
    const probe = () => g.send(AMSG.PING, performance.now());
    probe();
    g.timer = setInterval(probe, 2000);
    g.room.onLeave(() => { clearInterval(g.timer); g.emit('lost', 'connection closed'); g.closed = true; });
    return g;
  }
  send(t, d) { if (!this.closed) this.room.send(t, d); }
  close() { if (this.closed) return; this.closed = true; clearInterval(this.timer); this.room.leave(); }
}
