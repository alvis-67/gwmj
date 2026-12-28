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

test("Guangdong 包自摸 charges one discarder three self-draw portions", () => {
  const examples = [
    { stakeId: "256", fan: 3, selfDraw: 8, discard: 16, bao: 24 },
    { stakeId: "256", fan: 4, selfDraw: 16, discard: 32, bao: 48 },
    { stakeId: "256", fan: 8, selfDraw: 64, discard: 128, bao: 192 },
    { stakeId: "1024", fan: 3, selfDraw: 32, discard: 64, bao: 96 },
    { stakeId: "1024", fan: 8, selfDraw: 256, discard: 512, bao: 768 },
    { stakeId: "512", fan: 3, selfDraw: 16, discard: 32, bao: 48 },
    { stakeId: "512", fan: 8, selfDraw: 128, discard: 256, bao: 384 },
    { stakeId: "128", fan: 3, selfDraw: 4, discard: 8, bao: 12 },
    { stakeId: "128", fan: 8, selfDraw: 32, discard: 64, bao: 96 },
  ];
  for (const example of examples) {
    const game = canonicalGame(guangdong({
      cap: 10,
      stakeId: example.stakeId,
      hands: [
        { id: "bao", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, declaredFan: example.fan },
        { id: "discard", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: example.fan },
        { id: "self", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: example.fan },
      ],
    }));
    const bao = scoreHand(game, game.hands[0]);
    const discard = scoreHand(game, game.hands[1]);
    const selfDraw = scoreHand(game, game.hands[2]);
    assert.equal(bao.payments.length, 1, `${example.stakeId} ${example.fan}`);
    assert.equal(bao.payments[0].from, 1);
    assert.equal(bao.payments[0].amount, example.bao);
    assert.deepEqual(bao.deltas, [example.bao, -example.bao, 0, 0]);
    assert.equal(discard.payments[0].amount, example.discard);
    assert.deepEqual(discard.deltas, [example.discard, -example.discard, 0, 0]);
    assert.equal(selfDraw.payments[0].amount, example.selfDraw);
    assert.deepEqual(selfDraw.deltas, [example.selfDraw * 3, -example.selfDraw, -example.selfDraw, -example.selfDraw]);
  }
});

test("Guangdong 8番 cap scores 9番 and 10番 包自摸 as 8番", () => {
  for (const declaredFan of [9, 10]) {
    const game = canonicalGame(guangdong({
      cap: 8,
      stakeId: "256",
      hands: [
        { id: "h1", kind: "win", winnerId: 2, winBy: "bao-self-draw", discarderId: 3, declaredFan },
      ],
    }));
    const scored = scoreHand(game, game.hands[0]);
    assert.equal(scored.capped, true);
    assert.equal(scored.scoredFan, 8);
    assert.equal(scored.payments[0].amount, 192);
    assert.deepEqual(scored.deltas, [0, 0, 192, -192]);
  }
});

test("Guangdong 10番 cap keeps 9番 and 10番 包自摸 on their own rows", () => {
  const nine = canonicalGame(guangdong({
    cap: 10,
    stakeId: "256",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, declaredFan: 9 }],
  }));
  const ten = canonicalGame(guangdong({
    cap: 10,
    stakeId: "256",
    hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, declaredFan: 10 }],
  }));
  assert.equal(scoreHand(nine, nine.hands[0]).capped, false);
  assert.equal(scoreHand(nine, nine.hands[0]).payments[0].amount, 288);
  assert.equal(scoreHand(ten, ten.hands[0]).payments[0].amount, 384);
});

test("old Guangdong discard and self-draw hands still score as before", () => {
  const saved = {
    version: 1,
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 3 },
      { id: "h2", kind: "win", winnerId: 2, winBy: "self-draw", discarderId: null, declaredFan: 4 },
    ],
    substitutions: [],
  };
  const game = canonicalGame(saved);
  assert.equal(game.hands[0].winBy, "discard");
  assert.equal(game.hands[1].winBy, "self-draw");
  assert.deepEqual(scoreHand(game, game.hands[0]).deltas, [16, -16, 0, 0]);
  assert.deepEqual(scoreHand(game, game.hands[1]).deltas, [-16, -16, 48, -16]);
  assert.deepEqual(balancesOf(game), [0, -32, 48, -16]);
});

