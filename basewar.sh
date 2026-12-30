#!/usr/bin/env bash
#
# basewar — one command for everything.
#
#   ./basewar.sh help
#
# Every task in this project runs inside Docker, and several of the commands are
# long and easy to get subtly wrong. This wraps all of them, and handles the
# Windows/Git-Bash path quirks automatically so you never have to remember
# MSYS_NO_PATHCONV or `pwd -W`.

set -euo pipefail
cd "$(dirname "$0")"

# ── Windows compatibility ───────────────────────────────────────────────────
# Git Bash rewrites anything that looks like a Unix path when passing it to a
# Windows program, which mangles container paths (/app becomes C:/…/app).
# MSYS_NO_PATHCONV disables that, and `pwd -W` gives the Windows-style path
# Docker Desktop needs for volume mounts.
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) export MSYS_NO_PATHCONV=1; HOSTPWD="$(pwd -W)" ;;
  *)                    HOSTPWD="$(pwd)" ;;
esac

DC="docker compose"
DC_PROD="docker compose -f docker-compose.prod.yml --env-file infra/.env"
NODE_IMG="node:24-alpine"

# Runs a command in a throwaway container with the repo mounted. Used for things
# that don't need the server running.
in_node() { docker run --rm -v "$HOSTPWD":/app -w /app "$@"; }

# Builds the public page into build/<name>, inside the game's own container: the
# host's node_modules can be out of date, and then the build fails and leaves an
# OLD build lying around, ready to be uploaded by mistake.
build_page() { # name, server address, extra vite options
  mkdir -p "build/$1"
  $DC run --rm --no-deps --build -T -v "$HOSTPWD/build/$1:/out" -e "VITE_SERVER_URL=$2" -e NODE_ENV=production client \
    sh -c "cd /app/apps/client && npx vite build --outDir /out --emptyOutDir ${3:-}" </dev/null || die "The build failed; don't upload build/$1"
  grep -rqF "$2" "build/$1/assets" || die "Built, but $2 is not in the bundle"
}

