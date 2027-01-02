import assert from "node:assert/strict";
import test from "node:test";
import { createRoom, getRoom, updateRoom } from "../lib/rooms.mjs";
import { claimPlayerId, lookupPlayerId, updatePlayerProfile } from "../lib/records.mjs";
import { createApi } from "../lib/http.mjs";
import puppeteer from "puppeteer-core";
import { blankGame, mockResponse, openDatabase, startApp } from "./support.mjs";

const chrome = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";

const avatar = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";
const otherAvatar = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAABAAEDAREAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGcP//Z";

async function storedProfile(pool, id) {
  const result = await pool.query(`select nickname, avatar from player_ids where id = $1`, [id]);
  return result.rows[0];
}

test("the logged-in owner can change their own name and avatar", async () => {
  const pool = openDatabase();
  const owner = await claimPlayerId(pool, {
    id: "ALVIS",
    pin: "1234",
    nickname: "東仔",
    avatar,
  });
  const saved = await updatePlayerProfile(pool, {
    id: "ALVIS",
    token: owner.token,
    nickname: "東仔新名",
    avatar: otherAvatar,
  });
  assert.equal(saved.nickname, "東仔新名");
  assert.equal(saved.avatar, otherAvatar);
  const stored = await storedProfile(pool, "ALVIS");
  assert.equal(stored.nickname, "東仔新名");
  assert.equal(stored.avatar, otherAvatar);
  await pool.end();
});

test("another person cannot change an ID stored name or avatar without that ID login", async () => {
  const pool = openDatabase();
  const owner = await claimPlayerId(pool, {
    id: "ALVIS",
    pin: "1234",
    nickname: "東仔",
    avatar,
  });
  const other = await claimPlayerId(pool, {
    id: "MING",
    pin: "5678",
    nickname: "南",
  });
  await assert.rejects(
    updatePlayerProfile(pool, {
      id: "ALVIS",
      nickname: "被人改名",
      avatar: otherAvatar,
    }),
    (err) => err.code === "PIN",
  );
  await assert.rejects(
    updatePlayerProfile(pool, {
      id: "ALVIS",
      token: other.token,
      nickname: "被人改名",
      avatar: otherAvatar,
    }),
    (err) => err.code === "PIN",
  );
  await assert.rejects(
    updatePlayerProfile(pool, {
      id: "ALVIS",
      pin: "0000",
      nickname: "被人改名",
      avatar: otherAvatar,
    }),
    (err) => err.code === "PIN",
  );
  const stored = await storedProfile(pool, "ALVIS");
  assert.equal(stored.nickname, "東仔");
  assert.equal(stored.avatar, avatar);

  const api = createApi({
    available: async () => true,
    db: async () => pool,
  });
  const denied = mockResponse();
  await api.players({
    method: "POST",
    body: { action: "update", id: "ALVIS", nickname: "API改名", avatar: otherAvatar },
  }, denied);
  assert.equal(denied.statusCode, 401);
  const stolen = mockResponse();
  await api.players({
    method: "POST",
    body: { action: "update", id: "ALVIS", token: other.token, nickname: "API改名", avatar: otherAvatar },
  }, stolen);
  assert.equal(stolen.statusCode, 401);
  const allowed = mockResponse();
  await api.players({
    method: "POST",
    body: { action: "update", id: "ALVIS", token: owner.token, nickname: "東仔", avatar },
  }, allowed);
  assert.equal(allowed.statusCode, 200);
  assert.equal((await storedProfile(pool, "ALVIS")).nickname, "東仔");
  await pool.end();
});

test("shared-room seat edits cannot overwrite a bound ID stored name or avatar", async () => {
  const pool = openDatabase();
  await claimPlayerId(pool, {
    id: "ALVIS",
    pin: "1234",
    nickname: "東仔",
    avatar,
  });
  const created = await createRoom(pool, blankGame({
    started: true,
    players: ["假名", "南", "西", "北"],
    playerIds: ["ALVIS", null, null, null],
    idLocked: [true, false, false, false],
    avatars: [otherAvatar, null, null, null],
  }));
  assert.equal(created.state.players[0], "東仔");
  assert.equal(created.state.avatars[0], avatar);

  const tampered = await updateRoom(pool, created.code, created.version, {
    ...created.state,
    players: ["被人改名", "南仔", "西", "北"],
    avatars: [otherAvatar, otherAvatar, null, null],
  });
  assert.equal(tampered.state.players[0], "東仔");
  assert.equal(tampered.state.players[1], "南仔");
  assert.equal(tampered.state.avatars[0], avatar);
  assert.equal(tampered.state.avatars[1], otherAvatar);
  const stored = await storedProfile(pool, "ALVIS");
  assert.equal(stored.nickname, "東仔");
  assert.equal(stored.avatar, avatar);

  const reloaded = await getRoom(pool, created.code);
  assert.equal(reloaded.state.players[0], "東仔");
  assert.equal(reloaded.state.avatars[0], avatar);
  assert.equal((await lookupPlayerId(pool, "ALVIS")).exists, true);
  await pool.end();
});

test("a seat not bound to an ID can still be renamed", async () => {
  const pool = openDatabase();
  const created = await createRoom(pool, blankGame({ started: true }));
  const renamed = await updateRoom(pool, created.code, created.version, {
    ...created.state,
    players: ["阿明", "南", "西", "北"],
  });
  assert.equal(renamed.state.players[0], "阿明");
  assert.equal(renamed.state.playerIds, undefined);
  const reloaded = await getRoom(pool, created.code);
  assert.equal(reloaded.state.players[0], "阿明");
  await pool.end();
});

