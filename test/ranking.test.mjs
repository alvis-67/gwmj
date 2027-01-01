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
import {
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
  assert.equal(board.byRule.mainland.years["2027"].rows[0].money, 50);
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