say() { printf '\n\033[1;36m▸ %s\033[0m\n' "$1"; }
ok()  { printf '  \033[32m✓\033[0m %s\n' "$1"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n\n' "$1" >&2; exit 1; }

server_up() { $DC ps --format '{{.Service}} {{.State}}' 2>/dev/null | grep -q '^server running$'; }
need_server() {
  server_up || die "The server isn't running. Start it first:  ./basewar.sh dev"
}

usage() {
  # PowerShell users invoke this through basewar.ps1, which sets BASEWAR_CMD.
  # Printing "./basewar.sh" to them would be a command that silently does nothing
  # in their shell — which is exactly the confusion this wrapper exists to fix.
  local me="${BASEWAR_CMD:-./basewar.sh}"
  cat <<EOF

  basewar — project commands

  EVERYDAY
    $me dev              Start the game locally  → http://localhost:5173
    $me stop             Stop everything
    $me restart          Restart the server (needed after editing apps/server)
    $me logs [service]   Follow logs (default: server)
    $me status           What's running

  TESTING
    $me test             Everything: rules, page, server and a live match
    $me test:unit        Rules, page and server only
    $me test:live        Real connections to the running server
    $me loadtest         How many full arenas fit on one processor core

  PLAYTEST WITH FRIENDS
    $me playtest         Public link to share. Friends anywhere can join.

  PRODUCTION
    $me deploy           Deploy to your server (needs infra/.env)
    $me site             Build the page and put it on basewar.io (server first!)
    $me itch             Build build/basewar-itch.zip for itch.io upload
    $me prod:logs        Production logs
    $me health           Is the local server alive?
    $me metrics          Raw monitoring numbers

  WHEN THINGS BREAK
    $me reset            Rebuild from scratch (fixes "module not found"
                         after adding a dependency)
    $me clean            Also clears Docker's build cache

EOF
}

cmd="${1:-help}"; shift || true

case "$cmd" in

  # ── Everyday ─────────────────────────────────────────────────────────────
  dev|up|start)
    say "Starting the game"
    # -V: take newly added packages from the fresh image, not the old volume.
    $DC up -d --build -V
    ok "running"
    printf '\n  Play      http://localhost:5173\n'
    printf '  Backend   http://localhost:2567/health\n'
    printf '  Logs      ./basewar.sh logs\n\n'
    ;;

  stop|down)
    say "Stopping"; $DC down --remove-orphans; ok "stopped" ;;

  restart)
    # tsx's file watcher misses edits made through Windows bind-mounts, so a
    # manual restart is the reliable way to pick up server changes.
    say "Restarting the server"; $DC restart server; ok "restarted (give it ~10s)" ;;

  logs)   $DC logs -f "${1:-server}" ;;
  status) $DC ps ;;

  # ── Testing ──────────────────────────────────────────────────────────────
  test|test:unit)
    need_server
    say "Rules, page and server"
    $DC exec -T server sh -c "cd /app && npx tsx --test packages/army-sim/test/*.test.js apps/client/test/*.test.js apps/server/test/*.test.ts"
    [ "$cmd" = test ] || exit 0
    say "Live: real connections"
    $DC exec -T server npx tsx test/armyLive.mjs ;;
  test:live)  need_server; $DC exec -T server npx tsx test/armyLive.mjs ;;
  loadtest)   need_server; $DC exec -T server sh -c "cd /app && npx tsx apps/loadtest/src/army.mjs" ;;

  # ── Playtest ─────────────────────────────────────────────────────────────
  playtest)
    # Invoked via `bash` rather than directly: Windows checkouts often lose the
    # executable bit, and "Permission denied" here would be baffling.
    exec bash ./infra/playtest.sh ;;

  # ── Production ───────────────────────────────────────────────────────────
  deploy)     exec bash ./infra/deploy.sh ;;
  prod:logs)  $DC_PROD logs -f "${1:-server}" ;;

  itch)
    # itch.io serves HTML games from a sub-folder of its own domain, so the
    # build needs relative asset paths (--base=./) where Cloudflare's uses
    # absolute ones. A separate outDir keeps the Cloudflare build untouched.
    # Zipped in Linux on purpose: PowerShell 5.1's Compress-Archive writes
    # backslashes into entry names, which itch.io's file server cannot resolve.
    server_url="${1:-wss://api.basewar.io}"
    say "Building for itch.io against $server_url"
    build_page itch "$server_url" --base=./
    in_node "$NODE_IMG" sh -c "apk add --no-cache zip >/dev/null && rm -f build/basewar-itch.zip && cd build/itch && zip -qr ../basewar-itch.zip ."
    ok "build/basewar-itch.zip — upload it to itch.io, tick 'played in the browser'"
    ;;

  site)
    # Uploads straight to Cloudflare. --branch is what makes it the real site and
    # not a preview nobody sees.
    say "Building basewar.io"
    build_page site wss://api.basewar.io
    cfg="$(cygpath -m "${APPDATA:-$HOME}" 2>/dev/null || echo "$HOME")/xdg.config"
    say "Uploading to Cloudflare"
    docker run --rm -v "$HOSTPWD/build/site:/dist" -v "$cfg:/cfg" -e XDG_CONFIG_HOME=/cfg -w /work "$NODE_IMG" sh -c \
      "npm i -g wrangler@3 >/dev/null 2>&1; wrangler pages deploy /dist --project-name=basewar --branch=multiplayer-mainTwo --commit-dirty=true" </dev/null \
      || die "Upload refused. The Cloudflare login has probably expired: run 'npx wrangler@3 login', click Allow, and try again."
    ok "https://basewar.io (allow a minute)"
    ;;

  health)
    curl -s http://localhost:2567/health && echo || die "No response. Is it running? ./basewar.sh dev" ;;

  metrics)
    curl -s http://localhost:2567/metrics | grep -E '^basewar_(rooms|players|bots|commands|joins|room_errors|snapshot|disconnects)' \
      || die "No response. Is it running? ./basewar.sh dev" ;;

  # ── Recovery ─────────────────────────────────────────────────────────────
  reset)
    # `down -v` removes the anonymous node_modules volumes. Without this, a
    # newly added dependency stays invisible because the old volume shadows the
    # freshly built image — the "Cannot find package" trap.
    say "Rebuilding from scratch"
    $DC down -v --remove-orphans || true
    $DC build --no-cache
    $DC up -d
    ok "rebuilt"
    ;;

  clean)
    say "Clearing Docker build cache too (slower next build, fixes weird errors)"
    $DC down -v --remove-orphans || true
    docker builder prune -af
    ok "cleaned — run ./basewar.sh dev next"
    ;;

  help|--help|-h) usage ;;
  *) printf '\n  Unknown command: %s\n' "$cmd"; usage; exit 1 ;;
esac
