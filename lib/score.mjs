const SEATS = [0, 1, 2, 3];

const GUANGDONG_TABLES = {
  "1024": [
    { fan: 3, discard: 64, selfDraw: 32 },
    { fan: 4, discard: 128, selfDraw: 64 },
    { fan: 5, discard: 192, selfDraw: 96 },
    { fan: 6, discard: 256, selfDraw: 128 },
    { fan: 7, discard: 384, selfDraw: 192 },
    { fan: 8, discard: 512, selfDraw: 256 },
    { fan: 9, discard: 768, selfDraw: 384 },
    { fan: 10, discard: 1024, selfDraw: 512 },
  ],
  "512": [
    { fan: 3, discard: 32, selfDraw: 16 },
    { fan: 4, discard: 64, selfDraw: 32 },
    { fan: 5, discard: 96, selfDraw: 48 },
    { fan: 6, discard: 128, selfDraw: 64 },
    { fan: 7, discard: 192, selfDraw: 96 },
    { fan: 8, discard: 256, selfDraw: 128 },
    { fan: 9, discard: 384, selfDraw: 192 },
    { fan: 10, discard: 512, selfDraw: 256 },
  ],
  "256": [
    { fan: 3, discard: 16, selfDraw: 8 },
    { fan: 4, discard: 32, selfDraw: 16 },
    { fan: 5, discard: 48, selfDraw: 24 },
    { fan: 6, discard: 64, selfDraw: 32 },
    { fan: 7, discard: 96, selfDraw: 48 },
    { fan: 8, discard: 128, selfDraw: 64 },
    { fan: 9, discard: 192, selfDraw: 96 },
    { fan: 10, discard: 256, selfDraw: 128 },
  ],
  "128": [
    { fan: 3, discard: 8, selfDraw: 4 },
    { fan: 4, discard: 16, selfDraw: 8 },
    { fan: 5, discard: 24, selfDraw: 12 },
    { fan: 6, discard: 32, selfDraw: 16 },
    { fan: 7, discard: 48, selfDraw: 24 },
    { fan: 8, discard: 64, selfDraw: 32 },
    { fan: 9, discard: 96, selfDraw: 48 },
    { fan: 10, discard: 128, selfDraw: 64 },
  ],
};

const MAINLAND_STAKES = {
  "10-20": { selfDraw: 10, discard: 20, exposed: 20, concealed: 20, added: 10 },
  "20-40": { selfDraw: 20, discard: 40, exposed: 40, concealed: 40, added: 20 },
};

const MAINLAND_STAKES_V2 = {
  "20-40": { selfDraw: 40, discard: 40, exposed: 60, concealed: 40, added: 20 },
};

const MAINLAND_STAKES_V3 = {
  "10-20": { selfDraw: 20, discard: 20, exposed: 30, concealed: 20, added: 10 },
  "20-40": { selfDraw: 40, discard: 40, exposed: 60, concealed: 40, added: 20 },
};

export const MAINLAND_SCORE_VERSION_V2 = 2;
export const MAINLAND_SCORE_VERSION = 3;

export function mainlandScoreVersionOf(hand) {
  if (hand && hand.scoreVersion === MAINLAND_SCORE_VERSION) return MAINLAND_SCORE_VERSION;
  if (hand && hand.scoreVersion === MAINLAND_SCORE_VERSION_V2) return MAINLAND_SCORE_VERSION_V2;
  return 1;
}

