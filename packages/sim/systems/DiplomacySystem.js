import { GameState } from '../GameState.js';
import {
  PACT_MS, PACT_COOLDOWN_MS, MAX_PACTS, PROPOSAL_MS, SIC_MS,
  TRUCE_REFUSE_RATIO, SIC_MAX_RATIO, SIC_ALLY_SLACK, LEADER_MARGIN,
} from '../constants.js';

/**
 * DiplomacySystem
 * ───────────────
 * Talking to the other seven players, which before this existed was not
 * something the game let you do at all: your only lever on anyone else's
 * behaviour was killing them.
 *
 * Two things you can ask for, and both are asks — nothing here is a command:
 *
 *   • TRUCE  — a non-aggression pact. While it holds, `areEnemies()` says no
 *              for that pair, so neither side's soldiers will even engage.
 *   • SIC    — "go after that one instead". A bot that agrees weights the
 *              named player in its own target scoring for a while; it does
 *              not become a puppet, and it will still change its mind if the
 *              target stops being worth taking.
 *
 * ── Why a bot is allowed to say no ──────────────────────────────────────────
 *
 * The whole feature turns on this. If bots always agreed, the first thing any
 * player would learn is to open the menu seven times at match start and then
 * never be attacked again, and the game would stop being a game. So a bot
 * weighs the offer the way a player would:
 *
 *   1. The leader cannot buy peace at all. Otherwise the winning move is to
 *      take the lead and then truce your way to the clock.
 *   2. A bot clearly stronger than you turns you down — it likes its odds.
 *      Peace is bought from some position of strength, not for free.
 *   3. Anyone else accepts. Behind, level, or busy elsewhere: a truce is
 *      plainly good for them, and they take it.
 *
 * The consequence worth stating plainly: the player who most wants a truce is
 * often the player least able to get one. That is the mechanic, not a flaw in
 * it — diplomacy is a thing you spend a lead on, like anything else.
 *
 * ── Betrayal ────────────────────────────────────────────────────────────────
 *
 * You may break a truce at any moment, and the cost is that the other side
 * never makes another one with you for the rest of the match. Permanent,
 * because anything less makes breaking your word the correct play: truce,
 * stab, wait out a cooldown, truce again.
 */
export class DiplomacySystem {
  update(state) {
    this._expirePacts(state);
    this._expireProposals(state);
  }

  /** Truces that have run their course, and the cooldown that follows one. */
  _expirePacts(state) {
    if (!state.pacts.size) return;
    for (const [key, endsAt] of [...state.pacts]) {
      if (state.time < endsAt) continue;
      state.pacts.delete(key);
      state.pactCool.set(key, state.time + PACT_COOLDOWN_MS);
      const [a, b] = key.split('|');
      // Both sides are told, because a truce lapsing is the moment someone who
      // was counting on it is suddenly in a fight they did not choose.
      for (const [me, them] of [[a, b], [b, a]]) {
        const p = state.players.get(me);
        if (p?.alive && !p.isBot) {
          state.notify(`🕊 Your truce with ${nameOf(state, them)} has ended`, 'warn', me);
        }
      }
      state.event('pactEnded', { a, b });
    }
  }

  /** Offers a human never got round to answering. */
  _expireProposals(state) {
    if (!state.proposals.length) return;
    const live = [];
    for (const pr of state.proposals) {
      if (state.time < pr.expires) { live.push(pr); continue; }
      state.notify(`${nameOf(state, pr.to)} did not answer`, 'info', pr.from);
      state.event('proposalClosed', { from: pr.from, to: pr.to });
    }
    state.proposals = live;
  }
}

// ── Judgement ────────────────────────────────────────────────────────────────

/**
 * How much of a threat a player is, in soldiers.
 *
 * The garrison counts even though a human cannot see it, because this is a bot
 * reasoning about itself and about an offer, not scouting an enemy — the
 * "never read hidden garrisons" rule in AISystem is about targeting, which is
 * a different question.
 *
 * Base health scales the army rather than adding to it: a player with twelve
 * soldiers and a base at a quarter health is not the threat the raw count
 * suggests, because there is very little behind them.
 */
export function strengthOf(state, p) {
  if (!p?.alive) return 0;
  const army   = state.soldierCount(p.id) + (p.base?.garrison ?? 0);
  const health = p.base?.maxHp ? p.base.hp / p.base.maxHp : 1;
  // +1 so an army of nothing is still a finite, comparable number rather than
  // a zero that turns every ratio into 0 or Infinity.
  return (army + 1) * (0.5 + 0.5 * health);
}

/**
 * Whoever is CLEARLY ahead, by the same score the leaderboard shows — or null
 * when nobody is.
 *
 * The margin is not decoration. Written as a plain "highest xpEarned wins",
 * this returned whoever the players Map happened to yield first at match
 * start, because every base begins on zero and `>` never fired. That is seat
 * p0 — usually the human — so the very first thing diplomacy did was refuse
 * every truce the player asked for, on the grounds that they were winning a
 * match nobody had scored in yet. (The same trap is documented at
 * `Simulation.claimSeat`, which hit it choosing spawn points.)
 *
 * Requiring a real margin over the runner-up means "there is no leader yet" is
 * an answer this can give, which at the start of a match is the true one.
 */
export function leaderOf(state) {
  let best = null, second = null;
  for (const [, p] of state.players) {
    if (!p.alive) continue;
    if (!best || p.base.xpEarned > best.base.xpEarned) { second = best; best = p; }
    else if (!second || p.base.xpEarned > second.base.xpEarned) { second = p; }
  }
  if (!best || best.base.xpEarned <= 0) return null;
  const runnerUp = second?.base.xpEarned ?? 0;
  return best.base.xpEarned > runnerUp * LEADER_MARGIN ? best : null;
}

