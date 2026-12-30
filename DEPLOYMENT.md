# Going Live — step by step

This is the runbook for putting BaseWar.io on the internet. Everything technical
is already built; what remains needs **your** accounts, a domain, and one
decision. Follow it in order.

Every term is explained as it comes up.

> **This project is already live.** The steps below are a generic guide with
> placeholders (`eu1.yourdomain.com`, a `basewar` user, Hetzner). The real
> machine differs, so use these values instead:
>
> | | Actual value |
> |---|---|
> | Game server | Oracle Cloud Always Free, Hyderabad, host `basewar-prod` |
> | Address | `api.basewar.io` (`129.225.115.145`), clients use `wss://api.basewar.io` |
> | Login | `ssh ubuntu@129.225.115.145` (user `ubuntu`, not `basewar`) |
> | Repo on the server | `~/nexus`, branch `king-army` (`multiplayer-mainTwo` is the retired strategy game) |
> | Website | `basewar.io` on Cloudflare Pages (project `basewar`), uploaded with `.\basewar.ps1 site` |
> | Also published on | itch.io, see [Publishing on itch.io](#publishing-on-itchio) |
>
> The full story, including every Oracle-specific pitfall, is in
> `PROJECT_NOTES/15-deployment-saga.md`.

---

## What you're deploying

Two separate things, in two separate places:

```
   Player's browser
        │
        │  1. downloads the website (HTML/JS)  ──────► Cloudflare Pages (free CDN)
        │
        └─ 2. opens a WebSocket for the game  ───────► your rented server
```

The **frontend** is static files — identical for everyone, cacheable, no game
logic in it at all. That belongs on a CDN: free, fast worldwide, nothing to
manage.

The **backend** holds live match state and must be one specific machine per
match. That needs a rented server.

---

## Step 0 — The decision you still owe

**Where are your first players?** This is the only genuinely blocking question,
because it changes which company you rent from:

| If players are… | Rent from | Why |
|---|---|---|
| India / South Asia | **OVH Mumbai** or **E2E Networks** | ~30ms ping instead of ~150ms |
| Europe / US / global | **Hetzner** (Falkenstein or Ashburn) | Cheapest, and bandwidth is nearly free |
| Genuinely unsure | **Hetzner Falkenstein** | Cheapest place to learn; moving later is a config change, not a rewrite |

**Do not use AWS or Google Cloud.** At 10,000 players you send ~52 TB/month.
Hetzner charges roughly €50 for that; AWS charges about **$5,700**. Same game,
same code.

### What to buy

- **A domain name** (~$10/year — Namecheap, Cloudflare Registrar, Porkbun)
- **One server.** To start: Hetzner **CPX31** (4 vCPU, 8 GB, ~€14/month). That
  is comfortably enough for the first several hundred players — the load test
  measured ~40 full arenas per core.

---

## Step 1 — DNS

You need two names pointing at the right places. In your domain registrar's DNS
settings:

| Type | Name | Value | Purpose |
|---|---|---|---|
| `A` | `eu1` | your server's IP address | the game server |
| `CNAME` | `@` or `www` | (given to you by Cloudflare in Step 3) | the website |

**Do this before Step 4.** Certificates are issued by proving you control the
domain, which requires DNS to already point at the server. If it doesn't,
certificate issuance fails and Let's Encrypt rate-limits repeated attempts.

Check it has propagated:

```bash
nslookup eu1.yourdomain.com     # must return your server's IP
```

---

## Step 2 — Prepare the server

SSH into the machine you rented:

```bash
ssh root@YOUR_SERVER_IP
```

Install Docker and nothing else — everything the game needs runs in containers:

```bash
curl -fsSL https://get.docker.com | sh
```

Create a non-root user to run the game. Running internet-facing services as
root means any compromise is a total compromise:

```bash
adduser --disabled-password --gecos "" basewar
usermod -aG docker basewar
```

Basic firewall — only HTTP, HTTPS and SSH reach the machine. The game server
itself is not exposed; only Caddy can reach it, over Docker's private network:

```bash
apt-get update && apt-get install -y ufw
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp
ufw --force enable
```

Get the code:

```bash
su - basewar
git clone YOUR_REPO_URL basewar && cd basewar
```

---

## Step 3 — Frontend on Cloudflare Pages

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com).
2. **Workers & Pages** → **Create** → **Pages** → **Connect to Git**, and pick
   this repository.
3. Build settings:

   | Field | Value |
   |---|---|
   | Framework preset | None |
   | Build command | `npm install && npm run build` |
   | Build output directory | `apps/client/dist` |
   | Root directory | *(leave blank)* |

4. Add an **environment variable** — this is how the website knows where your
   game server is:

   | Name | Value |
   |---|---|
   | `VITE_SERVER_URL` | `wss://eu1.yourdomain.com` |

   Note `wss://`, not `ws://`. Browsers refuse unencrypted WebSockets from an
   HTTPS page.

