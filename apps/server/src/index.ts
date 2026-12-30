import http from 'node:http';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { ArmyRoom } from './ArmyRoom.js';
import { config, validateConfig, originAllowed } from './config.js';
import { log } from './log.js';
import { renderMetrics, metricsContentType } from './metrics.js';

/**
 * The game server.
 * ───────────────
 *
 * This is the backend: a plain Node program, completely separate from the
 * website. The browser downloads the frontend from a static host (a CDN) and
 * then opens a WebSocket to this — two different programs, deployable to two
 * different machines.
 *
 * It holds no persistent data and no per-player secrets, so scaling up is
 * literally "run more copies of this".
 *
 * HTTP endpoints:
 *   /health   is the process alive?            (load balancers, uptime checks)
 *   /ready    should it receive new players?   (goes false during shutdown)
 *   /metrics  numbers for Prometheus/Grafana
 */

let shuttingDown = false;

const httpServer = http.createServer(async (req, res) => {
  const url = (req.url ?? '/').split('?')[0];

  // The frontend is on a different domain from the backend, so the browser
  // blocks POSTs to it unless we explicitly allow that origin. Only the sites
  // in ALLOWED_ORIGINS are permitted (any origin in development).
  const origin = req.headers.origin;
  if (origin && originAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.writeHead(204);
    return res.end();
  }

  if (url === '/health') {
    return json(res, 200, {
      ok: true,
      node: config.nodeName,
      region: config.region,
      uptimeSec: Math.round(process.uptime()),
    });
  }

  // Kept separate from /health on purpose. During a graceful shutdown the
  // process is still alive and finishing its matches (healthy), but must stop
  // being sent new players (not ready).
  if (url === '/ready') {
    return json(res, shuttingDown ? 503 : 200, { ready: !shuttingDown });
  }

  if (url === '/metrics') {
    if (!config.metricsEnabled) return json(res, 404, { error: 'metrics disabled' });
    res.writeHead(200, { 'Content-Type': metricsContentType });
    return res.end(await renderMetrics());
  }

  json(res, 404, { error: 'BaseWar.io game server. Connect over WebSocket.' });
});

function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});

// joinOrCreate('army', { mode }) finds an arena of that mode with a free seat, or
// starts one. The fullest is offered first, so people meet each other rather
// than being spread thin among bots.
gameServer.define('army', ArmyRoom).filterBy(['mode']).sortBy({ clients: -1 });

validateConfig((msg) => log.warn(msg));

gameServer.listen(config.port).then(() => {
  log.info('server listening', {
    port: config.port,
    env: config.env,
    origins: config.allowedOrigins.length ? config.allowedOrigins.join(',') : '(any — development only)',
  });
});

/**
 * Graceful shutdown.
 *
 * Endless arenas have no natural end to wait for, so everybody is let go at
 * once. Their browsers carry on against bots, then rejoin the new version.
 */
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('shutting down — no longer accepting new players', { signal });
    await gameServer.gracefullyShutdown();
    log.info('shutdown complete');
    process.exit(0);
  });
}

// A crash must be loud. Silently continuing after an unhandled rejection is how
// a server ends up serving subtly broken matches for hours.
process.on('unhandledRejection', (reason) => {
  log.error('unhandled promise rejection', { reason: String(reason) });
});
process.on('uncaughtException', (err) => {
  log.error('uncaught exception — exiting', { err: err?.stack ?? String(err) });
  process.exit(1);
});
