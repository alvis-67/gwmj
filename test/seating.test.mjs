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

test("not-logged-in setup still shows names and can start without 設定 ID", { timeout: 90000 }, async () => {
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
    assert.equal(setup.text.includes("設定 ID"), false);
    assert.equal(setup.text.includes("加 PayMe"), false);
    assert.equal(setup.text.includes("已加 PayMe"), false);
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
        photo: document.querySelector('.seat-pick.is-self img')?.getAttribute("src") || "",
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

async function takeLoggedInPhoto(page, name) {
  await page.waitForFunction((player) => {
    return [...document.querySelectorAll("button")].some((button) => {
      const label = button.getAttribute("aria-label") || "";
      return label === `影相 ${player}` || label === `重影 ${player}`;
    });
  }, {}, name);
  await page.evaluate((player) => {
    const button = [...document.querySelectorAll("button")].find((el) => {
      const label = el.getAttribute("aria-label") || "";
      return label === `影相 ${player}` || label === `重影 ${player}`;
    });
    button.click();
  }, name);
  await page.waitForFunction(() => document.body.innerText.includes("影低") || document.body.innerText.includes("由相簿揀"), { timeout: 15000 });
  const live = await page.evaluate(() => document.body.innerText.includes("影低"));
  if (live) {
    await clickButton(page, "影低");
  } else {
    await page.waitForSelector("input[data-avatar-file]", { visible: false });
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 48;
      canvas.height = 48;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#c0392b";
      ctx.fillRect(0, 0, 48, 48);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
      const file = new File([blob], "face.jpg", { type: "image/jpeg" });
      const input = document.querySelector("input[data-avatar-file]");
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  await page.waitForFunction((player) => {
    return [...document.querySelectorAll("img")].some((img) => img.alt === `${player} 頭像`);
  }, {}, name);
}

test("logged-in pre-start screen still offers 影相 and saves the photo", { timeout: 90000 }, async () => {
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
      avatars: [avatar, avatar, null, null],
    }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 東"]');
    const beforeSit = await page.evaluate(() => ({
      photoButtons: [...document.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")).filter((label) => label && (label.startsWith("影相 ") || label.startsWith("重影 "))),
      eastPhoto: document.querySelector('button[aria-label="坐底 東"] img')?.getAttribute("src") || "",
      southPhoto: document.querySelector('button[aria-label="坐底 南"] img')?.getAttribute("src") || "",
      empties: [...document.querySelectorAll(".seat-empty")].map((el) => el.textContent),
      homeButtons: [...document.querySelectorAll(".home-account-actions button")].map((button) => button.textContent.trim()),
      hasSetId: document.body.innerText.includes("設定 ID"),
    }));
    assert.equal(beforeSit.photoButtons.some((label) => label === "影相 阿東"), true);
    assert.equal(beforeSit.eastPhoto, "");
    assert.equal(beforeSit.southPhoto, "");
    assert.deepEqual(beforeSit.empties, ["空位", "空位", "空位", "空位"]);
    assert.deepEqual(beforeSit.homeButtons, ["設定", "個人紀錄", "排名榜", "登出"]);
    assert.equal(beforeSit.hasSetId, false);

    await takeLoggedInPhoto(page, "阿東");
    const afterPhoto = await page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null");
      const profile = JSON.parse(localStorage.getItem("gd-mahjong:player-profiles") || "null");
      return {
        homePhoto: document.querySelector('.seat-home-photo img')?.getAttribute("src") || "",
        eastPhoto: document.querySelector('button[aria-label="坐底 東"] img')?.getAttribute("src") || "",
        photoCount: document.querySelectorAll("img[alt$='頭像']").length,
        profilePhoto: profile?.HOME1?.avatar || "",
        storedAvatars: stored?.avatars || null,
      };
    });
    assert.equal(Boolean(afterPhoto.homePhoto), true);
    assert.equal(afterPhoto.eastPhoto, "");
    assert.equal(afterPhoto.photoCount, 1);
    assert.equal(afterPhoto.profilePhoto, afterPhoto.homePhoto);
    assert.equal(afterPhoto.storedAvatars?.[0] || null, avatar);

    await page.click('button[aria-label="坐底 東"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 東"] .seat-player')?.textContent === "阿東");
    const afterSit = await page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null");
      return {
        eastPhoto: document.querySelector('.seat-pick.is-self img')?.getAttribute("src") || "",
        southPhoto: document.querySelector('button[aria-label="坐底 南"] img')?.getAttribute("src") || "",
        photoCount: document.querySelectorAll("img[alt$='頭像']").length,
        homePhotoControls: document.querySelectorAll(".seat-home-photo").length,
        photoButtons: [...document.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")).filter((label) => label && (label.startsWith("影相 ") || label.startsWith("重影 "))),
        stored,
      };
    });
    assert.equal(afterSit.eastPhoto, afterPhoto.homePhoto);
    assert.equal(afterSit.southPhoto, "");
    assert.equal(afterSit.photoCount, 1);
    assert.equal(afterSit.homePhotoControls, 0);
    assert.deepEqual(afterSit.photoButtons, ["重影 阿東"]);
    assert.equal(afterSit.stored.avatars[0], afterPhoto.homePhoto);
    assert.equal(afterSit.stored.playerIds[0], "HOME1");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("logged-in sit shows the ID saved photo and cannot change another seated player's photo", { timeout: 90000 }, async () => {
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
      players: ["東", "阿南", "西", "北"],
      playerIds: [null, "MING", null, null],
      idLocked: [false, true, false, false],
      avatars: [null, avatar, null, null],
    }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 南"]');
    const before = await page.evaluate(() => ({
      southPhoto: document.querySelector('button[aria-label="坐底 南"] img')?.getAttribute("src") || "",
      southButtons: [...document.querySelectorAll('button[aria-label="坐底 南"]')].length,
      photoButtons: [...document.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")).filter((label) => label && (label.startsWith("影相 ") || label.startsWith("重影 "))),
    }));
    assert.equal(before.southPhoto, avatar);
    assert.equal(before.photoButtons.includes("重影 阿南"), false);
    assert.equal(before.photoButtons.includes("影相 阿南"), false);

    await page.click('button[aria-label="坐底 東"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 東"] .seat-player')?.textContent === "阿東");
    const after = await page.evaluate(() => ({
      eastPhoto: document.querySelector('.seat-pick.is-self img')?.getAttribute("src") || "",
      southPhoto: document.querySelector('button[aria-label="坐底 南"] img')?.getAttribute("src") || "",
      photoCount: document.querySelectorAll("img[alt$='頭像']").length,
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
    }));
    assert.equal(after.eastPhoto, avatar);
    assert.equal(after.photoCount, 2);
    assert.equal(after.southPhoto, avatar);
    assert.equal(after.stored.avatars[0], avatar);
    assert.equal(after.stored.avatars[1], avatar);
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

test("lobby homepage logout clears the seated user from that seat", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openSetup(page, server.url);
    await seedHomeLogin(page, { id: "HOME1", nickname: "阿南", payme: "https://payme.hsbc/homepay", photo: avatar });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 南"]');
    await page.click('button[aria-label="坐底 南"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent === "阿南");
    await clickButton(page, "登出");
    await page.waitForFunction(() => document.body.innerText.includes("未登入 ID"));
    const setup = await page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null");
      const profile = JSON.parse(localStorage.getItem("gd-mahjong:player-profiles") || "{}").HOME1;
      return {
        text: document.body.innerText,
        names: [...document.querySelectorAll("label.name-field input")].map((input) => input.value),
        idButtons: [...document.querySelectorAll("button")].map((button) => button.textContent.trim()).filter((label) => label === "HOME1" || label === "設定 ID" || label === "睇 ID"),
        photos: [...document.querySelectorAll("img[alt$='頭像']")].map((img) => img.alt),
        startDisabled: document.querySelector(".dock button.btn-primary")?.disabled ?? null,
        seats: document.querySelectorAll("button[aria-label^='坐底 ']").length,
        stored,
        profile,
        homeId: localStorage.getItem("gd-mahjong:home-id"),
      };
    });
    assert.equal(setup.seats, 0);
    assert.equal(setup.text.includes("設定 ID"), false);
    assert.equal(setup.text.includes("加 PayMe"), false);
    assert.equal(setup.text.includes("玩家一"), true);
    assert.deepEqual(setup.names, ["東", "南", "西", "北"]);
    assert.equal(setup.text.includes("阿南"), false);
    assert.equal(setup.text.includes("HOME1"), false);
    assert.deepEqual(setup.idButtons, []);
    assert.deepEqual(setup.photos, []);
    assert.equal(setup.startDisabled, false);
    assert.equal(setup.homeId, null);
    assert.deepEqual(setup.stored.players, ["東", "南", "西", "北"]);
    assert.equal(setup.stored.playerIds?.[1] || null, null);
    assert.equal(setup.stored.idLocked?.[1] || false, false);
    assert.equal(setup.stored.avatars?.[1] || null, null);
    assert.equal(setup.stored.payme?.[1] || null, null);
    assert.equal(setup.profile.nickname, "阿南");
    assert.equal(setup.profile.avatar, avatar);
    assert.equal(setup.profile.payme, "https://payme.hsbc/homepay");
    assert.equal(setup.profile.pinSalt, "seat");
    assert.equal(setup.profile.pinHash, "seat");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("lobby homepage logout leaves other seated players in place", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await openSetup(page, server.url);
    await seedHomeLogin(page, { id: "HOME1", nickname: "阿南", photo: avatar });
    await seedGame(page, blankSetup({
      players: ["阿明", "南", "西", "北"],
      playerIds: ["MING", null, null, null],
      idLocked: [true, false, false, false],
      avatars: [avatar, null, null, null],
    }));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('button[aria-label="坐底 南"]');
    await page.click('button[aria-label="坐底 南"]');
    await page.waitForFunction(() => document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent === "阿南");
    await clickButton(page, "登出");
    await page.waitForFunction(() => document.body.innerText.includes("未登入 ID"));
    const setup = await page.evaluate(() => ({
      names: [...document.querySelectorAll("label.name-field input")].map((input) => input.value),
      idButtons: [...document.querySelectorAll("button")].map((button) => button.getAttribute("aria-label") || button.textContent.trim()),
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
    }));
    assert.deepEqual(setup.names, ["阿明", "南", "西", "北"]);
    assert.equal(setup.idButtons.includes("玩家 ID 阿明"), false);
    assert.equal(setup.idButtons.some((label) => label === "設定 ID" || label === "睇 ID" || label === "加 PayMe" || label === "已加 PayMe"), false);
    assert.equal(setup.stored.players[0], "阿明");
    assert.equal(setup.stored.playerIds[0], "MING");
    assert.equal(setup.stored.idLocked[0], true);
    assert.equal(setup.stored.avatars[0], avatar);
    assert.equal(setup.stored.players[1], "南");
    assert.equal(setup.stored.playerIds?.[1] || null, null);
    assert.equal(setup.stored.avatars?.[1] || null, null);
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

test("shared room homepage logout keeps seated players", { timeout: 120000 }, async () => {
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
    await seedHomeLogin(host, { id: "HOST1", nickname: "主持", photo: avatar });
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
    await guest.click('button[aria-label="坐底 南"]');
    await guest.waitForFunction(() => document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent === "客人");
    await host.waitForFunction(() => document.querySelector('button[aria-label="坐底 南"] .seat-player')?.textContent === "客人", { timeout: 8000 });

    await clickButton(host, "登出");
    await host.waitForFunction(() => document.body.innerText.includes("未登入 ID"));
    const after = await host.evaluate(() => ({
      names: [...document.querySelectorAll("label.name-field input")].map((input) => input.value),
      text: document.body.innerText,
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
      room: window.gwmjRoom.code,
    }));
    assert.equal(after.room, code);
    assert.deepEqual(after.names, ["主持", "客人", "西", "北"]);
    assert.equal(after.text.includes("HOST1"), true);
    assert.equal(after.text.includes("GUEST1"), true);
    assert.equal(after.stored.playerIds[0], "HOST1");
    assert.equal(after.stored.playerIds[1], "GUEST1");
    assert.equal(after.stored.players[0], "主持");
    assert.equal(after.stored.players[1], "客人");
    await guest.waitForFunction(() => document.querySelector('button[aria-label="坐底 東"] .seat-player')?.textContent === "主持", { timeout: 8000 });
    assert.equal(await guest.$eval('button[aria-label="坐底 南"] .seat-player', (el) => el.textContent), "客人");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});
