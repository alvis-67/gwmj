import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { canonicalGame } from "../lib/game-state.mjs";
import { playerIdAtHand } from "../lib/player-id.mjs";
import { listGameSummaries, saveGameSummary } from "../lib/records.mjs";
import { createRoom, getRoom } from "../lib/rooms.mjs";
import { finishedGameSummary, playerLifetimeStats } from "../lib/stats.mjs";
import { openDatabase, startApp } from "./support.mjs";

const fixture = JSON.parse(fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "room-8469.json"),
  "utf8",
));

function seatRanges(game, seat) {
  const ranges = [];
  let current = null;
  for (let index = 0; index < game.hands.length; index += 1) {
    const id = playerIdAtHand(game, seat, index);
    if (!current || current.id !== id) {
      if (current) ranges.push(current);
      current = { id, from: index, to: index + 1 };
    } else {
      current.to = index + 1;
    }
  }
  if (current) ranges.push(current);
  return ranges;
}

test("room 8469 attributes JACKY and SHIRLEY from stored substitution and departure IDs", () => {
  const game = canonicalGame(fixture);
  assert.equal(game.hands.length, 122);
  assert.equal(game.substitutions[0].leftId, undefined);
  assert.equal(game.substitutions[1].leftId, "JACKY");
  assert.deepEqual(seatRanges(game, 1), [
    { id: null, from: 0, to: 18 },
    { id: "JACKY", from: 18, to: 76 },
    { id: "SHIRLEY", from: 76, to: 122 },
  ]);
  for (const seat of [0, 2, 3]) {
    const ids = new Set(game.hands.map((_, index) => playerIdAtHand(game, seat, index)));
    assert.deepEqual([...ids], [game.playerIds[seat]]);
  }

  const summary = finishedGameSummary(game, {
    finishedAt: "2026-12-27T00:00:00.000Z",
    roomCode: "8469",
  });
  const byId = Object.fromEntries(summary.players.filter((row) => row.id).map((row) => [row.id, row]));
  assert.equal(byId.ALVISY.wins, 27);
  assert.equal(byId.REXHO1985.wins, 15);
  assert.equal(byId.DEREK.wins, 23);
  assert.equal(byId.JACKY.wins, 8);
  assert.equal(byId.SHIRLEY.wins, 5);
  const unknown = summary.players.find((row) => !row.id && row.nickname === "吸錢大嫂");
  assert.equal(unknown.wins, 2);
  assert.equal(summary.players.some((row) => !row.id && row.nickname === "槓上自摸"), false);

  const jacky = playerLifetimeStats([summary], "JACKY");
  assert.equal(jacky.wins, 8);
  assert.equal(jacky.wins > 0, true);
  const shirley = playerLifetimeStats([summary], "SHIRLEY");
  assert.equal(shirley.wins, 5);

  for (let index = 0; index < 18; index += 1) {
    assert.equal(summary.hands[index].seatPlayerIds[1], null);
  }
  for (let index = 18; index < 76; index += 1) {
    assert.equal(summary.hands[index].seatPlayerIds[1], "JACKY");
  }
  for (let index = 76; index < 122; index += 1) {
    assert.equal(summary.hands[index].seatPlayerIds[1], "SHIRLEY");
  }
});

test("a seat with no stored ID stays unattributed", () => {
  const game = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "20-40",
    started: true,
    playerIds: ["ALVISY", null, "REXHO1985", "DEREK"],
    idLocked: [true, false, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 1, winBy: "self-draw", discarderId: null },
      { id: "h2", kind: "draw" },
    ],
    substitutions: [{ id: "s1", at: 1, seat: 1, left: "南" }],
  });
  assert.equal(playerIdAtHand(game, 1, 0), null);
  const summary = finishedGameSummary(game, { id: "g-none", finishedAt: "2026-12-27T00:00:00.000Z" });
  assert.equal(summary.hands[0].winnerPlayerId, null);
  assert.equal(summary.players.some((row) => row.id === "SHIRLEY"), false);
});

