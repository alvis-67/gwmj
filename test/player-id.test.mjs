import assert from "node:assert/strict";
import test from "node:test";
import { canonicalGame } from "../lib/game-state.mjs";
import {
  canonicalPlayerId,
  confirmLockMessage,
  idTakenInGame,
  playerIdAtHand,
  suggestFreeId,
} from "../lib/player-id.mjs";
import { claimPlayerId, deletePlayerId, ensureRecordsSchema, listPlayerIds, lookupPlayerId, recordsView, saveGameSummary, updatePlayerProfile } from "../lib/records.mjs";
import { createApi } from "../lib/http.mjs";
import { mockResponse } from "./support.mjs";
import { aggregateRecords, currentGameStats, finishedGameSummary } from "../lib/stats.mjs";
import { openDatabase } from "./support.mjs";

function game(overrides = {}) {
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

test("player IDs canonicalise and old games without IDs still load", () => {
  assert.equal(canonicalPlayerId(" alvis "), "ALVIS");
  assert.equal(canonicalPlayerId("東"), null);
  assert.equal(confirmLockMessage("alvis"), "ID 係 ALVIS，之後唔可以改，確定？");
  const old = canonicalGame(game());
  assert.equal(old.playerIds, undefined);
  assert.equal(old.players[0], "東");
  const withIds = canonicalGame(game({
    playerIds: ["alvis", "MING", null, "BOB"],
    idLocked: [true, true, false, true],
    hands: [{ id: "h1", kind: "draw" }],
    substitutions: [{ id: "s1", at: 1, seat: 3, left: "北", leftId: "oldbob" }],
  }));
  assert.deepEqual(withIds.playerIds, ["ALVIS", "MING", null, "BOB"]);
  assert.deepEqual(withIds.idLocked, [true, true, false, true]);
  assert.equal(withIds.substitutions[0].leftId, "OLDBOB");
  assert.deepEqual(canonicalGame(withIds), withIds);
  const backed = canonicalGame(game({
    players: ["東仔", "南", "西", "北"],
    playerIds: ["ALVIS", null, null, null],
    idLocked: [true, false, false, false],
    idSeatBackup: [{ name: "阿明", avatar: null }, { name: "南", avatar: null }, null, null],
  }));
  assert.deepEqual(backed.idSeatBackup, [{ name: "阿明", avatar: null }, null, null, null]);
  assert.equal(canonicalGame(game()).idSeatBackup, undefined);
  const substituted = canonicalGame(game({
    players: ["東", "SHIRLEY", "西", "北"],
    playerIds: [null, "SHIRLEY", null, null],
    idLocked: [false, true, false, false],
    idSeatBackup: [null, { name: "槓上自摸", avatar: null }, null, null],
    hands: [{ id: "h1", kind: "draw" }],
    substitutions: [{
      id: "s1",
      at: 1,
      seat: 1,
      left: "槓上自摸",
      leftId: "JACKY",
      leftSeatBackup: null,
    }],
  }));
  assert.deepEqual(substituted.idSeatBackup, [null, { name: "槓上自摸", avatar: null }, null, null]);
  assert.equal(substituted.substitutions[0].leftSeatBackup, null);
  assert.deepEqual(canonicalGame(substituted), substituted);
});

test("logging out unbinds a seat ID and keeps earlier hands on that ID", () => {
  const started = canonicalGame(game({
    players: ["東仔", "南", "西", "北"],
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 8 },
    ],
    idDepartures: [{ seat: 0, at: 1, id: "ALVIS", nickname: "東仔" }],
  }));
  const loggedOut = canonicalGame({
    ...started,
    playerIds: [null, "MING", "SAI", "BAK"],
    idLocked: [false, true, true, true],
  });
  assert.equal(loggedOut.playerIds[0], null);
  assert.equal(playerIdAtHand(loggedOut, 0, 0), "ALVIS");
  assert.equal(idTakenInGame(loggedOut, "ALVIS", 1).departed, true);
  assert.equal(idTakenInGame(loggedOut, "ALVIS", 0), null);
  const stats = currentGameStats(loggedOut);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").wins, 1);
});

