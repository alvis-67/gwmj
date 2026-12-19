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

async function recordSelfDraw(page, name, fan) {
  await clickButton(page, "記一手");
  await page.waitForSelector(".sheet");
  await page.click(`.sheet button[aria-label="${name}"]`);
  await page.click('.sheet button[aria-label="自摸"]');
  await page.click(`.sheet button[aria-label="${fan}番"]`);
  await clickButton(page, "確認入帳");
}

async function recordMainland(page, kind, player, extra) {
  await clickButton(page, "記一筆");
  await page.waitForSelector(".sheet");
  await page.click(`.sheet button[aria-label="${kind}"]`);
  await page.click(`.sheet button[aria-label="${player}"]`);
  if (extra) {
    const discardLabel = kind === "明槓" ? `${extra} 打出` : `${extra} 出銃`;
    await page.click(`.sheet button[aria-label="${discardLabel}"]`);
  }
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
    assert.equal(setupText.includes("打幾大?"), true);
    assert.equal(setupText.includes("台面"), false);
    for (const stake of ["10番 1024", "10番 512", "10番 256", "10番 128"]) {
      assert.equal(setupText.includes(stake), true, stake);
    }
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    const gameText = await page.evaluate(() => document.body.innerText);
    assert.equal(gameText.includes("打幾大?"), true);
    assert.equal(gameText.includes("台面"), false);
    await recordSelfDraw(page, "東", "3");
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸 3番"));
    await page.waitForFunction(() => document.body.innerText.includes("+$24"));
  } finally {
    await browser.close();
    await server.close();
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
    assert.equal(text.includes("廣東牌計分"), true);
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
    await page.waitForFunction(() => document.body.innerText.includes("大陸牌計分"));
    const setupText = await page.evaluate(() => document.body.innerText);
    assert.equal(setupText.includes("打幾大?"), true);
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
    assert.equal(gameText.includes("+$30"), true);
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
    await host.waitForFunction(() => document.body.innerText.includes("入呢個四位數字房號"));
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
    await host.waitForFunction(() => location.search.includes("room="));
    const code = await host.evaluate(() => new URLSearchParams(location.search).get("room"));
    assert.match(code, /^[0-9]{4}$/);
    await host.waitForFunction(() => document.body.innerText.includes("大陸牌計分"));

    await guest.goto(server.url, { waitUntil: "domcontentloaded" });
    await guest.waitForSelector('input[aria-label="房號"]');
    await guest.click('input[aria-label="房號"]');
    await guest.type('input[aria-label="房號"]', code);
    await clickButton(guest, "入房");
    await guest.waitForFunction(() => document.body.innerText.includes("大陸牌計分"), { timeout: 8000 });

    await clickButton(host, "開始計分");
    await host.waitForFunction(() => document.body.innerText.includes("記一筆"));
    await guest.waitForFunction(() => document.body.innerText.includes("記一筆"), { timeout: 8000 });
    await recordMainland(host, "明槓", "東", "南");
    await host.waitForFunction(() => document.body.innerText.includes("東 明槓 · 南打出"));
    await guest.waitForFunction(() => document.body.innerText.includes("東 明槓 · 南打出"), { timeout: 8000 });
    await guest.waitForFunction(() => document.body.innerText.includes("+$20"), { timeout: 8000 });
  } finally {
    await browser.close();
    await server.close();
    await pool.end();
  }
});
