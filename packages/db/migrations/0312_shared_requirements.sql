-- SGN-6 (#1080): requirements that several projects of an organisation use
-- (apps/platform-api/src/specs/shared-requirements, docs/specs/shared-requirements.md).
--
-- shared_requirements: one row for each requirement that its project (project_id) published for the others. anchor and
-- anchor_text: its place in its document now, which follows the text as a source does; anchor_gone_at: it is not there any
-- more. requirement_id, title: as of the last version. changed_at: when the last version was published, or it was withdrawn.
--
-- shared_requirement_versions: the text of each version, whole. Nothing changes a row.
--
-- requirement_source_shared: one row for each source of the kind `shared`: the version whose words a place has, in the project
-- that uses it (project_id). named: what the publishing project and the requirement were called then, for when they are gone.
-- How a place stands is not stored, it is what these say together with shared_requirements: another version than the last one
-- is one to decide, unless the place is different on purpose for that very version (different_version, different_reason);
-- after a withdrawal it is one to decide until kept_of is the withdrawal's changed_at. told_of: the changed_at that people
-- were told of. suggested_version, suggestion_id: the last version that a suggestion was prepared for, and that suggestion.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- indexes starting with org_id. area_limit (SGN-7) only on requirement_source_shared: what is published is for every project
-- of the organisation, and whether a place is one to decide must not depend on who reads it. shared_requirement_places()
-- counts the places of use for the publishing project, also those in projects the person sees a part of only or nothing.
-- Expand only: three new tables, one more value of a check.
create table shared_requirements (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid,
  anchor text not null check (char_length(anchor) between 1 and 200),
  anchor_text text not null check (char_length(anchor_text) <= 1000),
  anchor_gone_at timestamptz,
  requirement_id text not null check (char_length(requirement_id) between 1 and 200),
  title text not null check (char_length(title) <= 1000),
  version integer not null check (version > 0),
  changed_at timestamptz not null,
  withdrawn_at timestamptz,
  withdrawn_by uuid references users (id) on delete set null,
  withdrawn_note text check (char_length(withdrawn_note) between 1 and 500),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check (withdrawn_at is not null or withdrawn_note is null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create index shared_requirements_project_idx on shared_requirements (org_id, project_id, id);
create index shared_requirements_document_idx on shared_requirements (org_id, document_id) where document_id is not null;
create index shared_requirements_withdrawn_by_idx on shared_requirements (withdrawn_by) where withdrawn_by is not null;
alter table shared_requirements enable row level security;
alter table shared_requirements force row level security;
create policy org_isolation on shared_requirements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on shared_requirements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on shared_requirements as permissive for select to nexgile_backup using (true);

create table shared_requirement_versions (
  shared_id uuid not null,
  version integer not null check (version > 0),
  org_id uuid not null,
  project_id uuid not null,
  requirement_id text not null check (char_length(requirement_id) between 1 and 200),
  title text not null check (char_length(title) <= 1000),
  level smallint not null check (level between 1 and 6),
  markdown text not null check (char_length(markdown) between 1 and 20001),
  note text check (char_length(note) between 1 and 500),
  published_by uuid references users (id) on delete set null,
  published_at timestamptz not null,
  primary key (shared_id, version),
  foreign key (org_id, shared_id) references shared_requirements (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index shared_requirement_versions_newest_idx on shared_requirement_versions (org_id, shared_id, version desc);
create index shared_requirement_versions_project_idx on shared_requirement_versions (org_id, project_id);
create index shared_requirement_versions_published_by_idx on shared_requirement_versions (published_by) where published_by is not null;
alter table shared_requirement_versions enable row level security;
alter table shared_requirement_versions force row level security;
create policy org_isolation on shared_requirement_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on shared_requirement_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on shared_requirement_versions as permissive for select to nexgile_backup using (true);

create table requirement_source_shared (
  source_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  shared_id uuid,
  version integer not null check (version > 0),
  named jsonb not null check (jsonb_typeof(named) = 'object'),
  different_version integer check (different_version > 0),
  different_reason text check (char_length(different_reason) between 1 and 500),
  different_by uuid references users (id) on delete set null,
  different_at timestamptz,
  kept_of timestamptz,
  told_of timestamptz,
  suggested_version integer check (suggested_version > 0),
  suggestion_id uuid,
  check ((different_version is null) = (different_reason is null) and (different_version is null) = (different_at is null)),
  foreign key (org_id, source_id) references requirement_sources (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, shared_id) references shared_requirements (org_id, id) on delete set null (shared_id)
);
create index requirement_source_shared_source_idx on requirement_source_shared (org_id, source_id);
create index requirement_source_shared_shared_idx on requirement_source_shared (org_id, shared_id) where shared_id is not null;
create index requirement_source_shared_project_idx on requirement_source_shared (org_id, project_id);
create index requirement_source_shared_different_by_idx on requirement_source_shared (different_by) where different_by is not null;
alter table requirement_source_shared enable row level security;
alter table requirement_source_shared force row level security;
create policy org_isolation on requirement_source_shared
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_source_shared as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_source_shared as permissive for select to nexgile_backup using (true);
create policy area_limit on requirement_source_shared as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

-- The places that use these requirements now: in live documents of live projects, not those that wait with a suggestion.
create function shared_requirement_places(p_shared uuid[]) returns table (shared_id uuid, source_id uuid, project_id uuid, state text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select s.shared_id, s.source_id, s.project_id,
    case when q.withdrawn_at is not null then case when s.kept_of = q.changed_at then 'kept' else 'withdrawn' end
      when s.different_version = q.version then 'different' when s.version >= q.version then 'same' else 'changed' end
  from public.requirement_source_shared s
  join public.shared_requirements q on q.org_id = s.org_id and q.id = s.shared_id
  join public.requirement_sources r on r.org_id = s.org_id and r.id = s.source_id and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
  join public.spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
  join public.spec_projects p on p.org_id = d.org_id and p.id = d.project_id and p.archived_at is null
  left join public.specs c on c.org_id = d.org_id and c.id = d.spec_id
  where s.org_id = public.limited_list_org() and s.shared_id = any (p_shared) and (d.spec_id is null or c.deleted_at is null)
$$;
revoke all on function shared_requirement_places(uuid[]) from public;
grant execute on function shared_requirement_places(uuid[]) to nexgile_app;

-- What two uses of the same version have in common is kept as their `quote_sha256`, without a quote.
alter table requirement_sources drop constraint requirement_sources_quote_sha256_with_quote;
alter table requirement_sources add constraint requirement_sources_quote_sha256_with_quote
  check (kind in ('code', 'config_row', 'shared') or (quote is null) = (quote_sha256 is null)) not valid;
alter table requirement_sources validate constraint requirement_sources_quote_sha256_with_quote;

alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'open_point', 'conclusion', 'frame', 'change', 'ticket', 'config_row', 'measurement', 'shared')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;
