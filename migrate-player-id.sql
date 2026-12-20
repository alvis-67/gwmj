-- Add player ID registry and finished-game summaries.
-- Apply with a direct Neon connection on the gwmj database only.
-- Existing rooms stay as they are. Old games without IDs still load.

create table if not exists player_ids (
  id text primary key,
  registered_at timestamptz not null default now(),
  constraint player_ids_format check (id ~ '^[A-Z0-9_]{1,16}$')
);

create table if not exists game_summaries (
  id text primary key,
  finished_at timestamptz not null default now(),
  room_code text,
  rule_id text not null,
  summary jsonb not null
);
