-- SGN-4.1 (#1077): programmes, several projects that build one thing (apps/platform-api/src/specs/programmes/,
-- docs/specs/programmes.md).
--
-- spec_projects.kind gains `programme`: a programme is a project of its own kind, so its documents, features, knowledge,
-- approvals, members and search are a project's, by the same code. Like a project it always has an owner.
--
-- programme_projects: which projects are in it. It gives no right on them. `publishes`: the project's own people let the
-- programme read its numbers; `published_by` who said so last. A row goes with the programme or the project (30 days
-- after either was archived); an archived one stays in the list.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: the wider check is added `not valid` and validated afterwards, as
-- 0105 does, and the code before this release never makes the new kind.
alter table spec_projects drop constraint if exists spec_projects_kind_check;
alter table spec_projects add constraint spec_projects_kind_check check (kind in ('project', 'org_knowledge', 'programme')) not valid;
alter table spec_projects validate constraint spec_projects_kind_check;

-- 0105's check, for programmes too
create or replace function spec_project_created_with_owner() returns trigger language plpgsql as $$
begin
  if new.kind in ('project', 'programme')
     and exists (select 1 from spec_projects p where p.id = new.id)
     and not exists (select 1 from spec_project_members m where m.project_id = new.id and m.role = 'owner') then
    raise exception 'a spec project needs at least one owner' using errcode = 'NX001';
  end if;
  return null;
end
$$;

create table programme_projects (
  org_id uuid not null,
  programme_id uuid not null,
  project_id uuid not null,
  publishes boolean not null default false,
  published_by uuid references users(id) on delete set null,
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (programme_id, project_id),
  check (programme_id <> project_id),
  foreign key (org_id, programme_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index programme_projects_programme_idx on programme_projects (org_id, programme_id);
create index programme_projects_project_idx on programme_projects (org_id, project_id);
create index programme_projects_published_by_idx on programme_projects (published_by) where published_by is not null;
create index programme_projects_added_by_idx on programme_projects (added_by) where added_by is not null;
alter table programme_projects enable row level security;
alter table programme_projects force row level security;
create policy org_isolation on programme_projects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on programme_projects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on programme_projects as permissive for select to nexgile_backup using (true);
