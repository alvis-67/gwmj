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
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await recordSelfDraw(page, "東", "3");
    await page.waitForFunction(() => document.body.innerText.includes("東 自摸 3番"));
    await page.waitForFunction(() => document.body.innerText.includes("+$24"));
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
    assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    await host.waitForFunction(() => window.gwmjRoom.version === 1);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    assert.equal(await host.evaluate(() => window.gwmjRoom.version), 1);

    await guest.goto(server.url + "/?room=" + code, { waitUntil: "domcontentloaded" });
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