test("saving the same session twice does not store a duplicate summary", async () => {
  const pool = openDatabase();
  const game = canonicalGame({
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    playerIds: ["ALVIS", "MING", "SAI", "BAK"],
    idLocked: [true, true, true, true],
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 3 },
    ],
    substitutions: [],
  });
  const first = await saveGameSummary(pool, { game, roomCode: "6203" });
  const second = await saveGameSummary(pool, { game, roomCode: "6203" });
  assert.equal(first.id, second.id);
  assert.equal(second.duplicate, true);
  const stored = await listGameSummaries(pool);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].players.find((row) => row.id === "ALVIS").wins, 1);

  const continued = canonicalGame({
    ...game,
    hands: [
      ...game.hands,
      { id: "h2", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0, declaredFan: 4 },
    ],
  });
  const updated = await saveGameSummary(pool, { game: continued, roomCode: "6203" });
  assert.equal(updated.id, first.id);
  assert.equal(updated.duplicate, undefined);
  const after = await listGameSummaries(pool);
  assert.equal(after.length, 1);
  assert.equal(after[0].hands.length, 2);
  await pool.end();
});

test("saving room 8469 writes JACKY and SHIRLEY into long-term records", async () => {
  const pool = openDatabase();
  const game = canonicalGame(fixture);
  const saved = await saveGameSummary(pool, { game, roomCode: "8469" });
  assert.equal(saved.players.find((row) => row.id === "JACKY").wins, 8);
  assert.equal(saved.players.find((row) => row.id === "SHIRLEY").wins, 5);
  const again = await saveGameSummary(pool, { game, roomCode: "8469" });
  assert.equal(again.duplicate, true);
  assert.equal((await listGameSummaries(pool)).length, 1);
  await pool.end();
});

test("two devices saving the same session do not duplicate it, even without a room code", async () => {
  const pool = openDatabase();
  const game = canonicalGame(fixture);
  const room = await createRoom(pool, game);
  await pool.query(`update rooms set code = $1 where code = $2`, ["8469", room.code]);

  const first = await saveGameSummary(pool, { game, roomCode: "8469" });
  assert.equal(first.id, `session-8469-${game.hands[0].id}`);
  assert.equal((await getRoom(pool, "8469")).state.sessionSaved, true);

  const second = await saveGameSummary(pool, {
    game,
    roomCode: null,
    summary: finishedGameSummary(game, { roomCode: null }),
  });
  assert.equal(second.duplicate, true);
  assert.equal(second.id, first.id);
  const stored = await listGameSummaries(pool);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, first.id);
  assert.equal(stored[0].roomCode, "8469");

  const next = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: game.players,
    stakeId: game.stakeId,
    started: true,
    playerIds: game.playerIds,
    idLocked: game.idLocked,
    hands: [{ id: "next-session-8469", kind: "draw" }],
    substitutions: [],
  });
  const later = await saveGameSummary(pool, { game: next, roomCode: "8469" });
  assert.equal(later.duplicate, undefined);
  assert.equal(later.id, "session-8469-next-session-8469");
  assert.equal((await listGameSummaries(pool)).length, 2);
  await pool.end();
});

test("the records API treats a second device save without a room code as the same session", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const game = canonicalGame({
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [
      { id: "device-hand-1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 3 },
    ],
    substitutions: [],
  });
  try {
    const first = await fetch(`${server.url}/api/records`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ game, roomCode: "6203" }),
    });
    assert.equal(first.status, 201);
    const firstBody = await first.json();
    assert.equal(firstBody.id, "session-6203-device-hand-1");

    const second = await fetch(`${server.url}/api/records`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        game,
        roomCode: null,
        summary: finishedGameSummary(game, { roomCode: null }),
      }),
    });
    assert.equal(second.status, 201);
    const secondBody = await second.json();
    assert.equal(secondBody.duplicate, true);
    assert.equal(secondBody.id, firstBody.id);

    const listed = await fetch(`${server.url}/api/records`);
    const view = await listed.json();
    assert.equal(view.summaries.length, 1);
    assert.equal(view.summaries[0].id, firstBody.id);
  } finally {
    await server.close();
    await pool.end();
  }
});
