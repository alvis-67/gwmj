(function () {
  var ID_MAX = 16;
  var REGISTRY_KEY = "gd-mahjong:player-ids";
  var PROFILE_KEY = "gd-mahjong:player-profiles";
  var TOKEN_KEY = "gd-mahjong:player-tokens";
  var HOME_KEY = "gd-mahjong:home-id";
  var ID_PATTERN = /^[A-Z0-9_]{1,16}$/;

  function canonicalPlayerId(value) {
    if (typeof value !== "string") return null;
    var trimmed = value.trim().replace(/\s+/g, "").toUpperCase();
    if (!trimmed || trimmed.length > ID_MAX) return null;
    if (!ID_PATTERN.test(trimmed)) return null;
    return trimmed;
  }

  function canonicalPin(value) {
    var text = String(value == null ? "" : value).trim();
    return /^\d{4}$/.test(text) ? text : null;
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

  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {}
  }

  function storedRegistry() {
    var parsed = readJson(REGISTRY_KEY, []);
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
  }

  function browserOwnsId(id) {
    return Boolean(readProfiles()[id] || readTokens()[id]);
  }

  function readRegistry() {
    var ids = [];
    var seen = {};
    function add(value) {
      var id = canonicalPlayerId(value);
      if (!id || seen[id] || !browserOwnsId(id)) return;
      seen[id] = true;
      ids.push(id);
    }
    var stored = storedRegistry();
    for (var i = 0; i < stored.length; i += 1) add(stored[i]);
    var profiles = readProfiles();
    var profileIds = Object.keys(profiles);
    for (var p = 0; p < profileIds.length; p += 1) add(profileIds[p]);
    var tokens = readTokens();
    var tokenIds = Object.keys(tokens);
    for (var t = 0; t < tokenIds.length; t += 1) add(tokenIds[t]);
    ids.sort();
    return ids;
  }

  function rememberId(id) {
    var canon = canonicalPlayerId(id);
    if (!canon) return readRegistry();
    var next = storedRegistry();
    if (next.indexOf(canon) === -1) next.push(canon);
    next.sort();
    writeJson(REGISTRY_KEY, next);
    return readRegistry();
  }

  function readProfiles() {
    var parsed = readJson(PROFILE_KEY, {});
    return parsed && typeof parsed === "object" ? parsed : {};
  }

  function readTokens() {
    var parsed = readJson(TOKEN_KEY, {});
    return parsed && typeof parsed === "object" ? parsed : {};
  }

  function rememberToken(id, token) {
    if (!id || !token) return;
    var tokens = readTokens();
    tokens[id] = token;
    writeJson(TOKEN_KEY, tokens);
  }

  function localToken(id) {
    return readTokens()[id] || null;
  }

  function canEditOwnProfile(id) {
    var canon = canonicalPlayerId(id);
    if (!canon) return false;
    return Boolean(localToken(canon));
  }

  function forgetToken(id) {
    var canon = canonicalPlayerId(id);
    if (!canon) return;
    var tokens = readTokens();
    delete tokens[canon];
    writeJson(TOKEN_KEY, tokens);
  }

  function forgetLocalId(id) {
    var canon = canonicalPlayerId(id);
    if (!canon) return readRegistry();
    var next = storedRegistry().filter(function (item) { return item !== canon; });
    writeJson(REGISTRY_KEY, next);
    var profiles = readProfiles();
    delete profiles[canon];
    writeJson(PROFILE_KEY, profiles);
    forgetToken(canon);
    return next;
  }

  function hashPinLocal(pin, salt) {
    var text = salt + ":" + pin;
    var hash = 2166136261;
    for (var i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }

  function saveLocalProfile(id, profile, pin) {
    var profiles = readProfiles();
    var current = profiles[id] || {};
    var salt = current.pinSalt || Math.random().toString(16).slice(2);
    profiles[id] = {
      nickname: profile && profile.nickname != null ? profile.nickname : current.nickname || "",
      avatar: profile && Object.prototype.hasOwnProperty.call(profile, "avatar") ? profile.avatar : current.avatar || null,
      payme: profile && Object.prototype.hasOwnProperty.call(profile, "payme") ? profile.payme : current.payme || null,
      pinSalt: salt,
      pinHash: pin ? hashPinLocal(pin, salt) : current.pinHash || null,
    };
    writeJson(PROFILE_KEY, profiles);
    rememberId(id);
    return profiles[id];
  }

  function localProfile(id) {
    var row = readProfiles()[id];
    if (!row) return null;
    return { id: id, nickname: row.nickname || "", avatar: row.avatar || null, payme: row.payme || null };
  }

  function localPinOk(id, pin) {
    var row = readProfiles()[id];
    var canon = canonicalPin(pin);
    if (!row || !row.pinHash || !canon) return false;
    return hashPinLocal(canon, row.pinSalt) === row.pinHash;
  }

  function paymeKey(value) {
    if (window.gwmjPayme && window.gwmjPayme.paymeIdentity) return window.gwmjPayme.paymeIdentity(value);
    return null;
  }

  function localPaymeOwner(payme, exceptId) {
    var wanted = paymeKey(payme);
    if (!wanted) return null;
    var profiles = readProfiles();
    var ids = Object.keys(profiles);
    for (var i = 0; i < ids.length; i += 1) {
      if (exceptId && ids[i] === exceptId) continue;
      if (paymeKey(profiles[ids[i]] && profiles[ids[i]].payme) === wanted) return ids[i];
    }
    return null;
  }

  function homeId() {
    try {
      return canonicalPlayerId(localStorage.getItem(HOME_KEY) || "");
    } catch (err) {
      return null;
    }
  }

  function setHomeId(id) {
    var canon = canonicalPlayerId(id);
    try {
      if (canon) localStorage.setItem(HOME_KEY, canon);
      else localStorage.removeItem(HOME_KEY);
    } catch (err) {}
    return canon;
  }

  function clearHomeId() {
    return setHomeId(null);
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
    var departures = game && Array.isArray(game.idDepartures) ? game.idDepartures : [];
    for (var d = 0; d < departures.length; d += 1) {
      var departedId = canonicalPlayerId(departures[d] && departures[d].id);
      if (departedId && !seen[departedId]) {
        seen[departedId] = true;
        ids.push(departedId);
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
    var departures = Array.isArray(game.idDepartures) ? game.idDepartures : [];
    for (var d = departures.length - 1; d >= 0; d -= 1) {
      if (canonicalPlayerId(departures[d] && departures[d].id) !== canon) continue;
      var seatId = seats[departures[d].seat];
      if (departures[d].seat === exceptSeat && !seatId) return null;
      return { seat: departures[d].seat, name: departures[d].nickname || "", departed: true };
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

  var syncCache = { at: 0, value: null, pending: null };

  function syncAvailable() {
    var now = Date.now();
    if (syncCache.value !== null && now - syncCache.at < 30000) {
      return Promise.resolve(syncCache.value);
    }
    if (syncCache.pending) return syncCache.pending;
    syncCache.pending = fetchJson("/api/sync", { method: "GET" }).then(function (probe) {
      var available = Boolean(probe.res && probe.res.ok && probe.body && probe.body.available);
      syncCache.value = available;
      syncCache.at = Date.now();
      syncCache.pending = null;
      return available;
    }).catch(function () {
      syncCache.pending = null;
      return false;
    });
    return syncCache.pending;
  }

  function loadRegistry() {
    var own = readRegistry();
    writeJson(REGISTRY_KEY, own);
    return Promise.resolve(own);
  }

  function lookupId(id) {
    var canon = canonicalPlayerId(id);
    if (!canon) return Promise.resolve({ exists: false });
    return syncAvailable().then(function (available) {
      if (!available) return { id: canon, exists: Boolean(readProfiles()[canon] || readRegistry().indexOf(canon) !== -1) };
      return fetchJson("/api/players?id=" + encodeURIComponent(canon)).then(function (response) {
        if (!response.res.ok) return { id: canon, exists: readRegistry().indexOf(canon) !== -1 };
        return response.body;
      });
    });
  }

  function claimId(id, pin, profile) {
    var canon = canonicalPlayerId(id);
    var canonPin = canonicalPin(pin);
    if (!canon) return Promise.resolve({ ok: false, error: "ID 只可以用英文字母、數字同底線，最多 16 個字。" });
    if (!canonPin) return Promise.resolve({ ok: false, error: "請輸入 4 位數字 PIN。" });
    return syncAvailable().then(function (available) {
      if (!available) {
        var exists = Boolean(readProfiles()[canon]);
        if (exists && !localPinOk(canon, canonPin)) return { ok: false, error: "PIN 唔啱，未能載入呢個 ID。" };
        if (!exists) {
          if (profile && profile.payme && localPaymeOwner(profile.payme, canon)) {
            return { ok: false, error: "呢條 PayMe 已經有人用緊。" };
          }
          saveLocalProfile(canon, profile || {}, canonPin);
        }
        var token = localToken(canon) || ("local-" + Math.random().toString(16).slice(2));
        rememberToken(canon, token);
        return { ok: true, id: canon, existing: exists, token: token, profile: localProfile(canon) };
      }
      return fetchJson("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: canon,
          pin: canonPin,
          nickname: profile && profile.nickname,
          avatar: profile && profile.avatar,
          payme: profile && profile.payme,
        }),
      }).then(function (response) {
        if (response.res.status === 401) return { ok: false, error: "PIN 唔啱，未能載入呢個 ID。" };
        if (response.res.status === 409) return { ok: false, error: "呢條 PayMe 已經有人用緊。" };
        if (!response.res.ok) return { ok: false, error: "而家鎖唔到呢個 ID，請再試。" };
        rememberId(canon);
        rememberToken(canon, response.body.token);
        saveLocalProfile(canon, response.body.profile || {}, null);
        return {
          ok: true,
          id: canon,
          existing: Boolean(response.body.existing),
          token: response.body.token,
          profile: response.body.profile || null,
          records: response.body.records || null,
        };
      });
    }).catch(function () {
      return { ok: false, error: "而家鎖唔到呢個 ID，請再試。" };
    });
  }

  function deleteId(id, pin) {
    var canon = canonicalPlayerId(id);
    var canonPin = canonicalPin(pin);
    if (!canon) return Promise.resolve({ ok: false, error: "ID 只可以用英文字母、數字同底線，最多 16 個字。" });
    if (!canonPin) return Promise.resolve({ ok: false, error: "請輸入 4 位數字 PIN。" });
    return syncAvailable().then(function (available) {
      if (!available) {
        if (!localPinOk(canon, canonPin)) return { ok: false, error: "PIN 唔啱，未能刪除呢個 ID。" };
        return { ok: true, id: canon, registry: forgetLocalId(canon) };
      }
      return fetchJson("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "delete", id: canon, pin: canonPin }),
      }).then(function (response) {
        if (response.res.status === 401) return { ok: false, error: "PIN 唔啱，未能刪除呢個 ID。" };
        if (response.res.status === 404) {
          var local = readProfiles()[canon];
          if (local && local.pinHash && !localPinOk(canon, canonPin)) {
            return { ok: false, error: "PIN 唔啱，未能刪除呢個 ID。" };
          }
          return { ok: true, id: canon, registry: forgetLocalId(canon) };
        }
        if (!response.res.ok) return { ok: false, error: "而家刪唔到呢個 ID，請再試。" };
        return { ok: true, id: canon, registry: forgetLocalId(canon) };
      });
    }).catch(function () {
      return { ok: false, error: "而家刪唔到呢個 ID，請再試。" };
    });
  }

  function updateProfile(id, profile) {
    var canon = canonicalPlayerId(id);
    if (!canon) return Promise.resolve(null);
    if (!canEditOwnProfile(canon)) return Promise.resolve(null);
    var previous = localProfile(canon);
    saveLocalProfile(canon, profile || {}, null);
    return syncAvailable().then(function (available) {
      if (!available) return localProfile(canon);
      return fetchJson("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "update",
          id: canon,
          token: localToken(canon),
          nickname: profile && profile.nickname,
          avatar: profile && Object.prototype.hasOwnProperty.call(profile, "avatar") ? profile.avatar : undefined,
          payme: profile && Object.prototype.hasOwnProperty.call(profile, "payme") ? profile.payme : undefined,
        }),
      }).then(function (response) {
        if (response.res.ok) {
          saveLocalProfile(canon, response.body || profile || {}, null);
          return localProfile(canon);
        }
        if (previous) saveLocalProfile(canon, previous, null);
        return null;
      });
    }).catch(function () {
      return localProfile(canon);
    });
  }

  function saveHomeProfile(id, profile) {
    var canon = canonicalPlayerId(id);
    if (!canon) return Promise.resolve({ ok: false, error: "未登入 ID。" });
    if (!canEditOwnProfile(canon) || homeId() !== canon) {
      return Promise.resolve({ ok: false, error: "只有登入呢個 ID 先可以改名同頭像。" });
    }
    var nickname = profile && typeof profile.nickname === "string" ? profile.nickname.trim().replace(/\s+/g, " ") : "";
    if (!nickname) return Promise.resolve({ ok: false, error: "請填名。" });
    nickname = Array.from(nickname).slice(0, 12).join("");
    var payme = null;
    if (profile && Object.prototype.hasOwnProperty.call(profile, "payme")) {
      if (profile.payme) {
        payme = window.gwmjPayme && window.gwmjPayme.canonicalPayme
          ? window.gwmjPayme.canonicalPayme(profile.payme)
          : profile.payme;
        if (!payme) return Promise.resolve({ ok: false, error: "請輸入 PayMe 個人 PayLink 後面嗰段，或者貼上完整連結。" });
      }
    } else {
      var current = localProfile(canon);
      payme = current && current.payme ? current.payme : null;
    }
    if (payme && localPaymeOwner(payme, canon)) {
      return Promise.resolve({ ok: false, error: "呢條 PayMe 已經有人用緊。" });
    }
    var next = {
      nickname: nickname,
      avatar: localProfile(canon) && localProfile(canon).avatar,
      payme: payme,
    };
    return syncAvailable().then(function (available) {
      if (!available) {
        saveLocalProfile(canon, next, null);
        return { ok: true, profile: localProfile(canon) };
      }
      return fetchJson("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "update",
          id: canon,
          token: localToken(canon),
          nickname: nickname,
          payme: payme,
        }),
      }).then(function (response) {
        if (response.res.status === 401) return { ok: false, error: "PIN 唔啱，未能儲存設定。" };
        if (response.res.status === 409) return { ok: false, error: "呢條 PayMe 已經有人用緊。" };
        if (!response.res.ok) return { ok: false, error: "而家儲唔到設定，請再試。" };
        saveLocalProfile(canon, response.body || next, null);
        return { ok: true, profile: localProfile(canon) };
      });
    }).catch(function () {
      return { ok: false, error: "而家儲唔到設定，請再試。" };
    });
  }

  function loadRanking(id) {
    var canon = canonicalPlayerId(id);
    if (!canon) return Promise.resolve({ ok: false, error: "未登入 ID。" });
    var localRecords = window.gwmjRecords && window.gwmjRecords.readLocalRecords
      ? window.gwmjRecords.readLocalRecords()
      : [];
    var localView = window.gwmjRecords && window.gwmjRecords.rankingBoardFromSummaries
      ? window.gwmjRecords.rankingBoardFromSummaries(localRecords, canon)
      : window.gwmjRecords && window.gwmjRecords.rankingFromSummaries
        ? window.gwmjRecords.rankingFromSummaries(localRecords, canon)
        : { empty: true, rows: [], metric: "shared-session-money", tieBreak: "id-asc" };
    return syncAvailable().then(function (available) {
      if (!available) return { ok: true, ranking: localView };
      return fetchJson("/api/players", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "ranking",
          id: canon,
          token: localToken(canon),
        }),
      }).then(function (response) {
        if (response.res.status === 401) return { ok: false, error: "PIN 唔啱，未能載入排名榜。" };
        if (!response.res.ok) return { ok: true, ranking: localView };
        return { ok: true, ranking: response.body };
      });
    }).catch(function () {
      return { ok: true, ranking: localView };
    });
  }

  var root = typeof window === "undefined" ? globalThis : window;
  root.gwmjPlayerIds = {
    REGISTRY_KEY: REGISTRY_KEY,
    canonicalPlayerId: canonicalPlayerId,
    canonicalPin: canonicalPin,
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
    lookupId: lookupId,
    claimId: claimId,
    deleteId: deleteId,
    updateProfile: updateProfile,
    saveHomeProfile: saveHomeProfile,
    loadRanking: loadRanking,
    homeId: homeId,
    setHomeId: setHomeId,
    clearHomeId: clearHomeId,
    localToken: localToken,
    forgetToken: forgetToken,
    localProfile: localProfile,
    canEditOwnProfile: canEditOwnProfile,
  };
})();
