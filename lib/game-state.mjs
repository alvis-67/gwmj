const STAKES = new Set(["1024", "512", "256", "128"]);

function isSeat(value) {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function canonicalName(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  return Array.from(trimmed).slice(0, 12).join("");
}

function validHand(hand) {
  if (!hand.id) return false;
  if (hand.kind === "draw") return true;
  if (
    hand.kind !== "win" ||
    !isSeat(hand.winnerId) ||
    (hand.winBy !== "discard" && hand.winBy !== "self-draw") ||
    !Number.isInteger(hand.declaredFan)
  ) {
    return false;
  }
  if (hand.declaredFan < 3 || hand.declaredFan > 10) return false;
  if (hand.winBy === "discard") {
    return isSeat(hand.discarderId) && hand.discarderId !== hand.winnerId;
  }
  return hand.discarderId === null;
}

function canonicalHand(input) {
  if (!input || typeof input !== "object") return null;
  if (typeof input.id !== "string" || input.id.length === 0 || input.id.length > 80) {
    return null;
  }
  if (input.kind === "draw") {
    const hand = { id: input.id, kind: "draw" };
    return validHand(hand) ? hand : null;
  }
  if (
    input.kind !== "win" ||
    (input.winBy !== "discard" && input.winBy !== "self-draw") ||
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
  return validHand(hand) ? hand : null;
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
    subs.push({ id: entry.id, at: entry.at, seat: entry.seat, left });
  }
  return subs;
}

export function canonicalGame(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  let stakeId = input.stakeId;
  if (stakeId === "wu-yi" || stakeId === "五一") stakeId = "256";
  else if (stakeId === "yi-er" || stakeId === "一二蚊") stakeId = "512";
  if (
    input.version !== 1 ||
    input.ruleId !== "guangdong" ||
    (input.cap !== 8 && input.cap !== 10) ||
    !STAKES.has(stakeId) ||
    typeof input.started !== "boolean" ||
    !Array.isArray(input.players) ||
    input.players.length !== 4 ||
    !Array.isArray(input.hands)
  ) {
    return null;
  }
  const players = input.players.map((name) => (typeof name === "string" ? canonicalName(name) : null));
  if (players.some((name) => name === null)) return null;
  const hands = [];
  const handIds = new Set();
  for (const hand of input.hands) {
    const next = canonicalHand(hand);
    if (!next || handIds.has(next.id)) return null;
    handIds.add(next.id);
    hands.push(next);
  }
  const substitutions = canonicalSubs(input.substitutions, hands.length);
  if (substitutions === null) return null;
  const state = {
    version: 1,
    ruleId: "guangdong",
    players,
    cap: input.cap,
    stakeId,
    started: input.started,
    hands,
    substitutions,
  };
  if (JSON.stringify(state).length > 100000) return null;
  return state;
}