test("duplicate IDs in one game are detected and a free ID can be suggested", () => {
  const state = canonicalGame(game({
    playerIds: ["ALVIS", "MING", null, null],
    idLocked: [true, true, false, false],
  }));
  assert.equal(idTakenInGame(state, "alvis", 2).name, "東");
  assert.equal(idTakenInGame(state, "MING", 1), null);
  assert.equal(suggestFreeId("ALVIS", ["ALVIS", "MING"]), "ALVIS2");
});

test("rename keeps the ID and 換人 keeps the leaving player's history", () => {
  const started = canonicalGame(game({
    players: ["東仔", "南", "西", "北"],
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 8 },
    ],
    substitutions: [{ id: "s1", at: 1, seat: 0, left: "東仔", leftId: "ALVIS" }],
  }));
  const afterSub = canonicalGame({
    ...started,
    players: ["阿明", "南", "西", "北"],
    playerIds: ["MING2", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
  });
  assert.equal(playerIdAtHand(afterSub, 0, 0), "ALVIS");
  const stats = currentGameStats(afterSub);
  const left = stats.players.find((row) => row.id === "ALVIS");
  const arrived = stats.players.find((row) => row.id === "MING2");
  assert.equal(left.wins, 1);
  assert.equal(left.fan8, 1);
  assert.equal(arrived.wins, 0);
  const renamed = canonicalGame({ ...afterSub, players: ["阿明仔", "南", "西", "北"] });
  assert.equal(renamed.playerIds[0], "MING2");
  assert.equal(renamed.players[0], "阿明仔");
});

test("current-game stats count declared 8番 and 10番, ignore draws, and count 包自摸", () => {
  const state = canonicalGame(game({
    cap: 8,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 8 },
      { id: "h2", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, declaredFan: 10 },
      { id: "h3", kind: "win", winnerId: 1, winBy: "discard", discarderId: 2, declaredFan: 9 },
      { id: "h4", kind: "draw" },
      { id: "h5", kind: "win", winnerId: 2, winBy: "discard", discarderId: 3, declaredFan: 3 },
    ],
  }));
  const stats = currentGameStats(state);
  const alvis = stats.players.find((row) => row.id === "ALVIS");
  const ming = stats.players.find((row) => row.id === "MING");
  const sai = stats.players.find((row) => row.id === "SAI");
  assert.equal(alvis.wins, 2);
  assert.equal(alvis.fan8, 2);
  assert.equal(alvis.fan9, 0);
  assert.equal(alvis.fan10, 0);
  assert.equal(alvis.selfDrawWins, 1);
  assert.equal(alvis.discardWins, 1);
  assert.equal(ming.wins, 1);
  assert.equal(ming.fan8, 1);
  assert.equal(ming.fan9, 0);
  assert.equal(ming.fan10, 0);
  assert.equal(ming.selfDrawWins, 0);
  assert.equal(ming.discardWins, 1);
  const uncapped = currentGameStats(canonicalGame({ ...state, cap: 10 }));
  assert.equal(uncapped.players.find((row) => row.id === "ALVIS").fan10, 1);
  assert.equal(uncapped.players.find((row) => row.id === "ALVIS").fan9, 0);
  assert.equal(uncapped.players.find((row) => row.id === "MING").fan8, 0);
  assert.equal(uncapped.players.find((row) => row.id === "MING").fan9, 1);
  assert.equal(sai.wins, 1);
  assert.equal(sai.discardWins, 1);
  assert.equal(stats.players.find((row) => row.id === "BAK").discardWins, 0);
});

