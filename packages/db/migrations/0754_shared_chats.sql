-- SHW-4 (#2342): one chat of a workspace, shared with people of the organisation (apps/platform-api/src/cowork/shares, docs/cloud/share-a-chat.md).
--
-- shared_chats: one row for a chat that is shared now; when it is not any more the row goes, and everything below with it. chat_id: how the
-- runner names the chat. hides: what is left out (`SharedChatHides` of packages/platform-client). revision counts the changes of hides and of the
-- people. n: the state of the copy, one more with each call of the runner that was taken; total: how many entries it has. now_encrypted: what the chat
-- does and asks now, sealed with the organisation's key. told_at: when the runner told last.
-- shared_chat_people: with whom, one of a person, a group and a group of the directory. given_by: who shared it with them, and may work there.
-- shared_chat_entries: the copy: a message or a step at its place, sealed, without secrets and without what was left out. digest: the
-- runner's own mark of what it sent. n: the state of the copy that brought it. file_keys: the files that it shows.
-- has_change: it says what the agent wrote into a file.
-- shared_chat_files: a picture, a file, a film or a creation of the copy, by its SHA-256; the bytes are an object of the class shared_chat_file.
-- shared_chat_words: a message that somebody wrote there, sealed, until it is in the chat.
-- shared_chat_reads: who has the page open: since when, and when they last asked.
-- shared_chat_rules: how far the people of the organisation may share. Without a row: for reading and for writing.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit
-- policies. Expand only: seven new tables.
create table shared_chats (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  chat_id text not null check (length(chat_id) between 1 and 200),
  title text not null check (length(title) <= 200),
  hides jsonb not null,
  revision integer not null default 1 check (revision > 0),
  n bigint not null default 0 check (n >= 0),
  total integer not null default 0 check (total >= 0),
  is_working boolean not null default false,
  is_asking boolean not null default false,
  now_encrypted bytea,
  told_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  changed_at timestamptz not null,
  unique (org_id, id),
  unique (workspace_id, chat_id)
);
create index shared_chats_org on shared_chats (org_id, created_at desc, id desc);
create index shared_chats_created_by on shared_chats (created_by) where created_by is not null;

create table shared_chat_people (
  id uuid primary key,
  org_id uuid not null,
  shared_chat_id uuid not null,
  user_id uuid,
  group_id uuid,
  directory_group_id uuid,
  can text not null check (can in ('read', 'write')),
  until timestamptz,
  given_by uuid not null,
  given_at timestamptz not null,
  check (num_nonnulls(user_id, group_id, directory_group_id) = 1),
  unique (shared_chat_id, user_id),
  unique (shared_chat_id, group_id),
  unique (shared_chat_id, directory_group_id),
  foreign key (org_id, shared_chat_id) references shared_chats (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, given_by) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, group_id) references org_groups (org_id, id) on delete cascade,
  foreign key (org_id, directory_group_id) references org_directory_groups (org_id, id) on delete cascade
);
create index shared_chat_people_user on shared_chat_people (org_id, user_id) where user_id is not null;
create index shared_chat_people_group on shared_chat_people (org_id, group_id) where group_id is not null;
create index shared_chat_people_directory_group on shared_chat_people (org_id, directory_group_id) where directory_group_id is not null;
create index shared_chat_people_given_by on shared_chat_people (org_id, given_by);
create index shared_chat_people_until on shared_chat_people (until) where until is not null;

create table shared_chat_entries (
  id uuid primary key,
  org_id uuid not null,
  shared_chat_id uuid not null,
  place integer not null check (place >= 0),
  entry_id text not null check (length(entry_id) between 1 and 200),
  digest text not null check (length(digest) between 8 and 64),
  n bigint not null,
  body_encrypted bytea not null,
  file_keys text[] not null default '{}',
  has_change boolean not null default false,
  unique (shared_chat_id, place),
  foreign key (org_id, shared_chat_id) references shared_chats (org_id, id) on delete cascade
);
create index shared_chat_entries_n on shared_chat_entries (shared_chat_id, n);
create index shared_chat_entries_org on shared_chat_entries (org_id, shared_chat_id);

create table shared_chat_files (
  org_id uuid not null,
  shared_chat_id uuid not null,
  key text not null check (key ~ '^[0-9a-f]{64}$'),
  object_id uuid not null references objects(id) on delete cascade,
  created_at timestamptz not null,
  primary key (shared_chat_id, key),
  foreign key (org_id, shared_chat_id) references shared_chats (org_id, id) on delete cascade
);
create index shared_chat_files_org on shared_chat_files (org_id, shared_chat_id);
create index shared_chat_files_object on shared_chat_files (object_id);

create table shared_chat_words (
  id uuid primary key,
  org_id uuid not null,
  shared_chat_id uuid not null,
  user_id uuid not null,
  text_encrypted bytea not null,
  created_at timestamptz not null,
  foreign key (org_id, shared_chat_id) references shared_chats (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index shared_chat_words_chat on shared_chat_words (org_id, shared_chat_id, created_at);
create index shared_chat_words_user on shared_chat_words (org_id, user_id);

create table shared_chat_reads (
  org_id uuid not null,
  shared_chat_id uuid not null,
  user_id uuid not null,
  since timestamptz not null,
  last_at timestamptz not null,
  primary key (shared_chat_id, user_id),
  foreign key (org_id, shared_chat_id) references shared_chats (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index shared_chat_reads_org on shared_chat_reads (org_id, shared_chat_id);
create index shared_chat_reads_user on shared_chat_reads (org_id, user_id);

create table shared_chat_rules (
  org_id uuid primary key references organizations(id) on delete cascade,
  most text not null check (most in ('nobody', 'read', 'write')),
  revision integer not null default 1,
  updated_at timestamptz not null,
  updated_by uuid references users(id) on delete set null
);
create index shared_chat_rules_updated_by on shared_chat_rules (updated_by) where updated_by is not null;

do $$
declare
  t text;
begin
  foreach t in array array['shared_chats', 'shared_chat_people', 'shared_chat_entries', 'shared_chat_files', 'shared_chat_words', 'shared_chat_reads', 'shared_chat_rules'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
