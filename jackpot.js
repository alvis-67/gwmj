(function () {
  function gcd(a, b) {
    var x = a < 0n ? -a : a;
    var y = b < 0n ? -b : b;
    while (y !== 0n) {
      var next = x % y;
      x = y;
      y = next;
    }
    return x || 1n;
  }

  function frac(numerator, denominator) {
    var n = BigInt(numerator);
    var d = BigInt(denominator == null ? 1 : denominator);
    if (d === 0n) throw new Error("分母唔可以係 0");
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    var g = gcd(n, d);
    return { n: n / g, d: d / g };
  }

  function fracFromNumber(value) {
    if (value && typeof value === "object" && "n" in value && "d" in value) {
      return frac(value.n, value.d);
    }
    var number = Number(value);
    if (!Number.isFinite(number)) return frac(0);
    if (Number.isInteger(number)) return frac(number);
    for (var d = 1; d <= 10080; d += 1) {
      var n = Math.round(number * d);
      if (Math.abs(number * d - n) < 1e-8) return frac(n, d);
    }
    return frac(Math.round(number * 1000000), 1000000);
  }

  function addFrac(a, b) {
    return frac(a.n * b.d + b.n * a.d, a.d * b.d);
  }

  function subFrac(a, b) {
    return frac(a.n * b.d - b.n * a.d, a.d * b.d);
  }

  function fracNumber(value) {
    return Number(value.n) / Number(value.d);
  }

  function terminatingDecimal(value) {
    var d = value.d;
    while (d % 2n === 0n) d /= 2n;
    while (d % 5n === 0n) d /= 5n;
    return d === 1n;
  }

  function decimalString(value) {
    var negative = value.n < 0n;
    var n = negative ? -value.n : value.n;
    var whole = n / value.d;
    var rem = n % value.d;
    if (rem === 0n) return String(whole);
    var digits = "";
    var seen = {};
    while (rem !== 0n && seen[String(rem)] == null) {
      seen[String(rem)] = true;
      rem *= 10n;
      digits += String(rem / value.d);
      rem %= value.d;
    }
    return String(whole) + "." + digits;
  }

  function formatMoneyAbs(value) {
    var amount = fracFromNumber(typeof value === "number" ? Math.abs(value) : value);
    var abs = amount.n < 0n ? frac(-amount.n, amount.d) : amount;
    if (abs.d === 1n) return "$" + abs.n;
    if (terminatingDecimal(abs)) return "$" + decimalString(abs);
    return "$" + abs.n + "/" + abs.d;
  }

  function formatMoneyDelta(value) {
    var amount = fracFromNumber(value);
    if (amount.n === 0n) return formatMoneyAbs(0);
    var abs = formatMoneyAbs(amount.n < 0n ? frac(-amount.n, amount.d) : amount);
    return amount.n > 0n ? "+" + abs : "−" + abs;
  }

  function moneyIsZero(value) {
    return fracFromNumber(value).n === 0n;
  }

  function jackpotShareOf(game) {
    if (!game || game.ruleId === "mainland") return null;
    if (game.cap !== 10) return null;
    if (game.jackpotShare === 8 || game.jackpotShare === 10) return game.jackpotShare;
    return null;
  }

  function scoreWin(game, hand) {
    if (typeof window.gwmjScoreGuangdong === "function") {
      return window.gwmjScoreGuangdong({
        stakeId: game.stakeId,
        cap: game.cap,
        winnerId: hand.winnerId,
        winBy: hand.winBy,
        discarderId: hand.discarderId,
        declaredFan: hand.declaredFan,
        dealerId: null,
      });
    }
    throw new Error("未有廣東牌計分");
  }

  function isJackpotWin(game, hand) {
    if (!jackpotShareOf(game) || !hand || hand.kind !== "win") return false;
    return hand.winBy === "self-draw" && scoreWin(game, hand).scoredFan === 10;
  }

  function replayJackpot(game) {
    var share = jackpotShareOf(game);
    var hands = game && Array.isArray(game.hands) ? game.hands : [];
    var rows = [];
    var pot = frac(0);
    if (!share) return { share: null, pot: frac(0), hands: hands.map(function () { return null; }) };
    for (var i = 0; i < hands.length; i += 1) {
      var hand = hands[i];
      if (!hand || hand.kind !== "win") {
        rows.push(null);
        continue;
      }
      var scored = scoreWin(game, hand);
      var total = scored.deltas[hand.winnerId];
      var cut = frac(total, share);
      var potBefore = pot;
      pot = addFrac(pot, cut);
      var jackpotWin = isJackpotWin(game, hand);
      var taken = jackpotWin ? pot : frac(0);
      if (jackpotWin) pot = frac(0);
      rows.push({
        cut: cut,
        potBefore: potBefore,
        potAfter: pot,
        jackpotWin: jackpotWin,
        taken: taken,
        winnerId: hand.winnerId,
        total: frac(total),
      });
    }
    return { share: share, pot: pot, hands: rows };
  }

  function adjustedDeltas(game, hand) {
    if (!hand || hand.kind === "draw" || hand.kind === "kong") {
      if (typeof window.gwmjHandDeltasBase === "function") return window.gwmjHandDeltasBase(game, hand);
      return [0, 0, 0, 0];
    }
    var scored = game.ruleId === "mainland" && window.gwmjScoreMainland
      ? window.gwmjScoreMainland({
        stakeId: game.stakeId,
        kind: hand.kind,
        winnerId: hand.winnerId,
        winBy: hand.winBy,
        discarderId: hand.discarderId,
        winnerIds: hand.winnerIds,
        playerId: hand.playerId,
        kongBy: hand.kongBy,
        scoreVersion: hand.scoreVersion,
      })
      : scoreWin(game, hand);
    var base = scored.deltas.slice();
    if (hand.kind !== "win" || game.ruleId === "mainland") return base;
    var index = (game.hands || []).findIndex(function (item) { return item && item.id === hand.id; });
    var row = index >= 0 ? replayJackpot(game).hands[index] : null;
    if (!row) return base;
    base[hand.winnerId] = fracNumber(subFrac(fracFromNumber(base[hand.winnerId]), row.cut));
    if (row.jackpotWin) {
      base[hand.winnerId] = fracNumber(addFrac(fracFromNumber(base[hand.winnerId]), row.taken));
    }
    return base;
  }

  function settlementPeople(game) {
    var people = [];
    var subs = game && Array.isArray(game.substitutions) ? game.substitutions : [];
    var handCount = game && game.hands ? game.hands.length : 0;
    for (var seat = 0; seat < 4; seat += 1) {
      var seatSubs = subs.filter(function (sub) { return sub.seat === seat; }).sort(function (a, b) { return a.at - b.at; });
      var from = 0;
      for (var i = 0; i < seatSubs.length; i += 1) {
        var sub = seatSubs[i];
        people.push({
          id: sub.id,
          seat: seat,
          from: from,
          to: sub.at,
          departed: true,
          name: sub.left || "",
          playerId: sub.leftId || null,
        });
        from = sub.at;
      }
      people.push({
        id: "seat-" + seat,
        seat: seat,
        from: from,
        to: handCount,
        departed: false,
        name: (game.players && game.players[seat]) || "",
        playerId: game.playerIds && game.playerIds[seat] ? game.playerIds[seat] : null,
      });
    }
    return people;
  }

  function endSplit(game) {
    var replay = replayJackpot(game);
    var people = settlementPeople(game);
    if (!replay.share || replay.pot.n === 0n || people.length === 0) {
      return {
        pot: replay.pot,
        people: people,
        shareEach: frac(0),
        splits: people.map(function (person) { return Object.assign({}, person, { amount: frac(0) }); }),
      };
    }
    var shareEach = frac(replay.pot.n, replay.pot.d * BigInt(people.length));
    return {
      pot: replay.pot,
      people: people,
      shareEach: shareEach,
      splits: people.map(function (person) { return Object.assign({}, person, { amount: shareEach }); }),
    };
  }

  function jackpotHandNote(game, hand) {
    var share = jackpotShareOf(game);
    if (!share || !hand || hand.kind !== "win") return null;
    var index = (game.hands || []).findIndex(function (item) { return item && item.id === hand.id; });
    var row = index >= 0 ? replayJackpot(game).hands[index] : null;
    if (!row) return null;
    return {
      share: share,
      cut: fracNumber(row.cut),
      taken: fracNumber(row.taken),
      jackpotWin: row.jackpotWin,
      potAfter: fracNumber(row.potAfter),
      winnerNet: fracNumber(subFrac(addFrac(row.total, row.taken), row.cut)),
    };
  }

  function shareLabel(share) {
    return share === 10 ? "十抽一" : share === 8 ? "八抽一" : "";
  }

  window.gwmjJackpot = {
    frac: frac,
    fracFromNumber: fracFromNumber,
    fracNumber: fracNumber,
    formatMoneyAbs: formatMoneyAbs,
    formatMoneyDelta: formatMoneyDelta,
    moneyIsZero: moneyIsZero,
    jackpotShareOf: jackpotShareOf,
    replayJackpot: replayJackpot,
    adjustedDeltas: adjustedDeltas,
    settlementPeople: settlementPeople,
    endSplit: endSplit,
    jackpotHandNote: jackpotHandNote,
    shareLabel: shareLabel,
    potNumber: function (game) { return fracNumber(replayJackpot(game).pot); },
  };
})();
