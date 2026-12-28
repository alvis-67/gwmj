import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { canonicalGame } from "../lib/game-state.mjs";
import { createRoom, getRoom, updateRoom } from "../lib/rooms.mjs";
import { balancesOf, scoreHand } from "../lib/score.mjs";
import { currentGameStats, finishedGameSummary, playerLifetimeStats, recordHandLine } from "../lib/stats.mjs";
import { openDatabase } from "./support.mjs";

const fixture = JSON.parse(fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "room-8469.json"),
  "utf8",
));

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

test("mainland 10/20 雙響 and 三響 charge the discarder once per winner", () => {
  const game = canonicalGame(mainland());
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "discard", discarderId: 1 }).deltas,
    [20, -20, 0, 0],
  );
  assert.deepEqual(
    scoreHand(game, {
      kind: "win",
      winnerId: 0,
      winnerIds: [0, 2],
      winBy: "discard",
      discarderId: 1,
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
    }).deltas,
    [20, -60, 20, 20],
  );
});

test("new mainland 20/40 雙響 and 三響 use $40 per winner", () => {
  const game = canonicalGame(mainland({ stakeId: "20-40" }));
  assert.deepEqual(
    scoreHand(game, {
      kind: "win",
      winnerId: 0,
      winnerIds: [0, 2],
      winBy: "discard",
      discarderId: 1,
      scoreVersion: 2,
    }).deltas,
    [40, -80, 40, 0],
  );
  assert.deepEqual(
    scoreHand(game, {
      kind: "win",
      winnerId: 0,
      winnerIds: [0, 2, 3],
      winBy: "discard",
      discarderId: 1,
      scoreVersion: 2,
    }).deltas,
    [40, -120, 40, 40],
  );
});

test("old mainland 20/40 雙響 still uses $40 per winner", () => {
  const game = canonicalGame(mainland({ stakeId: "20-40" }));
  assert.deepEqual(
    scoreHand(game, {
      kind: "win",
      winnerId: 0,
      winnerIds: [0, 2],
      winBy: "discard",
      discarderId: 1,
    }).deltas,
    [40, -80, 40, 0],
  );
  assert.deepEqual(
    scoreHand(game, { kind: "win", winnerId: 0, winBy: "discard", discarderId: 1 }).deltas,
    [40, -40, 0, 0],
  );
});

test("mainland 包自摸 amounts stay the same on already recorded scoreVersion 2 hands", () => {
  const ten = canonicalGame(mainland({ stakeId: "10-20" }));
  const forty = canonicalGame(mainland({ stakeId: "20-40" }));
  assert.deepEqual(
    scoreHand(ten, { kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 }).deltas,
    [30, -30, 0, 0],
  );
  assert.deepEqual(
    scoreHand(forty, { kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 }).deltas,
    [120, -120, 0, 0],
  );
});

test("new mainland 10/20 雙響 and 三響 still charge $20 per winner", () => {
  const game = canonicalGame(mainland({ stakeId: "10-20" }));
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

test("new mainland 10/20 包自摸 charges $60", () => {
  const ten = canonicalGame(mainland({ stakeId: "10-20" }));
  assert.deepEqual(
    scoreHand(ten, { kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 3 }).deltas,
    [60, -60, 0, 0],
  );
});

test("canonical mainland keeps 雙響 and 三響 and rejects invalid winners", () => {
  const kept = canonicalGame(mainland({
    hands: [
      { id: "double", kind: "win", winnerId: 0, winnerIds: [0, 2], winBy: "discard", discarderId: 1, scoreVersion: 2 },
      { id: "triple", kind: "win", winnerId: 3, winnerIds: [1, 2, 3], winBy: "discard", discarderId: 0, scoreVersion: 2 },
      { id: "single", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1 },
    ],
  }));
  assert.deepEqual(kept.hands[0].winnerIds, [0, 2]);
  assert.deepEqual(kept.hands[1].winnerIds, [1, 2, 3]);
  assert.equal(kept.hands[2].winnerIds, undefined);
  assert.deepEqual(canonicalGame(kept), kept);

  const bad = [
    { id: "dup", kind: "win", winnerId: 0, winnerIds: [0, 0], winBy: "discard", discarderId: 1 },
    { id: "self", kind: "win", winnerId: 0, winnerIds: [0, 1], winBy: "discard", discarderId: 1 },
    { id: "four", kind: "win", winnerId: 0, winnerIds: [0, 1, 2, 3], winBy: "discard", discarderId: 1 },
    { id: "bao", kind: "win", winnerId: 0, winnerIds: [0, 2], winBy: "bao-self-draw", discarderId: 1 },
    { id: "drawish", kind: "win", winnerId: 0, winnerIds: [0, 2], winBy: "self-draw", discarderId: null },
  ];
  for (const hand of bad) {
    assert.equal(canonicalGame(mainland({ hands: [hand] })), null, hand.id);
  }
});

test("Guangdong discard still pays one winner and ignores extra mainland winners", () => {
  const game = canonicalGame({
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winnerIds: [0, 2], winBy: "discard", discarderId: 1, declaredFan: 3 },
    ],
    substitutions: [],
  });
  assert.equal(game.hands[0].winnerIds, undefined);
  assert.deepEqual(scoreHand(game, game.hands[0]).deltas, [16, -16, 0, 0]);
});

