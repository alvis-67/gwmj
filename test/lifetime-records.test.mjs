import assert from "node:assert/strict";
import test from "node:test";
import { canonicalGame } from "../lib/game-state.mjs";
import { recordsView, saveGameSummary } from "../lib/records.mjs";
import { finishedGameSummary, playerLifetimeStats } from "../lib/stats.mjs";
import { openDatabase } from "./support.mjs";

function game(overrides = {}) {
  return {
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [],
    substitutions: [],
    ...overrides,
  };
}

test("lifetime stats count wins, capped fan, discard losses, 包自摸, self-draw losses, draws, and money", () => {
  const summary = finishedGameSummary(canonicalGame(game({
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 5 },
      { id: "h2", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0, declaredFan: 4 },
      { id: "h3", kind: "win", winnerId: 2, winBy: "bao-self-draw", discarderId: 0, declaredFan: 10 },
      { id: "h4", kind: "win", winnerId: 1, winBy: "self-draw", discarderId: null, declaredFan: 6 },
      { id: "h5", kind: "draw" },
      { id: "h6", kind: "win", winnerId: 3, winBy: "discard", discarderId: 2, declaredFan: 3 },
      { id: "h7", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 9 },
    ],
  })), {
    id: "g-life",
    finishedAt: "2026-12-20T04:00:00.000Z",
  });

  assert.deepEqual(summary.hands[0].seatPlayerIds, ["ALVIS", "MING", "SAI", "BAK"]);
  assert.equal(summary.hands[2].countedFan, 8);
  assert.equal(summary.hands[6].countedFan, 8);

  const alvis = playerLifetimeStats([summary], "alvis");
  assert.equal(alvis.wins, 2);
  assert.deepEqual(alvis.winFans, [5, 8]);
  assert.equal(alvis.losses, 3);
  assert.equal(alvis.discardLosses, 1);
  assert.equal(alvis.baoSelfDrawLosses, 1);
  assert.equal(alvis.selfDrawLosses, 1);
  assert.equal(alvis.losses, alvis.discardLosses + alvis.baoSelfDrawLosses + alvis.selfDrawLosses);
  assert.equal(alvis.showFan, true);
  assert.equal(alvis.money, summary.players.find((row) => row.id === "ALVIS").money);

  const ming = playerLifetimeStats([summary], "MING");
  assert.equal(ming.wins, 2);
  assert.equal(ming.discardLosses, 1);
  assert.equal(ming.baoSelfDrawLosses, 0);
  assert.equal(ming.selfDrawLosses, 1);
  assert.equal(ming.losses, 2);
  assert.equal(ming.losses, ming.discardLosses + ming.baoSelfDrawLosses + ming.selfDrawLosses);

  const sai = playerLifetimeStats([summary], "SAI");
  assert.equal(sai.wins, 1);
  assert.equal(sai.discardLosses, 1);
  assert.equal(sai.baoSelfDrawLosses, 0);
  assert.equal(sai.selfDrawLosses, 2);
  assert.equal(sai.losses, 3);
  assert.equal(sai.losses, sai.discardLosses + sai.baoSelfDrawLosses + sai.selfDrawLosses);

  const bak = playerLifetimeStats([summary], "BAK");
  assert.equal(bak.wins, 1);
  assert.equal(bak.discardLosses, 0);
  assert.equal(bak.baoSelfDrawLosses, 0);
  assert.equal(bak.selfDrawLosses, 2);
  assert.equal(bak.losses, 2);
  assert.equal(bak.losses, bak.discardLosses + bak.baoSelfDrawLosses + bak.selfDrawLosses);
});

test("old summaries without countedFan use declared fan against the 8-fan cap", () => {
  const stats = playerLifetimeStats([{
    id: "old",
    finishedAt: "2026-11-01T00:00:00.000Z",
    ruleId: "guangdong",
    cap: 8,
    players: [{ id: "ALVIS", nickname: "東", wins: 1, fan8: 1, fan10: 0, money: 128 }],
    hands: [{
      kind: "win",
      winnerPlayerId: "ALVIS",
      winBy: "self-draw",
      declaredFan: 10,
    }],
  }], "ALVIS");
  assert.equal(stats.wins, 1);
  assert.deepEqual(stats.winFans, [8]);
  assert.equal(stats.money, 128);
});