test("current-game stats count 9番 at 10-fan cap, own 自摸 and 出銃 wins, and 包自摸 as 出銃", () => {
  const state = canonicalGame(game({
    cap: 10,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 9 },
      { id: "h2", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0, declaredFan: 8 },
      { id: "h3", kind: "win", winnerId: 2, winBy: "bao-self-draw", discarderId: 0, declaredFan: 10 },
      { id: "h4", kind: "win", winnerId: 0, winBy: "discard", discarderId: 3, declaredFan: 4 },
    ],
  }));
  const stats = currentGameStats(state);
  const alvis = stats.players.find((row) => row.id === "ALVIS");
  const ming = stats.players.find((row) => row.id === "MING");
  const sai = stats.players.find((row) => row.id === "SAI");
  const bak = stats.players.find((row) => row.id === "BAK");
  assert.equal(alvis.wins, 2);
  assert.equal(alvis.fan9, 1);
  assert.equal(alvis.fan8, 0);
  assert.equal(alvis.selfDrawWins, 1);
  assert.equal(alvis.discardWins, 1);
  assert.equal(ming.wins, 1);
  assert.equal(ming.fan8, 1);
  assert.equal(ming.discardWins, 1);
  assert.equal(ming.selfDrawWins, 0);
  assert.equal(sai.wins, 1);
  assert.equal(sai.fan10, 1);
  assert.equal(sai.discardWins, 1);
  assert.equal(bak.wins, 0);
  assert.equal(bak.selfDrawWins, 0);
  assert.equal(bak.discardWins, 0);
  const summary = finishedGameSummary(state, { id: "g-keep", finishedAt: "2026-12-20T04:00:00.000Z" });
  const stored = summary.players.find((row) => row.id === "ALVIS");
  assert.equal(stored.wins, 2);
  assert.equal(stored.fan8, 0);
  assert.equal(stored.fan10, 0);
  assert.equal("fan9" in stored, false);
  assert.equal("selfDrawWins" in stored, false);
  assert.equal("discardWins" in stored, false);
});

test("mainland stats count wins only", () => {
  const state = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null },
      { id: "k1", kind: "kong", kongBy: "concealed", playerId: 1, discarderId: null },
      { id: "d1", kind: "draw" },
    ],
    substitutions: [],
  });
  const stats = currentGameStats(state);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").wins, 1);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").selfDrawWins, 1);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").discardWins, 0);
  assert.equal(stats.players.find((row) => row.id === "MING").wins, 0);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").fan8, 0);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").fan9, 0);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").kongs, 0);
  assert.equal(stats.players.find((row) => row.id === "MING").kongs, 1);
  assert.equal(stats.players.find((row) => row.id === "MING").concealedKongs, 1);
});

test("mainland current-game stats count 包自摸 as an 出銃 win", () => {
  const state = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 },
    ],
    substitutions: [],
  });
  const stats = currentGameStats(state);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").wins, 1);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").discardWins, 1);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").selfDrawWins, 0);
  assert.equal(stats.players.find((row) => row.id === "ALVIS").money, 30);
  assert.equal(stats.players.find((row) => row.id === "MING").money, -30);
});

