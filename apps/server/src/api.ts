import type http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Accounts, today, view, type Account } from './accounts.js';
import { whoIs, type Issuers } from './identity.js';
import { log } from './log.js';
import { STATS_PAGE } from './statsPage.js';

/**
 * What the page asks the server besides playing: who am I, what do I own, buy
 * this. The browser proves who it is with a secret in the Authorization header.
 * That is never sent by itself the way a cookie is, so another website can't
 * trick a player's browser into spending their coins.
 */
export interface ApiOptions {
  accounts: Accounts;
  issuers: Issuers;
  googleClientId: string;
  statsKey: string;
  ads: boolean;
  originAllowed: (origin: unknown) => boolean;
}
const ACTIONS = new Set(['skin', 'upgrade', 'buff', 'gift']);
const MAX_BODY = 8192;

export function createApi(o: ApiOptions) {
  const { accounts } = o;
  const hits = new Limiter(), guests = new Limiter();
  let salt = randomBytes(16), visitors = new Set<string>(), day = today();
  const timer = setInterval(() => {
    hits.clear();
    if (day === today()) return;
    // A new day: throw the old key away, so yesterday's visitors can never be
    // matched with today's, by us or anybody else.
    day = today(); salt = randomBytes(16); visitors = new Set(); guests.clear();
    try { accounts.tidy(); } catch (err) { log.error('daily tidy failed', { err: String(err) }); }
  }, 60_000);
  timer.unref();

  /** Counts people, not page loads, without storing anything about them. */
  function visit(ip: string, agent: string, from: unknown) {
    accounts.count('page loads');
    const id = createHash('sha256').update(salt).update(ip).update('|').update(agent).digest('base64').slice(0, 16);
    if (visitors.has(id) || visitors.size > 200_000) return;
    visitors.add(id);
    accounts.count('visitors');
    if (typeof from === 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(from) && from.length < 60) accounts.countNamed('from ' + from);
  }

  const routes: Record<string, (c: { body: any; me: Account | null; token: string; ip: string; agent: string }) => unknown> = {
    start({ body, me, ip, agent }) {
      visit(ip, agent, body.from);
      return { google: o.issuers.google ? o.googleClientId : null, ads: o.ads, me: me && view(me) };
    },
    me({ me }) { return { me: me && view(me) }; },
    guest({ ip, me }) {
      if (me) return { me: view(me) };
      // Generous: a whole school can share one address.
      if (!guests.take(ip, 300)) throw new Refused(429, 'Too many new players from here today.');
      const g = accounts.createGuest();
      return { token: g.token, me: view(g.account) };
    },
    do({ body, me }) {
      if (!me) throw new Refused(401, 'Who are you?');
      const i = Number.isInteger(body.i) ? body.i : 0;
      const ok = ACTIONS.has(body.what) && accounts.act(me.id, body.what, i);
      return { ok, me: view(accounts.byId(me.id)!) };
    },
    double({ me }) {
      if (!me) throw new Refused(401, 'Who are you?');
      // We can't see whether an advert was really watched, so it only works
      // where adverts are switched on, and once per life.
      const coins = o.ads ? accounts.double(me.id) : 0;
      return { coins, me: view(accounts.byId(me.id)!) };
    },
    async login({ body, token }) {
      if (typeof body.credential !== 'string') throw new Refused(400, 'Nothing to check.');
      let sub: string;
      try { sub = await whoIs(o.issuers, body.provider, body.credential); } catch (err: any) {
        log.warn('sign-in refused', { provider: String(body.provider).slice(0, 20), why: String(err?.code ?? err?.message).slice(0, 80) });
        throw new Refused(401, 'That sign-in could not be checked.');
      }
      const r = accounts.signIn(body.provider, sub, token);
      return { token: r.token, me: view(r.account), fresh: r.fresh };
    },
    logout({ token }) { if (token) accounts.signOut(token); return {}; },
    forget({ me }) { if (me) accounts.forget(me.id); return {}; },
  };

  /** Returns false if the address isn't ours to answer. */
  return async function api(req: http.IncomingMessage, res: http.ServerResponse, url: string): Promise<boolean> {
    if (url === '/stats' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
      });
      res.end(STATS_PAGE);
      return true;
    }
    if (!url.startsWith('/api/')) return false;
    const say = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
      return true;
    };
    // Our own proxy adds the real address at the END; anything before that is
    // whatever the visitor claimed.
    const ip = String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim() || req.socket.remoteAddress || '?';
    const token = /^Bearer (\S{1,200})$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (!hits.take(ip, 600)) return say(429, { error: 'Slow down.' });

    const name = url.slice(5);
    if (name === 'stats') return o.statsKey && same(token, o.statsKey) ? say(200, accounts.stats()) : say(403, { error: 'Wrong key.' });
    if (req.method !== 'POST' || !Object.hasOwn(routes, name)) return say(404, { error: 'No such thing.' });
    if (!o.originAllowed(req.headers.origin)) return say(403, { error: 'Not from that website.' });
    try {
      const body = await readBody(req);
      return say(200, await routes[name]({ body, token, me: accounts.byToken(token), ip, agent: String(req.headers['user-agent'] ?? '').slice(0, 300) }));
    } catch (err: any) {
      if (err instanceof Refused) return say(err.status, { error: err.message });
      log.error('request failed', { name, err: err?.stack ?? String(err) });
      return say(500, { error: 'Something went wrong.' });
    }
  };
}

class Refused extends Error { constructor(public status: number, message: string) { super(message); } }

/** At most so many per address, until cleared. */
class Limiter {
  private n = new Map<string, number>();
  take(who: string, max: number) { const n = (this.n.get(who) ?? 0) + 1; this.n.set(who, n); return n <= max; }
  clear() { this.n.clear(); }
}

/** Compare without giving away, by how long it takes, how much was right. */
function same(a: string, b: string) {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  const parts: Buffer[] = []; let size = 0;
  for await (const p of req) { size += p.length; if (size > MAX_BODY) throw new Refused(413, 'Too much.'); parts.push(p); }
  if (!size) return {};
  try { const v = JSON.parse(Buffer.concat(parts).toString('utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { throw new Refused(400, 'Not readable.'); }
}
