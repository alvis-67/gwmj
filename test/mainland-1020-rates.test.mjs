import assert from "node:assert/strict";
import test from "node:test";
import { canonicalGame } from "../lib/game-state.mjs";
import { listGameSummaries, recordsView, saveGameSummary } from "../lib/records.mjs";
import { balancesOf, scoreHand } from "../lib/score.mjs";
import { currentGameStats, finishedGameSummary, playerLifetimeStats } from "../lib/stats.mjs";
import { openDatabase } from "./support.mjs";

function mainland(overrides = {}) {
  return {
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [],
    substitutions: [],
    ...overrides,
  };
}

test("future mainland 10/20 hands use half of the new 20/40 rates", () => {
  const game = canonicalGame(mainland());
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

test("new mainland 10/20 雙響 and 三響 still pay each winner $20", () => {
  const game = canonicalGame(mainland());
  assert.deepEqual(
    scoreHand(game, {
      kind: "win",
      winnerId: 0,
      winnerIds: [0, 2],
      winBy: "discard",
      discarderId: 1,
      scoreVersion: 3,
    }).deltas,
    [20, -40, 20, 0],
  );
  assert.deepEqual(
    scoreHand(game, {
      kind: "win",
      winnerId: 0,
      winnerIds: [0, 2, 3],
      winBy: "discard",
      discarderId: 1,
      scoreVersion: 3,
    }).deltas,
    [20, -60, 20, 20],
  );
});

test("unversioned and scoreVersion 2 mainland 10/20 hands keep the previous amounts", () => {
  const game = canonicalGame(mainland({
    hands: [
      { id: "old-self", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null },
      { id: "old-bao", kind: "win", winnerId: 1, winBy: "bao-self-draw", discarderId: 2, scoreVersion: 2 },
      { id: "old-kong", kind: "kong", kongBy: "exposed", playerId: 3, discarderId: 0, scoreVersion: 2 },
    ],
  }));
  assert.equal(game.hands[0].scoreVersion, undefined);
  assert.equal(game.hands[1].scoreVersion, 2);
  assert.equal(game.hands[2].scoreVersion, 2);
  assert.deepEqual(scoreHand(game, game.hands[0]).deltas, [30, -10, -10, -10]);
  assert.deepEqual(scoreHand(game, game.hands[1]).deltas, [0, 30, -30, 0]);
  assert.deepEqual(scoreHand(game, game.hands[2]).deltas, [-20, 0, 0, 20]);
  assert.deepEqual(balancesOf(game), [10, 20, -40, 10]);
});

test("an in-progress mainland 10/20 session keeps old hands and scores later hands with the new amounts", () => {
  const game = canonicalGame(mainland({
    hands: [
      { id: "old-self", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, scoreVersion: 2 },
      { id: "old-kong", kind: "kong", kongBy: "exposed", playerId: 1, discarderId: 2, scoreVersion: 2 },
      { id: "new-self", kind: "win", winnerId: 3, winBy: "self-draw", discarderId: null, scoreVersion: 3 },
      { id: "new-kong", kind: "kong", kongBy: "exposed", playerId: 2, discarderId: 0, scoreVersion: 3 },
      { id: "new-bao", kind: "win", winnerId: 1, winBy: "bao-self-draw", discarderId: 0, scoreVersion: 3 },
    ],
  }));
  assert.equal(game.hands[0].scoreVersion, 2);
  assert.equal(game.hands[2].scoreVersion, 3);
  assert.deepEqual(scoreHand(game, game.hands[0]).deltas, [30, -10, -10, -10]);
  assert.deepEqual(scoreHand(game, game.hands[1]).deltas, [0, 20, -20, 0]);
  assert.deepEqual(scoreHand(game, game.hands[2]).deltas, [-20, -20, -20, 60]);
  assert.deepEqual(scoreHand(game, game.hands[3]).deltas, [-30, 0, 30, 0]);
  assert.deepEqual(scoreHand(game, game.hands[4]).deltas, [-60, 60, 0, 0]);
  assert.deepEqual(balancesOf(game), [-80, 50, -20, 50]);

  const stats = currentGameStats(game);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").money, -80);
  assert.equal(stats.players.find((row) => row.id === "MING").money, 50);
  assert.equal(stats.players.find((row) => row.id === "BAK").money, 50);

  const summary = finishedGameSummary(game, {
    id: "mixed-1020",
    finishedAt: "2026-12-28T05:00:00.000Z",
  });
  assert.equal(summary.hands[0].scoreVersion, 2);
  assert.equal(summary.hands[2].scoreVersion, 3);
  assert.equal(summary.players.find((row) => row.id === "ALVIS").money, -80);
  assert.equal(playerLifetimeStats([summary], "BAK").money, 50);
});

test("already saved mainland 10/20 summaries keep their stored totals after the 10/20 change", async () => {
  const pool = openDatabase();
  const saved = {
    id: "session-1020-saved",
    finishedAt: "2026-12-28T04:00:00.000Z",
    roomCode: "1020",
    ruleId: "mainland",
    sessionKey: "saved-1020",
    players: [
      { id: "ALVIS", nickname: "東", wins: 2, fan8: 0, fan10: 0, money: 60 },
      { id: "MING", nickname: "南", wins: 0, fan8: 0, fan10: 0, money: -40 },
      { id: "SAI", nickname: "西", wins: 0, fan8: 0, fan10: 0, money: -10 },
      { id: "BAK", nickname: "北", wins: 0, fan8: 0, fan10: 0, money: -10 },
    ],
    hands: [
      { id: "h1", kind: "win", index: 0, winnerId: 0, winBy: "self-draw", discarderId: null, scoreVersion: 2 },
      { id: "h2", kind: "win", index: 1, winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 },
    ],
  };
  const before = JSON.stringify(saved);
  await saveGameSummary(pool, { summary: saved });
  const stored = await listGameSummaries(pool);
  assert.equal(stored.length, 1);
  assert.equal(JSON.stringify(saved), before);
  const view = await recordsView(pool, "ALVIS");
  assert.equal(view.byRule.mainland.lifetime.money, 60);
  assert.equal((await recordsView(pool, "MING")).byRule.mainland.lifetime.money, -40);
  const again = await saveGameSummary(pool, {
    game: canonicalGame(mainland({
      hands: [
        { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, scoreVersion: 2 },
        { id: "h2", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 },
      ],
    })),
    roomCode: "1020",
  });
  assert.equal(again.duplicate, true);
  const after = await listGameSummaries(pool);
  assert.equal(after.length, 1);
  assert.equal(after[0].players.find((row) => row.id === "ALVIS").money, 60);
  assert.equal(after[0].players.find((row) => row.id === "MING").money, -40);
  await pool.end();
});

test("correcting a recorded mainland 10/20 hand keeps that hand's original rates", () => {
  const game = canonicalGame(mainland({
    hands: [
      { id: "old-self", kind: "win", winnerId: 1, winBy: "self-draw", discarderId: null, scoreVersion: 2 },
    ],
  }));
  assert.deepEqual(scoreHand(game, game.hands[0]).deltas, [-10, 30, -10, -10]);
  const corrected = canonicalGame({
    ...game,
    hands: [
      { id: "old-self", kind: "win", winnerId: 1, winBy: "bao-self-draw", discarderId: 0, scoreVersion: 2 },
    ],
  });
  assert.equal(corrected.hands[0].scoreVersion, 2);
  assert.deepEqual(scoreHand(corrected, corrected.hands[0]).deltas, [-30, 30, 0, 0]);
});
