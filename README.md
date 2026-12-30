# BaseWar.io

A free 3D multiplayer browser game. You are a king with an army running behind
you: recruit soldiers, capture castles, and hit an enemy king to scatter his
whole army.

**Move** with the mouse, WASD or a thumb. **Charge** with a click, Space or a tap.

## Players' records

The server keeps every player's XP, coins, skins, upgrades and buffs in one SQLite file (`apps/server/src/accounts.ts`)
and is the only one who changes them; the page just asks. Guests are a number with a secret in their browser. Signing in
with Google (`identity.ts`) attaches Google's number for them: no name or email is kept. The owner's visitor and player
numbers are at `/stats` on the game server.

## Ways to play

| Mode | How it works |
|---|---|
| Endless War | Always running. Join any time; the leaderboard is by XP. |
| Last King Standing | 30 seconds to gather, one life each, and a storm that closes in. |
| Castle War | 2 or 4 teams. Every castle held scores points; most after 2½ minutes wins. |

Bots fill empty places and are always marked as bots.

## Running it

```
.\basewar.ps1 dev        (PowerShell)
./basewar.sh dev         (Git Bash)
```

Then open http://localhost:5173. Everything else is in [COMMANDS.md](COMMANDS.md),
and going live is in [DEPLOYMENT.md](DEPLOYMENT.md).

## Where things are

| Folder | What it holds |
|---|---|
| `packages/army-sim` | The rules. `constants.js` has the battle numbers, `modes.js` the modes and rewards, `progress.js` the levels, skins and upgrades. |
| `packages/protocol` | The messages between browser and server. |
| `apps/client` | The page: 3D view, menus, controls. `platform.js` is where ads plug in. |
| `apps/server` | The game server. |

The server runs the rules, and the browser runs the same rules to move your own
king instantly and to let you play offline.

The original strategy game is kept in git under the tag `classic-v1`.
