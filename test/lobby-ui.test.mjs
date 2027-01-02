import assert from "node:assert/strict";
import test from "node:test";
import puppeteer from "puppeteer-core";
import { openDatabase, startApp } from "./support.mjs";

const chrome = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";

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

async function clickDialogButton(page, label) {
  await page.waitForFunction((text) => {
    const dialog = document.querySelector(".dialog");
    return Boolean(dialog && [...dialog.querySelectorAll("button")].some((button) => button.textContent.trim() === text));
  }, {}, label);
  const clicked = await page.evaluate((text) => {
    const dialog = document.querySelector(".dialog");
    const button = [...(dialog?.querySelectorAll("button") || [])].find((el) => el.textContent.trim() === text);
    if (!button) return false;
    button.click();
    return true;
  }, label);
  assert.equal(clicked, true, label);
}

async function openPage(browser, url) {
  const page = await browser.newPage();
  page.on("pageerror", (err) => {
    throw err;
  });
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
  return page;
}

async function startGuangdong(page) {
  await clickButton(page, "開始計分");
  await page.waitForFunction(() => document.body.innerText.includes("記一手"));
}

async function startMainland(page) {
  await clickButton(page, "大陸牌");
  await clickButton(page, "開始計分");
  await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
}

async function closeSheetIfOpen(page) {
  if (await page.$(".sheet")) await clickButton(page, "關閉");
}

async function recordSelfDraw(page) {
  await clickButton(page, "記一手");
  await page.waitForSelector(".sheet");
  await page.click('.sheet button[aria-label="東"]');
  await page.click('.sheet button[aria-label="自摸"]');
  await page.click('.sheet button[aria-label="3番"]');
  await clickButton(page, "確認入帳");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null")?.hands?.length === 1);
}

async function recordExposedKong(page) {
  await clickButton(page, "記一筆");
  await page.waitForSelector(".sheet");
  await page.click('.sheet button[aria-label="包槓"]');
  await page.click('.sheet button[aria-label="東"]');
  await page.click('.sheet button[aria-label="南 打出"]');
  await clickButton(page, "確認入帳");
  await page.waitForFunction(() => document.body.innerText.includes("東 包槓 · 南打出"));
}

function seatControls(page) {
  return page.evaluate(() => {
    const labels = [...document.querySelectorAll("button")].map((button) => button.textContent.trim());
    return {
      payme: labels.filter((label) => label === "加 PayMe" || label === "已加 PayMe"),
      ids: labels.filter((label) => label === "設定 ID" || label === "睇 ID"),
      paymeButtons: document.querySelectorAll('button[aria-label^="PayMe "]').length,
      idButtons: document.querySelectorAll('button[aria-label^="玩家 ID "]').length,
    };
  });
}

