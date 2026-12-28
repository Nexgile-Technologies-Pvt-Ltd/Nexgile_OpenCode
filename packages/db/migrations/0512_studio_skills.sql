-- LIB-2 (#2077): the library of skills (apps/platform-api/src/studio/skills, docs/agents/skills.md). It stands on the shared texts (0393): a
-- skill is a shared text that can have files beside it, and whose versions a second person approves.
--
-- studio_texts: `version` is the newest version that projects can take, and before the first one of them the newest that waits. Who answers for
-- the skill: a person (`owner_id`) or a role (`owner_role`), and nobody when both are null. `audience`: which projects may take it, `everybody`
-- or the `projects` of studio_text_shares.
--
-- studio_text_versions: `state` is `open` for one that projects can take, `waits` until somebody has looked at it, or `refused`. `file` stays
-- the SKILL.md; the other files are in studio_text_files. `folder_sha256` is the sum over all files of the folder, and null when the text is
-- the only one, whose sum is `sha256`. `files`, `size_bytes` and `programs` count what is in the folder; null size: that of the text.
-- `notices` is what the look at the folder has found, and `source` where it came from (a zip, a commit of a repository); neither holds a text.
--
-- studio_text_files: the files of a skill beside its text, each from the version that brought it to the one that changed it or took it away
-- (`to_version`, not included; null: the newest one still has it), as studio_files does. `id` is for reading all of them a page at a time. `content` is a text, or bytes behind a mark (0495).
--
-- studio_text_shares: a project that may take a skill of the audience `projects`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and unit_access
-- policies, indexes starting with org_id. Expand only: columns with a default that reads as before, and two new tables.
alter table studio_texts
  add column owner_id uuid references users(id) on delete set null,
  add column owner_role text,
  add column audience text not null default 'everybody';
alter table studio_texts
  add constraint studio_texts_owner_check check (owner_role is null or (owner_id is null and length(owner_role) between 1 and 64)) not valid,
  add constraint studio_texts_audience_check check (audience in ('everybody', 'projects')) not valid;
alter table studio_texts validate constraint studio_texts_owner_check;
alter table studio_texts validate constraint studio_texts_audience_check;

alter table studio_text_versions
  add column state text not null default 'open',
  add column folder_sha256 text,
  add column files integer not null default 1,
  add column size_bytes bigint,
  add column programs integer not null default 0,
  add column notices jsonb not null default '[]',
  add column source jsonb,
  add column decided_by uuid references users(id) on delete set null,
  add column decided_at timestamptz,
  add column reason text not null default '';
alter table studio_text_versions
  add constraint studio_text_versions_state_check check (state in ('open', 'waits', 'refused')) not valid,
  add constraint studio_text_versions_folder_check check (folder_sha256 ~ '^[0-9a-f]{64}$' and files between 1 and 1000 and size_bytes >= 0 and programs >= 0) not valid,
  add constraint studio_text_versions_look_check check (jsonb_typeof(notices) = 'array' and octet_length(notices::text) <= 262144 and octet_length(source::text) <= 8192 and length(reason) <= 500) not valid;
alter table studio_text_versions validate constraint studio_text_versions_state_check;
alter table studio_text_versions validate constraint studio_text_versions_folder_check;
alter table studio_text_versions validate constraint studio_text_versions_look_check;

create table studio_text_files (
  id uuid not null,
  org_id uuid not null,
  text_id uuid not null,
  -- seen from the folder of the skill: scripts/days-late.py
  path text not null check (length(path) between 1 and 300),
  from_version integer not null check (from_version between 1 and 10000),
  to_version integer check (to_version > from_version),
  content text not null check (octet_length(content) <= 1048576 or (octet_length(content) <= 1400000 and content like 'data:application/octet-stream;base64,%')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes integer not null check (size_bytes between 0 and 1048576),
  primary key (org_id, text_id, path, from_version),
  unique (org_id, id),
  foreign key (org_id, text_id) references studio_texts (org_id, id) on delete cascade
);
create unique index studio_text_files_newest on studio_text_files (org_id, text_id, path) where to_version is null;

create table studio_text_shares (
  org_id uuid not null,
  text_id uuid not null,
  project_id uuid not null,
  shared_by uuid references users(id) on delete set null,
  shared_at timestamptz not null default now(),
  primary key (org_id, text_id, project_id),
  foreign key (org_id, text_id) references studio_texts (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_text_shares_project on studio_text_shares (org_id, project_id);

do $$
declare name text;
begin
  foreach name in array array['studio_text_files', 'studio_text_shares'] loop
    execute format('alter table %I enable row level security', name);
    execute format('alter table %I force row level security', name);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, name);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', name);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', name);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
    execute format('create policy unit_access on %I as restrictive for select to nexgile_app using ((select public.org_units_open()) or exists (select 1 from public.studio_texts parent where parent.org_id = %I.org_id and parent.id = %I.text_id))', name, name, name);
  end loop;
end $$;
