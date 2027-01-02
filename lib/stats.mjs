import { balancesOf, mainlandWinnerSeats } from "./score.mjs";
import {
  adjustedDeltas,
  endSplit,
  fracFromNumber,
  fracNumber,
  addFrac,
  jackpotShareOf,
  playingBalances,
  replayJackpot,
} from "./jackpot.mjs";
import {
  canonicalPlayerId,
  nicknameAtHand,
  playerIdAtHand,
  seatEvents,
  seatPlayerId,
} from "./player-id.mjs";

const SEATS = [0, 1, 2, 3];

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
    money: 0,
  };
}

function addKongCount(row, kongBy) {
  row.kongs += 1;
  if (kongBy === "exposed") row.exposedKongs += 1;
  else if (kongBy === "concealed") row.concealedKongs += 1;
  else if (kongBy === "added") row.addedKongs += 1;
}

function rowForHand(game, tenures, rows, seat, index) {
  const id = playerIdAtHand(game, seat, index);
  const nickname = nicknameAtHand(game, seat, index);
  const tenure = tenures.find((item) => item.seat === seat && index >= item.from && index < item.to)
    || tenures.find((item) => item.seat === seat && item.to === (game.hands || []).length);
  const key = rowKey(id, seat, tenure ? tenure.from : 0, nickname);
  const row = rows.get(key) || emptyRow(id, nickname);
  row.nickname = nickname || row.nickname;
  return { key, row };
}

function ruleIdOf(game) {
  if (!game || game.ruleId == null || game.ruleId === "") return "guangdong";
  return game.ruleId;
}

export function countedFan(declaredFan, cap) {
  if (!Number.isInteger(declaredFan)) return null;
  const limit = cap === 10 ? 10 : 8;
  return Math.min(declaredFan, limit);
}

function handRecord(game, hand, index) {
  const record = {
    id: hand.id,
    kind: hand.kind,
    index,
  };
  if (hand.kind === "win") {
    record.winnerId = hand.winnerId;
    record.winner = nicknameAtHand(game, hand.winnerId, index);
    record.winnerPlayerId = playerIdAtHand(game, hand.winnerId, index);
    record.winBy = hand.winBy;
    record.discarderId = hand.discarderId;
    if (hand.discarderId != null) {
      record.discarder = nicknameAtHand(game, hand.discarderId, index);
      record.discarderPlayerId = playerIdAtHand(game, hand.discarderId, index);
    }
    const winnerSeats = ruleIdOf(game) === "mainland" ? mainlandWinnerSeats(hand) : [hand.winnerId];
    if (winnerSeats.length > 1) {
      record.winnerIds = winnerSeats.slice();
      record.winners = winnerSeats.map((seat) => nicknameAtHand(game, seat, index));
      record.winnerPlayerIds = winnerSeats.map((seat) => playerIdAtHand(game, seat, index));
      record.winner = record.winners.join("、");
    }
    if (Number.isInteger(hand.declaredFan)) {
      record.declaredFan = hand.declaredFan;
      record.countedFan = countedFan(hand.declaredFan, game.cap);
    }
  } else if (hand.kind === "kong") {
    record.playerId = hand.playerId;
    record.player = nicknameAtHand(game, hand.playerId, index);
    record.playerPlayerId = playerIdAtHand(game, hand.playerId, index);
    record.kongBy = hand.kongBy;
    record.discarderId = hand.discarderId;
    if (hand.discarderId != null) {
      record.discarder = nicknameAtHand(game, hand.discarderId, index);
      record.discarderPlayerId = playerIdAtHand(game, hand.discarderId, index);
    }
  }
  record.seatPlayerIds = SEATS.map((seat) => playerIdAtHand(game, seat, index));
  if (hand.scoreVersion === 2 || hand.scoreVersion === 3) record.scoreVersion = hand.scoreVersion;
  return record;
}

function rowKey(id, seat, from, nickname) {
  return id ? `id:${id}` : `nick:${seat}:${from}:${nickname || ""}`;
}

