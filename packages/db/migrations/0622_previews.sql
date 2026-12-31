-- SHW-1 (#2339): preview addresses. An app that runs in a workspace gets an address of its own below the installation's preview domain, which people of
-- the organisation open after they signed in (apps/platform-api/src/modules/previews, docs/cloud/previews.md).
--
-- previews: one address. name is its first part, made up of two words and a number; a name stays taken while its row is here, and rows are kept for 30
-- days after the end. port and app_owner say which app it is: the dev server of this chat, thread or project that listens on the port. session_id is the
-- chat, when there is one: the address ends when the chat is deleted. title and command are for people: the chat's name, and how the app was started
-- (without secrets). audience: org, every member of the organisation; workspace, the people on the workspace's access list. names_visitors: the app gets
-- each visitor's name, signed, in a header. created_by keeps an address working: it ends when this person may no longer change the workspace.
--
-- preview_passes: who has it open in a browser: a code that works once for a minute, and the pass that a browser gets for it. Only their SHA-256. A pass
-- belongs to a session of the person, counts for one address, and goes with it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: two new tables.
create table previews (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null check (name ~ '^[a-z]{2,20}-[a-z]{2,20}-[0-9]{2,6}$'),
  port integer not null check (port between 1024 and 65535),
  app_owner text not null check (char_length(app_owner) between 1 and 200),
  session_id text check (char_length(session_id) between 1 and 200),
  title text check (char_length(title) between 1 and 200),
  command text check (char_length(command) between 1 and 500),
  audience text not null check (audience in ('org', 'workspace')),
  names_visitors boolean not null default false,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (end_reason in ('person', 'expired', 'chat_deleted', 'workspace_deleted', 'creator_left')),
  ended_by uuid references users(id) on delete set null,
  primary key (org_id, id),
  check (expires_at > created_at),
  check ((ended_at is null) = (end_reason is null))
);
-- A visitor names an address before its organisation is known.
create unique index previews_name on previews (name);
-- The same app is shared once.
create unique index previews_app on previews (org_id, workspace_id, port, app_owner) where ended_at is null;
create index previews_workspace on previews (workspace_id);
create index previews_chat on previews (org_id, workspace_id, session_id) where ended_at is null;
create index previews_expires on previews (expires_at) where ended_at is null;
create index previews_ended on previews (ended_at) where ended_at is not null;
create index previews_created_by on previews (created_by) where created_by is not null;
create index previews_ended_by on previews (ended_by) where ended_by is not null;
alter table previews enable row level security;
alter table previews force row level security;
create policy org_isolation on previews
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on previews as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on previews as permissive for select to nexgile_backup using (true);
create policy guest_limit on previews as restrictive for select to nexgile_app using ((select public.guest_open()));

create table preview_passes (
  org_id uuid not null,
  preview_id uuid not null,
  hash bytea not null check (octet_length(hash) = 32),
  kind text not null check (kind in ('code', 'pass')),
  user_id uuid not null references users(id) on delete cascade,
  session_id uuid not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  primary key (org_id, preview_id, hash),
  foreign key (org_id, preview_id) references previews (org_id, id) on delete cascade
);
create unique index preview_passes_hash on preview_passes (hash);
create index preview_passes_person on preview_passes (user_id, preview_id);
create index preview_passes_expires on preview_passes (expires_at);
alter table preview_passes enable row level security;
alter table preview_passes force row level security;
create policy org_isolation on preview_passes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on preview_passes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on preview_passes as permissive for select to nexgile_backup using (true);
create policy guest_limit on preview_passes as restrictive for select to nexgile_app using ((select public.guest_open()));
