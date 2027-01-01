import { canonicalAvatar } from "./avatars.mjs";
import { canonicalName } from "./game-state.mjs";
import { canonicalPayme, paymeIdentity } from "./payme.mjs";
import { canonicalPlayerId, suggestFreeId } from "./player-id.mjs";
import { canonicalPin, hashPin, hashToken, newUnlockToken, pinMatches } from "./pin.mjs";
import { aggregateRecords, finishedGameSummary, playerLifetimeStats, rankingBoardFromSummaries, recordsByRule, sameSavedSession, sessionFirstHandId, sessionHandKey, sessionSummaryId } from "./stats.mjs";
import { canonicalGame } from "./game-state.mjs";
import { getRoom, updateRoom } from "./rooms.mjs";

function fail(code) {
  const error = new Error(code.toLowerCase());
  error.code = code;
  return error;
}

async function addColumn(db, sql) {
  try {
    await db.query(sql);
  } catch {
    // Column may already exist, or this test database may not support ALTER.
  }
}

const schemaReady = new WeakSet();
const schemaPending = new WeakMap();

async function prepareRecordsSchema(db) {
  try {
    await db.query(`select id from player_ids limit 1`);
    await db.query(`select id from game_summaries limit 1`);
  } catch {
    await db.query(`
      create table if not exists player_ids (
        id text primary key,
        registered_at timestamptz not null default now()
      )
    `);
    await db.query(`
      create table if not exists game_summaries (
        id text primary key,
        finished_at timestamptz not null default now(),
        room_code text,
        rule_id text not null,
        summary jsonb not null
      )
    `);
  }
  await addColumn(db, `alter table player_ids add column if not exists nickname text`);
  await addColumn(db, `alter table player_ids add column if not exists avatar text`);
  await addColumn(db, `alter table player_ids add column if not exists payme text`);
  await addColumn(db, `alter table player_ids add column if not exists pin_salt text`);
  await addColumn(db, `alter table player_ids add column if not exists pin_hash text`);
  await addColumn(db, `alter table player_ids add column if not exists token_hash text`);
  await addColumn(db, `alter table player_ids add column if not exists updated_at timestamptz`);
}

export async function ensureRecordsSchema(db) {
  if (!db || (typeof db !== "object" && typeof db !== "function")) {
    return prepareRecordsSchema(db);
  }
  if (schemaReady.has(db)) return;
  const pending = schemaPending.get(db);
  if (pending) return pending;
  const work = prepareRecordsSchema(db).then(() => {
    schemaReady.add(db);
  }).finally(() => {
    schemaPending.delete(db);
  });
  schemaPending.set(db, work);
  return work;
}

function publicProfile(row) {
  if (!row) return null;
  return {
    id: row.id,
    nickname: row.nickname || "",
    avatar: canonicalAvatar(row.avatar),
    payme: canonicalPayme(row.payme),
  };
}

async function readPlayer(db, id) {
  const result = await db.query(
    `select id, nickname, avatar, payme, pin_salt, pin_hash, token_hash
       from player_ids where id = $1`,
    [id],
  );
  return result.rows[0] || null;
}

async function issueToken(db, id) {
  const token = newUnlockToken();
  await db.query(
    `update player_ids set token_hash = $2, updated_at = now() where id = $1`,
    [id, hashToken(token)],
  );
  return token;
}

function profileFields(input) {
  return {
    nickname: canonicalName(input?.nickname) || null,
    avatar: canonicalAvatar(input?.avatar),
    payme: canonicalPayme(input?.payme),
  };
}

async function findPaymeOwner(db, payme, exceptId) {
  const wanted = paymeIdentity(payme);
  if (!wanted) return null;
  const result = await db.query(`select id, payme from player_ids`);
  for (const row of result.rows) {
    if (exceptId && row.id === exceptId) continue;
    if (paymeIdentity(row.payme) === wanted) return row.id;
  }
  return null;
}

async function assertPaymeFree(db, payme, exceptId) {
  if (!payme) return;
  const owner = await findPaymeOwner(db, payme, exceptId);
  if (owner) throw fail("TAKEN");
}

