-- OLD-7 (#1952): what an old system does, published as pages, Excel, PDF and JSON
-- (apps/platform-api/src/specs/old-system-files, docs/specs/publish-old-system.md).
--
-- old_system_publications: one publishing. rules: every rule, only what people confirmed, or only what differs from the handbook. areas: the
-- features that were chosen; null: all. is_whole: nothing was closed to whoever asked; otherwise it is compared only with others of the same
-- person. document_ids and file_ids: the features and the handbook files whose words are in it: whoever may not open all of them gets no file.
-- check_number: SHA-256 of the content. made_at: when this content was published first; it stands in the files, so that the same content gives
-- the same files. holds: how much is in it. changes: how many rules are different from the publishing before with the same choice, and which
-- ones (ids only). snapshot: of each rule its id and signs of its words and state, for the next comparison; only the newest one keeps it.
--
-- old_system_publication_files: its files, gone after 30 days. sha256: of the file.
--
-- old_systems.names_in_files: whether files name the people who confirmed, graded and decided; otherwise they say "Expert 1".
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project and the system; people are set to null. Expand only.
alter table old_systems add column names_in_files boolean not null default false;

create table old_system_publications (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  system_id uuid not null,
  number integer not null check (number >= 1),
  rules text not null check (rules in ('all', 'confirmed', 'differs')),
  areas uuid[] check (cardinality(areas) between 1 and 5000),
  forms text[] not null check (cardinality(forms) between 1 and 4 and forms <@ array['pages', 'excel', 'pdf', 'json']),
  state text not null default 'waiting' check (state in ('waiting', 'working', 'ready', 'failed')),
  failure text check (failure in ('empty', 'gone', 'secret', 'too_large', 'no_font', 'failed')),
  failure_rule_id uuid,
  is_whole boolean,
  document_ids uuid[] not null default '{}',
  file_ids uuid[] not null default '{}',
  check_number text check (check_number ~ '^[0-9a-f]{64}$'),
  made_at timestamptz,
  holds jsonb check (jsonb_typeof(holds) = 'object'),
  changes jsonb check (jsonb_typeof(changes) = 'object'),
  snapshot jsonb check (jsonb_typeof(snapshot) = 'array'),
  requested_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  expires_at timestamptz not null,
  check ((state = 'failed') = (failure is not null)),
  check (state <> 'ready' or (is_whole is not null and check_number is not null and made_at is not null and holds is not null)),
  unique (org_id, id),
  unique (org_id, system_id, number),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, system_id) references old_systems (org_id, id) on delete cascade
);
create index old_system_publications_project_idx on old_system_publications (org_id, project_id);
create index old_system_publications_check_idx on old_system_publications (org_id, system_id, check_number) where check_number is not null;
create index old_system_publications_files_idx on old_system_publications using gin (file_ids);
create index old_system_publications_requested_by_idx on old_system_publications (requested_by) where requested_by is not null;
alter table old_system_publications enable row level security;
alter table old_system_publications force row level security;
create policy org_isolation on old_system_publications
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on old_system_publications as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on old_system_publications as permissive for select to nexgile_backup using (true);
create policy area_limit on old_system_publications as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table old_system_publication_files (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  publication_id uuid not null,
  form text not null check (form in ('pages', 'excel', 'pdf', 'json')),
  object_id uuid not null,
  name text not null check (char_length(name) between 1 and 255),
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, publication_id, form),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, publication_id) references old_system_publications (org_id, id) on delete cascade
);
create index old_system_publication_files_project_idx on old_system_publication_files (org_id, project_id);
create index old_system_publication_files_expires_idx on old_system_publication_files (expires_at);
alter table old_system_publication_files enable row level security;
alter table old_system_publication_files force row level security;
create policy org_isolation on old_system_publication_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on old_system_publication_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on old_system_publication_files as permissive for select to nexgile_backup using (true);
create policy area_limit on old_system_publication_files as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
