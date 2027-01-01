-- DOR-5 (#2310): what the first chat program needs beside the tables of 0716 (apps/platform-api/src/cowork/chat/, docs/cloud/slack.md).
--
-- cowork_chat_programs.missing_rights: rights of the app that it was found to lack, by their names in the chat program; the page names each. `checked_at`:
--   when it was asked last whether its login still holds. That is done every few minutes, because a chat program does not always say that it was taken out.
-- cowork_chat_rooms.is_shared: another company reads the channel too, so nothing but the state of a thread is shown there.
-- cowork_chat_conversations.app_seen: the last message of the thread's chat that was looked at, for words that somebody writes in the app.
-- cowork_chat_installs: an app that is on its way: somebody was sent to the page of the chat program that asks whether it may come in. `state_hash`: the
--   digest of what comes back in the address; `credential_encrypted`: what the person typed before, with the organisation's key. `program_id`: the number
--   that the program has afterwards, so there is none in the table yet for a new one. It works once, for whoever began it, for ten minutes.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, indexes
-- starting with org_id. Expand only: the version before reads and writes the older columns as before.
alter table cowork_chat_programs add column missing_rights text[] not null default '{}' check (cardinality(missing_rights) <= 50);
alter table cowork_chat_programs add column checked_at timestamptz;
alter table cowork_chat_rooms add column is_shared boolean not null default false;
alter table cowork_chat_conversations add column app_seen text check (char_length(app_seen) between 1 and 300);
create table cowork_chat_installs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,29}$'),
  way text not null check (way ~ '^[a-z][a-z0-9_]{0,29}$'),
  program_id uuid not null,
  state_hash bytea not null check (octet_length(state_hash) = 32),
  credential_encrypted bytea not null check (octet_length(credential_encrypted) <= 65536),
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > created_at and expires_at <= created_at + interval '10 minutes'),
  unique (org_id, state_hash)
);
create index cowork_chat_installs_user_idx on cowork_chat_installs (user_id);
create index cowork_chat_installs_expires_idx on cowork_chat_installs (org_id, expires_at);
alter table cowork_chat_installs enable row level security;
alter table cowork_chat_installs force row level security;
create policy org_isolation on cowork_chat_installs using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_chat_installs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_chat_installs as permissive for select to nexgile_backup using (true);
create policy guest_limit on cowork_chat_installs as restrictive for select to nexgile_app using ((select public.guest_open()));
