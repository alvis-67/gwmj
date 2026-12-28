import { attachAvatars, canonicalAvatar, GAME_STATE_MAX_CHARS } from "./avatars.mjs";
import { attachPayme, canonicalPayme } from "./payme.mjs";
import { attachIdDepartures, attachIdSeatBackup, attachPlayerIds, backfillSubstitutionIds, canonicalPlayerId } from "./player-id.mjs";

const GUANGDONG_STAKES = new Set(["1024", "512", "256", "128"]);
const MAINLAND_STAKES = new Set(["10-20", "20-40"]);
const KONG_KINDS = new Set(["exposed", "concealed", "added"]);

function isSeat(value) {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function canonicalName(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  return Array.from(trimmed).slice(0, 12).join("");
}

function ruleIdOf(input) {
  if (input.ruleId == null || input.ruleId === "") return "guangdong";
  return input.ruleId;
}

function validGuangdongHand(hand) {
  if (!hand.id) return false;
  if (hand.kind === "draw") return true;
  if (
    hand.kind !== "win" ||
    !isSeat(hand.winnerId) ||
    (hand.winBy !== "discard" && hand.winBy !== "self-draw" && hand.winBy !== "bao-self-draw") ||
    !Number.isInteger(hand.declaredFan)
  ) {
    return false;
  }
  if (hand.declaredFan < 3 || hand.declaredFan > 10) return false;
  if (hand.winBy === "discard" || hand.winBy === "bao-self-draw") {
    return isSeat(hand.discarderId) && hand.discarderId !== hand.winnerId;
  }
  return hand.discarderId === null;
}

function canonicalGuangdongHand(input) {
  if (!input || typeof input !== "object") return null;
  if (typeof input.id !== "string" || input.id.length === 0 || input.id.length > 80) {
    return null;
  }
  if (input.kind === "draw") {
    const hand = { id: input.id, kind: "draw" };
    return validGuangdongHand(hand) ? hand : null;
  }
  if (
    input.kind !== "win" ||
    (input.winBy !== "discard" && input.winBy !== "self-draw" && input.winBy !== "bao-self-draw") ||
    !isSeat(input.winnerId) ||
    typeof input.declaredFan !== "number"
  ) {
    return null;
  }
  const discarderId = input.winBy === "self-draw" ? null : input.discarderId;
  if (input.winBy === "self-draw" && input.discarderId != null) return null;
  const hand = {
    id: input.id,
    kind: "win",
    winnerId: input.winnerId,
    winBy: input.winBy,
    discarderId: isSeat(discarderId) ? discarderId : null,
    declaredFan: input.declaredFan,
  };
  return validGuangdongHand(hand) ? hand : null;
}

function validMainlandHand(hand) {
  if (!hand.id) return false;
  if (hand.kind === "draw") return true;
  if (hand.kind === "win") {
    if (
      !isSeat(hand.winnerId) ||
      (hand.winBy !== "discard" && hand.winBy !== "self-draw" && hand.winBy !== "bao-self-draw")
    ) {
      return false;
    }
    if (hand.winBy === "discard") {
      if (!isSeat(hand.discarderId) || hand.discarderId === hand.winnerId) return false;
      if (hand.winnerIds == null) return true;
      if (!Array.isArray(hand.winnerIds) || hand.winnerIds.length < 2 || hand.winnerIds.length > 3) {
        return false;
      }
      const seen = new Set();
      for (const seat of hand.winnerIds) {
        if (!isSeat(seat) || seen.has(seat) || seat === hand.discarderId) return false;
        seen.add(seat);
      }
      return seen.has(hand.winnerId);
    }
    if (hand.winBy === "bao-self-draw") {
      return isSeat(hand.discarderId) && hand.discarderId !== hand.winnerId && hand.winnerIds == null;
    }
    return hand.discarderId === null && hand.winnerIds == null;
  }
  if (hand.kind !== "kong" || !isSeat(hand.playerId) || !KONG_KINDS.has(hand.kongBy)) {
    return false;
  }
  if (hand.kongBy === "exposed") {
    return isSeat(hand.discarderId) && hand.discarderId !== hand.playerId;
  }
  return hand.discarderId === null;
}

function attachMainlandScoreVersion(hand, input) {
  if (input && (input.scoreVersion === 2 || input.scoreVersion === 3)) {
    hand.scoreVersion = input.scoreVersion;
  }
  return hand;
}

function canonicalMainlandHand(input) {
  if (!input || typeof input !== "object") return null;
  if (typeof input.id !== "string" || input.id.length === 0 || input.id.length > 80) {
    return null;
  }
  if (input.kind === "draw") {
    const hand = attachMainlandScoreVersion({ id: input.id, kind: "draw" }, input);
    return validMainlandHand(hand) ? hand : null;
  }
  if (input.kind === "win") {
    if (input.winBy !== "discard" && input.winBy !== "self-draw" && input.winBy !== "bao-self-draw") {
      return null;
    }
    if (!isSeat(input.winnerId) && !(input.winBy === "discard" && Array.isArray(input.winnerIds) && input.winnerIds.length > 0)) {
      return null;
    }
    const discarderId = input.winBy === "self-draw" ? null : input.discarderId;
    if (input.winBy === "self-draw" && input.discarderId != null) return null;
    let winnerId = input.winnerId;
    let winnerIds;
    if (input.winBy === "discard" && input.winnerIds != null) {
      if (!Array.isArray(input.winnerIds)) return null;
      winnerIds = input.winnerIds.slice();
      if (!isSeat(winnerId) || !winnerIds.includes(winnerId)) {
        winnerId = winnerIds[0];
      }
    } else if (input.winnerIds != null) {
      return null;
    }
    const hand = attachMainlandScoreVersion({
      id: input.id,
      kind: "win",
      winnerId,
      winBy: input.winBy,
      discarderId: isSeat(discarderId) ? discarderId : null,
    }, input);
    if (winnerIds && winnerIds.length > 1) hand.winnerIds = winnerIds;
    return validMainlandHand(hand) ? hand : null;
  }
  if (input.kind !== "kong" || !KONG_KINDS.has(input.kongBy) || !isSeat(input.playerId)) {
    return null;
  }
  const discarderId = input.kongBy === "exposed" ? input.discarderId : null;
  if (input.kongBy !== "exposed" && input.discarderId != null) return null;
  const hand = attachMainlandScoreVersion({
    id: input.id,
    kind: "kong",
    kongBy: input.kongBy,
    playerId: input.playerId,
    discarderId: isSeat(discarderId) ? discarderId : null,
  }, input);
  return validMainlandHand(hand) ? hand : null;
}

function canonicalSubs(input, handCount) {
  if (input == null) return [];
  if (!Array.isArray(input)) return null;
  const ordered = input
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const aAt = Number.isInteger(a.entry?.at) ? a.entry.at : 0;
      const bAt = Number.isInteger(b.entry?.at) ? b.entry.at : 0;
      return aAt - bAt || a.index - b.index;
    });
  const ids = new Set();
  const lastAt = [-1, -1, -1, -1];
  const subs = [];
  for (const item of ordered) {
    const entry = item.entry;
    if (!entry || typeof entry !== "object") return null;
    if (
      typeof entry.id !== "string" ||
      entry.id.length === 0 ||
      entry.id.length > 80 ||
      ids.has(entry.id)
    ) {
      return null;
    }
    if (!isSeat(entry.seat) || !Number.isInteger(entry.at) || entry.at < 0 || entry.at > handCount) {
      return null;
    }
    const left = canonicalName(entry.left);
    if (!left || entry.at <= lastAt[entry.seat]) return null;
    lastAt[entry.seat] = entry.at;
    ids.add(entry.id);
    const sub = { id: entry.id, at: entry.at, seat: entry.seat, left };
    const leftAvatar = canonicalAvatar(entry.leftAvatar);
    if (leftAvatar) sub.leftAvatar = leftAvatar;
    const leftPayme = canonicalPayme(entry.leftPayme);
    if (leftPayme) sub.leftPayme = leftPayme;
    const leftId = canonicalPlayerId(entry.leftId);
    if (leftId) sub.leftId = leftId;
    if (Object.prototype.hasOwnProperty.call(entry, "leftSeatBackup")) {
      const item = entry.leftSeatBackup;
      if (item && typeof item === "object") {
        const name = canonicalName(item.name);
        sub.leftSeatBackup = name ? { name, avatar: canonicalAvatar(item.avatar) } : null;
      } else {
        sub.leftSeatBackup = null;
      }
    }
    subs.push(sub);
  }
  return subs;
}