function tenuresOf(game) {
  const tenures = [];
  const handCount = (game.hands || []).length;
  for (const seat of SEATS) {
    const events = seatEvents(game, seat);
    let from = 0;
    for (const event of events) {
      if (event.at > from) {
        tenures.push({
          seat,
          from,
          to: event.at,
          id: event.id,
          nickname: event.nickname,
        });
      }
      from = event.at;
    }
    tenures.push({
      seat,
      from,
      to: handCount,
      id: seatPlayerId(game, seat),
      nickname: game.players?.[seat] || "",
    });
  }
  return tenures;
}

export function sessionHandKey(game) {
  return (game?.hands || []).map((hand) => hand?.id || "").join(",");
}

export function sessionFirstHandId(gameOrSummary) {
  const first = gameOrSummary?.hands?.[0]?.id;
  return typeof first === "string" && first ? first : null;
}

export function sessionSummaryId(game, roomCode) {
  const first = sessionFirstHandId(game);
  if (!first) return null;
  const room = typeof roomCode === "string" && roomCode.trim() ? roomCode.trim() : "local";
  return `session-${room}-${first}`;
}

export function sameSavedSession(existing, payload) {
  if (!existing || !payload) return false;
  if (existing.sessionKey && payload.sessionKey && existing.sessionKey === payload.sessionKey) {
    return true;
  }
  const leftHands = (existing.hands || []).map((hand) => hand?.id || "").join(",");
  const rightHands = (payload.hands || []).map((hand) => hand?.id || "").join(",");
  if (leftHands && leftHands === rightHands) return true;
  const leftFirst = sessionFirstHandId(existing);
  const rightFirst = sessionFirstHandId(payload);
  return Boolean(leftFirst) && leftFirst === rightFirst;
}

export function currentGameStats(game) {
  const rows = new Map();
  const tenures = tenuresOf(game);
  for (const tenure of tenures) {
    let amount = 0;
    for (let i = tenure.from; i < tenure.to && i < (game.hands || []).length; i += 1) {
      amount = fracNumber(addFrac(fracFromNumber(amount), fracFromNumber(adjustedDeltas(game, game.hands[i])[tenure.seat])));
    }
    const key = rowKey(tenure.id, tenure.seat, tenure.from, tenure.nickname);
    const row = rows.get(key) || emptyRow(tenure.id, tenure.nickname);
    row.nickname = tenure.nickname || row.nickname;
    row.money += amount;
    rows.set(key, row);
  }
  const guangdong = ruleIdOf(game) !== "mainland";
  for (let index = 0; index < (game.hands || []).length; index += 1) {
    const hand = game.hands[index];
    if (!hand || hand.kind !== "win") continue;
    const winnerSeats = guangdong ? [hand.winnerId] : mainlandWinnerSeats(hand);
    for (const seat of winnerSeats) {
      const { key, row } = rowForHand(game, tenures, rows, seat, index);
      row.wins += 1;
      if (hand.winBy === "self-draw") row.selfDrawWins += 1;
      if (hand.winBy === "discard" || hand.winBy === "bao-self-draw") row.discardWins += 1;
      if (guangdong && Number.isInteger(hand.declaredFan)) {
        const counted = countedFan(hand.declaredFan, game.cap);
        if (counted === 8) row.fan8 += 1;
        if (counted === 9) row.fan9 += 1;
        if (counted === 10) row.fan10 += 1;
      }
      rows.set(key, row);
    }
  }
  if (!guangdong) {
    for (let index = 0; index < (game.hands || []).length; index += 1) {
      const hand = game.hands[index];
      if (!hand || hand.kind !== "kong") continue;
      const { key, row } = rowForHand(game, tenures, rows, hand.playerId, index);
      addKongCount(row, hand.kongBy);
      rows.set(key, row);
    }
  }
  const list = [...rows.values()];
  list.sort((a, b) => {
    if (a.id && b.id) return a.id.localeCompare(b.id);
    if (a.id) return -1;
    if (b.id) return 1;
    return String(a.nickname).localeCompare(String(b.nickname), "zh-Hant");
  });
  return {
    ruleId: ruleIdOf(game),
    players: list,
    balances: jackpotShareOf(game) ? playingBalances(game) : balancesOf(game),
    jackpot: jackpotShareOf(game) ? fracNumber(replayJackpot(game).pot) : 0,
  };
}

