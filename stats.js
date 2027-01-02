(function () {
  var LOCAL_KEY = "gd-mahjong:records";

  function canonicalPlayerId(value) {
    return window.gwmjPlayerIds ? window.gwmjPlayerIds.canonicalPlayerId(value) : null;
  }

  function seatPlayerId(game, seat) {
    return canonicalPlayerId(game && game.playerIds && game.playerIds[seat]);
  }

  function departureIdAt(game, seat, at) {
    var departures = game && Array.isArray(game.idDepartures) ? game.idDepartures : [];
    for (var i = 0; i < departures.length; i += 1) {
      if (departures[i] && departures[i].seat === seat && departures[i].at === at) {
        var id = canonicalPlayerId(departures[i].id);
        if (id) return id;
      }
    }
    return null;
  }

  function seatEvents(game, seat) {
    var byAt = {};
    var order = [];
    function slot(at) {
      if (!byAt[at]) {
        byAt[at] = { at: at, id: null, nickname: "" };
        order.push(at);
      }
      return byAt[at];
    }
    var subs = game && Array.isArray(game.substitutions) ? game.substitutions : [];
    for (var i = 0; i < subs.length; i += 1) {
      if (!subs[i] || subs[i].seat !== seat) continue;
      var current = slot(subs[i].at);
      var leftId = canonicalPlayerId(subs[i].leftId) || departureIdAt(game, seat, subs[i].at);
      if (leftId) current.id = leftId;
      if (subs[i].left) current.nickname = subs[i].left;
    }
    var departures = game && Array.isArray(game.idDepartures) ? game.idDepartures : [];
    for (var d = 0; d < departures.length; d += 1) {
      if (!departures[d] || departures[d].seat !== seat) continue;
      var dep = slot(departures[d].at);
      var depId = canonicalPlayerId(departures[d].id);
      if (!dep.id && depId) dep.id = depId;
      if (!dep.nickname && departures[d].nickname) dep.nickname = departures[d].nickname;
    }
    order.sort(function (a, b) { return a - b; });
    return order.map(function (at) { return byAt[at]; });
  }

  function playerIdAtHand(game, seat, handIndex) {
    var events = seatEvents(game, seat);
    for (var i = 0; i < events.length; i += 1) {
      if (handIndex < events[i].at) return events[i].id;
    }
    return seatPlayerId(game, seat);
  }

  function nicknameAtHand(game, seat, handIndex) {
    var events = seatEvents(game, seat);
    for (var i = 0; i < events.length; i += 1) {
      if (handIndex < events[i].at) return events[i].nickname;
    }
    return (game && game.players && game.players[seat]) || "";
  }

  function emptyRow(id, nickname) {
    return {
      id: id || null,
      nickname: nickname || "",
      wins: 0,
      fan8: 0,
      fan9: 0,
      fan10: 0,
      selfDrawWins: 0,
      discardWins: 0,
      kongs: 0,
      exposedKongs: 0,
      concealedKongs: 0,
      addedKongs: 0,
      money: 0
    };
  }

  function addKongCount(row, kongBy) {
    row.kongs += 1;
    if (kongBy === "exposed") row.exposedKongs += 1;
    else if (kongBy === "concealed") row.concealedKongs += 1;
    else if (kongBy === "added") row.addedKongs += 1;
  }

  function rowForHand(game, tenures, rows, seat, index) {
    var id = playerIdAtHand(game, seat, index);
    var nickname = nicknameAtHand(game, seat, index);
    var cover = null;
    for (var c = 0; c < tenures.length; c += 1) {
      if (tenures[c].seat === seat && index >= tenures[c].from && index < tenures[c].to) cover = tenures[c];
    }
    if (!cover) {
      var handCount = game && game.hands ? game.hands.length : 0;
      for (var f = 0; f < tenures.length; f += 1) {
        if (tenures[f].seat === seat && tenures[f].to === handCount) cover = tenures[f];
      }
    }
    var key = rowKey(id, seat, cover ? cover.from : 0, nickname);
    var row = rows[key] || emptyRow(id, nickname);
    row.nickname = nickname || row.nickname;
    return { key: key, row: row };
  }

  function rowKey(id, seat, from, nickname) {
    return id ? "id:" + id : "nick:" + seat + ":" + from + ":" + (nickname || "");
  }

  function tenuresOf(game) {
    var tenures = [];
    var handCount = game && game.hands ? game.hands.length : 0;
    for (var seat = 0; seat < 4; seat += 1) {
      var seatSubs = seatEvents(game, seat);
      var from = 0;
      for (var i = 0; i < seatSubs.length; i += 1) {
        if (seatSubs[i].at > from) {
          tenures.push({
            seat: seat,
            from: from,
            to: seatSubs[i].at,
            id: seatSubs[i].id,
            nickname: seatSubs[i].nickname || "",
          });
        }
        from = seatSubs[i].at;
      }
      tenures.push({
        seat: seat,
        from: from,
        to: handCount,
        id: seatPlayerId(game, seat),
        nickname: (game.players && game.players[seat]) || "",
      });
    }
    return tenures;
  }

  function scoreDeltas(game, hand) {
    if (!hand || hand.kind === "draw") return [0, 0, 0, 0];
    try {
      if (window.gwmjJackpot && typeof window.gwmjJackpot.adjustedDeltas === "function") {
        return window.gwmjJackpot.adjustedDeltas(game, hand);
      }
      if (typeof window.gwmjHandDeltas === "function") {
        return window.gwmjHandDeltas(game, hand);
      }
      if (game.ruleId === "mainland" && window.gwmjScoreMainland) {
        return window.gwmjScoreMainland({
          stakeId: game.stakeId,
          kind: hand.kind,
          winnerId: hand.winnerId,
          winBy: hand.winBy,
          discarderId: hand.discarderId,
          winnerIds: hand.winnerIds,
          playerId: hand.playerId,
          kongBy: hand.kongBy,
          scoreVersion: hand.scoreVersion,
        }).deltas;
      }
      if (window.gwmjScoreGuangdong) {
        return window.gwmjScoreGuangdong({
          stakeId: game.stakeId,
          cap: game.cap,
          winnerId: hand.winnerId,
          winBy: hand.winBy,
          discarderId: hand.discarderId,
          declaredFan: hand.declaredFan,
        }).deltas;
      }
      return [0, 0, 0, 0];
    } catch (err) {
      return [0, 0, 0, 0];
    }
  }

  function currentGameStats(game) {
    var rows = {};
    var tenures = tenuresOf(game || {});
    var hands = (game && game.hands) || [];
    for (var t = 0; t < tenures.length; t += 1) {
      var tenure = tenures[t];
      var amount = 0;
      for (var i = tenure.from; i < tenure.to && i < hands.length; i += 1) {
        var delta = scoreDeltas(game, hands[i])[tenure.seat];
        if (window.gwmjJackpot && window.gwmjJackpot.fracFromNumber) {
          amount = window.gwmjJackpot.fracNumber(window.gwmjJackpot.frac(
            window.gwmjJackpot.fracFromNumber(amount).n * window.gwmjJackpot.fracFromNumber(delta).d
              + window.gwmjJackpot.fracFromNumber(delta).n * window.gwmjJackpot.fracFromNumber(amount).d,
            window.gwmjJackpot.fracFromNumber(amount).d * window.gwmjJackpot.fracFromNumber(delta).d
          ));
        } else {
          amount += delta;
        }
      }
      var key = rowKey(tenure.id, tenure.seat, tenure.from, tenure.nickname);
      var row = rows[key] || emptyRow(tenure.id, tenure.nickname);
      row.nickname = tenure.nickname || row.nickname;
      row.money += amount;
      rows[key] = row;
    }
    var guangdong = !game || game.ruleId !== "mainland";
    for (var h = 0; h < hands.length; h += 1) {
      var hand = hands[h];
      if (!hand || hand.kind !== "win") continue;
      var winnerSeats = mainlandWinnerSeats(game, hand);
      for (var w = 0; w < winnerSeats.length; w += 1) {
        var seat = winnerSeats[w];
        var found = rowForHand(game, tenures, rows, seat, h);
        var winRow = found.row;
        winRow.wins += 1;
        if (hand.winBy === "self-draw") winRow.selfDrawWins += 1;
        if (hand.winBy === "discard" || hand.winBy === "bao-self-draw") winRow.discardWins += 1;
        if (guangdong && Number.isInteger(hand.declaredFan)) {
          var counted = Math.min(hand.declaredFan, game && game.cap === 10 ? 10 : 8);
          if (counted === 8) winRow.fan8 += 1;
          if (counted === 9) winRow.fan9 += 1;
          if (counted === 10) winRow.fan10 += 1;
        }
        rows[found.key] = winRow;
      }
    }
    if (!guangdong) {
      for (var k = 0; k < hands.length; k += 1) {
        var kong = hands[k];
        if (!kong || kong.kind !== "kong") continue;
        var kongFound = rowForHand(game, tenures, rows, kong.playerId, k);
        addKongCount(kongFound.row, kong.kongBy);
        rows[kongFound.key] = kongFound.row;
      }
    }
    var list = Object.keys(rows).map(function (key) { return rows[key]; });
    list.sort(function (a, b) {
      if (a.id && b.id) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      if (a.id) return -1;
      if (b.id) return 1;
      return String(a.nickname).localeCompare(String(b.nickname), "zh-Hant");
    });
    return { ruleId: game && game.ruleId === "mainland" ? "mainland" : "guangdong", players: list };
  }

  function finishedGameSummary(game, extras) {
    extras = extras || {};
    var stats = currentGameStats(game);
    if (window.gwmjJackpot && window.gwmjJackpot.jackpotShareOf && window.gwmjJackpot.jackpotShareOf(game)) {
      var split = window.gwmjJackpot.endSplit(game);
      stats.players = stats.players.map(function (row) { return Object.assign({}, row); });
      for (var s = 0; s < split.splits.length; s += 1) {
        var person = split.splits[s];
        var match = null;
        for (var p = 0; p < stats.players.length; p += 1) {
          var row = stats.players[p];
          if (person.playerId && row.id === person.playerId) { match = row; break; }
          if (!person.playerId && !row.id && row.nickname === person.name) { match = row; break; }
        }
        if (!match) {
          for (var q = 0; q < stats.players.length; q += 1) {
            if (stats.players[q].nickname === person.name) { match = stats.players[q]; break; }
          }
        }
        if (match) match.money += window.gwmjJackpot.fracNumber(person.amount);
      }
    }
    var finishedAt = extras.finishedAt || new Date().toISOString();
    return {
      id: extras.id || sessionSummaryId(game, extras.roomCode) || ("game-" + finishedAt + "-" + Math.random().toString(36).slice(2, 8)),
      finishedAt: finishedAt,
      roomCode: extras.roomCode || null,
      sessionKey: sessionHandKey(game),
      ruleId: stats.ruleId,
      cap: game && game.cap === 10 ? 10 : game && game.cap === 8 ? 8 : null,
      hands: ((game && game.hands) || []).map(function (hand, index) {
        var record = { id: hand.id, kind: hand.kind, index: index };
        if (hand.kind === "win") {
          record.winner = nicknameAtHand(game, hand.winnerId, index);
          record.winnerPlayerId = playerIdAtHand(game, hand.winnerId, index);
          record.winBy = hand.winBy;
          if (hand.discarderId != null) {
            record.discarder = nicknameAtHand(game, hand.discarderId, index);
            record.discarderPlayerId = playerIdAtHand(game, hand.discarderId, index);
          }
          var winnerSeats = mainlandWinnerSeats(game, hand);
          if (winnerSeats.length > 1) {
            record.winnerIds = winnerSeats.slice();
            record.winners = winnerSeats.map(function (seat) { return nicknameAtHand(game, seat, index); });
            record.winnerPlayerIds = winnerSeats.map(function (seat) { return playerIdAtHand(game, seat, index); });
            record.winner = record.winners.join("、");
          }
          if (Number.isInteger(hand.declaredFan)) {
            record.declaredFan = hand.declaredFan;
            record.countedFan = Math.min(hand.declaredFan, game && game.cap === 10 ? 10 : 8);
          }
        } else if (hand.kind === "kong") {
          record.player = nicknameAtHand(game, hand.playerId, index);
          record.playerPlayerId = playerIdAtHand(game, hand.playerId, index);
          record.kongBy = hand.kongBy;
          if (hand.discarderId != null) {
            record.discarder = nicknameAtHand(game, hand.discarderId, index);
            record.discarderPlayerId = playerIdAtHand(game, hand.discarderId, index);
          }
        }
        record.seatPlayerIds = [0, 1, 2, 3].map(function (seat) {
          return playerIdAtHand(game, seat, index);
        });
        if (hand.scoreVersion === 2 || hand.scoreVersion === 3) record.scoreVersion = hand.scoreVersion;
        return record;
      }),
      players: stats.players.map(function (row) {
        return {
          id: row.id,
          nickname: row.nickname,
          wins: row.wins,
          fan8: row.fan8,
          fan10: row.fan10,
          money: row.money,
        };
      }),
    };
  }

  function readLocalRecords() {
    try {
      var raw = localStorage.getItem(LOCAL_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      return [];
    }
  }

  function writeLocalRecords(list) {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
    } catch (err) {}
  }

  function rememberSummary(summary) {
    var list = readLocalRecords().filter(function (item) {
      return item && item.id !== summary.id && !sameSavedSession(item, summary);
    });
    list.unshift(summary);
    writeLocalRecords(list);
    return list;
  }

  function periodKey(iso, grain) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return null;
    var year = date.getUTCFullYear();
    var month = String(date.getUTCMonth() + 1).padStart(2, "0");
    return grain === "year" ? String(year) : year + "-" + month;
  }

  function aggregateRecords(summaries, grain) {
    var groups = {};
    for (var i = 0; i < (summaries || []).length; i += 1) {
      var summary = summaries[i];
      var key = periodKey(summary.finishedAt, grain);
      if (!key) continue;
      var bucket = groups[key] || { period: key, players: {} };
      var players = summary.players || [];
      for (var p = 0; p < players.length; p += 1) {
        var id = canonicalPlayerId(players[p].id);
        if (!id) continue;
        var row = bucket.players[id] || {
          id: id,
          nickname: players[p].nickname || "",
          games: 0,
          wins: 0,
          fan8: 0,
          fan10: 0,
          money: 0,
        };
        row.nickname = players[p].nickname || row.nickname;
        row.games += 1;
        row.wins += Number(players[p].wins) || 0;
        row.fan8 += Number(players[p].fan8) || 0;
        row.fan10 += Number(players[p].fan10) || 0;
        row.money += Number(players[p].money) || 0;
        bucket.players[id] = row;
      }
      groups[key] = bucket;
    }
    return Object.keys(groups).sort().reverse().map(function (period) {
      var bucket = groups[period];
      return {
        period: period,
        players: Object.keys(bucket.players).sort().map(function (id) { return bucket.players[id]; }),
      };
    });
  }

  function summaryHasPlayer(summary, id) {
    return ((summary && summary.players) || []).some(function (player) {
      return canonicalPlayerId(player.id) === id;
    });
  }

  function playerMoneyInSummary(summary, id) {
    var money = 0;
    var players = (summary && summary.players) || [];
    for (var i = 0; i < players.length; i += 1) {
      if (canonicalPlayerId(players[i].id) === id) money += Number(players[i].money) || 0;
    }
    return money;
  }

  function kongPlayerId(hand) {
    var direct = canonicalPlayerId(hand && hand.playerPlayerId);
    if (direct) return direct;
    if (hand && Number.isInteger(hand.playerId) && Array.isArray(hand.seatPlayerIds)) {
      return canonicalPlayerId(hand.seatPlayerIds[hand.playerId]);
    }
    return null;
  }

  function kongDiscarderId(hand) {
    var direct = canonicalPlayerId(hand && hand.discarderPlayerId);
    if (direct) return direct;
    if (hand && Number.isInteger(hand.discarderId) && Array.isArray(hand.seatPlayerIds)) {
      return canonicalPlayerId(hand.seatPlayerIds[hand.discarderId]);
    }
    return null;
  }

  function playerOnHand(summary, hand, id) {
    if (hand && Array.isArray(hand.seatPlayerIds)) {
      for (var s = 0; s < hand.seatPlayerIds.length; s += 1) {
        if (canonicalPlayerId(hand.seatPlayerIds[s]) === id) return true;
      }
      return false;
    }
    var named = [hand && hand.winnerPlayerId, hand && hand.discarderPlayerId, hand && hand.playerPlayerId];
    if (hand && Array.isArray(hand.winnerPlayerIds)) {
      for (var extra = 0; extra < hand.winnerPlayerIds.length; extra += 1) named.push(hand.winnerPlayerIds[extra]);
    }
    for (var n = 0; n < named.length; n += 1) {
      if (canonicalPlayerId(named[n]) === id) return true;
    }
    return summaryHasPlayer(summary, id);
  }

  function winnerPlayerIdsOf(hand) {
    var ids = [];
    if (hand && Array.isArray(hand.winnerPlayerIds) && hand.winnerPlayerIds.length) {
      for (var i = 0; i < hand.winnerPlayerIds.length; i += 1) {
        var extraId = canonicalPlayerId(hand.winnerPlayerIds[i]);
        if (extraId) ids.push(extraId);
      }
      return ids;
    }
    var winnerId = canonicalPlayerId(hand && hand.winnerPlayerId);
    return winnerId ? [winnerId] : [];
  }

  function mainlandWinnerSeats(game, hand) {
    if (game && game.ruleId === "mainland" && hand && hand.winBy === "discard" && Array.isArray(hand.winnerIds) && hand.winnerIds.length > 1) {
      return hand.winnerIds.slice();
    }
    return hand && (hand.winnerId === 0 || hand.winnerId === 1 || hand.winnerId === 2 || hand.winnerId === 3) ? [hand.winnerId] : [];
  }

  function handCountedFan(hand, summary) {
    if (hand && Number.isInteger(hand.countedFan)) return hand.countedFan;
    if (!hand || !Number.isInteger(hand.declaredFan)) return null;
    var cap = summary && summary.cap === 10 ? 10 : 8;
    return Math.min(hand.declaredFan, cap);
  }

  function storedRuleId(summary) {
    var value = summary && summary.ruleId;
    if (value === "mainland" || value === "guangdong") return value;
    return null;
  }

  function recordRuleId(summary) {
    return storedRuleId(summary) === "mainland" ? "mainland" : "guangdong";
  }

  function summariesForRule(summaries, ruleId) {
    var wanted = ruleId === "mainland" ? "mainland" : "guangdong";
    var list = [];
    for (var i = 0; i < (summaries || []).length; i += 1) {
      if (recordRuleId(summaries[i]) === wanted) list.push(summaries[i]);
    }
    return list;
  }

  function unlabeledRuleCount(summaries) {
    var count = 0;
    for (var i = 0; i < (summaries || []).length; i += 1) {
      if (storedRuleId(summaries[i]) == null) count += 1;
    }
    return count;
  }

  function recordHandLine(hand) {
    if (!hand) return "";
    if (hand.kind === "draw") return "流局";
    if (hand.kind === "kong") {
      var player = hand.player || "";
      if (hand.kongBy === "exposed") {
        return hand.discarder ? player + " 包槓 · " + hand.discarder + "打出" : player + " 包槓";
      }
      if (hand.kongBy === "added") return player + " 補槓";
      return player + " 暗槓";
    }
    var winners = hand.winners && hand.winners.length > 1 ? hand.winners : null;
    var winner = winners ? winners.join("、") : (hand.winner || "");
    var fan = Number.isInteger(hand.declaredFan) ? " " + hand.declaredFan + "番" : "";
    if (hand.winBy === "self-draw") return winner + " 自摸" + fan;
    var discarder = hand.discarder || "";
    if (hand.winBy === "bao-self-draw") {
      return discarder ? winner + " 食糊" + fan + " · " + discarder + "包自摸" : winner + " 食糊" + fan;
    }
    var multi = winners && winners.length === 2 ? " · 雙響" : winners && winners.length === 3 ? " · 三響" : "";
    return discarder ? winner + " 食糊" + fan + " · " + discarder + "出銃" + multi : winner + " 食糊" + fan + multi;
  }

  function recordsByRule(summaries, playerId) {
    var guangdong = summariesForRule(summaries, "guangdong");
    var mainland = summariesForRule(summaries, "mainland");
    var wanted = canonicalPlayerId(playerId);
    return {
      unlabeledRuleCount: unlabeledRuleCount(summaries),
      unlabeledRuleTreatment: "guangdong",
      guangdong: {
        summaries: guangdong,
        months: aggregateRecords(guangdong, "month"),
        years: aggregateRecords(guangdong, "year"),
        lifetime: wanted ? playerLifetimeStats(guangdong, wanted) : null,
      },
      mainland: {
        summaries: mainland,
        months: aggregateRecords(mainland, "month"),
        years: aggregateRecords(mainland, "year"),
        lifetime: wanted ? playerLifetimeStats(mainland, wanted) : null,
      },
    };
  }

  function playerLifetimeStats(summaries, playerId) {
    var id = canonicalPlayerId(playerId);
    var empty = {
      id: id,
      wins: 0,
      winFans: [],
      selfDrawWins: 0,
      discardWins: 0,
      baoSelfDrawWins: 0,
      losses: 0,
      discardLosses: 0,
      baoSelfDrawLosses: 0,
      selfDrawLosses: 0,
      money: 0,
      showFan: false,
      exposedKongs: 0,
      concealedKongs: 0,
      addedKongs: 0,
      paidExposedKongs: 0,
      paidConcealedKongs: 0,
      paidAddedKongs: 0,
    };
    if (!id) return empty;
    var ordered = (summaries || []).slice().sort(function (a, b) {
      return String((a && a.finishedAt) || "").localeCompare(String((b && b.finishedAt) || ""));
    });
    var result = {
      id: id,
      wins: 0,
      winFans: [],
      selfDrawWins: 0,
      discardWins: 0,
      baoSelfDrawWins: 0,
      losses: 0,
      discardLosses: 0,
      baoSelfDrawLosses: 0,
      selfDrawLosses: 0,
      money: 0,
      showFan: false,
      exposedKongs: 0,
      concealedKongs: 0,
      addedKongs: 0,
      paidExposedKongs: 0,
      paidConcealedKongs: 0,
      paidAddedKongs: 0,
    };
    for (var i = 0; i < ordered.length; i += 1) {
      var summary = ordered[i];
      if (!summaryHasPlayer(summary, id)) continue;
      result.money += playerMoneyInSummary(summary, id);
      var mainland = summary.ruleId === "mainland";
      if (!mainland) result.showFan = true;
      var hands = summary.hands || [];
      for (var h = 0; h < hands.length; h += 1) {
        var hand = hands[h];
        if (mainland && hand && hand.kind === "kong") {
          if (kongPlayerId(hand) === id) {
            if (hand.kongBy === "exposed") result.exposedKongs += 1;
            else if (hand.kongBy === "concealed") result.concealedKongs += 1;
            else if (hand.kongBy === "added") result.addedKongs += 1;
          } else if (playerOnHand(summary, hand, id)) {
            if (hand.kongBy === "exposed") {
              if (kongDiscarderId(hand) === id) result.paidExposedKongs += 1;
            } else if (hand.kongBy === "concealed") {
              result.paidConcealedKongs += 1;
            } else if (hand.kongBy === "added") {
              result.paidAddedKongs += 1;
            }
          }
          continue;
        }
        if (!hand || hand.kind !== "win") continue;
        if (!playerOnHand(summary, hand, id)) continue;
        if (winnerPlayerIdsOf(hand).indexOf(id) !== -1) {
          result.wins += 1;
          if (hand.winBy === "self-draw") result.selfDrawWins += 1;
          else if (hand.winBy === "discard") result.discardWins += 1;
          else if (hand.winBy === "bao-self-draw") result.baoSelfDrawWins += 1;
          if (!mainland) {
            var fan = handCountedFan(hand, summary);
            if (fan != null) result.winFans.push(fan);
          }
          continue;
        }
        if (hand.winBy === "discard") {
          if (canonicalPlayerId(hand.discarderPlayerId) === id) {
            result.losses += 1;
            result.discardLosses += 1;
          }
          continue;
        }
        if (hand.winBy === "bao-self-draw") {
          if (canonicalPlayerId(hand.discarderPlayerId) === id) {
            result.losses += 1;
            result.baoSelfDrawLosses += 1;
          }
          continue;
        }
        if (hand.winBy === "self-draw") {
          result.losses += 1;
          result.selfDrawLosses += 1;
        }
      }
    }
    return result;
  }

  function fetchJson(url, options) {
    return fetch(url, options || {}).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        return { res: res, body: body };
      });
    });
  }

  function sessionHandKey(game) {
    var hands = (game && game.hands) || [];
    var ids = [];
    for (var i = 0; i < hands.length; i += 1) ids.push((hands[i] && hands[i].id) || "");
    return ids.join(",");
  }

  function sessionFirstHandId(gameOrSummary) {
    var first = gameOrSummary && gameOrSummary.hands && gameOrSummary.hands[0] && gameOrSummary.hands[0].id;
    return typeof first === "string" && first ? first : null;
  }

  function sessionSummaryId(game, roomCode) {
    var first = sessionFirstHandId(game);
    if (!first) return null;
    var room = typeof roomCode === "string" && roomCode.trim() ? roomCode.trim() : "local";
    return "session-" + room + "-" + first;
  }

  function sameSessionHands(existing, summary) {
    if (!existing || !summary) return false;
    if (existing.sessionKey && summary.sessionKey) return existing.sessionKey === summary.sessionKey;
    var left = [];
    var right = [];
    var i;
    for (i = 0; i < (existing.hands || []).length; i += 1) left.push((existing.hands[i] && existing.hands[i].id) || "");
    for (i = 0; i < (summary.hands || []).length; i += 1) right.push((summary.hands[i] && summary.hands[i].id) || "");
    return left.join(",") !== "" && left.join(",") === right.join(",");
  }

  function sameSavedSession(existing, summary) {
    if (!existing || !summary) return false;
    if (sameSessionHands(existing, summary)) return true;
    var leftFirst = sessionFirstHandId(existing);
    var rightFirst = sessionFirstHandId(summary);
    return Boolean(leftFirst) && leftFirst === rightFirst;
  }

  function summaryListed(list, summary) {
    if (!summary) return false;
    for (var i = 0; i < (list || []).length; i += 1) {
      if (!list[i]) continue;
      if (summary.id && list[i].id === summary.id) return true;
      if (sameSavedSession(list[i], summary)) return true;
    }
    return false;
  }

  function uniqueSummaries(list) {
    var unique = [];
    for (var i = 0; i < (list || []).length; i += 1) {
      if (list[i] && !summaryListed(unique, list[i])) unique.push(list[i]);
    }
    return unique;
  }

  function matchingRemoteSummary(remote, summary) {
    for (var i = 0; i < (remote || []).length; i += 1) {
      if (!remote[i] || !summary) continue;
      if (summary.id && remote[i].id === summary.id) return remote[i];
      if (sameSavedSession(remote[i], summary)) return remote[i];
    }
    return null;
  }

  function mergeRemoteAndLocal(remote, local) {
    var merged = uniqueSummaries(remote);
    var extras = [];
    for (var i = 0; i < (local || []).length; i += 1) {
      if (local[i] && !summaryListed(merged, local[i])) extras.push(local[i]);
    }
    return merged.concat(uniqueSummaries(extras));
  }

  function sameRecordList(left, right) {
    if ((left || []).length !== (right || []).length) return false;
    for (var i = 0; i < left.length; i += 1) {
      if (!left[i] || !right[i] || left[i].id !== right[i].id) return false;
    }
    return true;
  }

  function reconcileLocalRecords(remote) {
    var local = readLocalRecords();
    var next = [];
    var remoteList = Array.isArray(remote) ? uniqueSummaries(remote) : [];
    for (var i = 0; i < local.length; i += 1) {
      if (!local[i]) continue;
      var kept = matchingRemoteSummary(remoteList, local[i]) || local[i];
      if (!summaryListed(next, kept)) next.push(kept);
    }
    if (!sameRecordList(local, next)) writeLocalRecords(next);
    return next;
  }

  function currentRoomCode(explicit) {
    if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
    try {
      if (window.gwmjRoom && typeof window.gwmjRoom.code === "string" && window.gwmjRoom.code) {
        return window.gwmjRoom.code;
      }
    } catch (err) {}
    try {
      var query = new URLSearchParams(location.search || "").get("room");
      if (query && /^[0-9A-Za-z]+$/.test(query)) return query.toUpperCase();
    } catch (err) {}
    try {
      var mode = localStorage.getItem("gd-mahjong:mode") || "";
      if (mode.indexOf("room:") === 0 && mode.length > 5) return mode.slice(5);
    } catch (err) {}
    return null;
  }

  function findLocalSession(summary) {
    var list = readLocalRecords();
    var i;
    for (i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id === summary.id) return list[i];
    }
    for (i = 0; i < list.length; i += 1) {
      if (sameSavedSession(list[i], summary)) return list[i];
    }
    return null;
  }

  var savingKey = "";

  function saveFinishedGame(game, extras) {
    extras = extras || {};
    if (!game || !Array.isArray(game.hands) || game.hands.length === 0) {
      return Promise.resolve({ ok: true, skipped: true, summary: null });
    }
    var roomCode = currentRoomCode(extras.roomCode);
    var summary = finishedGameSummary(game, {
      id: extras.id || sessionSummaryId(game, roomCode),
      finishedAt: extras.finishedAt,
      roomCode: roomCode,
    });
    var key = summary.sessionKey || summary.id;
    if (savingKey === key) {
      return Promise.resolve({ ok: true, duplicate: true, summary: summary });
    }
    var localExisting = findLocalSession(summary);
    savingKey = key;
    return fetchJson("/api/sync", { method: "GET" }).then(function (probe) {
      var remote = Boolean(probe.res && probe.res.ok && probe.body && probe.body.available);
      if (!remote) {
        if (sameSavedSession(localExisting, summary) && sameSessionHands(localExisting, summary)) {
          return { ok: true, duplicate: true, summary: localExisting };
        }
        rememberSummary(summary);
        return { ok: true, duplicate: false, summary: summary };
      }
      return fetchJson("/api/records", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ summary: summary, game: game, roomCode: roomCode }),
      }).then(function (saved) {
        if (!(saved.res && saved.res.ok)) {
          savingKey = "";
          return { ok: false, error: "儲存失敗，今場未有清走。", summary: summary };
        }
        var payload = saved.body && typeof saved.body === "object" ? saved.body : summary;
        rememberSummary(payload.hands ? payload : summary);
        return { ok: true, duplicate: Boolean(payload.duplicate), summary: payload.hands ? payload : summary };
      });
    }).catch(function () {
      savingKey = "";
      return { ok: false, error: "儲存失敗，今場未有清走。", summary: summary };
    });
  }

  function loadPlayerRecords(playerId) {
    var id = canonicalPlayerId(playerId);
    return loadRecords().then(function (view) {
      if (!id) return view;
      var summaries = (view.summaries || []).filter(function (summary) {
        return (summary.players || []).some(function (player) { return canonicalPlayerId(player.id) === id; });
      });
      var split = recordsByRule(summaries, id);
      return {
        summaries: summaries,
        months: aggregateRecords(summaries, "month"),
        years: aggregateRecords(summaries, "year"),
        lifetime: playerLifetimeStats(summaries, id),
        unlabeledRuleCount: split.unlabeledRuleCount,
        unlabeledRuleTreatment: split.unlabeledRuleTreatment,
        byRule: split,
      };
    });
  }

  function localRecordsView(local) {
    var summaries = uniqueSummaries(local);
    return withRuleSplit({
      summaries: summaries,
      months: aggregateRecords(summaries, "month"),
      years: aggregateRecords(summaries, "year"),
    });
  }

  function loadRecords() {
    return fetchJson("/api/sync", { method: "GET" }).then(function (probe) {
      if (!(probe.res && probe.res.ok && probe.body && probe.body.available)) {
        return localRecordsView(reconcileLocalRecords([]));
      }
      return fetchJson("/api/records").then(function (response) {
        if (!response.res.ok) {
          return localRecordsView(reconcileLocalRecords([]));
        }
        var remote = Array.isArray(response.body.summaries) ? response.body.summaries : [];
        var keptLocal = reconcileLocalRecords(remote);
        var merged = mergeRemoteAndLocal(remote, keptLocal);
        return withRuleSplit({
          summaries: merged,
          months: aggregateRecords(merged, "month"),
          years: aggregateRecords(merged, "year"),
        });
      });
    }).catch(function () {
      return localRecordsView(reconcileLocalRecords([]));
    });
  }

  function withRuleSplit(view) {
    var split = recordsByRule(view.summaries || [], null);
    view.unlabeledRuleCount = split.unlabeledRuleCount;
    view.unlabeledRuleTreatment = split.unlabeledRuleTreatment;
    view.byRule = split;
    return view;
  }

  function idsInSummary(summary) {
    var ids = {};
    var players = summary && Array.isArray(summary.players) ? summary.players : [];
    for (var i = 0; i < players.length; i += 1) {
      var id = canonicalPlayerId(players[i] && players[i].id);
      if (id) ids[id] = true;
    }
    var hands = summary && Array.isArray(summary.hands) ? summary.hands : [];
    for (var h = 0; h < hands.length; h += 1) {
      var hand = hands[h] || {};
      if (Array.isArray(hand.seatPlayerIds)) {
        for (var s = 0; s < hand.seatPlayerIds.length; s += 1) {
          var seatId = canonicalPlayerId(hand.seatPlayerIds[s]);
          if (seatId) ids[seatId] = true;
        }
      }
      var named = [hand.winnerPlayerId, hand.discarderPlayerId, hand.playerPlayerId];
      if (Array.isArray(hand.winnerPlayerIds)) {
        for (var extra = 0; extra < hand.winnerPlayerIds.length; extra += 1) named.push(hand.winnerPlayerIds[extra]);
      }
      for (var n = 0; n < named.length; n += 1) {
        var namedId = canonicalPlayerId(named[n]);
        if (namedId) ids[namedId] = true;
      }
    }
    return Object.keys(ids);
  }

  function isDealHand(hand) {
    return Boolean(hand) && (hand.kind === "win" || hand.kind === "draw");
  }

  function rankingKongApplies(summaries, ruleId) {
    if (ruleId === "mainland") return true;
    if (ruleId === "guangdong") return false;
    var list = summaries || [];
    for (var i = 0; i < list.length; i += 1) {
      if (recordRuleId(list[i]) === "mainland") return true;
    }
    return false;
  }

  function emptyRankingSlice(kongRankingApplies) {
    return {
      empty: true,
      metric: "shared-session-money",
      tieBreak: "id-asc",
      rows: [],
      selfDrawRows: [],
      kongRows: [],
      kongRankingApplies: Boolean(kongRankingApplies),
    };
  }

  function rankingPlayerStats(shared, id) {
    var money = 0;
    var nickname = "";
    var sessions = 0;
    var handsPlayed = 0;
    var selfDraws = 0;
    var exposedKongs = 0;
    var concealedKongs = 0;
    var addedKongs = 0;
    for (var g = 0; g < shared.length; g += 1) {
      var summary = shared[g];
      if (idsInSummary(summary).indexOf(id) === -1) continue;
      sessions += 1;
      var players = summary.players || [];
      for (var p = 0; p < players.length; p += 1) {
        if (canonicalPlayerId(players[p] && players[p].id) !== id) continue;
        money += Number(players[p].money) || 0;
        if (!nickname && players[p].nickname) nickname = players[p].nickname;
      }
      var mainland = recordRuleId(summary) === "mainland";
      var hands = summary.hands || [];
      for (var h = 0; h < hands.length; h += 1) {
        var hand = hands[h];
        if (mainland && hand && hand.kind === "kong") {
          if (kongPlayerId(hand) === id) {
            if (hand.kongBy === "exposed") exposedKongs += 1;
            else if (hand.kongBy === "concealed") concealedKongs += 1;
            else if (hand.kongBy === "added") addedKongs += 1;
          }
          continue;
        }
        if (!isDealHand(hand)) continue;
        if (!playerOnHand(summary, hand, id)) continue;
        handsPlayed += 1;
        if (hand.kind === "win" && hand.winBy === "self-draw" && winnerPlayerIdsOf(hand).indexOf(id) !== -1) {
          selfDraws += 1;
        }
      }
    }
    var profile = window.gwmjPlayerIds && window.gwmjPlayerIds.localProfile
      ? window.gwmjPlayerIds.localProfile(id)
      : null;
    if (profile && profile.nickname) nickname = profile.nickname;
    return {
      id: id,
      nickname: nickname,
      money: money,
      sessions: sessions,
      handsPlayed: handsPlayed,
      selfDraws: selfDraws,
      selfDrawAverage: selfDraws > 0 ? handsPlayed / selfDraws : null,
      kongs: exposedKongs + concealedKongs + addedKongs,
      exposedKongs: exposedKongs,
      concealedKongs: concealedKongs,
      addedKongs: addedKongs,
    };
  }

  function rankedRankingRows(rows, compare) {
    var sorted = rows.slice().sort(compare);
    return sorted.map(function (row, index) {
      var next = {};
      for (var key in row) next[key] = row[key];
      next.rank = index + 1;
      return next;
    });
  }

  function rankingFromSummaries(summaries, playerId, ruleId) {
    var wanted = canonicalPlayerId(playerId);
    var kongRankingApplies = rankingKongApplies(summaries, ruleId);
    var empty = emptyRankingSlice(kongRankingApplies);
    if (!wanted) return empty;
    var shared = [];
    var list = uniqueSummaries(summaries || []);
    for (var i = 0; i < list.length; i += 1) {
      if (idsInSummary(list[i]).indexOf(wanted) !== -1) shared.push(list[i]);
    }
    var seen = {};
    for (var s = 0; s < shared.length; s += 1) {
      var ids = idsInSummary(shared[s]);
      for (var k = 0; k < ids.length; k += 1) seen[ids[k]] = true;
    }
    var allIds = Object.keys(seen);
    var others = allIds.filter(function (id) { return id !== wanted; });
    if (!others.length) return empty;
    var stats = allIds.map(function (id) { return rankingPlayerStats(shared, id); });
    var rows = rankedRankingRows(stats, function (a, b) {
      if (b.money !== a.money) return b.money - a.money;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    var selfDrawRows = rankedRankingRows(stats, function (a, b) {
      if (b.selfDraws !== a.selfDraws) return b.selfDraws - a.selfDraws;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    var kongRows = kongRankingApplies
      ? rankedRankingRows(stats, function (a, b) {
        if (b.kongs !== a.kongs) return b.kongs - a.kongs;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      : [];
    return {
      empty: false,
      metric: "shared-session-money",
      tieBreak: "id-asc",
      rows: rows,
      selfDrawRows: selfDrawRows,
      kongRows: kongRows,
      kongRankingApplies: kongRankingApplies,
    };
  }

  var RANKING_DEFAULT_YEAR = "2027";
  var RANKING_DEFAULT_RULE_ID = "guangdong";

  function rankingDefaultYear() {
    return RANKING_DEFAULT_YEAR;
  }

  function rankingDefaultRuleId() {
    return RANKING_DEFAULT_RULE_ID;
  }

  function summaryYear(summary) {
    return periodKey(summary && summary.finishedAt, "year");
  }

  function summariesForRanking(summaries, ruleId, year) {
    var wantedRule = ruleId === "mainland" ? "mainland" : "guangdong";
    var wantedYear = year == null || year === "" ? null : String(year);
    var list = [];
    var source = uniqueSummaries(summaries || []);
    for (var i = 0; i < source.length; i += 1) {
      if (recordRuleId(source[i]) !== wantedRule) continue;
      if (wantedYear && summaryYear(source[i]) !== wantedYear) continue;
      list.push(source[i]);
    }
    return list;
  }

  function rankingYearsFromSummaries(summaries, playerId) {
    var years = {};
    years[RANKING_DEFAULT_YEAR] = true;
    var wanted = canonicalPlayerId(playerId);
    var list = uniqueSummaries(summaries || []);
    if (wanted) {
      for (var i = 0; i < list.length; i += 1) {
        if (idsInSummary(list[i]).indexOf(wanted) === -1) continue;
        var year = summaryYear(list[i]);
        if (year) years[year] = true;
      }
    }
    return Object.keys(years).sort().reverse();
  }

  function unlabeledRankingYears(summaries, playerId) {
    var years = {};
    var wanted = canonicalPlayerId(playerId);
    var list = uniqueSummaries(summaries || []);
    if (!wanted) return [];
    for (var i = 0; i < list.length; i += 1) {
      if (idsInSummary(list[i]).indexOf(wanted) === -1) continue;
      if (storedRuleId(list[i]) != null) continue;
      var year = summaryYear(list[i]);
      if (year) years[year] = true;
    }
    return Object.keys(years).sort().reverse();
  }

  function rankingBoardFromSummaries(summaries, playerId) {
    var defaultYear = rankingDefaultYear();
    var defaultRuleId = rankingDefaultRuleId();
    var years = rankingYearsFromSummaries(summaries, playerId);
    var byRule = {
      guangdong: { years: {} },
      mainland: { years: {} },
    };
    var rules = ["guangdong", "mainland"];
    for (var r = 0; r < rules.length; r += 1) {
      for (var y = 0; y < years.length; y += 1) {
        byRule[rules[r]].years[years[y]] = rankingFromSummaries(
          summariesForRanking(summaries, rules[r], years[y]),
          playerId,
          rules[r],
        );
      }
    }
    var current = byRule[defaultRuleId].years[defaultYear] || emptyRankingSlice(defaultRuleId === "mainland");
    return {
      empty: current.empty,
      metric: current.metric,
      tieBreak: current.tieBreak,
      rows: current.rows,
      defaultYear: defaultYear,
      defaultRuleId: defaultRuleId,
      years: years,
      byRule: byRule,
      unlabeledYears: unlabeledRankingYears(summaries, playerId),
      unlabeledRuleTreatment: "guangdong",
    };
  }

  var root = typeof window === "undefined" ? globalThis : window;
  root.gwmjRecords = {
    LOCAL_KEY: LOCAL_KEY,
    currentGameStats: currentGameStats,
    finishedGameSummary: finishedGameSummary,
    sessionSummaryId: sessionSummaryId,
    sessionHandKey: sessionHandKey,
    aggregateRecords: aggregateRecords,
    playerLifetimeStats: playerLifetimeStats,
    recordRuleId: recordRuleId,
    storedRuleId: storedRuleId,
    summariesForRule: summariesForRule,
    unlabeledRuleCount: unlabeledRuleCount,
    recordHandLine: recordHandLine,
    recordsByRule: recordsByRule,
    readLocalRecords: readLocalRecords,
    saveFinishedGame: saveFinishedGame,
    loadRecords: loadRecords,
    loadPlayerRecords: loadPlayerRecords,
    rankingFromSummaries: rankingFromSummaries,
    rankingDefaultYear: rankingDefaultYear,
    rankingDefaultRuleId: rankingDefaultRuleId,
    summaryYear: summaryYear,
    summariesForRanking: summariesForRanking,
    rankingBoardFromSummaries: rankingBoardFromSummaries,
  };
})();
