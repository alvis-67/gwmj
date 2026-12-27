import { createRoom, getRoom, updateRoom } from "./rooms.mjs";
import {
  claimPlayerId,
  deletePlayerId,
  listPlayerIds,
  lookupPlayerId,
  recordsView,
  playerRanking,
  saveGameSummary,
  suggestPlayerId,
  updatePlayerProfile,
} from "./records.mjs";

function send(res, status, body) {
  res.statusCode = status;
  if (typeof res.setHeader === "function") {
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
  }
  res.end(JSON.stringify(body));
}

function fail(res, err) {
  const code = err?.code;
  if (code === "UNAVAILABLE") return send(res, 503, { error: "unavailable" });
  if (code === "BAD_CODE") return send(res, 400, { error: "bad-code" });
  if (code === "NOT_FOUND") return send(res, 404, { error: "not-found" });
  if (code === "CONFLICT") return send(res, 409, { error: "conflict" });
  if (code === "INVALID") return send(res, 400, { error: "invalid" });
  if (code === "TAKEN") return send(res, 409, { error: "taken" });
  if (code === "PIN") return send(res, 401, { error: "pin" });
  const message = String(err?.message || "server").replace(
    /postgres(?:ql)?:\/\/\S+/gi,
    "postgres://redacted",
  );
  console.error(message);
  return send(res, 500, { error: "server" });
}

function readJson(req) {
  if (req.body != null && req.body !== "") {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
    const text = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body);
    if (!text) return {};
    return JSON.parse(text);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 420000) {
        reject(Object.assign(new Error("invalid"), { code: "INVALID" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error("invalid"), { code: "INVALID" }));
      }
    });
    req.on("error", reject);
  });
}

async function database(resolveDb) {
  const db = await resolveDb();
  if (!db) {
    const error = new Error("unavailable");
    error.code = "UNAVAILABLE";
    throw error;
  }
  return db;
}

function codeFrom(req) {
  const value = req.query?.code;
  return Array.isArray(value) ? value[0] : value;
}

export function createApi({ available, db }) {
  return {
    async sync(req, res) {
      if (req.method !== "GET") return send(res, 405, { error: "method" });
      try {
        send(res, 200, { available: Boolean(await available()) });
      } catch (err) {
        fail(res, err);
      }
    },
    async rooms(req, res) {
      if (req.method !== "POST") return send(res, 405, { error: "method" });
      try {
        const store = await database(db);
        const body = await readJson(req);
        send(res, 201, await createRoom(store, body?.state));
      } catch (err) {
        fail(res, err);
      }
    },
    async room(req, res) {
      try {
        const code = codeFrom(req);
        const store = await database(db);
        if (req.method === "GET") {
          const room = await getRoom(store, code);
          if (!room) return send(res, 404, { error: "not-found" });
          return send(res, 200, room);
        }
        if (req.method === "POST") {
          const body = await readJson(req);
          return send(res, 200, await updateRoom(store, code, body?.expectedVersion, body?.state));
        }
        return send(res, 405, { error: "method" });
      } catch (err) {
        return fail(res, err);
      }
    },
    async players(req, res) {
      try {
        const store = await database(db);
        if (req.method === "GET") {
          const url = new URL(req.url || "/", "http://gwmj.local");
          const suggest = url.searchParams.get("suggest");
          if (suggest != null) {
            const taken = (url.searchParams.get("taken") || "").split(",").filter(Boolean);
            return send(res, 200, { id: await suggestPlayerId(store, suggest, taken) });
          }
          const lookup = url.searchParams.get("id");
          if (lookup != null) return send(res, 200, await lookupPlayerId(store, lookup));
          return send(res, 200, { ids: await listPlayerIds(store) });
        }
        if (req.method === "POST") {
          const body = await readJson(req);
          if (body?.action === "update") return send(res, 200, await updatePlayerProfile(store, body));
          if (body?.action === "delete") return send(res, 200, await deletePlayerId(store, body));
          if (body?.action === "ranking") return send(res, 200, await playerRanking(store, body));
          return send(res, 200, await claimPlayerId(store, body || {}));
        }
        if (req.method === "DELETE") {
          const body = await readJson(req);
          return send(res, 200, await deletePlayerId(store, body || {}));
        }
        return send(res, 405, { error: "method" });
      } catch (err) {
        return fail(res, err);
      }
    },
    async records(req, res) {
      try {
        const store = await database(db);
        if (req.method === "GET") {
          const url = new URL(req.url || "/", "http://gwmj.local");
          return send(res, 200, await recordsView(store, url.searchParams.get("playerId")));
        }
        if (req.method === "POST") {
          const body = await readJson(req);
          return send(res, 201, await saveGameSummary(store, body || {}));
        }
        return send(res, 405, { error: "method" });
      } catch (err) {
        return fail(res, err);
      }
    },
  };
}
