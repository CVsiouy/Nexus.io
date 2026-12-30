import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
// @ts-expect-error: the rules are plain JavaScript so the browser can run them too.
import { act, cleanRecord, giftFor, GIFTS, levelOf, useBuffs, UPGRADES, UPGRADE_MAX } from '@basewar/army-sim';

/**
 * Players' records: what they earned, own and wear.
 *
 * One SQLite file (a whole database in a single file, built into Node). One
 * game server writes to it, so nothing bigger is needed for a long time.
 *
 * We keep as little about people as possible. A guest is a number. Signing in
 * adds the number Google (or a game portal) uses for them: no email, no name.
 * The secret a browser holds is stored here only as a fingerprint, so a stolen
 * copy of this file can't be used to sign in as anybody.
 */
export type Provider = 'google' | 'crazygames';
export interface Account { id: number; created: number; seen: number; played: number; record: any; google: string | null; crazygames: string | null; double: number }

export const today = (now = Date.now()) => Math.floor(now / 86_400_000);
const GUEST_DAYS = 180, MEMBER_DAYS = 1095;       // unused for this long: deleted
const print = (token: string) => createHash('sha256').update(token).digest('hex');

export class Accounts {
  private db: DatabaseSync;
  private q: Record<string, ReturnType<DatabaseSync['prepare']>>;