function applyJackpotEndSplit(game, stats) {
  if (!jackpotShareOf(game)) return stats;
  const split = endSplit(game);
  if (split.shareEach.n === 0n) return stats;
  const players = stats.players.map((row) => ({ ...row }));
  for (const person of split.splits) {
    const match = players.find((row) => {
      if (person.playerId && row.id === person.playerId) return true;
      if (!person.playerId && !row.id && row.nickname === person.name) return true;
      return false;
    }) || players.find((row) => row.nickname === person.name);
    if (match) {
      match.money = fracNumber(addFrac(fracFromNumber(match.money), person.amount));
    }
  }
  return { ...stats, players };
}

export function finishedGameSummary(game, extras = {}) {
  const stats = applyJackpotEndSplit(game, currentGameStats(game));
  const finishedAt = extras.finishedAt || new Date().toISOString();
  return {
    id: extras.id || sessionSummaryId(game, extras.roomCode) || `game-${finishedAt}-${Math.random().toString(36).slice(2, 8)}`,
    finishedAt,
    roomCode: extras.roomCode || null,
    sessionKey: sessionHandKey(game),
    ruleId: stats.ruleId,
    cap: game.cap === 10 ? 10 : game.cap === 8 ? 8 : null,
    players: stats.players.map((row) => ({
      id: row.id,
      nickname: row.nickname,
      wins: row.wins,
      fan8: row.fan8,
      fan10: row.fan10,
      money: row.money,
    })),
    hands: (game.hands || []).map((hand, index) => handRecord(game, hand, index)),
  };
}

function periodKey(iso, grain) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return grain === "year" ? String(year) : `${year}-${month}`;
}

export function aggregateRecords(summaries, grain = "month") {
  const groups = new Map();
  for (const summary of summaries || []) {
    const key = periodKey(summary.finishedAt, grain);
    if (!key) continue;
    const bucket = groups.get(key) || { period: key, players: new Map() };
    for (const player of summary.players || []) {
      const id = canonicalPlayerId(player.id);
      if (!id) continue;
      const row = bucket.players.get(id) || {
        id,
        nickname: player.nickname || "",
        games: 0,
        wins: 0,
        fan8: 0,
        fan10: 0,
        money: 0,
      };
      if (!row.nickname) row.nickname = player.nickname || "";
      row.games += 1;
      row.wins += Number(player.wins) || 0;
      row.fan8 += Number(player.fan8) || 0;
      row.fan10 += Number(player.fan10) || 0;
      row.money += Number(player.money) || 0;
      bucket.players.set(id, row);
    }
    groups.set(key, bucket);
  }
  return [...groups.values()]
    .sort((a, b) => b.period.localeCompare(a.period))
    .map((bucket) => ({
      period: bucket.period,
      players: [...bucket.players.values()].sort((a, b) => a.id.localeCompare(b.id)),
    }));
}

function summaryHasPlayer(summary, id) {
  return (summary?.players || []).some((player) => canonicalPlayerId(player.id) === id);
}

function playerMoneyInSummary(summary, id) {
  let money = 0;
  for (const player of summary?.players || []) {
    if (canonicalPlayerId(player.id) === id) money += Number(player.money) || 0;
  }
  return money;
}

function kongPlayerId(hand) {
  const direct = canonicalPlayerId(hand?.playerPlayerId);
  if (direct) return direct;
  if (Number.isInteger(hand?.playerId) && Array.isArray(hand?.seatPlayerIds)) {
    return canonicalPlayerId(hand.seatPlayerIds[hand.playerId]);
  }
  return null;
}

