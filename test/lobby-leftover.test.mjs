import assert from "node:assert/strict";
import test from "node:test";
import puppeteer from "puppeteer-core";
import { createRoom, getRoom } from "../lib/rooms.mjs";
import { openDatabase, startApp } from "./support.mjs";

const chrome = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";
const avatar = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";
const shirleyAvatar = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

async function launch() {
  return puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
}

function leftoverLobby(overrides = {}) {
  return {
    version: 1,
    ruleId: "guangdong",
    players: ["東", "吸錢大嫂", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: false,
    hands: [],
    substitutions: [],
    avatars: [null, avatar, null, null],
    ...overrides,
  };
}

async function openLobby(page, url) {
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.body.innerText.includes("開始計分") || document.body.innerText.includes("記一手") || document.body.innerText.includes("記一筆"));
}

async function seedStorage(page, { game, backup = null, mode = "solo", extras = {} }) {
  await page.evaluate((payload) => {
    if (payload.game) localStorage.setItem("gd-mahjong:v1", JSON.stringify(payload.game));
    if (payload.backup) localStorage.setItem("gd-mahjong:solo-backup", JSON.stringify(payload.backup));
    if (payload.mode) localStorage.setItem("gd-mahjong:mode", payload.mode);
    for (const [key, value] of Object.entries(payload.extras || {})) {
      localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
    }
  }, { game, backup, mode, extras });
}

async function readStorage(page) {
  return page.evaluate(() => ({
    game: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
    backup: JSON.parse(localStorage.getItem("gd-mahjong:solo-backup") || "null"),
    registry: JSON.parse(localStorage.getItem("gd-mahjong:player-ids") || "null"),
    profiles: JSON.parse(localStorage.getItem("gd-mahjong:player-profiles") || "null"),
    tokens: JSON.parse(localStorage.getItem("gd-mahjong:player-tokens") || "null"),
    homeId: localStorage.getItem("gd-mahjong:home-id"),
  }));
}

