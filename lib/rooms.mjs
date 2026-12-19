import { canonicalGame } from "./game-state.mjs";
import { parseRoomCode, randomRoomCode } from "./room-code.mjs";

function fail(code) {
  const error = new Error(code.toLowerCase());
  error.code = code;
  return error;
}

function present(row) {
  if (!row) return null;
  let state = row.state;
  if (typeof state === "string") state = JSON.parse(state);
  const canonical = canonicalGame(state);
  if (!canonical) throw fail("INVALID");
  return { code: row.code, version: Number(row.version), state: canonical };
}

export async function createRoom(db, input) {
  const state = canonicalGame(input);
  if (!state) throw fail("INVALID");
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = randomRoomCode();
    try {
      const result = await db.query(
        `insert into rooms (code, version, state)
         values ($1, 1, $2::jsonb)
         returning code, version, state`,
        [code, JSON.stringify(state)],
      );
      return present(result.rows[0]);
    } catch (err) {
      if (err?.code === "23505") continue;
      throw err;
    }
  }
  throw fail("SERVER");
}

export async function getRoom(db, rawCode) {
  const code = parseRoomCode(rawCode);
  if (!code) throw fail("BAD_CODE");
  const result = await db.query(
    `select code, version, state from rooms where code = $1`,
    [code],
  );
  return result.rows[0] ? present(result.rows[0]) : null;
}

export async function updateRoom(db, rawCode, expectedVersion, input) {
  const code = parseRoomCode(rawCode);
  if (!code) throw fail("BAD_CODE");
  const version = Number(expectedVersion);
  if (!Number.isInteger(version) || version < 1) throw fail("CONFLICT");
  const state = canonicalGame(input);
  if (!state) throw fail("INVALID");
  const result = await db.query(
    `update rooms
        set state = $3::jsonb,
            version = version + 1,
            updated_at = now()
      where code = $1
        and version = $2
      returning code, version, state`,
    [code, version, JSON.stringify(state)],
  );
  if (result.rows[0]) return present(result.rows[0]);
  const current = await getRoom(db, code);
  if (!current) throw fail("NOT_FOUND");
  throw fail("CONFLICT");
}
