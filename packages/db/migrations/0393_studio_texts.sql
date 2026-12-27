-- #1771: the shared texts of Studio (apps/platform-api/src/studio/texts, docs/agents/shared-texts.md): what holds for the whole organisation,
-- such as how it writes to customers, kept once, and taken over by projects as a skill.
--
-- studio_texts: one text. `name` is the folder of the skill in every project and never changes. `version` is the newest one.
--
-- studio_text_versions: each text that somebody wrote. `file` is the whole `skills/<name>/SKILL.md`, byte for byte as a project gets it, and
-- `sha256` its sum: which version a project has is read from the sum of its own file. `title` and `description` are what a list shows.
-- `characters` counts the text without its head.
--
-- studio_text_uses: that a project took a text over, and up to which version it has its changes. It tells a text that was changed in the project
-- from a skill of its own that has the same name.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- indexes starting with org_id. Expand only: three new tables.
create table studio_texts (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 64),
  version integer not null check (version between 1 and 10000),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, name)
);
alter table studio_texts enable row level security;
alter table studio_texts force row level security;
create policy org_isolation on studio_texts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_texts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_texts as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_texts as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_text_versions (
  org_id uuid not null,
  text_id uuid not null,
  version integer not null check (version between 1 and 10000),
  title text not null check (length(title) between 1 and 200),
  description text not null check (length(description) between 1 and 2000),
  file text not null check (octet_length(file) <= 1048576),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  characters integer not null check (characters >= 1),
  -- what is new in it
  note text not null default '' check (length(note) <= 500),
  written_by uuid references users(id) on delete set null,
  written_at timestamptz not null,
  primary key (org_id, text_id, version),
  foreign key (org_id, text_id) references studio_texts (org_id, id) on delete cascade
);
create index studio_text_versions_sha256 on studio_text_versions (org_id, text_id, sha256);
alter table studio_text_versions enable row level security;
alter table studio_text_versions force row level security;
create policy org_isolation on studio_text_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_text_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_text_versions as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_text_versions as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_text_uses (
  org_id uuid not null,
  project_id uuid not null,
  text_id uuid not null,
  version integer not null check (version between 1 and 10000),
  at timestamptz not null default now(),
  primary key (org_id, project_id, text_id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, text_id) references studio_texts (org_id, id) on delete cascade
);
create index studio_text_uses_text on studio_text_uses (org_id, text_id);
alter table studio_text_uses enable row level security;
alter table studio_text_uses force row level security;
create policy org_isolation on studio_text_uses
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_text_uses as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_text_uses as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_text_uses as restrictive for select to nexgile_app using ((select public.guest_open()));