5. Deploy, then **Custom domains** → add `yourdomain.com`. Cloudflare gives you
   the `CNAME` value for Step 1.

Every `git push` now rebuilds and redeploys the frontend automatically, free.

---

## Step 4 — Backend on your server

Back in the SSH session, as the `basewar` user:

```bash
cp infra/.env.example infra/.env
nano infra/.env
```

Fill in the three required values:

```ini
ACME_EMAIL=you@yourdomain.com
SERVER_DOMAIN=eu1.yourdomain.com
ALLOWED_ORIGINS=https://yourdomain.com,https://www.yourdomain.com
```

**`ALLOWED_ORIGINS` matters more than it looks.** It is the list of websites
permitted to connect. Leave it wrong and anyone can host a copy of your client
on their own site, point it at your server, and you pay for their players'
bandwidth with no way to notice. It's verified by
`apps/server/test/origin.mjs`.

Then deploy:

```bash
./infra/deploy.sh
```

The script checks your config, runs the test suite, builds the image, starts
everything, and waits for the server to report healthy. It refuses to continue
if anything is wrong — a deploy that fails halfway is worse than one that never
started.

---

## Step 5 — Check it works

```bash
curl https://eu1.yourdomain.com/health
# {"ok":true,"node":"node1","region":"eu","uptimeSec":42}
```

If HTTPS fails on the first try, wait 30 seconds — the certificate is issued on
the first request. If it still fails, DNS almost certainly isn't pointing here
yet (Step 1).

Then the real test: open `https://yourdomain.com` **on your phone, on mobile
data** — a genuinely different network from the one you built it on. Click
**PLAY ONLINE**. Then do it again in a second browser and confirm you see two
human players.

---

## Step 6 — Monitoring

`/metrics` is deliberately **not** public (Caddy returns 404 for it), because it
exposes internals. Read it over an SSH tunnel:

```bash
ssh -L 9000:localhost:2567 basewar@YOUR_SERVER_IP
# then, locally:
curl localhost:9000/metrics
```

### Hook it up to Grafana (free tier)

