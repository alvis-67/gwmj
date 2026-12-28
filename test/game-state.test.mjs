import assert from "node:assert/strict";
import test from "node:test";
import { canonicalGame } from "../lib/game-state.mjs";
import { parseRoomCode, randomRoomCode } from "../lib/room-code.mjs";

function game(overrides = {}) {
  return {
    version: 1,
    ruleId: "guangdong",
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [],
    substitutions: [],
    ...overrides,
  };
}

test("canonical game keeps a discard, a self-draw, a draw, and a substitution", () => {
  const state = canonicalGame(game({
    cap: 10,
    stakeId: "五一",
    players: [" 東 ", "南", "西", "北"],
    hands: [
      { id: "h1", kind: "win", winnerId: 1, winBy: "discard", discarderId: 0, declaredFan: 4 },
      { id: "h2", kind: "draw" },
      { id: "h3", kind: "win", winnerId: 2, winBy: "self-draw", discarderId: null, declaredFan: 10 },
    ],
    substitutions: [{ id: "s1", at: 2, seat: 3, left: " 北 " }],
  }));
  assert.equal(state.stakeId, "256");
  assert.equal(state.players[0], "東");
  assert.equal(state.hands[2].declaredFan, 10);
  assert.equal(state.substitutions[0].left, "北");
  assert.deepEqual(canonicalGame(state), state);
});

test("canonical Guangdong game keeps 包自摸", () => {
  const state = canonicalGame(game({
    hands: [
      { id: "h1", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 2, declaredFan: 5 },
    ],
  }));
  assert.equal(state.hands[0].winBy, "bao-self-draw");
  assert.equal(state.hands[0].discarderId, 2);
  assert.deepEqual(canonicalGame(state), state);
  assert.equal(canonicalGame(game({
    hands: [{ id: "h", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 0, declaredFan: 3 }],
  })), null);
  assert.equal(canonicalGame(game({
    hands: [{ id: "h", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: null, declaredFan: 3 }],
  })), null);
});

test("canonical mainland game keeps 包自摸 and rejects a missing responsible player", () => {
  const state = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    hands: [{ id: "h", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 1, scoreVersion: 2 }],
    substitutions: [],
  });
  assert.equal(state.hands[0].winBy, "bao-self-draw");
  assert.equal(state.hands[0].discarderId, 1);
  assert.equal(state.hands[0].scoreVersion, 2);
  assert.deepEqual(canonicalGame(state), state);
  assert.equal(canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "20-40",
    started: true,
    hands: [{ id: "h", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: 0, scoreVersion: 2 }],
    substitutions: [],
  }), null);
  assert.equal(canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    hands: [{ id: "h", kind: "win", winnerId: 0, winBy: "bao-self-draw", discarderId: null, scoreVersion: 2 }],
    substitutions: [],
  }), null);
});

test("canonical game rejects broken hands and stakes", () => {
  assert.equal(canonicalGame(game({
    hands: [{ id: "h", kind: "win", winnerId: 0, winBy: "discard", discarderId: 0, declaredFan: 3 }],
  })), null);
  assert.equal(canonicalGame(game({
    hands: [{ id: "h", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: 1, declaredFan: 3 }],
  })), null);
  assert.equal(canonicalGame(game({
    hands: [{ id: "h", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 2 }],
  })), null);
  assert.equal(canonicalGame(game({ cap: 9 })), null);
  assert.equal(canonicalGame(game({ stakeId: "64" })), null);
  assert.equal(canonicalGame(game({ players: ["東", "南", "西"] })), null);
  assert.equal(canonicalGame({
    version: 1,
    players: ["東", "南", "西", "北"],
    cap: 8,
    stakeId: "256",
    started: true,
    hands: [],
  }).ruleId, "guangdong");
});

