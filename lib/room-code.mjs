import { randomInt } from "node:crypto";

export const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const NEW_ROOM_CODE = /^[0-9]{4}$/;
const LEGACY_ROOM_CODE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

export function randomRoomCode() {
  return String(randomInt(10000)).padStart(4, "0");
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
  if (NEW_ROOM_CODE.test(text) || LEGACY_ROOM_CODE.test(text)) return text;
  return "";
}