function authOk(row, input) {
  const tokenOk = input?.token && row.token_hash && hashToken(input.token) === row.token_hash;
  const pinOk = input?.pin && pinMatches(input.pin, row.pin_salt, row.pin_hash);
  return Boolean(tokenOk || pinOk);
}

export async function listPlayerIds(db) {
  await ensureRecordsSchema(db);
  const result = await db.query(`select id from player_ids order by id`);
  return result.rows.map((row) => row.id);
}

export async function lookupPlayerId(db, rawId) {
  const id = canonicalPlayerId(rawId);
  if (!id) throw fail("INVALID");
  await ensureRecordsSchema(db);
  const row = await readPlayer(db, id);
  return { id, exists: Boolean(row), hasPin: Boolean(row?.pin_hash) };
}

export async function claimPlayerId(db, input) {
  const raw = typeof input === "string" ? { id: input } : input || {};
  const id = canonicalPlayerId(raw.id);
  const pin = canonicalPin(raw.pin);
  if (!id) throw fail("INVALID");
  await ensureRecordsSchema(db);
  const existing = await readPlayer(db, id);
  if (existing) {
    if (!pin || !pinMatches(pin, existing.pin_salt, existing.pin_hash)) throw fail("PIN");
    const token = await issueToken(db, id);
    return {
      id,
      existing: true,
      token,
      profile: publicProfile(existing),
      records: await recordsView(db, id),
    };
  }
  if (!pin) throw fail("PIN");
  const hashed = hashPin(pin);
  const fields = profileFields(raw);
  await assertPaymeFree(db, fields.payme, id);
  const token = newUnlockToken();
  try {
    await db.query(
      `insert into player_ids (id, nickname, avatar, payme, pin_salt, pin_hash, token_hash, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, now())`,
      [id, fields.nickname, fields.avatar, fields.payme, hashed.salt, hashed.hash, hashToken(token)],
    );
  } catch (err) {
    if (err?.code === "23505") throw fail("PIN");
    throw err;
  }
  return {
    id,
    existing: false,
    token,
    profile: { id, nickname: fields.nickname || "", avatar: fields.avatar, payme: fields.payme },
    records: await recordsView(db, id),
  };
}

export async function deletePlayerId(db, input) {
  const id = canonicalPlayerId(input?.id);
  const pin = canonicalPin(input?.pin);
  if (!id) throw fail("INVALID");
  if (!pin) throw fail("PIN");
  await ensureRecordsSchema(db);
  const row = await readPlayer(db, id);
  if (!row) throw fail("NOT_FOUND");
  if (!pinMatches(pin, row.pin_salt, row.pin_hash)) throw fail("PIN");
  await db.query(`delete from player_ids where id = $1`, [id]);
  return { id, deleted: true };
}

export async function updatePlayerProfile(db, input) {
  const id = canonicalPlayerId(input?.id);
  if (!id) throw fail("INVALID");
  await ensureRecordsSchema(db);
  const row = await readPlayer(db, id);
  if (!row) throw fail("NOT_FOUND");
  if (!authOk(row, input)) throw fail("PIN");
  const fields = profileFields(input);
  const nextAvatar = Object.prototype.hasOwnProperty.call(input, "avatar") ? fields.avatar : row.avatar;
  const nextPayme = Object.prototype.hasOwnProperty.call(input, "payme") ? fields.payme : row.payme;
  await assertPaymeFree(db, nextPayme, id);
  await db.query(
    `update player_ids
        set nickname = coalesce($2, nickname),
            avatar = $3,
            payme = $4,
            updated_at = now()
      where id = $1`,
    [id, fields.nickname, nextAvatar, nextPayme],
  );
  const next = await readPlayer(db, id);
  return publicProfile(next);
}

export async function suggestPlayerId(db, base, extraTaken = []) {
  const ids = await listPlayerIds(db);
  return suggestFreeId(base, [...ids, ...extraTaken]);
}

function presentSummary(row) {
  let summary = row.summary;
  if (typeof summary === "string") summary = JSON.parse(summary);
  return {
    id: row.id,
    finishedAt: summary.finishedAt || row.finished_at,
    roomCode: summary.roomCode || row.room_code || null,
    ruleId: summary.ruleId || row.rule_id,
    cap: summary.cap ?? null,
    players: Array.isArray(summary.players) ? summary.players : [],
    hands: Array.isArray(summary.hands) ? summary.hands : [],
    sessionKey: summary.sessionKey || null,
  };
}

