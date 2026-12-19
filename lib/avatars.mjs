export const AVATAR_MAX_CHARS = 36000;
export const GAME_STATE_MAX_CHARS = 400000;
const JPEG_PREFIX = "data:image/jpeg;base64,";

export function canonicalAvatar(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return null;
  if (value.length > AVATAR_MAX_CHARS) return null;
  if (!value.startsWith(JPEG_PREFIX)) return null;
  const payload = value.slice(JPEG_PREFIX.length);
  if (!payload || payload.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
  return value;
}

export function canonicalAvatars(input) {
  const avatars = [null, null, null, null];
  if (!Array.isArray(input)) return avatars;
  for (let i = 0; i < 4; i += 1) avatars[i] = canonicalAvatar(input[i]);
  return avatars;
}

export function attachAvatars(state, input) {
  const avatars = canonicalAvatars(input?.avatars);
  if (avatars.some(Boolean)) state.avatars = avatars;
  return state;
}