test("starting a new game keeps the finished-game summary for month and year stats", async () => {
  const pool = openDatabase();
  const state = canonicalGame(game({
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 10 },
    ],
  }));
  const summary = finishedGameSummary(state, {
    id: "g1",
    finishedAt: "2026-12-20T04:00:00.000Z",
    roomCode: "6203",
  });
  assert.equal(summary.roomCode, "6203");
  assert.equal(summary.players.find((row) => row.id === "ALVIS").fan8, 1);
  assert.equal(summary.players.find((row) => row.id === "ALVIS").fan10, 0);
  assert.equal(summary.hands[0].winner, "東");
  assert.equal(summary.hands[0].winBy, "self-draw");
  await saveGameSummary(pool, { summary });
  await claimPlayerId(pool, { id: "ALVIS", pin: "1234", nickname: "東仔" });
  const again = await claimPlayerId(pool, { id: "alvis", pin: "1234" });
  assert.equal(again.existing, true);
  assert.equal(again.profile.nickname, "東仔");
  await assert.rejects(
    claimPlayerId(pool, { id: "ALVIS", pin: "0000" }),
    (err) => err.code === "PIN",
  );
  await updatePlayerProfile(pool, {
    id: "ALVIS",
    token: again.token,
    nickname: "東仔",
    avatar: null,
    payme: "https://payme.hsbc/alvis",
  });
  const ids = await listPlayerIds(pool);
  assert.deepEqual(ids, ["ALVIS"]);
  const view = await recordsView(pool);
  assert.equal(view.months[0].period, "2026-12");
  assert.equal(view.years[0].period, "2026");
  assert.equal(view.months[0].players[0].id, "ALVIS");
  assert.equal(view.months[0].players[0].wins, 1);
  const grouped = aggregateRecords([summary], "month");
  assert.equal(grouped[0].players[0].fan8, 1);
  const stored = await pool.query(`select pin_hash, pin_salt, payme from player_ids where id = $1`, ["ALVIS"]);
  assert.equal(stored.rows[0].payme, "https://payme.hsbc/alvis");
  assert.equal(String(stored.rows[0].pin_hash).includes("1234"), false);
  assert.equal(view.summaries[0].hands[0].winner, "東");
  await pool.end();
});

test("deleting a player ID needs the PIN and leaves past hand records", async () => {
  const pool = openDatabase();
  await claimPlayerId(pool, { id: "ALVIS", pin: "1234", nickname: "東仔" });
  await claimPlayerId(pool, { id: "REX", pin: "5678", nickname: "南" });
  const summary = finishedGameSummary(canonicalGame(game({
    playerIds: ["ALVIS", "REX", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 8 },
    ],
  })), {
    id: "g-del",
    finishedAt: "2026-12-20T04:00:00.000Z",
    roomCode: "6203",
  });
  await saveGameSummary(pool, { summary });
  await assert.rejects(
    deletePlayerId(pool, { id: "ALVIS", pin: "0000" }),
    (err) => err.code === "PIN",
  );
  assert.deepEqual(await listPlayerIds(pool), ["ALVIS", "REX"]);
  const deleted = await deletePlayerId(pool, { id: "alvis", pin: "1234" });
  assert.equal(deleted.deleted, true);
  assert.deepEqual(await listPlayerIds(pool), ["REX"]);
  assert.equal((await lookupPlayerId(pool, "ALVIS")).exists, false);
  assert.equal((await lookupPlayerId(pool, "REX")).exists, true);
  const view = await recordsView(pool);
  assert.equal(view.summaries.length, 1);
  assert.equal(view.summaries[0].players.some((row) => row.id === "ALVIS"), true);
  const api = createApi({
    available: async () => true,
    db: async () => pool,
  });
  const wrong = mockResponse();
  await api.players({ method: "POST", body: { action: "delete", id: "REX", pin: "0000" } }, wrong);
  assert.equal(wrong.statusCode, 401);
  const gone = mockResponse();
  await api.players({ method: "DELETE", body: { id: "REX", pin: "5678" } }, gone);
  assert.equal(gone.statusCode, 200);
  assert.deepEqual(await listPlayerIds(pool), []);
  await pool.end();
});

test("later ID lookups skip repeated schema checks on the same database", async () => {
  const pool = openDatabase();
  let queries = 0;
  const counted = {
    query(...args) {
      queries += 1;
      return pool.query(...args);
    },
  };
  await ensureRecordsSchema(counted);
  const first = queries;
  assert.equal(first > 1, true);
  queries = 0;
  await lookupPlayerId(counted, "ALVIS");
  assert.equal(queries, 1);
  queries = 0;
  await lookupPlayerId(counted, "ALVIS");
  assert.equal(queries, 1);
  await pool.end();
});

