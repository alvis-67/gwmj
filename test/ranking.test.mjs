import assert from "node:assert/strict";
import test from "node:test";
import { createApi } from "../lib/http.mjs";
import {
  claimPlayerId,
  playerRanking,
  saveGameSummary,
  updatePlayerProfile,
} from "../lib/records.mjs";
import { rankingFromSummaries } from "../lib/stats.mjs";
import { mockResponse, openDatabase } from "./support.mjs";

function summary(id, players, extras = {}) {
  return {
    id,
    finishedAt: extras.finishedAt || "2026-12-20T04:00:00.000Z",
    roomCode: extras.roomCode || "6203",
    ruleId: extras.ruleId || "guangdong",
    players,
    hands: extras.hands || [],
  };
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
    ]),
  });
  await assert.rejects(
    playerRanking(pool, { id: "ALVIS", token: "nope" }),
    (err) => err.code === "PIN",
  );
  const ranking = await playerRanking(pool, { id: "ALVIS", token: alvis.token });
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
  assert.equal(allowed.json.rows[0].id, "ALVIS");
  await pool.end();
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
