import assert from "node:assert/strict";
import test from "node:test";
import puppeteer from "puppeteer-core";
import { startApp } from "./support.mjs";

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

async function setPlayerPhoto(page, name) {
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
  await page.waitForFunction(() => {
    return document.body.innerText.includes("影低") || document.body.innerText.includes("由相簿揀");
  }, { timeout: 15000 });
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

async function sheetChoiceState(page, legend) {
  return page.evaluate((group) => {
    const fieldset = [...document.querySelectorAll(".sheet fieldset")].find((el) => el.querySelector("legend")?.textContent === group);
    const buttons = [...(fieldset?.querySelectorAll("button") || [])];
    const sheet = document.querySelector(".sheet");
    const body = document.querySelector(".sheet-body");
    return {
      title: document.querySelector("#sheet-title")?.textContent || "",
      buttons: buttons.map((button) => {
        const name = button.querySelector("span:not(.avatar-face)")?.textContent || "";
        const img = button.querySelector("img.avatar-face");
        const placeholder = button.querySelector(".avatar-face.is-placeholder");
        const nameBox = button.querySelector("span:not(.avatar-face)")?.getBoundingClientRect();
        return {
          label: button.getAttribute("aria-label"),
          name,
          photo: Boolean(img),
          photoAlt: img?.getAttribute("alt") || "",
          placeholder: placeholder?.textContent || "",
          nameVisible: Boolean(nameBox && nameBox.width > 8 && nameBox.height > 8),
        };
      }),
      overflowX: Math.max(
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
        (sheet?.scrollWidth || 0) - (sheet?.clientWidth || 0),
        (body?.scrollWidth || 0) - (body?.clientWidth || 0),
      ),
    };
  }, legend);
}

function assertPlayerChoices(state, expected) {
  assert.equal(state.buttons.length, expected.length, state.title);
  for (const item of expected) {
    const button = state.buttons.find((entry) => entry.label === item.label);
    assert.ok(button, `${state.title} ${item.label}`);
    assert.equal(button.name.includes(item.name), true, `${item.label} name`);
    assert.equal(button.nameVisible, true, `${item.label} readable`);
    if (item.photo) {
      assert.equal(button.photo, true, `${item.label} photo`);
      assert.equal(button.photoAlt, `${item.name} 頭像`);
    } else {
      assert.equal(button.photo, false, `${item.label} no photo`);
      assert.equal(button.placeholder, item.name.trim().charAt(0));
    }
  }
  assert.equal(state.overflowX <= 1, true, `${state.title} overflow ${state.overflowX}`);
}

test("Guangdong record and correction sheets show player avatars beside names", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 360, height: 740 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await setPlayerPhoto(page, "東");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一手"));
    await page.click('button[aria-label="改名 南"]');
    await page.waitForSelector('input[aria-label="玩家名 南"]');
    await page.$eval('input[aria-label="玩家名 南"]', (input) => {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.type('input[aria-label="玩家名 南"]', "我要食胡呀！");
    await clickButton(page, "完成");
    await page.waitForFunction(() => document.body.innerText.includes("我要食胡呀！"));

    await clickButton(page, "記一手");
    await page.waitForSelector(".sheet");
    assert.equal(await page.evaluate(() => document.querySelector("#sheet-title")?.textContent), "記一手");
    assertPlayerChoices(await sheetChoiceState(page, "邊個食糊"), [
      { label: "東", name: "東", photo: true },
      { label: "我要食胡呀！", name: "我要食胡呀！", photo: false },
      { label: "西", name: "西", photo: false },
      { label: "北", name: "北", photo: false },
    ]);
    const winBy = await sheetChoiceState(page, "點贏");
    assert.equal(winBy.buttons.every((button) => button.photo === false && button.placeholder === ""), true);
    const fans = await sheetChoiceState(page, "幾多番");
    assert.equal(fans.buttons.every((button) => button.photo === false && button.placeholder === ""), true);

    await clickSheetChoice(page, "邊個食糊", "東");
    await clickSheetChoice(page, "點贏", "出銃");
    await page.waitForFunction(() => [...document.querySelectorAll(".sheet legend")].some((el) => el.textContent === "邊個出銃"));
    assertPlayerChoices(await sheetChoiceState(page, "邊個出銃"), [
      { label: "我要食胡呀！", name: "我要食胡呀！", photo: false },
      { label: "西", name: "西", photo: false },
      { label: "北", name: "北", photo: false },
    ]);
    await clickSheetChoice(page, "邊個出銃", "西");
    await clickSheetChoice(page, "幾多番", "3番");
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => document.body.innerText.includes("東 食糊 3番"));

    const history = await page.evaluate(() => ({
      avatars: document.querySelectorAll(".hand-list .avatar-face").length,
      title: document.querySelector(".hand-title")?.textContent || "",
    }));
    assert.equal(history.avatars, 0);
    assert.equal(history.title.includes("東"), true);

    await page.click('button[aria-label^="改正 "]');
    await page.waitForSelector(".sheet");
    assert.equal(await page.evaluate(() => document.querySelector("#sheet-title")?.textContent), "改正呢手");
    assertPlayerChoices(await sheetChoiceState(page, "邊個食糊"), [
      { label: "東", name: "東", photo: true },
      { label: "我要食胡呀！", name: "我要食胡呀！", photo: false },
      { label: "西", name: "西", photo: false },
      { label: "北", name: "北", photo: false },
    ]);
    assertPlayerChoices(await sheetChoiceState(page, "邊個出銃"), [
      { label: "我要食胡呀！", name: "我要食胡呀！", photo: false },
      { label: "西", name: "西", photo: false },
      { label: "北", name: "北", photo: false },
    ]);
  } finally {
    await browser.close();
    await server.close();
  }
});