  constructor(private file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL,
        seen INTEGER NOT NULL, played INTEGER NOT NULL DEFAULT 0, -- days
        record TEXT NOT NULL, google TEXT UNIQUE, crazygames TEXT UNIQUE,
        double INTEGER NOT NULL DEFAULT 0) STRICT;
      CREATE TABLE IF NOT EXISTS sessions (
        print TEXT PRIMARY KEY, account INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, used INTEGER NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account);
      CREATE TABLE IF NOT EXISTS stats (day INTEGER, name TEXT, n INTEGER NOT NULL, PRIMARY KEY (day, name)) STRICT;`);
    const p = (sql: string) => this.db.prepare(sql);
    this.q = {
      add: p('INSERT INTO accounts (created, seen, record) VALUES (?, ?, ?)'),
      get: p('SELECT * FROM accounts WHERE id = ?'),
      save: p('UPDATE accounts SET record = ?, double = ? WHERE id = ?'),
      played: p('UPDATE accounts SET seen = ?1, played = ?1 WHERE id = ?2'),
      drop: p('DELETE FROM accounts WHERE id = ?'),
      google: p('SELECT * FROM accounts WHERE google = ?'), crazygames: p('SELECT * FROM accounts WHERE crazygames = ?'),
      setGoogle: p('UPDATE accounts SET google = ? WHERE id = ?'), setCrazygames: p('UPDATE accounts SET crazygames = ? WHERE id = ?'),
      open: p('INSERT INTO sessions (print, account, used) VALUES (?, ?, ?)'),
      session: p('SELECT * FROM sessions WHERE print = ?'),
      used: p('UPDATE sessions SET used = ? WHERE print = ?'),
      close: p('DELETE FROM sessions WHERE print = ?'),
      count: p('INSERT INTO stats (day, name, n) VALUES (?, ?, ?) ON CONFLICT (day, name) DO UPDATE SET n = n + excluded.n'),
      stats: p('SELECT day, name, n FROM stats WHERE day >= ? ORDER BY day DESC, n DESC'),
      names: p('SELECT count(*) AS n FROM stats WHERE day = ?'),
      total: p('SELECT count(*) AS n, count(google) AS google, count(crazygames) AS crazygames FROM accounts'),
      oldGuests: p('DELETE FROM accounts WHERE google IS NULL AND crazygames IS NULL AND seen < ?'),
      oldMembers: p('DELETE FROM accounts WHERE seen < ?'),
      oldSessions: p('DELETE FROM sessions WHERE used < ?'),
    };
  }

  close() { this.db.close(); }

  /** Several changes that must all happen, or none of them. */
  private all<T>(f: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = f(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  private read(row: any): Account | null { return row ? { ...row, record: cleanRecord(JSON.parse(row.record)) } : null; }
  byId(id: number) { return this.read(this.q.get.get(id)); }

  // ── Who is this? ───────────────────────────────────────────────────────────

  createGuest(now = Date.now()): { token: string; account: Account } {
    return this.all(() => {
      const id = Number(this.q.add.run(now, today(now), JSON.stringify(cleanRecord(null))).lastInsertRowid);
      this.count('new', 1, now);
      return { token: this.openSession(id, now), account: this.byId(id)! };
    });
  }

  private openSession(id: number, now: number) {
    const token = randomBytes(32).toString('base64url');
    this.q.open.run(print(token), id, today(now));
    return token;
  }

  byToken(token: unknown, now = Date.now()): Account | null {
    if (typeof token !== 'string' || token.length !== 43) return null;
    const p = print(token), s = this.q.session.get(p) as any;
    if (!s) return null;
    if (s.used !== today(now)) this.q.used.run(today(now), p);
    return this.byId(s.account);
  }

  /**
   * Somebody proved who they are. If we know them, open that record and add
   * what this browser earned as a guest. If not, the guest record becomes theirs.
   */
  signIn(provider: Provider, sub: string, guestToken?: unknown, now = Date.now()): { token: string; account: Account; fresh: boolean } {
    return this.all(() => {
      const guest = this.byToken(guestToken, now);
      const known = this.read(this.q[provider].get(sub));
      let id: number;
      if (known) {
        id = known.id;
        if (guest && guest.id !== id && !guest.google && !guest.crazygames) {
          this.q.save.run(JSON.stringify(merge(known.record, guest.record)), known.double, id);
          this.q.drop.run(guest.id);
        }
      } else {
        // Only a guest record can be claimed, never one that is somebody's already.
        id = guest && !guest.google && !guest.crazygames ? guest.id
          : Number(this.q.add.run(now, today(now), JSON.stringify(cleanRecord(null))).lastInsertRowid);
        this.q[provider === 'google' ? 'setGoogle' : 'setCrazygames'].run(sub, id);
        this.count('signed up', 1, now);
      }
      if (typeof guestToken === 'string') this.q.close.run(print(guestToken));
      return { token: this.openSession(id, now), account: this.byId(id)!, fresh: !known };
    });
  }

  signOut(token: string) { this.q.close.run(print(token)); }
  /** Everything about them, gone. Their sessions go with it. */
  forget(id: number) { this.q.drop.run(id); }

  // ── What they own ──────────────────────────────────────────────────────────

  private change<T>(id: number, f: (record: any, a: Account) => T): T | null {
    return this.all(() => {
      const a = this.byId(id);
      if (!a) return null;
      const r = f(a.record, a);
      this.q.save.run(JSON.stringify(a.record), a.double, id);
      return r;
    });
  }

  act(id: number, what: string, i: number, now = Date.now()) { return this.change(id, (r) => act(r, what, i, today(now))) === true; }
  earn(id: number, xp: number, coins: number) { this.change(id, (r) => { r.xp += xp; r.coins += coins; }); }
  /** A life ended: remember the best, and what an advert may double. */
  lifeOver(id: number, score: number, coins: number) {
    this.change(id, (r, a) => { r.lives++; r.best = Math.max(r.best, score); a.double = coins; });
  }
  double(id: number) { return this.change(id, (r, a) => { const n = a.double; r.coins += n; a.double = 0; return n; }) ?? 0; }
  takeBuffs(id: number): string[] { return this.change(id, (r) => useBuffs(r)) ?? []; }

  // ── Counting ───────────────────────────────────────────────────────────────

  count(name: string, n = 1, now = Date.now()) { this.q.count.run(today(now), name, n); }
  /** For names that come from outside: never let a stranger fill the table. */
  countNamed(name: string, now = Date.now()) { if ((this.q.names.get(today(now)) as any).n < 200) this.count(name, 1, now); }

  /** Called when somebody starts to play. Notes daily players and next-day returns. */
  playing(a: Account, now = Date.now()) {
    const d = today(now);
    if (a.played === d) return;
    this.count('players', 1, now);
    if (today(a.created) === d - 1 && a.played === d - 1) this.count('back next day', 1, now);
    this.q.played.run(d, a.id);
  }

  stats(days = 30, now = Date.now()) {
    return { today: today(now), rows: this.q.stats.all(today(now) - days + 1), accounts: this.q.total.get() };
  }

  /** Once a day: delete what is long unused, and keep a week of copies. */
  tidy(now = Date.now()) {
    const d = today(now);
    this.q.oldGuests.run(d - GUEST_DAYS);
    this.q.oldMembers.run(d - MEMBER_DAYS);
    this.q.oldSessions.run(d - GUEST_DAYS);
    if (this.file === ':memory:') return;
    const copy = join(dirname(this.file), `backup-${d % 7}.db`);
    rmSync(copy, { force: true });
    this.db.prepare('VACUUM INTO ?').run(copy);
  }
}

/** Two records of one person. Gifts aren't added up, or making guests would pay. */
function merge(into: any, from: any) {
  return cleanRecord({
    ...into,
    xp: into.xp + from.xp,
    coins: into.coins + Math.max(0, from.coins - from.gifts),
    best: Math.max(into.best, from.best),
    lives: into.lives + from.lives,
    owned: [...into.owned, ...from.owned],
    up: UPGRADES.map((_: unknown, i: number) => Math.min(UPGRADE_MAX, Math.max(into.up[i], from.up[i]))),
    buffs: into.buffs.map((n: number, i: number) => n + from.buffs[i]),
    giftDay: Math.max(into.giftDay, from.giftDay),
  });
}

/** What the browser is told about its own record. */
export function view(a: Account, now = Date.now()) {
  const { gifts, giftDay, streak, ...r } = a.record, gift = giftFor(a.record, today(now));
  return {
    ...r, signedIn: a.google ? 'google' : a.crazygames ? 'crazygames' : null, gift,
    // What tomorrow brings, so there is something to come back for.
    tomorrow: GIFTS[Math.min(GIFTS.length, (gift?.streak ?? streak) + 1) - 1],
  };
}
export const kitOf = (a: Account) => ({ skin: a.record.skin, level: levelOf(a.record.xp), up: a.record.up });
