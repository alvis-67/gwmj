import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export function canonicalPin(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  return /^\d{4}$/.test(text) ? text : null;
}

export function hashPin(pin, salt = randomBytes(16).toString("hex")) {
  const canon = canonicalPin(pin);
  if (!canon) return null;
  return {
    salt,
    hash: scryptSync(canon, salt, 32).toString("hex"),
  };
}

export function pinMatches(pin, salt, hash) {
  const canon = canonicalPin(pin);
  if (!canon || typeof salt !== "string" || typeof hash !== "string") return false;
  const next = scryptSync(canon, salt, 32);
  const prev = Buffer.from(hash, "hex");
  if (prev.length !== next.length) return false;
  return timingSafeEqual(prev, next);
}

export function newUnlockToken() {
  return randomBytes(24).toString("hex");
}

export function hashToken(token) {
  if (typeof token !== "string" || token.length < 16) return null;
  return scryptSync(token, "gwmj-unlock", 32).toString("hex");
}
