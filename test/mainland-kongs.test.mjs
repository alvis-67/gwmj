import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { canonicalGame } from "../lib/game-state.mjs";
import { recordsView, saveGameSummary } from "../lib/records.mjs";
import { finishedGameSummary, playerLifetimeStats, recordsByRule } from "../lib/stats.mjs";
import { openDatabase } from "./support.mjs";

const fixture = JSON.parse(fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "room-8469.json"),
  "utf8",
));

test("mainland lifetime counts 明槓, 暗槓, and 補槓 for the ID who made the kong", () => {
  const summary = finishedGameSummary(canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "20-40",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "k1", kind: "kong", kongBy: "exposed", playerId: 0, discarderId: 1 },
      { id: "k2", kind: "kong", kongBy: "concealed", playerId: 0, discarderId: null },
      { id: "k3", kind: "kong", kongBy: "added", playerId: 1, discarderId: null },
      { id: "h1", kind: "win", winnerId: 2, winBy: "self-draw", discarderId: null },
    ],
    substitutions: [],
  }), {
    id: "g-kong-count",
    finishedAt: "2026-12-22T04:00:00.000Z",
  });

  const alvis = playerLifetimeStats([summary], "ALVIS");
  assert.equal(alvis.exposedKongs, 1);
  assert.equal(alvis.concealedKongs, 1);
  assert.equal(alvis.addedKongs, 0);
  assert.equal(alvis.paidExposedKongs, 0);
  assert.equal(alvis.paidConcealedKongs, 0);
  assert.equal(alvis.paidAddedKongs, 1);

  const ming = playerLifetimeStats([summary], "MING");
  assert.equal(ming.exposedKongs, 0);
  assert.equal(ming.concealedKongs, 0);
  assert.equal(ming.addedKongs, 1);
  assert.equal(ming.paidExposedKongs, 1);
  assert.equal(ming.paidConcealedKongs, 1);
  assert.equal(ming.paidAddedKongs, 0);

  const sai = playerLifetimeStats([summary], "SAI");
  assert.equal(sai.exposedKongs, 0);
  assert.equal(sai.concealedKongs, 0);
  assert.equal(sai.addedKongs, 0);
  assert.equal(sai.paidExposedKongs, 0);
  assert.equal(sai.paidConcealedKongs, 1);
  assert.equal(sai.paidAddedKongs, 1);
});

test("kongs stay with the ID who made them after a mid-game substitution", () => {
  const summary = finishedGameSummary(canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "新人", "西", "北"],
    stakeId: "10-20",
    started: true,
    playerIds: ["ALVIS", "REX", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "k1", kind: "kong", kongBy: "exposed", playerId: 1, discarderId: 0 },
      { id: "k2", kind: "kong", kongBy: "added", playerId: 1, discarderId: null },
      { id: "k3", kind: "kong", kongBy: "concealed", playerId: 1, discarderId: null },
    ],
    substitutions: [{ id: "s1", seat: 1, at: 2, left: "南", leftId: "MING" }],
  }), {
    id: "g-kong-sub",
    finishedAt: "2026-12-23T04:00:00.000Z",
  });

  assert.equal(summary.hands[0].playerPlayerId, "MING");
  assert.equal(summary.hands[1].playerPlayerId, "MING");
  assert.equal(summary.hands[2].playerPlayerId, "REX");

  const ming = playerLifetimeStats([summary], "MING");
  assert.equal(ming.exposedKongs, 1);
  assert.equal(ming.addedKongs, 1);
  assert.equal(ming.concealedKongs, 0);
  assert.equal(ming.paidExposedKongs, 0);
  assert.equal(ming.paidAddedKongs, 0);
  assert.equal(ming.paidConcealedKongs, 0);

  const rex = playerLifetimeStats([summary], "REX");
  assert.equal(rex.exposedKongs, 0);
  assert.equal(rex.addedKongs, 0);
  assert.equal(rex.concealedKongs, 1);
  assert.equal(rex.paidExposedKongs, 0);
  assert.equal(rex.paidAddedKongs, 0);
  assert.equal(rex.paidConcealedKongs, 0);

  const alvis = playerLifetimeStats([summary], "ALVIS");
  assert.equal(alvis.paidExposedKongs, 1);
  assert.equal(alvis.paidAddedKongs, 1);
  assert.equal(alvis.paidConcealedKongs, 1);
});

