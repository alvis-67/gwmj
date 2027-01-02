import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { canonicalGame } from "../lib/game-state.mjs";
import { recordsView, saveGameSummary } from "../lib/records.mjs";
import {
  finishedGameSummary,
  recordHandLine,
  recordsByRule,
  unlabeledRuleCount,
} from "../lib/stats.mjs";
import { openDatabase } from "./support.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = JSON.parse(fs.readFileSync(path.join(root, "test", "fixtures", "room-8469.json"), "utf8"));

function guangdongGame(overrides = {}) {
  return canonicalGame({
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
  });
}

function mainlandGame(overrides = {}) {
  return canonicalGame({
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
  });
}

function loadClientRecords(options = {}) {
  const source = fs.readFileSync(path.join(root, "stats.js"), "utf8");
  const store = { ...(options.store || {}) };
  const sandbox = {
    localStorage: {
      getItem(key) { return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null; },
      setItem(key, value) { store[key] = String(value); },
    },
    fetch(url) {
      if (typeof options.fetch === "function") return options.fetch(url);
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
  sandbox.gwmjRecords.__store = store;
  return sandbox.gwmjRecords;
}

function remoteRecordsFetch(summaries) {
  return (url) => {
    if (String(url).includes("/api/sync")) {
      return Promise.resolve({ ok: true, json: async () => ({ available: true }) });
    }
    if (String(url).includes("/api/records")) {
      return Promise.resolve({ ok: true, json: async () => ({ summaries }) });
    }
    return Promise.resolve({ ok: false, json: async () => ({}) });
  };
}

test("lifetime, monthly, and yearly totals stay separate for Guangdong and mainland", () => {
  const guangdong = finishedGameSummary(guangdongGame({
    hands: [
      { id: "g1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 5 },
      { id: "g2", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0, declaredFan: 4 },
    ],
  }), {
    id: "g-gd",
    finishedAt: "2026-12-20T04:00:00.000Z",
    roomCode: "1111",
  });
  const mainland = finishedGameSummary(mainlandGame({
    hands: [
      { id: "m1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1 },
      { id: "m2", kind: "win", winnerId: 2, winBy: "self-draw", discarderId: null },
    ],
  }), {
    id: "g-ml",
    finishedAt: "2026-11-02T04:00:00.000Z",
    roomCode: "2222",
  });

  const mixed = recordsByRule([guangdong, mainland], "ALVIS");
  const gd = mixed.guangdong.lifetime;
  const ml = mixed.mainland.lifetime;
  const gdMoney = guangdong.players.find((row) => row.id === "ALVIS").money;
  const mlMoney = mainland.players.find((row) => row.id === "ALVIS").money;

  assert.equal(gd.wins, 1);
  assert.deepEqual(gd.winFans, [5]);
  assert.equal(gd.losses, 1);
  assert.equal(gd.discardLosses, 1);
  assert.equal(gd.baoSelfDrawLosses, 0);
  assert.equal(gd.selfDrawLosses, 0);
  assert.equal(gd.money, gdMoney);
  assert.equal(gd.showFan, true);

  assert.equal(ml.wins, 1);
  assert.deepEqual(ml.winFans, []);
  assert.equal(ml.losses, 1);
  assert.equal(ml.discardLosses, 0);
  assert.equal(ml.baoSelfDrawLosses, 0);
  assert.equal(ml.selfDrawLosses, 1);
  assert.equal(ml.money, mlMoney);
  assert.equal(ml.showFan, false);

  assert.equal(gd.wins + ml.wins, 2);
  assert.notEqual(gd.money, gd.money + ml.money);

  assert.equal(mixed.guangdong.months.length, 1);
  assert.equal(mixed.guangdong.months[0].period, "2026-12");
  assert.equal(mixed.guangdong.months[0].players.find((row) => row.id === "ALVIS").wins, 1);
  assert.equal(mixed.guangdong.months[0].players.find((row) => row.id === "ALVIS").money, gdMoney);
  assert.equal(mixed.mainland.months.length, 1);
  assert.equal(mixed.mainland.months[0].period, "2026-11");
  assert.equal(mixed.mainland.months[0].players.find((row) => row.id === "ALVIS").wins, 1);
  assert.equal(mixed.mainland.years[0].players.find((row) => row.id === "ALVIS").money, mlMoney);
  assert.equal(mixed.unlabeledRuleCount, 0);
});

test("summaries without ruleId stay visible and count as Guangdong", () => {
  const unlabeled = {
    id: "old-no-rule",
    finishedAt: "2026-10-01T00:00:00.000Z",
    roomCode: "3333",
    cap: 8,
    players: [{ id: "ALVIS", nickname: "東", wins: 1, fan8: 0, fan10: 0, money: 64 }],
    hands: [{
      kind: "win",
      winner: "東",
      winnerPlayerId: "ALVIS",
      winBy: "self-draw",
      declaredFan: 3,
      seatPlayerIds: ["ALVIS", "MING", "SAI", "BAK"],
    }],
  };
  const split = recordsByRule([unlabeled], "ALVIS");
  assert.equal(unlabeledRuleCount([unlabeled]), 1);
  assert.equal(split.unlabeledRuleCount, 1);
  assert.equal(split.unlabeledRuleTreatment, "guangdong");
  assert.equal(split.guangdong.summaries.length, 1);
  assert.equal(split.guangdong.summaries[0].id, "old-no-rule");
  assert.equal(split.mainland.summaries.length, 0);
  assert.equal(split.guangdong.lifetime.wins, 1);
  assert.deepEqual(split.guangdong.lifetime.winFans, [3]);
  assert.equal(split.guangdong.lifetime.money, 64);
  assert.equal(split.mainland.lifetime.wins, 0);
  assert.equal(split.guangdong.months[0].period, "2026-10");
});

test("player records view splits stored Guangdong and mainland sessions", async () => {
  const pool = openDatabase();
  const guangdong = finishedGameSummary(guangdongGame({
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 8 },
    ],
  }), {
    id: "g-view-gd",
    finishedAt: "2026-12-20T04:00:00.000Z",
    roomCode: "6203",
  });
  const mainland = finishedGameSummary(mainlandGame({
    hands: [
      { id: "h2", kind: "win", winnerId: 1, winBy: "self-draw", discarderId: null },
    ],
  }), {
    id: "g-view-ml",
    finishedAt: "2026-12-21T04:00:00.000Z",
    roomCode: "6204",
  });
  await saveGameSummary(pool, { summary: guangdong });
  await saveGameSummary(pool, { summary: mainland });
  const view = await recordsView(pool, "ALVIS");
  assert.equal(view.byRule.guangdong.lifetime.wins, 1);
  assert.deepEqual(view.byRule.guangdong.lifetime.winFans, [8]);
  assert.equal(view.byRule.mainland.lifetime.wins, 0);
  assert.equal(view.byRule.mainland.lifetime.losses, 1);
  assert.equal(view.byRule.mainland.lifetime.selfDrawLosses, 1);
  assert.equal(view.byRule.guangdong.months[0].players[0].wins, 1);
  assert.equal(view.byRule.mainland.months[0].players[0].wins, 0);
  assert.equal(view.summaries.length, 2);
  await pool.end();
});

test("record hand lines name the winner separately from the discarder", () => {
  assert.equal(recordHandLine({
    kind: "win",
    winner: "我要食胡呀！",
    winBy: "discard",
    discarder: "自摸西",
  }), "我要食胡呀！ 食糊 · 自摸西出銃");
  assert.equal(recordHandLine({
    kind: "win",
    winner: "好撚勁的主席",
    winBy: "discard",
    discarder: "我要食胡呀！",
  }), "好撚勁的主席 食糊 · 我要食胡呀！出銃");
  assert.equal(recordHandLine({
    kind: "win",
    winner: "東",
    winBy: "self-draw",
    declaredFan: 5,
  }), "東 自摸 5番");
  assert.equal(recordHandLine({
    kind: "win",
    winner: "東",
    winBy: "self-draw",
  }), "東 自摸");
  assert.equal(recordHandLine({
    kind: "win",
    winner: "西",
    winBy: "bao-self-draw",
    discarder: "東",
    declaredFan: 10,
  }), "西 食糊 10番 · 東包自摸");
  assert.equal(recordHandLine({
    kind: "win",
    winner: "東",
    winBy: "bao-self-draw",
    discarder: "南",
  }), "東 食糊 · 南包自摸");
  assert.equal(recordHandLine({
    kind: "win",
    winner: "南",
    winBy: "discard",
    discarder: "東",
    declaredFan: 4,
  }), "南 食糊 4番 · 東出銃");
  assert.equal(recordHandLine({ kind: "draw" }), "流局");
  assert.equal(recordHandLine({
    kind: "kong",
    player: "吸錢大嫂",
    kongBy: "added",
  }), "吸錢大嫂 補槓");
  assert.equal(recordHandLine({
    kind: "kong",
    player: "好撚勁的主席",
    kongBy: "exposed",
    discarder: "我要食胡呀！",
  }), "好撚勁的主席 包槓 · 我要食胡呀！打出");
  assert.equal(recordHandLine({
    kind: "kong",
    player: "南",
    kongBy: "concealed",
  }), "南 暗槓");
});

test("room 8469 first hands read as winner then discarder", () => {
  const summary = finishedGameSummary(canonicalGame(fixture), {
    finishedAt: "2026-12-27T00:00:00.000Z",
    roomCode: "8469",
  });
  assert.equal(summary.hands[0].winner, "我要食胡呀！");
  assert.equal(summary.hands[0].discarder, "自摸西");
  assert.equal(summary.hands[2].winner, "好撚勁的主席");
  assert.equal(summary.hands[2].discarder, "我要食胡呀！");
  assert.equal(recordHandLine(summary.hands[0]), "我要食胡呀！ 食糊 · 自摸西出銃");
  assert.equal(recordHandLine(summary.hands[1]), "吸錢大嫂 補槓");
  assert.equal(recordHandLine(summary.hands[2]), "好撚勁的主席 食糊 · 我要食胡呀！出銃");
  assert.equal(recordHandLine(summary.hands[3]), "好撚勁的主席 包槓 · 我要食胡呀！打出");
});

test("client record helpers match the server split and hand lines", () => {
  const client = loadClientRecords();
  const line = {
    kind: "win",
    winner: "我要食胡呀！",
    winBy: "discard",
    discarder: "自摸西",
  };
  assert.equal(client.recordHandLine(line), recordHandLine(line));
  const unlabeled = {
    id: "old",
    finishedAt: "2026-10-01T00:00:00.000Z",
    players: [{ id: "ALVIS", nickname: "東", wins: 1, money: 10 }],
    hands: [],
  };
  const split = client.recordsByRule([unlabeled], "ALVIS");
  assert.equal(split.unlabeledRuleCount, 1);
  assert.equal(split.guangdong.lifetime.money, 10);
  assert.equal(split.mainland.lifetime.money, 0);
  const mainland = finishedGameSummary(mainlandGame({
    hands: [
      { id: "k1", kind: "kong", kongBy: "exposed", playerId: 0, discarderId: 1 },
      { id: "k2", kind: "kong", kongBy: "concealed", playerId: 0, discarderId: null },
      { id: "k3", kind: "kong", kongBy: "added", playerId: 0, discarderId: null },
    ],
  }), {
    id: "g-kongs",
    finishedAt: "2026-12-22T04:00:00.000Z",
  });
  const serverLife = recordsByRule([mainland], "ALVIS").mainland.lifetime;
  const clientLife = client.recordsByRule([mainland], "ALVIS").mainland.lifetime;
  assert.equal(serverLife.exposedKongs, 1);
  assert.equal(serverLife.concealedKongs, 1);
  assert.equal(serverLife.addedKongs, 1);
  assert.equal(serverLife.paidExposedKongs, 0);
  assert.equal(serverLife.paidConcealedKongs, 0);
  assert.equal(serverLife.paidAddedKongs, 0);
  assert.equal(clientLife.exposedKongs, serverLife.exposedKongs);
  assert.equal(clientLife.concealedKongs, serverLife.concealedKongs);
  assert.equal(clientLife.addedKongs, serverLife.addedKongs);
  assert.equal(clientLife.paidExposedKongs, serverLife.paidExposedKongs);
  assert.equal(clientLife.paidConcealedKongs, serverLife.paidConcealedKongs);
  assert.equal(clientLife.paidAddedKongs, serverLife.paidAddedKongs);
  assert.equal(clientLife.selfDrawWins, serverLife.selfDrawWins);
  assert.equal(clientLife.discardWins, serverLife.discardWins);
  assert.equal(clientLife.baoSelfDrawWins, serverLife.baoSelfDrawWins);
  assert.equal(serverLife.baoSelfDrawLosses, 0);
  assert.equal(clientLife.baoSelfDrawLosses, serverLife.baoSelfDrawLosses);
  const mingLife = recordsByRule([mainland], "MING").mainland.lifetime;
  const clientMing = client.recordsByRule([mainland], "MING").mainland.lifetime;
  assert.equal(mingLife.paidExposedKongs, 1);
  assert.equal(mingLife.paidConcealedKongs, 1);
  assert.equal(mingLife.paidAddedKongs, 1);
  assert.equal(clientMing.paidExposedKongs, mingLife.paidExposedKongs);
  assert.equal(clientMing.paidConcealedKongs, mingLife.paidConcealedKongs);
  assert.equal(clientMing.paidAddedKongs, mingLife.paidAddedKongs);
});

test("client lifetime stats list 包自摸 separately from ordinary discard losses", () => {
  const summary = finishedGameSummary(guangdongGame({
    hands: [
      { id: "h1", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0, declaredFan: 4 },
      { id: "h2", kind: "win", winnerId: 2, winBy: "bao-self-draw", discarderId: 0, declaredFan: 6 },
      { id: "h3", kind: "win", winnerId: 1, winBy: "self-draw", discarderId: null, declaredFan: 3 },
    ],
  }), {
    id: "g-bao-life",
    finishedAt: "2026-12-23T04:00:00.000Z",
  });
  const serverLife = recordsByRule([summary], "ALVIS").guangdong.lifetime;
  const client = loadClientRecords();
  const clientLife = client.recordsByRule([summary], "ALVIS").guangdong.lifetime;
  assert.equal(serverLife.losses, 3);
  assert.equal(serverLife.discardLosses, 1);
  assert.equal(serverLife.baoSelfDrawLosses, 1);
  assert.equal(serverLife.selfDrawLosses, 1);
  assert.equal(clientLife.discardLosses, serverLife.discardLosses);
  assert.equal(clientLife.baoSelfDrawLosses, serverLife.baoSelfDrawLosses);
  assert.equal(clientLife.selfDrawLosses, serverLife.selfDrawLosses);
  assert.equal(clientLife.losses, clientLife.discardLosses + clientLife.baoSelfDrawLosses + clientLife.selfDrawLosses);
});

test("user ID records hide a leftover local copy of the same saved session", async () => {
  const game = canonicalGame(fixture);
  const remote = finishedGameSummary(game, {
    finishedAt: "2026-12-27T20:51:38.610Z",
    roomCode: "8469",
  });
  const localDuplicate = finishedGameSummary(game, {
    finishedAt: "2026-12-27T20:51:38.610Z",
    roomCode: null,
  });
  const other = finishedGameSummary(mainlandGame({
    hands: [{ id: "other-session-hand", kind: "draw" }],
    playerIds: ["ALVISY", "MING", "SAI", "BAK"],
  }), {
    finishedAt: "2026-12-28T00:00:00.000Z",
    roomCode: "1111",
  });
  assert.equal(remote.id, "session-8469-cc4be11f-6085-4405-8a1e-6d470252bbe1");
  assert.equal(localDuplicate.id, "session-local-cc4be11f-6085-4405-8a1e-6d470252bbe1");

  const client = loadClientRecords({
    store: { "gd-mahjong:records": JSON.stringify([localDuplicate, other]) },
    fetch: remoteRecordsFetch([remote]),
  });
  const view = await client.loadPlayerRecords("ALVISY");
  assert.deepEqual([...view.summaries.map((row) => row.id)], [remote.id, other.id]);
  assert.equal(view.summaries[0].hands.length, 122);
  assert.equal(view.byRule.mainland.lifetime.wins, 27);
  const stored = JSON.parse(client.__store["gd-mahjong:records"]);
  assert.deepEqual(stored.map((row) => row.id), [remote.id, other.id]);

  const offline = loadClientRecords({
    store: { "gd-mahjong:records": JSON.stringify([remote, localDuplicate, other]) },
  });
  const offlineView = await offline.loadPlayerRecords("ALVISY");
  assert.deepEqual([...offlineView.summaries.map((row) => row.id)], [remote.id, other.id]);
  assert.equal(offlineView.byRule.mainland.lifetime.wins, 27);
});
