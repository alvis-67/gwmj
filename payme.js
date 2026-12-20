(function () {
  var MAX_CHARS = 200;
  var MAX_SAVED = 20;
  var SEAT_KEY = "gd-mahjong:seat-payme";
  var SAVED_KEY = "gd-mahjong:payme-links";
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

  function paymeIdentity(value) {
    var canon = canonicalPayme(value);
    if (!canon) return null;
    return canon.replace(/^https:\/\/www\./, "https://");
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

  function uniqueLinks(input) {
    var out = [];
    var seen = {};
    if (!Array.isArray(input)) return out;
    for (var i = 0; i < input.length; i += 1) {
      var link = canonicalPayme(input[i]);
      if (!link || seen[link]) continue;
      seen[link] = true;
      out.push(link);
      if (out.length >= MAX_SAVED) break;
    }
    return out;
  }

  function readJson(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function migrateSeatMemory() {
    var seats = readJson(SEAT_KEY);
    if (!Array.isArray(seats)) return;
    var saved = uniqueLinks((readJson(SAVED_KEY) || []).concat(seats));
    try {
      if (saved.length) localStorage.setItem(SAVED_KEY, JSON.stringify(saved));
    } catch (err) {}
  }

  function readSavedPaymeLinks() {
    migrateSeatMemory();
    return uniqueLinks(readJson(SAVED_KEY) || []);
  }

  function rememberPaymeLink(link) {
    var canon = canonicalPayme(link);
    if (!canon) return readSavedPaymeLinks();
    var next = uniqueLinks([canon].concat(readSavedPaymeLinks()));
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(next));
    } catch (err) {}
    return next;
  }

  var root = typeof window === "undefined" ? globalThis : window;
  root.gwmjPayme = {
    MAX_CHARS: MAX_CHARS,
    SEAT_KEY: SEAT_KEY,
    SAVED_KEY: SAVED_KEY,
    canonicalPayme: canonicalPayme,
    paymeIdentity: paymeIdentity,
    canonicalPaymeList: canonicalPaymeList,
    hasPayme: hasPayme,
    displayPaymeInput: displayPaymeInput,
    canonicalPaymeInput: canonicalPaymeInput,
    suffixFromCanonical: suffixFromCanonical,
    readSavedPaymeLinks: readSavedPaymeLinks,
    rememberPaymeLink: rememberPaymeLink,
  };
})();
