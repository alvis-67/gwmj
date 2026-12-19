(function () {
  var MAX_CHARS = 200;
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

  var root = typeof window === "undefined" ? globalThis : window;
  root.gwmjPayme = {
    MAX_CHARS: MAX_CHARS,
    canonicalPayme: canonicalPayme,
    canonicalPaymeList: canonicalPaymeList,
    hasPayme: hasPayme,
  };
})();