async function launch() {
  return puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
}

async function clickButton(page, label) {
  await page.waitForFunction((text) => {
    return [...document.querySelectorAll("button")].some((button) => button.textContent.trim() === text);
  }, {}, label);
  const clicked = await page.evaluate((text) => {
    const button = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === text);
    if (!button) return false;
    button.click();
    return true;
  }, label);
  assert.equal(clicked, true, label);
}

async function fillField(page, selector, value) {
  await page.waitForSelector(selector);
  await page.$eval(selector, (input, next) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

test("owner can rename in settings, another device cannot change that ID, unbound seat still renames", { timeout: 120000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const ownerContext = await browser.createBrowserContext();
    const otherContext = await browser.createBrowserContext();
    const owner = await ownerContext.newPage();
    const other = await otherContext.newPage();
    for (const page of [owner, other]) {
      page.on("pageerror", (err) => { throw err; });
      await page.setViewport({ width: 390, height: 844 });
    }

    await owner.goto(server.url, { waitUntil: "domcontentloaded" });
    await owner.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(owner, "開始計分");
    await owner.waitForFunction(() => document.body.innerText.includes("記一手"));
    await owner.click('button[aria-label="改名 東"]');
    await owner.waitForSelector('input[aria-label="玩家名 東"]');
    await fillField(owner, 'input[aria-label="玩家名 東"]', "阿明");
    await clickButton(owner, "完成");
    await owner.waitForFunction(() => document.body.innerText.includes("阿明"));
    const unbound = await owner.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(unbound.players[0], "阿明");
    assert.equal(unbound.playerIds?.[0] || null, null);

    await clickButton(owner, "開房");
    await clickButton(owner, "開共享房");
    await owner.waitForFunction(() => location.search.includes("room="));
    const sheetOpen = await owner.$(".sheet");
    if (sheetOpen) await clickButton(owner, "關閉");
    const code = await owner.evaluate(() => window.gwmjRoom.code);

    await owner.click('button[aria-label="玩家 ID 阿明"]');
    await fillField(owner, 'input[aria-label="玩家 ID 阿明"]', "HOME1");
    await fillField(owner, 'input[aria-label="PIN 阿明"]', "1234");
    await clickButton(owner, "鎖定 ID");
    await clickButton(owner, "確定");
    await owner.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 阿明"]')?.textContent.includes("睇 ID"));

    await owner.click('button[aria-label="改名 阿明"]');
    await owner.waitForSelector('input[aria-label="玩家名 阿明"]');
    await fillField(owner, 'input[aria-label="玩家名 阿明"]', "阿東");
    await clickButton(owner, "完成");
    const replaceAsked = await owner.evaluate(() => document.body.innerText.includes("係咪要取代？"));
    if (replaceAsked) await clickButton(owner, "取代");
    await owner.waitForFunction(() => document.body.innerText.includes("阿東"));
    let ownerStored = null;
    for (let i = 0; i < 20; i += 1) {
      ownerStored = await pool.query(`select nickname from player_ids where id = $1`, ["HOME1"]);
      if (ownerStored.rows[0]?.nickname === "阿東") break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(ownerStored.rows[0].nickname, "阿東");

    const token = await owner.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:player-tokens") || "{}").HOME1);
    const photoSaved = await owner.evaluate(async ({ token, avatar }) => {
      const response = await fetch("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "update", id: "HOME1", token, avatar }),
      });
      return { ok: response.ok, body: await response.json() };
    }, { token, avatar });
    assert.equal(photoSaved.ok, true);
    assert.equal(photoSaved.body.avatar, avatar);

    await other.goto(`${server.url}/?room=${code}`, { waitUntil: "domcontentloaded" });
    await other.waitForFunction(() => document.body.innerText.includes("阿東") || document.body.innerText.includes("記一手"));
    await other.waitForFunction(() => document.body.innerText.includes("記一手"));
    const otherView = await other.evaluate(() => ({
      rename: Boolean(document.querySelector('button[aria-label="改名 阿東"]')),
      photo: Boolean([...document.querySelectorAll("button")].some((button) => {
        const label = button.getAttribute("aria-label") || "";
        return label === "影相 阿東" || label === "重影 阿東";
      })),
      southRename: Boolean(document.querySelector('button[aria-label="改名 南"]')),
    }));
    assert.equal(otherView.rename, false);
    assert.equal(otherView.photo, false);
    assert.equal(otherView.southRename, true);

    const attack = await other.evaluate(async ({ avatar }) => {
      const profile = await fetch("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "update", id: "HOME1", nickname: "被人改名", avatar }),
      });
      const roomCode = window.gwmjRoom.code;
      const room = await fetch("/api/rooms/" + roomCode).then((res) => res.json());
      const saved = await fetch("/api/rooms/" + roomCode, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expectedVersion: room.version,
          state: {
            ...room.state,
            players: ["被人改名", room.state.players[1], room.state.players[2], room.state.players[3]],
            avatars: [avatar, null, null, null],
          },
        }),
      }).then((res) => res.json());
      return { profileStatus: profile.status, roomName: saved.state?.players?.[0], roomAvatar: saved.state?.avatars?.[0] || null };
    }, { avatar: otherAvatar });
    assert.equal(attack.profileStatus, 401);
    assert.equal(attack.roomName, "阿東");
    assert.equal(attack.roomAvatar, avatar);
    const stored = await pool.query(`select nickname, avatar from player_ids where id = $1`, ["HOME1"]);
    assert.equal(stored.rows[0].nickname, "阿東");
    assert.equal(stored.rows[0].avatar, avatar);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});