/**
 * Would this bot agree to a truce with `from`?
 *
 * Deterministic on purpose. A dice roll here would mean the same offer gives
 * different answers, and a player cannot learn a rule they cannot observe —
 * whereas "the leader can never buy peace" is something you work out in two
 * matches and then plan around.
 */
export function botAcceptsTruce(state, bot, from) {
  const leader = leaderOf(state);
  if (leader && leader.id === from.id) return false;

  // Already committed against somebody else? Then the offer costs it nothing
  // and closes a second front, so it accepts even from a position of strength.
  // Checked before the ratio because being mid-war is the more specific fact.
  if (isFightingSomeoneElse(state, bot, from.id)) return true;

  const mine = strengthOf(state, bot), theirs = strengthOf(state, from);
  if (mine > theirs * TRUCE_REFUSE_RATIO) return false;
  return true;
}

/** Would this bot go after `at` because `from` asked it to? */
export function botAcceptsSic(state, bot, from, at) {
  if (!at?.alive || at.id === bot.id) return false;
  // It will not break its own word for you, and it will not turn on a
  // teammate. Either would make a bot's promises worth nothing.
  if (state.hasPact(bot.id, at.id)) return false;
  if (!state.areEnemies(bot.id, at.id)) return false;

  const mine = strengthOf(state, bot), theirs = strengthOf(state, at);
  const slack = state.hasPact(bot.id, from.id) ? SIC_ALLY_SLACK : 1;
  return theirs <= mine * SIC_MAX_RATIO * slack;
}

/** Is this bot's army already committed against somebody other than `notId`? */
function isFightingSomeoneElse(state, bot, notId) {
  for (const [, g] of state.groups) {
    if (g.ownerId !== bot.id || g.status !== 'attacking') continue;
    const owner = state.resolve(g.targetId)?.ownerId;
    if (owner && owner !== bot.id && owner !== notId) return true;
  }
  return false;
}

// ── Effects ──────────────────────────────────────────────────────────────────

/** Record a truce. One entry, so both sides can never disagree about it. */
export function formPact(state, a, b) {
  const key = GameState.pactKey(a, b);
  const endsAt = state.time + PACT_MS;
  state.pacts.set(key, endsAt);
  state.pactCool.delete(key);
  state.event('pactFormed', { a, b, endsAt });
  return endsAt;
}

/**
 * End a truce early, at the cost of ever having another with that player.
 *
 * The other side is told in the loudest terms the notice system has, because a
 * pact ending silently is the difference between a fair surprise and an unfair
 * one: they arranged their defence around it.
 */
export function breakPact(state, breaker, other) {
  const key = GameState.pactKey(breaker, other);
  if (!state.pacts.has(key)) return false;
  state.pacts.delete(key);
  state.pactCool.set(key, state.time + PACT_COOLDOWN_MS);
  state.betrayals.add(key);
  state.notify(`⚔ ${nameOf(state, breaker)} has broken your truce!`, 'warn', other);
  state.event('pactBroken', { breaker, other });
  return true;
}

/** Point a bot at somebody for a while. Expires by time, not by another ask. */
export function urgeTarget(state, bot, targetId) {
  bot._urgeId = targetId;
  bot._urgeUntil = state.time + SIC_MS;
}

/** The player a bot has been asked to prefer, while that request is still live. */
export function urgedTarget(state, bot) {
  if (!bot._urgeId || state.time >= (bot._urgeUntil ?? 0)) return null;
  return bot._urgeId;
}

/**
 * Can these two make a truce at all, and if not, why not?
 *
 * Returns the reason rather than a bare false so the refusal can be shown to
 * the player as words. "You may only hold 2 truces" teaches the rule; a
 * greyed-out button teaches nothing.
 */
export function pactBlocker(state, from, to) {
  const key = GameState.pactKey(from.id, to.id);
  if (!to.alive) return 'they are eliminated';
  // The truce check comes FIRST, because a truce makes `areEnemies` false —
  // asked the other way round, having a pact with someone reported back as
  // "already on your side", which is true of a teammate and misleading here.
  if (state.pacts.has(key)) return 'you already have a truce';
  if (!state.areEnemies(from.id, to.id)) return 'already on your side';
  if (state.betrayals.has(key)) return 'they will never trust you again';
  if (state.time < (state.pactCool.get(key) ?? 0)) return 'too soon after the last one';
  if (state.pactCount(from.id) >= MAX_PACTS) return `you may only hold ${MAX_PACTS} truces`;
  return null;
}

/** Open offer awaiting `to`, if any. */
export function pendingProposal(state, from, to) {
  return state.proposals.find(p => p.from === from && p.to === to) ?? null;
}

/** Put an offer in front of a human and start its clock. */
export function openProposal(state, from, to, kind, at = null) {
  const pr = { from, to, kind, at, expires: state.time + PROPOSAL_MS };
  state.proposals.push(pr);
  state.event('proposal', {
    from, to, kind, at,
    fromName: nameOf(state, from),
    atName: at ? nameOf(state, at) : null,
    inMs: PROPOSAL_MS,
  });
  return pr;
}

/** Take an offer off the table, answered or not. */
export function closeProposal(state, from, to) {
  const i = state.proposals.findIndex(p => p.from === from && p.to === to);
  if (i < 0) return null;
  return state.proposals.splice(i, 1)[0];
}

export function nameOf(state, id) {
  return state.players.get(id)?.name ?? id;
}
