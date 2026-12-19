import assert from "node:assert/strict";
import test from "node:test";
import { canonicalGame } from "../lib/game-state.mjs";
import { balancesOf, scoreHand } from "../lib/score.mjs";

function guangdong(overrides = {}) {
  return {
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [],
    substitutions: [],
    ...overrides,
  };
}

function mainland(overrides = {}) {
  return {
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    hands: [],
    substitutions: [],
    ...overrides,
  };
}

test("existing Guangdong game still scores 3番 self-draw as +$24", () => {
  const saved = {
    version: 1,
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 3 },
    ],
    substitutions: [],
  };
  const game = canonicalGame(saved);
  assert.equal(game.ruleId, "guangdong");
  assert.deepEqual(balancesOf(game), [24, -8, -8, -8]);
  const scored = scoreHand(game, game.hands[0]);
  assert.equal(scored.scoredFan, 3);
  assert.equal(scored.payments[0].amount, 8);
});

test("Guangdong 8番 cap still scores 9番 as 8番", () => {
  const game = canonicalGame(guangdong({
    hands: [
      { id: "h1", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0, declaredFan: 9 },
    ],
  }));
  const scored = scoreHand(game, game.hands[0]);
  assert.equal(scored.capped, true);
  assert.equal(scored.scoredFan, 8);
  assert.deepEqual(scored.deltas, [-128, 128, 0, 0]);
});

test("mainland 10/20 pays the agreed win and kong amounts", () => {
  const game = canonicalGame(mainland());
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null }).deltas,
    [30, -10, -10, -10],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "discard", discarderId: 1 }).deltas,
    [20, -20, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "exposed", playerId: 2, discarderId: 3 }).deltas,
    [0, 0, 20, -20],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "concealed", playerId: 1, discarderId: null }).deltas,
    [-20, 60, -20, -20],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "added", playerId: 3, discarderId: null }).deltas,
    [-10, -10, -10, 30],
  );
});

test("mainland 20/40 doubles the 10/20 amounts", () => {
  const game = canonicalGame(mainland({ stakeId: "20-40" }));
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null }).deltas,
    [60, -20, -20, -20],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "discard", discarderId: 1 }).deltas,
    [40, -40, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "exposed", playerId: 2, discarderId: 3 }).deltas,
    [0, 0, 40, -40],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "concealed", playerId: 1, discarderId: null }).deltas,
    [-40, 120, -40, -40],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "added", playerId: 3, discarderId: null }).deltas,
    [-20, -20, -20, 60],
  );
});

test("a mainland kong is scored immediately, before any win", () => {
  const game = canonicalGame(mainland({
    hands: [
      { id: "k1", kind: "kong", kongBy: "concealed", playerId: 0, discarderId: null },
    ],
  }));
  assert.equal(game.hands[0].kind, "kong");
  assert.deepEqual(balancesOf(game), [60, -20, -20, -20]);
  const afterWin = canonicalGame({
    ...game,
    hands: [
      ...game.hands,
      { id: "h1", kind: "win", winnerId: 1, winBy: "discard", discarderId: 2 },
    ],
  });
  assert.deepEqual(balancesOf(afterWin), [60, 0, -40, -20]);
});
