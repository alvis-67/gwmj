import { canonicalAvatar } from "./avatars.mjs";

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

export function canonicalIdSeatBackup(input, locked) {
  const backup = [null, null, null, null];
  if (!Array.isArray(input)) return backup;
  for (let i = 0; i < 4; i += 1) {
    if (!locked?.[i]) continue;
    const item = input[i];
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" ? item.name.trim().replace(/\s+/g, " ") : "";
    if (!name) continue;
    backup[i] = { name: Array.from(name).slice(0, 12).join(""), avatar: canonicalAvatar(item.avatar) };
  }
  return backup;
}

export function attachIdSeatBackup(state, input) {
  const locked = canonicalIdLocked(state?.idLocked, canonicalPlayerIds(state?.playerIds));
  const backup = canonicalIdSeatBackup(input?.idSeatBackup, locked);
  if (backup.some(Boolean)) state.idSeatBackup = backup;
  return state;
}

export function seatPlayerId(game, seat) {
  return canonicalPlayerId(game?.playerIds?.[seat]) || null;
}

export function seatIdLocked(game, seat) {
  return Boolean(game?.idLocked?.[seat]) && Boolean(seatPlayerId(game, seat));
}

export function canonicalIdDepartures(input, handCount = 0) {
  if (input == null) return [];
  if (!Array.isArray(input)) return null;
  const departures = [];
  for (const item of input) {
    if (!item || typeof item !== "object") return null;
    const seat = item.seat;
    const at = item.at;
    const id = canonicalPlayerId(item.id);
    if (!(seat === 0 || seat === 1 || seat === 2 || seat === 3)) return null;
    if (!Number.isInteger(at) || at < 0 || at > handCount || !id) return null;
    departures.push({
      seat,
      at,
      id,
      nickname: typeof item.nickname === "string" ? item.nickname : "",
    });
  }
  return departures;
}

export function attachIdDepartures(state, input) {
  const departures = canonicalIdDepartures(input?.idDepartures, (state.hands || []).length);
  if (departures && departures.length) state.idDepartures = departures;
  return state;
}

export function departureIdAt(game, seat, at) {
  const departures = Array.isArray(game?.idDepartures) ? game.idDepartures : [];
  for (const item of departures) {
    if (item?.seat === seat && item.at === at) {
      const id = canonicalPlayerId(item.id);
      if (id) return id;
    }
  }
  return null;
}

export function seatEvents(game, seat) {
  const byAt = new Map();
  const subs = Array.isArray(game?.substitutions) ? game.substitutions : [];
  for (const sub of subs) {
    if (sub?.seat !== seat || !Number.isInteger(sub.at)) continue;
    const current = byAt.get(sub.at) || { at: sub.at, id: null, nickname: "" };
    const leftId = canonicalPlayerId(sub.leftId) || departureIdAt(game, seat, sub.at);
    if (leftId) current.id = leftId;
    if (sub.left) current.nickname = sub.left;
    byAt.set(sub.at, current);
  }
  const departures = Array.isArray(game?.idDepartures) ? game.idDepartures : [];
  for (const item of departures) {
    if (item?.seat !== seat || !Number.isInteger(item.at)) continue;
    const current = byAt.get(item.at) || { at: item.at, id: null, nickname: "" };
    const id = canonicalPlayerId(item.id);
    if (!current.id && id) current.id = id;
    if (!current.nickname && item.nickname) current.nickname = item.nickname;
    byAt.set(item.at, current);
  }
  return [...byAt.values()].sort((a, b) => a.at - b.at);
}

export function backfillSubstitutionIds(state) {
  if (!state || !Array.isArray(state.substitutions)) return state;
  for (const sub of state.substitutions) {
    if (!sub || canonicalPlayerId(sub.leftId)) continue;
    const recovered = departureIdAt(state, sub.seat, sub.at);
    if (recovered) sub.leftId = recovered;
  }
  return state;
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
  const departures = Array.isArray(game?.idDepartures) ? game.idDepartures : [];
  for (const item of departures) {
    const id = canonicalPlayerId(item?.id);
    if (id) ids.add(id);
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
  const departures = Array.isArray(game.idDepartures) ? game.idDepartures : [];
  for (let i = departures.length - 1; i >= 0; i -= 1) {
    if (canonicalPlayerId(departures[i]?.id) !== canon) continue;
    const seatId = canonicalPlayerIds(game.playerIds)[departures[i].seat];
    if (departures[i].seat === exceptSeat && !seatId) return null;
    return { seat: departures[i].seat, name: departures[i].nickname || "", departed: true };
  }
  return null;
}

export function playerIdAtHand(game, seat, handIndex) {
  for (const event of seatEvents(game, seat)) {
    if (handIndex < event.at) return event.id;
  }
  return seatPlayerId(game, seat);
}

export function nicknameAtHand(game, seat, handIndex) {
  for (const event of seatEvents(game, seat)) {
    if (handIndex < event.at) return event.nickname;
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