function kongDiscarderId(hand) {
  const direct = canonicalPlayerId(hand?.discarderPlayerId);
  if (direct) return direct;
  if (Number.isInteger(hand?.discarderId) && Array.isArray(hand?.seatPlayerIds)) {
    return canonicalPlayerId(hand.seatPlayerIds[hand.discarderId]);
  }
  return null;
}

function playerOnHand(summary, hand, id) {
  if (Array.isArray(hand?.seatPlayerIds)) {
    return hand.seatPlayerIds.some((seatId) => canonicalPlayerId(seatId) === id);
  }
  const named = [hand?.winnerPlayerId, hand?.discarderPlayerId, hand?.playerPlayerId];
  if (Array.isArray(hand?.winnerPlayerIds)) named.push(...hand.winnerPlayerIds);
  if (named.some((value) => canonicalPlayerId(value) === id)) return true;
  return summaryHasPlayer(summary, id);
}

function winnerPlayerIdsOf(hand) {
  if (Array.isArray(hand?.winnerPlayerIds) && hand.winnerPlayerIds.length) {
    return hand.winnerPlayerIds.map((value) => canonicalPlayerId(value)).filter(Boolean);
  }
  const winnerId = canonicalPlayerId(hand?.winnerPlayerId);
  return winnerId ? [winnerId] : [];
}

export function handCountedFan(hand, summary) {
  if (Number.isInteger(hand?.countedFan)) return hand.countedFan;
  if (!Number.isInteger(hand?.declaredFan)) return null;
  return countedFan(hand.declaredFan, summary?.cap);
}

export function storedRuleId(summary) {
  const value = summary && summary.ruleId;
  if (value === "mainland" || value === "guangdong") return value;
  return null;
}

export function recordRuleId(summary) {
  return storedRuleId(summary) === "mainland" ? "mainland" : "guangdong";
}

export function summariesForRule(summaries, ruleId) {
  const wanted = ruleId === "mainland" ? "mainland" : "guangdong";
  return (summaries || []).filter((summary) => recordRuleId(summary) === wanted);
}

export function unlabeledRuleCount(summaries) {
  return (summaries || []).filter((summary) => storedRuleId(summary) == null).length;
}

export function recordHandLine(hand) {
  if (!hand) return "";
  if (hand.kind === "draw") return "流局";
  if (hand.kind === "kong") {
    const player = hand.player || "";
    if (hand.kongBy === "exposed") {
      return hand.discarder ? `${player} 包槓 · ${hand.discarder}打出` : `${player} 包槓`;
    }
    if (hand.kongBy === "added") return `${player} 補槓`;
    return `${player} 暗槓`;
  }
  const winners = Array.isArray(hand.winners) && hand.winners.length > 1
    ? hand.winners
    : null;
  const winner = winners ? winners.join("、") : (hand.winner || "");
  const fan = Number.isInteger(hand.declaredFan) ? ` ${hand.declaredFan}番` : "";
  if (hand.winBy === "self-draw") return `${winner} 自摸${fan}`;
  const discarder = hand.discarder || "";
  if (hand.winBy === "bao-self-draw") {
    return discarder ? `${winner} 食糊${fan} · ${discarder}包自摸` : `${winner} 食糊${fan}`;
  }
  const multi = winners && winners.length === 2 ? " · 雙響" : winners && winners.length === 3 ? " · 三響" : "";
  return discarder ? `${winner} 食糊${fan} · ${discarder}出銃${multi}` : `${winner} 食糊${fan}${multi}`;
}

