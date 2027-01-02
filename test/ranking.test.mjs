import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createApi } from "../lib/http.mjs";
import {
  claimPlayerId,
  playerRanking,
  saveGameSummary,
  updatePlayerProfile,
} from "../lib/records.mjs";
import { canonicalGame } from "../lib/game-state.mjs";
import {
  finishedGameSummary,
  rankingBoardFromSummaries,
  rankingDefaultRuleId,
  rankingDefaultYear,
  rankingFromSummaries,
} from "../lib/stats.mjs";
import { mockResponse, openDatabase } from "./support.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function summary(id, players, extras = {}) {
  return {
    id,
    finishedAt: extras.finishedAt || "2026-12-20T04:00:00.000Z",
    roomCode: extras.roomCode || "6203",
    ruleId: Object.prototype.hasOwnProperty.call(extras, "ruleId") ? extras.ruleId : "guangdong",
    players,
    hands: extras.hands || [],
  };
}

function loadClientRecords() {
  const source = fs.readFileSync(path.join(root, "stats.js"), "utf8");
  const sandbox = {
    localStorage: {
      getItem() { return null; },
      setItem() {},
    },
    fetch() {
      return Promise.resolve({ ok: false, json: async () => ({}) });
    },
  };
  sandbox.window = sandbox;
  sandbox.gwmjPlayerIds = {
    canonicalPlayerId(value) {
      if (typeof value !== "string") return null;
      const trimmed = value.trim().replace(/\s+/g, "").toUpperCase();
      return /^[A-Z0-9_]{1,16}$/.test(trimmed) ? trimmed : null;
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return sandbox.gwmjRecords;
}

test("ranking uses shared saved sessions, skips nickname-only players, and breaks ties by ID", () => {
  const ranking = rankingFromSummaries([
    summary("g1", [
      { id: "ALVIS", nickname: "東仔", money: 40 },
      { id: "MING", nickname: "南", money: -10 },
      { id: null, nickname: "西", money: -30 },
    ]),
    summary("g2", [
      { id: "MING", nickname: "南", money: 80 },
      { id: "OTHER", nickname: "北", money: -80 },
    ]),
    summary("g3", [
      { id: "ALVIS", nickname: "東仔", money: 10 },
      { id: "MING", nickname: "南仔", money: 60 },
      { id: "BOB", nickname: "西", money: -20 },
    ]),
  ], "alvis");
  assert.equal(ranking.empty, false);
  assert.equal(ranking.metric, "shared-session-money");
  assert.equal(ranking.tieBreak, "id-asc");
  assert.deepEqual(ranking.rows.map((row) => row.id), ["ALVIS", "MING", "BOB"]);
  assert.equal(ranking.rows[0].money, 50);
  assert.equal(ranking.rows[1].money, 50);
  assert.equal(ranking.rows[2].money, -20);
  assert.equal(ranking.rows[0].sessions, 2);
  assert.equal(ranking.rows[1].sessions, 2);
  assert.equal(ranking.rows[2].sessions, 1);
  assert.equal(ranking.rows.some((row) => row.id === "OTHER"), false);
  assert.equal(ranking.rows.some((row) => row.nickname === "西" && !row.id), false);
  assert.equal("payme" in ranking.rows[0], false);
  assert.equal("pin" in ranking.rows[0], false);
});

test("ranking is empty when nobody with an ID shared a saved session", () => {
  const ranking = rankingFromSummaries([
    summary("g-nick", [
      { id: "ALVIS", nickname: "東仔", money: 12 },
      { id: null, nickname: "南", money: -12 },
    ]),
  ], "ALVIS");
  assert.equal(ranking.empty, true);
  assert.deepEqual(ranking.rows, []);
});

test("ranking API needs the ID token and does not return PayMe or PIN", async () => {
  const pool = openDatabase();
  const alvis = await claimPlayerId(pool, { id: "ALVIS", pin: "1234", nickname: "東仔" });
  await claimPlayerId(pool, { id: "MING", pin: "5678", nickname: "南", payme: "https://payme.hsbc/mingpay" });
  await saveGameSummary(pool, {
    summary: summary("g-rank", [
      { id: "ALVIS", nickname: "東仔", money: 16 },
      { id: "MING", nickname: "南", money: -16 },
    ], { finishedAt: "2027-01-02T04:00:00.000Z" }),
  });
  await assert.rejects(
    playerRanking(pool, { id: "ALVIS", token: "nope" }),
    (err) => err.code === "PIN",
  );
  const ranking = await playerRanking(pool, { id: "ALVIS", token: alvis.token });
  assert.equal(ranking.defaultYear, "2027");
  assert.equal(ranking.defaultRuleId, "guangdong");
  assert.equal(ranking.empty, false);
  assert.deepEqual(ranking.rows.map((row) => row.id), ["ALVIS", "MING"]);
  assert.equal(JSON.stringify(ranking).includes("payme.hsbc"), false);
  assert.equal(JSON.stringify(ranking).includes("mingpay"), false);
  assert.equal(JSON.stringify(ranking).includes("5678"), false);

  const api = createApi({
    available: async () => true,
    db: async () => pool,
  });
  const denied = mockResponse();
  await api.players({ method: "POST", body: { action: "ranking", id: "ALVIS" } }, denied);
  assert.equal(denied.statusCode, 401);
  const allowed = mockResponse();
  await api.players({
    method: "POST",
    body: { action: "ranking", id: "ALVIS", token: alvis.token },
  }, allowed);
  assert.equal(allowed.statusCode, 200);
  assert.equal(allowed.json.defaultYear, "2027");
  assert.equal(allowed.json.rows[0].id, "ALVIS");
  await pool.end();
});

test("ranking board defaults to 2027 Guangdong and keeps rulesets and years apart", () => {
  assert.equal(rankingDefaultYear(), "2027");
  assert.equal(rankingDefaultRuleId(), "guangdong");
  const board = rankingBoardFromSummaries([
    summary("gd-2027", [
      { id: "ALVIS", nickname: "東仔", money: 40 },
      { id: "MING", nickname: "南", money: -40 },
    ], { finishedAt: "2027-01-02T04:00:00.000Z", ruleId: "guangdong" }),
    summary("ml-2027", [
      { id: "ALVIS", nickname: "東仔", money: 80 },
      { id: "MING", nickname: "南", money: -80 },
    ], { finishedAt: "2027-03-01T04:00:00.000Z", ruleId: "mainland" }),
    summary("gd-2026", [
      { id: "ALVIS", nickname: "東仔", money: 12 },
      { id: "BOB", nickname: "西", money: -12 },
    ], { finishedAt: "2026-12-20T04:00:00.000Z", ruleId: "guangdong" }),
    summary("ml-2026", [
      { id: "ALVIS", nickname: "東仔", money: -30 },
      { id: "SAI", nickname: "西", money: 30 },
    ], { finishedAt: "2026-11-02T04:00:00.000Z", ruleId: "mainland" }),
  ], "alvis");

  assert.equal(board.defaultYear, "2027");
  assert.equal(board.defaultRuleId, "guangdong");
  assert.deepEqual(board.years, ["2027", "2026"]);
  assert.equal(board.empty, false);
  assert.deepEqual(board.rows.map((row) => row.id), ["ALVIS", "MING"]);
  assert.equal(board.rows[0].money, 40);
  assert.equal(board.rows[1].money, -40);
  assert.equal(board.rows.some((row) => row.id === "BOB"), false);
  assert.equal(board.rows.some((row) => row.id === "SAI"), false);

  const guangdong2027 = board.byRule.guangdong.years["2027"];
  const mainland2027 = board.byRule.mainland.years["2027"];
  const guangdong2026 = board.byRule.guangdong.years["2026"];
  const mainland2026 = board.byRule.mainland.years["2026"];
  assert.equal(guangdong2027.rows.find((row) => row.id === "ALVIS").money, 40);
  assert.equal(mainland2027.rows.find((row) => row.id === "ALVIS").money, 80);
  assert.equal(guangdong2026.rows.find((row) => row.id === "ALVIS").money, 12);
  assert.equal(mainland2026.rows.find((row) => row.id === "ALVIS").money, -30);
  assert.deepEqual(guangdong2026.rows.map((row) => row.id), ["ALVIS", "BOB"]);
  assert.deepEqual(mainland2026.rows.map((row) => row.id), ["SAI", "ALVIS"]);
  assert.equal(guangdong2027.rows.find((row) => row.id === "ALVIS").money
    + mainland2027.rows.find((row) => row.id === "ALVIS").money, 120);
  assert.notEqual(guangdong2027.rows.find((row) => row.id === "ALVIS").money, 120);
});

test("ranking treats missing ruleId as Guangdong and skips sessions without a finished year", () => {
  const unlabeled = summary("old-no-rule", [
    { id: "ALVIS", nickname: "東仔", money: 24 },
    { id: "MING", nickname: "南", money: -24 },
  ], { finishedAt: "2027-02-01T00:00:00.000Z", ruleId: null });
  delete unlabeled.ruleId;
  const noDate = summary("no-date", [
    { id: "ALVIS", nickname: "東仔", money: 99 },
    { id: "MING", nickname: "南", money: -99 },
  ], { finishedAt: "not-a-date", ruleId: "guangdong" });
  const board = rankingBoardFromSummaries([unlabeled, noDate], "ALVIS");
  assert.equal(board.defaultYear, "2027");
  assert.deepEqual(board.unlabeledYears, ["2027"]);
  assert.equal(board.unlabeledRuleTreatment, "guangdong");
  assert.equal(board.byRule.guangdong.years["2027"].rows.find((row) => row.id === "ALVIS").money, 24);
  assert.equal(board.byRule.mainland.years["2027"].empty, true);
  assert.equal(board.rows[0].money, 24);
});

test("ranking counts sessions, self-draws, and deal hands without mixing 包自摸", () => {
  const ranking = rankingFromSummaries([
    summary("gd-hands", [
      { id: "ALVIS", nickname: "東仔", money: 20 },
      { id: "MING", nickname: "南", money: -20 },
    ], {
      finishedAt: "2027-01-02T04:00:00.000Z",
      ruleId: "guangdong",
      hands: [
        {
          id: "h1",
          kind: "win",
          winBy: "self-draw",
          winnerPlayerId: "ALVIS",
          seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
        },
        {
          id: "h2",
          kind: "win",
          winBy: "bao-self-draw",
          winnerPlayerId: "ALVIS",
          discarderPlayerId: "MING",
          seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
        },
        {
          id: "h3",
          kind: "draw",
          seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
        },
        {
          id: "h4",
          kind: "win",
          winBy: "discard",
          winnerPlayerId: "MING",
          discarderPlayerId: "SAI",
          seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
        },
      ],
    }),
  ], "ALVIS");
  const alvis = ranking.rows.find((row) => row.id === "ALVIS");
  const ming = ranking.rows.find((row) => row.id === "MING");
  assert.equal(alvis.sessions, 1);
  assert.equal(ming.sessions, 1);
  assert.equal(alvis.selfDraws, 1);
  assert.equal(ming.selfDraws, 0);
  assert.equal(alvis.handsPlayed, 4);
  assert.equal(ming.handsPlayed, 4);
  assert.equal(alvis.selfDrawAverage, 4);
  assert.equal(ming.selfDrawAverage, null);
  assert.deepEqual(ranking.selfDrawRows.map((row) => row.id), ["ALVIS", "BAK", "MING", "SAI"]);
  assert.equal(ranking.kongRankingApplies, false);
  assert.deepEqual(ranking.kongRows, []);
});

test("self-draw average uses only hands the player sat for after a substitution", () => {
  const summary = finishedGameSummary(canonicalGame({
    version: 1,
    ruleId: "guangdong",
    players: ["東", "新人", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    playerIds: ["ALVIS", "REX", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 1, winBy: "self-draw", discarderId: null, declaredFan: 3 },
      { id: "h2", kind: "draw" },
      { id: "h3", kind: "win", winnerId: 1, winBy: "self-draw", discarderId: null, declaredFan: 4 },
      { id: "h4", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 2, declaredFan: 5 },
    ],
    substitutions: [{ id: "s1", seat: 1, at: 2, left: "南", leftId: "MING" }],
  }), {
    id: "g-sub-self",
    finishedAt: "2027-01-04T04:00:00.000Z",
  });
  const ranking = rankingFromSummaries([summary], "ALVIS");
  const ming = ranking.rows.find((row) => row.id === "MING");
  const rex = ranking.rows.find((row) => row.id === "REX");
  const alvis = ranking.rows.find((row) => row.id === "ALVIS");
  assert.equal(ming.sessions, 1);
  assert.equal(rex.sessions, 1);
  assert.equal(ming.handsPlayed, 2);
  assert.equal(ming.selfDraws, 1);
  assert.equal(ming.selfDrawAverage, 2);
  assert.equal(rex.handsPlayed, 2);
  assert.equal(rex.selfDraws, 1);
  assert.equal(rex.selfDrawAverage, 2);
  assert.equal(alvis.selfDraws, 0);
  assert.equal(alvis.selfDrawAverage, null);
  assert.equal(alvis.handsPlayed, 4);
});

test("mainland kong ranking splits 包槓, 暗槓, and 補槓 and keeps kongs with the opener", () => {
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
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null },
    ],
    substitutions: [{ id: "s1", seat: 1, at: 2, left: "南", leftId: "MING" }],
  }), {
    id: "g-kong-rank",
    finishedAt: "2027-02-01T04:00:00.000Z",
    ruleId: "mainland",
  });
  const ranking = rankingFromSummaries([summary], "ALVIS", new Map(), "mainland");
  assert.equal(ranking.kongRankingApplies, true);
  const ming = ranking.kongRows.find((row) => row.id === "MING");
  const rex = ranking.kongRows.find((row) => row.id === "REX");
  const alvis = ranking.kongRows.find((row) => row.id === "ALVIS");
  assert.equal(ming.exposedKongs, 1);
  assert.equal(ming.addedKongs, 1);
  assert.equal(ming.concealedKongs, 0);
  assert.equal(ming.kongs, 2);
  assert.equal(rex.concealedKongs, 1);
  assert.equal(rex.kongs, 1);
  assert.equal(alvis.kongs, 0);
  assert.equal(alvis.handsPlayed, 1);
  assert.equal(ming.handsPlayed, 0);
  assert.deepEqual(ranking.kongRows.map((row) => row.id).slice(0, 2), ["MING", "REX"]);
  assert.deepEqual(ranking.rows.map((row) => row.id), ranking.rows.slice().sort((a, b) => b.money - a.money || a.id.localeCompare(b.id)).map((row) => row.id));
});

