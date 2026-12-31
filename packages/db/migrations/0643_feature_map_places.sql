-- DGN-4 (#2259): where a feature lives on the map of the system, as far as a person said it (docs/specs/design-documents.md,
-- "The features on the map"). What the lines of code and the designs say is worked out when the map is read and is never stored; here
-- stands only what somebody said, so that it stays when the code moves or a run writes the map again.
--
-- One row at most for each feature. `lives`: the boxes where somebody put it; `not_here`: the ones where its code or its design has it and
-- somebody said that it does not live there. Each is `[{id, name, component, code: [{repository, path}]}]`: a box of the map is no row of a table, so it
-- is known again by the id of its document or of its name, then by its name, then by the place of its code. `version` goes up with each
-- word, so that of two people the second is told. A row with two empty lists: what was said was taken back.
--
-- Expand only: a new table.
create table feature_map_places (
  document_id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  lives jsonb not null default '[]'::jsonb check (jsonb_typeof(lives) = 'array' and jsonb_array_length(lives) <= 100),
  not_here jsonb not null default '[]'::jsonb check (jsonb_typeof(not_here) = 'array' and jsonb_array_length(not_here) <= 100),
  version integer not null default 1 check (version > 0),
  said_by uuid references users(id) on delete set null,
  said_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index feature_map_places_project_idx on feature_map_places (org_id, project_id);
create index feature_map_places_document_idx on feature_map_places (org_id, document_id);
create index feature_map_places_said_by_idx on feature_map_places (said_by) where said_by is not null;
alter table feature_map_places enable row level security;
alter table feature_map_places force row level security;
create policy org_isolation on feature_map_places
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_map_places as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_map_places as permissive for select to nexgile_backup using (true);
create policy area_limit on feature_map_places as restrictive for select to nexgile_app
  using ((select public.area_open()) or document_id in (select public.area_documents()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