async function readSummary(db, id) {
  const result = await db.query(
    `select id, finished_at, room_code, rule_id, summary
       from game_summaries where id = $1`,
    [id],
  );
  return result.rows[0] ? presentSummary(result.rows[0]) : null;
}

function sameSessionHands(existing, payload) {
  if (!existing) return false;
  if (existing.sessionKey && payload.sessionKey) return existing.sessionKey === payload.sessionKey;
  const left = (existing.hands || []).map((hand) => hand?.id || "").join(",");
  const right = (payload.hands || []).map((hand) => hand?.id || "").join(",");
  return Boolean(left) && left === right;
}

async function findSavedSession(db, payload) {
  const byId = await readSummary(db, payload.id);
  if (byId) return byId;
  const stored = await listGameSummaries(db);
  return stored.find((row) => sameSavedSession(row, payload)) || null;
}

async function lockSavedRoom(db, roomCode, payload) {
  const code = typeof roomCode === "string" && roomCode.trim() ? roomCode.trim() : null;
  const first = sessionFirstHandId(payload);
  if (!code || !first) return;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let room;
    try {
      room = await getRoom(db, code);
    } catch {
      return;
    }
    if (!room) return;
    if (sessionFirstHandId(room.state) !== first) return;
    if (room.state.sessionSaved === true) return;
    try {
      await updateRoom(db, code, room.version, { ...room.state, sessionSaved: true });
      return;
    } catch (err) {
      if (err?.code !== "CONFLICT") return;
    }
  }
}

async function keepOriginalSession(db, payload) {
  const stored = await listGameSummaries(db);
  const matches = stored
    .filter((row) => sameSavedSession(row, payload))
    .sort((a, b) => String(a.finishedAt || "").localeCompare(String(b.finishedAt || "")));
  if (matches.length < 2) return null;
  const keep = matches[0];
  for (const row of matches.slice(1)) {
    if (row.id === payload.id && row.id !== keep.id) {
      await db.query(`delete from game_summaries where id = $1`, [row.id]);
    }
  }
  return keep.id === payload.id ? null : keep;
}

export async function saveGameSummary(db, input) {
  await ensureRecordsSchema(db);
  const game = input?.game ? canonicalGame(input.game) : null;
  const roomCode = input?.roomCode || input?.summary?.roomCode || null;
  const summary = game
    ? finishedGameSummary(game, {
        id: input.id || input.summary?.id || sessionSummaryId(game, roomCode),
        finishedAt: input.finishedAt || input.summary?.finishedAt,
        roomCode,
      })
    : input?.summary && typeof input.summary === "object"
      ? input.summary
      : null;
  if (!summary || typeof summary !== "object" || !Array.isArray(summary.players)) {
    throw fail("INVALID");
  }
  const id = typeof summary.id === "string" && summary.id
    ? summary.id
    : (game ? sessionSummaryId(game, roomCode) : null) || `game-${Date.now()}`;
  const finishedAt = summary.finishedAt || new Date().toISOString();
  const ruleId = summary.ruleId === "mainland" ? "mainland" : "guangdong";
  const payload = {
    id,
    finishedAt,
    roomCode: summary.roomCode || roomCode,
    ruleId,
    cap: summary.cap ?? game?.cap ?? null,
    sessionKey: summary.sessionKey || (game ? sessionHandKey(game) : null)
      || (Array.isArray(summary.hands) ? summary.hands.map((hand) => hand?.id || "").join(",") : null),
    players: summary.players,
    hands: Array.isArray(summary.hands) ? summary.hands : (game ? finishedGameSummary(game).hands : []),
  };
  const existing = await findSavedSession(db, payload);
  if (existing && existing.id !== payload.id) {
    await lockSavedRoom(db, existing.roomCode || payload.roomCode, existing);
    return { ...existing, duplicate: true };
  }
  if (sameSessionHands(existing, payload)) {
    await lockSavedRoom(db, existing.roomCode || payload.roomCode, existing);
    return { ...existing, duplicate: true };
  }
  await db.query(
    `insert into game_summaries (id, finished_at, room_code, rule_id, summary)
     values ($1, $2::timestamptz, $3, $4, $5::jsonb)
     on conflict (id) do update set
       finished_at = excluded.finished_at,
       room_code = excluded.room_code,
       rule_id = excluded.rule_id,
       summary = excluded.summary`,
    [id, finishedAt, payload.roomCode, ruleId, JSON.stringify(payload)],
  );
  const raced = await keepOriginalSession(db, payload);
  if (raced) {
    await lockSavedRoom(db, raced.roomCode || payload.roomCode, raced);
    return { ...raced, duplicate: true };
  }
  await lockSavedRoom(db, payload.roomCode, payload);
  return payload;
}