test("ranking board keeps self-draw and kong stats inside the selected ruleset and year", () => {
  const board = rankingBoardFromSummaries([
    summary("gd-2027", [
      { id: "ALVIS", nickname: "東仔", money: 40 },
      { id: "MING", nickname: "南", money: -40 },
    ], {
      finishedAt: "2027-01-02T04:00:00.000Z",
      ruleId: "guangdong",
      hands: [
        {
          id: "g1",
          kind: "win",
          winBy: "self-draw",
          winnerPlayerId: "MING",
          seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
        },
      ],
    }),
    summary("ml-2027", [
      { id: "ALVIS", nickname: "東仔", money: 80 },
      { id: "MING", nickname: "南", money: -80 },
    ], {
      finishedAt: "2027-03-01T04:00:00.000Z",
      ruleId: "mainland",
      hands: [
        {
          id: "k1",
          kind: "kong",
          kongBy: "exposed",
          playerPlayerId: "ALVIS",
          seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
        },
        {
          id: "m1",
          kind: "win",
          winBy: "self-draw",
          winnerPlayerId: "ALVIS",
          seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
        },
      ],
    }),
    summary("gd-2026", [
      { id: "ALVIS", nickname: "東仔", money: 12 },
      { id: "BOB", nickname: "西", money: -12 },
    ], {
      finishedAt: "2026-12-20T04:00:00.000Z",
      ruleId: "guangdong",
      hands: [
        {
          id: "g2",
          kind: "win",
          winBy: "self-draw",
          winnerPlayerId: "ALVIS",
          seatPlayerIds: ["ALVIS", "BOB", "SAI", "BAK"],
        },
        {
          id: "g3",
          kind: "win",
          winBy: "self-draw",
          winnerPlayerId: "ALVIS",
          seatPlayerIds: ["ALVIS", "BOB", "SAI", "BAK"],
        },
      ],
    }),
  ], "ALVIS");
  const guangdong2027 = board.byRule.guangdong.years["2027"];
  const mainland2027 = board.byRule.mainland.years["2027"];
  const guangdong2026 = board.byRule.guangdong.years["2026"];
  assert.equal(guangdong2027.rows.find((row) => row.id === "ALVIS").sessions, 1);
  assert.equal(guangdong2027.rows.find((row) => row.id === "MING").selfDraws, 1);
  assert.equal(guangdong2027.rows.find((row) => row.id === "ALVIS").selfDraws, 0);
  assert.equal(guangdong2027.kongRankingApplies, false);
  assert.equal(mainland2027.rows.find((row) => row.id === "ALVIS").selfDraws, 1);
  assert.equal(mainland2027.rows.find((row) => row.id === "ALVIS").exposedKongs, 1);
  assert.equal(mainland2027.kongRankingApplies, true);
  assert.equal(guangdong2026.rows.find((row) => row.id === "ALVIS").selfDraws, 2);
  assert.equal(guangdong2026.rows.find((row) => row.id === "ALVIS").sessions, 1);
  assert.equal(board.rows.find((row) => row.id === "ALVIS").selfDraws, 0);
});

