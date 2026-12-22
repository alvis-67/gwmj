import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DataType, newDb } from "pg-mem";
import { createApi } from "../lib/http.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function openDatabase() {
  const db = newDb();
  db.public.registerOperator({
    operator: "~",
    left: DataType.text,
    right: DataType.text,
    returns: DataType.bool,
    implementation: (value, pattern) => new RegExp(pattern).test(String(value)),
  });
  db.public.none(fs.readFileSync(path.join(root, "schema.sql"), "utf8"));
  const adapter = db.adapters.createPg();
  return new adapter.Pool();
}

export function blankGame(overrides = {}) {
  return {
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: false,
    hands: [],
    substitutions: [],
    ...overrides,
  };
}

export function listen(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

const staticFiles = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/room.js", "room.js"],
  ["/avatars.js", "avatars.js"],
  ["/payme.js", "payme.js"],
  ["/players.js", "players.js"],
  ["/stats.js", "stats.js"],
  ["/jackpot.js", "jackpot.js"],
  ["/banner.png", "banner.png"],
  ["/apple-touch-icon.png", "apple-touch-icon.png"],
  ["/favicon.png", "favicon.png"],
]);

export async function startApp(pool) {
  const api = createApi({
    available: async () => pool != null,
    db: async () => pool,
  });
  return listen(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/api/sync") return api.sync(req, res);
      if (url.pathname === "/api/players") return api.players(req, res);
      if (url.pathname === "/api/records") return api.records(req, res);
      if (url.pathname === "/api/rooms") return api.rooms(req, res);
      const match = url.pathname.match(/^\/api\/rooms\/([^/]+)$/);
      if (match) {
        req.query = { code: decodeURIComponent(match[1]) };
        return api.room(req, res);
      }
      const name = staticFiles.get(url.pathname);
      if (!name) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      const file = path.join(root, name);
      const body = fs.readFileSync(file);
      res.statusCode = 200;
      res.setHeader("cache-control", "no-store");
      res.setHeader("content-type", name.endsWith(".js") ? "text/javascript; charset=utf-8" : name.endsWith(".png") ? "image/png" : "text/html; charset=utf-8");
      res.end(body);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.statusCode = 500;
      res.end("server");
    }
  });
}

export function mockResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: "",
    setHeader(key, value) {
      this.headers[key] = value;
    },
    end(payload = "") {
      this.body = String(payload);
      this.json = this.body ? JSON.parse(this.body) : null;
    },
  };
}
