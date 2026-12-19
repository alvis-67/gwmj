import { randomInt } from "node:crypto";

export const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const ROOM_CODE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

export function randomRoomCode() {
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)];
  }
  return code;
}

export function parseRoomCode(input) {
  if (input == null) return "";
  let text = String(input).trim();
  if (!text) return "";
  try {
    if (/^https?:/i.test(text)) {
      const url = new URL(text);
      text = url.searchParams.get("room") || url.hash.replace(/^#/, "");
    }
  } catch {
    return "";
  }
  text = text.replace(/^#/, "");
  const embedded = text.match(/(?:^|[?&#])room=([A-Za-z0-9]+)/i);
  if (embedded) text = embedded[1];
  text = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return ROOM_CODE.test(text) ? text : "";
}
