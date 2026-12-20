-- Add player ID profiles and finished-game summaries.
-- Apply with a direct Neon connection on the gwmj database only.
-- Existing rooms stay as they are. Old games without IDs still load.
-- PIN values are stored only as salted hashes.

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

alter table player_ids add column if not exists nickname text;
alter table player_ids add column if not exists avatar text;
alter table player_ids add column if not exists payme text;
alter table player_ids add column if not exists pin_salt text;
alter table player_ids add column if not exists pin_hash text;
alter table player_ids add column if not exists token_hash text;
alter table player_ids add column if not exists updated_at timestamptz;

create table if not exists game_summaries (
  id text primary key,
  finished_at timestamptz not null default now(),
  room_code text,
  rule_id text not null,
  summary jsonb not null
);
