import assert from "node:assert/strict";
import test from "node:test";
import { isDatabaseConfigured } from "../lib/db.mjs";
import { createApi } from "../lib/http.mjs";
import { createRoom, getRoom, updateRoom } from "../lib/rooms.mjs";
import { blankGame, mockResponse, openDatabase } from "./support.mjs";

test("schema accepts a room and rejects a stale write", async () => {
  const pool = openDatabase();
  const created = await createRoom(pool, blankGame({ started: true }));
  assert.match(created.code, /^[0-9]{4}$/);
  assert.equal(created.version, 1);

  const hand = {
    id: "h1",
    kind: "win",
    winnerId: 0,
    winBy: "self-draw",
    discarderId: null,
    declaredFan: 3,
  };
  const withHand = { ...created.state, hands: [hand] };
  const saved = await updateRoom(pool, created.code.toLowerCase(), 1, withHand);
  assert.equal(saved.version, 2);
  assert.equal(saved.state.hands[0].winBy, "self-draw");

  const baoSaved = await updateRoom(pool, created.code, 2, {
    ...saved.state,
    hands: [
      ...saved.state.hands,
      { id: "h2", kind: "win", winnerId: 1, winBy: "bao-self-draw", discarderId: 0, declaredFan: 4 },
    ],
  });
  assert.equal(baoSaved.version, 3);
  assert.equal(baoSaved.state.hands[1].winBy, "bao-self-draw");
  assert.equal(baoSaved.state.hands[1].discarderId, 0);

  await assert.rejects(
    updateRoom(pool, created.code, 1, { ...created.state, hands: [{ id: "h2", kind: "draw" }] }),
    (err) => err.code === "CONFLICT",
  );
  const current = await getRoom(pool, created.code);
  assert.equal(current.version, 3);
  assert.equal(current.state.hands.length, 2);
  assert.equal(current.state.hands[0].id, "h1");
  assert.equal(current.state.hands[1].winBy, "bao-self-draw");
  assert.equal(await getRoom(pool, "ZZZZZZ"), null);
  await assert.rejects(getRoom(pool, "OOOOOO"), (err) => err.code === "BAD_CODE");
  await assert.rejects(getRoom(pool, "42"), (err) => err.code === "BAD_CODE");

  const legacyState = blankGame({ started: true });
  await pool.query(
    `insert into rooms (code, version, state) values ($1, 1, $2::jsonb)`,
    ["K7NQ2M", JSON.stringify(legacyState)],
  );
  const legacy = await getRoom(pool, "k7nq2m");
  assert.equal(legacy.code, "K7NQ2M");
  assert.equal(legacy.state.started, true);

  if (created.code !== "0042") {
    await pool.query(
      `insert into rooms (code, version, state) values ($1, 1, $2::jsonb)`,
      ["0042", JSON.stringify(legacyState)],
    );
  }
  const padded = await getRoom(pool, "0042");
  assert.equal(padded.code, "0042");

  const mainland = await createRoom(pool, {
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    hands: [],
    substitutions: [],
  });
  const kongSaved = await updateRoom(pool, mainland.code, 1, {
    ...mainland.state,
    hands: [{ id: "k1", kind: "kong", kongBy: "added", playerId: 0, discarderId: null }],
  });
  assert.equal(kongSaved.state.ruleId, "mainland");
  assert.equal(kongSaved.state.hands[0].kind, "kong");
  const baoSavedMainland = await updateRoom(pool, mainland.code, kongSaved.version, {
    ...kongSaved.state,
    hands: [
      ...kongSaved.state.hands,
      { id: "h-bao", kind: "win", winnerId: 1, winBy: "bao-self-draw", discarderId: 2, scoreVersion: 2 },
      { id: "h-bao-new", kind: "win", winnerId: 1, winBy: "bao-self-draw", discarderId: 2, scoreVersion: 3 },
    ],
  });
  assert.equal(baoSavedMainland.state.hands[1].winBy, "bao-self-draw");
  assert.equal(baoSavedMainland.state.hands[1].discarderId, 2);
  assert.equal(baoSavedMainland.state.hands[1].scoreVersion, 2);
  assert.equal(baoSavedMainland.state.hands[2].scoreVersion, 3);
  const mainlandReload = await getRoom(pool, mainland.code);
  assert.equal(mainlandReload.state.hands[1].winBy, "bao-self-draw");

  const avatar = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";
  const pictured = await updateRoom(pool, created.code, 3, {
    ...baoSaved.state,
    avatars: [avatar, null, null, null],
  });
  assert.equal(pictured.state.avatars[0], avatar);
  const reloaded = await getRoom(pool, created.code);
  assert.equal(reloaded.state.avatars[0], avatar);
  assert.equal(reloaded.state.hands[0].id, "h1");

  const paid = await updateRoom(pool, created.code, pictured.version, {
    ...pictured.state,
    payme: ["payme.hsbc/east", null, null, null],
  });
  assert.equal(paid.state.payme[0], "https://payme.hsbc/east");
  const paidReload = await getRoom(pool, created.code);
  assert.equal(paidReload.state.payme[0], "https://payme.hsbc/east");
  assert.equal(paidReload.state.avatars[0], avatar);

  const jackpotRoom = await createRoom(pool, blankGame({
    started: true,
    cap: 10,
    jackpotShare: 8,
  }));
  assert.equal(jackpotRoom.state.jackpotShare, 8);
  const jackpotSaved = await updateRoom(pool, jackpotRoom.code, 1, {
    ...jackpotRoom.state,
    hands: [{ id: "jh1", kind: "win", winnerId: 0, winBy: "discard", discarderId: 1, declaredFan: 8 }],
  });
  assert.equal(jackpotSaved.state.jackpotShare, 8);
  const jackpotReload = await getRoom(pool, jackpotRoom.code);
  assert.equal(jackpotReload.state.jackpotShare, 8);
  assert.equal(jackpotReload.state.hands[0].id, "jh1");

  await assert.rejects(
    pool.query(
      `insert into rooms (code, version, state) values ($1, 1, $2::jsonb)`,
      ["12", JSON.stringify(legacyState)],
    ),
  );
  await pool.end();
});

