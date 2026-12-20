import { canonicalPlayerId, suggestFreeId } from "./player-id.mjs";
import { aggregateRecords, finishedGameSummary } from "./stats.mjs";
import { canonicalGame } from "./game-state.mjs";

function fail(code) {
  const error = new Error(code.toLowerCase());
  error.code = code;
  return error;
}

export async function ensureRecordsSchema(db) {
  try {
    await db.query(`select id from player_ids limit 1`);
    await db.query(`select id from game_summaries limit 1`);
    return;
  } catch {
    // Tables are created below when this database has not been migrated yet.
  }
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

export async function listPlayerIds(db) {
  await ensureRecordsSchema(db);
  const result = await db.query(`select id from player_ids order by id`);
  return result.rows.map((row) => row.id);
}

export async function claimPlayerId(db, rawId) {
  const id = canonicalPlayerId(rawId);
  if (!id) throw fail("INVALID");
  await ensureRecordsSchema(db);
  const existing = await db.query(`select id from player_ids where id = $1`, [id]);
  if (existing.rows[0]) return { id, existing: true };
  try {
    await db.query(`insert into player_ids (id) values ($1)`, [id]);
    return { id, existing: false };
  } catch (err) {
    if (err?.code === "23505") return { id, existing: true };
    throw err;
  }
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
    players: Array.isArray(summary.players) ? summary.players : [],
  };
}

export async function saveGameSummary(db, input) {
  await ensureRecordsSchema(db);
  const game = input?.game ? canonicalGame(input.game) : null;
  const summary = input?.summary && typeof input.summary === "object"
    ? input.summary
    : game
      ? finishedGameSummary(game, {
          id: input.id,
          finishedAt: input.finishedAt,
          roomCode: input.roomCode,
        })
      : null;
  if (!summary || typeof summary !== "object" || !Array.isArray(summary.players)) {
    throw fail("INVALID");
  }
  const id = typeof summary.id === "string" && summary.id ? summary.id : `game-${Date.now()}`;
  const finishedAt = summary.finishedAt || new Date().toISOString();
  const roomCode = summary.roomCode || null;
  const ruleId = summary.ruleId === "mainland" ? "mainland" : "guangdong";
  const payload = {
    id,
    finishedAt,
    roomCode,
    ruleId,
    players: summary.players,
  };
  await db.query(
    `insert into game_summaries (id, finished_at, room_code, rule_id, summary)
     values ($1, $2::timestamptz, $3, $4, $5::jsonb)
     on conflict (id) do nothing`,
    [id, finishedAt, roomCode, ruleId, JSON.stringify(payload)],
  );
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

export async function recordsView(db) {
  const summaries = await listGameSummaries(db);
  return {
    summaries,
    months: aggregateRecords(summaries, "month"),
    years: aggregateRecords(summaries, "year"),
  };
}