test("canonical mainland game keeps wins and kongs, and rejects fan hands", () => {
  const state = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    hands: [
      { id: "k1", kind: "kong", kongBy: "exposed", playerId: 1, discarderId: 0 },
      { id: "h1", kind: "win", winnerId: 2, winBy: "self-draw", discarderId: null },
    ],
    substitutions: [{ id: "s1", at: 1, seat: 3, left: "北" }],
  });
  assert.equal(state.ruleId, "mainland");
  assert.equal(state.hands[0].kongBy, "exposed");
  assert.equal(state.hands[1].winBy, "self-draw");
  assert.equal(state.hands[0].scoreVersion, undefined);
  assert.equal(state.substitutions[0].at, 1);
  const future = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "20-40",
    started: true,
    hands: [
      { id: "k1", kind: "kong", kongBy: "exposed", playerId: 1, discarderId: 0, scoreVersion: 2 },
      { id: "h1", kind: "win", winnerId: 2, winBy: "self-draw", discarderId: null, scoreVersion: 2 },
    ],
    substitutions: [],
  });
  assert.equal(future.hands[0].scoreVersion, 2);
  assert.equal(future.hands[1].scoreVersion, 2);
  assert.deepEqual(canonicalGame(future), future);
  const current = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    hands: [
      { id: "k1", kind: "kong", kongBy: "exposed", playerId: 1, discarderId: 0, scoreVersion: 3 },
      { id: "h1", kind: "win", winnerId: 2, winBy: "self-draw", discarderId: null, scoreVersion: 3 },
    ],
    substitutions: [],
  });
  assert.equal(current.hands[0].scoreVersion, 3);
  assert.equal(current.hands[1].scoreVersion, 3);
  assert.deepEqual(canonicalGame(current), current);
  assert.equal(canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "256",
    started: true,
    hands: [],
  }), null);
  assert.equal(canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    hands: [{ id: "h", kind: "win", winnerId: 0, winBy: "self-draw", discarderId: null, declaredFan: 3 }],
  }).hands[0].declaredFan, undefined);
  assert.equal(canonicalGame(game({
    hands: [
      { id: "same", kind: "draw" },
      { id: "same", kind: "draw" },
    ],
  })), null);
});

const SAMPLE_AVATAR = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

test("old games without avatars still canonicalise, and photos stay with the seat", () => {
  const plain = canonicalGame(game());
  assert.equal(plain.avatars, undefined);
  const withPhoto = canonicalGame(game({
    avatars: [SAMPLE_AVATAR, "not-a-photo", null, SAMPLE_AVATAR],
    substitutions: [{ id: "s1", at: 0, seat: 1, left: "南", leftAvatar: SAMPLE_AVATAR }],
  }));
  assert.equal(withPhoto.avatars[0], SAMPLE_AVATAR);
  assert.equal(withPhoto.avatars[1], null);
  assert.equal(withPhoto.avatars[3], SAMPLE_AVATAR);
  assert.equal(withPhoto.substitutions[0].leftAvatar, SAMPLE_AVATAR);
  const withBackup = canonicalGame(game({
    substitutions: [{
      id: "s1",
      at: 0,
      seat: 1,
      left: "南",
      leftAvatar: SAMPLE_AVATAR,
      leftSeatBackup: { name: "南", avatar: SAMPLE_AVATAR },
    }],
  }));
  assert.deepEqual(withBackup.substitutions[0].leftSeatBackup, { name: "南", avatar: SAMPLE_AVATAR });
  assert.deepEqual(canonicalGame(withPhoto), withPhoto);
  assert.deepEqual(canonicalGame(withBackup), withBackup);
  const mainland = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    hands: [],
    substitutions: [],
    avatars: [null, SAMPLE_AVATAR, null, null],
  });
  assert.equal(mainland.ruleId, "mainland");
  assert.equal(mainland.avatars[1], SAMPLE_AVATAR);
});

test("canonical game keeps sessionSaved only when the session was saved", () => {
  const plain = canonicalGame(game());
  assert.equal(plain.sessionSaved, undefined);
  const saved = canonicalGame(game({ sessionSaved: true }));
  assert.equal(saved.sessionSaved, true);
  assert.deepEqual(canonicalGame(saved), saved);
  const mainland = canonicalGame({
    version: 1,
    ruleId: "mainland",
    players: ["東", "南", "西", "北"],
    stakeId: "10-20",
    started: true,
    hands: [{ id: "h1", kind: "draw" }],
    substitutions: [],
    sessionSaved: true,
  });
  assert.equal(mainland.sessionSaved, true);
  assert.equal(canonicalGame({ ...mainland, sessionSaved: false }).sessionSaved, undefined);
});

test("new room codes are four digits and old codes still parse", () => {
  assert.equal(parseRoomCode("0042"), "0042");
  assert.equal(parseRoomCode(" 0042 "), "0042");
  assert.equal(parseRoomCode("https://gwmj-mu.vercel.app/?room=0042"), "0042");
  assert.equal(parseRoomCode("k7nq2m"), "K7NQ2M");
  assert.equal(parseRoomCode("https://gwmj-mu.vercel.app/?room=k7nq2m"), "K7NQ2M");
  assert.equal(parseRoomCode("OOOOOO"), "");
  assert.equal(parseRoomCode("ABC"), "");
  assert.equal(parseRoomCode("42"), "");
  assert.equal(parseRoomCode("00420"), "");
  assert.equal(parseRoomCode("12AB"), "");
  for (let i = 0; i < 40; i += 1) {
    assert.match(randomRoomCode(), /^[0-9]{4}$/);
  }
});
