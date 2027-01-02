import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { canonicalGame } from "../lib/game-state.mjs";
import { finishedGameSummary } from "../lib/stats.mjs";
import { openDatabase, startApp } from "./support.mjs";

const room8469 = JSON.parse(fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "room-8469.json"),
  "utf8",
));

const chrome = process.env.CHROME_PATH || "/usr/local/bin/google-chrome";

async function launch() {
  return puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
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

async function confirmFinishSession(page) {
  await clickButton(page, "今場打完");
  await clickDialogButton(page, "確認");
}

async function enterSharedRoom(page) {
  const already = await page.evaluate(() => window.gwmjRoom && window.gwmjRoom.code);
  if (already) return already;
  const inGame = await page.evaluate(() => {
    const labels = [...document.querySelectorAll("button")].map((button) => button.textContent.trim());
    return labels.includes("記一手") || labels.includes("記一筆");
  });
  if (inGame) {
    await clickButton(page, "開房");
    await page.waitForSelector(".sheet");
    await clickButton(page, "開共享房");
  } else {
    await clickButton(page, "開共享房");
  }
  await page.waitForFunction(() => Boolean(window.gwmjRoom && window.gwmjRoom.code) && location.search.includes("room="));
  const sheetOpen = await page.$(".sheet");
  if (sheetOpen) await clickButton(page, "關閉");
  return page.evaluate(() => window.gwmjRoom.code);
}

async function confirmSeatReplace(page) {
  await page.waitForFunction(() => document.body.innerText.includes("係咪要取代？"));
  const clicked = await page.evaluate(() => {
    const dialog = document.querySelector(".dialog");
    const button = [...(dialog?.querySelectorAll("button") || [])].find((el) => el.textContent.trim() === "取代");
    if (!button) return false;
    button.click();
    return true;
  });
  assert.equal(clicked, true, "取代");
}

async function cancelSeatReplace(page) {
  await page.waitForFunction(() => document.body.innerText.includes("係咪要取代？"));
  const clicked = await page.evaluate(() => {
    const dialog = document.querySelector(".dialog");
    const button = [...(dialog?.querySelectorAll("button") || [])].find((el) => el.textContent.trim() === "取消");
    if (!button) return false;
    button.click();
    return true;
  });
  assert.equal(clicked, true, "取消");
}

async function confirmSeatReplaceIfAsked(page) {
  const asked = await page.evaluate(() => document.body.innerText.includes("係咪要取代？"));
  if (asked) await confirmSeatReplace(page);
}

async function recordSelfDraw(page, name, fan) {
  await clickButton(page, "記一手");
  await page.waitForSelector(".sheet");
  await page.click(`.sheet button[aria-label="${name}"]`);
  await page.click('.sheet button[aria-label="自摸"]');
  await page.click(`.sheet button[aria-label="${fan}番"]`);
  await clickButton(page, "確認入帳");
}

async function clickSheetChoice(page, legend, label) {
  const clicked = await page.evaluate((group, text) => {
    const fieldset = [...document.querySelectorAll(".sheet fieldset")].find((el) => el.querySelector("legend")?.textContent === group);
    const button = [...(fieldset?.querySelectorAll("button") || [])].find((el) => el.getAttribute("aria-label") === text);
    if (!button) return false;
    button.click();
    return true;
  }, legend, label);
  assert.equal(clicked, true, `${legend} ${label}`);
}

async function recordGuangdongWin(page, { winner, winBy, discarder, fan }) {
  await clickButton(page, "記一手");
  await page.waitForSelector(".sheet");
  await clickSheetChoice(page, "邊個食糊", winner);
  await clickSheetChoice(page, "點贏", winBy);
  if (discarder) await clickSheetChoice(page, "邊個出銃", discarder);
  await clickSheetChoice(page, "幾多番", `${fan}番`);
  await clickButton(page, "確認入帳");
}

async function recordMainland(page, kind, player, extra) {
  await clickButton(page, "記一筆");
  await page.waitForSelector(".sheet");
  await page.click(`.sheet button[aria-label="${kind}"]`);
  await page.click(`.sheet button[aria-label="${player}"]`);
  if (extra) {
    const discardLabel = kind === "包槓" ? `${extra} 打出` : kind === "包自摸" ? `${extra} 包自摸` : `${extra} 出銃`;
    await page.click(`.sheet button[aria-label="${discardLabel}"]`);
  }
  await clickButton(page, "確認入帳");
}

async function recordMainlandDiscard(page, winners, discarder) {
  await clickButton(page, "記一筆");
  await page.waitForSelector(".sheet");
  await page.click('.sheet button[aria-label="出銃"]');
  for (const winner of winners) {
    await page.click(`.sheet button[aria-label="${winner}"]`);
  }
  await page.click(`.sheet button[aria-label="${discarder} 出銃"]`);
  await clickButton(page, "確認入帳");
}

test("local mode still scores when sync is unavailable", async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("同步未開通"));
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const setupText = await page.evaluate(() => document.body.innerText);
    assert.equal(setupText.includes("打幾大"), true);
    assert.equal(setupText.includes("台面"), false);
    for (const stake of ["10番 1024", "10番 512", "10番 256", "10番 128"]) {
      assert.equal(setupText.includes(stake), true, stake);
    }
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    const gameText = await page.evaluate(() => document.body.innerText);
    assert.equal(gameText.includes("打幾大"), true);
    assert.equal(gameText.includes("台面"), false);
    await recordSelfDraw(page, "東", "3");
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸 3番"));
    await page.waitForFunction(() => document.body.innerText.includes("+$24"));
  } finally {
    await browser.close();
    await server.close();
  }
});

test("Guangdong 包自摸 charges one player three self-draw portions", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await clickButton(page, "記一手");
    await page.waitForSelector(".sheet");
    const sheetText = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(sheetText.includes("包自摸"), true);
    assert.equal(sheetText.includes("自摸"), true);
    assert.equal(sheetText.includes("出銃"), true);
    await clickButton(page, "關閉");

    await recordGuangdongWin(page, { winner: "東", winBy: "包自摸", discarder: "南", fan: "3" });
    await page.waitForFunction(() => document.body.innerText.includes("東 食糊 3番 · 南包自摸"));
    await page.waitForFunction(() => document.body.innerText.includes("+$24"));
    let text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("−$24"), true);
    assert.equal(text.includes("+$24"), true);

    await clickButton(page, "即時賽果");
    await page.waitForFunction(() => document.body.innerText.includes("即時賽果"));
    const live = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".live-card")];
      return cards.map((card) => ({
        name: card.querySelector(".live-name")?.textContent,
        receive: card.classList.contains("is-receive"),
        pay: card.classList.contains("is-pay"),
        color: getComputedStyle(card.querySelector(".live-balance")).color,
        text: card.innerText,
      }));
    });
    assert.equal(live[0].receive, true);
    assert.equal(live[0].color, "rgb(26, 79, 139)");
    assert.equal(live[0].text.includes("+$24"), true);
    assert.equal(live[1].pay, true);
    assert.equal(live[1].color, "rgb(157, 28, 28)");
    assert.equal(live[1].text.includes("−$24"), true);
    assert.equal(live[2].text.includes("$0"), true);
    await clickButton(page, "返去計分");

    await clickButton(page, "結算");
    await page.waitForFunction(() => document.body.innerText.includes("建議過數"));
    const settle = await page.evaluate(() => {
      const rows = [...document.querySelectorAll(".settle-list li")];
      return rows.map((row) => ({
        text: row.innerText,
        receive: row.classList.contains("is-receive"),
        pay: row.classList.contains("is-pay"),
        color: getComputedStyle(row).color,
      }));
    });
    assert.equal(settle[0].receive, true);
    assert.equal(settle[0].color, "rgb(26, 79, 139)");
    assert.equal(settle[1].pay, true);
    assert.equal(settle[1].color, "rgb(157, 28, 28)");
    await clickButton(page, "關閉");

    await clickButton(page, "撤銷上一手");
    await page.waitForFunction(() => document.body.innerText.includes("已撤銷上一手"));
    text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("東 食糊 3番 · 南包自摸"), false);
    await clickButton(page, "還原");
    await page.waitForFunction(() => document.body.innerText.includes("東 食糊 3番 · 南包自摸"));

    await page.click('button[aria-label="改正 東 食糊 3番 · 南包自摸"]');
    await page.waitForSelector(".sheet");
    await clickSheetChoice(page, "幾多番", "4番");
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => document.body.innerText.includes("東 食糊 4番 · 南包自摸"));
    await page.waitForFunction(() => document.body.innerText.includes("+$48"));

    await recordGuangdongWin(page, { winner: "西", winBy: "出銃", discarder: "北", fan: "3" });
    await page.waitForFunction(() => document.body.innerText.includes("西 食糊 3番 · 北出銃"));
    await page.waitForFunction(() => document.body.innerText.includes("+$16"));

    await recordGuangdongWin(page, { winner: "東", winBy: "自摸", fan: "3" });
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸 3番"));

    await page.click('button[aria-label="換人 南"]');
    await page.waitForSelector('input[aria-label="新玩家名"]');
    await page.type('input[aria-label="新玩家名"]', "阿明");
    await page.evaluate(() => {
      const form = document.querySelector(".rename-form");
      const button = [...(form?.querySelectorAll("button") || [])].find((el) => el.textContent.trim() === "換人");
      button?.click();
    });
    await page.waitForFunction(() => document.body.innerText.includes("阿明"));
    text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("南（南位已換出）") || text.includes("南"), true);
    assert.equal(text.includes("東 食糊 4番 · 南包自摸"), true);

    await page.click('button[aria-label="刪除 西 食糊 3番 · 北出銃"]');
    await page.waitForSelector(".dialog");
    await page.evaluate(() => {
      const dialog = document.querySelector(".dialog");
      const button = [...(dialog?.querySelectorAll("button") || [])].find((el) => el.textContent.trim() === "刪除");
      button?.click();
    });
    await page.waitForFunction(() => !document.body.innerText.includes("西 食糊 3番 · 北出銃"));
    text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("東 食糊 4番 · 南包自摸"), true);
    assert.equal(text.includes("東 自摸 3番"), true);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("Guangdong caps still apply to 包自摸 and 10番封頂 keeps 9番", async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await recordGuangdongWin(page, { winner: "東", winBy: "包自摸", discarder: "南", fan: "9" });
    await page.waitForFunction(() => document.body.innerText.includes("東 食糊 9番（封頂計 8番） · 南包自摸"));
    await page.waitForFunction(() => document.body.innerText.includes("+$192"));

    await clickButton(page, "打幾大");
    await clickButton(page, "10番封頂");
    await clickButton(page, "改並重計");
    await page.waitForFunction(() => document.body.innerText.includes("東 食糊 9番 · 南包自摸"));
    await page.waitForFunction(() => document.body.innerText.includes("+$288"));
  } finally {
    await browser.close();
    await server.close();
  }
});

