-- REG-1: the open points of a project: what is not settled, with an owner, a date and a decision
-- (apps/platform-api/src/specs/open-points/, docs/specs/open-points.md).
--
-- open_points: one row per point, OP-<number> in its project; never deleted while the project is there. `kind`:
-- `contradiction` (two sources disagree; `assumption` is REG-4's). `state`: `proposed` (named by an agent, nobody looked
-- at it yet), `open`, `decided`, `dismissed`. `chosen_side`: the side a decision follows, null for a third answer.
-- `due_soon_for`: the due date its owner was reminded of, so a reminder is sent once for each date.
--
-- open_point_sides: what each side says and where, as TRC-1's requirement_sources keep it, or a document of the project
-- (`kind` `document` with document_id). `quote`: the side's words. `dated_on`: the day a person gave for it.
-- `passage_keys`: SHA-256 of each sentence the words touch, so that the same pair of passages is proposed once.
--
-- open_point_links: a spec or a document the point concerns as a whole. A place of a document (a criterion) it concerns
-- is a requirement_sources row of the kind `open_point`, so it follows the text as every source does; the decision
-- takes its place there as a `statement`.
--
-- open_point_events: what happened, never changed: who, when, the comment, the decision and its reason.
--
-- People become null when they are deleted. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles and backup_read policies, indexes starting with org_id. Rows go with their project.
-- Expand only.

create table open_points (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  number integer not null check (number >= 1),
  kind text not null check (kind in ('contradiction', 'assumption')),
  state text not null check (state in ('proposed', 'open', 'decided', 'confirmed', 'wrong', 'dismissed')),
  title text not null check (char_length(title) between 1 and 300),
  note text check (char_length(note) between 1 and 4000),
  owner_user_id uuid references users(id) on delete set null,
  due_on date,
  due_soon_for date,
  chosen_side uuid,
  decision text check (char_length(decision) between 1 and 2000),
  reason text check (char_length(reason) between 1 and 2000),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  source_ref jsonb check (source_ref is null or (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 2048)),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, project_id, number),
  check ((state in ('proposed', 'open')) = (decided_at is null)),
  check (decided_at is not null or (decision is null and reason is null and chosen_side is null)),
  check (state <> 'decided' or decision is not null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- The project's list, by state.
create index open_points_state_idx on open_points (org_id, project_id, state, number desc);
-- The worker's read across organisations: open points whose date comes.
create index open_points_due_idx on open_points (due_on) where state = 'open' and due_on is not null;
create index open_points_owner_idx on open_points (owner_user_id) where owner_user_id is not null;
create index open_points_decided_by_idx on open_points (decided_by) where decided_by is not null;
create index open_points_created_by_idx on open_points (created_by) where created_by is not null;
alter table open_points enable row level security;
alter table open_points force row level security;
create policy org_isolation on open_points
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on open_points as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on open_points as permissive for select to nexgile_backup using (true);

create table open_point_sides (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  point_id uuid not null,
  position smallint not null check (position between 1 and 6),
  kind text not null check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'document')),
  file_id uuid,
  file_version integer check (file_version >= 1),
  document_id uuid,
  ref_id uuid,
  url text check (char_length(url) between 1 and 2000),
  label text check (char_length(label) between 1 and 300),
  heading_path text[] not null default '{}' check (cardinality(heading_path) <= 12),
  quote text check (char_length(quote) between 1 and 1000),
  quote_sha256 text check (quote_sha256 ~ '^[0-9a-f]{64}$'),
  passage_keys text[] not null default '{}' check (cardinality(passage_keys) <= 200),
  dated_on date,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, point_id, position),
  check ((quote is null) = (quote_sha256 is null)),
  check (kind = 'knowledge' or (file_id is null and file_version is null)),
  check (kind = 'document' or document_id is null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, point_id) references open_points (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete set null (file_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create index open_point_sides_project_idx on open_point_sides (org_id, project_id);
create index open_point_sides_file_idx on open_point_sides (org_id, file_id) where file_id is not null;
create index open_point_sides_document_idx on open_point_sides (org_id, document_id) where document_id is not null;
alter table open_point_sides enable row level security;
alter table open_point_sides force row level security;
create policy org_isolation on open_point_sides
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on open_point_sides as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on open_point_sides as permissive for select to nexgile_backup using (true);

create table open_point_links (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  point_id uuid not null,
  spec_id uuid,
  document_id uuid,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check ((spec_id is null) <> (document_id is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, point_id) references open_points (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create unique index open_point_links_spec_idx on open_point_links (org_id, point_id, spec_id) where spec_id is not null;
create unique index open_point_links_document_idx on open_point_links (org_id, point_id, document_id) where document_id is not null;
create index open_point_links_of_spec_idx on open_point_links (org_id, spec_id) where spec_id is not null;
create index open_point_links_of_document_idx on open_point_links (org_id, document_id) where document_id is not null;
create index open_point_links_project_idx on open_point_links (org_id, project_id);
create index open_point_links_created_by_idx on open_point_links (created_by) where created_by is not null;
alter table open_point_links enable row level security;
alter table open_point_links force row level security;
create policy org_isolation on open_point_links
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on open_point_links as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on open_point_links as permissive for select to nexgile_backup using (true);

create table open_point_events (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  point_id uuid not null,
  event text not null check (event in ('created', 'accepted', 'edited', 'assigned', 'due', 'linked', 'unlinked', 'comment', 'decided', 'confirmed', 'wrong', 'dismissed', 'reopened')),
  body text check (char_length(body) between 1 and 4000),
  reason text check (char_length(reason) between 1 and 2000),
  side_id uuid,
  person_id uuid references users(id) on delete set null,
  due_on date,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'system')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, point_id) references open_points (org_id, id) on delete cascade
);
create index open_point_events_point_idx on open_point_events (org_id, point_id, created_at, id);
create index open_point_events_project_idx on open_point_events (org_id, project_id);
create index open_point_events_person_idx on open_point_events (person_id) where person_id is not null;
create index open_point_events_created_by_idx on open_point_events (created_by) where created_by is not null;
alter table open_point_events enable row level security;
alter table open_point_events force row level security;
create policy org_isolation on open_point_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on open_point_events as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on open_point_events as permissive for select to nexgile_backup using (true);

-- A requirement can rest on an open point, until it is decided. Added not valid and then validated, so that writers wait
-- for the catalogue change only.
alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'open_point')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;

-- The search finds open points (their title, note and decision).
alter table spec_search_chunks drop constraint spec_search_chunks_object_type_check;
alter table spec_search_chunks add constraint spec_search_chunks_object_type_check
  check (object_type in ('document', 'comment', 'work_item', 'test_case', 'open_point')) not valid;
alter table spec_search_chunks validate constraint spec_search_chunks_object_type_check;
alter table spec_search_chunks drop constraint spec_search_chunks_check;
alter table spec_search_chunks add constraint spec_search_chunks_check
  check ((object_type in ('work_item', 'test_case', 'open_point')) = (document_id is null)) not valid;
alter table spec_search_chunks validate constraint spec_search_chunks_check;
