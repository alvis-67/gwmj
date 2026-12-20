import assert from "node:assert/strict";
import test from "node:test";
import { canonicalPayme, canonicalPaymeInput, canonicalPaymeList, paymeIdentity } from "../lib/payme.mjs";
import { canonicalGame } from "../lib/game-state.mjs";

test("personal PayMe PayLinks are accepted and other URLs are rejected", () => {
  assert.equal(canonicalPayme("payme.hsbc/eastplayer"), "https://payme.hsbc/eastplayer");
  assert.equal(canonicalPayme(" https://payme.hsbc/eastplayer "), "https://payme.hsbc/eastplayer");
  assert.equal(canonicalPayme("http://payme.hsbc.com.hk/eastplayer"), "https://payme.hsbc.com.hk/eastplayer");
  assert.equal(
    canonicalPayme("https://qr.payme.hsbc.com.hk/2/AbCdEf123"),
    "https://qr.payme.hsbc.com.hk/2/AbCdEf123",
  );
  assert.equal(canonicalPayme("https://example.com/eastplayer"), null);
  assert.equal(canonicalPayme("javascript:alert(1)"), null);
  assert.equal(canonicalPayme("https://payme.hsbc/"), null);
  assert.equal(canonicalPayme(""), null);
  assert.equal(canonicalPaymeInput("eastplayer"), "https://payme.hsbc/eastplayer");
  assert.equal(canonicalPaymeInput("https://payme.hsbc/eastplayer"), "https://payme.hsbc/eastplayer");
  assert.equal(canonicalPaymeInput("payme.hsbc/eastplayer"), "https://payme.hsbc/eastplayer");
  assert.equal(canonicalPaymeInput("https://qr.payme.hsbc.com.hk/2/AbCdEf123"), "https://qr.payme.hsbc.com.hk/2/AbCdEf123");
  assert.equal(canonicalPaymeInput(""), null);
  assert.deepEqual(canonicalPaymeList(["payme.hsbc/a", "nope", null, "payme.hsbc/d"]), [
    "https://payme.hsbc/a",
    null,
    null,
    "https://payme.hsbc/d",
  ]);
});

test("PayMe identity treats https, www, and a trailing slash as the same link", () => {
  const key = "https://payme.hsbc/eastplayer";
  assert.equal(paymeIdentity("eastplayer"), null);
  assert.equal(paymeIdentity("payme.hsbc/eastplayer"), key);
  assert.equal(paymeIdentity("https://payme.hsbc/eastplayer"), key);
  assert.equal(paymeIdentity("https://www.payme.hsbc/eastplayer/"), key);
  assert.equal(paymeIdentity("http://www.payme.hsbc/eastplayer/"), key);
  assert.equal(paymeIdentity("https://payme.hsbc.com.hk/eastplayer"), "https://payme.hsbc.com.hk/eastplayer");
  assert.equal(paymeIdentity("https://www.payme.hsbc.com.hk/eastplayer/"), "https://payme.hsbc.com.hk/eastplayer");
});

test("old games without PayMe still load, and a leaving player keeps their PayLink", () => {
  const plain = canonicalGame({
    version: 1,
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [],
    substitutions: [],
  });
  assert.equal(plain.payme, undefined);

  const withLinks = canonicalGame({
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [],
    payme: ["payme.hsbc/east", "https://evil.example/x", null, "payme.hsbc/north"],
    substitutions: [{
      id: "s1",
      at: 0,
      seat: 1,
      left: "南",
      leftPayme: "payme.hsbc/south",
    }],
  });
  assert.deepEqual(withLinks.payme, [
    "https://payme.hsbc/east",
    null,
    null,
    "https://payme.hsbc/north",
  ]);
  assert.equal(withLinks.substitutions[0].leftPayme, "https://payme.hsbc/south");
  assert.deepEqual(canonicalGame(withLinks), withLinks);
});