export async function listGameSummaries(db) {
  await ensureRecordsSchema(db);
  const result = await db.query(
    `select id, finished_at, room_code, rule_id, summary
       from game_summaries
      order by finished_at desc`,
  );
  return result.rows.map(presentSummary);
}

async function latestNicknames(db) {
  const result = await db.query(`select id, nickname from player_ids`);
  const map = new Map();
  for (const row of result.rows) {
    if (row.nickname) map.set(row.id, row.nickname);
  }
  return map;
}

export async function recordsView(db, playerId) {
  const summaries = await listGameSummaries(db);
  const names = await latestNicknames(db);
  const wanted = canonicalPlayerId(playerId);
  const filtered = wanted
    ? summaries
        .map((summary) => ({
          ...summary,
          players: (summary.players || []).filter((player) => canonicalPlayerId(player.id) === wanted),
          hands: (summary.hands || []).filter((hand) => {
            const ids = [hand.winnerPlayerId, hand.discarderPlayerId, hand.playerPlayerId, ...(hand.winnerPlayerIds || [])];
            return ids.includes(wanted) || (summary.players || []).some((player) => canonicalPlayerId(player.id) === wanted);
          }),
        }))
        .filter((summary) => summary.players.length > 0)
    : summaries;
  const months = aggregateRecords(filtered, "month").map((group) => ({
    ...group,
    players: group.players.map((row) => ({
      ...row,
      nickname: names.get(row.id) || row.nickname,
    })),
  }));
  const years = aggregateRecords(filtered, "year").map((group) => ({
    ...group,
    players: group.players.map((row) => ({
      ...row,
      nickname: names.get(row.id) || row.nickname,
    })),
  }));
  const byRule = recordsByRule(filtered, wanted);
  const decorate = (groups) => groups.map((group) => ({
    ...group,
    players: group.players.map((row) => ({
      ...row,
      nickname: names.get(row.id) || row.nickname,
    })),
  }));
  return {
    summaries: filtered,
    months,
    years,
    lifetime: wanted ? playerLifetimeStats(filtered, wanted) : null,
    unlabeledRuleCount: byRule.unlabeledRuleCount,
    unlabeledRuleTreatment: byRule.unlabeledRuleTreatment,
    byRule: {
      guangdong: {
        ...byRule.guangdong,
        months: decorate(byRule.guangdong.months),
        years: decorate(byRule.guangdong.years),
      },
      mainland: {
        ...byRule.mainland,
        months: decorate(byRule.mainland.months),
        years: decorate(byRule.mainland.years),
      },
    },
  };
}

export async function playerRanking(db, input) {
  const id = canonicalPlayerId(input?.id);
  if (!id) throw fail("INVALID");
  await ensureRecordsSchema(db);
  const row = await readPlayer(db, id);
  if (!row) throw fail("NOT_FOUND");
  if (!authOk(row, input)) throw fail("PIN");
  const summaries = await listGameSummaries(db);
  const names = await latestNicknames(db);
  return rankingBoardFromSummaries(summaries, id, names);
}

export async function playerRecords(db, rawId, pin, token) {
  const unlocked = await claimPlayerId(db, { id: rawId, pin });
  if (token && unlocked.token !== token) {
    // claim already verified PIN and issued a fresh token
  }
  const view = await recordsView(db, unlocked.id);
  return { ...unlocked, records: view };
}