test("already saved mainland summaries compute kong counts from stored hands", () => {
  const stored = {
    id: "saved-mainland",
    finishedAt: "2026-12-24T04:00:00.000Z",
    roomCode: "6204",
    ruleId: "mainland",
    players: [
      { id: "ALVIS", nickname: "東", wins: 0, fan8: 0, fan10: 0, money: 20 },
      { id: "MING", nickname: "南", wins: 0, fan8: 0, fan10: 0, money: -20 },
    ],
    hands: [
      {
        id: "k1",
        kind: "kong",
        kongBy: "exposed",
        player: "東",
        playerPlayerId: "ALVIS",
        discarder: "南",
        discarderPlayerId: "MING",
        seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
      },
      {
        id: "k2",
        kind: "kong",
        kongBy: "added",
        playerId: 0,
        seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
      },
    ],
  };
  const before = JSON.stringify(stored);
  const alvis = recordsByRule([stored], "ALVIS").mainland.lifetime;
  assert.equal(alvis.exposedKongs, 1);
  assert.equal(alvis.addedKongs, 1);
  assert.equal(alvis.concealedKongs, 0);
  assert.equal(alvis.paidExposedKongs, 0);
  assert.equal(alvis.paidAddedKongs, 0);
  assert.equal(alvis.paidConcealedKongs, 0);
  const ming = recordsByRule([stored], "MING").mainland.lifetime;
  assert.equal(ming.paidExposedKongs, 1);
  assert.equal(ming.paidAddedKongs, 1);
  assert.equal(ming.paidConcealedKongs, 0);
  assert.equal(JSON.stringify(stored), before);
});

test("room 8469 kong hands produce per-ID 明槓, 暗槓, and 補槓 counts", async () => {
  const game = canonicalGame(fixture);
  const summary = finishedGameSummary(game, {
    id: "session-8469-fixture",
    finishedAt: "2026-12-27T00:00:00.000Z",
    roomCode: "8469",
  });
  const storedHands = summary.hands.filter((hand) => hand.kind === "kong");
  assert.equal(storedHands.length, 41);

  const expected = {
    ALVISY: { exposedKongs: 9, concealedKongs: 1, addedKongs: 8 },
    REXHO1985: { exposedKongs: 4, concealedKongs: 2, addedKongs: 3 },
    DEREK: { exposedKongs: 5, concealedKongs: 0, addedKongs: 1 },
    JACKY: { exposedKongs: 1, concealedKongs: 0, addedKongs: 1 },
    SHIRLEY: { exposedKongs: 0, concealedKongs: 0, addedKongs: 3 },
  };
  for (const [id, counts] of Object.entries(expected)) {
    const stats = playerLifetimeStats([summary], id);
    assert.equal(stats.exposedKongs, counts.exposedKongs, id);
    assert.equal(stats.concealedKongs, counts.concealedKongs, id);
    assert.equal(stats.addedKongs, counts.addedKongs, id);
  }

  const pool = openDatabase();
  await saveGameSummary(pool, { summary });
  const view = await recordsView(pool, "JACKY");
  assert.equal(view.byRule.mainland.lifetime.exposedKongs, 1);
  assert.equal(view.byRule.mainland.lifetime.addedKongs, 1);
  const shirley = await recordsView(pool, "SHIRLEY");
  assert.equal(shirley.byRule.mainland.lifetime.addedKongs, 3);
  assert.equal(shirley.byRule.mainland.lifetime.exposedKongs, 0);
  await pool.end();
});
