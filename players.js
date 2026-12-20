(function () {
  var ID_MAX = 16;
  var REGISTRY_KEY = "gd-mahjong:player-ids";
  var ID_PATTERN = /^[A-Z0-9_]{1,16}$/;

  function canonicalPlayerId(value) {
    if (typeof value !== "string") return null;
    var trimmed = value.trim().replace(/\s+/g, "").toUpperCase();
    if (!trimmed || trimmed.length > ID_MAX) return null;
    if (!ID_PATTERN.test(trimmed)) return null;
    return trimmed;
  }

  function canonicalPlayerIds(input) {
    var ids = [null, null, null, null];
    if (!Array.isArray(input)) return ids;
    for (var i = 0; i < 4; i += 1) ids[i] = canonicalPlayerId(input[i]);
    return ids;
  }

  function canonicalIdLocked(input, ids) {
    var locked = [false, false, false, false];
    if (!Array.isArray(input)) {
      for (var i = 0; i < 4; i += 1) locked[i] = Boolean(ids[i]);
      return locked;
    }
    for (var j = 0; j < 4; j += 1) locked[j] = Boolean(input[j]) && Boolean(ids[j]);
    return locked;
  }

  function readRegistry() {
    try {
      var raw = localStorage.getItem(REGISTRY_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      var ids = [];
      var seen = {};
      for (var i = 0; i < parsed.length; i += 1) {
        var id = canonicalPlayerId(parsed[i]);
        if (!id || seen[id]) continue;
        seen[id] = true;
        ids.push(id);
      }
      return ids;
    } catch (err) {
      return [];
    }
  }

  function writeRegistry(ids) {
    try {
      localStorage.setItem(REGISTRY_KEY, JSON.stringify(ids));
    } catch (err) {}
  }

  function rememberId(id) {
    var canon = canonicalPlayerId(id);
    if (!canon) return readRegistry();
    var next = readRegistry();
    if (next.indexOf(canon) === -1) next.push(canon);
    next.sort();
    writeRegistry(next);
    return next;
  }

  function idsInGame(game) {
    var ids = [];
    var seen = {};
    var seats = canonicalPlayerIds(game && game.playerIds);
    for (var i = 0; i < 4; i += 1) {
      if (seats[i] && !seen[seats[i]]) {
        seen[seats[i]] = true;
        ids.push(seats[i]);
      }
    }
    var subs = game && Array.isArray(game.substitutions) ? game.substitutions : [];
    for (var s = 0; s < subs.length; s += 1) {
      var leftId = canonicalPlayerId(subs[s] && subs[s].leftId);
      if (leftId && !seen[leftId]) {
        seen[leftId] = true;
        ids.push(leftId);
      }
    }
    return ids;
  }

  function idTakenInGame(game, id, exceptSeat) {
    var canon = canonicalPlayerId(id);
    if (!canon || !game) return null;
    var seats = canonicalPlayerIds(game.playerIds);
    for (var seat = 0; seat < 4; seat += 1) {
      if (seat === exceptSeat) continue;
      if (seats[seat] === canon) {
        return { seat: seat, name: (game.players && game.players[seat]) || "", departed: false };
      }
    }
    var subs = Array.isArray(game.substitutions) ? game.substitutions : [];
    for (var i = 0; i < subs.length; i += 1) {
      if (canonicalPlayerId(subs[i] && subs[i].leftId) === canon) {
        return { seat: subs[i].seat, name: subs[i].left || "", departed: true };
      }
    }
    return null;
  }

  function takenMessage(owner) {
    if (!owner) return "";
    var labels = ["東", "南", "西", "北"];
    var seat = labels[owner.seat] || "";
    return owner.departed
      ? "呢個 ID 已經係" + seat + "位已換出 " + owner.name + " 用緊"
      : "呢個 ID 已經係" + seat + "位 " + owner.name + " 用緊";
  }

  function confirmLockMessage(id) {
    var canon = canonicalPlayerId(id);
    return canon ? "ID 係 " + canon + "，之後唔可以改，確定？" : "";
  }

  function suggestFreeId(base, taken) {
    var used = {};
    var list = taken || [];
    for (var i = 0; i < list.length; i += 1) {
      var id = canonicalPlayerId(list[i]);
      if (id) used[id] = true;
    }
    var raw = canonicalPlayerId(String(base || "").replace(/[^A-Za-z0-9_]/g, "")) || "PLAYER";
    if (!used[raw]) return raw;
    for (var n = 2; n < 1000; n += 1) {
      var suffix = String(n);
      var next = (raw.slice(0, ID_MAX - suffix.length) + suffix).slice(0, ID_MAX);
      if (!used[next]) return next;
    }
    return null;
  }

  function fetchJson(url, options) {
    return fetch(url, options || {}).then(function (res) {
      return res.json().catch(function () {
        return {};
      }).then(function (body) {
        return { res: res, body: body };
      });
    });
  }

  function loadRegistry() {
    var local = readRegistry();
    return fetchJson("/api/sync", { method: "GET" }).then(function (probe) {
      if (!(probe.res && probe.res.ok && probe.body && probe.body.available)) return local;
      return fetchJson("/api/players").then(function (response) {
        if (!response.res.ok || !Array.isArray(response.body.ids)) return local;
        var merged = local.slice();
        for (var i = 0; i < response.body.ids.length; i += 1) {
          var id = canonicalPlayerId(response.body.ids[i]);
          if (id && merged.indexOf(id) === -1) merged.push(id);
        }
        merged.sort();
        writeRegistry(merged);
        return merged;
      });
    }).catch(function () {
      return local;
    });
  }

  function claimId(id) {
    var canon = canonicalPlayerId(id);
    if (!canon) return Promise.resolve({ ok: false, error: "ID 只可以用英文字母、數字同底線，最多 16 個字。" });
    rememberId(canon);
    return fetchJson("/api/sync", { method: "GET" }).then(function (probe) {
      if (!(probe.res && probe.res.ok && probe.body && probe.body.available)) {
        return { ok: true, id: canon, existing: readRegistry().indexOf(canon) !== -1 };
      }
      return fetchJson("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: canon }),
      }).then(function (response) {
        if (!response.res.ok) return { ok: false, error: "而家鎖唔到呢個 ID，請再試。" };
        rememberId(canon);
        return { ok: true, id: canon, existing: Boolean(response.body.existing) };
      });
    }).catch(function () {
      return { ok: true, id: canon, existing: true };
    });
  }

  var root = typeof window === "undefined" ? globalThis : window;
  root.gwmjPlayerIds = {
    REGISTRY_KEY: REGISTRY_KEY,
    canonicalPlayerId: canonicalPlayerId,
    canonicalPlayerIds: canonicalPlayerIds,
    canonicalIdLocked: canonicalIdLocked,
    readRegistry: readRegistry,
    rememberId: rememberId,
    idsInGame: idsInGame,
    idTakenInGame: idTakenInGame,
    takenMessage: takenMessage,
    confirmLockMessage: confirmLockMessage,
    suggestFreeId: suggestFreeId,
    loadRegistry: loadRegistry,
    claimId: claimId,
  };
})();