export function recordsByRule(summaries, playerId) {
  const guangdong = summariesForRule(summaries, "guangdong");
  const mainland = summariesForRule(summaries, "mainland");
  const wanted = canonicalPlayerId(playerId);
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

export function playerLifetimeStats(summaries, playerId) {
  const id = canonicalPlayerId(playerId);
  const empty = {
    id,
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
  const ordered = [...(summaries || [])].sort((a, b) => String(a?.finishedAt || "").localeCompare(String(b?.finishedAt || "")));
  const result = { ...empty, winFans: [] };
  for (const summary of ordered) {
    if (!summaryHasPlayer(summary, id)) continue;
    result.money += playerMoneyInSummary(summary, id);
    const mainland = summary.ruleId === "mainland";
    if (!mainland) result.showFan = true;
    for (const hand of summary.hands || []) {
      if (mainland && hand?.kind === "kong") {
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
      if (winnerPlayerIdsOf(hand).includes(id)) {
        result.wins += 1;
        if (hand.winBy === "self-draw") result.selfDrawWins += 1;
        else if (hand.winBy === "discard") result.discardWins += 1;
        else if (hand.winBy === "bao-self-draw") result.baoSelfDrawWins += 1;
        if (!mainland) {
          const fan = handCountedFan(hand, summary);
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

function idsInSummary(summary) {
  const ids = new Set();
  for (const player of summary?.players || []) {
    const id = canonicalPlayerId(player?.id);
    if (id) ids.add(id);
  }
  for (const hand of summary?.hands || []) {
    if (Array.isArray(hand?.seatPlayerIds)) {
      for (const seatId of hand.seatPlayerIds) {
        const id = canonicalPlayerId(seatId);
        if (id) ids.add(id);
      }
    }
    for (const value of [hand?.winnerPlayerId, hand?.discarderPlayerId, hand?.playerPlayerId]) {
      const id = canonicalPlayerId(value);
      if (id) ids.add(id);
    }
    if (Array.isArray(hand?.winnerPlayerIds)) {
      for (const value of hand.winnerPlayerIds) {
        const id = canonicalPlayerId(value);
        if (id) ids.add(id);
      }
    }
  }
  return ids;
}

function summaryHasId(summary, id) {
  return idsInSummary(summary).has(id);
}

function isDealHand(hand) {
  return Boolean(hand) && (hand.kind === "win" || hand.kind === "draw");
}

function rankingKongApplies(summaries, ruleId) {
  if (ruleId === "mainland") return true;
  if (ruleId === "guangdong") return false;
  return (summaries || []).some((summary) => recordRuleId(summary) === "mainland");
}

function emptyRankingSlice(kongRankingApplies = false) {
  return {
    empty: true,
    metric: "shared-session-money",
    tieBreak: "id-asc",
    rows: [],
    selfDrawRows: [],
    kongRows: [],
    kongRankingApplies,
  };
}

function rankingPlayerStats(shared, id, names) {
  let money = 0;
  let nickname = names.get(id) || "";
  let sessions = 0;
  let handsPlayed = 0;
  let selfDraws = 0;
  let exposedKongs = 0;
  let concealedKongs = 0;
  let addedKongs = 0;
  for (const summary of shared) {
    if (!summaryHasId(summary, id)) continue;
    sessions += 1;
    for (const player of summary.players || []) {
      if (canonicalPlayerId(player?.id) !== id) continue;
      money += Number(player.money) || 0;
      if (!nickname && player.nickname) nickname = player.nickname;
    }
    const mainland = recordRuleId(summary) === "mainland";
    for (const hand of summary.hands || []) {
      if (mainland && hand?.kind === "kong") {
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
      if (hand.kind === "win" && hand.winBy === "self-draw" && winnerPlayerIdsOf(hand).includes(id)) {
        selfDraws += 1;
      }
    }
  }
  return {
    id,
    nickname,
    money,
    sessions,
    handsPlayed,
    selfDraws,
    selfDrawAverage: selfDraws > 0 ? handsPlayed / selfDraws : null,
    kongs: exposedKongs + concealedKongs + addedKongs,
    exposedKongs,
    concealedKongs,
    addedKongs,
  };
}

function rankedRankingRows(rows, compare) {
  return [...rows]
    .sort(compare)
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

export function rankingFromSummaries(summaries, playerId, names = new Map(), ruleId = null) {
  const wanted = canonicalPlayerId(playerId);
  const kongRankingApplies = rankingKongApplies(summaries, ruleId);
  const empty = emptyRankingSlice(kongRankingApplies);
  if (!wanted) return empty;
  const shared = (summaries || []).filter((summary) => summaryHasId(summary, wanted));
  const ids = new Set();
  for (const summary of shared) {
    for (const id of idsInSummary(summary)) ids.add(id);
  }
  const others = [...ids].filter((id) => id !== wanted);
  if (others.length === 0) return empty;
  const stats = [...ids].map((id) => rankingPlayerStats(shared, id, names));
  const rows = rankedRankingRows(stats, (a, b) => b.money - a.money || a.id.localeCompare(b.id));
  const selfDrawRows = rankedRankingRows(stats, (a, b) => b.selfDraws - a.selfDraws || a.id.localeCompare(b.id));
  const kongRows = kongRankingApplies
    ? rankedRankingRows(stats, (a, b) => b.kongs - a.kongs || a.id.localeCompare(b.id))
    : [];
  return {
    empty: false,
    metric: "shared-session-money",
    tieBreak: "id-asc",
    rows,
    selfDrawRows,
    kongRows,
    kongRankingApplies,
  };
}

export const RANKING_DEFAULT_YEAR = "2027";
export const RANKING_DEFAULT_RULE_ID = "guangdong";

export function rankingDefaultYear() {
  return RANKING_DEFAULT_YEAR;
}

export function rankingDefaultRuleId() {
  return RANKING_DEFAULT_RULE_ID;
}

export function summaryYear(summary) {
  return periodKey(summary && summary.finishedAt, "year");
}

export function summariesForRanking(summaries, ruleId, year) {
  const wantedRule = ruleId === "mainland" ? "mainland" : "guangdong";
  const wantedYear = year == null || year === "" ? null : String(year);
  return (summaries || []).filter((summary) => {
    if (recordRuleId(summary) !== wantedRule) return false;
    if (!wantedYear) return true;
    return summaryYear(summary) === wantedYear;
  });
}

function rankingYearsFromSummaries(summaries, playerId) {
  const years = new Set([RANKING_DEFAULT_YEAR]);
  const wanted = canonicalPlayerId(playerId);
  if (wanted) {
    for (const summary of summaries || []) {
      if (!summaryHasId(summary, wanted)) continue;
      const year = summaryYear(summary);
      if (year) years.add(year);
    }
  }
  return [...years].sort((a, b) => b.localeCompare(a));
}

function unlabeledRankingYears(summaries, playerId) {
  const years = new Set();
  const wanted = canonicalPlayerId(playerId);
  if (!wanted) return [];
  for (const summary of summaries || []) {
    if (!summaryHasId(summary, wanted)) continue;
    if (storedRuleId(summary) != null) continue;
    const year = summaryYear(summary);
    if (year) years.add(year);
  }
  return [...years].sort((a, b) => b.localeCompare(a));
}

export function rankingBoardFromSummaries(summaries, playerId, names = new Map()) {
  const defaultYear = rankingDefaultYear();
  const defaultRuleId = rankingDefaultRuleId();
  const years = rankingYearsFromSummaries(summaries, playerId);
  const byRule = {
    guangdong: { years: {} },
    mainland: { years: {} },
  };
  for (const ruleId of ["guangdong", "mainland"]) {
    for (const year of years) {
      byRule[ruleId].years[year] = rankingFromSummaries(
        summariesForRanking(summaries, ruleId, year),
        playerId,
        names,
        ruleId,
      );
    }
  }
  const current = byRule[defaultRuleId].years[defaultYear] || emptyRankingSlice(defaultRuleId === "mainland");
  return {
    empty: current.empty,
    metric: current.metric,
    tieBreak: current.tieBreak,
    rows: current.rows,
    defaultYear,
    defaultRuleId,
    years,
    byRule,
    unlabeledYears: unlabeledRankingYears(summaries, playerId),
    unlabeledRuleTreatment: "guangdong",
  };
}
