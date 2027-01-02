import { canonicalAvatar, canonicalAvatars } from "./avatars.mjs";
import { canonicalGame, canonicalName } from "./game-state.mjs";
import { canonicalIdLocked, canonicalPlayerIds } from "./player-id.mjs";

async function readBoundProfiles(db, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  const profiles = new Map();
  if (!db || wanted.length === 0) return profiles;
  try {
    const result = await db.query(`select id, nickname, avatar from player_ids`);
    for (const row of result.rows || []) {
      if (wanted.includes(row.id)) profiles.set(row.id, row);
    }
  } catch {
    return profiles;
  }
  return profiles;
}

export async function applyBoundPlayerProfiles(db, state) {
  const game = canonicalGame(state);
  if (!game) return null;
  const ids = canonicalPlayerIds(game.playerIds);
  const locked = canonicalIdLocked(game.idLocked, ids);
  if (!locked.some(Boolean)) return game;
  const profiles = await readBoundProfiles(db, ids);
  if (profiles.size === 0) return game;
  const players = game.players.slice();
  const avatars = canonicalAvatars(game.avatars);
  let changed = false;
  for (let seat = 0; seat < 4; seat += 1) {
    if (!locked[seat] || !ids[seat]) continue;
    const row = profiles.get(ids[seat]);
    if (!row) continue;
    const nickname = canonicalName(row.nickname) || ids[seat];
    const avatar = canonicalAvatar(row.avatar);
    if (players[seat] !== nickname) {
      players[seat] = nickname;
      changed = true;
    }
    if ((avatars[seat] || null) !== (avatar || null)) {
      avatars[seat] = avatar;
      changed = true;
    }
  }
  if (!changed) return game;
  const next = { ...game, players };
  if (avatars.some(Boolean)) next.avatars = avatars;
  else delete next.avatars;
  return canonicalGame(next) || game;
}
