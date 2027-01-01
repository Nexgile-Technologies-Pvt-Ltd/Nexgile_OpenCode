-- DOR-4 (#2309): threads of Cowork that people start and follow from a chat program (apps/platform-api/src/cowork/chat/, docs/cloud/chat-programs.md).
--
-- cowork_chat_programs: a chat program that the organisation connected. `outside_id`: its workspace or tenant there. `settings`: what its kind needs
--   and is no secret; `credential_encrypted`: what is one, with the organisation's key. `problem`: why nothing goes there, as a code. `heard_at`:
--   when it last told something. `sends_after`: it asked to be left alone until then. `paused_at`: somebody switched it off for a while.
-- cowork_chat_rooms: a channel or a group in which the bot is or was (`is_there`), with what holds there: `repository_id`, the repository of threads that
--   start there (null: asked each time); `who`: everybody who is linked, editors, or `people`; what may be shown.
-- cowork_chat_accounts: an account of the chat program that wrote to the bot. `user_id`: whose it is here; it ends with their membership. `stranger`: why it can never be linked.
--   `offer_*`, `code_hash`, `claimed_by`, `tries`: the link on its way, of which only digests are kept.
--   `private_place`: the chat of the bot with this person alone. `refused`: how often somebody else's link or a wrong number was tried.
-- cowork_chat_conversations: a thread of a channel, a group or a chat with one person, and the thread of Cowork that belongs to it (`thread_id`). `account_id`: who began it. `round`: it
--   goes up when a thread goes on after its end, or another one starts. `repository_id`: what somebody chose here. `stopped_at`: what was written before that
--   goes to no thread any more. `last_at`: when the newest message was written that its thread has. `told`: keys of messages that its thread knows already.
-- cowork_chat_events: what the chat program told, once for each `key`. `content`: the message; it goes as soon as nothing needs it. `held_by`, `held_until`: who works
--   on it, one for each place at a time. `result`: what became of it. A row goes a month later.
-- cowork_chat_messages: what the bot says, in order for each place. `slot`: which message of a conversation it is, so that nothing is said twice. `content`: what the
--   words are made of when it is sent. `sent`: the parts that are there (`[{"id", "digest"}]`). `may_be_sent`: the next part was on its way when nobody heard more.
--   `due_at`: when it is sent, or changed the next time; null: nothing is to be done.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, indexes
-- starting with org_id. Everything goes with the program. Expand only.
create table cowork_chat_programs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,29}$'),
  outside_id text not null check (char_length(outside_id) between 1 and 200),
  name text not null check (char_length(name) between 1 and 300),
  bot_name text check (char_length(bot_name) between 1 and 300),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 16384),
  credential_encrypted bytea check (octet_length(credential_encrypted) <= 65536),
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  problem_word text check (char_length(problem_word) between 1 and 200),
  problem_at timestamptz,
  heard_at timestamptz,
  sends_after timestamptz,
  paused_at timestamptz,
  version integer not null default 1 check (version >= 1),
  connected_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, kind, outside_id)
);
create index cowork_chat_programs_connected_by_idx on cowork_chat_programs (connected_by) where connected_by is not null;
create index cowork_chat_programs_updated_by_idx on cowork_chat_programs (updated_by) where updated_by is not null;
create table cowork_chat_rooms (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  program_id uuid not null,
  outside_id text not null check (char_length(outside_id) between 1 and 500),
  name text check (char_length(name) between 1 and 300),
  is_private boolean not null default false,
  is_there boolean not null default true,
  is_archived boolean not null default false,
  repository_id uuid,
  who text not null default 'linked' check (who in ('linked', 'editors', 'people')),
  people uuid[] not null default '{}' check (cardinality(people) <= 200),
  shows_reports boolean not null default true,
  shows_code boolean not null default false,
  shows_cost boolean not null default false,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, program_id, outside_id),
  foreign key (org_id, program_id) references cowork_chat_programs (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id)
);
create index cowork_chat_rooms_repository_idx on cowork_chat_rooms (org_id, repository_id) where repository_id is not null;
create index cowork_chat_rooms_updated_by_idx on cowork_chat_rooms (updated_by) where updated_by is not null;
create table cowork_chat_accounts (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  program_id uuid not null,
  outside_id text not null check (char_length(outside_id) between 1 and 300),
  name text not null check (char_length(name) between 1 and 300),
  stranger text check (stranger in ('guest', 'other_company', 'bot')),
  user_id uuid,
  linked_at timestamptz,
  private_place text check (char_length(private_place) between 1 and 1000),
  asked_at timestamptz,
  told_at timestamptz,
  last_message_at timestamptz,
  refused integer not null default 0 check (refused >= 0),
  offer_id uuid,
  offer_hash text check (offer_hash ~ '^[0-9a-f]{64}$'),
  offer_ends_at timestamptz,
  code_hash text check (code_hash ~ '^[0-9a-f]{64}$'),
  claimed_by uuid,
  tries integer not null default 0 check (tries >= 0),
  guessed_until timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, program_id, outside_id),
  foreign key (org_id, program_id) references cowork_chat_programs (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete set null (user_id),
  foreign key (org_id, claimed_by) references memberships (org_id, user_id) on delete set null (claimed_by),
  check (user_id is null or linked_at is not null),
  check (stranger is null or user_id is null)
);
create unique index cowork_chat_accounts_person_idx on cowork_chat_accounts (org_id, program_id, user_id) where user_id is not null;
create unique index cowork_chat_accounts_offer_idx on cowork_chat_accounts (org_id, offer_hash) where offer_hash is not null;
create index cowork_chat_accounts_user_idx on cowork_chat_accounts (org_id, user_id) where user_id is not null;
create index cowork_chat_accounts_claimed_by_idx on cowork_chat_accounts (org_id, claimed_by) where claimed_by is not null;
create table cowork_chat_conversations (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  program_id uuid not null,
  place text not null check (char_length(place) between 1 and 1000),
  room_id uuid,
  account_id uuid,
  thread_id uuid,
  round integer not null default 0 check (round >= 0),
  repository_id uuid,
  repository_at timestamptz,
  last_at timestamptz,
  stopped_at timestamptz,
  told jsonb not null default '[]'::jsonb check (jsonb_typeof(told) = 'array' and octet_length(told::text) <= 65536),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, program_id, place),
  foreign key (org_id, program_id) references cowork_chat_programs (org_id, id) on delete cascade,
  foreign key (org_id, room_id) references cowork_chat_rooms (org_id, id) on delete cascade,
  foreign key (org_id, account_id) references cowork_chat_accounts (org_id, id) on delete set null (account_id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id),
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete set null (thread_id)
);
create unique index cowork_chat_conversations_thread_idx on cowork_chat_conversations (org_id, thread_id) where thread_id is not null;
create index cowork_chat_conversations_room_idx on cowork_chat_conversations (org_id, room_id) where room_id is not null;
create index cowork_chat_conversations_account_idx on cowork_chat_conversations (org_id, account_id) where account_id is not null;
create index cowork_chat_conversations_repository_idx on cowork_chat_conversations (org_id, repository_id) where repository_id is not null;
create table cowork_chat_events (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  program_id uuid not null,
  key text not null check (char_length(key) between 1 and 500),
  place text not null check (char_length(place) between 1 and 1000),
  kind text not null check (kind ~ '^[a-z][a-z_]{0,29}$'),
  written_at timestamptz not null,
  heard_at timestamptz not null,
  content jsonb check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 1048576),
  tries integer not null default 0 check (tries >= 0),
  due_at timestamptz,
  held_by uuid,
  held_until timestamptz,
  done_at timestamptz,
  result text check (result ~ '^[a-z][a-z0-9_]{0,59}$'),
  unique (org_id, program_id, key),
  foreign key (org_id, program_id) references cowork_chat_programs (org_id, id) on delete cascade
);
create index cowork_chat_events_open_idx on cowork_chat_events (org_id, program_id, place, written_at, id) where done_at is null;
create index cowork_chat_events_done_idx on cowork_chat_events (org_id, done_at) where done_at is not null;
create index cowork_chat_events_waits_idx on cowork_chat_events (org_id, program_id, place) where content is not null;
create table cowork_chat_messages (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  program_id uuid not null,
  place text not null check (char_length(place) between 1 and 1000),
  conversation_id uuid,
  account_id uuid,
  slot text not null check (char_length(slot) between 1 and 200),
  kind text not null check (kind ~ '^[a-z][a-z_]{0,29}$'),
  position bigint not null generated always as identity,
  content jsonb check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 1048576),
  version integer not null default 1 check (version >= 1),
  sent_version integer not null default 0 check (sent_version >= 0),
  sent jsonb not null default '[]'::jsonb check (jsonb_typeof(sent) = 'array' and octet_length(sent::text) <= 65536),
  may_be_sent boolean not null default false,
  sent_at timestamptz,
  due_at timestamptz,
  tries integer not null default 0 check (tries >= 0),
  held_by uuid,
  held_until timestamptz,
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  problem_word text check (char_length(problem_word) between 1 and 200),
  problem_at timestamptz,
  created_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, program_id) references cowork_chat_programs (org_id, id) on delete cascade,
  foreign key (org_id, conversation_id) references cowork_chat_conversations (org_id, id) on delete cascade,
  foreign key (org_id, account_id) references cowork_chat_accounts (org_id, id) on delete cascade
);
create unique index cowork_chat_messages_slot_idx on cowork_chat_messages (org_id, program_id, place, slot);
create index cowork_chat_messages_due_idx on cowork_chat_messages (org_id, program_id, place, position) where due_at is not null;
create index cowork_chat_messages_conversation_idx on cowork_chat_messages (org_id, conversation_id) where conversation_id is not null;
create index cowork_chat_messages_account_idx on cowork_chat_messages (org_id, account_id) where account_id is not null;
create index cowork_chat_messages_created_idx on cowork_chat_messages (org_id, created_at);
do $$
declare t text;
begin
  foreach t in array array['cowork_chat_programs', 'cowork_chat_rooms', 'cowork_chat_accounts', 'cowork_chat_conversations', 'cowork_chat_events', 'cowork_chat_messages'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
