-- JSY-1.2 (#1088): what the tickets of a copied Jira project become (apps/platform-api/src/trackers/mapping.ts,
-- docs/specs/jira.md): their types, statuses and resolutions, the own fields that hold acceptance criteria, estimates and
-- requirements, and the day before which an unchanged ticket is left out.
--
-- A row belongs to one copied project (`tracker_id`), or it has a `name`: then it is a set that every project of the
-- organisation can start from. A set is a copy: what changes in it later changes no project. A project without a row goes by
-- Nexgile's first proposal.
--
-- saved_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles and backup_read policies, keys starting with org_id. A row goes with its copied project, a
-- set with the organisation. Expand only: a new table.
create table tracker_mappings (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid,
  name text check (char_length(name) between 1 and 100),
  mapping jsonb not null check (jsonb_typeof(mapping) = 'object' and octet_length(mapping::text) <= 2097152),
  saved_by uuid references users (id) on delete set null,
  saved_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade,
  check ((tracker_id is null) <> (name is null))
);
create unique index tracker_mappings_tracker on tracker_mappings (org_id, tracker_id) where tracker_id is not null;
create unique index tracker_mappings_set on tracker_mappings (org_id, lower(name)) where name is not null;
alter table tracker_mappings enable row level security;
alter table tracker_mappings force row level security;
create policy org_isolation on tracker_mappings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on tracker_mappings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on tracker_mappings as permissive for select to nexgile_backup using (true);
