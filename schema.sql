-- Shared rooms for the Guangdong and Mainland mahjong scorekeeper.
-- One row is one game. `state` is the same document the phone stores at
-- gd-mahjong:v1 (players, stake, hands, substitutions, ruleId, optional
-- player IDs, optional compressed player avatars, and optional personal PayMe
-- PayLinks). Avatars, PayLinks, and IDs stay inside this jsonb document.
-- Permanent IDs and finished-game summaries live in player_ids and
-- game_summaries so a new game can clear the room without losing history.
-- Old documents without ruleId are Guangdong. Balances are
-- derived from that document on each phone, so they are not stored again.
-- `version` is the optimistic lock: a write only lands when it names the
-- version it read.
--
-- Apply this once with a direct Neon connection (the host must not contain
-- "-pooler"). Do not point this file at any other database.
--
--   psql "$DIRECT_DATABASE_URL" -f schema.sql
--
-- The Vercel project then needs DATABASE_URL set to the pooled Neon
-- connection string (hostname contains "-pooler"). The browser never
-- receives that value. If DATABASE_URL is unset, the API reports sync as
-- unavailable and the phone keeps scoring on its own.

create table if not exists rooms (
  code text primary key,
  version bigint not null default 1,
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rooms_version_positive check (version >= 1),
  constraint rooms_code_format check (
    code ~ '^([0-9]{4}|[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6})$'
  )
);

create table if not exists player_ids (
  id text primary key,
  registered_at timestamptz not null default now(),
  nickname text,
  avatar text,
  payme text,
  pin_salt text,
  pin_hash text,
  token_hash text,
  updated_at timestamptz,
  constraint player_ids_format check (id ~ '^[A-Z0-9_]{1,16}$')
);

create table if not exists game_summaries (
  id text primary key,
  finished_at timestamptz not null default now(),
  room_code text,
  rule_id text not null,
  summary jsonb not null
);
