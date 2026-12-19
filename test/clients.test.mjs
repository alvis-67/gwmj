import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { canonicalGame } from "../lib/game-state.mjs";
import { blankGame, openDatabase, startApp } from "./support.mjs";

const roomSource = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "room.js"),
  "utf8",
);

function memoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function bootClient(origin, search) {
  const location = {
    search,
    pathname: "/",
    origin,
    hash: "",
    _href: origin + "/" + search,
  };
  Object.defineProperty(location, "href", {
    get() {
      return this._href;
    },
    set(value) {
      this._href = value;
      const relative = value.startsWith("/") ? value : value.replace(/^https?:\/\/[^/]+/, "");
      const query = relative.indexOf("?");
      this.pathname = query === -1 ? relative || "/" : relative.slice(0, query) || "/";
      this.search = query === -1 ? "" : relative.slice(query);
    },
  });
  const sandbox = {
    localStorage: memoryStorage(),
    location,
    navigator: { clipboard: { async writeText() {} } },
    document: {
      visibilityState: "visible",
      addEventListener() {},
      getElementById() {
        return { textContent: "", appendChild() {} };
      },
      createElement() {
        return { className: "", textContent: "" };
      },
    },
    fetch(input, init) {
      const url = typeof input === "string" && input.startsWith("/") ? origin + input : input;
      return fetch(url, init);
    },
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    console,
    URL,
    URLSearchParams,
    AbortController,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(roomSource, sandbox);
  const client = sandbox.gwmjRoom;
  client.normalize = canonicalGame;
  client.location = location;
  return client;
}

test("two clients see the same hand and a stale write is rejected", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const clients = [];
  try {
  const created = await fetch(server.url + "/api/rooms", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ state: blankGame({ started: true }) }),
  });
  assert.equal(created.status, 201);
  const room = await created.json();
  const first = bootClient(server.url, "?room=" + room.code);
  const second = bootClient(server.url, "?room=" + room.code);
  clients.push(first, second);
  await first.prepare();
  await second.prepare();
  const seen = [];
  const state = canonicalGame(room.state);
  first.onLocal(state, () => {});
  second.onLocal(state, (action) => seen.push(action));
  await first.poll();
  await second.poll();
  assert.equal(first.version, 1);
  assert.equal(second.version, 1);
  assert.equal(seen.length, 0);

  const withHand = canonicalGame({
    ...state,
    hands: [{
      id: "h1",
      kind: "win",
      winnerId: 0,
      winBy: "self-draw",
      discarderId: null,
      declaredFan: 3,
    }],
  });
  first.onLocal(withHand, () => {});
  await first.flush();
  assert.equal(first.version, 2);
  assert.equal(first.conflict, false);

  await second.poll();
  assert.equal(second.version, 2);
  assert.equal(seen.at(-1).type, "load");
  assert.equal(seen.at(-1).game.hands[0].id, "h1");
  assert.equal(seen.at(-1).game.hands[0].winBy, "self-draw");
  assert.equal(seen.at(-1).game.players[0], "東");
  second.onLocal(seen.at(-1).game, (action) => seen.push(action));
  assert.equal(second.applying, false);

  const withBao = canonicalGame({
    ...withHand,
    hands: [
      ...withHand.hands,
      {
        id: "h-bao",
        kind: "win",
        winnerId: 1,
        winBy: "bao-self-draw",
        discarderId: 0,
        declaredFan: 3,
      },
    ],
  });
  first.onLocal(withBao, () => {});
  await first.flush();
  assert.equal(first.version, 3);
  await second.poll();
  assert.equal(second.version, 3);
  assert.equal(seen.at(-1).game.hands[1].winBy, "bao-self-draw");
  second.onLocal(seen.at(-1).game, (action) => seen.push(action));

  second.version = 1;
  second.lastJson = "{}";
  second.onLocal(canonicalGame({
    ...state,
    hands: [{ id: "h2", kind: "draw" }],
  }), () => {});
  await second.flush();
  assert.equal(second.conflict, true);
  assert.match(second.status, /有人同時改咗/);

  const latest = await fetch(server.url + "/api/rooms/" + room.code).then((res) => res.json());
  assert.equal(latest.version, 3);
  assert.equal(latest.state.hands.length, 2);
  assert.equal(latest.state.hands[0].id, "h1");
  assert.equal(latest.state.hands[1].winBy, "bao-self-draw");

  const missing = await fetch(server.url + "/api/rooms/ZZZZZZ");
  assert.equal(missing.status, 404);
  const missingBody = await missing.json();
  assert.deepEqual(missingBody, { error: "not-found" });

  const padded = await fetch(server.url + "/api/rooms", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ state: blankGame({ started: true }) }),
  });
  assert.equal(padded.status, 201);
  const paddedRoom = await padded.json();
  assert.match(paddedRoom.code, /^[0-9]{4}$/);

  const existingPad = await pool.query(`select code from rooms where code = $1`, ["0042"]);
  if (!existingPad.rows[0]) {
    await pool.query(
      `insert into rooms (code, version, state) values ($1, 1, $2::jsonb)`,
      ["0042", JSON.stringify(blankGame({ started: true }))],
    );
  }
  const joiner = bootClient(server.url, "");
  clients.push(joiner);
  await joiner.prepare();
  await joiner.join("0042");
  assert.match(joiner.location.href, /room=0042/);

  await pool.query(
    `insert into rooms (code, version, state) values ($1, 1, $2::jsonb)`,
    ["K7NQ2M", JSON.stringify(blankGame({ started: true }))],
  );
  const legacyJoiner = bootClient(server.url, "");
  clients.push(legacyJoiner);
  await legacyJoiner.prepare();
  await legacyJoiner.join("k7nq2m");
  assert.match(legacyJoiner.location.href, /room=K7NQ2M/);

  const bad = bootClient(server.url, "");
  clients.push(bad);
  await bad.prepare();
  await bad.join("42");
  assert.equal(bad.status, "房號唔啱。");

  } finally {
    for (const client of clients) client.stop();
    await server.close();
    await pool.end();
  }
});
