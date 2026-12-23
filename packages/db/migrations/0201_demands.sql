-- SCP-1: the demands of a tender, a contract or a regulation, each with a project's answer
-- (apps/platform-api/src/specs/demands/, docs/specs/demands.md).
--
-- demand_lists: one list per source (a tender with its annexes). edition counts the versions of the source that were
-- read: 1 for the first. compared_at says when the demands of the edition were compared with the ones before it.
--
-- demand_sections: what an edition is read in, in the order of its files. The text itself is not kept here: text_hash
-- finds the section in the knowledge file again. places is how many places of it look like a demand, read_at when
-- somebody read it (read_by: the agent; a person, who took its places or said that it holds none; or `same`, because
-- the edition before had the same text). A section with fewer demands than places may have been read too fast.
--
-- demands: one row per demand, in the words of the source (body), with its number there. status `found` waits for a
-- person; `listed` counts; `declined` is no demand (kept, so that it is not found again); `dropped` is gone in a later
-- edition. pending says what the person decides: a new demand, other words or another number for the one in replaces,
-- or that a listed one is gone. change, change_edition and the previous words are what the last comparison changed.
-- number_key and text_key are what two are compared by (`@nexgile/spec-model/demands`), so that a section read twice
-- gives no doubles. sheet_row is the row of an Excel file, for the export in the customer's own file.
--
-- demand_answers: a project's side of a demand, in a table of its own because one list can serve several projects
-- (SCP-7). No row: open, without an answer. note says why it was set back to open. revision counts the changes, so that
-- two people who answer at once do not overwrite each other.
--
-- People: created_by, read_user_id, decided_by, owner_user_id and updated_by become null when the person is deleted, and
-- file_id when the file is gone. Tenant convention: org_id, row-level security enabled and forced, the org_isolation,
-- platform_roles and backup_read policies, indexes starting with org_id. Everything goes with its project and
-- organisation. Expand only.
create table demand_lists (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  name text not null check (length(name) between 1 and 200),
  kind text not null check (kind in ('tender', 'contract', 'regulation', 'other')),
  edition integer not null default 1 check (edition >= 1),
  edition_started_at timestamptz not null default now(),
  compared_at timestamptz,
  same_count integer not null default 0 check (same_count >= 0),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index demand_lists_project_idx on demand_lists (org_id, project_id, created_at);

create table demand_sections (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  list_id uuid not null,
  edition integer not null check (edition >= 1),
  position integer not null check (position >= 0),
  file_id uuid,
  file_version integer not null check (file_version >= 1),
  heading_path text[] not null default '{}' check (cardinality(heading_path) <= 20),
  title text not null default '' check (length(title) <= 1000),
  text_hash text not null check (length(text_hash) = 64),
  chars integer not null check (chars >= 0),
  places integer not null check (places >= 0),
  read_at timestamptz,
  read_by text check (read_by in ('agent', 'person', 'same')),
  read_user_id uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, list_id, edition, position),
  check ((read_at is null) = (read_by is null)),
  foreign key (org_id, list_id) references demand_lists (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete set null (file_id)
);
create index demand_sections_file_idx on demand_sections (org_id, file_id) where file_id is not null;

create table demands (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  list_id uuid not null,
  section_id uuid,
  edition integer not null check (edition >= 1),
  position integer not null check (position >= 0),
  number text check (length(number) between 1 and 60),
  number_key text not null default '' check (length(number_key) <= 200),
  body text not null check (length(body) between 1 and 4000),
  text_key text not null check (length(text_key) = 64),
  kind text not null check (kind in ('must', 'should', 'information')),
  heading_path text[] not null default '{}' check (cardinality(heading_path) <= 20),
  file_id uuid,
  file_version integer check (file_version >= 1),
  sheet_row integer check (sheet_row >= 1),
  status text not null check (status in ('found', 'listed', 'declined', 'dropped')),
  pending text check (pending in ('add', 'change', 'number', 'drop')),
  replaces uuid,
  change text check (change in ('new', 'changed', 'renumbered', 'dropped')),
  change_edition integer check (change_edition >= 2),
  previous_number text check (length(previous_number) between 1 and 60),
  previous_body text check (length(previous_body) between 1 and 4000),
  source text not null check (source in ('agent', 'person')),
  created_by uuid references users(id) on delete set null,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check ((change is null) = (change_edition is null)),
  foreign key (org_id, list_id) references demand_lists (org_id, id) on delete cascade,
  foreign key (org_id, section_id) references demand_sections (org_id, id) on delete set null (section_id),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete set null (file_id),
  foreign key (org_id, replaces) references demands (org_id, id) on delete cascade
);
create index demands_list_idx on demands (org_id, list_id, position, id);
create index demands_file_idx on demands (org_id, file_id) where file_id is not null;
create index demands_replaces_idx on demands (org_id, replaces) where replaces is not null;
-- The same words with the same number are one demand of a section.
create unique index demands_section_key_idx on demands (org_id, section_id, number_key, text_key) where section_id is not null;

create table demand_answers (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  demand_id uuid not null,
  state text not null default 'open' check (state in ('open', 'met', 'partly_met', 'refused', 'not_a_demand')),
  answer text not null default '' check (length(answer) <= 4000),
  reason text not null default '' check (length(reason) <= 1000),
  owner_user_id uuid references users(id) on delete set null,
  due_on date,
  note text check (note in ('demand_changed', 'requirement_gone')),
  note_detail text check (length(note_detail) <= 500),
  revision integer not null default 1 check (revision >= 1),
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, project_id, demand_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, demand_id) references demands (org_id, id) on delete cascade
);
create index demand_answers_demand_idx on demand_answers (org_id, demand_id);
create index demand_answers_owner_idx on demand_answers (org_id, owner_user_id) where owner_user_id is not null;

alter table demand_lists enable row level security;
alter table demand_lists force row level security;
create policy org_isolation on demand_lists
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on demand_lists as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on demand_lists as permissive for select to nexgile_backup using (true);

alter table demand_sections enable row level security;
alter table demand_sections force row level security;
create policy org_isolation on demand_sections
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on demand_sections as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on demand_sections as permissive for select to nexgile_backup using (true);

alter table demands enable row level security;
alter table demands force row level security;
create policy org_isolation on demands
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on demands as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on demands as permissive for select to nexgile_backup using (true);

alter table demand_answers enable row level security;
alter table demand_answers force row level security;
create policy org_isolation on demand_answers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on demand_answers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on demand_answers as permissive for select to nexgile_backup using (true);
