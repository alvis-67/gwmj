import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { canonicalGame } from "../lib/game-state.mjs";
import { currentGameStats, finishedGameSummary } from "../lib/stats.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(root, "fixtures", "room-9329.json"), "utf8"));
const browserPlayers = fs.readFileSync(path.join(root, "..", "players.js"), "utf8");
const browserStats = fs.readFileSync(path.join(root, "..", "stats.js"), "utf8");

function loadBrowserCurrentGameStats() {
  const store = new Map();
  const sandbox = {
    console,
    localStorage: {
      getItem(key) {
        return store.has(key) ? store.get(key) : null;
      },
      setItem(key, value) {
        store.set(key, String(value));
      },
      removeItem(key) {
        store.delete(key);
      },
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(browserPlayers, sandbox);
  vm.runInContext(browserStats, sandbox);
  return sandbox.gwmjRecords.currentGameStats;
}

function kongCounts(row) {
  return {
    kongs: row.kongs,
    exposedKongs: row.exposedKongs,
    concealedKongs: row.concealedKongs,
    addedKongs: row.addedKongs,
  };
}

test("Guangdong games do not store kong hands", () => {
  assert.equal(canonicalGame({
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [{ id: "k1", kind: "kong", kongBy: "exposed", playerId: 0, discarderId: 1 }],
    substitutions: [],
  }), null);
});

test("Guangdong current-game stats stay at zero kongs and do not invent kong hands", () => {
  const state = canonicalGame({
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 8 },
    ],
    substitutions: [],
  });
  assert.equal(state.hands.some((hand) => hand.kind === "kong"), false);
  const stats = currentGameStats(state);
  for (const row of stats.players) {
    assert.deepEqual(kongCounts(row), {
      kongs: 0,
      exposedKongs: 0,
      concealedKongs: 0,
      addedKongs: 0,
    });
  }
});

test("mainland current-game stats count 開槓 as 包槓 + 暗槓 + 補槓 by player ID", () => {
  const state = canonicalGame({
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
  });
  const stats = currentGameStats(state);
  assert.deepEqual(kongCounts(stats.players.find((row) => row.id === "ALVIS")), {
    kongs: 2,
    exposedKongs: 1,
    concealedKongs: 1,
    addedKongs: 0,
  });
  assert.deepEqual(kongCounts(stats.players.find((row) => row.id === "MING")), {
    kongs: 1,
    exposedKongs: 0,
    concealedKongs: 0,
    addedKongs: 1,
  });
  assert.deepEqual(kongCounts(stats.players.find((row) => row.id === "SAI")), {
    kongs: 0,
    exposedKongs: 0,
    concealedKongs: 0,
    addedKongs: 0,
  });
  assert.equal(stats.players.find((row) => row.id === "SAI").wins, 1);
});

test("session kong counts stay with the ID who opened the kong after a substitution", () => {
  const state = canonicalGame({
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
  });
  const stats = currentGameStats(state);
  const left = stats.players.find((row) => row.id === "MING");
  const arrived = stats.players.find((row) => row.id === "REX");
  assert.equal(left.nickname, "南");
  assert.deepEqual(kongCounts(left), {
    kongs: 2,
    exposedKongs: 1,
    concealedKongs: 0,
    addedKongs: 1,
  });
  assert.equal(arrived.nickname, "新人");
  assert.deepEqual(kongCounts(arrived), {
    kongs: 1,
    exposedKongs: 0,
    concealedKongs: 1,
    addedKongs: 0,
  });
});

test("room 9329 session stats match each ID's 開槓 counts, including the substituted north seat", () => {
  const game = canonicalGame(fixture);
  assert.equal(game.ruleId, "mainland");
  assert.equal(game.stakeId, "20-40");
  assert.equal(game.hands.filter((hand) => hand.kind === "kong").length, 43);
  assert.equal(game.substitutions[0].at, 55);
  assert.equal(game.substitutions[0].leftId, "REXHO1985");
  assert.equal(game.playerIds[3], "VIC");

  const northKongs = game.hands
    .map((hand, index) => ({ hand, index }))
    .filter(({ hand }) => hand.kind === "kong" && hand.playerId === 3);
  assert.equal(northKongs.length, 7);
  assert.equal(northKongs.every(({ index }) => index < 55), true);

  const stats = currentGameStats(game);
  const expected = {
    ALVISY: { nickname: "坪輋金城武", kongs: 16, exposedKongs: 8, concealedKongs: 2, addedKongs: 6 },
    SHIRLEY: { nickname: "吸錢大嫂", kongs: 12, exposedKongs: 8, concealedKongs: 0, addedKongs: 4 },
    DEREK: { nickname: "大贏家", kongs: 8, exposedKongs: 7, concealedKongs: 1, addedKongs: 0 },
    REXHO1985: { nickname: "我要食胡呀！", kongs: 7, exposedKongs: 3, concealedKongs: 1, addedKongs: 3 },
    VIC: { nickname: "搭棚佬", kongs: 0, exposedKongs: 0, concealedKongs: 0, addedKongs: 0 },
  };
  for (const [id, counts] of Object.entries(expected)) {
    const row = stats.players.find((item) => item.id === id);
    assert.ok(row, id);
    assert.equal(row.nickname, counts.nickname, id);
    assert.deepEqual(kongCounts(row), {
      kongs: counts.kongs,
      exposedKongs: counts.exposedKongs,
      concealedKongs: counts.concealedKongs,
      addedKongs: counts.addedKongs,
    }, id);
    assert.equal(row.kongs, row.exposedKongs + row.concealedKongs + row.addedKongs, id);
  }

  const browser = loadBrowserCurrentGameStats()(game);
  for (const [id, counts] of Object.entries(expected)) {
    const row = browser.players.find((item) => item.id === id);
    assert.deepEqual(kongCounts(row), {
      kongs: counts.kongs,
      exposedKongs: counts.exposedKongs,
      concealedKongs: counts.concealedKongs,
      addedKongs: counts.addedKongs,
    }, `browser ${id}`);
  }

  const summary = finishedGameSummary(game, { id: "session-9329-fixture", roomCode: "9329" });
  const stored = summary.players.find((row) => row.id === "ALVISY");
  assert.equal("kongs" in stored, false);
  assert.equal("exposedKongs" in stored, false);
  assert.equal(summary.hands.filter((hand) => hand.kind === "kong").length, 43);
});