test("mainland record and correction sheets show avatars on every player choice", { timeout: 90000 }, async () => {
  const server = await startApp(null);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", (err) => {
      throw err;
    });
    await page.setViewport({ width: 360, height: 740 });
    await page.goto(server.url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("開始計分"));
    await clickButton(page, "大陸牌");
    await setPlayerPhoto(page, "南");
    await clickButton(page, "開始計分");
    await page.waitForFunction(() => document.body.innerText.includes("記一筆"));

    await clickButton(page, "記一筆");
    await page.waitForSelector(".sheet");
    assert.equal(await page.evaluate(() => document.querySelector("#sheet-title")?.textContent), "記一筆");
    const kinds = await sheetChoiceState(page, "記咩");
    assert.equal(kinds.buttons.every((button) => button.photo === false && button.placeholder === ""), true);

    await clickSheetChoice(page, "記咩", "出銃");
    await page.waitForFunction(() => [...document.querySelectorAll(".sheet legend")].some((el) => el.textContent === "邊個食糊"));
    assertPlayerChoices(await sheetChoiceState(page, "邊個食糊"), [
      { label: "東", name: "東", photo: false },
      { label: "南", name: "南", photo: true },
      { label: "西", name: "西", photo: false },
      { label: "北", name: "北", photo: false },
    ]);
    await clickSheetChoice(page, "邊個食糊", "東");
    await page.waitForFunction(() => [...document.querySelectorAll(".sheet legend")].some((el) => el.textContent === "邊個出銃"));
    assertPlayerChoices(await sheetChoiceState(page, "邊個出銃"), [
      { label: "南 出銃", name: "南", photo: true },
      { label: "西 出銃", name: "西", photo: false },
      { label: "北 出銃", name: "北", photo: false },
    ]);
    await clickButton(page, "關閉");

    await clickButton(page, "記一筆");
    await page.waitForSelector(".sheet");
    await clickSheetChoice(page, "記咩", "包自摸");
    await clickSheetChoice(page, "邊個食糊", "東");
    await page.waitForFunction(() => [...document.querySelectorAll(".sheet legend")].some((el) => el.textContent === "邊個包自摸"));
    assertPlayerChoices(await sheetChoiceState(page, "邊個包自摸"), [
      { label: "南 包自摸", name: "南", photo: true },
      { label: "西 包自摸", name: "西", photo: false },
      { label: "北 包自摸", name: "北", photo: false },
    ]);
    await clickButton(page, "關閉");

    await clickButton(page, "記一筆");
    await page.waitForSelector(".sheet");
    await clickSheetChoice(page, "記咩", "包槓");
    await page.waitForFunction(() => [...document.querySelectorAll(".sheet legend")].some((el) => el.textContent === "邊個槓"));
    assertPlayerChoices(await sheetChoiceState(page, "邊個槓"), [
      { label: "東", name: "東", photo: false },
      { label: "南", name: "南", photo: true },
      { label: "西", name: "西", photo: false },
      { label: "北", name: "北", photo: false },
    ]);
    await clickSheetChoice(page, "邊個槓", "南");
    await page.waitForFunction(() => [...document.querySelectorAll(".sheet legend")].some((el) => el.textContent === "邊個打出"));
    assertPlayerChoices(await sheetChoiceState(page, "邊個打出"), [
      { label: "東 打出", name: "東", photo: false },
      { label: "西 打出", name: "西", photo: false },
      { label: "北 打出", name: "北", photo: false },
    ]);
    await clickSheetChoice(page, "邊個打出", "東 打出");
    await clickButton(page, "確認入帳");
    await page.waitForFunction(() => document.body.innerText.includes("南 包槓"));

    const history = await page.evaluate(() => document.querySelectorAll(".hand-list .avatar-face").length);
    assert.equal(history, 0);

    await page.click('button[aria-label^="改正 "]');
    await page.waitForSelector(".sheet");
    assert.equal(await page.evaluate(() => document.querySelector("#sheet-title")?.textContent), "改正呢筆");
    assertPlayerChoices(await sheetChoiceState(page, "邊個槓"), [
      { label: "東", name: "東", photo: false },
      { label: "南", name: "南", photo: true },
      { label: "西", name: "西", photo: false },
      { label: "北", name: "北", photo: false },
    ]);
    assertPlayerChoices(await sheetChoiceState(page, "邊個打出"), [
      { label: "東 打出", name: "東", photo: false },
      { label: "西 打出", name: "西", photo: false },
      { label: "北 打出", name: "北", photo: false },
    ]);
  } finally {
    await browser.close();
    await server.close();
  }
});