test("migration accepts four-digit codes and keeps six-character rooms", async () => {
  const { DataType, newDb } = await import("pg-mem");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const db = newDb();
  db.public.registerOperator({
    operator: "~",
    left: DataType.text,
    right: DataType.text,
    returns: DataType.bool,
    implementation: (value, pattern) => new RegExp(pattern).test(String(value)),
  });
  db.public.none(`
    create table rooms (
      code text primary key,
      version bigint not null default 1,
      state jsonb not null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint rooms_version_positive check (version >= 1),
      constraint rooms_code_format check (
        code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$'
      )
    );
  `);
  const adapter = db.adapters.createPg();
  const pool = new adapter.Pool();
  const state = JSON.stringify(blankGame({ started: true }));
  await pool.query(
    `insert into rooms (code, version, state) values ($1, 1, $2::jsonb)`,
    ["K7NQ2M", state],
  );
  await assert.rejects(
    pool.query(
      `insert into rooms (code, version, state) values ($1, 1, $2::jsonb)`,
      ["0042", state],
    ),
  );
  db.public.none(fs.readFileSync(path.join(root, "migrate-room-code.sql"), "utf8"));
  const legacy = await getRoom(pool, "K7NQ2M");
  assert.equal(legacy.code, "K7NQ2M");
  await pool.query(
    `insert into rooms (code, version, state) values ($1, 1, $2::jsonb)`,
    ["0042", state],
  );
  const padded = await getRoom(pool, "0042");
  assert.equal(padded.code, "0042");
  await pool.end();
});

test("sync status does not echo the database url", async () => {
  const previous = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  assert.equal(isDatabaseConfigured(), false);
  process.env.DATABASE_URL = "postgres://scorekeeper:super-secret@example.neon.tech/gwmj";
  assert.equal(isDatabaseConfigured(), true);
  const api = createApi({
    available: async () => false,
    db: async () => {
      throw new Error("connect failed postgres://scorekeeper:super-secret@example.neon.tech/gwmj");
    },
  });
  const sync = mockResponse();
  await api.sync({ method: "GET" }, sync);
  assert.equal(sync.statusCode, 200);
  assert.deepEqual(sync.json, { available: false });
  assert.equal(sync.body.includes("super-secret"), false);

  const missing = mockResponse();
  await api.room({ method: "GET", query: { code: "AAAAAA" } }, missing);
  assert.equal(missing.statusCode, 500);
  assert.equal(missing.body.includes("super-secret"), false);
  assert.deepEqual(missing.json, { error: "server" });

  if (previous == null) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previous;
});

test("missing database reports sync unavailable", async () => {
  const api = createApi({
    available: async () => false,
    db: async () => null,
  });
  const res = mockResponse();
  await api.rooms({ method: "POST", body: { state: blankGame() } }, res);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.json, { error: "unavailable" });
});