test("already recorded mainland 10/20 包自摸 with scoreVersion 2 still charges $30", () => {
  const game = canonicalGame(mainland({
    hands: [
      { id: "bao", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 },
    ],
  }));
  const scored = scoreHand(game, game.hands[0]);
  assert.equal(scored.payments.length, 1);
  assert.equal(scored.payments[0].from, 1);
  assert.equal(scored.payments[0].amount, 30);
  assert.deepEqual(scored.deltas, [30, -30, 0, 0]);
  assert.deepEqual(balancesOf(game), [30, -30, 0, 0]);
});

test("new mainland 10/20 包自摸 charges one player $60", () => {
  const game = canonicalGame(mainland({
    hands: [
      { id: "bao", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 3 },
    ],
  }));
  const scored = scoreHand(game, game.hands[0]);
  assert.equal(scored.payments.length, 1);
  assert.equal(scored.payments[0].from, 1);
  assert.equal(scored.payments[0].amount, 60);
  assert.deepEqual(scored.deltas, [60, -60, 0, 0]);
  assert.deepEqual(balancesOf(game), [60, -60, 0, 0]);
});

test("new mainland 20/40 包自摸 charges one player $120", () => {
  const game = canonicalGame(mainland({
    stakeId: "20-40",
    hands: [
      { id: "bao", kind: "win", winnerId: 2, winBy: "bao-self-draw", discarderId: 3, scoreVersion: 2 },
    ],
  }));
  const scored = scoreHand(game, game.hands[0]);
  assert.equal(scored.payments.length, 1);
  assert.equal(scored.payments[0].from, 3);
  assert.equal(scored.payments[0].amount, 120);
  assert.deepEqual(scored.deltas, [0, 0, 120, -120]);
  assert.deepEqual(balancesOf(game), [0, 0, 120, -120]);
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
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1 }).deltas,
    [30, -30, 0, 0],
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

test("saved mainland 20/40 hands without a score version keep the previous amounts", () => {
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

test("future mainland 20/40 hands use the newly agreed amounts", () => {
  const game = canonicalGame(mainland({ stakeId: "20-40" }));
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, scoreVersion: 2 }).deltas,
    [120, -40, -40, -40],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, scoreVersion: 2 }).deltas,
    [40, -40, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 }).deltas,
    [120, -120, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "exposed", playerId: 2, discarderId: 3, scoreVersion: 2 }).deltas,
    [0, 0, 60, -60],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "concealed", playerId: 1, discarderId: null, scoreVersion: 2 }).deltas,
    [-40, 120, -40, -40],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "added", playerId: 3, discarderId: null, scoreVersion: 2 }).deltas,
    [-20, -20, -20, 60],
  );
});

test("already recorded mainland 10/20 hands with scoreVersion 2 keep the previous amounts", () => {
  const game = canonicalGame(mainland({ stakeId: "10-20" }));
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, scoreVersion: 2 }).deltas,
    [30, -10, -10, -10],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, scoreVersion: 2 }).deltas,
    [20, -20, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 }).deltas,
    [30, -30, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "exposed", playerId: 2, discarderId: 3, scoreVersion: 2 }).deltas,
    [0, 0, 20, -20],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "concealed", playerId: 1, discarderId: null, scoreVersion: 2 }).deltas,
    [-20, 60, -20, -20],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "added", playerId: 3, discarderId: null, scoreVersion: 2 }).deltas,
    [-10, -10, -10, 30],
  );
});

test("future mainland 10/20 hands use the newly agreed amounts", () => {
  const game = canonicalGame(mainland({ stakeId: "10-20" }));
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, scoreVersion: 3 }).deltas,
    [60, -20, -20, -20],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, scoreVersion: 3 }).deltas,
    [20, -20, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 3 }).deltas,
    [60, -60, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "exposed", playerId: 2, discarderId: 3, scoreVersion: 3 }).deltas,
    [0, 0, 30, -30],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "concealed", playerId: 1, discarderId: null, scoreVersion: 3 }).deltas,
    [-20, 60, -20, -20],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "added", playerId: 3, discarderId: null, scoreVersion: 3 }).deltas,
    [-10, -10, -10, 30],
  );
});

test("future mainland 20/40 hands keep the scoreVersion 2 amounts on scoreVersion 3", () => {
  const game = canonicalGame(mainland({ stakeId: "20-40" }));
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, scoreVersion: 3 }).deltas,
    [120, -40, -40, -40],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 3 }).deltas,
    [120, -120, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "kong", kongBy: "exposed", playerId: 2, discarderId: 3, scoreVersion: 3 }).deltas,
    [0, 0, 60, -60],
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
