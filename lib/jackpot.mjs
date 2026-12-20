import { scoreHand } from "./score.mjs";

const SEATS = [0, 1, 2, 3];

function gcd(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x || 1n;
}

export function frac(numerator, denominator = 1) {
  let n = BigInt(numerator);
  let d = BigInt(denominator);
  if (d === 0n) throw new Error("分母唔可以係 0");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

export function fracFromNumber(value) {
  if (value && typeof value === "object" && "n" in value && "d" in value) {
    return frac(value.n, value.d);
  }
  const number = Number(value);
  if (!Number.isFinite(number)) return frac(0);
  if (Number.isInteger(number)) return frac(number);
  for (let d = 1; d <= 10080; d += 1) {
    const n = Math.round(number * d);
    if (Math.abs(number * d - n) < 1e-8) return frac(n, d);
  }
  return frac(Math.round(number * 1000000), 1000000);
}

export function addFrac(a, b) {
  return frac(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function subFrac(a, b) {
  return frac(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function divFrac(a, b) {
  return frac(a.n * b.d, a.d * b.n);
}

export function mulFrac(a, b) {
  return frac(a.n * b.n, a.d * b.d);
}

export function fracNumber(value) {
  return Number(value.n) / Number(value.d);
}

export function fracZero(value) {
  return value.n === 0n;
}

function terminatingDecimal(value) {
  let d = value.d;
  while (d % 2n === 0n) d /= 2n;
  while (d % 5n === 0n) d /= 5n;
  return d === 1n;
}

function decimalString(value) {
  const negative = value.n < 0n;
  let n = negative ? -value.n : value.n;
  const whole = n / value.d;
  let rem = n % value.d;
  if (rem === 0n) return `${negative ? "-" : ""}${whole}`;
  let digits = "";
  const seen = new Map();
  while (rem !== 0n && !seen.has(rem)) {
    seen.set(rem, digits.length);
    rem *= 10n;
    digits += String(rem / value.d);
    rem %= value.d;
  }
  return `${negative ? "-" : ""}${whole}.${digits}`;
}

export function formatMoneyAbs(value) {
  const amount = fracFromNumber(typeof value === "number" ? Math.abs(value) : value);
  const abs = amount.n < 0n ? frac(-amount.n, amount.d) : amount;
  if (abs.d === 1n) return `$${abs.n}`;
  if (terminatingDecimal(abs)) return `$${decimalString(abs)}`;
  return `$${abs.n}/${abs.d}`;
}

export function formatMoneyDelta(value) {
  const amount = fracFromNumber(value);
  if (amount.n === 0n) return formatMoneyAbs(0);
  const abs = formatMoneyAbs(amount.n < 0n ? frac(-amount.n, amount.d) : amount);
  return amount.n > 0n ? `+${abs}` : `−${abs}`;
}

export function moneyIsZero(value) {
  return fracZero(fracFromNumber(value));
}

export function jackpotShareOf(game) {
  if (!game || game.ruleId === "mainland") return null;
  if (game.cap !== 10) return null;
  if (game.jackpotShare === 8 || game.jackpotShare === 10) return game.jackpotShare;
  return null;
}

export function canonicalJackpotShare(game) {
  return jackpotShareOf(game);
}

function winnerTotal(game, hand) {
  const scored = scoreHand(game, hand);
  return scored.deltas[hand.winnerId];
}

function scoredFanOf(game, hand) {
  const scored = scoreHand(game, hand);
  return scored.scoredFan;
}

export function isJackpotWin(game, hand) {
  if (!jackpotShareOf(game) || !hand || hand.kind !== "win") return false;
  return hand.winBy === "self-draw" && scoredFanOf(game, hand) === 10;
}

export function replayJackpot(game) {
  const share = jackpotShareOf(game);
  const hands = Array.isArray(game?.hands) ? game.hands : [];
  const rows = [];
  let pot = frac(0);
  if (!share) {
    return { share: null, pot: frac(0), hands: hands.map(() => null) };
  }
  for (const hand of hands) {
    if (!hand || hand.kind !== "win") {
      rows.push(null);
      continue;
    }
    const total = winnerTotal(game, hand);
    const cut = frac(total, share);
    const potBefore = pot;
    pot = addFrac(pot, cut);
    const jackpotWin = isJackpotWin(game, hand);
    const taken = jackpotWin ? pot : frac(0);
    if (jackpotWin) pot = frac(0);
    rows.push({
      cut,
      potBefore,
      potAfter: pot,
      jackpotWin,
      taken,
      winnerId: hand.winnerId,
      total: frac(total),
    });
  }
  return { share, pot, hands: rows };
}

export function jackpotPot(game) {
  return fracNumber(replayJackpot(game).pot);
}

export function adjustedDeltas(game, hand) {
  const base = scoreHand(game, hand).deltas.slice();
  if (!hand || hand.kind !== "win") return base;
  const index = (game.hands || []).findIndex((item) => item && item.id === hand.id);
  const replay = replayJackpot(game);
  const row = index >= 0 ? replay.hands[index] : null;
  if (!row) return base;
  base[hand.winnerId] = fracNumber(subFrac(fracFromNumber(base[hand.winnerId]), row.cut));
  if (row.jackpotWin) {
    base[hand.winnerId] = fracNumber(addFrac(fracFromNumber(base[hand.winnerId]), row.taken));
  }
  return base;
}

export function playingBalances(game) {
  const balances = [0, 0, 0, 0];
  for (const hand of game.hands || []) {
    const deltas = adjustedDeltas(game, hand);
    for (const seat of SEATS) {
      balances[seat] = fracNumber(addFrac(fracFromNumber(balances[seat]), fracFromNumber(deltas[seat])));
    }
  }
  return balances;
}

export function settlementPeople(game) {
  const people = [];
  const subs = Array.isArray(game?.substitutions) ? game.substitutions : [];
  const handCount = (game?.hands || []).length;
  for (const seat of SEATS) {
    const seatSubs = subs.filter((sub) => sub.seat === seat).sort((a, b) => a.at - b.at);
    let from = 0;
    for (const sub of seatSubs) {
      people.push({
        id: sub.id,
        seat,
        from,
        to: sub.at,
        departed: true,
        name: sub.left || "",
        playerId: sub.leftId || null,
      });
      from = sub.at;
    }
    people.push({
      id: `seat-${seat}`,
      seat,
      from,
      to: handCount,
      departed: false,
      name: game?.players?.[seat] || "",
      playerId: Array.isArray(game?.playerIds) ? game.playerIds[seat] || null : null,
    });
  }
  return people;
}

export function endSplit(game) {
  const replay = replayJackpot(game);
  const people = settlementPeople(game);
  if (!replay.share || fracZero(replay.pot) || people.length === 0) {
    return { pot: replay.pot, people, shareEach: frac(0), splits: people.map((person) => ({ ...person, amount: frac(0) })) };
  }
  const shareEach = frac(replay.pot.n, replay.pot.d * BigInt(people.length));
  return {
    pot: replay.pot,
    people,
    shareEach,
    splits: people.map((person) => ({ ...person, amount: shareEach })),
  };
}

export function settledBalances(game) {
  const balances = playingBalances(game).map((amount) => fracFromNumber(amount));
  const split = endSplit(game);
  for (const item of split.splits) {
    if (!item.departed) {
      balances[item.seat] = addFrac(balances[item.seat], item.amount);
    }
  }
  return {
    seats: balances.map(fracNumber),
    people: split.splits,
    pot: frac(0),
  };
}

export function jackpotHandNote(game, hand) {
  const share = jackpotShareOf(game);
  if (!share || !hand || hand.kind !== "win") return null;
  const index = (game.hands || []).findIndex((item) => item && item.id === hand.id);
  const row = index >= 0 ? replayJackpot(game).hands[index] : null;
  if (!row) return null;
  return {
    share,
    cut: fracNumber(row.cut),
    taken: fracNumber(row.taken),
    jackpotWin: row.jackpotWin,
    potAfter: fracNumber(row.potAfter),
    winnerNet: fracNumber(subFrac(addFrac(row.total, row.taken), row.cut)),
  };
}
