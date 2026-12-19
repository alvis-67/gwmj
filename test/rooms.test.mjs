import assert from "node:assert/strict";
import test from "node:test";
import { isDatabaseConfigured } from "../lib/db.mjs";
import { createApi } from "../lib/http.mjs";
import { createRoom, getRoom, updateRoom } from "../lib/rooms.mjs";
import { blankGame, mockResponse, openDatabase } from "./support.mjs";

test("schema accepts a room and rejects a stale write", async () => {
  const pool = openDatabase();
  const created = await createRoom(pool, blankGame({ started: true }));
  assert.match(created.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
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

  await assert.rejects(
    updateRoom(pool, created.code, 1, { ...created.state, hands: [{ id: "h2", kind: "draw" }] }),
    (err) => err.code === "CONFLICT",
  );
  const current = await getRoom(pool, created.code);
  assert.equal(current.version, 2);
  assert.equal(current.state.hands.length, 1);
  assert.equal(current.state.hands[0].id, "h1");
  assert.equal(await getRoom(pool, "ZZZZZZ"), null);
  await assert.rejects(getRoom(pool, "OOOOOO"), (err) => err.code === "BAD_CODE");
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
