(function () {
  var MAX_CHARS = 200;
  var SEAT_KEY = "gd-mahjong:seat-payme";
  var PREFIX_HOST = "payme.hsbc";
  var HOSTS = {
    "payme.hsbc": true,
    "www.payme.hsbc": true,
    "payme.hsbc.com.hk": true,
    "www.payme.hsbc.com.hk": true,
    "qr.payme.hsbc.com.hk": true,
  };

  function pathOk(pathname) {
    if (!pathname || pathname === "/") return false;
    return /^\/[A-Za-z0-9._~/-]+$/.test(pathname);
  }

  function canonicalPayme(value) {
    if (value == null || value === "") return null;
    if (typeof value !== "string") return null;
    var text = value.trim();
    if (!text || text.length > MAX_CHARS) return null;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) {
      text = "https://" + text.replace(/^\/+/, "");
    }
    var url;
    try {
      url = new URL(text);
    } catch (err) {
      return null;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    var host = url.hostname.toLowerCase();
    if (!HOSTS[host]) return null;
    var path = url.pathname.replace(/\/+$/, "");
    if (!pathOk(path)) return null;
    return "https://" + host + path;
  }

  function canonicalPaymeList(input) {
    var out = [null, null, null, null];
    if (!Array.isArray(input)) return out;
    for (var i = 0; i < 4; i += 1) out[i] = canonicalPayme(input[i]);
    return out;
  }

  function hasPayme(list) {
    return Array.isArray(list) && list.some(function (item) {
      return Boolean(canonicalPayme(item));
    });
  }

  function looksLikeFullLink(value) {
    var text = String(value || "").trim();
    if (!text) return false;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) return true;
    return /^(www\.)?payme\.hsbc(\.com\.hk)?\//i.test(text) || /^qr\.payme\.hsbc\.com\.hk\//i.test(text);
  }

  function stripKnownPrefix(value) {
    return String(value || "")
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/^(www\.)?payme\.hsbc(\.com\.hk)?\//i, "")
      .replace(/^qr\.payme\.hsbc\.com\.hk\//i, "");
  }

  function suffixFromCanonical(canon) {
    if (!canon) return "";
    var prefix = "https://" + PREFIX_HOST + "/";
    if (canon.indexOf(prefix) === 0) return canon.slice(prefix.length);
    return canon;
  }

  function displayPaymeInput(value) {
    var text = String(value || "");
    var trimmed = text.trim();
    if (!trimmed) return "";
    var canon = canonicalPayme(trimmed);
    if (canon) return suffixFromCanonical(canon);
    if (looksLikeFullLink(trimmed)) {
      var stripped = stripKnownPrefix(trimmed);
      if (stripped) return stripped;
    }
    return text.replace(/^\s+/, "");
  }

  function canonicalPaymeInput(value) {
    var text = String(value || "").trim();
    if (!text) return null;
    if (looksLikeFullLink(text)) return canonicalPayme(text);
    return canonicalPayme(PREFIX_HOST + "/" + text.replace(/^\/+/, ""));
  }

  function emptySeats() {
    return [null, null, null, null];
  }

  function readSeatPayme() {
    try {
      var raw = localStorage.getItem(SEAT_KEY);
      return canonicalPaymeList(raw ? JSON.parse(raw) : null);
    } catch (err) {
      return emptySeats();
    }
  }

  function writeSeatPayme(list) {
    var next = canonicalPaymeList(list);
    try {
      if (next.some(Boolean)) localStorage.setItem(SEAT_KEY, JSON.stringify(next));
      else localStorage.removeItem(SEAT_KEY);
    } catch (err) {}
    return next;
  }

  function rememberSeatPayme(index, link) {
    if (index !== 0 && index !== 1 && index !== 2 && index !== 3) return readSeatPayme();
    var next = readSeatPayme();
    next[index] = canonicalPayme(link);
    return writeSeatPayme(next);
  }

  function refillPaymeList(current) {
    var game = canonicalPaymeList(current);
    var remembered = readSeatPayme();
    var next = emptySeats();
    for (var i = 0; i < 4; i += 1) next[i] = game[i] || remembered[i] || null;
    return next;
  }

  var root = typeof window === "undefined" ? globalThis : window;
  root.gwmjPayme = {
    MAX_CHARS: MAX_CHARS,
    SEAT_KEY: SEAT_KEY,
    canonicalPayme: canonicalPayme,
    canonicalPaymeList: canonicalPaymeList,
    hasPayme: hasPayme,
    displayPaymeInput: displayPaymeInput,
    canonicalPaymeInput: canonicalPaymeInput,
    suffixFromCanonical: suffixFromCanonical,
    readSeatPayme: readSeatPayme,
    writeSeatPayme: writeSeatPayme,
    rememberSeatPayme: rememberSeatPayme,
    refillPaymeList: refillPaymeList,
  };
})();
