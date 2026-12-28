import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { canonicalGame } from "../lib/game-state.mjs";
import { listGameSummaries, recordsView, saveGameSummary } from "../lib/records.mjs";
import { balancesOf, scoreHand } from "../lib/score.mjs";
import { currentGameStats, finishedGameSummary, playerLifetimeStats } from "../lib/stats.mjs";
import { openDatabase } from "./support.mjs";

const fixture = JSON.parse(fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "room-8469.json"),
  "utf8",
));

const ROOM_8469_TOTALS = {
  ALVISY: 460,
  DEREK: -300,
  JACKY: -300,
  REXHO1985: -20,
  SHIRLEY: -80,
};

function mainland(overrides = {}) {
  return {
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "20-40",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [],
    substitutions: [],
    ...overrides,
  };
}

function moneyById(summary) {
  return Object.fromEntries(
    summary.players.filter((row) => row.id).map((row) => [row.id, row.money]),
  );
}

test("room 8469 still scores the stored mainland 20/40 totals from unversioned hands", () => {
  const before = JSON.stringify(fixture);
  const game = canonicalGame(fixture);
  assert.equal(game.stakeId, "20-40");
  assert.equal(game.hands.every((hand) => hand.scoreVersion == null), true);
  assert.deepEqual(balancesOf(game), [460, -140, -20, -300]);

  const summary = finishedGameSummary(game, {
    id: "session-8469-fixture",
    finishedAt: "2026-12-27T00:00:00.000Z",
    roomCode: "8469",
  });
  const byId = moneyById(summary);
  for (const [id, money] of Object.entries(ROOM_8469_TOTALS)) {
    assert.equal(byId[id], money, id);
    assert.equal(playerLifetimeStats([summary], id).money, money, id);
  }
  const unknown = summary.players.find((row) => !row.id && row.nickname === "吸錢大嫂");
  assert.equal(unknown.money, 240);
  assert.equal(JSON.stringify(fixture), before);
});

test("already saved room 8469 summaries keep their stored totals after the 20/40 change", async () => {
  const pool = openDatabase();
  const saved = {
    id: "session-8469-saved",
    finishedAt: "2026-12-27T20:51:38.610Z",
    roomCode: "8469",
    ruleId: "mainland",
    sessionKey: "saved-8469",
    players: [
      { id: "ALVISY", nickname: "好撚勁的主席", wins: 27, fan8: 0, fan10: 0, money: 460 },
      { id: "DEREK", nickname: "自摸西", wins: 23, fan8: 0, fan10: 0, money: -300 },
      { id: "JACKY", nickname: "槓上自摸", wins: 8, fan8: 0, fan10: 0, money: -300 },
      { id: "REXHO1985", nickname: "我要食胡呀！", wins: 15, fan8: 0, fan10: 0, money: -20 },
      { id: "SHIRLEY", nickname: "吸錢大嫂", wins: 5, fan8: 0, fan10: 0, money: -80 },
      { id: null, nickname: "吸錢大嫂", wins: 2, fan8: 0, fan10: 0, money: 240 },
    ],
    hands: canonicalGame(fixture).hands.map((hand, index) => ({
      id: hand.id,
      kind: hand.kind,
      index,
    })),
  };
  const before = JSON.stringify(saved);
  await saveGameSummary(pool, { summary: saved });
  const stored = await listGameSummaries(pool);
  assert.equal(stored.length, 1);
  assert.equal(JSON.stringify(saved), before);
  const view = await recordsView(pool, "ALVISY");
  assert.equal(view.byRule.mainland.lifetime.money, 460);
  assert.equal((await recordsView(pool, "DEREK")).byRule.mainland.lifetime.money, -300);
  assert.equal((await recordsView(pool, "JACKY")).byRule.mainland.lifetime.money, -300);
  assert.equal((await recordsView(pool, "REXHO1985")).byRule.mainland.lifetime.money, -20);
  assert.equal((await recordsView(pool, "SHIRLEY")).byRule.mainland.lifetime.money, -80);
  const again = await saveGameSummary(pool, {
    game: canonicalGame(fixture),
    roomCode: "8469",
  });
  assert.equal(again.duplicate, true);
  const after = await listGameSummaries(pool);
  assert.equal(after.length, 1);
  assert.equal(after[0].players.find((row) => row.id === "ALVISY").money, 460);
  assert.equal(after[0].players.find((row) => row.id === "JACKY").money, -300);
  await pool.end();
});

test("past mainland totals stay the same after 包自摸 scoring is added", () => {
  const before = JSON.stringify(fixture);
  const game = canonicalGame(fixture);
  assert.equal(game.hands.some((hand) => hand.winBy === "bao-self-draw"), false);
  assert.deepEqual(balancesOf(game), [460, -140, -20, -300]);
  const summary = finishedGameSummary(game, {
    id: "session-8469-bao-check",
    finishedAt: "2026-12-27T00:00:00.000Z",
    roomCode: "8469",
  });
  const byId = moneyById(summary);
  for (const [id, money] of Object.entries(ROOM_8469_TOTALS)) {
    assert.equal(byId[id], money, id);
  }
  assert.equal(JSON.stringify(fixture), before);
});

test("an in-progress mainland 20/40 session keeps old hands and scores later hands with the new amounts", () => {
  const game = canonicalGame(mainland({
    hands: [
      { id: "old-self", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null },
      { id: "old-kong", kind: "kong", kongBy: "exposed", playerId: 1, discarderId: 2 },
      { id: "new-self", kind: "win", winnerId: 3, winBy: "self-draw", discarderId: null, scoreVersion: 2 },
      { id: "new-kong", kind: "kong", kongBy: "exposed", playerId: 2, discarderId: 0, scoreVersion: 2 },
    ],
  }));
  assert.equal(game.hands[0].scoreVersion, undefined);
  assert.equal(game.hands[2].scoreVersion, 2);
  assert.deepEqual(scoreHand(game, game.hands[0]).deltas, [60, -20, -20, -20]);
  assert.deepEqual(scoreHand(game, game.hands[1]).deltas, [0, 40, -40, 0]);
  assert.deepEqual(scoreHand(game, game.hands[2]).deltas, [-40, -40, -40, 120]);
  assert.deepEqual(scoreHand(game, game.hands[3]).deltas, [-60, 0, 60, 0]);
  assert.deepEqual(balancesOf(game), [-40, -20, -40, 100]);

  const stats = currentGameStats(game);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").money, -40);
  assert.equal(stats.players.find((row) => row.id === "BAK").money, 100);

  const summary = finishedGameSummary(game, {
    id: "mixed-2040",
    finishedAt: "2026-12-28T04:00:00.000Z",
  });
  assert.equal(summary.hands[0].scoreVersion, undefined);
  assert.equal(summary.hands[2].scoreVersion, 2);
  assert.equal(summary.players.find((row) => row.id === "ALVIS").money, -40);
  assert.equal(playerLifetimeStats([summary], "BAK").money, 100);
});