test("client ranking board uses the same 2027 default and split", () => {
  const records = loadClientRecords();
  assert.equal(records.rankingDefaultYear(), "2027");
  const board = records.rankingBoardFromSummaries([
    summary("gd-2027", [
      { id: "ALVIS", nickname: "東仔", money: 16 },
      { id: "MING", nickname: "南", money: -16 },
    ], { finishedAt: "2027-01-08T04:00:00.000Z", ruleId: "guangdong" }),
    summary("ml-2027", [
      { id: "ALVIS", nickname: "東仔", money: 50 },
      { id: "MING", nickname: "南", money: -50 },
    ], { finishedAt: "2027-01-09T04:00:00.000Z", ruleId: "mainland" }),
  ], "ALVIS");
  assert.equal(board.defaultYear, "2027");
  assert.equal(board.rows[0].money, 16);
  assert.equal(board.rows[0].sessions, 1);
  assert.equal(board.byRule.mainland.years["2027"].rows[0].money, 50);
  assert.equal(board.byRule.guangdong.years["2027"].kongRankingApplies, false);
  assert.equal(board.byRule.mainland.years["2027"].kongRankingApplies, true);
});

test("the same PayMe link cannot belong to two IDs", async () => {
  const pool = openDatabase();
  const first = await claimPlayerId(pool, {
    id: "ALVIS",
    pin: "1234",
    nickname: "東仔",
    payme: "https://payme.hsbc/sharedpay",
  });
  await claimPlayerId(pool, { id: "MING", pin: "5678", nickname: "南" });
  await assert.rejects(
    updatePlayerProfile(pool, {
      id: "MING",
      pin: "5678",
      nickname: "南",
      payme: "https://www.payme.hsbc/sharedpay/",
    }),
    (err) => err.code === "TAKEN",
  );
  const saved = await updatePlayerProfile(pool, {
    id: "ALVIS",
    token: first.token,
    nickname: "東仔新名",
    payme: "https://payme.hsbc/alvisnew",
  });
  assert.equal(saved.nickname, "東仔新名");
  assert.equal(saved.payme, "https://payme.hsbc/alvisnew");
  const again = await claimPlayerId(pool, { id: "ALVIS", pin: "1234" });
  assert.equal(again.profile.nickname, "東仔新名");
  assert.equal(again.profile.payme, "https://payme.hsbc/alvisnew");
  await pool.end();
});