test("mainland lifetime stats keep wins, losses, and kong money without inventing fan", () => {
  const summary = finishedGameSummary(canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null },
      { id: "h2", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0 },
      { id: "k1", kind: "kong", kongBy: "concealed", playerId: 1, discarderId: null },
      { id: "d1", kind: "draw" },
    ],
    substitutions: [],
  }), {
    id: "g-main",
    finishedAt: "2026-12-21T04:00:00.000Z",
  });
  const alvis = playerLifetimeStats([summary], "ALVIS");
  assert.equal(alvis.wins, 1);
  assert.deepEqual(alvis.winFans, []);
  assert.equal(alvis.showFan, false);
  assert.equal(alvis.losses, 1);
  assert.equal(alvis.discardLosses, 1);
  assert.equal(alvis.baoSelfDrawLosses, 0);
  assert.equal(alvis.selfDrawLosses, 0);
  assert.equal(alvis.money, summary.players.find((row) => row.id === "ALVIS").money);
  assert.equal(alvis.money < 0, true);
  assert.equal(alvis.exposedKongs, 0);
  assert.equal(alvis.concealedKongs, 0);
  assert.equal(alvis.addedKongs, 0);
  const ming = playerLifetimeStats([summary], "MING");
  assert.equal(ming.concealedKongs, 1);
  assert.equal(ming.exposedKongs, 0);
  assert.equal(ming.addedKongs, 0);
});

test("mainland lifetime records count 包自摸 separately from ordinary 出銃", () => {
  const summary = finishedGameSummary(canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0, scoreVersion: 2 },
      { id: "h2", kind: "win", winnerId: 2, winBy: "bao-self-draw", discarderId: 0, scoreVersion: 2 },
      { id: "h3", kind: "win", winnerId: 3, winBy: "self-draw", discarderId: null, scoreVersion: 2 },
    ],
    substitutions: [],
  }), {
    id: "g-main-bao",
    finishedAt: "2026-12-28T04:00:00.000Z",
  });
  const alvis = playerLifetimeStats([summary], "ALVIS");
  assert.equal(alvis.wins, 0);
  assert.equal(alvis.losses, 3);
  assert.equal(alvis.discardLosses, 1);
  assert.equal(alvis.baoSelfDrawLosses, 1);
  assert.equal(alvis.selfDrawLosses, 1);
  assert.equal(alvis.money, -60);
  const sai = playerLifetimeStats([summary], "SAI");
  assert.equal(sai.wins, 1);
  assert.equal(sai.baoSelfDrawLosses, 0);
  assert.equal(sai.money, 20);
  assert.equal(summary.hands[1].winBy, "bao-self-draw");
  assert.equal(summary.hands[1].discarder, "東");
});

test("hands after an ID leaves are not counted as that ID's later losses", () => {
  const summary = finishedGameSummary(canonicalGame(game({
    playerIds: ["REX", "MING", "SAI", "BAK"],
    substitutions: [{ id: "s1", seat: 0, at: 1, left: "東", leftId: "ALVIS", arrived: "阿力", arrivedId: "REX" }],
    hands: [
      { id: "h1", kind: "win", winnerId: 1, winBy: "self-draw", discarderId: null, declaredFan: 3 },
      { id: "h2", kind: "win", winnerId: 1, winBy: "self-draw", discarderId: null, declaredFan: 4 },
    ],
  })), {
    id: "g-sub",
    finishedAt: "2026-12-22T04:00:00.000Z",
  });
  const alvis = playerLifetimeStats([summary], "ALVIS");
  assert.equal(alvis.wins, 0);
  assert.equal(alvis.losses, 1);
  assert.equal(alvis.selfDrawLosses, 1);
  const rex = playerLifetimeStats([summary], "REX");
  assert.equal(rex.losses, 1);
  assert.equal(rex.selfDrawLosses, 1);
});

test("player records view includes lifetime totals for that ID", async () => {
  const pool = openDatabase();
  const summary = finishedGameSummary(canonicalGame(game({
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 8 },
    ],
  })), {
    id: "g-view",
    finishedAt: "2026-12-20T04:00:00.000Z",
    roomCode: "6203",
  });
  await saveGameSummary(pool, { summary });
  const view = await recordsView(pool, "ALVIS");
  assert.equal(view.lifetime.wins, 1);
  assert.deepEqual(view.lifetime.winFans, [8]);
  assert.equal(view.lifetime.losses, 0);
  assert.equal(view.byRule.guangdong.lifetime.wins, 1);
  assert.deepEqual(view.byRule.guangdong.lifetime.winFans, [8]);
  assert.equal(view.byRule.mainland.lifetime.wins, 0);
  const ming = await recordsView(pool, "MING");
  assert.equal(ming.lifetime.wins, 0);
  assert.equal(ming.lifetime.losses, 1);
  assert.equal(ming.lifetime.discardLosses, 1);
  assert.equal(ming.lifetime.baoSelfDrawLosses, 0);
  assert.equal(ming.byRule.guangdong.lifetime.discardLosses, 1);
  assert.equal(ming.byRule.guangdong.lifetime.baoSelfDrawLosses, 0);
  assert.equal(ming.byRule.mainland.lifetime.losses, 0);
  assert.equal(ming.byRule.mainland.lifetime.baoSelfDrawLosses, 0);
  await pool.end();
});
