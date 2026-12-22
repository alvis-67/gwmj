import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { startApp } from "./support.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function pngSize(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    colorType: buf[25],
  };
}

test("home screen icon is a 180px opaque PNG linked from the only HTML page", async () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png" sizes="180x180" \/>/);
  assert.match(html, /<link rel="icon" href="\/favicon\.png" type="image\/png" sizes="32x32" \/>/);
  assert.equal(html.includes("apple-mobile-web-app-title"), true);
  assert.equal(html.includes("data:image/svg+xml"), false);

  const apple = pngSize(path.join(root, "apple-touch-icon.png"));
  assert.deepEqual({ width: apple.width, height: apple.height }, { width: 180, height: 180 });
  assert.equal(apple.colorType, 2, "apple-touch-icon must be opaque RGB");

  const favicon = pngSize(path.join(root, "favicon.png"));
  assert.deepEqual({ width: favicon.width, height: favicon.height }, { width: 32, height: 32 });
  assert.equal(favicon.colorType, 2, "favicon must be opaque RGB");

  const server = await startApp(null);
  try {
    const page = await fetch(server.url);
    const body = await page.text();
    assert.equal(page.status, 200);
    assert.match(body, /rel="apple-touch-icon"/);

    const icon = await fetch(`${server.url}/apple-touch-icon.png`);
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get("content-type"), "image/png");
    const bytes = Buffer.from(await icon.arrayBuffer());
    assert.equal(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true);
  } finally {
    await server.close();
  }
});
