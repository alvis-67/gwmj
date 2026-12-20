const ID_MAX = 16;
const ID_PATTERN = /^[A-Z0-9_]{1,16}$/;

export function canonicalPlayerId(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\s+/g, "").toUpperCase();
  if (!trimmed || trimmed.length > ID_MAX) return null;
  if (!ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function canonicalPlayerIds(input) {
  const ids = [null, null, null, null];
  if (!Array.isArray(input)) return ids;
  for (let i = 0; i < 4; i += 1) ids[i] = canonicalPlayerId(input[i]);
  return ids;
}

export function canonicalIdLocked(input, ids) {
  const locked = [false, false, false, false];
  if (!Array.isArray(input)) {
    for (let i = 0; i < 4; i += 1) locked[i] = Boolean(ids[i]);
    return locked;
  }
  for (let i = 0; i < 4; i += 1) locked[i] = Boolean(input[i]) && Boolean(ids[i]);
  return locked;
}

export function attachPlayerIds(state, input) {
  const ids = canonicalPlayerIds(input?.playerIds);
  const locked = canonicalIdLocked(input?.idLocked, ids);
  if (ids.some(Boolean)) {
    state.playerIds = ids;
    state.idLocked = locked;
  }
  return state;
}

export function seatPlayerId(game, seat) {
  return canonicalPlayerId(game?.playerIds?.[seat]) || null;
}

export function seatIdLocked(game, seat) {
  return Boolean(game?.idLocked?.[seat]) && Boolean(seatPlayerId(game, seat));
}

export function idsInGame(game) {
  const ids = new Set();
  for (const id of canonicalPlayerIds(game?.playerIds)) {
    if (id) ids.add(id);
  }
  const subs = Array.isArray(game?.substitutions) ? game.substitutions : [];
  for (const sub of subs) {
    const leftId = canonicalPlayerId(sub?.leftId);
    if (leftId) ids.add(leftId);
  }
  return ids;
}

export function idTakenInGame(game, id, exceptSeat) {
  const canon = canonicalPlayerId(id);
  if (!canon || !game) return null;
  const seats = canonicalPlayerIds(game.playerIds);
  for (let seat = 0; seat < 4; seat += 1) {
    if (seat === exceptSeat) continue;
    if (seats[seat] === canon) {
      return { seat, name: game.players?.[seat] || "", departed: false };
    }
  }
  const subs = Array.isArray(game.substitutions) ? game.substitutions : [];
  for (const sub of subs) {
    if (canonicalPlayerId(sub?.leftId) === canon) {
      return { seat: sub.seat, name: sub.left || "", departed: true };
    }
  }
  return null;
}

export function playerIdAtHand(game, seat, handIndex) {
  const subs = (Array.isArray(game?.substitutions) ? game.substitutions : [])
    .filter((sub) => sub.seat === seat)
    .sort((a, b) => a.at - b.at);
  for (const sub of subs) {
    if (handIndex < sub.at) return canonicalPlayerId(sub.leftId);
  }
  return seatPlayerId(game, seat);
}

export function nicknameAtHand(game, seat, handIndex) {
  const subs = (Array.isArray(game?.substitutions) ? game.substitutions : [])
    .filter((sub) => sub.seat === seat)
    .sort((a, b) => a.at - b.at);
  for (const sub of subs) {
    if (handIndex < sub.at) return sub.left;
  }
  return game?.players?.[seat] || "";
}

export function suggestFreeId(base, taken) {
  const used = new Set([...(taken || [])].map((id) => canonicalPlayerId(id)).filter(Boolean));
  const raw = canonicalPlayerId(String(base || "").replace(/[^A-Za-z0-9_]/g, "")) || "PLAYER";
  if (!used.has(raw)) return raw;
  for (let n = 2; n < 1000; n += 1) {
    const suffix = String(n);
    const next = (raw.slice(0, ID_MAX - suffix.length) + suffix).slice(0, ID_MAX);
    if (!used.has(next)) return next;
  }
  return null;
}

export function confirmLockMessage(id) {
  const canon = canonicalPlayerId(id);
  return canon ? `ID 係 ${canon}，之後唔可以改，確定？` : "";
}