1. Sign up at [grafana.com](https://grafana.com) → free Cloud account.
2. **Connections** → **Add** → **Hosted Prometheus metrics** → get the push URL
   and credentials.
3. Add a Grafana Alloy or `prometheus` agent container scraping
   `server:2567/metrics` and remote-writing to Grafana.

### The graphs that actually matter

| Metric | Watch for | Why |
|---|---|---|
| `basewar_tick_duration_ms` p99 | **alert above 25ms** | The single most important number. The budget is 50ms; at 25 you are out of headroom and matches are about to run slow. |
| `basewar_room_errors_total` | **alert on any increase** | Should be exactly zero. Anything else is a bug corrupting live matches. |
| `basewar_players_connected` | growth, and sudden drops | A cliff means people are being disconnected. |
| `basewar_snapshot_bytes_total` | rate per player | Your bandwidth bill, live. Should sit near 6.5 KB/s/player. |
| `basewar_commands_total{result="malformed"}` | sudden spikes | Either a released client has a bug, or somebody is probing you. |
| `basewar_node_nodejs_heap_size_used_bytes` | steady upward drift | A memory leak. |

### Error reporting

Create a free [sentry.io](https://sentry.io) project, then put the DSN in
`infra/.env` as `SENTRY_DSN=...` and redeploy. Leave it blank to skip.

---

## Everyday operations

```bash
# Watch logs (JSON in production — pipe through jq to read them)
docker compose -f docker-compose.prod.yml --env-file infra/.env logs -f server

# Deploy a new version
git pull && ./infra/deploy.sh

# Roll back to a previous image
TAG=v3 ./infra/deploy.sh

# Stop everything
docker compose -f docker-compose.prod.yml --env-file infra/.env down
```

### What players see during a deploy

Arenas never end, so everyone is let go at once. Their browser keeps the game
running against bots, then puts them back online at their next life. Anyone in
a team round or a Last King battle loses that round.

---

## Sign in with Google

Players can always play as guests. This adds the button that keeps their progress on every device. It is free.

1. Open [console.cloud.google.com](https://console.cloud.google.com) with a **personal** Google account, not a work one.
   Create a project called `BaseWar`.
2. Search for **Google Auth Platform** and press **Get started**. App name `BaseWar.io`, your support email,
   Audience **External**.
3. Under **Branding**: home page `https://basewar.io`, privacy policy `https://basewar.io/privacy`,
   terms `https://basewar.io/terms`, authorised domain `basewar.io`.
4. Under **Clients**, **Create client**, type **Web application**. In **Authorised JavaScript origins** add
   `https://basewar.io`, `https://www.basewar.io`, `http://localhost` and `http://localhost:5173`.
   Leave the redirect addresses empty.
5. Under **Audience**, press **Publish app**, so it isn't limited to test users. We ask only for the basic
   sign-in, so Google's long security review isn't needed.
6. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`). It is public; the *client secret* isn't needed.
   Put it in `~/nexus/infra/.env` on the server as `GOOGLE_CLIENT_ID=...` and run `./infra/deploy.sh`.
   The button appears by itself.

## The support@basewar.io address

In the Cloudflare dashboard: **basewar.io → Email → Email Routing → Get started**. Create the address
`support`, forward it to your own inbox, press the link in the email Cloudflare sends you, and accept the DNS records
it suggests. This only receives; replies come from your own address.

## Players' records and backups

They live in the Docker volume `player_data` on the server. The server also keeps a copy for each day of the last week,
in the same volume. That protects against a bad update, not against losing the machine, so now and then take one home:

```bash
ssh ubuntu@129.225.115.145 'docker exec nexus-server-1 sh -c "cat \$(ls -t /data/backup-*.db | head -1)"' > players-backup.db
```

**Never run `docker compose down -v` on the server:** `-v` deletes the volume, and every player's progress with it.

Visitor and player numbers: `https://api.basewar.io/stats`, opened with `STATS_KEY` from `infra/.env`.

## Publishing on itch.io

itch.io is a second shop window for the same game. It hosts the **frontend
only**: itch.io stores files but cannot run a program, so the game server stays
on Oracle and itch.io players join the same matches as `basewar.io` players.

### 1. Let itch.io's pages connect

itch.io does not serve your game from `itch.io` itself. It puts the game in an
`<iframe>` (a web page embedded inside another page) served from its own
domain, `html-classic.itch.zone`. That domain is the **origin** (the site the
browser says a connection came from), and the server refuses origins it
doesn't know. On the server, append it to `ALLOWED_ORIGINS` in
`~/nexus/infra/.env`:

```ini
ALLOWED_ORIGINS=https://basewar.io,https://www.basewar.io,https://basewar.pages.dev,https://html-classic.itch.zone,https://html.itch.zone
```

Keep whatever entries are already there. Then restart with `./infra/deploy.sh`.
If a player still can't connect, the server logs the exact origin it refused
(`refused a connection from an unapproved origin`). Add that value.

### 2. Build the zip

```powershell
.\basewar.ps1 itch
```

This writes `build/basewar-itch.zip`. It differs from the Cloudflare build in
two ways:

- **Relative paths (`--base=./`).** The game lives in a sub-folder on itch.io
  (`.../html/<number>/index.html`), so `/assets/x.js` would point at the wrong
  place. `./assets/x.js` works anywhere.
- **Zipped inside Linux.** PowerShell's `Compress-Archive` writes `\` into file
  names inside the zip, and itch.io's server then can't find `assets\x.js`.

To point it at a different server: `.\basewar.ps1 itch wss://other.host`.

### 3. Upload

On the itch.io project page: **Kind of project → HTML**, upload the zip, tick
**This file will be played in the browser**, and set the viewport to
1280 × 720 with **Fullscreen button** and **Mobile friendly** on. Save as
**Draft**, open the page, and play one match before making it Public.

Re-run steps 2 and 3 whenever the client changes. Deploy order still applies:
server first, then Cloudflare **and** itch.io.

---

## When to add a second server

Not yet. One box handles far more than the launch target. Add capacity when:

- `basewar_tick_duration_ms` p99 approaches 25ms, **or**
- `basewar_players_connected` regularly exceeds ~1,500, **or**
- the machine's network is saturating

That's Phase 5 (Redis-backed matchmaking across machines). Until one of those
happens, a second server is money spent on nothing.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| HTTPS fails, certificate errors | DNS not pointing at the server | Fix DNS, wait for propagation, `docker compose ... restart caddy` |
| "This game server does not serve that website" | `ALLOWED_ORIGINS` doesn't exactly match your site | Include the scheme, no trailing slash: `https://yourdomain.com` |
| Website loads, PLAY ONLINE fails | `VITE_SERVER_URL` wrong or still `ws://` | Fix it in Cloudflare Pages env vars and redeploy the frontend |
| "Protocol mismatch: reload the page" | Client and server versions differ | Expected right after a deploy. Frontend and backend must ship together. |
| Server won't start after adding a dependency | Old `node_modules` volume shadowing the new image | `docker compose down -v` then up again |
| Server code changes seem ignored (dev only) | `tsx watch` misses changes through Windows bind-mounts | `docker compose restart server` |

---

## Rough monthly cost at launch

| Item | Cost |
|---|---|
| Frontend — Cloudflare Pages | **$0** |
| Server — Hetzner CPX31 | **€14** |
| Domain | ~$1 |
| Monitoring — Grafana Cloud free tier | **$0** |
| **Total** | **≈ $17/month** |

At 10,000 concurrent players this grows to roughly $1,000–1,500/month.
