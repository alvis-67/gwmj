import { api } from "../lib/production-api.mjs";

export default function handler(req, res) {
  return api.rooms(req, res);
}
