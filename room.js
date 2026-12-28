(function () {
  var STORAGE_KEY = "gd-mahjong:v1";
  var BACKUP_KEY = "gd-mahjong:solo-backup";
  var MODE_KEY = "gd-mahjong:mode";

  function storageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (err) {
      return false;
    }
  }

  function storageRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch (err) {}
  }

  function seatHasPlayerId(state, seat) {
    if (!state || !Array.isArray(state.playerIds)) return false;
    var id = state.playerIds[seat];
    return typeof id === "string" && id.replace(/\s+/g, "") !== "";
  }

  function cleanLobbyLeftoverState(state) {
    if (!state || typeof state !== "object" || Array.isArray(state)) return false;
    if (state.started !== false) return false;
    if (!Array.isArray(state.players) || state.players[1] !== "吸錢大嫂") return false;
    if (seatHasPlayerId(state, 1)) return false;
    state.players = state.players.slice();
    state.players[1] = "南";
    if (Array.isArray(state.avatars)) {
      state.avatars = state.avatars.slice();
      state.avatars[1] = null;
    }
    return true;
  }

  function cleanStoredLobbyKey(key) {
    var raw = storageGet(key);
    if (raw == null) return;
    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return;
    }
    if (!cleanLobbyLeftoverState(parsed)) return;
    storageSet(key, JSON.stringify(parsed));
  }

  function cleanLobbyLeftover() {
    cleanStoredLobbyKey(STORAGE_KEY);
    cleanStoredLobbyKey(BACKUP_KEY);
  }

  function parseRoomCode(input) {
    if (input == null) return "";
    var text = String(input).trim();
    if (!text) return "";
    try {
      if (/^https?:/i.test(text)) {
        var url = new URL(text);
        text = url.searchParams.get("room") || url.hash.replace(/^#/, "");
      }
    } catch (err) {
      return "";
    }
    text = text.replace(/^#/, "");
    var embedded = text.match(/(?:^|[?&#])room=([A-Za-z0-9]+)/i);
    if (embedded) text = embedded[1];
    text = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (/^[0-9]{4}$/.test(text) || /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(text)) return text;
    return "";
  }

  function roomParam() {
    var search = "";
    var hash = "";
    try {
      search = location.search || "";
      hash = location.hash || "";
    } catch (err) {
      return { present: false, code: "" };
    }
    var query = new URLSearchParams(search).get("room");
    if (query == null || query === "") {
      var hashMatch = hash.match(/(?:^#|[?&#])room=([^&]+)/i);
      if (!hashMatch && /^#[A-Za-z0-9]+$/.test(hash)) hashMatch = [hash, hash.slice(1)];
      if (!hashMatch) return { present: false, code: "" };
      query = decodeURIComponent(hashMatch[1]);
    }
    return { present: true, code: parseRoomCode(query) };
  }

  function fetchJson(url, options, ms) {
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (ctrl) ctrl.abort();
    }, ms || 8000);
    var init = options ? Object.assign({}, options) : {};
    init.cache = "no-store";
    if (ctrl) init.signal = ctrl.signal;
    return fetch(url, init).then(function (res) {
      return res.json().catch(function () {
        return {};
      }).then(function (body) {
        return { res: res, body: body };
      });
    }).finally(function () {
      clearTimeout(timer);
    });
  }

  function createRoomClient() {
    var client = {
      code: null,
      version: 0,
      available: false,
      status: "",
      conflict: false,
      offline: false,
      ready: false,
      busy: false,
      alive: false,
      applying: false,
      flushing: false,
      desired: null,
      seedJson: null,
      lastJson: null,
      dispatch: null,
      normalize: null,
      timer: null,
      listeners: new Set(),
      snap: null,
      snapJson: "",
      subscribe: function (cb) {
        client.listeners.add(cb);
        return function () {
          client.listeners.delete(cb);
        };
      },
      emit: function () {
        client.snap = null;
        client.snapJson = "";
        client.listeners.forEach(function (cb) {
          cb();
        });
      },
      snapshot: function () {
        var next = {
          code: client.code,
          available: client.available,
          status: client.status,
          conflict: client.conflict,
          offline: client.offline,
          version: client.version,
          ready: client.ready,
          busy: client.busy,
        };
        var json = JSON.stringify(next);
        if (json === client.snapJson && client.snap) return client.snap;
        client.snapJson = json;
        client.snap = next;
        return next;
      },
      backupIfSolo: function () {
        var mode = storageGet(MODE_KEY);
        if (mode && mode.indexOf("room:") === 0) return;
        var current = storageGet(STORAGE_KEY);
        if (current != null) storageSet(BACKUP_KEY, current);
      },
      rememberSoloBackup: function (code) {
        var mode = storageGet(MODE_KEY);
        if (mode === "room:" + code) return;
        if (!mode || mode === "solo") {
          var current = storageGet(STORAGE_KEY);
          if (current != null) storageSet(BACKUP_KEY, current);
        }
      },
      restoreSolo: function () {
        var backup = storageGet(BACKUP_KEY);
        if (backup != null) storageSet(STORAGE_KEY, backup);
        else storageRemove(STORAGE_KEY);
        storageSet(MODE_KEY, "solo");
        cleanLobbyLeftover();
      },
      startPoll: function () {
        client.alive = true;
        if (client.timer) return;
        client.timer = setInterval(function () {
          client.poll();
        }, 2000);
        if (client.timer && typeof client.timer.unref === "function") client.timer.unref();
        if (typeof document !== "undefined" && !client.listening) {
          client.listening = true;
          document.addEventListener("visibilitychange", function () {
            if (document.visibilityState === "visible") client.poll();
          });
        }
      },
      stop: function () {
        client.alive = false;
        if (client.timer) clearInterval(client.timer);
        client.timer = null;
      },
      showLoading: function () {
        if (typeof document === "undefined") return;
        var root = document.getElementById("root");
        if (!root) return;
        root.textContent = "";
        var note = document.createElement("p");
        note.className = "room-boot";
        note.textContent = "載入緊房間…";
        root.appendChild(note);
      },
      prepare: function () {
        return client.load().catch(function () {
          client.available = false;
          client.status = "同步未開通，呢部機仍然可以自己計分。";
        }).then(function () {
          client.emit();
        });
      },
      load: function () {
        var room = roomParam();
        if (room.present) client.showLoading();
        return fetchJson("/api/sync", { method: "GET" }, 2500).then(function (probe) {
          client.available = Boolean(probe.res && probe.res.ok && probe.body && probe.body.available);
        }).catch(function () {
          client.available = false;
        }).then(function () {
          if (!room.present) {
            var mode = storageGet(MODE_KEY);
            if (mode && mode.indexOf("room:") === 0) client.restoreSolo();
            else if (!mode) storageSet(MODE_KEY, "solo");
            cleanLobbyLeftover();
            return;
          }
          cleanStoredLobbyKey(BACKUP_KEY);
          if (!room.code) {
            client.status = "房號唔啱。";
            return;
          }
          if (!client.available) {
            client.status = "同步未開通，開唔到共享房。呢部機仍然可以自己計分。";
            return;
          }
          return fetchJson("/api/rooms/" + room.code).then(function (response) {
            if (response.res.status === 404 || response.res.status === 400) {
              client.status = "冇呢個房號，請再對一次。";
              return;
            }
            if (!response.res.ok) {
              client.failRoomLoad(room.code);
              return;
            }
            client.accept(room.code, response.body);
          }).catch(function () {
            client.failRoomLoad(room.code);
          });
        });
      },
      failRoomLoad: function (code) {
        client.offline = true;
        if (storageGet(MODE_KEY) === "room:" + code) {
          client.code = code;
          client.ready = false;
          client.status = "暫時連唔上房間。";
          client.startPoll();
          return;
        }
        client.status = "暫時連唔上房間，而家顯示呢部機自己嘅紀錄。";
      },
      accept: function (code, body) {
        var norm = client.normalize ? client.normalize(body.state) : null;
        if (!norm) {
          client.status = "房間紀錄壞咗。";
          return;
        }
        var json = JSON.stringify(norm);
        client.rememberSoloBackup(code);
        storageSet(MODE_KEY, "room:" + code);
        storageSet(STORAGE_KEY, json);
        client.code = code;
        client.version = Number(body.version);
        client.ready = true;
        client.seedJson = json;
        client.lastJson = json;
        client.offline = false;
        client.conflict = false;
        client.status = "";
        client.startPoll();
      },
      onLocal: function (game, dispatch) {
        client.dispatch = dispatch;
        var json = JSON.stringify(game);
        if (client.applying) {
          client.applying = false;
          client.lastJson = json;
          client.desired = null;
          client.emit();
          return;
        }
        if (client.seedJson) {
          var seed = client.seedJson;
          client.seedJson = null;
          if (json === seed) {
            client.lastJson = json;
            return;
          }
        }
        if (!client.code || !client.ready) {
          client.lastJson = json;
          return;
        }
        if (json === client.lastJson) return;
        client.desired = { game: game, json: json };
        if (client.conflict) return;
        client.flush();
      },
      flush: function () {
        if (client.inflight) return client.inflight;
        if (client.conflict || !client.desired || !client.ready || !client.code) {
          return Promise.resolve();
        }
        client.flushing = true;
        var snapshot = client.desired;
        var failed = false;
        client.inflight = fetchJson("/api/rooms/" + client.code, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ expectedVersion: client.version, state: snapshot.game }),
        }).then(function (response) {
          if (response.res.status === 409) {
            client.conflict = true;
            client.offline = false;
            client.status = "有人同時改咗，呢次未入到帳。請撳更新，再記多次。";
            return;
          }
          if (!response.res.ok) throw new Error("upload");
          var norm = client.normalize ? client.normalize(response.body.state) : null;
          var normJson = norm ? JSON.stringify(norm) : snapshot.json;
          client.version = Number(response.body.version);
          client.offline = false;
          client.conflict = false;
          client.status = "";
          if (client.desired === snapshot) client.desired = null;
          if (norm && normJson !== snapshot.json && client.dispatch) {
            client.applying = true;
            client.lastJson = normJson;
            client.dispatch({ type: "load", game: norm });
          } else {
            client.lastJson = snapshot.json;
          }
        }).catch(function () {
          failed = true;
          client.offline = true;
          client.status = "上載唔到，會再試。";
        }).then(function () {
          client.flushing = false;
          client.inflight = null;
          client.emit();
          if (!failed && !client.conflict && client.desired && client.desired !== snapshot) {
            return client.flush();
          }
        });
        return client.inflight;
      },
      poll: function () {
        if (!client.alive || !client.code || client.conflict || client.flushing) return Promise.resolve();
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return Promise.resolve();
        if (client.desired && client.ready) return client.flush();
        return fetchJson("/api/rooms/" + client.code).then(function (response) {
          if (!client.alive || client.conflict || client.flushing || client.desired) return;
          if (!response.res.ok) {
            client.offline = true;
            client.status = response.res.status === 404
              ? "冇呢個房號，請再對一次。"
              : "暫時連唔上房間。";
            client.emit();
            return;
          }
          var norm = client.normalize ? client.normalize(response.body.state) : null;
          if (!norm) {
            client.status = "房間紀錄壞咗。";
            client.emit();
            return;
          }
          var json = JSON.stringify(norm);
          var version = Number(response.body.version);
          var localSaved = client.desired && client.desired.game ? client.desired.game : null;
          if (!localSaved) {
            try {
              localSaved = client.lastJson ? JSON.parse(client.lastJson) : null;
            } catch (err) {
              localSaved = null;
            }
          }
          var localFirst = localSaved && localSaved.hands && localSaved.hands[0] && localSaved.hands[0].id;
          var remoteFirst = norm.hands && norm.hands[0] && norm.hands[0].id;
          if (
            localSaved &&
            localSaved.sessionSaved === true &&
            norm.sessionSaved !== true &&
            localFirst &&
            localFirst === remoteFirst
          ) {
            client.desired = {
              game: Object.assign({}, norm, { sessionSaved: true }),
              json: JSON.stringify(Object.assign({}, norm, { sessionSaved: true })),
            };
            client.version = version;
            client.emit();
            return client.flush();
          }
          client.offline = false;
          client.ready = true;
          if (
            client.status === "暫時連唔上房間。" ||
            client.status === "上載唔到，會再試。" ||
            client.status === "暫時連唔上房間，而家顯示呢部機自己嘅紀錄。"
          ) {
            client.status = "";
          }
          if (version === client.version && json === client.lastJson) {
            client.emit();
            return;
          }
          if (json === client.lastJson) {
            client.version = version;
            client.emit();
            return;
          }
          client.version = version;
          if (!client.dispatch) {
            client.lastJson = json;
            client.emit();
            return;
          }
          client.applying = true;
          client.lastJson = json;
          storageSet(STORAGE_KEY, json);
          client.dispatch({ type: "load", game: norm });
          client.emit();
        }).catch(function () {
          client.offline = true;
          if (!client.status) client.status = "暫時連唔上房間。";
          client.emit();
        });
      },
      create: function (state) {
        if (client.busy) return Promise.resolve();
        if (client.available === false) {
          client.status = "同步未開通，呢部機仍然可以自己計分。";
          client.emit();
          return Promise.resolve();
        }
        client.busy = true;
        client.status = "";
        client.emit();
        return fetchJson("/api/rooms", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ state: state }),
        }).then(function (response) {
          if (response.res.status === 503) {
            client.available = false;
            client.status = "同步未開通，呢部機仍然可以自己計分。";
            return;
          }
          if (!response.res.ok || !response.body.code) {
            client.status = "開唔到房，請再試。";
            return;
          }
          client.backupIfSolo();
          location.href = location.pathname + "?room=" + response.body.code;
        }).catch(function () {
          client.status = "開唔到房，請再試。";
        }).then(function () {
          client.busy = false;
          client.emit();
        });
      },
      join: function (raw) {
        var code = parseRoomCode(raw);
        if (!code) {
          client.status = "房號唔啱。";
          client.emit();
          return Promise.resolve();
        }
        if (client.available === false) {
          client.status = "同步未開通，呢部機仍然可以自己計分。";
          client.emit();
          return Promise.resolve();
        }
        return fetchJson("/api/rooms/" + code).then(function (response) {
          if (response.res.status === 404 || response.res.status === 400) {
            client.status = "冇呢個房號，請再對一次。";
            client.emit();
            return;
          }
          if (!response.res.ok) {
            client.status = "而家入唔到房。";
            client.emit();
            return;
          }
          client.backupIfSolo();
          location.href = location.pathname + "?room=" + code;
        }).catch(function () {
          client.status = "而家入唔到房。";
          client.emit();
        });
      },
      refresh: function () {
        if (!client.code) return Promise.resolve();
        client.conflict = false;
        client.desired = null;
        client.status = "";
        client.offline = false;
        client.emit();
        return fetchJson("/api/rooms/" + client.code).then(function (response) {
          if (!response.res.ok) {
            client.conflict = true;
            client.status = "而家更新唔到，請再試。";
            client.emit();
            return;
          }
          var norm = client.normalize ? client.normalize(response.body.state) : null;
          if (!norm || !client.dispatch) {
            client.status = "房間紀錄壞咗。";
            client.emit();
            return;
          }
          var json = JSON.stringify(norm);
          client.version = Number(response.body.version);
          client.ready = true;
          client.applying = true;
          client.lastJson = json;
          storageSet(STORAGE_KEY, json);
          client.dispatch({ type: "load", game: norm });
          client.status = "";
          client.emit();
        }).catch(function () {
          client.status = "而家更新唔到，請再試。";
          client.emit();
        });
      },
      leave: function () {
        client.stop();
        client.restoreSolo();
        client.code = null;
        client.ready = false;
        location.href = location.pathname;
      },
    };
    return client;
  }

  var root = typeof window === "undefined" ? globalThis : window;
  root.gwmjRoom = createRoomClient();
  root.createGwmjRoomClient = createRoomClient;
})();
