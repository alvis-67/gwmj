const PAYME_MAX_CHARS = 200;
const PAYME_HOSTS = new Set([
  "payme.hsbc",
  "www.payme.hsbc",
  "payme.hsbc.com.hk",
  "www.payme.hsbc.com.hk",
  "qr.payme.hsbc.com.hk",
]);

function paymePathOk(pathname) {
  if (!pathname || pathname === "/") return false;
  return /^\/[A-Za-z0-9._~/-]+$/.test(pathname);
}

export function canonicalPayme(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return null;
  let text = value.trim();
  if (!text || text.length > PAYME_MAX_CHARS) return null;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) {
    text = "https://" + text.replace(/^\/+/, "");
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!PAYME_HOSTS.has(host)) return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (!paymePathOk(path)) return null;
  return "https://" + host + path;
}

export function paymeIdentity(value) {
  const canon = canonicalPayme(value);
  if (!canon) return null;
  return canon.replace(/^https:\/\/www\./, "https://");
}

export function canonicalPaymeList(input) {
  const payme = [null, null, null, null];
  if (!Array.isArray(input)) return payme;
  for (let i = 0; i < 4; i += 1) payme[i] = canonicalPayme(input[i]);
  return payme;
}

export function attachPayme(state, input) {
  const payme = canonicalPaymeList(input?.payme);
  if (payme.some(Boolean)) state.payme = payme;
  return state;
}

export function canonicalPaymeInput(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text) || /^(www\.)?payme\.hsbc(\.com\.hk)?\//i.test(text) || /^qr\.payme\.hsbc\.com\.hk\//i.test(text)) {
    return canonicalPayme(text);
  }
  return canonicalPayme("payme.hsbc/" + text.replace(/^\/+/, ""));
}
