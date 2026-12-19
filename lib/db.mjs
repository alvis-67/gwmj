import pg from "pg";

let pool;

export function databaseUrl() {
  const value = process.env.DATABASE_URL;
  return typeof value === "string" ? value.trim() : "";
}

export function isDatabaseConfigured() {
  return databaseUrl() !== "";
}

export async function getPool() {
  const connectionString = databaseUrl();
  if (!connectionString) return null;
  if (!pool) {
    pool = new pg.Pool({
      connectionString,
      max: 2,
      idleTimeoutMillis: 5000,
      connectionTimeoutMillis: 10000,
      allowExitOnIdle: true,
      application_name: "gwmj",
    });
    pool.on("error", (err) => {
      const message = String(err?.message || err).replace(
        /postgres(?:ql)?:\/\/\S+/gi,
        "postgres://redacted",
      );
      console.error(message);
    });
    try {
      const { attachDatabasePool } = await import("@vercel/functions");
      attachDatabasePool(pool);
    } catch (err) {
      const message = String(err?.message || err).replace(
        /postgres(?:ql)?:\/\/\S+/gi,
        "postgres://redacted",
      );
      console.error(message);
    }
  }
  return pool;
}