function canonicalPlayers(input) {
  if (!Array.isArray(input) || input.length !== 4) return null;
  const players = input.map((name) => (typeof name === "string" ? canonicalName(name) : null));
  if (players.some((name) => name === null)) return null;
  return players;
}

function canonicalHands(input, parseHand) {
  if (!Array.isArray(input)) return null;
  const hands = [];
  const handIds = new Set();
  for (const hand of input) {
    const next = parseHand(hand);
    if (!next || handIds.has(next.id)) return null;
    handIds.add(next.id);
    hands.push(next);
  }
  return hands;
}

function attachSessionSaved(state, input) {
  if (input && input.sessionSaved === true) state.sessionSaved = true;
  return state;
}

function canonicalGuangdong(input) {
  let stakeId = input.stakeId;
  if (stakeId === "wu-yi" || stakeId === "五一") stakeId = "256";
  else if (stakeId === "yi-er" || stakeId === "一二蚊") stakeId = "512";
  if (
    input.version !== 1 ||
    (input.cap !== 8 && input.cap !== 10) ||
    !GUANGDONG_STAKES.has(stakeId) ||
    typeof input.started !== "boolean"
  ) {
    return null;
  }
  const players = canonicalPlayers(input.players);
  if (!players) return null;
  const hands = canonicalHands(input.hands, canonicalGuangdongHand);
  if (!hands) return null;
  const substitutions = canonicalSubs(input.substitutions, hands.length);
  if (substitutions === null) return null;
  const state = attachSessionSaved(backfillSubstitutionIds(attachIdSeatBackup(attachIdDepartures(attachPlayerIds(attachPayme(attachAvatars({
    version: 1,
    ruleId: "guangdong",
    players,
    cap: input.cap,
    stakeId,
    started: input.started,
    hands,
    substitutions,
  }, input), input), input), input), input)), input);
  if (input.cap === 10 && (input.jackpotShare === 8 || input.jackpotShare === 10)) {
    state.jackpotShare = input.jackpotShare;
  }
  return state;
}

function canonicalMainland(input) {
  if (
    input.version !== 1 ||
    !MAINLAND_STAKES.has(input.stakeId) ||
    typeof input.started !== "boolean"
  ) {
    return null;
  }
  const players = canonicalPlayers(input.players);
  if (!players) return null;
  const hands = canonicalHands(input.hands, canonicalMainlandHand);
  if (!hands) return null;
  const substitutions = canonicalSubs(input.substitutions, hands.length);
  if (substitutions === null) return null;
  return attachSessionSaved(backfillSubstitutionIds(attachIdSeatBackup(attachIdDepartures(attachPlayerIds(attachPayme(attachAvatars({
    version: 1,
    ruleId: "mainland",
    players,
    stakeId: input.stakeId,
    started: input.started,
    hands,
    substitutions,
  }, input), input), input), input), input)), input);
}

export function canonicalGame(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const ruleId = ruleIdOf(input);
  const state = ruleId === "mainland"
    ? canonicalMainland(input)
    : ruleId === "guangdong"
      ? canonicalGuangdong(input)
      : null;
  if (!state) return null;
  if (JSON.stringify(state).length > GAME_STATE_MAX_CHARS) return null;
  return state;
}