test("scoreHand rejects a discarder who is also listed as a winner", () => {
  const game = canonicalGame(mainland());
  assert.throws(
    () => scoreHand(game, { kind: "win", winnerId: 0, winnerIds: [0, 1], winBy: "discard", discarderId: 1 }),
    /出銃要揀另一位玩家/,
  );
  assert.throws(
    () => scoreHand(game, { kind: "win", winnerId: 0, winnerIds: [0, 0], winBy: "discard", discarderId: 1 }),
    /食糊玩家要係唔同座位/,
  );
});

test("shared rooms keep mainland 雙響 winners", async () => {
  const pool = openDatabase();
  const created = await createRoom(pool, mainland({ started: true }));
  const saved = await updateRoom(pool, created.code, 1, {
    ...created.state,
    hands: [{
      id: "double",
      kind: "win",
      winnerId: 0,
      winnerIds: [0, 2],
      winBy: "discard",
      discarderId: 1,
      scoreVersion: 2,
    }],
  });
  assert.deepEqual(saved.state.hands[0].winnerIds, [0, 2]);
  const reloaded = await getRoom(pool, created.code);
  assert.deepEqual(reloaded.state.hands[0].winnerIds, [0, 2]);
  assert.equal(reloaded.state.hands[0].discarderId, 1);
  await pool.end();
});

test("雙響 and 三響 count each winner once and the discard as one lost hand", () => {
  const game = canonicalGame(mainland({
    hands: [
      {
        id: "double",
        kind: "win",
        winnerId: 0,
        winnerIds: [0, 2],
        winBy: "discard",
        discarderId: 1,
        scoreVersion: 2,
      },
      {
        id: "triple",
        kind: "win",
        winnerId: 1,
        winnerIds: [1, 2, 3],
        winBy: "discard",
        discarderId: 0,
        scoreVersion: 2,
      },
    ],
  }));
  const stats = currentGameStats(game);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").wins, 1);
  assert.equal(stats.players.find((row) => row.id === "SAI").wins, 2);
  assert.equal(stats.players.find((row) => row.id === "MING").wins, 1);
  assert.equal(stats.players.find((row) => row.id === "BAK").wins, 1);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").discardWins, 1);
  assert.equal(stats.players.find((row) => row.id === "SAI").discardWins, 2);

  const summary = finishedGameSummary(game, {
    id: "g-multi",
    finishedAt: "2026-12-28T04:00:00.000Z",
  });
  assert.equal(recordHandLine(summary.hands[0]), "東、西 食糊 · 南出銃 · 雙響");
  assert.equal(recordHandLine(summary.hands[1]), "南、西、北 食糊 · 東出銃 · 三響");

  const ming = playerLifetimeStats([summary], "MING");
  assert.equal(ming.wins, 1);
  assert.equal(ming.losses, 1);
  assert.equal(ming.discardLosses, 1);
  assert.equal(ming.baoSelfDrawLosses, 0);

  const bak = playerLifetimeStats([summary], "BAK");
  assert.equal(bak.wins, 1);
  assert.equal(bak.losses, 0);
  assert.equal(bak.discardLosses, 0);

  const alvis = playerLifetimeStats([summary], "ALVIS");
  assert.equal(alvis.wins, 1);
  assert.equal(alvis.losses, 1);
  assert.equal(alvis.discardLosses, 1);

  const sai = playerLifetimeStats([summary], "SAI");
  assert.equal(sai.wins, 2);
  assert.equal(sai.losses, 0);
});

test("past room 8469 records stay unchanged after 雙響 scoring is added", () => {
  const before = JSON.stringify(fixture);
  const game = canonicalGame(fixture);
  assert.equal(game.hands.every((hand) => hand.winnerIds == null), true);
  assert.deepEqual(balancesOf(game), [460, -140, -20, -300]);
  const summary = finishedGameSummary(game, {
    id: "session-8469-multi-check",
    finishedAt: "2026-12-27T00:00:00.000Z",
    roomCode: "8469",
  });
  assert.equal(summary.players.find((row) => row.id === "ALVISY").money, 460);
  assert.equal(summary.hands.every((hand) => hand.winnerIds == null), true);
  assert.equal(JSON.stringify(fixture), before);
});
