-- Allow new 4-digit room codes while keeping existing 6-character codes.
-- Run this once against the live gwmj database with a direct Neon connection
-- (the host must not contain "-pooler"). Do not point this file at any other
-- database. Fresh databases that apply schema.sql already have this check.
--
--   psql "$DIRECT_DATABASE_URL" -f migrate-room-code.sql

begin;

alter table rooms drop constraint rooms_code_format;

alter table rooms
  add constraint rooms_code_format check (
    code ~ '^([0-9]{4}|[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6})$'
  );

commit;