function isSeat(value) {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function mainlandWinnerSeats(hand) {
  if (
    hand &&
    hand.winBy === "discard" &&
    Array.isArray(hand.winnerIds) &&
    hand.winnerIds.length > 1
  ) {
    return hand.winnerIds.slice();
  }
  return isSeat(hand?.winnerId) ? [hand.winnerId] : [];
}

function mainlandDiscardWinners(hand) {
  if (Array.isArray(hand.winnerIds)) {
    if (hand.winnerIds.length < 1 || hand.winnerIds.length > 3) {
      throw new Error("出銃可以有一位至三位食糊");
    }
    const seen = new Set();
    for (const seat of hand.winnerIds) {
      if (!isSeat(seat) || seen.has(seat)) {
        throw new Error("食糊玩家要係唔同座位");
      }
      seen.add(seat);
    }
    if (isSeat(hand.winnerId) && !seen.has(hand.winnerId)) {
      throw new Error("要揀邊個食糊");
    }
    return hand.winnerIds.slice();
  }
  if (!isSeat(hand.winnerId)) throw new Error("要揀邊個食糊");
  return [hand.winnerId];
}

function emptyDeltas() {
  return [0, 0, 0, 0];
}

function applyPayments(payments) {
  const deltas = emptyDeltas();
  for (const payment of payments) {
    deltas[payment.from] -= payment.amount;
    deltas[payment.to] += payment.amount;
  }
  return deltas;
}

export function ruleIdOf(game) {
  if (!game || typeof game !== "object") return "guangdong";
  if (game.ruleId == null || game.ruleId === "") return "guangdong";
  return game.ruleId;
}

export function guangdongTable(stakeId) {
  const table = GUANGDONG_TABLES[stakeId];
  if (!table) throw new Error("未知台面");
  return table;
}

export function mainlandStake(stakeId, scoreVersion) {
  if (scoreVersion === MAINLAND_SCORE_VERSION) {
    const current = MAINLAND_STAKES_V3[stakeId];
    if (!current) throw new Error("未知打幾大");
    return current;
  }
  if (stakeId === "20-40" && scoreVersion === MAINLAND_SCORE_VERSION_V2) {
    return MAINLAND_STAKES_V2["20-40"];
  }
  const stake = MAINLAND_STAKES[stakeId];
  if (!stake) throw new Error("未知打幾大");
  return stake;
}

export function scoreGuangdongWin(game, hand) {
  const table = guangdongTable(game.stakeId);
  if (game.cap !== 8 && game.cap !== 10) throw new Error("封頂只可以係 8番 或 10番");
  if (!Number.isInteger(hand.declaredFan) || hand.declaredFan < 3 || hand.declaredFan > 10) {
    throw new Error("番數要係 3 至 10");
  }
  const scoredFan = Math.min(hand.declaredFan, game.cap);
  const row = table.find((entry) => entry.fan === scoredFan);
  if (!row) throw new Error(`冇 ${scoredFan} 番嘅台面`);
  const payments = [];
  if (hand.winBy === "discard") {
    if (!isSeat(hand.discarderId) || hand.discarderId === hand.winnerId) {
      throw new Error("出銃要揀另一位玩家");
    }
    payments.push({ from: hand.discarderId, to: hand.winnerId, amount: row.discard });
  } else if (hand.winBy === "bao-self-draw") {
    if (!isSeat(hand.discarderId) || hand.discarderId === hand.winnerId) {
      throw new Error("包自摸要揀另一位玩家");
    }
    payments.push({ from: hand.discarderId, to: hand.winnerId, amount: row.selfDraw * 3 });
  } else if (hand.winBy === "self-draw") {
    for (const seat of SEATS) {
      if (seat !== hand.winnerId) {
        payments.push({ from: seat, to: hand.winnerId, amount: row.selfDraw });
      }
    }
  } else {
    throw new Error("未知贏法");
  }
  return {
    declaredFan: hand.declaredFan,
    scoredFan,
    capped: scoredFan !== hand.declaredFan,
    payments,
    deltas: applyPayments(payments),
  };
}

export function scoreMainlandHand(game, hand) {
  const stake = mainlandStake(game.stakeId, mainlandScoreVersionOf(hand));
  const payments = [];
  if (hand.kind === "draw") {
    return { payments, deltas: emptyDeltas() };
  }
  if (hand.kind === "win") {
    if (hand.winBy === "discard") {
      const winners = mainlandDiscardWinners(hand);
      if (!isSeat(hand.discarderId) || winners.includes(hand.discarderId)) {
        throw new Error("出銃要揀另一位玩家");
      }
      for (const winnerId of winners) {
        payments.push({ from: hand.discarderId, to: winnerId, amount: stake.discard });
      }
    } else if (hand.winBy === "bao-self-draw") {
      if (!isSeat(hand.winnerId)) throw new Error("要揀邊個食糊");
      if (Array.isArray(hand.winnerIds) && hand.winnerIds.length > 1) {
        throw new Error("包自摸只可以一位食糊");
      }
      if (!isSeat(hand.discarderId) || hand.discarderId === hand.winnerId) {
        throw new Error("包自摸要揀另一位玩家");
      }
      payments.push({ from: hand.discarderId, to: hand.winnerId, amount: stake.selfDraw * 3 });
    } else if (hand.winBy === "self-draw") {
      if (!isSeat(hand.winnerId)) throw new Error("要揀邊個食糊");
      if (Array.isArray(hand.winnerIds) && hand.winnerIds.length > 1) {
        throw new Error("自摸只可以一位食糊");
      }
      for (const seat of SEATS) {
        if (seat !== hand.winnerId) {
          payments.push({ from: seat, to: hand.winnerId, amount: stake.selfDraw });
        }
      }
    } else {
      throw new Error("未知贏法");
    }
    return { payments, deltas: applyPayments(payments) };
  }
  if (hand.kind === "kong") {
    if (!isSeat(hand.playerId)) throw new Error("要揀邊個槓");
    if (hand.kongBy === "exposed") {
      if (!isSeat(hand.discarderId) || hand.discarderId === hand.playerId) {
        throw new Error("明槓要揀打出嗰位");
      }
      payments.push({ from: hand.discarderId, to: hand.playerId, amount: stake.exposed });
    } else if (hand.kongBy === "concealed" || hand.kongBy === "added") {
      const amount = hand.kongBy === "concealed" ? stake.concealed : stake.added;
      for (const seat of SEATS) {
        if (seat !== hand.playerId) {
          payments.push({ from: seat, to: hand.playerId, amount });
        }
      }
    } else {
      throw new Error("未知槓法");
    }
    return { payments, deltas: applyPayments(payments) };
  }
  throw new Error("未知紀錄");
}

export function scoreHand(game, hand) {
  if (!hand || hand.kind === "draw") {
    return { payments: [], deltas: emptyDeltas() };
  }
  if (ruleIdOf(game) === "mainland") return scoreMainlandHand(game, hand);
  if (hand.kind !== "win") throw new Error("廣東牌只計食糊同流局");
  return scoreGuangdongWin(game, hand);
}

export function balancesOf(game) {
  const balances = emptyDeltas();
  for (const hand of game.hands || []) {
    const deltas = scoreHand(game, hand).deltas;
    for (const seat of SEATS) balances[seat] += deltas[seat];
  }
  return balances;
}