test("lobby not started with player 2 named 吸錢大嫂 and no ID is reset to 南 and avatar cleared", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openLobby(page, server.url);
    await seedStorage(page, { game: leftoverLobby(), backup: leftoverLobby() });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const stored = await readStorage(page);
    assert.deepEqual(stored.game.players, ["東", "南", "西", "北"]);
    assert.equal(stored.game.avatars?.[1] || null, null);
    assert.equal(stored.game.playerIds, undefined);
    const names = await page.$$eval(".name-field input", (inputs) => inputs.map((input) => input.value));
    assert.deepEqual(names, ["東", "南", "西", "北"]);
    assert.equal(await page.$('img[alt="吸錢大嫂 頭像"]'), null);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const reloaded = await readStorage(page);
    assert.deepEqual(reloaded.game.players, ["東", "南", "西", "北"]);
    assert.equal(reloaded.game.avatars?.[1] || null, null);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("a shared room with leftover player 2 is unchanged", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const roomState = leftoverLobby({
      players: ["東", "吸錢大嫂", "西", "北"],
      avatars: [null, avatar, null, null],
    });
    const created = await createRoom(pool, roomState);
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(`${server.url}/?room=${created.code}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const stored = await readStorage(page);
    assert.deepEqual(stored.game.players, ["東", "吸錢大嫂", "西", "北"]);
    assert.equal(stored.game.avatars[1], avatar);
    const names = await page.$$eval(".name-field input", (inputs) => inputs.map((input) => input.value));
    assert.deepEqual(names, ["東", "吸錢大嫂", "西", "北"]);
    const remote = await getRoom(pool, created.code);
    assert.deepEqual(remote.state.players, ["東", "吸錢大嫂", "西", "北"]);
    assert.equal(remote.state.avatars[1], avatar);
    assert.equal(remote.version, 1);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("a started lobby with player 2 named 吸錢大嫂 is unchanged", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openLobby(page, server.url);
    await seedStorage(page, {
      game: leftoverLobby({ started: true }),
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    const stored = await readStorage(page);
    assert.equal(stored.game.started, true);
    assert.deepEqual(stored.game.players, ["東", "吸錢大嫂", "西", "北"]);
    assert.equal(stored.game.avatars[1], avatar);
    assert.equal((await page.evaluate(() => document.body.innerText)).includes("吸錢大嫂"), true);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("player 2 with an ID is unchanged even if the name is 吸錢大嫂", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openLobby(page, server.url);
    await seedStorage(page, {
      game: leftoverLobby({
        playerIds: [null, "SHIRLEY", null, null],
        idLocked: [false, true, false, false],
      }),
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const stored = await readStorage(page);
    assert.deepEqual(stored.game.players, ["東", "吸錢大嫂", "西", "北"]);
    assert.equal(stored.game.playerIds[1], "SHIRLEY");
    assert.equal(stored.game.avatars[1], avatar);
    const names = await page.$$eval(".name-field input", (inputs) => inputs.map((input) => input.value));
    assert.deepEqual(names, ["東", "吸錢大嫂", "西", "北"]);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("solo-backup leftover is also cleared so returning from a room cannot restore it", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openLobby(page, server.url);
    await seedStorage(page, {
      game: leftoverLobby({ players: ["東", "南", "西", "北"], avatars: [null, null, null, null] }),
      backup: leftoverLobby(),
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    let stored = await readStorage(page);
    assert.deepEqual(stored.backup.players, ["東", "南", "西", "北"]);
    assert.equal(stored.backup.avatars?.[1] || null, null);

    await seedStorage(page, {
      game: leftoverLobby({ started: true, players: ["東", "房客", "西", "北"] }),
      backup: leftoverLobby(),
      mode: "room:1234",
    });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    stored = await readStorage(page);
    assert.deepEqual(stored.game.players, ["東", "南", "西", "北"]);
    assert.equal(stored.game.avatars?.[1] || null, null);
    assert.deepEqual(stored.backup.players, ["東", "南", "西", "北"]);
    assert.equal(stored.backup.avatars?.[1] || null, null);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("SHIRLEY saved nickname and avatar remain, and sitting as SHIRLEY after lobby cleanup still shows them", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    const profile = {
      nickname: "吸錢大嫂",
      avatar: shirleyAvatar,
      payme: "https://payme.hsbc/shirley",
      pinSalt: "seat",
      pinHash: "seat",
    };
    await openLobby(page, server.url);
    await seedStorage(page, {
      game: leftoverLobby(),
      backup: leftoverLobby(),
      extras: {
        "gd-mahjong:player-ids": ["SHIRLEY"],
        "gd-mahjong:player-tokens": { SHIRLEY: "local-seat" },
        "gd-mahjong:player-profiles": { SHIRLEY: profile },
      },
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    let stored = await readStorage(page);
    assert.deepEqual(stored.game.players, ["東", "南", "西", "北"]);
    assert.equal(stored.game.avatars?.[1] || null, null);
    assert.deepEqual(stored.registry, ["SHIRLEY"]);
    assert.equal(stored.profiles.SHIRLEY.nickname, "吸錢大嫂");
    assert.equal(stored.profiles.SHIRLEY.avatar, shirleyAvatar);
    assert.equal(stored.profiles.SHIRLEY.payme, "https://payme.hsbc/shirley");
    assert.equal(stored.profiles.SHIRLEY.pinSalt, "seat");
    assert.equal(stored.profiles.SHIRLEY.pinHash, "seat");
    assert.equal(stored.tokens.SHIRLEY, "local-seat");

    await page.evaluate(() => {
      localStorage.setItem("gd-mahjong:home-id", "SHIRLEY");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 南"]');
    await page.click('button[aria-label="坐底 南"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent === "吸錢大嫂");
    const afterSit = await page.evaluate(() => ({
      name: document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent || "",
      photo: document.querySelector('.seat-pick.is-self img')?.getAttribute("src") || "",
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
      profiles: JSON.parse(localStorage.getItem("gd-mahjong:player-profiles") || "null"),
    }));
    assert.equal(afterSit.name, "吸錢大嫂");
    assert.equal(afterSit.photo, shirleyAvatar);
    assert.equal(afterSit.stored.players[1], "吸錢大嫂");
    assert.equal(afterSit.stored.playerIds[1], "SHIRLEY");
    assert.equal(afterSit.stored.avatars[1], shirleyAvatar);
    assert.equal(afterSit.profiles.SHIRLEY.nickname, "吸錢大嫂");
    assert.equal(afterSit.profiles.SHIRLEY.avatar, shirleyAvatar);
  } finally {
    await browser.close();
    await server.close();
  }
});
