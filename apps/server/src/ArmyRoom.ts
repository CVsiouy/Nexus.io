import { Room, Client } from '@colyseus/core';
// @ts-expect-error: the rules are plain JavaScript so the browser can run them too.
import { ArmySim, MODES, cleanMode, TICK_MS } from '@basewar/army-sim';
import {
  AMSG, ARMY_PROTOCOL, ARMY_RATE_LIMIT, ARMY_SNAPSHOT_TICKS, Viewer,
  encodeArmy, readInput, rosterOf, eventsFor,
} from '@basewar/protocol';
import { log } from './log.js';
import { originAllowed } from './config.js';
import {
  tickDuration, encodeDuration, roomsActive, playersConnected, botsActive,
  snapshotBytes, commands, roomErrors, joins, disconnects, applyDelta,
} from './metrics.js';

/**
 * One arena, in any of the game's modes.
 *
 * Endless and team arenas can be entered at any moment. Last King Standing
 * gathers players first, then shuts its doors, and the arena closes after its
 * one battle. Every arena closes by itself once the last person has gone.
 */
export class ArmyRoom extends Room {
  private sim!: any;
  private ticks = 0;
  private due = 0;
  private closing = false;
  private seats = new Map<string, { viewer: Viewer; budget: number; since: number; lives: number }>();
  private lastPlayers = 0;
  private lastBots = 0;

  onCreate(options: any) {
    const mode = cleanMode(options?.mode);
    if (options?.mode !== mode) throw new Error('Unknown game mode.');
    this.sim = new ArmySim({ mode });
    this.maxClients = MODES[mode].armies;
    this.setPatchRate(null as any);         // we send our own snapshots
    roomsActive.inc();

    this.onMessage(AMSG.INPUT, (c, raw) => this.guard(c, (id) => {
      const i = readInput(raw);
      if (!i) return false;
      this.sim.input(id, i);
      return true;
    }));
    this.onMessage(AMSG.CARD, (c, raw) => this.guard(c, (id) =>
      Number.isInteger(raw) && this.sim.pickCard(id, raw)));
    this.onMessage(AMSG.RESPAWN, (c) => this.guard(c, (id) => {
      const ok = this.sim.respawn(id);
      if (ok) this.seats.get(c.sessionId)!.lives++;
      return ok;
    }));
    this.onMessage(AMSG.PING, (c, t) => this.guard(c, () => {
      if (typeof t !== 'number') return false;
      c.send(AMSG.PING, t);
      return true;
    }));

    this.setSimulationInterval((ms) => this.advance(ms), TICK_MS);
    this.clock.setInterval(() => {
      for (const s of this.seats.values()) s.budget = ARMY_RATE_LIMIT;
    }, 1000);
    this.gauges();
    log.info('arena created', { room: this.roomId, mode });
  }

  onAuth(_c: Client, _o: unknown, request: any) {
    const origin = request?.headers?.origin;
    if (!originAllowed(origin)) {
      joins.inc({ result: 'badOrigin' });
      log.warn('refused a connection from an unapproved origin', { origin: String(origin) });
      throw new Error('This game server does not serve that website.');
    }
    return true;
  }

  onJoin(client: Client, options: any) {
    if (options?.protocol !== ARMY_PROTOCOL) {
      joins.inc({ result: 'protocolMismatch' });
      throw new Error('This page is out of date. Please reload.');
    }
    const a = this.sim.join(client.sessionId, options?.name, options?.kit);
    if (!a) { joins.inc({ result: 'full' }); throw new Error('This arena is full.'); }
    joins.inc({ result: 'ok' });
    this.seats.set(client.sessionId, {
      viewer: new Viewer(a.id), budget: ARMY_RATE_LIMIT, since: Date.now(), lives: 1,
    });
    client.send(AMSG.WELCOME, { id: a.id, room: this.roomId, mode: this.sim.mode, roster: rosterOf(this.sim) });
    this.gauges();
  }

  /**
   * Leaving is final. A life lasts a minute or two, so holding a seat for
   * someone who may never return costs more than starting them afresh.
   */
  onLeave(client: Client, consented: boolean) {
    const s = this.seats.get(client.sessionId);
    if (!s) return;
    // Did they choose to play again? The first question to ask of any new game.
    log.info('player left', { room: this.roomId, mode: this.sim.mode, lives: s.lives, seconds: Math.round((Date.now() - s.since) / 1000) });
    this.sim.leave(s.viewer.id);
    this.seats.delete(client.sessionId);
    disconnects.inc({ kind: consented ? 'consented' : 'dropped' });
    this.gauges();
  }

  onDispose() {
    applyDelta(playersConnected, -this.lastPlayers);
    applyDelta(botsActive, -this.lastBots);
    roomsActive.dec();
    log.info('arena closed', { room: this.roomId });
  }

  /** Flood protection, then the action, then a note of how it went. */
  private guard(c: Client, act: (id: number) => boolean) {
    const s = this.seats.get(c.sessionId);
    if (!s) return;
    if (s.budget <= 0) { commands.inc({ result: 'ratelimited' }); return; }
    s.budget--;
    commands.inc({ result: act(s.viewer.id) ? 'accepted' : 'refused' });
  }

  /**
   * Timers never fire exactly on time. Counting the real time that passed keeps
   * the battle running at the same speed as the players' own screens; without
   * it the two drift apart and kings appear to slip.
   */
  private advance(ms: number) {
    this.due = Math.min(TICK_MS * 4, this.due + ms);
    while (this.due >= TICK_MS) { this.due -= TICK_MS; this.tick(); }
    if (this.sim.mode !== 'last' || this.closing) return;
    if (this.sim.phase !== 'wait' && !this.locked) this.lock();
    if (this.sim.phase === 'over') {
      this.closing = true;
      this.clock.setTimeout(() => this.disconnect(), 25_000);
    }
  }

  private tick() {
    const t0 = performance.now();
    try {
      this.sim.step();
    } catch (err: any) {
      roomErrors.inc();
      log.error('arena step failed', { room: this.roomId, err: err?.stack ?? String(err) });
      return;
    }
    tickDuration.observe(performance.now() - t0);

    const events = this.sim.drainEvents();
    if (events.length) {
      const roster = events.filter((e: any) => e.t === 'roster');
      if (roster.length) {
        const all = rosterOf(this.sim);
        this.broadcast(AMSG.ROSTER, roster.map((e: any) => all[e.id]));
      }
      const rest = events.filter((e: any) => e.t !== 'roster');
      const all = rest.filter((e: any) => e.to === undefined);
      if (all.length === rest.length) { if (all.length) this.broadcast(AMSG.EVENTS, all); }
      else for (const c of this.clients) {
        const s = this.seats.get(c.sessionId), mine = s && eventsFor(rest, s.viewer.id);
        if (mine?.length) c.send(AMSG.EVENTS, mine);
      }
    }

    if (++this.ticks % ARMY_SNAPSHOT_TICKS) return;
    const e0 = performance.now();
    for (const c of this.clients) {
      const s = this.seats.get(c.sessionId);
      if (!s) continue;
      const bytes = encodeArmy(this.sim, s.viewer);
      snapshotBytes.inc(bytes.byteLength);
      c.send(AMSG.SNAPSHOT, bytes);
    }
    encodeDuration.observe(performance.now() - e0);
  }

  private gauges() {
    const players = this.seats.size, bots = this.sim.armies.length - players;
    this.setMetadata({ players });
    applyDelta(playersConnected, players - this.lastPlayers);
    applyDelta(botsActive, bots - this.lastBots);
    this.lastPlayers = players; this.lastBots = bots;
  }
}