test("new mainland 10/20 包自摸 charges one player $60", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await clickButton(page, "記一筆");
    await page.waitForSelector(".sheet");
    const sheetText = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(sheetText.includes("包自摸"), true);
    assert.equal(sheetText.includes("自摸"), true);
    assert.equal(sheetText.includes("出銃"), true);
    await clickButton(page, "關閉");

    await recordMainland(page, "包自摸", "東", "南");
    await page.waitForFunction(() => document.body.innerText.includes("東 食糊 · 南包自摸"));
    await page.waitForFunction(() => document.body.innerText.includes("+$60"));
    const text = await page.evaluate(() => document.body.innerText);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(text.includes("−$60"), true);
    assert.equal(text.includes("+$60"), true);
    assert.equal(stored.hands[0].winBy, "bao-self-draw");
    assert.equal(stored.hands[0].discarderId, 1);
    assert.equal(stored.hands[0].scoreVersion, 3);

    await clickButton(page, "結算");
    await page.waitForFunction(() => document.body.innerText.includes("建議過數"));
    const settle = await page.evaluate(() => document.body.innerText);
    assert.equal(settle.includes("+$60"), true);
    assert.equal(settle.includes("−$60"), true);
    await clickButton(page, "關閉");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("new mainland 20/40 包自摸 charges one player $120", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "20/40");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await recordMainland(page, "包自摸", "西", "北");
    await page.waitForFunction(() => document.body.innerText.includes("西 食糊 · 北包自摸"));
    await page.waitForFunction(() => document.body.innerText.includes("+$120"));
    const text = await page.evaluate(() => document.body.innerText);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(text.includes("−$120"), true);
    assert.equal(stored.hands[0].winBy, "bao-self-draw");
    assert.equal(stored.hands[0].scoreVersion, 3);
    assert.equal(stored.stakeId, "20-40");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("mainland 雙響 and 三響 can be recorded, corrected, and deleted", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));

    await clickButton(page, "記一筆");
    await page.waitForSelector(".sheet");
    await page.click('.sheet button[aria-label="出銃"]');
    await page.click('.sheet button[aria-label="東"]');
    await page.click('.sheet button[aria-label="西"]');
    await page.waitForFunction(() => document.querySelector(".sheet")?.innerText.includes("雙響"));
    await page.click('.sheet button[aria-label="南 出銃"]');
    const preview = await page.evaluate(() => document.querySelector(".preview")?.innerText || "");
    assert.equal(preview.includes("東、西 食糊 · 南出銃 · 雙響"), true);
    assert.equal(preview.includes("南 畀 $40"), true);
    assert.equal(preview.includes("北 唔使畀"), true);
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => document.body.innerText.includes("東、西 食糊 · 南出銃 · 雙響"));
    let text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("+$20"), true);
    assert.equal(text.includes("−$40"), true);
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.deepEqual(stored.hands[0].winnerIds, [0, 2]);
    assert.equal(stored.hands[0].discarderId, 1);

    await clickButton(page, "結算");
    await page.waitForFunction(() => document.body.innerText.includes("建議過數"));
    const settle = await page.evaluate(() => document.body.innerText);
    assert.equal(settle.includes("+$20"), true);
    assert.equal(settle.includes("−$40"), true);
    await clickButton(page, "關閉");

    await page.click('button[aria-label="改正 東、西 食糊 · 南出銃 · 雙響"]');
    await page.waitForSelector(".sheet");
    await page.click('.sheet button[aria-label="北"]');
    await page.waitForFunction(() => document.querySelector(".sheet")?.innerText.includes("三響"));
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => document.body.innerText.includes("東、西、北 食糊 · 南出銃 · 三響"));
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.deepEqual(stored.hands[0].winnerIds, [0, 2, 3]);
    text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("−$60"), true);

    await page.click('button[aria-label="刪除 東、西、北 食糊 · 南出銃 · 三響"]');
    await clickDialogButton(page, "刪除");
    await page.waitForFunction(() => document.body.innerText.includes("未有交易。"));
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(stored.hands.length, 0);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("new mainland 20/40 雙響 charges the discarder $80", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "20/40");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await recordMainlandDiscard(page, ["東", "西"], "南");
    await page.waitForFunction(() => document.body.innerText.includes("東、西 食糊 · 南出銃 · 雙響"));
    const text = await page.evaluate(() => document.body.innerText);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(text.includes("+$40"), true);
    assert.equal(text.includes("−$80"), true);
    assert.deepEqual(stored.hands[0].winnerIds, [0, 2]);
    assert.equal(stored.hands[0].scoreVersion, 3);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("two phones share a mainland 雙響", { timeout: 90000 }, async () => {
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
    await host.goto(server.url, { waitUntil: "domcontentloaded" });
    await host.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(host, "大陸牌");
    await clickButton(host, "開共享房");
    await host.waitForFunction(() => location.search.includes("room="));
    const code = await host.evaluate(() => new URLSearchParams(location.search).get("room"));
    await guest.goto(server.url, { waitUntil: "domcontentloaded" });
    await guest.waitForSelector('input[aria-label="房號"]');
    await guest.click('input[aria-label="房號"]');
    await guest.type('input[aria-label="房號"]', code);
    await clickButton(guest, "入房");
    await guest.waitForFunction(() => location.search.includes("room="), { timeout: 8000 });
    await clickButton(host, "開始計分");
    await host.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await guest.waitForFunction(() => document.body.innerText.includes("記一筆"), { timeout: 8000 });
    await recordMainlandDiscard(host, ["東", "西"], "南");
    await host.waitForFunction(() => document.body.innerText.includes("東、西 食糊 · 南出銃 · 雙響"));
    await guest.waitForFunction(() => document.body.innerText.includes("東、西 食糊 · 南出銃 · 雙響"), { timeout: 8000 });
    await guest.waitForFunction(() => document.body.innerText.includes("−$40"), { timeout: 8000 });
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("saved Guangdong game without a mode field still scores as before", async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await page.evaluate(() => {
      localStorage.setItem("gd-mahjong:v1", JSON.stringify({
        version: 1,
        players: ["東", "南", "西", "北"],
        cap: 8,
        stakeId: "256",
        started: true,
        hands: [
          { id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 3 },
        ],
        substitutions: [],
      }));
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸 3番"));
    await page.waitForFunction(() => document.body.innerText.includes("+$24"));
    const text = await page.evaluate(() => document.body.innerText);
    assert.equal(await page.$eval("img.site-banner", (img) => img.getAttribute("alt")), "GW 麻雀計分器");
    assert.equal(await page.title(), "GW 麻雀計分器");
    assert.equal(text.includes("記一手"), true);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("mainland mode records a kong immediately and a self-draw", async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await page.waitForFunction(() => document.body.innerText.includes("打幾大"));
    const setupText = await page.evaluate(() => document.body.innerText);
    assert.equal(await page.$eval("img.site-banner", (img) => img.getAttribute("alt")), "GW 麻雀計分器");
    assert.equal(setupText.includes("打幾大"), true);
    assert.equal(setupText.includes("10/20"), true);
    assert.equal(setupText.includes("20/40"), true);
    assert.equal(setupText.includes("封頂"), false);
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await recordMainland(page, "暗槓", "東");
    await page.waitForFunction(() => document.body.innerText.includes("東 暗槓"));
    await page.waitForFunction(() => document.body.innerText.includes("+$60"));
    await recordMainland(page, "自摸", "南");
    await page.waitForFunction(() => document.body.innerText.includes("南 自摸"));
    const gameText = await page.evaluate(() => document.body.innerText);
    assert.equal(gameText.includes("+$60"), true);
    assert.equal(gameText.includes("幾多番"), false);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("two phones share a hand and a stale write asks for refresh", { timeout: 90000 }, async () => {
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
    await host.goto(server.url, { waitUntil: "domcontentloaded" });
    await host.waitForSelector('input[aria-label="房號"]');
    await host.click('input[aria-label="房號"]');
    await host.type('input[aria-label="房號"]', "ZZZZZZ");
    await clickButton(host, "入房");
    await host.waitForFunction(() => document.body.innerText.includes("冇呢個房號"));

    await clickButton(host, "開共享房");
    await host.waitForFunction(() => location.search.includes("room="));
    const code = await host.evaluate(() => new URLSearchParams(location.search).get("room"));
    assert.match(code, /^[0-9]{4}$/);
    await host.waitForFunction((room) => document.body.innerText.includes(room), {}, code);
    await host.waitForFunction((room) => {
      const panel = document.querySelector(".room-panel");
      const text = panel ? panel.innerText : "";
      return text.includes(room) && !text.includes("另外三位開同一個網站") && !text.includes("?room=");
    }, {}, code);
    await host.waitForFunction(() => window.gwmjRoom.version === 1);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    assert.equal(await host.evaluate(() => window.gwmjRoom.version), 1);

    await guest.goto(server.url, { waitUntil: "domcontentloaded" });
    await guest.waitForSelector('input[aria-label="房號"]');
    await guest.click('input[aria-label="房號"]');
    await guest.type('input[aria-label="房號"]', code);
    await clickButton(guest, "入房");
    await guest.waitForFunction((room) => document.body.innerText.includes(room), {}, code);
    await guest.waitForFunction(() => window.gwmjRoom.version === 1);

    await clickButton(host, "開始計分");
    await host.waitForFunction(() => document.body.innerText.includes("記一手"));
    await guest.waitForFunction(() => document.body.innerText.includes("記一手"), { timeout: 8000 });

    await recordSelfDraw(host, "東", "3");
    await host.waitForFunction(() => document.body.innerText.includes("東 自摸 3番"));
    await guest.waitForFunction(() => document.body.innerText.includes("東 自摸 3番"), { timeout: 8000 });
    await guest.waitForFunction(() => document.body.innerText.includes("+$24"), { timeout: 8000 });
    await recordGuangdongWin(host, { winner: "南", winBy: "包自摸", discarder: "西", fan: "3" });
    await host.waitForFunction(() => document.body.innerText.includes("南 食糊 3番 · 西包自摸"));
    await guest.waitForFunction(() => document.body.innerText.includes("南 食糊 3番 · 西包自摸"), { timeout: 8000 });
    await guest.waitForFunction(() => document.body.innerText.includes("+$24"), { timeout: 8000 });

    await host.evaluate(() => window.gwmjRoom.stop());
    await guest.evaluate(() => window.gwmjRoom.stop());
    await new Promise((resolve) => setTimeout(resolve, 400));
    await recordSelfDraw(host, "南", "4");
    await host.waitForFunction(() => document.body.innerText.includes("南 自摸 4番"));
    await recordSelfDraw(guest, "西", "5");
    await guest.waitForFunction(() => document.body.innerText.includes("有人同時改咗"), { timeout: 8000 });
    await clickButton(guest, "更新");
    await guest.waitForFunction(() => document.body.innerText.includes("南 自摸 4番"));
    const guestText = await guest.evaluate(() => document.body.innerText);
    assert.equal(guestText.includes("西 自摸 5番"), false);
    assert.equal(guestText.includes("東 自摸 3番"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

async function setPlayerPhoto(page, name) {
  await page.waitForFunction((player) => {
    return [...document.querySelectorAll("button")].some((button) => button.getAttribute("aria-label") === `影相 ${player}` || button.getAttribute("aria-label") === `重影 ${player}`);
  }, {}, name);
  await page.evaluate((player) => {
    const button = [...document.querySelectorAll("button")].find((el) => {
      const label = el.getAttribute("aria-label") || "";
      return label === `影相 ${player}` || label === `重影 ${player}`;
    });
    button.click();
  }, name);
  await page.waitForFunction(() => {
    return document.body.innerText.includes("影低") || document.body.innerText.includes("由相簿揀");
  }, { timeout: 15000 });
  const live = await page.evaluate(() => document.body.innerText.includes("影低"));
  if (live) {
    await clickButton(page, "影低");
  } else {
    await page.waitForSelector('input[data-avatar-file]', { visible: false });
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

test("player photo appears on 即時賽果 and live balances follow a score", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await setPlayerPhoto(page, "東");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await page.waitForFunction(() => [...document.querySelectorAll("img")].some((img) => img.alt === "東 頭像"));
    await clickButton(page, "即時賽果");
    await page.waitForFunction(() => document.body.innerText.includes("即時賽果"));
    const live = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".live-card")];
      const grid = document.querySelector(".live-grid");
      const box = grid.getBoundingClientRect();
      return {
        title: document.querySelector(".live-header h1")?.textContent,
        cards: cards.length,
        names: cards.map((card) => card.querySelector(".live-name")?.textContent),
        photo: Boolean(document.querySelector('.live-card img[alt="東 頭像"]')),
        placeholder: document.querySelectorAll(".live-card .avatar-face.is-placeholder").length,
        width: box.width,
        height: box.height,
        viewWidth: window.innerWidth,
        viewHeight: window.innerHeight,
      };
    });
    assert.equal(live.title, "即時賽果");
    assert.equal(live.cards, 4);
    assert.deepEqual(live.names, ["東", "南", "西", "北"]);
    assert.equal(live.photo, true);
    assert.equal(live.placeholder, 3);
    assert.equal(live.width >= live.viewWidth - 24, true);
    assert.equal(live.height >= live.viewHeight * 0.55, true);
    await clickButton(page, "返去計分");
    await recordSelfDraw(page, "東", "3");
    await clickButton(page, "即時賽果");
    await page.waitForFunction(() => document.body.innerText.includes("+$24"));
    const after = await page.evaluate(() => document.body.innerText);
    assert.equal(after.includes("−$8"), true);
    const colors = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".live-card")];
      return cards.map((card) => ({
        name: card.querySelector(".live-name")?.textContent,
        receive: card.classList.contains("is-receive"),
        pay: card.classList.contains("is-pay"),
        color: getComputedStyle(card.querySelector(".live-balance")).color,
      }));
    });
    assert.equal(colors[0].receive, true);
    assert.equal(colors[0].color, "rgb(26, 79, 139)");
    assert.equal(colors[1].pay, true);
    assert.equal(colors[1].color, "rgb(157, 28, 28)");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("rename keeps a photo and 換人 does not give it to the new player", async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await setPlayerPhoto(page, "東");
    await page.click('button[aria-label="改名 東"]');
    await page.waitForSelector('input[aria-label="玩家名 東"]');
    await page.$eval('input[aria-label="玩家名 東"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type('input[aria-label="玩家名 東"]', "東仔");
    await clickButton(page, "完成");
    await confirmSeatReplace(page);
    await page.waitForFunction(() => [...document.querySelectorAll("img")].some((img) => img.alt === "東仔 頭像"));
    await page.click('button[aria-label="換人 東仔"]');
    await page.waitForSelector('input[aria-label="新玩家名"]');
    await page.type('input[aria-label="新玩家名"]', "阿明");
    await clickButton(page, "換人");
    await page.waitForFunction(() => document.body.innerText.includes("阿明"));
    const after = await page.evaluate(() => ({
      newPhoto: [...document.querySelectorAll("img")].some((img) => img.alt === "阿明 頭像"),
      oldPhoto: [...document.querySelectorAll("img")].some((img) => img.alt === "東仔 頭像"),
      placeholder: [...document.querySelectorAll("button")].some((button) => button.getAttribute("aria-label") === "影相 阿明"),
    }));
    assert.equal(after.newPhoto, false);
    assert.equal(after.placeholder, true);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("two phones share a player photo and a later hand on 即時賽果", { timeout: 90000 }, async () => {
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
    await host.goto(server.url, { waitUntil: "domcontentloaded" });
    await host.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(host, "開共享房");
    await host.waitForFunction(() => location.search.includes("room="));
    const code = await host.evaluate(() => new URLSearchParams(location.search).get("room"));
    await guest.goto(server.url, { waitUntil: "domcontentloaded" });
    await guest.waitForSelector('input[aria-label="房號"]');
    await guest.click('input[aria-label="房號"]');
    await guest.type('input[aria-label="房號"]', code);
    await clickButton(guest, "入房");
    await guest.waitForFunction((room) => document.body.innerText.includes(room), {}, code);
    await clickButton(host, "開始計分");
    await host.waitForFunction(() => document.body.innerText.includes("記一手"));
    await guest.waitForFunction(() => document.body.innerText.includes("記一手"), { timeout: 8000 });
    await setPlayerPhoto(host, "南");
    await guest.waitForFunction(() => [...document.querySelectorAll("img")].some((img) => img.alt === "南 頭像"), { timeout: 12000 });
    await clickButton(guest, "即時賽果");
    await guest.waitForFunction(() => document.body.innerText.includes("即時賽果"));
    await recordSelfDraw(host, "南", "3");
    await guest.waitForFunction(() => document.body.innerText.includes("+$24"), { timeout: 8000 });
    const guestLive = await guest.evaluate(() => ({
      photo: Boolean(document.querySelector('.live-card img[alt="南 頭像"]')),
      text: document.body.innerText,
    }));
    assert.equal(guestLive.photo, true);
    assert.equal(guestLive.text.includes("−$8"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("mainland 即時賽果 shows the four current balances", async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    const playButtons = await page.evaluate(() => [...document.querySelectorAll("button")].map((button) => button.textContent.trim()));
    assert.equal(playButtons.includes("即時賽果"), true);
    assert.equal(playButtons.includes("長期紀錄"), false);
    await recordMainland(page, "自摸", "西");
    await clickButton(page, "即時賽果");
    await page.waitForFunction(() => document.body.innerText.includes("即時賽果"));
    const text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("西"), true);
    assert.equal(text.includes("+$60"), true);
    assert.equal(text.includes("−$20"), true);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("setup screens omit the old helper sentences and keep the controls", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await page.waitForSelector('input[aria-label="房號"]');

    const removed = [
      "3番：出銃",
      "出銃：出銃者一人畀",
      "最低三番先計",
      "莊家同閒家一樣，唔加倍",
      "開個四位數字房號",
      "唔使開戶口",
      "自摸每位 $10，出銃 $20",
      "自摸每位 $20，出銃 $40",
    ];
    const keptGuangdong = ["玩家", "玩法", "封頂", "打幾大", "影相", "入房", "開共享房", "開始計分", "打出 9番或 10番都當 8番計。"];

    let setupText = await page.evaluate(() => document.body.innerText);
    for (const sentence of removed) {
      assert.equal(setupText.includes(sentence), false, sentence);
    }
    for (const label of keptGuangdong) {
      assert.equal(setupText.includes(label), true, label);
    }

    for (const stake of ["10番 1024", "10番 512", "10番 256", "10番 128"]) {
      await clickButton(page, stake);
      setupText = await page.evaluate(() => document.body.innerText);
      assert.equal(setupText.includes("3番：出銃"), false, stake);
      assert.equal(setupText.includes("自摸每位"), false, stake);
    }

    await clickButton(page, "10番封頂");
    setupText = await page.evaluate(() => document.body.innerText);
    assert.equal(setupText.includes("9番同 10番各自計。"), true);
    assert.equal(setupText.includes("打出 9番或 10番都當 8番計。"), false);

    await clickButton(page, "大陸牌");
    await page.waitForFunction(() => document.body.innerText.includes("打幾大"));
    setupText = await page.evaluate(() => document.body.innerText);
    assert.equal(await page.$eval("img.site-banner", (img) => img.getAttribute("alt")), "GW 麻雀計分器");
    for (const sentence of removed) {
      assert.equal(setupText.includes(sentence), false, `mainland ${sentence}`);
    }
    assert.equal(setupText.includes("槓即刻入帳"), false);
    assert.equal(setupText.includes("打幾大"), true);
    assert.equal(setupText.includes("10/20"), true);
    assert.equal(setupText.includes("20/40"), true);
    assert.equal(setupText.includes("封頂"), false);
    await clickButton(page, "20/40");
    setupText = await page.evaluate(() => document.body.innerText);
    assert.equal(setupText.includes("自摸每位"), false);
    assert.equal(setupText.includes("包槓"), false);

    await page.click('input[aria-label="房號"]');
    await page.type('input[aria-label="房號"]', "12");
    await clickButton(page, "入房");
    await page.waitForFunction(() => document.body.innerText.includes("房號唔啱"));
    setupText = await page.evaluate(() => document.body.innerText);
    assert.equal(setupText.includes("開共享房"), true);
    assert.equal(setupText.includes("開始計分"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("two phones share a mainland kong", { timeout: 90000 }, async () => {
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
    await host.goto(server.url, { waitUntil: "domcontentloaded" });
    await host.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(host, "大陸牌");
    await clickButton(host, "開共享房");
    await host.waitForFunction(() => location.search.includes("room=") && Boolean(document.querySelector("img.site-banner")));
    const code = await host.evaluate(() => new URLSearchParams(location.search).get("room"));
    assert.match(code, /^[0-9]{4}$/);
    await host.waitForFunction(() => document.body.innerText.includes("打幾大"));
    assert.equal(await host.$eval("img.site-banner", (img) => img.getAttribute("alt")), "GW 麻雀計分器");

    await guest.goto(server.url, { waitUntil: "domcontentloaded" });
    await guest.waitForSelector('input[aria-label="房號"]');
    await guest.click('input[aria-label="房號"]');
    await guest.type('input[aria-label="房號"]', code);
    await clickButton(guest, "入房");
    await guest.waitForFunction(() => location.search.includes("room=") && Boolean(document.querySelector("img.site-banner")), { timeout: 8000 });
    assert.equal(await guest.$eval("img.site-banner", (img) => img.getAttribute("alt")), "GW 麻雀計分器");

    await clickButton(host, "開始計分");
    await host.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await guest.waitForFunction(() => document.body.innerText.includes("記一筆"), { timeout: 8000 });
    await recordMainland(host, "包槓", "東", "南");
    await host.waitForFunction(() => document.body.innerText.includes("東 包槓 · 南打出"));
    await guest.waitForFunction(() => document.body.innerText.includes("東 包槓 · 南打出"), { timeout: 8000 });
    await guest.waitForFunction(() => document.body.innerText.includes("+$30"), { timeout: 8000 });
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("two phones share a mainland 包自摸", { timeout: 90000 }, async () => {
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
    await host.goto(server.url, { waitUntil: "domcontentloaded" });
    await host.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(host, "大陸牌");
    await clickButton(host, "開共享房");
    await host.waitForFunction(() => location.search.includes("room=") && Boolean(document.querySelector("img.site-banner")));
    const code = await host.evaluate(() => new URLSearchParams(location.search).get("room"));
    assert.match(code, /^[0-9]{4}$/);

    await guest.goto(server.url, { waitUntil: "domcontentloaded" });
    await guest.waitForSelector('input[aria-label="房號"]');
    await guest.click('input[aria-label="房號"]');
    await guest.type('input[aria-label="房號"]', code);
    await clickButton(guest, "入房");
    await guest.waitForFunction(() => location.search.includes("room="), { timeout: 8000 });

    await clickButton(host, "開始計分");
    await host.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await guest.waitForFunction(() => document.body.innerText.includes("記一筆"), { timeout: 8000 });
    await recordMainland(host, "包自摸", "東", "南");
    await host.waitForFunction(() => document.body.innerText.includes("東 食糊 · 南包自摸"));
    await guest.waitForFunction(() => document.body.innerText.includes("東 食糊 · 南包自摸"), { timeout: 8000 });
    await guest.waitForFunction(() => document.body.innerText.includes("+$60"), { timeout: 8000 });
    const guestText = await guest.evaluate(() => document.body.innerText);
    assert.equal(guestText.includes("−$60"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

async function savePayLink(page, name, link) {
  await enterSharedRoom(page);
  await page.click(`button[aria-label="PayMe ${name}"]`);
  await page.waitForSelector(`input[aria-label="PayMe PayLink ${name}"]`);
  await page.$eval(`input[aria-label="PayMe PayLink ${name}"]`, (input) => {
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.type(`input[aria-label="PayMe PayLink ${name}"]`, link);
  await clickButton(page, "儲存 PayLink");
  await confirmSeatReplaceIfAsked(page);
  await page.waitForFunction((player) => {
    const button = document.querySelector(`button[aria-label="PayMe ${player}"]`);
    return button && button.textContent.trim() === "已加 PayMe";
  }, {}, name);
}

test("settlement shows PayMe help, copyable amounts, and missing links", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await savePayLink(page, "東", "eastplayer");
    await recordSelfDraw(page, "東", "3");
    await clickButton(page, "結算");
    await page.waitForFunction(() => document.body.innerText.includes("建議過數"));
    const settle = await page.evaluate(() => {
      const transfers = [...document.querySelectorAll(".transfer-list li")].map((row) => ({
        text: row.innerText,
        amount: row.querySelector(".transfer-amount")?.textContent,
        payme: row.querySelector('a[href]')?.getAttribute("href") || null,
        paymeLabel: row.querySelector('a[href]')?.textContent.trim() || null,
        copy: [...row.querySelectorAll("button")].some((button) => button.textContent.trim() === "複製金額"),
      }));
      return {
        balances: document.body.innerText.includes("+$24") || document.body.innerText.includes("贏 $24"),
        transfers,
        note: document.body.innerText.includes("網站唔會代你過數"),
      };
    });
    assert.equal(settle.transfers.length, 3);
    assert.equal(settle.transfers.every((row) => row.amount === "$8"), true);
    assert.equal(settle.transfers.every((row) => row.copy), true);
    assert.equal(settle.transfers.every((row) => row.payme === "https://payme.hsbc/eastplayer"), true);
    assert.equal(settle.transfers.every((row) => row.paymeLabel === "用 PayMe 畀"), true);
    assert.equal(settle.note, true);

    await clickButton(page, "關閉");
    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 東"]');
    await clickButton(page, "清除 PayLink");
    await confirmSeatReplace(page);
    await page.waitForFunction(() => {
      const button = document.querySelector('button[aria-label="PayMe 東"]');
      return button && button.textContent.trim() === "加 PayMe";
    });
    await clickButton(page, "結算");
    await page.waitForFunction(() => document.body.innerText.includes("建議過數"));
    const missing = await page.evaluate(() => document.body.innerText);
    assert.equal(missing.includes("東 未加 PayMe"), true);
    assert.equal(missing.includes("$8"), true);
    assert.equal(missing.includes("用 PayMe 畀"), false);
    assert.equal(missing.includes("建議過數"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("rename keeps a PayLink and 換人 does not give it to the new player", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await savePayLink(page, "東", "payme.hsbc/eastplayer");
    await page.click('button[aria-label="改名 東"]');
    await page.waitForSelector('input[aria-label="玩家名 東"]');
    await page.$eval('input[aria-label="玩家名 東"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type('input[aria-label="玩家名 東"]', "東仔");
    await clickButton(page, "完成");
    await confirmSeatReplace(page);
    await page.waitForFunction(() => {
      const button = document.querySelector('button[aria-label="PayMe 東仔"]');
      return button && button.textContent.trim() === "已加 PayMe";
    });
    await page.click('button[aria-label="換人 東仔"]');
    await page.waitForSelector('input[aria-label="新玩家名"]');
    await page.type('input[aria-label="新玩家名"]', "阿明");
    await clickButton(page, "換人");
    await page.waitForFunction(() => document.body.innerText.includes("阿明"));
    const after = await page.evaluate(() => ({
      newPayme: document.querySelector('button[aria-label="PayMe 阿明"]')?.textContent.trim(),
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
    }));
    assert.equal(after.newPayme, "加 PayMe");
    assert.equal(after.stored.payme, undefined);
    assert.equal(after.stored.substitutions[0].left, "東仔");
    assert.equal(after.stored.substitutions[0].leftPayme, "https://payme.hsbc/eastplayer");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:payme-links") || "null"));
    assert.equal(saved.includes("https://payme.hsbc/eastplayer"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("a new game does not auto-fill seat PayLinks from previous seats", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await page.evaluate(() => {
      localStorage.setItem("gd-mahjong:seat-payme", JSON.stringify([
        "https://payme.hsbc/eastplayer",
        null,
        null,
        null,
      ]));
    });
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await savePayLink(page, "東", "eastplayer");
    await clickButton(page, "新開一場");
    await clickButton(page, "清晒重開");
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await enterSharedRoom(page);
    const after = await page.evaluate(() => ({
      east: document.querySelector('button[aria-label="PayMe 東"]')?.textContent.trim(),
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
      saved: JSON.parse(localStorage.getItem("gd-mahjong:payme-links") || "null"),
    }));
    assert.equal(after.east, "加 PayMe");
    assert.equal(after.stored.payme, undefined);
    assert.equal(after.saved.includes("https://payme.hsbc/eastplayer"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("a saved PayLink can be picked onto the seat being edited", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await savePayLink(page, "東", "eastplayer");
    await clickButton(page, "新開一場");
    await clickButton(page, "清晒重開");
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 南"]');
    await page.waitForSelector('button[aria-label="揀 PayLink https://payme.hsbc/eastplayer"]');
    await page.click('button[aria-label="揀 PayLink https://payme.hsbc/eastplayer"]');
    await page.waitForFunction(() => {
      const button = document.querySelector('button[aria-label="PayMe 南"]');
      return button && button.textContent.trim() === "已加 PayMe";
    });
    const after = await page.evaluate(() => ({
      east: document.querySelector('button[aria-label="PayMe 東"]')?.textContent.trim(),
      south: document.querySelector('button[aria-label="PayMe 南"]')?.textContent.trim(),
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
    }));
    assert.equal(after.east, "加 PayMe");
    assert.equal(after.south, "已加 PayMe");
    assert.equal(after.stored.payme[0], null);
    assert.equal(after.stored.payme[1], "https://payme.hsbc/eastplayer");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("rename does not reassign PayLinks by name", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await savePayLink(page, "東", "eastplayer");
    await page.click('button[aria-label="改名 南"]');
    await page.waitForSelector('input[aria-label="玩家名 南"]');
    await page.$eval('input[aria-label="玩家名 南"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type('input[aria-label="玩家名 南"]', "東仔");
    await clickButton(page, "完成");
    await page.waitForFunction(() => document.body.innerText.includes("東仔"));
    const after = await page.evaluate(() => ({
      east: document.querySelector('button[aria-label="PayMe 東"]')?.textContent.trim(),
      renamed: document.querySelector('button[aria-label="PayMe 東仔"]')?.textContent.trim(),
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
    }));
    assert.equal(after.east, "已加 PayMe");
    assert.equal(after.renamed, "加 PayMe");
    assert.equal(after.stored.payme[0], "https://payme.hsbc/eastplayer");
    assert.equal(after.stored.payme[1], null);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("suffix input and a pasted full PayLink both save the https link", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));

    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 東"]');
    await page.waitForSelector(".payme-prefix");
    const prefix = await page.evaluate(() => document.querySelector(".payme-prefix")?.textContent);
    assert.equal(prefix, "payme.hsbc/");
    await page.type('input[aria-label="PayMe PayLink 東"]', "eastplayer");
    await clickButton(page, "儲存 PayLink");
    await page.waitForFunction(() => {
      const button = document.querySelector('button[aria-label="PayMe 東"]');
      return button && button.textContent.trim() === "已加 PayMe";
    });
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.payme[0], "https://payme.hsbc/eastplayer");

    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 南"]');
    await page.waitForSelector('input[aria-label="PayMe PayLink 南"]');
    await page.focus('input[aria-label="PayMe PayLink 南"]');
    await page.evaluate(() => {
      const input = document.querySelector('input[aria-label="PayMe PayLink 南"]');
      const data = new DataTransfer();
      data.setData("text", "https://payme.hsbc/southplayer");
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => document.querySelector('input[aria-label="PayMe PayLink 南"]')?.value === "southplayer");
    const pasted = await page.$eval('input[aria-label="PayMe PayLink 南"]', (input) => input.value);
    assert.equal(pasted, "southplayer");
    await clickButton(page, "儲存 PayLink");
    await page.waitForFunction(() => {
      const button = document.querySelector('button[aria-label="PayMe 南"]');
      return button && button.textContent.trim() === "已加 PayMe";
    });
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.payme[1], "https://payme.hsbc/southplayer");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("tapping 用 PayMe 畀 copies the amount and still opens the receiver PayLink", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const context = browser.defaultBrowserContext();
    await context.overridePermissions(server.url, ["clipboard-read", "clipboard-write"]);
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await savePayLink(page, "東", "eastplayer");
    await recordSelfDraw(page, "東", "3");
    await clickButton(page, "結算");
    await page.waitForFunction(() => document.body.innerText.includes("建議過數"));
    const link = await page.$eval(".transfer-list a", (anchor) => ({
      href: anchor.getAttribute("href"),
      target: anchor.getAttribute("target"),
      label: anchor.textContent.trim(),
    }));
    assert.equal(link.href, "https://payme.hsbc/eastplayer");
    assert.equal(link.target, "_blank");
    assert.equal(link.label, "用 PayMe 畀");
    await page.evaluate(() => {
      document.querySelector(".transfer-list a")?.addEventListener("click", (event) => {
        event.preventDefault();
      }, { once: true });
    });
    await page.click(".transfer-list a");
    await page.waitForFunction(() => document.body.innerText.includes("已複製金額"));
    const copied = await page.evaluate(async () => navigator.clipboard.readText());
    assert.equal(copied, "8");
    assert.equal(copied.includes("$"), false);
    const stillThere = await page.evaluate(() => ({
      href: document.querySelector(".transfer-list a")?.getAttribute("href"),
      copyButton: [...document.querySelectorAll(".transfer-list button")].some((button) => {
        const text = button.textContent.trim();
        return text === "複製金額" || text === "已複製金額";
      }),
    }));
    assert.equal(stillThere.href, "https://payme.hsbc/eastplayer");
    assert.equal(stillThere.copyButton, true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("an old saved game without PayMe still opens", async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await page.evaluate(() => {
      localStorage.setItem("gd-mahjong:v1", JSON.stringify({
        version: 1,
        players: ["東", "南", "西", "北"],
        cap: 8,
        stakeId: "256",
        started: true,
        hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 3 }],
        substitutions: [],
      }));
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await clickButton(page, "結算");
    await page.waitForFunction(() => document.body.innerText.includes("建議過數"));
    const text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("東 未加 PayMe"), true);
    assert.equal(text.includes("$8"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("two phones share a PayLink on settlement", { timeout: 90000 }, async () => {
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
    await host.goto(server.url, { waitUntil: "domcontentloaded" });
    await host.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(host, "開共享房");
    await host.waitForFunction(() => location.search.includes("room="));
    const code = await host.evaluate(() => new URLSearchParams(location.search).get("room"));
    await guest.goto(server.url, { waitUntil: "domcontentloaded" });
    await guest.waitForSelector('input[aria-label="房號"]');
    await guest.click('input[aria-label="房號"]');
    await guest.type('input[aria-label="房號"]', code);
    await clickButton(guest, "入房");
    await guest.waitForFunction((room) => document.body.innerText.includes(room), {}, code);
    await clickButton(host, "開始計分");
    await host.waitForFunction(() => document.body.innerText.includes("記一手"));
    await guest.waitForFunction(() => document.body.innerText.includes("記一手"), { timeout: 8000 });
    await savePayLink(host, "南", "southplayer");
    await guest.waitForFunction(() => {
      const button = document.querySelector('button[aria-label="PayMe 南"]');
      return button && button.textContent.trim() === "已加 PayMe";
    }, { timeout: 12000 });
    await recordSelfDraw(host, "南", "3");
    await guest.waitForFunction(() => document.body.innerText.includes("+$24"), { timeout: 8000 });
    await clickButton(guest, "結算");
    await guest.waitForFunction(() => document.body.innerText.includes("建議過數"));
    const guestSettle = await guest.evaluate(() => {
      const links = [...document.querySelectorAll(".transfer-list a")].map((link) => link.getAttribute("href"));
      return { links, text: document.body.innerText };
    });
    assert.equal(guestSettle.links.length, 3);
    assert.equal(guestSettle.links.every((href) => href === "https://payme.hsbc/southplayer"), true);
    assert.equal(guestSettle.text.includes("用 PayMe 畀"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

async function startScoring(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
  await clickButton(page, "開始計分");
  await page.waitForFunction(() => document.body.innerText.includes("記一手"));
}

async function renameSeat(page, currentName, nextName) {
  await page.click(`button[aria-label="改名 ${currentName}"]`);
  await page.waitForSelector(`input[aria-label="玩家名 ${currentName}"]`);
  await page.$eval(`input[aria-label="玩家名 ${currentName}"]`, (input) => {
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.type(`input[aria-label="玩家名 ${currentName}"]`, nextName);
  await clickButton(page, "完成");
}

test("the same PayMe cannot be saved on a second seat, including from the saved list", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await startScoring(page, server.url);
    await renameSeat(page, "東", "Alvis");
    await page.waitForFunction(() => document.body.innerText.includes("Alvis"));
    const askedOnEmptyRename = await page.evaluate(() => document.body.innerText.includes("係咪要取代？"));
    assert.equal(askedOnEmptyRename, false);
    await savePayLink(page, "Alvis", "eastplayer");

    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 南"]');
    await page.waitForSelector('input[aria-label="PayMe PayLink 南"]');
    await page.focus('input[aria-label="PayMe PayLink 南"]');
    await page.evaluate(() => {
      const input = document.querySelector('input[aria-label="PayMe PayLink 南"]');
      const data = new DataTransfer();
      data.setData("text", "https://www.payme.hsbc/eastplayer/");
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => (document.querySelector('input[aria-label="PayMe PayLink 南"]')?.value || "").includes("eastplayer"));
    await clickButton(page, "儲存 PayLink");
    await page.waitForFunction(() => document.body.innerText.includes("呢條 PayMe 已經係東位 Alvis 用緊"));
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.payme[0], "https://payme.hsbc/eastplayer");
    assert.equal(stored.payme[1], null);
    await clickButton(page, "關閉");

    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 南"]');
    await page.waitForSelector('button[aria-label="揀 PayLink https://payme.hsbc/eastplayer"]');
    await page.click('button[aria-label="揀 PayLink https://payme.hsbc/eastplayer"]');
    await page.waitForFunction(() => document.body.innerText.includes("呢條 PayMe 已經係東位 Alvis 用緊"));
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.payme[1], null);
    const south = await page.evaluate(() => document.querySelector('button[aria-label="PayMe 南"]')?.textContent.trim());
    assert.equal(south, "加 PayMe");
    await clickButton(page, "關閉");

    await savePayLink(page, "南", "southplayer");
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.payme[0], "https://payme.hsbc/eastplayer");
    assert.equal(stored.payme[1], "https://payme.hsbc/southplayer");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("a departed player's PayMe stays unique for settlement", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await startScoring(page, server.url);
    await savePayLink(page, "東", "eastplayer");
    await page.click('button[aria-label="換人 東"]');
    await page.waitForSelector('input[aria-label="新玩家名"]');
    await page.type('input[aria-label="新玩家名"]', "阿明");
    await clickButton(page, "換人");
    await page.waitForFunction(() => document.body.innerText.includes("阿明"));
    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 南"]');
    await page.waitForSelector('input[aria-label="PayMe PayLink 南"]');
    await page.type('input[aria-label="PayMe PayLink 南"]', "eastplayer");
    await clickButton(page, "儲存 PayLink");
    await page.waitForFunction(() => document.body.innerText.includes("呢條 PayMe 已經係東位已換出 東 用緊"));
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.payme, undefined);
    assert.equal(stored.substitutions[0].leftPayme, "https://payme.hsbc/eastplayer");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("editing an occupied seat asks first, cancel keeps the old data, confirm applies", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await startScoring(page, server.url);

    await renameSeat(page, "東", "Alvis");
    await page.waitForFunction(() => document.body.innerText.includes("Alvis"));
    assert.equal(await page.evaluate(() => document.body.innerText.includes("係咪要取代？")), false);

    await savePayLink(page, "南", "southplayer");
    assert.equal(await page.evaluate(() => document.body.innerText.includes("係咪要取代？")), false);
    await setPlayerPhoto(page, "西");
    assert.equal(await page.evaluate(() => document.body.innerText.includes("係咪要取代？")), false);

    await renameSeat(page, "Alvis", "阿東");
    await page.waitForFunction(() => document.body.innerText.includes("東位已經係 Alvis，係咪要取代？"));
    await cancelSeatReplace(page);
    let state = await page.evaluate(() => ({
      name: document.body.innerText.includes("Alvis"),
      renamed: document.body.innerText.includes("阿東"),
      stored: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
    }));
    assert.equal(state.name, true);
    assert.equal(state.renamed, false);
    assert.equal(state.stored.players[0], "Alvis");

    await renameSeat(page, "Alvis", "阿東");
    await confirmSeatReplace(page);
    await page.waitForFunction(() => document.body.innerText.includes("阿東"));
    state = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(state.players[0], "阿東");

    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 南"]');
    await page.waitForSelector('input[aria-label="PayMe PayLink 南"]');
    await page.$eval('input[aria-label="PayMe PayLink 南"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type('input[aria-label="PayMe PayLink 南"]', "southtwo");
    await clickButton(page, "儲存 PayLink");
    await page.waitForFunction(() => document.body.innerText.includes("南位已經係 南，係咪要取代？"));
    await cancelSeatReplace(page);
    state = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(state.payme[1], "https://payme.hsbc/southplayer");

    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 南"]');
    await page.waitForSelector('input[aria-label="PayMe PayLink 南"]');
    await page.$eval('input[aria-label="PayMe PayLink 南"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type('input[aria-label="PayMe PayLink 南"]', "southtwo");
    await clickButton(page, "儲存 PayLink");
    await confirmSeatReplace(page);
    await page.waitForFunction(() => {
      const stored = JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null");
      return stored?.payme?.[1] === "https://payme.hsbc/southtwo";
    });

    const beforePhoto = await page.evaluate(() => document.querySelector('img[alt="西 頭像"]')?.getAttribute("src"));
    await setPlayerPhoto(page, "西");
    await page.waitForFunction(() => document.body.innerText.includes("西位已經係 西，係咪要取代？"));
    await cancelSeatReplace(page);
    const cancelledPhoto = await page.evaluate(() => document.querySelector('img[alt="西 頭像"]')?.getAttribute("src"));
    assert.equal(cancelledPhoto, beforePhoto);

    await page.evaluate((player) => {
      const button = [...document.querySelectorAll("button")].find((el) => {
        const label = el.getAttribute("aria-label") || "";
        return label === `影相 ${player}` || label === `重影 ${player}`;
      });
      button.click();
    }, "西");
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
        ctx.fillStyle = "#1a4f8b";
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
    await confirmSeatReplace(page);
    await page.waitForFunction((previous) => {
      const src = document.querySelector('img[alt="西 頭像"]')?.getAttribute("src");
      return Boolean(src) && src !== previous;
    }, {}, beforePhoto);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

async function fillField(page, selector, value) {
  await page.waitForSelector(selector);
  await page.$eval(selector, (input, next) => {
    const proto = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(input, next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await page.waitForFunction((sel, next) => document.querySelector(sel)?.value === next, {}, selector, value);
}

async function openIdSheet(page, name) {
  await enterSharedRoom(page);
  const alreadyOpen = await page.$(`input[aria-label="玩家 ID ${name}"]`);
  if (!alreadyOpen) {
    await page.$eval(`button[aria-label="玩家 ID ${name}"]`, (button) => button.click());
  }
  await page.waitForSelector(`input[aria-label="玩家 ID ${name}"]`);
}

async function lockPlayerId(page, name, id) {
  await openIdSheet(page, name);
  await fillField(page, `input[aria-label="玩家 ID ${name}"]`, id);
  await fillField(page, `input[aria-label="PIN ${name}"]`, "1234");
  await clickButton(page, "鎖定 ID");
  await page.waitForFunction((text) => document.body.innerText.includes(text), {}, `ID 係 ${id.toUpperCase()}，之後唔可以改，確定？`);
  await clickButton(page, "確定");
  await page.waitForFunction((player) => {
    const button = document.querySelector(`button[aria-label="玩家 ID ${player}"]`);
    return Boolean(button && button.textContent.includes("睇 ID"));
  }, {}, name);
}

test("logged-in ID PayMe sheet hides other people's saved links", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      localStorage.setItem("gd-mahjong:payme-links", JSON.stringify([
        "https://payme.hsbc/alvisyau",
        "https://payme.hsbc/Rexho1985",
      ]));
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await enterSharedRoom(page);
    await page.click('button[aria-label^="玩家 ID "]');
    await page.waitForSelector('input[aria-label^="ID PayMe "]');
    let sheet = await page.evaluate(() => document.body.innerText);
    assert.equal(sheet.includes("https://payme.hsbc/Rexho1985"), false);
    assert.equal(sheet.includes("呢部手機儲過嘅 PayLink"), false);
    await page.evaluate(() => [...document.querySelectorAll("button")].find((button) => button.textContent.trim() === "關閉")?.click());
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 南"]');
    await page.waitForSelector('button[aria-label="揀 PayLink https://payme.hsbc/Rexho1985"]');
    await page.evaluate(() => [...document.querySelectorAll("button")].find((button) => button.textContent.trim() === "關閉")?.click());
    await enterSharedRoom(page);
    await page.click('button[aria-label="玩家 ID 東"]');
    await page.waitForSelector('input[aria-label="玩家 ID 東"]');
    await fillField(page, 'input[aria-label="玩家 ID 東"]', "ALVIS");
    await fillField(page, 'input[aria-label="PIN 東"]', "1234");
    await page.type('input[aria-label="ID PayMe 東"]', "alvisyau");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 東"]')?.textContent.includes("睇 ID"));
    await enterSharedRoom(page);
    await page.click('button[aria-label="PayMe 東"]');
    await page.waitForSelector(".payme-form");
    sheet = await page.evaluate(() => document.body.innerText);
    assert.equal(sheet.includes("https://payme.hsbc/alvisyau"), true);
    assert.equal(sheet.includes("https://payme.hsbc/Rexho1985"), false);
    assert.equal(sheet.includes("呢部手機儲過嘅 PayLink"), false);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("PayMe belongs to the player ID across logout and login", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await enterSharedRoom(page);
    const name = await page.$eval('button[aria-label^="玩家 ID "]', (button) => button.getAttribute("aria-label").replace("玩家 ID ", ""));
    await enterSharedRoom(page);
    await page.click(`button[aria-label="玩家 ID ${name}"]`);
    await page.waitForSelector(`input[aria-label="ID PayMe ${name}"]`);
    await fillField(page, `input[aria-label="玩家 ID ${name}"]`, "PAYID");
    await fillField(page, `input[aria-label="PIN ${name}"]`, "1234");
    await page.type(`input[aria-label="ID PayMe ${name}"]`, "payidlink");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.querySelector('button[aria-label^="玩家 ID "]')?.textContent.trim() === "PAYID");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("已加 PayMe"));
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.payme[0], "https://payme.hsbc/payidlink");
    await enterSharedRoom(page);
    await page.click('button[aria-label="玩家 ID 東"]');
    await clickButton(page, "登出 ID");
    await clickDialogButton(page, "登出 ID");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 東"]')?.textContent.includes("設定 ID"));
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.payme?.[0] || null, null);
    const profile = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:player-profiles") || "{}"));
    assert.equal(profile.PAYID.payme, "https://payme.hsbc/payidlink");
    await lockPlayerId(page, "東", "PAYID");
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.payme[0], "https://payme.hsbc/payidlink");
    await enterSharedRoom(page);
    await page.click('button[aria-label="玩家 ID 東"]');
    await clickButton(page, "登出 ID");
    await clickDialogButton(page, "登出 ID");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 東"]')?.textContent.includes("設定 ID"));
    await lockPlayerId(page, "東", "OTHERID");
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds[0], "OTHERID");
    assert.equal(stored.payme?.[0] || null, null);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("closing nested ID dialogs restores page scrolling", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 640 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await enterSharedRoom(page);
    const name = await page.$eval('button[aria-label^="玩家 ID "]', (button) => button.getAttribute("aria-label").replace("玩家 ID ", ""));
    await enterSharedRoom(page);
    await page.click(`button[aria-label="玩家 ID ${name}"]`);
    await page.waitForSelector(`input[aria-label="玩家 ID ${name}"]`);
    await fillField(page, `input[aria-label="玩家 ID ${name}"]`, "SCROLL1");
    await fillField(page, `input[aria-label="PIN ${name}"]`, "1234");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction((player) => document.querySelector(`button[aria-label="玩家 ID ${player}"]`)?.textContent.trim() === "SCROLL1", {}, name);
    await page.waitForFunction(() => !document.querySelector(".sheet") && !document.querySelector(".dialog"));
    let state = await page.evaluate(() => ({
      overflow: document.body.style.overflow,
      canScroll: document.documentElement.scrollHeight > document.documentElement.clientHeight,
    }));
    assert.notEqual(state.overflow, "hidden");
    assert.equal(state.canScroll, true);
    await page.evaluate(() => window.scrollTo(0, 240));
    assert.equal(await page.evaluate(() => window.scrollY > 0), true);

    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await enterSharedRoom(page);
    await page.click('button[aria-label="玩家 ID 東"]');
    await clickButton(page, "登出 ID");
    await clickDialogButton(page, "取消");
    await clickButton(page, "關閉");
    await page.waitForFunction(() => !document.querySelector(".sheet") && !document.querySelector(".dialog"));
    assert.notEqual(await page.evaluate(() => document.body.style.overflow), "hidden");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("setup screen can lock an ID with a PIN and log that ID out", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await enterSharedRoom(page);
    const name = await page.$eval('button[aria-label^="玩家 ID "]', (button) => button.getAttribute("aria-label").replace("玩家 ID ", ""));
    await enterSharedRoom(page);
    await page.click(`button[aria-label="玩家 ID ${name}"]`);
    await page.waitForSelector(`input[aria-label="玩家 ID ${name}"]`);
    await fillField(page, `input[aria-label="玩家 ID ${name}"]`, "SETUP1");
    await fillField(page, `input[aria-label="PIN ${name}"]`, "1234");
    await clickButton(page, "鎖定 ID");
    await page.waitForFunction(() => document.body.innerText.includes("ID 係 SETUP1，之後唔可以改，確定？"));
    await clickButton(page, "確定");
    await page.waitForFunction((player) => document.querySelector(`button[aria-label="玩家 ID ${player}"]`)?.textContent.trim() === "SETUP1", {}, name);
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds[0], "SETUP1");
    assert.equal(stored.idLocked[0], true);
    await page.click('button[aria-label^="登出 ID "]');
    await page.waitForFunction(() => document.body.innerText.includes("登出 SETUP1"));
    await clickDialogButton(page, "登出 ID");
    await page.waitForFunction(() => document.body.innerText.includes("設定 ID"));
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds, undefined);
    await enterSharedRoom(page);
    await page.click(`button[aria-label="玩家 ID ${name}"]`);
    await page.waitForSelector(`input[aria-label="玩家 ID ${name}"]`);
    await fillField(page, `input[aria-label="玩家 ID ${name}"]`, "SETUP1");
    await fillField(page, `input[aria-label="PIN ${name}"]`, "0000");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.body.innerText.includes("PIN 唔啱"));
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds, undefined);
    await page.$eval(`input[aria-label="PIN ${name}"]`, (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await fillField(page, `input[aria-label="PIN ${name}"]`, "1234");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction((player) => document.querySelector(`button[aria-label="玩家 ID ${player}"]`)?.textContent.trim() === "SETUP1", {}, name);
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds[0], "SETUP1");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("player can choose an ID, confirmation is required, and a confirmed ID cannot be changed", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await openIdSheet(page, "東");
    await fillField(page, 'input[aria-label="玩家 ID 東"]', "ALVIS");
    await fillField(page, 'input[aria-label="PIN 東"]', "1234");
    await clickButton(page, "鎖定 ID");
    await page.waitForFunction(() => document.body.innerText.includes("ID 係 ALVIS，之後唔可以改，確定？"));
    await clickButton(page, "取消");
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds, undefined);
    await lockPlayerId(page, "東", "ALVIS");
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds[0], "ALVIS");
    assert.equal(stored.idLocked[0], true);
    await enterSharedRoom(page);
    await page.click('button[aria-label="玩家 ID 東"]');
    await page.waitForFunction(() => document.body.innerText.includes("呢個 ID 已經鎖定，唔可以改。"));
    await page.waitForFunction(() => document.body.innerText.includes("登出 ID"));
    const cardText = await page.evaluate(() => document.querySelector(".player-card")?.innerText || "");
    assert.equal(cardText.includes("ALVIS"), false);
    await clickButton(page, "登出 ID");
    await page.waitForFunction(() => document.body.innerText.includes("登出 ALVIS"));
    await clickDialogButton(page, "取消");
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds[0], "ALVIS");
    await clickButton(page, "登出 ID");
    await clickDialogButton(page, "登出 ID");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 東"]')?.textContent.includes("設定 ID"));
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds?.[0] || null, null);
    await lockPlayerId(page, "東", "ALVIS");
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds[0], "ALVIS");
    await page.click('button[aria-label="改名 東"]');
    await page.waitForSelector('input[aria-label="玩家名 東"]');
    await page.$eval('input[aria-label="玩家名 東"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type('input[aria-label="玩家名 東"]', "東仔");
    await clickButton(page, "完成");
    await confirmSeatReplaceIfAsked(page);
    await page.waitForFunction(() => document.body.innerText.includes("東仔"));
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.players[0], "東仔");
    assert.equal(stored.playerIds[0], "ALVIS");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("duplicate ID is rejected and 換人 does not give the old ID history to the new player", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await lockPlayerId(page, "東", "ALVIS");
    await openIdSheet(page, "南");
    await fillField(page, 'input[aria-label="玩家 ID 南"]', "ALVIS");
    await fillField(page, 'input[aria-label="PIN 南"]', "1234");
    await clickButton(page, "鎖定 ID");
    await page.waitForFunction(() => document.body.innerText.includes("呢個 ID 已經係東位"));
    await clickButton(page, "關閉");
    await lockPlayerId(page, "南", "MING");
    await lockPlayerId(page, "西", "SAI");
    await lockPlayerId(page, "北", "BAK");
    await recordSelfDraw(page, "東", "8");
    await page.waitForFunction(() => document.body.innerText.includes("今場統計"));
    let text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("ALVIS"), true);
    assert.equal(text.includes("食糊 1"), true);
    assert.equal(text.includes("8番 1"), true);

    await page.click('button[aria-label="換人 東"]');
    await page.waitForSelector('input[aria-label="新玩家名"]');
    await fillField(page, 'input[aria-label="新玩家名"]', "阿明");
    await fillField(page, 'input[aria-label="新玩家 ID"]', "ALVIS");
    await fillField(page, 'input[aria-label="新玩家 PIN"]', "1234");
    await page.evaluate(() => {
      const form = [...document.querySelectorAll(".rename-form")].at(-1);
      const button = [...(form?.querySelectorAll("button") || [])].find((el) => el.textContent.trim() === "換人");
      button?.click();
    });
    await page.waitForFunction(() => document.body.innerText.includes("換人要用另一個 ID"));
    await fillField(page, 'input[aria-label="新玩家 ID"]', "MING2");
    await fillField(page, 'input[aria-label="新玩家 PIN"]', "5678");
    await page.evaluate(() => {
      const form = [...document.querySelectorAll(".rename-form")].at(-1);
      const button = [...(form?.querySelectorAll("button") || [])].find((el) => el.textContent.trim() === "換人");
      button?.click();
    });
    await page.waitForFunction(() => document.body.innerText.includes("ID 係 MING2，之後唔可以改，確定？"));
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.body.innerText.includes("阿明"));
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds[0], "MING2");
    assert.equal(stored.substitutions[0].leftId, "ALVIS");
    text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("ALVIS"), true);
    const stats = await page.evaluate(() => window.gwmjRecords.currentGameStats(JSON.parse(localStorage.getItem("gd-mahjong:v1"))));
    assert.equal(stats.players.find((row) => row.id === "ALVIS").wins, 1);
    assert.equal(stats.players.find((row) => row.id === "MING2").wins, 0);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("current-game stats count declared 10番 even when the table is capped at 8", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await lockPlayerId(page, "東", "ALVIS");
    await recordGuangdongWin(page, { winner: "東", winBy: "包自摸", discarder: "南", fan: "10" });
    await page.waitForFunction(() => document.body.innerText.includes("8番 1"));
    const text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("ALVIS"), true);
    assert.equal(text.includes("食糊 1"), true);
    await clickButton(page, "流局");
    await clickButton(page, "記低");
    await page.waitForFunction(() => document.body.innerText.includes("流局"));
    const stats = await page.evaluate(() => window.gwmjRecords.currentGameStats(JSON.parse(localStorage.getItem("gd-mahjong:v1"))));
    assert.equal(stats.players.find((row) => row.id === "ALVIS").wins, 1);
    assert.equal(stats.players.find((row) => row.id === "ALVIS").fan8, 1);
    assert.equal(stats.players.find((row) => row.id === "ALVIS").fan10, 0);
    assert.equal(stats.players.find((row) => row.id === "ALVIS").discardWins, 1);
    const statsText = await page.evaluate(() => document.querySelector(".id-stats")?.innerText || "");
    assert.equal(statsText.includes("8番 1"), true);
    assert.equal(statsText.includes("9番"), false);
    assert.equal(statsText.includes("10番"), false);
    assert.equal(statsText.includes("出銃 1"), true);
    assert.equal(statsText.includes("自摸"), false);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("今場統計 hides zero counts and shows 9番, own 自摸 wins, and own 出銃 wins", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await lockPlayerId(page, "東", "ALVIS");
    await lockPlayerId(page, "南", "MING");
    await lockPlayerId(page, "西", "SAI");
    await lockPlayerId(page, "北", "BAK");
    await page.waitForFunction(() => document.body.innerText.includes("今場統計"));
    let statsText = await page.evaluate(() => document.querySelector(".id-stats")?.innerText || "");
    assert.equal(statsText.includes("東"), true);
    assert.equal(statsText.includes("南"), true);
    assert.equal(statsText.includes("食糊"), false);
    assert.equal(statsText.includes("8番"), false);
    assert.equal(statsText.includes("9番"), false);
    assert.equal(statsText.includes("10番"), false);
    assert.equal(statsText.includes("自摸"), false);
    assert.equal(statsText.includes("出銃"), false);

    await clickButton(page, "打幾大");
    await clickButton(page, "10番封頂");
    await clickButton(page, "完成");
    await recordGuangdongWin(page, { winner: "東", winBy: "自摸", fan: "9" });
    await recordGuangdongWin(page, { winner: "南", winBy: "出銃", discarder: "西", fan: "8" });
    await recordGuangdongWin(page, { winner: "西", winBy: "包自摸", discarder: "北", fan: "10" });
    await page.waitForFunction(() => document.querySelector(".id-stats")?.innerText.includes("9番 1"));
    statsText = await page.evaluate(() => document.querySelector(".id-stats")?.innerText || "");
    const rows = await page.evaluate(() => [...document.querySelectorAll(".id-stats-row")].map((row) => row.innerText));
    const east = rows.find((row) => row.includes("東"));
    const south = rows.find((row) => row.includes("南"));
    const west = rows.find((row) => row.includes("西"));
    const north = rows.find((row) => row.includes("北"));
    assert.equal(east.includes("食糊 1"), true);
    assert.equal(east.includes("9番 1"), true);
    assert.equal(east.includes("自摸 1"), true);
    assert.equal(east.includes("出銃"), false);
    assert.equal(east.includes("8番"), false);
    assert.equal(south.includes("食糊 1"), true);
    assert.equal(south.includes("8番 1"), true);
    assert.equal(south.includes("出銃 1"), true);
    assert.equal(south.includes("自摸"), false);
    assert.equal(west.includes("食糊 1"), true);
    assert.equal(west.includes("10番 1"), true);
    assert.equal(west.includes("出銃 1"), true);
    assert.equal(north.includes("食糊"), false);
    assert.equal(north.includes("出銃"), false);
    assert.equal(statsText.includes("BAK"), true);
    assert.equal(statsText.includes("開槓"), false);
    assert.equal(statsText.includes("包槓"), false);

    const mainlandContext = await browser.createBrowserContext();
    const mainland = await mainlandContext.newPage();
    mainland.on("pageerror", (err) => {
      throw err;
    });
    await mainland.setViewport({ width: 390, height: 844 });
    await mainland.goto(server.url, { waitUntil: "domcontentloaded" });
    await mainland.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(mainland, "大陸牌");
    await clickButton(mainland, "開始計分");
    await mainland.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await mainland.waitForFunction(() => document.body.innerText.includes("今場統計"));
    let mainlandStats = await mainland.evaluate(() => document.querySelector(".id-stats")?.innerText || "");
    assert.equal(mainlandStats.includes("食糊"), false);
    assert.equal(mainlandStats.includes("自摸"), false);
    assert.equal(mainlandStats.includes("出銃"), false);
    assert.equal(mainlandStats.includes("開槓 0"), true);
    assert.equal(mainlandStats.includes("包槓 0 · 暗槓 0 · 補槓 0"), true);
    await recordMainland(mainland, "自摸", "東");
    await recordMainland(mainland, "出銃", "南", "西");
    await mainland.waitForFunction(() => document.querySelector(".id-stats")?.innerText.includes("自摸 1"));
    const mainlandRows = await mainland.evaluate(() => [...document.querySelectorAll(".id-stats-row")].map((row) => row.innerText));
    const mainlandEast = mainlandRows.find((row) => row.includes("東"));
    const mainlandSouth = mainlandRows.find((row) => row.includes("南"));
    const mainlandWest = mainlandRows.find((row) => row.includes("西"));
    mainlandStats = await mainland.evaluate(() => document.querySelector(".id-stats")?.innerText || "");
    assert.equal(mainlandEast.includes("食糊 1"), true);
    assert.equal(mainlandEast.includes("自摸 1"), true);
    assert.equal(mainlandEast.includes("出銃"), false);
    assert.equal(mainlandEast.includes("開槓 0"), true);
    assert.equal(mainlandSouth.includes("食糊 1"), true);
    assert.equal(mainlandSouth.includes("出銃 1"), true);
    assert.equal(mainlandSouth.includes("開槓 0"), true);
    assert.equal(mainlandWest.includes("食糊"), false);
    assert.equal(mainlandWest.includes("開槓 0"), true);
    assert.equal(documentHasFan(mainlandStats), false);
    await mainlandContext.close();
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

function documentHasFan(text) {
  return text.includes("8番") || text.includes("9番") || text.includes("10番");
}

const room9329 = JSON.parse(fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "room-9329.json"),
  "utf8",
));

test("今場統計 shows each person's 開槓 counts for mainland room 9329, including zeros after substitution", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await page.evaluate((state) => {
      localStorage.setItem("gd-mahjong:v1", JSON.stringify(state));
    }, canonicalGame(room9329));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelector(".id-stats")?.innerText.includes("開槓 16"));
    const rows = await page.evaluate(() => [...document.querySelectorAll(".id-stats-row")].map((row) => row.innerText));
    const byId = (id) => rows.find((row) => row.includes(id));
    const alvis = byId("ALVISY");
    const shirley = byId("SHIRLEY");
    const derek = byId("DEREK");
    const rex = byId("REXHO1985");
    const vic = byId("VIC");
    assert.equal(alvis.includes("坪輋金城武"), true);
    assert.equal(alvis.includes("開槓 16"), true);
    assert.equal(alvis.includes("包槓 8 · 暗槓 2 · 補槓 6"), true);
    assert.equal(shirley.includes("開槓 12"), true);
    assert.equal(shirley.includes("包槓 8 · 暗槓 0 · 補槓 4"), true);
    assert.equal(derek.includes("開槓 8"), true);
    assert.equal(derek.includes("包槓 7 · 暗槓 1 · 補槓 0"), true);
    assert.equal(rex.includes("我要食胡呀！"), true);
    assert.equal(rex.includes("開槓 7"), true);
    assert.equal(rex.includes("包槓 3 · 暗槓 1 · 補槓 3"), true);
    assert.equal(vic.includes("搭棚佬"), true);
    assert.equal(vic.includes("開槓 0"), true);
    assert.equal(vic.includes("包槓 0 · 暗槓 0 · 補槓 0"), true);
    const stats = await page.evaluate(() => window.gwmjRecords.currentGameStats(JSON.parse(localStorage.getItem("gd-mahjong:v1"))));
    assert.equal(stats.players.find((row) => row.id === "REXHO1985").kongs, 7);
    assert.equal(stats.players.find((row) => row.id === "VIC").kongs, 0);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("今場打完 saves the session without clearing hands, and 新開一場 does not duplicate it", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await clickButton(page, "記一手");
    await page.waitForSelector(".sheet");
    await page.$eval('.sheet button[aria-label="東"]', (button) => button.click());
    await page.$eval('.sheet button[aria-label="自摸"]', (button) => button.click());
    await page.$eval('.sheet button[aria-label="3番"]', (button) => button.click());
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null")?.hands?.length === 1);
    const playButtons = await page.evaluate(() => [...document.querySelectorAll("button")].map((button) => button.textContent.trim()));
    assert.equal(playButtons.includes("新開一場"), true);
    await clickButton(page, "結算");
    await page.waitForSelector(".sheet-footer");
    const settleButtons = await page.evaluate(() => [...document.querySelectorAll(".sheet button")].map((button) => button.textContent.trim()));
    assert.equal(settleButtons.includes("今場打完"), true);
    assert.equal(settleButtons.at(-1), "今場打完");
    await confirmFinishSession(page);
    await page.waitForFunction(() => document.body.innerText.includes("已儲存今場紀錄"));
    const afterSave = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(afterSave.hands.length, 1);
    assert.equal(afterSave.started, true);
    const firstRecords = await page.evaluate(() => window.gwmjRecords.loadRecords());
    assert.equal(firstRecords.summaries.length, 1);
    await clickButton(page, "關閉");
    await clickButton(page, "新開一場");
    await clickButton(page, "清晒重開");
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const afterReset = await page.evaluate(() => ({
      game: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
      records: JSON.parse(localStorage.getItem("gd-mahjong:records") || "[]"),
    }));
    assert.equal(afterReset.game.hands.length, 0);
    assert.equal(afterReset.records.length, 1);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("今場打完 reports failure and keeps the session when upload fails", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await clickButton(page, "記一手");
    await page.waitForSelector(".sheet");
    await page.$eval('.sheet button[aria-label="東"]', (button) => button.click());
    await page.$eval('.sheet button[aria-label="自摸"]', (button) => button.click());
    await page.$eval('.sheet button[aria-label="3番"]', (button) => button.click());
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null")?.hands?.length === 1);
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      if (request.url().includes("/api/records") && request.method() === "POST") {
        request.respond({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "server" }) });
        return;
      }
      request.continue();
    });
    await clickButton(page, "結算");
    await confirmFinishSession(page);
    await page.waitForFunction(() => document.body.innerText.includes("儲存失敗，今場未有清走"));
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.hands.length, 1);
    assert.equal(stored.started, true);
    const records = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:records") || "[]"));
    assert.equal(records.length, 0);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("starting a new game keeps the finished-game summary for month and year stats", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await lockPlayerId(page, "東", "ALVIS");
    await clickButton(page, "記一手");
    await page.waitForSelector(".sheet");
    await page.$eval('.sheet button[aria-label="東"]', (button) => button.click());
    await page.$eval('.sheet button[aria-label="自摸"]', (button) => button.click());
    await page.$eval('.sheet button[aria-label="3番"]', (button) => button.click());
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null")?.hands?.length === 1);
    await clickButton(page, "新開一場");
    await clickButton(page, "清晒重開");
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.hands.length, 0);
    assert.equal(stored.playerIds[0], "ALVIS");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    const playButtons = await page.evaluate(() => [...document.querySelectorAll("button")].map((button) => button.textContent.trim()));
    assert.equal(playButtons.includes("即時賽果"), true);
    assert.equal(playButtons.includes("長期紀錄"), false);
    const records = await page.evaluate(() => window.gwmjRecords.loadRecords());
    assert.equal(records.summaries[0].hands[0].winner, "東");
    assert.equal(records.months.length >= 1, true);
    assert.equal(records.years.length >= 1, true);
    assert.equal(records.months[0].players.some((row) => row.id === "ALVIS" && row.wins === 1), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("correct PIN restores PayMe and wrong PIN does not", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const first = await browser.newPage();
    first.on("pageerror", (err) => { throw err; });
    await first.setViewport({ width: 390, height: 844 });
    await first.goto(server.url, { waitUntil: "domcontentloaded" });
    await first.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(first, "開始計分");
    await first.waitForFunction(() => document.body.innerText.includes("記一手"));
    await lockPlayerId(first, "東", "ALVIS");
    await enterSharedRoom(first);
    await first.click('button[aria-label="PayMe 東"]');
    await first.waitForSelector('input[aria-label="PayMe PayLink 東"]');
    await first.type('input[aria-label="PayMe PayLink 東"]', "alvispay");
    await clickButton(first, "儲存 PayLink");
    await first.waitForFunction(() => document.body.innerText.includes("已加 PayMe"));
    await first.click('button[aria-label="改名 東"]');
    await first.waitForSelector('input[aria-label="玩家名 東"]');
    await first.$eval('input[aria-label="玩家名 東"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await first.type('input[aria-label="玩家名 東"]', "東仔");
    await clickButton(first, "完成");
    await confirmSeatReplaceIfAsked(first);
    await first.waitForFunction(() => document.body.innerText.includes("東仔"));
    await first.close();

    const second = await browser.newPage();
    second.on("pageerror", (err) => { throw err; });
    await second.setViewport({ width: 390, height: 844 });
    await second.goto(server.url, { waitUntil: "domcontentloaded" });
    await second.evaluate(() => localStorage.clear());
    await second.reload({ waitUntil: "domcontentloaded" });
    await second.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(second, "開始計分");
    await second.waitForFunction(() => document.body.innerText.includes("記一手"));
    await openIdSheet(second, "東");
    await fillField(second, 'input[aria-label="玩家 ID 東"]', "ALVIS");
    await fillField(second, 'input[aria-label="PIN 東"]', "0000");
    await clickButton(second, "鎖定 ID");
    await clickButton(second, "確定");
    await second.waitForFunction(() => document.body.innerText.includes("PIN 唔啱"));
    let stored = await second.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.playerIds, undefined);
    await second.$eval('input[aria-label="PIN 東"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await fillField(second, 'input[aria-label="PIN 東"]', "1234");
    await clickButton(second, "鎖定 ID");
    await clickButton(second, "確定");
    await second.waitForFunction(() => document.body.innerText.includes("東仔"));
    stored = await second.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(stored.players[0], "東仔");
    assert.equal(stored.payme[0], "https://payme.hsbc/alvispay");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("old games without IDs still load and can set an ID later", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await page.evaluate(() => {
      localStorage.setItem("gd-mahjong:v1", JSON.stringify({
        version: 1,
        players: ["東", "南", "西", "北"],
        cap: 8,
        stakeId: "256",
        started: true,
        hands: [{ id: "h1", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 3 }],
        substitutions: [],
      }));
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸 3番"));
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(before.playerIds, undefined);
    await lockPlayerId(page, "東", "ALVIS");
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(after.playerIds[0], "ALVIS");
    assert.equal(after.hands[0].declaredFan, 3);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("deleting a registered ID needs confirmation and PIN, and does not come back", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await enterSharedRoom(page);
    const names = await page.$$eval('button[aria-label^="玩家 ID "]', (buttons) => buttons.map((button) => button.getAttribute("aria-label").replace("玩家 ID ", "")));
    await enterSharedRoom(page);
    await page.click(`button[aria-label="玩家 ID ${names[0]}"]`);
    await page.waitForSelector(`input[aria-label="玩家 ID ${names[0]}"]`);
    await fillField(page, `input[aria-label="玩家 ID ${names[0]}"]`, "KEEPME");
    await fillField(page, `input[aria-label="PIN ${names[0]}"]`, "1234");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction((name) => document.querySelector(`button[aria-label="玩家 ID ${name}"]`)?.textContent.trim() === "KEEPME", {}, names[0]);

    await enterSharedRoom(page);
    await page.click(`button[aria-label="玩家 ID ${names[1]}"]`);
    await page.waitForSelector(`input[aria-label="玩家 ID ${names[1]}"]`);
    await fillField(page, `input[aria-label="玩家 ID ${names[1]}"]`, "DELME");
    await fillField(page, `input[aria-label="PIN ${names[1]}"]`, "5678");
    await page.type(`input[aria-label="ID PayMe ${names[1]}"]`, "delmelink");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction((name) => document.querySelector(`button[aria-label="玩家 ID ${name}"]`)?.textContent.trim() === "DELME", {}, names[1]);

    await enterSharedRoom(page);
    await page.click(`button[aria-label="玩家 ID ${names[2]}"]`);
    await page.waitForSelector('button[aria-label="刪除 ID DELME"]');
    await page.click('button[aria-label="刪除 ID DELME"]');
    await clickDialogButton(page, "取消");
    await page.waitForSelector('button[aria-label="刪除 ID DELME"]');

    await page.click('button[aria-label="刪除 ID DELME"]');
    await clickDialogButton(page, "刪除");
    await page.waitForSelector('input[aria-label="刪除 PIN DELME"]');
    await page.type('input[aria-label="刪除 PIN DELME"]', "0000");
    await clickButton(page, "確認刪除");
    await page.waitForFunction(() => document.body.innerText.includes("PIN 唔啱"));
    assert.equal(await page.$('button[aria-label="刪除 ID DELME"]') != null, true);

    await page.$eval('input[aria-label="刪除 PIN DELME"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type('input[aria-label="刪除 PIN DELME"]', "5678");
    await clickButton(page, "確認刪除");
    await page.waitForFunction(() => !document.querySelector('button[aria-label="刪除 ID DELME"]'));
    await page.waitForSelector('button[aria-label="揀 ID KEEPME"]');
    assert.equal(await page.$('button[aria-label="揀 ID DELME"]'), null);

    const stored = await page.evaluate(() => ({
      registry: JSON.parse(localStorage.getItem("gd-mahjong:player-ids") || "[]"),
      profiles: JSON.parse(localStorage.getItem("gd-mahjong:player-profiles") || "{}"),
      tokens: JSON.parse(localStorage.getItem("gd-mahjong:player-tokens") || "{}"),
      game: JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"),
    }));
    assert.deepEqual(stored.registry, ["KEEPME"]);
    assert.equal(stored.profiles.DELME, undefined);
    assert.equal(stored.tokens.DELME, undefined);
    assert.equal(stored.profiles.KEEPME != null, true);
    assert.equal(stored.game.playerIds[1], null);
    assert.equal(stored.game.payme?.[1] || null, null);
    assert.equal(stored.game.playerIds[0], "KEEPME");

    const listed = await page.evaluate(async () => {
      const response = await fetch("/api/players");
      return response.json();
    });
    assert.deepEqual(listed.ids, ["KEEPME"]);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await enterSharedRoom(page);
    await page.click(`button[aria-label="玩家 ID ${names[2]}"]`);
    await page.waitForSelector('button[aria-label="揀 ID KEEPME"]');
    assert.equal(await page.$('button[aria-label="揀 ID DELME"]'), null);
    const afterReload = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:player-ids") || "[]"));
    assert.deepEqual(afterReload, ["KEEPME"]);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("shared room panel shows the room code without helper text, link, or a copy button", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('input[aria-label="房號"]');
    await clickButton(page, "開共享房");
    await page.waitForFunction(() => location.search.includes("room="));
    const code = await page.evaluate(() => new URLSearchParams(location.search).get("room"));
    assert.match(code, /^[0-9]{4}$/);
    await page.waitForFunction((room) => document.body.innerText.includes(room), {}, code);
    const panel = await page.evaluate(() => {
      const section = document.querySelector(".room-panel");
      return {
        text: section ? section.innerText : "",
        buttons: [...(section?.querySelectorAll("button") || [])].map((button) => button.textContent.trim()),
      };
    });
    assert.equal(panel.text.includes(code), true);
    assert.equal(panel.text.includes("另外三位開同一個網站"), false);
    assert.equal(panel.text.includes("入呢個四位數字房號"), false);
    assert.equal(panel.text.includes("?room=" + code), false);
    assert.equal(panel.text.includes("https://"), false);
    assert.equal(panel.buttons.includes("複製連結"), false);
    assert.equal(panel.buttons.includes("已複製"), false);
    assert.equal(panel.buttons.includes("更新"), true);
    assert.equal(panel.buttons.includes("離開房間"), true);
    assert.equal(await page.evaluate(() => typeof window.gwmjRoom.copyLink), "undefined");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

async function logoutSeatId(page, name) {
  await enterSharedRoom(page);
  await page.$eval(`button[aria-label="玩家 ID ${name}"]`, (button) => button.click());
  await clickButton(page, "登出 ID");
  await clickDialogButton(page, "登出 ID");
  await page.waitForFunction(() => !document.querySelector(".dialog") && !document.querySelector(".sheet"));
}

test("logging out an ID restores the seat name and photo from before login", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開共享房");
    await page.waitForFunction(() => location.search.includes("room="));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));

    await setPlayerPhoto(page, "南");
    await lockPlayerId(page, "南", "RESTID");
    const idAvatar = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")).avatars[1]);
    assert.equal(Boolean(idAvatar), true);
    await logoutSeatId(page, "南");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 南"]')?.textContent.includes("設定 ID"));

    await renameSeat(page, "東", "阿明");
    await confirmSeatReplaceIfAsked(page);
    await page.waitForFunction(() => document.body.innerText.includes("阿明"));
    await page.click('button[aria-label="影相 阿明"]');
    await page.waitForSelector("input[data-avatar-file]", { visible: false });
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 48;
      canvas.height = 48;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#1f6feb";
      ctx.fillRect(0, 0, 48, 48);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
      const file = new File([blob], "seat.jpg", { type: "image/jpeg" });
      const input = document.querySelector("input[data-avatar-file]");
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForFunction(() => document.body.innerText.includes("係咪要取代？") || [...document.querySelectorAll("img")].some((img) => img.alt === "阿明 頭像"));
    await confirmSeatReplaceIfAsked(page);
    await page.waitForFunction(() => [...document.querySelectorAll("img")].some((img) => img.alt === "阿明 頭像"));
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    const seatAvatar = before.avatars[0];
    assert.equal(before.players[0], "阿明");
    assert.equal(Boolean(seatAvatar), true);
    assert.notEqual(seatAvatar, idAvatar);

    await openIdSheet(page, "阿明");
    await page.$eval('input[aria-label="玩家 ID 阿明"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await fillField(page, 'input[aria-label="玩家 ID 阿明"]', "RESTID");
    await fillField(page, 'input[aria-label="PIN 阿明"]', "1234");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 南"]')?.textContent.includes("睇 ID"));
    let loggedIn = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(loggedIn.players[0], "南");
    assert.equal(loggedIn.avatars[0], idAvatar);
    assert.equal(loggedIn.playerIds[0], "RESTID");
    assert.deepEqual(loggedIn.idSeatBackup[0], { name: "阿明", avatar: seatAvatar });

    await recordSelfDraw(page, "南", "3");
    await page.waitForFunction(() => document.body.innerText.includes("南 自摸 3番"));
    const scored = await page.evaluate(() => document.body.innerText);

    await logoutSeatId(page, "南");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 阿明"]')?.textContent.includes("設定 ID"));
    const restored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(restored.players[0], "阿明");
    assert.equal(restored.avatars[0], seatAvatar);
    assert.equal(restored.playerIds?.[0] || null, null);
    assert.equal(restored.idSeatBackup?.[0] || null, null);
    assert.equal(restored.hands.length, 1);
    assert.equal((await page.evaluate(() => document.body.innerText)).includes("+$24"), scored.includes("+$24"));
    const profile = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:player-profiles") || "{}"));
    assert.equal(profile.RESTID.nickname, "南");
    assert.equal(profile.RESTID.avatar, idAvatar);

    await lockPlayerId(page, "西", "PLAINID");
    await renameSeat(page, "西", "西仔");
    await confirmSeatReplaceIfAsked(page);
    await page.waitForFunction(() => document.body.innerText.includes("西仔"));
    await logoutSeatId(page, "西仔");
    const plain = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(plain.players[2], "西");
    assert.equal(plain.avatars?.[2] || null, null);
    assert.equal(plain.playerIds?.[2] || null, null);
    assert.equal(await page.$('img[alt="西 頭像"]'), null);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("setup logout restores the typed seat name and photo from before login", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await setPlayerPhoto(page, "南");
    await enterSharedRoom(page);
    await page.click('button[aria-label="玩家 ID 南"]');
    await fillField(page, 'input[aria-label="玩家 ID 南"]', "SETUPID");
    await fillField(page, 'input[aria-label="PIN 南"]', "1234");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 南"]')?.textContent.trim() === "SETUPID");
    await page.click('button[aria-label="登出 ID 南"]');
    await clickDialogButton(page, "登出 ID");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 南"]')?.textContent.includes("設定 ID"));

    const inputs = await page.$$(".name-field input");
    await inputs[0].click({ clickCount: 3 });
    await page.keyboard.press("Backspace");
    await inputs[0].type("阿明");
    await page.waitForSelector('button[aria-label="影相 阿明"]');
    await page.click('button[aria-label="影相 阿明"]');
    await page.waitForSelector("input[data-avatar-file]", { visible: false });
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 48;
      canvas.height = 48;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#1f6feb";
      ctx.fillRect(0, 0, 48, 48);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
      const input = document.querySelector("input[data-avatar-file]");
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], "seat.jpg", { type: "image/jpeg" }));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForFunction(() => document.body.innerText.includes("係咪要取代？") || [...document.querySelectorAll("img")].some((img) => img.alt === "阿明 頭像"));
    await confirmSeatReplaceIfAsked(page);
    await page.waitForFunction(() => [...document.querySelectorAll("img")].some((img) => img.alt === "阿明 頭像"));

    await enterSharedRoom(page);
    await page.click('button[aria-label="玩家 ID 阿明"]');
    await fillField(page, 'input[aria-label="玩家 ID 阿明"]', "SETUPID");
    await fillField(page, 'input[aria-label="PIN 阿明"]', "1234");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 南"]')?.textContent.trim() === "SETUPID");
    assert.equal(await page.$eval(".name-field input", (input) => input.value), "南");

    const logoutLabel = await page.$eval('button[aria-label^="登出 ID "]', (button) => button.getAttribute("aria-label"));
    await page.click(`button[aria-label="${logoutLabel}"]`);
    await clickDialogButton(page, "登出 ID");
    await page.waitForFunction(() => document.querySelector(".name-field input")?.value === "阿明");
    assert.equal(await page.$eval(".name-field input", (input) => input.value), "阿明");
    assert.equal(await page.$('img[alt="阿明 頭像"]') != null, true);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(stored.players[0], "阿明");
    assert.equal(stored.playerIds?.[0] || null, null);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

async function seedStoredGame(page, url, game) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.body.innerText.includes("開始計分") || document.body.innerText.includes("記一手") || document.body.innerText.includes("記一筆"));
  await page.evaluate((state) => {
    localStorage.setItem("gd-mahjong:v1", JSON.stringify(state));
  }, game);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction((players) => {
    try {
      const stored = JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null");
      return Boolean(stored && players.every((name, index) => stored.players?.[index] === name));
    } catch {
      return false;
    }
  }, {}, game.players);
}

async function setSeatPhoto(page, name, color = "#1f6feb") {
  await page.waitForFunction((player) => {
    return [...document.querySelectorAll("button")].some((button) => button.getAttribute("aria-label") === `影相 ${player}` || button.getAttribute("aria-label") === `重影 ${player}`);
  }, {}, name);
  await page.evaluate((player) => {
    const button = [...document.querySelectorAll("button")].find((el) => {
      const label = el.getAttribute("aria-label") || "";
      return label === `影相 ${player}` || label === `重影 ${player}`;
    });
    button.click();
  }, name);
  await page.waitForFunction(() => {
    return document.body.innerText.includes("影低") || document.body.innerText.includes("由相簿揀");
  }, { timeout: 15000 });
  const live = await page.evaluate(() => document.body.innerText.includes("影低"));
  if (live) {
    await clickButton(page, "影低");
  } else {
    await page.waitForSelector("input[data-avatar-file]", { visible: false });
    await page.evaluate(async (fill) => {
      const canvas = document.createElement("canvas");
      canvas.width = 48;
      canvas.height = 48;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, 48, 48);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
      const file = new File([blob], "seat.jpg", { type: "image/jpeg" });
      const input = document.querySelector("input[data-avatar-file]");
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, color);
  }
  await page.waitForFunction((player) => {
    return document.body.innerText.includes("係咪要取代？")
      || [...document.querySelectorAll("img")].some((img) => img.alt === `${player} 頭像`);
  }, {}, name);
  await confirmSeatReplaceIfAsked(page);
  await page.waitForFunction((player) => {
    return [...document.querySelectorAll("img")].some((img) => img.alt === `${player} 頭像`);
  }, {}, name);
}

async function substituteSeat(page, currentName, nextName, id, pin = "1234") {
  await page.click(`button[aria-label="換人 ${currentName}"]`);
  await page.waitForSelector('input[aria-label="新玩家名"]');
  await fillField(page, 'input[aria-label="新玩家名"]', nextName);
  await fillField(page, 'input[aria-label="新玩家 ID"]', id);
  await fillField(page, 'input[aria-label="新玩家 PIN"]', pin);
  await page.evaluate(() => {
    const form = [...document.querySelectorAll(".rename-form")].at(-1);
    const button = [...(form?.querySelectorAll("button") || [])].find((el) => el.textContent.trim() === "換人");
    button?.click();
  });
  await page.waitForFunction((nextId) => document.body.innerText.includes(`ID 係 ${nextId}，之後唔可以改，確定？`), {}, id.toUpperCase());
  await clickButton(page, "確定");
  await page.waitForFunction((name) => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null")?.players?.includes(name), {}, nextName);
}

test("logging out after 換人 restores the name and photo from before that ID", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await startScoring(page, server.url);
    await enterSharedRoom(page);
    await renameSeat(page, "南", "吸錢大嫂");
    await confirmSeatReplaceIfAsked(page);
    await page.waitForFunction(() => document.body.innerText.includes("吸錢大嫂"));
    await setSeatPhoto(page, "吸錢大嫂", "#c0392b");
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    const guestAvatar = before.avatars[1];
    assert.equal(Boolean(guestAvatar), true);

    await substituteSeat(page, "吸錢大嫂", "槓上自摸", "JACKY");
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(stored.players[1], "槓上自摸");
    assert.equal(stored.playerIds[1], "JACKY");
    assert.deepEqual(stored.idSeatBackup[1], { name: "吸錢大嫂", avatar: guestAvatar });
    assert.equal(stored.substitutions[0].left, "吸錢大嫂");
    assert.equal(stored.substitutions[0].leftSeatBackup, null);

    await setSeatPhoto(page, "槓上自摸", "#1f6feb");
    const jackyPhoto = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")).avatars[1]);
    assert.equal(Boolean(jackyPhoto), true);
    assert.notEqual(jackyPhoto, guestAvatar);

    await substituteSeat(page, "槓上自摸", "吸錢大嫂", "SHIRLEY", "5678");
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(stored.players[1], "吸錢大嫂");
    assert.equal(stored.playerIds[1], "SHIRLEY");
    assert.deepEqual(stored.idSeatBackup[1], { name: "槓上自摸", avatar: jackyPhoto });

    await logoutSeatId(page, "吸錢大嫂");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 槓上自摸"]')?.textContent.includes("設定 ID"));
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(stored.players[1], "槓上自摸");
    assert.equal(stored.avatars[1], jackyPhoto);
    assert.equal(stored.playerIds?.[1] || null, null);
    assert.equal(stored.idSeatBackup?.[1] || null, null);
    const profile = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:player-profiles") || "{}"));
    assert.equal(profile.SHIRLEY.nickname, "吸錢大嫂");
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("logging out a substituted ID with no saved backup returns the seat default and clears the photo", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    const avatar = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";
    await seedStoredGame(page, server.url, {
      version: 1,
      ruleId: "mainland",
      players: ["東", "吸錢大嫂", "西", "北"],
      stakeId: "20-40",
      started: true,
      hands: [{ id: "h1", kind: "draw" }],
      substitutions: [{ id: "s1", at: 1, seat: 1, left: "槓上自摸", leftId: "JACKY" }],
      playerIds: [null, "SHIRLEY", null, null],
      idLocked: [false, true, false, false],
      avatars: [null, avatar, null, null],
    });
    await page.waitForFunction(() => document.body.innerText.includes("吸錢大嫂"));
    await logoutSeatId(page, "吸錢大嫂");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 南"]')?.textContent.includes("設定 ID"));
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(stored.players[1], "南");
    assert.equal(stored.avatars?.[1] || null, null);
    assert.equal(stored.playerIds?.[1] || null, null);
    assert.deepEqual(stored.players, ["東", "南", "西", "北"]);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("an already logged-out leftover lobby seat is reset to 南 on load", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    const avatar = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await page.evaluate((state) => {
      localStorage.setItem("gd-mahjong:v1", JSON.stringify(state));
    }, {
      version: 1,
      ruleId: "mainland",
      players: ["東", "吸錢大嫂", "西", "北"],
      stakeId: "20-40",
      started: false,
      hands: [],
      substitutions: [],
      avatars: [null, avatar, null, null],
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.deepEqual(stored.players, ["東", "南", "西", "北"]);
    assert.equal(stored.avatars?.[1] || null, null);
    assert.equal(stored.playerIds, undefined);
    const names = await page.$$eval(".name-field input", (inputs) => inputs.map((input) => input.value));
    assert.deepEqual(names, ["東", "南", "西", "北"]);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("previously registered IDs stay on this browser and are not copied from the system list", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const owner = await browser.newPage();
    owner.on("pageerror", (err) => {
      throw err;
    });
    await owner.setViewport({ width: 390, height: 844 });
    await owner.goto(server.url, { waitUntil: "domcontentloaded" });
    await owner.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await enterSharedRoom(owner);
    await owner.click('button[aria-label="玩家 ID 東"]');
    await owner.waitForSelector('input[aria-label="玩家 ID 東"]');
    await fillField(owner, 'input[aria-label="玩家 ID 東"]', "ALVIS");
    await fillField(owner, 'input[aria-label="PIN 東"]', "1234");
    await clickButton(owner, "鎖定 ID");
    await clickButton(owner, "確定");
    await owner.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 東"]')?.textContent.trim() === "ALVIS");
    await enterSharedRoom(owner);
    await owner.click('button[aria-label="玩家 ID 南"]');
    await owner.waitForSelector('button[aria-label="揀 ID ALVIS"]');

    const listed = await owner.evaluate(async () => {
      const response = await fetch("/api/players");
      return response.json();
    });
    assert.deepEqual(listed.ids, ["ALVIS"]);

    const freshContext = await browser.createBrowserContext();
    const fresh = await freshContext.newPage();
    fresh.on("pageerror", (err) => {
      throw err;
    });
    await fresh.setViewport({ width: 390, height: 844 });
    await fresh.goto(server.url, { waitUntil: "domcontentloaded" });
    await fresh.evaluate(() => {
      localStorage.setItem("gd-mahjong:player-ids", JSON.stringify(["ALVIS", "OTHER"]));
    });
    await fresh.reload({ waitUntil: "domcontentloaded" });
    await fresh.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await enterSharedRoom(fresh);
    await fresh.click('button[aria-label="玩家 ID 東"]');
    await fresh.waitForSelector('input[aria-label="玩家 ID 東"]');
    await fresh.waitForFunction(() => !document.body.innerText.includes("以前登記過嘅 ID"));
    assert.equal(await fresh.$('button[aria-label="揀 ID ALVIS"]'), null);
    assert.equal(await fresh.$('button[aria-label="揀 ID OTHER"]'), null);
    const cleaned = await fresh.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:player-ids") || "[]"));
    assert.deepEqual(cleaned, []);

    await fillField(fresh, 'input[aria-label="玩家 ID 東"]', "ALVIS");
    await fresh.evaluate(() => [...document.querySelectorAll("button")].find((button) => button.textContent.trim() === "鎖定 ID")?.click());
    await fresh.waitForFunction(() => document.body.innerText.includes("請輸入 4 位數字 PIN"));
    await fillField(fresh, 'input[aria-label="PIN 東"]', "0000");
    await clickButton(fresh, "鎖定 ID");
    await clickButton(fresh, "確定");
    await fresh.waitForFunction(() => document.body.innerText.includes("PIN 唔啱"));
    await fresh.$eval('input[aria-label="PIN 東"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await fillField(fresh, 'input[aria-label="PIN 東"]', "1234");
    await clickButton(fresh, "鎖定 ID");
    await clickButton(fresh, "確定");
    await fresh.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 東"]')?.textContent.trim() === "ALVIS");
    await enterSharedRoom(fresh);
    await fresh.click('button[aria-label="玩家 ID 南"]');
    await fresh.waitForSelector('button[aria-label="揀 ID ALVIS"]');
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("ID long-term records show lifetime wins, fan, losses, and money", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await enterSharedRoom(page);
    await page.click('button[aria-label="玩家 ID 東"]');
    await page.waitForSelector('input[aria-label="玩家 ID 東"]');
    await fillField(page, 'input[aria-label="玩家 ID 東"]', "ALVIS");
    await fillField(page, 'input[aria-label="PIN 東"]', "1234");
    await clickButton(page, "鎖定 ID");
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.querySelector('button[aria-label="玩家 ID 東"]')?.textContent.includes("睇 ID"));

    await recordGuangdongWin(page, { winner: "東", winBy: "自摸", fan: "5" });
    await recordGuangdongWin(page, { winner: "南", winBy: "出銃", discarder: "東", fan: "4" });
    await recordGuangdongWin(page, { winner: "西", winBy: "包自摸", discarder: "東", fan: "10" });
    await recordGuangdongWin(page, { winner: "南", winBy: "自摸", fan: "6" });
    await clickButton(page, "流局");
    await clickButton(page, "記低");
    await recordGuangdongWin(page, { winner: "東", winBy: "出銃", discarder: "南", fan: "9" });

    await clickButton(page, "新開一場");
    await clickButton(page, "清晒重開");
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    const playButtons = await page.evaluate(() => [...document.querySelectorAll("button")].map((button) => button.textContent.trim()));
    assert.equal(playButtons.includes("即時賽果"), true);
    assert.equal(playButtons.includes("長期紀錄"), false);

    await enterSharedRoom(page);
    await page.$eval('button[aria-label="玩家 ID 東"]', (button) => button.click());
    await page.waitForFunction(() => document.body.innerText.includes("個人紀錄"));
    assert.equal(await page.evaluate(() => document.body.innerText.includes("睇長期紀錄")), false);
    await clickButton(page, "個人紀錄");
    await page.waitForFunction(() => document.body.innerText.includes("累積 · ALVIS"));
    const text = await page.evaluate(() => document.querySelector('[aria-label="累積紀錄 ALVIS 廣東牌"]')?.innerText || "");
    const mainlandText = await page.evaluate(() => document.querySelector('[aria-label="累積紀錄 ALVIS 大陸牌"]')?.innerText || "");
    const sheetText = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("食糊鋪數 2"), true);
    assert.equal(text.includes("每鋪食糊嘅番數 5番、8番"), true);
    const guangdongLines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    const guangdongLossAt = guangdongLines.indexOf("輸咗 3 鋪，「其中出銃 1 鋪」，「輸自摸 1 鋪」。");
    assert.equal(guangdongLossAt >= 0, true);
    assert.equal(guangdongLines[guangdongLossAt + 1], "包自摸 1 鋪");
    assert.equal(guangdongLines.includes("輸咗 3 鋪"), false);
    assert.equal(guangdongLines.includes("其中出銃 1 鋪"), false);
    assert.equal(guangdongLines.includes("輸自摸 1 鋪"), false);
    assert.equal(text.includes("出銃包括包自摸。"), false);
    assert.equal(text.includes("自摸 0 鋪, 食出銃 0 鋪"), false);
    assert.equal(text.includes("開槓收"), false);
    assert.equal(text.includes("輸槓支出"), false);
    assert.equal(mainlandText.includes("食糊鋪數 0"), true);
    const mainlandLines = mainlandText.split("\n").map((line) => line.trim()).filter(Boolean);
    assert.equal(mainlandLines.includes("自摸 0 鋪, 食出銃 0 鋪"), true);
    const mainlandLossAt = mainlandLines.indexOf("輸咗 0 鋪，「其中出銃 0 鋪」，「輸自摸 0 鋪」。");
    assert.equal(mainlandLossAt >= 0, true);
    assert.equal(mainlandLines[mainlandLossAt + 1], "包自摸 0 鋪");
    assert.equal(mainlandLines[mainlandLossAt + 2], "開槓收");
    assert.equal(mainlandLines[mainlandLossAt + 3], "包槓 0 · 暗槓 0 · 補槓 0");
    assert.equal(mainlandLines[mainlandLossAt + 4], "輸槓支出");
    assert.equal(mainlandLines[mainlandLossAt + 5], "包槓 0 · 暗槓 0 · 補槓 0");
    assert.equal(mainlandText.includes("出銃包括包自摸。"), false);
    assert.equal(mainlandText.includes("每鋪食糊嘅番數"), false);
    assert.equal(sheetText.includes("廣東牌"), true);
    assert.equal(sheetText.includes("大陸牌"), true);
    assert.equal(sheetText.includes("第 1 手 · 東 自摸 5番"), true);
    assert.equal(sheetText.includes("第 2 手 · 南 食糊 4番 · 東出銃"), true);
    assert.equal(sheetText.includes("第 3 手 · 西 食糊 10番 · 東包自摸"), true);
    assert.equal(sheetText.includes("第 6 手 · 東 食糊 9番 · 南出銃"), true);
    const records = await page.evaluate(() => window.gwmjRecords.loadPlayerRecords("ALVIS"));
    const money = records.byRule.guangdong.lifetime.money;
    assert.equal(text.includes("累積贏輸 " + (money > 0 ? "+" : "") + "$" + money), true);
    assert.equal(records.byRule.guangdong.lifetime.wins, 2);
    assert.deepEqual(records.byRule.guangdong.lifetime.winFans, [5, 8]);
    assert.equal(records.byRule.guangdong.lifetime.losses, 3);
    assert.equal(records.byRule.guangdong.lifetime.discardLosses, 1);
    assert.equal(records.byRule.guangdong.lifetime.baoSelfDrawLosses, 1);
    assert.equal(records.byRule.guangdong.lifetime.selfDrawLosses, 1);
    assert.equal(records.byRule.mainland.lifetime.wins, 0);
    assert.equal(records.byRule.mainland.lifetime.money, 0);
    await page.screenshot({ path: "/tmp/id-lifetime-records.png", fullPage: true });
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("Guangdong Jackpot option, in-game pot, cut, and undo", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    let setupText = await page.evaluate(() => document.body.innerText);
    assert.equal(setupText.includes("Jackpot"), false);
    await clickButton(page, "10番封頂");
    await page.waitForFunction(() => document.body.innerText.includes("Jackpot"));
    await clickButton(page, "Jackpot");
    await page.waitForFunction(() => document.body.innerText.includes("八抽一") && document.body.innerText.includes("十抽一"));
    await page.evaluate(() => {
      const legend = [...document.querySelectorAll("legend")].find((el) => el.textContent.trim() === "Jackpot");
      legend?.scrollIntoView({ block: "center" });
    });
    await page.screenshot({ path: "/opt/cursor/artifacts/jackpot-option.png" });
    await clickButton(page, "八抽一");
    await clickButton(page, "10番 128");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("Jackpot $0"));
    await recordGuangdongWin(page, { winner: "東", winBy: "出銃", discarder: "南", fan: 8 });
    await page.waitForFunction(() => document.body.innerText.includes("Jackpot $8"));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: "/opt/cursor/artifacts/jackpot-ingame.png" });
    const afterWin = await page.evaluate(() => document.body.innerText);
    assert.equal(afterWin.includes("+$56"), true);
    assert.equal(afterWin.includes("Jackpot 抽 $8"), true);
    await clickButton(page, "撤銷上一手");
    await page.waitForFunction(() => document.body.innerText.includes("Jackpot $0"));
  } finally {
    await browser.close();
    await server.close();
  }
});

async function headerRowMetrics(page) {
  return page.evaluate(() => {
    const chip = document.querySelector(".table-chip");
    const actions = document.querySelector(".header-actions");
    const top = document.querySelector(".header-top");
    const buttons = [...document.querySelectorAll(".header-btn")].map((button) => button.textContent.trim());
    if (!chip || !actions || !top) return null;
    const chipBox = chip.getBoundingClientRect();
    const actionsBox = actions.getBoundingClientRect();
    const topBox = top.getBoundingClientRect();
    const overlap = Math.min(chipBox.bottom, actionsBox.bottom) - Math.max(chipBox.top, actionsBox.top);
    return {
      buttons,
      chipText: chip.textContent.trim(),
      sameRow: overlap > 8,
      chipLeftOfButtons: chipBox.right <= actionsBox.left + 1,
      topHeight: topBox.height,
      questionMark: document.body.innerText.includes("打幾大?"),
      chipFont: Number.parseFloat(getComputedStyle(chip).fontSize),
      buttonFont: Number.parseFloat(getComputedStyle(document.querySelector(".header-btn")).fontSize),
      bodyFont: Number.parseFloat(getComputedStyle(document.body).fontSize),
    };
  });
}

test("in-game header keeps status and buttons on one phone-width row", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const setupText = await page.evaluate(() => document.body.innerText);
    assert.equal(setupText.includes("打幾大"), true);
    assert.equal(setupText.includes("打幾大?"), false);
    assert.equal(await page.$(".table-chip"), null);

    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    let header = await headerRowMetrics(page);
    assert.equal(header.questionMark, false);
    assert.deepEqual(header.buttons, ["番數表", "打幾大", "開房"]);
    assert.equal(header.chipText.includes("8番封頂"), true);
    assert.equal(header.sameRow, true);
    assert.equal(header.chipLeftOfButtons, true);
    assert.equal(header.buttonFont < header.bodyFont, true);
    assert.equal(header.chipFont < header.buttonFont, true);

    await clickButton(page, "打幾大");
    await page.waitForFunction(() => document.querySelector(".sheet-header h2")?.textContent.trim() === "打幾大");
    await clickButton(page, "10番封頂");
    await clickButton(page, "Jackpot");
    await clickButton(page, "八抽一");
    await clickButton(page, "完成");
    await page.waitForFunction(() => document.querySelector(".table-chip")?.textContent.includes("Jackpot"));
    header = await headerRowMetrics(page);
    assert.equal(header.chipText.includes("Jackpot"), true);
    assert.equal(header.chipText.includes("八抽一"), true);
    assert.equal(header.sameRow, true);
    assert.equal(header.chipLeftOfButtons, true);

    await page.setViewport({ width: 320, height: 844 });
    header = await headerRowMetrics(page);
    assert.equal(header.sameRow, true);
    assert.equal(header.chipLeftOfButtons, true);
    assert.deepEqual(header.buttons, ["番數表", "打幾大", "開房"]);

    await page.setViewport({ width: 390, height: 844 });
    await clickButton(page, "新開一場");
    await clickDialogButton(page, "清晒重開");
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    header = await headerRowMetrics(page);
    assert.equal(header.questionMark, false);
    assert.deepEqual(header.buttons, ["打幾大", "開房"]);
    assert.equal(header.sameRow, true);
    assert.equal(header.chipLeftOfButtons, true);
    await page.setViewport({ width: 320, height: 844 });
    header = await headerRowMetrics(page);
    assert.equal(header.sameRow, true);
    assert.deepEqual(header.buttons, ["打幾大", "開房"]);
  } finally {
    await browser.close();
    await server.close();
  }
});

async function visibleListState(page, selector) {
  return page.evaluate((listSelector) => {
    const list = document.querySelector(listSelector);
    if (!list) return null;
    const items = [...list.children];
    const box = list.getBoundingClientRect();
    const visible = items.filter((item) => {
      const rect = item.getBoundingClientRect();
      return rect.bottom > box.top + 1 && rect.top < box.bottom - 1;
    }).map((item) => item.innerText);
    return {
      count: items.length,
      visibleCount: visible.length,
      visible,
      first: items[0]?.innerText || "",
      canScroll: list.scrollHeight > list.clientHeight + 1,
      scrollTop: list.scrollTop,
    };
  }, selector);
}

test("Jackpot 紀錄 and 統計 show the newest 3 hands until the list is scrolled", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "10番封頂");
    await clickButton(page, "Jackpot");
    await clickButton(page, "八抽一");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));

    const winners = ["東", "南", "西", "北", "東"];
    for (const winner of winners) {
      await recordGuangdongWin(page, { winner, winBy: "自摸", fan: "3" });
      await page.waitForFunction((name) => document.body.innerText.includes(name + " 自摸 3番"), {}, winner);
    }
    await page.waitForFunction(() => document.querySelectorAll(".hand-list .hand").length === 5);
    await page.waitForFunction(() => document.querySelectorAll(".jackpot-moves li").length === 5);

    let hands = await visibleListState(page, ".hand-list");
    let jackpot = await visibleListState(page, "section[aria-labelledby='jackpot-moves-heading'] .jackpot-moves");
    assert.equal(hands.count, 5);
    assert.equal(jackpot.count, 5);
    assert.equal(hands.visibleCount, 3);
    assert.equal(jackpot.visibleCount, 3);
    assert.equal(hands.canScroll, true);
    assert.equal(jackpot.canScroll, true);
    assert.equal(hands.first.includes("第 5 鋪"), true);
    assert.equal(jackpot.first.includes("第 5 鋪"), true);
    assert.equal(hands.visible.some((text) => text.includes("第 1 鋪")), false);
    assert.equal(jackpot.visible.some((text) => text.includes("第 1 鋪")), false);

    await page.evaluate(() => {
      document.querySelector(".hand-list").scrollTop = document.querySelector(".hand-list").scrollHeight;
      document.querySelector("section[aria-labelledby='jackpot-moves-heading'] .jackpot-moves").scrollTop = 9999;
    });
    hands = await visibleListState(page, ".hand-list");
    jackpot = await visibleListState(page, "section[aria-labelledby='jackpot-moves-heading'] .jackpot-moves");
    assert.equal(hands.visible.some((text) => text.includes("第 1 鋪")), true);
    assert.equal(jackpot.visible.some((text) => text.includes("第 1 鋪")), true);

    const oldestTitle = await page.evaluate(() => {
      const oldest = [...document.querySelectorAll(".hand-list .hand")].find((hand) => hand.innerText.includes("第 1 鋪"));
      return oldest?.querySelector(".hand-title")?.textContent.trim() || "";
    });
    await page.click(`button[aria-label="改正 ${oldestTitle}"]`);
    await page.waitForSelector(".sheet");
    await clickSheetChoice(page, "幾多番", "4番");
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => document.body.innerText.includes("自摸 4番"));

    await clickButton(page, "撤銷上一手");
    await page.waitForFunction(() => document.querySelectorAll(".hand-list .hand").length === 4);
    await clickButton(page, "還原");
    await page.waitForFunction(() => document.querySelectorAll(".hand-list .hand").length === 5);

    await page.evaluate(() => {
      document.querySelector(".hand-list").scrollTop = document.querySelector(".hand-list").scrollHeight;
    });
    const deleteTitle = await page.evaluate(() => {
      const oldest = [...document.querySelectorAll(".hand-list .hand")].find((hand) => hand.innerText.includes("第 1 鋪"));
      return oldest?.querySelector(".hand-title")?.textContent.trim() || "";
    });
    await page.click(`button[aria-label="刪除 ${deleteTitle}"]`);
    await page.waitForSelector(".dialog");
    await page.evaluate(() => {
      const dialog = document.querySelector(".dialog");
      [...(dialog?.querySelectorAll("button") || [])].find((el) => el.textContent.trim() === "刪除")?.click();
    });
    await page.waitForFunction(() => document.querySelectorAll(".hand-list .hand").length === 4);
    const remaining = await page.evaluate(() => [...document.querySelectorAll(".hand-list .hand")].map((hand) => hand.innerText));
    assert.equal(remaining.some((text) => text.includes(deleteTitle)), false);
    assert.equal(remaining.length, 4);
  } finally {
    await browser.close();
    await server.close();
  }
});

async function controlState(page, label) {
  return page.evaluate((text) => {
    const buttons = [...document.querySelectorAll("button")].filter((button) => button.textContent.trim() === text);
    return {
      count: buttons.length,
      disabled: buttons.length > 0 && buttons.every((button) => button.disabled),
    };
  }, label);
}

test("after 今場打完, 改正, 刪除, and 流局 stay gray until 新開一場", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await recordGuangdongWin(page, { winner: "東", winBy: "自摸", fan: "3" });
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null")?.hands?.length === 1);
    assert.equal((await controlState(page, "流局")).disabled, false);
    assert.equal((await controlState(page, "改正")).disabled, false);
    assert.equal((await controlState(page, "刪除")).disabled, false);
    assert.equal((await controlState(page, "新開一場")).disabled, false);

    await clickButton(page, "結算");
    await confirmFinishSession(page);
    await page.waitForFunction(() => document.body.innerText.includes("已儲存今場紀錄"));
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll(".sheet button")].find((el) => el.textContent.trim() === "今場打完");
      return Boolean(button && button.disabled);
    });
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(saved.sessionSaved, true);
    assert.equal(saved.hands.length, 1);
    await clickButton(page, "關閉");
    await page.waitForFunction(() => {
      const draw = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "流局");
      return Boolean(draw && draw.disabled);
    });
    assert.equal((await controlState(page, "流局")).disabled, true);
    assert.equal((await controlState(page, "改正")).disabled, true);
    assert.equal((await controlState(page, "刪除")).disabled, true);
    assert.equal((await controlState(page, "新開一場")).disabled, false);
    assert.equal((await controlState(page, "記一手")).disabled, false);

    await clickButton(page, "結算");
    const settleLocked = await page.evaluate(() => {
      const button = [...document.querySelectorAll(".sheet button")].find((el) => el.textContent.trim() === "今場打完");
      return Boolean(button && button.disabled);
    });
    assert.equal(settleLocked, true);
    await clickButton(page, "關閉");

    await clickButton(page, "新開一場");
    await clickButton(page, "清晒重開");
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    const afterReset = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(afterReset.sessionSaved, undefined);
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await recordGuangdongWin(page, { winner: "南", winBy: "自摸", fan: "4" });
    assert.equal((await controlState(page, "流局")).disabled, false);
    assert.equal((await controlState(page, "改正")).disabled, false);
    assert.equal((await controlState(page, "刪除")).disabled, false);
    await clickButton(page, "結算");
    const nextSession = await page.evaluate(() => {
      const button = [...document.querySelectorAll(".sheet button")].find((el) => el.textContent.trim() === "今場打完");
      return Boolean(button && !button.disabled);
    });
    assert.equal(nextSession, true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("after 今場打完, a mainland 雙響 stays locked", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await recordMainlandDiscard(page, ["東", "西"], "南");
    await page.waitForFunction(() => document.body.innerText.includes("東、西 食糊 · 南出銃 · 雙響"));
    await clickButton(page, "結算");
    await confirmFinishSession(page);
    await page.waitForFunction(() => document.body.innerText.includes("已儲存今場紀錄"));
    await clickButton(page, "關閉");
    await page.waitForFunction(() => {
      const edit = [...document.querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === "改正 東、西 食糊 · 南出銃 · 雙響");
      return Boolean(edit && edit.disabled);
    });
    assert.equal((await controlState(page, "改正")).disabled, true);
    assert.equal((await controlState(page, "刪除")).disabled, true);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(saved.sessionSaved, true);
    assert.deepEqual(saved.hands[0].winnerIds, [0, 2]);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("shared room locks 今場打完, 改正, 刪除, and 流局 on every phone", { timeout: 90000 }, async () => {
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
    await host.goto(server.url, { waitUntil: "domcontentloaded" });
    await host.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(host, "開共享房");
    await host.waitForFunction(() => location.search.includes("room=") && Boolean(document.querySelector("img.site-banner")));
    const code = await host.evaluate(() => new URLSearchParams(location.search).get("room"));
    await guest.goto(server.url, { waitUntil: "domcontentloaded" });
    await guest.waitForSelector('input[aria-label="房號"]');
    await guest.click('input[aria-label="房號"]');
    await guest.type('input[aria-label="房號"]', code);
    await clickButton(guest, "入房");
    await guest.waitForFunction(() => location.search.includes("room="), { timeout: 8000 });
    await clickButton(host, "開始計分");
    await host.waitForFunction(() => document.body.innerText.includes("記一手"));
    await guest.waitForFunction(() => document.body.innerText.includes("記一手"), { timeout: 8000 });
    await recordGuangdongWin(host, { winner: "東", winBy: "自摸", fan: "3" });
    await guest.waitForFunction(() => document.body.innerText.includes("東 自摸 3番"), { timeout: 8000 });

    await clickButton(host, "結算");
    await confirmFinishSession(host);
    await host.waitForFunction(() => document.body.innerText.includes("已儲存今場紀錄"));
    await clickButton(host, "關閉");
    await guest.waitForFunction(() => {
      const draw = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "流局");
      const edit = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "改正");
      const remove = [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "刪除");
      return Boolean(draw?.disabled && edit?.disabled && remove?.disabled);
    }, { timeout: 8000 });
    await clickButton(guest, "結算");
    await guest.waitForFunction(() => {
      const button = [...document.querySelectorAll(".sheet button")].find((el) => el.textContent.trim() === "今場打完");
      return Boolean(button && button.disabled);
    });
    const guestState = await guest.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null"));
    assert.equal(guestState.sessionSaved, true);
    assert.equal((await controlState(guest, "新開一場")).disabled, false);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("mainland long-term records show 包槓, 暗槓, and 補槓 counts", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await recordMainland(page, "包槓", "東", "南");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null")?.hands?.length === 1);
    await recordMainland(page, "暗槓", "東");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null")?.hands?.length === 2);
    await recordMainland(page, "補槓", "東");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null")?.hands?.length === 3);
    await lockPlayerId(page, "東", "ALVIS");
    await clickButton(page, "結算");
    await confirmFinishSession(page);
    await page.waitForFunction(() => document.body.innerText.includes("已儲存今場紀錄"));
    await clickButton(page, "關閉");
    await enterSharedRoom(page);
    await page.$eval('button[aria-label="玩家 ID 東"]', (button) => button.click());
    await clickButton(page, "個人紀錄");
    await page.waitForFunction(() => document.body.innerText.includes("累積 · ALVIS"));
    const mainlandText = await page.evaluate(() => document.querySelector('[aria-label="累積紀錄 ALVIS 大陸牌"]')?.innerText || "");
    const guangdongText = await page.evaluate(() => document.querySelector('[aria-label="累積紀錄 ALVIS 廣東牌"]')?.innerText || "");
    assert.equal(mainlandText.includes("開槓收"), true);
    assert.equal(mainlandText.includes("包槓 1 · 暗槓 1 · 補槓 1"), true);
    assert.equal(mainlandText.includes("輸槓支出"), true);
    const mainlandKongLines = mainlandText.split("\n").map((line) => line.trim()).filter(Boolean);
    const mainlandKongLossAt = mainlandKongLines.findIndex((line) => line.startsWith("輸咗 ") && line.includes("「其中出銃 ") && line.includes("「輸自摸 "));
    assert.equal(mainlandKongLossAt >= 0, true);
    assert.equal(mainlandKongLines[mainlandKongLossAt + 1], "包自摸 0 鋪");
    assert.equal(mainlandKongLines[mainlandKongLossAt + 2], "開槓收");
    assert.equal(mainlandKongLines[mainlandKongLossAt + 3], "包槓 1 · 暗槓 1 · 補槓 1");
    assert.equal(mainlandKongLines[mainlandKongLossAt + 4], "輸槓支出");
    assert.equal(mainlandKongLines[mainlandKongLossAt + 5], "包槓 0 · 暗槓 0 · 補槓 0");
    assert.equal(mainlandText.includes("包自摸 0 鋪"), true);
    assert.equal(mainlandText.includes("出銃包括包自摸。"), false);
    assert.equal(guangdongText.includes("包槓"), false);
    assert.equal(guangdongText.includes("開槓收"), false);
    assert.equal(guangdongText.includes("輸槓支出"), false);
    assert.equal(guangdongText.includes("出銃包括包自摸。"), false);
    const records = await page.evaluate(() => window.gwmjRecords.loadPlayerRecords("ALVIS"));
    assert.equal(records.byRule.mainland.lifetime.exposedKongs, 1);
    assert.equal(records.byRule.mainland.lifetime.concealedKongs, 1);
    assert.equal(records.byRule.mainland.lifetime.addedKongs, 1);
    assert.equal(records.byRule.mainland.lifetime.paidExposedKongs, 0);
    assert.equal(records.byRule.mainland.lifetime.paidConcealedKongs, 0);
    assert.equal(records.byRule.mainland.lifetime.paidAddedKongs, 0);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("user ID records hide a leftover local duplicate of room 8469", { timeout: 90000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  const game = canonicalGame(room8469);
  const remote = finishedGameSummary(game, {
    finishedAt: "2026-12-27T20:51:38.610Z",
    roomCode: "8469",
  });
  const localDuplicate = finishedGameSummary(game, {
    finishedAt: "2026-12-27T20:51:38.610Z",
    roomCode: null,
  });
  try {
    const saved = await fetch(`${server.url}/api/records`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ game, roomCode: "8469", summary: remote }),
    });
    assert.equal(saved.status, 201);
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.evaluate((duplicate) => {
      localStorage.setItem("gd-mahjong:records", JSON.stringify([duplicate]));
    }, localDuplicate);
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await lockPlayerId(page, "東", "ALVISY");
    await enterSharedRoom(page);
    await page.$eval('button[aria-label="玩家 ID 東"]', (button) => button.click());
    await clickButton(page, "個人紀錄");
    await page.waitForFunction(() => document.body.innerText.includes("累積 · ALVISY"));
    const sheet = await page.evaluate(() => document.body.innerText);
    const records = await page.evaluate(() => window.gwmjRecords.loadPlayerRecords("ALVISY"));
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:records") || "[]"));
    assert.equal(records.summaries.length, 1);
    assert.equal(records.summaries[0].id, remote.id);
    assert.equal(records.summaries[0].hands.length, 122);
    assert.equal(records.byRule.mainland.lifetime.wins, 27);
    assert.equal(records.byRule.mainland.lifetime.money, 460);
    assert.equal(records.summaries[0].players.find((row) => row.id === "ALVISY").money, 460);
    assert.equal((sheet.match(/房 8469/g) || []).length, 1);
    assert.equal(sheet.includes("食糊鋪數 27"), true);
    assert.equal(sheet.includes("食糊鋪數 54"), false);
    assert.equal(sheet.includes("累積贏輸 +$460"), true);
    const alvisyMainland = await page.evaluate(() => document.querySelector('[aria-label="累積紀錄 ALVISY 大陸牌"]')?.innerText || "");
    const alvisyLines = alvisyMainland.split("\n").map((line) => line.trim()).filter(Boolean);
    assert.equal(alvisyLines.includes("自摸 7 鋪, 食出銃 20 鋪"), true);
    const alvisyLossAt = alvisyLines.indexOf("輸咗 37 鋪，「其中出銃 24 鋪」，「輸自摸 13 鋪」。");
    assert.equal(alvisyLossAt >= 0, true);
    assert.equal(alvisyLines[alvisyLossAt + 1], "包自摸 0 鋪");
    assert.equal(alvisyLines[alvisyLossAt + 2], "開槓收");
    assert.equal(alvisyLines[alvisyLossAt + 3], "包槓 9 · 暗槓 1 · 補槓 8");
    assert.equal(alvisyLines[alvisyLossAt + 4], "輸槓支出");
    assert.equal(alvisyLines[alvisyLossAt + 5], "包槓 5 · 暗槓 3 · 補槓 9");
    assert.deepEqual(stored.map((row) => row.id), [remote.id]);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("future mainland 20/40 games use the newly agreed self-draw and 包槓 amounts", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "20/40");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await recordMainland(page, "自摸", "東");
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸"));
    await page.waitForFunction(() => document.body.innerText.includes("+$120"));
    await recordMainland(page, "包槓", "南", "西");
    await page.waitForFunction(() => document.body.innerText.includes("南 包槓 · 西打出"));
    const text = await page.evaluate(() => document.body.innerText);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(text.includes("+$120"), true);
    assert.equal(text.includes("+$60"), true);
    assert.equal(stored.hands[0].scoreVersion, 3);
    assert.equal(stored.hands[1].scoreVersion, 3);
    assert.equal(stored.stakeId, "20-40");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("an in-progress mainland 20/40 game keeps old hand amounts and uses new amounts afterwards", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await seedStoredGame(page, server.url, {
      version: 1,
      ruleId: "mainland",
      players: ["東", "南", "西", "北"],
      stakeId: "20-40",
      started: true,
      hands: [
        { id: "old-self", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null },
      ],
      substitutions: [],
    });
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸"));
    let text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("+$60"), true);
    assert.equal(text.includes("+$120"), false);
    await recordMainland(page, "自摸", "南");
    await page.waitForFunction(() => document.body.innerText.includes("南 自摸"));
    text = await page.evaluate(() => document.body.innerText);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(stored.hands[0].scoreVersion, undefined);
    assert.equal(stored.hands[1].scoreVersion, 3);
    assert.equal(text.includes("+$20"), true);
    assert.equal(text.includes("+$100"), true);
    assert.equal(text.includes("−$60"), true);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("reopening room 8469 still shows the stored mainland 20/40 seat totals", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await seedStoredGame(page, server.url, room8469);
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    const text = await page.evaluate(() => document.body.innerText);
    const stats = await page.evaluate(() => window.gwmjRecords.currentGameStats(JSON.parse(localStorage.getItem("gd-mahjong:v1"))));
    assert.equal(text.includes("+$460"), true);
    assert.equal(stats.players.find((row) => row.id === "ALVISY").money, 460);
    assert.equal(stats.players.find((row) => row.id === "DEREK").money, -300);
    assert.equal(stats.players.find((row) => row.id === "JACKY").money, -300);
    assert.equal(stats.players.find((row) => row.id === "REXHO1985").money, -20);
    assert.equal(stats.players.find((row) => row.id === "SHIRLEY").money, -80);
    assert.equal(stats.players.find((row) => !row.id && row.nickname === "吸錢大嫂").money, 240);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("homepage ID login saves settings and ranks shared sessions", { timeout: 120000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("ID 登入"));
    await clickButton(page, "ID 登入");
    await page.waitForSelector('input[aria-label="首頁玩家 ID"]');
    await page.type('input[aria-label="首頁玩家 ID"]', "HOME1");
    await page.type('input[aria-label="首頁 PIN"]', "1234");
    await clickButton(page, "登入");
    await page.waitForFunction(() => document.body.innerText.includes("ID 係 HOME1，之後唔可以改，確定？"));
    await clickButton(page, "確定");
    await page.waitForFunction(() => document.body.innerText.includes("已登入 HOME1"));
    const homeButtons = await page.evaluate(() => [...document.querySelectorAll(".home-account-actions button")].map((button) => button.textContent.trim()));
    assert.deepEqual(homeButtons, ["設定", "個人紀錄", "排名榜", "登出"]);
    await clickButton(page, "個人紀錄");
    await page.waitForFunction(() => document.body.innerText.includes("累積 · HOME1"));
    const homeRecords = await page.evaluate(() => document.body.innerText);
    assert.equal(homeRecords.includes("廣東牌"), true);
    assert.equal(homeRecords.includes("大陸牌"), true);
    await clickButton(page, "關閉");
    await clickButton(page, "排名榜");
    await page.waitForFunction(() => document.body.innerText.includes("未有同你打過牌嘅完場紀錄。"));
    await clickButton(page, "關閉");
    await clickButton(page, "設定");
    await page.waitForSelector('input[aria-label="設定名"]');
    await page.$eval('input[aria-label="設定名"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type('input[aria-label="設定名"]', "阿東");
    await page.type('input[aria-label="設定 PayMe"]', "homepay");
    await clickButton(page, "儲存");
    await page.waitForFunction(() => document.body.innerText.includes("已儲存。之後任何房間用呢個 ID 都會用呢個名同 PayMe。"));
    const storedProfile = await pool.query(`select nickname, payme from player_ids where id = $1`, ["HOME1"]);
    assert.equal(storedProfile.rows[0].nickname, "阿東");
    assert.equal(storedProfile.rows[0].payme, "https://payme.hsbc/homepay");
    await clickButton(page, "關閉");

    await page.evaluate(async () => {
      await fetch("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "MING", pin: "5678", nickname: "南" }),
      });
      await fetch("/api/records", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          summary: {
            id: "home-rank-1",
            finishedAt: "2027-01-02T04:00:00.000Z",
            roomCode: "6203",
            ruleId: "guangdong",
            players: [
              { id: "HOME1", nickname: "阿東", money: 24 },
              { id: "MING", nickname: "南", money: -24 },
              { id: null, nickname: "阿東", money: 0 },
            ],
            hands: [],
          },
        }),
      });
    });
    await clickButton(page, "排名榜");
    await page.waitForFunction(() => document.body.innerText.includes("1. 阿東"));
    const rankingText = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    const rankingYear = await page.evaluate(() => document.querySelector('[aria-label="排名榜年份"] [aria-checked="true"]')?.textContent.trim() || "");
    const rankingRule = await page.evaluate(() => document.querySelector('[aria-label="排名榜玩法"] [aria-checked="true"]')?.textContent.trim() || "");
    assert.equal(rankingYear, "2027年");
    assert.equal(rankingRule, "廣東牌");
    assert.equal(rankingText.includes("HOME1"), true);
    assert.equal(rankingText.includes("MING"), true);
    assert.equal(rankingText.includes("+$24") || rankingText.includes("+$24"), true);
    assert.equal(rankingText.includes("payme.hsbc"), false);
    assert.equal(rankingText.includes("5678"), false);
    await clickButton(page, "關閉");

    await page.waitForSelector('button[aria-label="坐底 東"]');
    await page.click('button[aria-label="坐底 東"]');
    await page.waitForFunction(() => {
      const stored = JSON.parse(localStorage.getItem("gd-mahjong:v1") || "null");
      return stored?.playerIds?.[0] === "HOME1" && stored?.players?.[0] === "阿東" && stored?.payme?.[0] === "https://payme.hsbc/homepay";
    });

    const otherBrowser = await launch();
    try {
      const other = await otherBrowser.newPage();
      other.on("pageerror", (err) => {
        throw err;
      });
      await other.setViewport({ width: 390, height: 844 });
      await other.goto(server.url, { waitUntil: "domcontentloaded" });
      await other.waitForFunction(() => document.body.innerText.includes("ID 登入"));
      await clickButton(other, "ID 登入");
      await other.waitForSelector('input[aria-label="首頁玩家 ID"]');
      await other.type('input[aria-label="首頁玩家 ID"]', "HOME1");
      await other.type('input[aria-label="首頁 PIN"]', "1234");
      await clickButton(other, "登入");
      await other.waitForFunction(() => document.body.innerText.includes("已登入 HOME1"));
      await clickButton(other, "設定");
      await other.waitForSelector('input[aria-label="設定名"]');
      const otherSettings = await other.evaluate(() => ({
        name: document.querySelector('input[aria-label="設定名"]')?.value || "",
        payme: document.querySelector('input[aria-label="設定 PayMe"]')?.value || "",
        text: document.querySelector(".sheet")?.innerText || "",
      }));
      assert.equal(otherSettings.name, "阿東");
      assert.equal(otherSettings.payme, "homepay");
      assert.equal(otherSettings.text.includes("mingpay"), false);
    } finally {
      await otherBrowser.close();
    }
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("future mainland 10/20 games use the newly agreed self-draw and 包槓 amounts", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await recordMainland(page, "自摸", "東");
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸"));
    await page.waitForFunction(() => document.body.innerText.includes("+$60"));
    await recordMainland(page, "包槓", "南", "西");
    await page.waitForFunction(() => document.body.innerText.includes("南 包槓 · 西打出"));
    const text = await page.evaluate(() => document.body.innerText);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(text.includes("+$60"), true);
    assert.equal(text.includes("+$30"), true);
    assert.equal(stored.hands[0].scoreVersion, 3);
    assert.equal(stored.hands[1].scoreVersion, 3);
    assert.equal(stored.stakeId, "10-20");
  } finally {
    await browser.close();
    await server.close();
  }
});

test("an in-progress mainland 10/20 game keeps old hand amounts and uses new amounts afterwards", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await seedStoredGame(page, server.url, {
      version: 1,
      ruleId: "mainland",
      players: ["東", "南", "西", "北"],
      stakeId: "10-20",
      started: true,
      hands: [
        { id: "old-self", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, scoreVersion: 2 },
      ],
      substitutions: [],
    });
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸"));
    let text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("+$30"), true);
    assert.equal(text.includes("+$60"), false);
    await recordMainland(page, "自摸", "南");
    await page.waitForFunction(() => document.body.innerText.includes("南 自摸"));
    text = await page.evaluate(() => document.body.innerText);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(stored.hands[0].scoreVersion, 2);
    assert.equal(stored.hands[1].scoreVersion, 3);
    assert.equal(text.includes("+$10"), true);
    assert.equal(text.includes("+$50"), true);
    assert.equal(text.includes("−$30"), true);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("correcting an old mainland 10/20 hand keeps the original scoreVersion 2 amounts", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await seedStoredGame(page, server.url, {
      version: 1,
      ruleId: "mainland",
      players: ["東", "南", "西", "北"],
      stakeId: "10-20",
      started: true,
      hands: [
        { id: "old-bao", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 },
      ],
      substitutions: [],
    });
    await page.waitForFunction(() => document.body.innerText.includes("東 食糊 · 南包自摸"));
    let text = await page.evaluate(() => document.body.innerText);
    assert.equal(text.includes("+$30"), true);
    assert.equal(text.includes("+$60"), false);
    await page.click('button[aria-label="改正 東 食糊 · 南包自摸"]');
    await page.waitForSelector(".sheet");
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => document.body.innerText.includes("東 食糊 · 南包自摸"));
    text = await page.evaluate(() => document.body.innerText);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gd-mahjong:v1")));
    assert.equal(stored.hands[0].scoreVersion, 2);
    assert.equal(text.includes("+$30"), true);
    assert.equal(text.includes("−$30"), true);
    assert.equal(text.includes("+$60"), false);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("ranking board splits Guangdong and mainland by year and defaults to 2027", { timeout: 120000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.evaluate(async () => {
      await fetch("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "RANK1", pin: "1234", nickname: "東仔" }),
      });
      await fetch("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "MING", pin: "5678", nickname: "南", payme: "https://payme.hsbc/mingpay" }),
      });
      const records = [
        {
          id: "rank-gd-2027",
          finishedAt: "2027-01-02T04:00:00.000Z",
          roomCode: "1111",
          ruleId: "guangdong",
          players: [
            { id: "RANK1", nickname: "東仔", money: 40 },
            { id: "MING", nickname: "南", money: -40 },
          ],
          hands: [],
        },
        {
          id: "rank-ml-2027",
          finishedAt: "2027-03-01T04:00:00.000Z",
          roomCode: "2222",
          ruleId: "mainland",
          players: [
            { id: "RANK1", nickname: "東仔", money: 80 },
            { id: "MING", nickname: "南", money: -80 },
          ],
          hands: [],
        },
        {
          id: "rank-gd-2026",
          finishedAt: "2026-12-20T04:00:00.000Z",
          roomCode: "3333",
          ruleId: "guangdong",
          players: [
            { id: "RANK1", nickname: "東仔", money: 12 },
            { id: "BOB", nickname: "西", money: -12 },
          ],
          hands: [],
        },
        {
          id: "rank-old-2027",
          finishedAt: "2027-02-01T00:00:00.000Z",
          roomCode: "4444",
          players: [
            { id: "RANK1", nickname: "東仔", money: 8 },
            { id: "MING", nickname: "南", money: -8 },
          ],
          hands: [],
        },
      ];
      for (const summary of records) {
        await fetch("/api/records", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ summary }),
        });
      }
    });
    await clickButton(page, "ID 登入");
    await page.waitForSelector('input[aria-label="首頁玩家 ID"]');
    await page.type('input[aria-label="首頁玩家 ID"]', "RANK1");
    await page.type('input[aria-label="首頁 PIN"]', "1234");
    await clickButton(page, "登入");
    await page.waitForFunction(() => document.body.innerText.includes("已登入 RANK1"));
    await clickButton(page, "排名榜");
    await page.waitForFunction(() => document.querySelector('[aria-label="排名榜 銀碼排名 廣東牌 2027"]'));
    const defaultYear = await page.evaluate(() => document.querySelector('[aria-label="排名榜年份"] [aria-checked="true"]')?.textContent.trim() || "");
    const defaultRule = await page.evaluate(() => document.querySelector('[aria-label="排名榜玩法"] [aria-checked="true"]')?.textContent.trim() || "");
    const guangdong2027 = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(defaultYear, "2027年");
    assert.equal(defaultRule, "廣東牌");
    assert.equal(guangdong2027.includes("+$48"), true);
    assert.equal(guangdong2027.includes("+$80"), false);
    assert.equal(guangdong2027.includes("BOB"), false);
    assert.equal(guangdong2027.includes("payme.hsbc"), false);
    assert.equal(guangdong2027.includes("5678"), false);

    await page.evaluate(() => {
      const button = [...document.querySelectorAll('.sheet [aria-label="排名榜玩法"] button')]
        .find((el) => el.textContent.trim() === "大陸牌");
      button?.click();
    });
    await page.waitForFunction(() => document.querySelector('[aria-label="排名榜 銀碼排名 大陸牌 2027"]'));
    const mainland2027 = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(mainland2027.includes("+$80"), true);
    assert.equal(mainland2027.includes("+$48"), false);

    await clickButton(page, "2026年");
    await page.waitForFunction(() => document.body.innerText.includes("2026年未有同你打過嘅大陸牌完場紀錄。"));
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('.sheet [aria-label="排名榜玩法"] button')]
        .find((el) => el.textContent.trim() === "廣東牌");
      button?.click();
    });
    await page.waitForFunction(() => document.querySelector('[aria-label="排名榜 銀碼排名 廣東牌 2026"]'));
    const guangdong2026 = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(guangdong2026.includes("+$12"), true);
    assert.equal(guangdong2026.includes("BOB"), true);
    assert.equal(guangdong2026.includes("MING"), false);
    assert.equal(guangdong2026.includes("+$48"), false);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});

test("ranking board shows 參與場數, 自摸排名, and mainland 開槓排名", { timeout: 120000 }, async () => {
  const pool = openDatabase();
  const server = await startApp(pool);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.evaluate(async () => {
      await fetch("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "RANK2", pin: "1234", nickname: "東仔" }),
      });
      await fetch("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "MING", pin: "5678", nickname: "南" }),
      });
      const records = [
        {
          id: "rank-stats-gd-2027",
          finishedAt: "2027-01-02T04:00:00.000Z",
          roomCode: "5555",
          ruleId: "guangdong",
          players: [
            { id: "RANK2", nickname: "東仔", money: 24 },
            { id: "MING", nickname: "南", money: -24 },
          ],
          hands: [
            {
              id: "gd-self",
              kind: "win",
              winBy: "self-draw",
              winnerPlayerId: "RANK2",
              seatPlayerIds: ["RANK2", "MING", "SAI", "BAK"],
            },
            {
              id: "gd-bao",
              kind: "win",
              winBy: "bao-self-draw",
              winnerPlayerId: "RANK2",
              discarderPlayerId: "MING",
              seatPlayerIds: ["RANK2", "MING", "SAI", "BAK"],
            },
            {
              id: "gd-draw",
              kind: "draw",
              seatPlayerIds: ["RANK2", "MING", "SAI", "BAK"],
            },
            {
              id: "gd-discard",
              kind: "win",
              winBy: "discard",
              winnerPlayerId: "MING",
              discarderPlayerId: "SAI",
              seatPlayerIds: ["RANK2", "MING", "SAI", "BAK"],
            },
          ],
        },
        {
          id: "rank-stats-ml-2027",
          finishedAt: "2027-03-01T04:00:00.000Z",
          roomCode: "6666",
          ruleId: "mainland",
          players: [
            { id: "RANK2", nickname: "東仔", money: 50 },
            { id: "MING", nickname: "南", money: -50 },
          ],
          hands: [
            {
              id: "ml-exposed",
              kind: "kong",
              kongBy: "exposed",
              playerPlayerId: "RANK2",
              discarderPlayerId: "MING",
              seatPlayerIds: ["RANK2", "MING", "SAI", "BAK"],
            },
            {
              id: "ml-concealed",
              kind: "kong",
              kongBy: "concealed",
              playerPlayerId: "MING",
              seatPlayerIds: ["RANK2", "MING", "SAI", "BAK"],
            },
            {
              id: "ml-added",
              kind: "kong",
              kongBy: "added",
              playerPlayerId: "RANK2",
              seatPlayerIds: ["RANK2", "MING", "SAI", "BAK"],
            },
            {
              id: "ml-self",
              kind: "win",
              winBy: "self-draw",
              winnerPlayerId: "MING",
              seatPlayerIds: ["RANK2", "MING", "SAI", "BAK"],
            },
          ],
        },
      ];
      for (const summary of records) {
        await fetch("/api/records", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ summary }),
        });
      }
    });
    await clickButton(page, "ID 登入");
    await page.waitForSelector('input[aria-label="首頁玩家 ID"]');
    await page.type('input[aria-label="首頁玩家 ID"]', "RANK2");
    await page.type('input[aria-label="首頁 PIN"]', "1234");
    await clickButton(page, "登入");
    await page.waitForFunction(() => document.body.innerText.includes("已登入 RANK2"));
    await clickButton(page, "排名榜");
    await page.waitForFunction(() => document.querySelector('[aria-label="排名榜 銀碼排名 廣東牌 2027"]'));
    const moneyText = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(moneyText.includes("參與場數 1"), true);
    assert.equal(moneyText.includes("+$24"), true);

    await clickButton(page, "自摸排名");
    await page.waitForFunction(() => document.querySelector('[aria-label="排名榜 自摸排名 廣東牌 2027"]'));
    const selfDrawText = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(selfDrawText.includes("總自摸 1 次"), true);
    assert.equal(selfDrawText.includes("平均 4 鋪自摸一次"), true);
    assert.equal(selfDrawText.includes("未有平均"), true);
    assert.equal(selfDrawText.includes("包自摸另外記，唔計入自摸"), true);

    await clickButton(page, "開槓排名");
    await page.waitForFunction(() => document.body.innerText.includes("廣東牌唔記槓，開槓排名只適用大陸牌。"));
    const guangdongKongText = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(guangdongKongText.includes("總開槓"), false);

    await page.evaluate(() => {
      const button = [...document.querySelectorAll('.sheet [aria-label="排名榜玩法"] button')]
        .find((el) => el.textContent.trim() === "大陸牌");
      button?.click();
    });
    await page.waitForFunction(() => document.querySelector('[aria-label="排名榜 開槓排名 大陸牌 2027"]'));
    const kongText = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
    assert.equal(kongText.includes("總開槓 2 次"), true);
    assert.equal(kongText.includes("包槓 1 · 暗槓 0 · 補槓 1"), true);
    assert.equal(kongText.includes("包槓 0 · 暗槓 1 · 補槓 0"), true);
    assert.equal(kongText.includes("參與場數 1"), true);
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});
