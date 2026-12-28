import assert from "node:assert/strict";
import test from "node:test";
import puppeteer from "puppeteer-core";
import { openDatabase, startApp } from "./support.mjs";

const chrome = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";
const avatar = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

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

async function seedHomeLogin(page, { id, nickname, payme = null, photo = null }) {
  await page.evaluate((profile) => {
    localStorage.setItem("gd-mahjong:home-id", profile.id);
    localStorage.setItem("gd-mahjong:player-ids", JSON.stringify([profile.id]));
    localStorage.setItem("gd-mahjong:player-tokens", JSON.stringify({ [profile.id]: "local-seat" }));
    localStorage.setItem("gd-mahjong:player-profiles", JSON.stringify({
      [profile.id]: {
        nickname: profile.nickname,
        avatar: profile.photo,
        payme: profile.payme,
        pinSalt: "seat",
        pinHash: "seat",
      },
    }));
  }, { id, nickname, payme, photo });
}

async function seedGame(page, game) {
  await page.evaluate((state) => {
    localStorage.setItem("gd-mahjong:v1", JSON.stringify(state));
  }, game);
}

function blankSetup(overrides = {}) {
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

async function openSetup(page, url) {
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
}

test("not-logged-in setup still shows names, 設定 ID, and can start", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openSetup(page, server.url);
    const setup = await page.evaluate(() => ({
      text: document.body.innerText,
      names: [...document.querySelectorAll(".name-field input")].map((input) => input.value),
      labels: [...document.querySelectorAll("label.name-field span")].map((span) => span.textContent),
      startDisabled: document.querySelector(".dock button.btn-primary")?.disabled ?? null,
      seats: document.querySelectorAll("button[aria-label^='坐底 ']").length,
    }));
    assert.equal(setup.text.includes("設定 ID"), true);
    assert.equal(setup.text.includes("玩家一"), true);
    assert.deepEqual(setup.labels, ["玩家一", "玩家二", "玩家三", "玩家四"]);
    assert.deepEqual(setup.names, ["東", "南", "西", "北"]);
    assert.equal(setup.startDisabled, false);
    assert.equal(setup.seats, 0);
    assert.equal(setup.text.includes("玩法"), true);
    assert.equal(setup.text.includes("開共享房") || setup.text.includes("同步未開通"), true);
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
  } finally {
    await browser.close();
    await server.close();
  }
});