test("mainland record sheet, hand list, and lifetime records show 包槓", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await openPage(browser, server.url);
    await startMainland(page);
    await clickButton(page, "記一筆");
    await page.waitForSelector(".sheet");
    const sheetText = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(sheetText.includes("包槓"), true);
    assert.equal(sheetText.includes("明槓"), false);
    assert.equal(sheetText.includes("暗槓"), true);
    assert.equal(sheetText.includes("補槓"), true);
    await clickButton(page, "關閉");

    await recordExposedKong(page);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.hands[0].kongBy, "exposed");
    const history = await page.evaluate(() => document.body.innerText);
    assert.equal(history.includes("東 包槓 · 南打出"), true);
    assert.equal(history.includes("明槓"), false);

    await clickButton(page, "開房");
    await clickButton(page, "開共享房");
    await page.waitForFunction(() => location.search.includes("room="));
    await closeSheetIfOpen(page);
    await page.click('button[aria-label="玩家 ID 東"]');
    await page.waitForSelector('input[aria-label="玩家 ID 東"]');
    await page.$eval('input[aria-label="玩家 ID 東"]', (input) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "ALVIS");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.$eval('input[aria-label="PIN 東"]', (input) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, "1234");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 東"]')?.textContent.includes("睇 ID"));
    await clickButton(page, "結算");
    await clickButton(page, "今場打完");
    await clickDialogButton(page, "確認");
    await page.waitForFunction(() => document.body.innerText.includes("已儲存今場紀錄"));
    await clickButton(page, "關閉");
    await page.click('button[aria-label="玩家 ID 東"]');
    await clickButton(page, "個人紀錄");
    await page.waitForFunction(() => document.body.innerText.includes("累積 · ALVIS"));
    const mainlandText = await page.evaluate(() => document.querySelector('[aria-label="累積紀錄 ALVIS 大陸牌"]')?.innerText || "");
    assert.equal(mainlandText.includes("開槓收"), true);
    assert.equal(mainlandText.includes("包槓 1"), true);
    assert.equal(mainlandText.includes("明槓"), false);
    assert.equal(mainlandText.includes("暗槓 0"), true);
    assert.equal(mainlandText.includes("補槓 0"), true);
    assert.equal(mainlandText.includes("輸槓支出"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("今場打完 asks for confirmation, cancel does not save, confirm saves", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await openPage(browser, server.url);
    await startGuangdong(page);
    await recordSelfDraw(page);
    await clickButton(page, "結算");
    await clickButton(page, "今場打完");
    await page.waitForSelector(".dialog");
    const dialog = await page.evaluate(() => document.querySelector(".dialog")?.innerText || "");
    assert.equal(dialog.includes("今場打完"), true);
    assert.equal(dialog.includes("確認"), true);
    assert.equal(dialog.includes("取消"), true);
    await clickDialogButton(page, "取消");
    await page.waitForFunction(() => !document.querySelector(".dialog"));
    const cancelled = await page.evaluate(() => ({
      game: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
      records: JSON.parse(localStorage.getItem("gd-mahjong:records") || "[]"),
      savedText: document.body.innerText.includes("已儲存今場紀錄"),
    }));
    assert.equal(cancelled.game.sessionSaved, undefined);
    assert.equal(cancelled.game.hands.length, 1);
    assert.equal(cancelled.records.length, 0);
    assert.equal(cancelled.savedText, false);

    await clickButton(page, "今場打完");
    await clickDialogButton(page, "確認");
    await page.waitForFunction(() => document.body.innerText.includes("已儲存今場紀錄"));
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(saved.sessionSaved, true);
    assert.equal(saved.hands.length, 1);
    const locked = await page.evaluate(() => {
      const button = [...document.querySelectorAll(".sheet button")].find((el) => el.textContent.trim() === "今場打完");
      return Boolean(button && button.disabled);
    });
    assert.equal(locked, true);
    await clickButton(page, "今場打完");
    assert.equal(await page.$(".dialog"), null);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("dock puts 記一筆 and 記一手 above 流局, 結算, and 新開一場", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await openPage(browser, server.url);
    await startGuangdong(page);
    const guangdong = await page.evaluate(() => {
      const dock = document.querySelector(".dock");
      const buttons = [...dock.querySelectorAll("button")].map((button) => button.textContent.trim());
      const record = [...dock.querySelectorAll("button")].find((button) => button.textContent.trim() === "記一手");
      const row = dock.querySelector(".dock-row");
      return {
        buttons,
        recordAboveRow: record.getBoundingClientRect().bottom <= row.getBoundingClientRect().top + 1,
      };
    });
    assert.deepEqual(guangdong.buttons, ["記一手", "流局", "結算", "新開一場"]);
    assert.equal(guangdong.recordAboveRow, true);

    await clickButton(page, "新開一場");
    await clickDialogButton(page, "清晒重開");
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await startMainland(page);
    const mainland = await page.evaluate(() => {
      const dock = document.querySelector(".dock");
      const buttons = [...dock.querySelectorAll("button")].map((button) => button.textContent.trim());
      const record = [...dock.querySelectorAll("button")].find((button) => button.textContent.trim() === "記一筆");
      const row = dock.querySelector(".dock-row");
      return {
        buttons,
        recordAboveRow: record.getBoundingClientRect().bottom <= row.getBoundingClientRect().top + 1,
      };
    });
    assert.deepEqual(mainland.buttons, ["記一筆", "流局", "結算", "新開一場"]);
    assert.equal(mainland.recordAboveRow, true);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("lobby header shows 目前在大堂 and a shared room does not", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await openPage(browser, server.url);
    await startGuangdong(page);
    const lobby = await page.evaluate(() => {
      const header = document.querySelector(".header-top");
      const label = document.querySelector(".lobby-now");
      const stake = [...document.querySelectorAll(".header-btn")].find((button) => button.textContent.trim() === "打幾大");
      const room = [...document.querySelectorAll(".header-btn")].find((button) => button.textContent.trim() === "開房");
      const headerBox = header.getBoundingClientRect();
      const labelBox = label.getBoundingClientRect();
      return {
        text: document.body.innerText,
        label: label?.textContent.trim() || "",
        sameRow: Math.min(labelBox.bottom, stake.getBoundingClientRect().bottom) - Math.max(labelBox.top, stake.getBoundingClientRect().top) > 8,
        nearButtons: labelBox.right <= room.getBoundingClientRect().left + 1,
        fits: labelBox.right <= headerBox.right + 1 && labelBox.left >= headerBox.left - 1,
        overflow: header.scrollWidth > header.clientWidth + 1,
      };
    });
    assert.equal(lobby.label, "目前在大堂");
    assert.equal(lobby.text.includes("目前在大堂"), true);
    assert.equal(lobby.sameRow, true);
    assert.equal(lobby.fits, true);
    assert.equal(lobby.overflow, false);

    await page.setViewport({ width: 320, height: 844 });
    const narrow = await page.evaluate(() => {
      const header = document.querySelector(".header-top");
      const label = document.querySelector(".lobby-now");
      return {
        label: label?.textContent.trim() || "",
        overflow: header.scrollWidth > header.clientWidth + 1,
        fits: label.getBoundingClientRect().right <= header.getBoundingClientRect().right + 1,
      };
    });
    assert.equal(narrow.label, "目前在大堂");
    assert.equal(narrow.overflow, false);
    assert.equal(narrow.fits, true);

    await page.setViewport({ width: 390, height: 844 });
    await clickButton(page, "開房");
    await clickButton(page, "開共享房");
    await page.waitForFunction(() => location.search.includes("room="));
    await closeSheetIfOpen(page);
    const room = await page.evaluate(() => ({
      text: document.body.innerText,
      label: document.querySelector(".lobby-now")?.textContent.trim() || "",
      chip: document.querySelector(".table-chip")?.textContent || "",
      roomButton: [...document.querySelectorAll(".header-btn")].some((button) => button.textContent.trim() === "房號"),
    }));
    assert.equal(room.label, "");
    assert.equal(room.text.includes("目前在大堂"), false);
    assert.equal(room.chip.includes("房 "), true);
    assert.equal(room.roomButton, true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("lobby seats hide PayMe and ID controls, shared rooms keep them", { timeout: 120000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await openPage(browser, server.url);
    const setupLobby = await seatControls(page);
    assert.deepEqual(setupLobby.payme, []);
    assert.deepEqual(setupLobby.ids, []);
    assert.equal(setupLobby.paymeButtons, 0);
    assert.equal(setupLobby.idButtons, 0);
    assert.equal((await page.evaluate(() => document.body.innerText)).includes("設定 ID"), false);

    await startGuangdong(page);
    const gameLobby = await seatControls(page);
    assert.deepEqual(gameLobby.payme, []);
    assert.deepEqual(gameLobby.ids, []);
    assert.equal(gameLobby.paymeButtons, 0);
    assert.equal(gameLobby.idButtons, 0);

    await clickButton(page, "開房");
    await clickButton(page, "開共享房");
    await page.waitForFunction(() => location.search.includes("room="));
    const code = await page.evaluate(() => new URLSearchParams(location.search).get("room"));
    await closeSheetIfOpen(page);
    const gameRoom = await seatControls(page);
    assert.equal(gameRoom.payme.includes("加 PayMe"), true);
    assert.equal(gameRoom.ids.includes("設定 ID"), true);
    assert.equal(gameRoom.paymeButtons, 4);
    assert.equal(gameRoom.idButtons, 4);

    await clickButton(page, "新開一場");
    await clickDialogButton(page, "清晒重開");
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await page.goto(`${server.url}/?room=${code}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const setupRoom = await seatControls(page);
    assert.equal(setupRoom.ids.includes("設定 ID"), true);
    assert.equal(setupRoom.idButtons, 4);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});
