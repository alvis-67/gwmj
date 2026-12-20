import assert from "node:assert/strict";
import test from "node:test";
import { canonicalGame } from "../lib/game-state.mjs";
import {
  adjustedDeltas,
  endSplit,
  formatMoneyAbs,
  jackpotPot,
  jackpotShareOf,
  playingBalances,
  replayJackpot,
} from "../lib/jackpot.mjs";
import { balancesOf, scoreHand } from "../lib/score.mjs";
import { finishedGameSummary } from "../lib/stats.mjs";

function game(overrides = {}) {
  return canonicalGame({
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 10,
    stakeId: "256",
    started: true,
    hands: [],
    substitutions: [],
    jackpotShare: 8,
    ...overrides,
  });
}

test("$64 hand with 八抽一 adds $8 to jackpot and winner receives $56", () => {
  const state = game({
    stakeId: "128",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 8 }],
  });
  assert.equal(scoreHand(state, state.hands[0]).deltas[0], 64);
  assert.equal(jackpotPot(state), 8);
  assert.deepEqual(adjustedDeltas(state, state.hands[0]), [56, -64, 0, 0]);
  assert.deepEqual(playingBalances(state), [56, -64, 0, 0]);
});

test("self-draw total $96 with 八抽一 leaves winner $84 and jackpot +$12", () => {
  const state = game({
    stakeId: "256",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 6 }],
  });
  assert.equal(scoreHand(state, state.hands[0]).deltas[0], 96);
  assert.equal(jackpotPot(state), 12);
  assert.deepEqual(adjustedDeltas(state, state.hands[0]), [84, -32, -32, -32]);
});

test("十抽一 takes one tenth of the winner receipt", () => {
  const state = game({
    jackpotShare: 10,
    stakeId: "128",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 8 }],
  });
  assert.equal(jackpotPot(state), 6.4);
  assert.deepEqual(adjustedDeltas(state, state.hands[0]), [57.6, -64, 0, 0]);
  assert.equal(formatMoneyAbs(6.4), "$6.4");
});

test("包自摸 still contributes a jackpot cut and does not take the pot", () => {
  const state = game({
    stakeId: "256",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, declaredFan: 10 }],
  });
  assert.equal(scoreHand(state, state.hands[0]).deltas[0], 384);
  assert.equal(jackpotPot(state), 48);
  assert.equal(replayJackpot(state).hands[0].jackpotWin, false);
  assert.deepEqual(adjustedDeltas(state, state.hands[0]), [336, -384, 0, 0]);
});

test("self-draw 10 fan takes the jackpot including that hand's cut and resets to 0", () => {
  const state = game({
    stakeId: "256",
    hands: [
      { id: "h1", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0, declaredFan: 4 },
      { id: "h2", kind: "win", winnerId: 2, winBy: "self-draw", discarderId: null, declaredFan: 10 },
    ],
  });
  assert.equal(scoreHand(state, state.hands[0]).deltas[1], 32);
  assert.equal(replayJackpot(state).hands[0].cut.n, 4n);
  const win = replayJackpot(state).hands[1];
  assert.equal(win.jackpotWin, true);
  assert.equal(jackpotPot(state), 0);
  const deltas = adjustedDeltas(state, state.hands[1]);
  assert.equal(scoreHand(state, state.hands[1]).deltas[2], 384);
  assert.equal(deltas[2], 388);
  assert.deepEqual(playingBalances(state).reduce((sum, amount) => sum + amount, 0), 0);
});

test("discard 10 fan does not take the jackpot", () => {
  const state = game({
    stakeId: "256",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 10 }],
  });
  assert.equal(replayJackpot(state).hands[0].jackpotWin, false);
  assert.equal(jackpotPot(state), 32);
});

test("8-fan cap and mainland have no jackpot", () => {
  const capped = canonicalGame({
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    jackpotShare: 8,
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 10 }],
    substitutions: [],
  });
  assert.equal(capped.jackpotShare, undefined);
  assert.equal(jackpotShareOf(capped), null);
  assert.equal(jackpotPot(capped), 0);
  assert.deepEqual(playingBalances(capped), balancesOf(capped));

  const mainland = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    jackpotShare: 8,
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null }],
    substitutions: [],
  });
  assert.equal(jackpotShareOf(mainland), null);
  assert.deepEqual(playingBalances(mainland), [30, -10, -10, -10]);
});

test("ending jackpot splits equally among the four players", () => {
  const state = game({
    stakeId: "128",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 8 }],
  });
  const split = endSplit(state);
  assert.equal(split.splits.length, 4);
  assert.equal(formatMoneyAbs(split.shareEach), "$2");
  const summary = finishedGameSummary(state, { finishedAt: "2026-12-20T00:00:00.000Z", id: "g1" });
  const money = Object.fromEntries(summary.players.map((row) => [row.nickname, row.money]));
  assert.equal(money["東"], 58);
  assert.equal(money["南"], -62);
  assert.equal(money["西"], 2);
  assert.equal(money["北"], 2);
});

test("undo restores jackpot because the pot is replayed from remaining hands", () => {
  const first = game({
    stakeId: "128",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 8 }],
  });
  assert.equal(jackpotPot(first), 8);
  const undone = game({ stakeId: "128", hands: [] });
  assert.equal(jackpotPot(undone), 0);
  const restored = game({
    stakeId: "128",
    hands: first.hands,
  });
  assert.equal(jackpotPot(restored), 8);
});

test("流局 does not change jackpot, and a fractional four-way split stays exact", () => {
  const state = game({
    jackpotShare: 10,
    stakeId: "128",
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 3 },
      { id: "d1", kind: "draw" },
    ],
  });
  assert.equal(scoreHand(state, state.hands[0]).deltas[0], 8);
  assert.equal(jackpotPot(state), 0.8);
  const split = endSplit(state);
  assert.equal(formatMoneyAbs(split.shareEach), "$0.2");
});

test("substitution splits leftover jackpot among settlement people", () => {
  const state = game({
    stakeId: "128",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 8 }],
    substitutions: [{ id: "s1", at: 1, seat: 3, left: "北" }],
    players: ["東", "南", "西", "北仔"],
  });
  const split = endSplit(state);
  assert.equal(split.splits.length, 5);
  assert.equal(formatMoneyAbs(split.shareEach), "$1.6");
});

test("canonical jackpot games keep the share for room sync", () => {
  const state = game({ jackpotShare: 10 });
  assert.equal(state.jackpotShare, 10);
  assert.deepEqual(canonicalGame(state), state);
});