test("logged-in seating hides 設定 ID and default player names, then shows the seated name", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openSetup(page, server.url);
    await seedHomeLogin(page, { id: "HOME1", nickname: "阿東", payme: "https://payme.hsbc/homepay", photo: avatar });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 東"]');
    const before = await page.evaluate(() => ({
      text: document.body.innerText,
      startDisabled: document.querySelector(".dock button.btn-primary")?.disabled ?? null,
      nameInputs: document.querySelectorAll(".name-field input").length,
      playerNames: [...document.querySelectorAll(".seat-player")].map((el) => el.textContent),
      winds: [...document.querySelectorAll(".seat-wind")].map((el) => el.textContent),
      empties: [...document.querySelectorAll(".seat-empty")].map((el) => el.textContent),
    }));
    assert.equal(before.text.includes("設定 ID"), false);
    assert.equal(before.text.includes("玩家一"), false);
    assert.equal(before.text.includes("玩家二"), false);
    assert.equal(before.nameInputs, 0);
    assert.deepEqual(before.winds, ["東", "南", "西", "北"]);
    assert.deepEqual(before.playerNames, []);
    assert.deepEqual(before.empties, ["空位", "空位", "空位", "空位"]);
    assert.equal(before.startDisabled, true);
    assert.equal(before.text.includes("玩法"), true);
    assert.equal(before.text.includes("打幾大"), true);

    await page.click('button[aria-label="坐底 東"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 東"] .seat-player')?.textContent === "阿東");
    const after = await page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null");
      return {
        name: document.querySelector('button[aria-label="坐底 東"] .seat-player')?.textContent || "",
        photo: document.querySelector('button[aria-label="坐底 東"] img')?.getAttribute("src") || "",
        startDisabled: document.querySelector(".dock button.btn-primary")?.disabled ?? null,
        stored,
      };
    });
    assert.equal(after.name, "阿東");
    assert.equal(after.photo, avatar);
    assert.equal(after.startDisabled, true);
    assert.equal(after.stored.players[0], "阿東");
    assert.equal(after.stored.playerIds[0], "HOME1");
    assert.equal(after.stored.idLocked[0], true);
    assert.equal(after.stored.avatars[0], avatar);
    assert.equal(after.stored.payme[0], "https://payme.hsbc/homepay");
    assert.deepEqual(after.stored.players.slice(1), ["南", "西", "北"]);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("logged-in seat picker still shows saved seat photos", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openSetup(page, server.url);
    await seedHomeLogin(page, { id: "HOME1", nickname: "阿東", photo: avatar });
    await seedGame(page, blankSetup({
      avatars: [avatar, avatar, null, null],
    }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 東"]');
    const beforeSit = await page.evaluate(() => ({
      eastPhoto: document.querySelector('button[aria-label="坐底 東"] img')?.getAttribute("src") || "",
      southPhoto: document.querySelector('button[aria-label="坐底 南"] img')?.getAttribute("src") || "",
      westPhoto: document.querySelector('button[aria-label="坐底 西"] img')?.getAttribute("src") || "",
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
      homeButtons: [...document.querySelectorAll(".home-account-actions button")].map((button) => button.textContent.trim()),
    }));
    assert.equal(beforeSit.eastPhoto, avatar);
    assert.equal(beforeSit.southPhoto, avatar);
    assert.equal(beforeSit.westPhoto, "");
    assert.equal(beforeSit.stored.avatars[0], avatar);
    assert.equal(beforeSit.stored.avatars[1], avatar);
    assert.deepEqual(beforeSit.homeButtons, ["設定", "個人紀錄", "排名榜", "登出"]);

    await page.click('button[aria-label="坐底 東"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 東"] .seat-player')?.textContent === "阿東");
    const afterSit = await page.evaluate(() => ({
      eastPhoto: document.querySelector('button[aria-label="坐底 東"] img')?.getAttribute("src") || "",
      southPhoto: document.querySelector('button[aria-label="坐底 南"] img')?.getAttribute("src") || "",
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
    }));
    assert.equal(afterSit.eastPhoto, avatar);
    assert.equal(afterSit.southPhoto, avatar);
    assert.equal(afterSit.stored.avatars[0], avatar);
    assert.equal(afterSit.stored.avatars[1], avatar);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("logged-in start stays disabled until 4 seats are occupied", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openSetup(page, server.url);
    await seedHomeLogin(page, { id: "HOME1", nickname: "阿東" });
    await seedGame(page, blankSetup({
      players: ["東", "阿南", "阿西", "阿北"],
      playerIds: [null, "MING", "SAI", "BAK"],
      idLocked: [false, true, true, true],
    }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 東"]');
    assert.equal(await page.$eval(".dock button.btn-primary", (button) => button.disabled), true);
    await page.click('button[aria-label="坐底 東"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 東"] .seat-player')?.textContent === "阿東");
    await page.waitForFunction(() => document.querySelector(".dock button.btn-primary")?.disabled === false);
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.started, true);
    assert.deepEqual(stored.playerIds, ["HOME1", "MING", "SAI", "BAK"]);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("a seat taken by another ID cannot be taken, and a seated ID can move", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openSetup(page, server.url);
    await seedHomeLogin(page, { id: "HOME1", nickname: "阿東" });
    await seedGame(page, blankSetup({
      players: ["阿明", "南", "西", "北"],
      playerIds: ["MING", null, null, null],
      idLocked: [true, false, false, false],
    }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 東"]');
    assert.equal(await page.$eval('button[aria-label="坐底 東"] .seat-player', (el) => el.textContent), "阿明");
    await page.click('button[aria-label="坐底 東"]');
    await page.waitForFunction(() => document.body.innerText.includes("坐唔到"));
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds[0], "MING");
    assert.equal(stored.players[0], "阿明");

    await page.click('button[aria-label="坐底 南"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent === "阿東");
    await page.click('button[aria-label="坐底 西"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 西"] .seat-player')?.textContent === "阿東");
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds[1], null);
    assert.equal(stored.players[1], "南");
    assert.equal(stored.playerIds[2], "HOME1");
    assert.equal(stored.players[2], "阿東");
    assert.equal(stored.playerIds[0], "MING");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("homepage logout returns the classic setup screen and keeps the seated ID", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openSetup(page, server.url);
    await seedHomeLogin(page, { id: "HOME1", nickname: "阿東" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 南"]');
    await page.click('button[aria-label="坐底 南"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent === "阿東");
    await clickButton(page, "登出");
    await page.waitForFunction(() => document.body.innerText.includes("未登入 ID"));
    const setup = await page.evaluate(() => ({
      text: document.body.innerText,
      names: [...document.querySelectorAll("label.name-field input")].map((input) => input.value),
      startDisabled: document.querySelector(".dock button.btn-primary")?.disabled ?? null,
      seats: document.querySelectorAll("button[aria-label^='坐底 ']").length,
    }));
    assert.equal(setup.seats, 0);
    assert.equal(setup.text.includes("設定 ID"), true);
    assert.equal(setup.text.includes("玩家一"), true);
    assert.deepEqual(setup.names, ["東", "阿東", "西", "北"]);
    assert.equal(setup.text.includes("HOME1"), true);
    assert.equal(setup.startDisabled, false);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("shared room seating syncs to the other phone", { timeout: 120000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const hostContext = await browser.createBrowserContext();
    const guestContext = await browser.createBrowserContext();
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    for (const page of [host, guest]) {
      page.on("pageerror", (err) => {
        throw err;
      });
      await page.setViewport({ width: 390, height: 844 });
    }

    await openSetup(host, server.url);
    await clickButton(host, "開共享房");
    await host.waitForFunction(() => location.search.includes("room="));
    const code = await host.evaluate(() => new URLSearchParams(location.search).get("room"));
    await seedHomeLogin(host, { id: "HOST1", nickname: "主持" });
    await host.reload({ waitUntil: "domcontentloaded" });
    await host.waitForSelector('button[aria-label="坐底 東"]');
    await host.click('button[aria-label="坐底 東"]');
    await host.waitForFunction(() => document.querySelector('button[aria-label="坐底 東"] .seat-player')?.textContent === "主持");
    await host.waitForFunction(() => window.gwmjRoom.version >= 2, { timeout: 8000 });

    await guest.goto(`${server.url}/?room=${code}`, { waitUntil: "domcontentloaded" });
    await guest.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await seedHomeLogin(guest, { id: "GUEST1", nickname: "客人" });
    await guest.reload({ waitUntil: "domcontentloaded" });
    await guest.waitForSelector('button[aria-label="坐底 南"]');
    await guest.waitForFunction(() => document.querySelector('button[aria-label="坐底 東"] .seat-player')?.textContent === "主持", { timeout: 8000 });
    assert.equal(await guest.$eval(".dock button.btn-primary", (button) => button.disabled), true);
    await guest.click('button[aria-label="坐底 南"]');
    await guest.waitForFunction(() => document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent === "客人");
    await host.waitForFunction(() => document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent === "客人", { timeout: 8000 });
    assert.equal(await host.$eval(".dock button.btn-primary", (button) => button.disabled), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});
