-- MAP-4 (#1938): how one feature works inside, as one lasting design document for each feature
-- (apps/platform-api/src/specs/feature-designs, docs/specs/features.md#how-a-feature-works-inside).
--
-- spec_documents: a system design document may be about one feature (`design_scope` = 'feature'). design_feature_id: which one, the
-- feature's document; set to null when that is purged, and the design stays. A feature has one live design: the unique index of 0484
-- decides between two people who make it at the same moment. The new check allows every row the old one did.
--
-- spec_design_updates: what a finish of a spec did to a design document: that of a feature it changes, or of a part or piece of the
-- system that its own design names. As on `spec_feature_links` (0119): finish (which finish of the spec), state (`queued`: its job is
-- queued; `started`: the agent job `job_id` was made, its status says the rest; `not_updated`: none ran, `reason` says why) and at. A
-- design that is written for the first time has a row for each finished spec it was written from. job_id has no foreign key: job rows go
-- after a time and the row keeps saying that the design was updated. A row goes with its spec and with its document.
--
-- area_tree (SGN-7): the design of a feature belongs to every part of a project that the feature belongs to, as the designs of its
-- specs do. As in 0293, with the last read.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies.
-- area_limit (SGN-7) and private_area (KNW-3) as spec_feature_links has them. Expand only: the release before this one never writes the
-- scope and does not read the column or the table.
alter table spec_documents drop constraint if exists spec_documents_design_scope_check;
alter table spec_documents add constraint spec_documents_design_scope_check check (design_scope in ('overview', 'service', 'module', 'decision', 'category', 'feature')) not valid;
alter table spec_documents validate constraint spec_documents_design_scope_check;
alter table spec_documents add column design_feature_id uuid;
alter table spec_documents add constraint spec_documents_design_feature_fkey
  foreign key (org_id, design_feature_id) references spec_documents (org_id, id) on delete set null (design_feature_id) not valid;
alter table spec_documents validate constraint spec_documents_design_feature_fkey;
alter table spec_documents add constraint spec_documents_design_feature_check check (design_feature_id is null or (design_scope = 'feature' and design_feature_id <> id)) not valid;
alter table spec_documents validate constraint spec_documents_design_feature_check;

create table spec_design_updates (
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  document_id uuid not null,
  finish integer not null check (finish > 0),
  state text not null check (state in ('queued', 'started', 'not_updated')),
  reason text check (reason ~ '^[a-z][a-z0-9_]{0,39}$'),
  job_id uuid,
  at timestamptz not null,
  primary key (org_id, spec_id, document_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  check ((reason is not null) = (state = 'not_updated')),
  check ((job_id is not null) = (state = 'started'))
);
create index spec_design_updates_document_idx on spec_design_updates (org_id, document_id);
create index spec_design_updates_project_idx on spec_design_updates (org_id, project_id);
alter table spec_design_updates enable row level security;
alter table spec_design_updates force row level security;
create policy org_isolation on spec_design_updates
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_design_updates as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_design_updates as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_design_updates as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or (spec_id in (select public.area_specs()) and document_id in (select public.area_documents())));
create policy private_area on spec_design_updates as restrictive for select to nexgile_app
  using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()));

create or replace function area_tree(p_org uuid, p_features uuid[]) returns table (document_id uuid, project_id uuid, spec_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive parts as (
    select d.id, d.org_id, d.project_id
    from public.spec_documents d where d.org_id = p_org and d.id = any (p_features) and d.kind = 'feature' and d.deleted_at is null
    union
    select c.id, c.org_id, c.project_id
    from parts t join public.spec_documents c on c.org_id = t.org_id and c.parent_id = t.id and c.project_id = t.project_id and c.kind = 'feature' and c.deleted_at is null
  ), changed as (
    select distinct s.id, s.org_id, s.project_id
    from parts t
    join public.spec_feature_links l on l.org_id = t.org_id and l.document_id = t.id
    join public.specs s on s.org_id = l.org_id and s.id = l.spec_id and s.project_id = t.project_id and s.deleted_at is null
  )
  select t.id, t.project_id, null::uuid from parts t
  union all
  select d.id, d.project_id, d.spec_id from changed s join public.spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.deleted_at is null
  union all
  select d.id, d.project_id, null::uuid from parts t join public.spec_documents d on d.org_id = t.org_id and d.design_feature_id = t.id and d.project_id = t.project_id and d.deleted_at is null
$$;
alter policy area_limit on spec_documents
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[])
    or id in (select public.area_documents()) or spec_id in (select public.area_specs())
    or (kind = 'feature' and parent_id in (select public.area_documents())) or (design_scope = 'feature' and design_feature_id in (select public.area_documents())));
