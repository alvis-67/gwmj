import { isDatabaseConfigured, getPool } from "./db.mjs";
import { createApi } from "./http.mjs";

export const api = createApi({
  available: isDatabaseConfigured,
  db: getPool,
});
