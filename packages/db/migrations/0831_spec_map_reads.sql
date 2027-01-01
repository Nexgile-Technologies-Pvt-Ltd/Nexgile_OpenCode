-- USE-5 (#2469): which entries of the company map the documents of Specs use (apps/platform-api/src/specs/map-words, docs/specs/terms.md#words-of-the-company-map).
--
-- spec_map_reads: one row for each document that a program has read for the words of the map.
--   revision: the revision of the document that was read. stamp: by what it was read: the version of the map, the terms of the project and the language. With another one of the two it is read again.
--   entries: the names of the entries whose words stand in it, each with the numbers of the requirements that name it: {"number/returns-on-time": ["1.2"]}.
--   targets: the numbers of the map that a requirement wants to be above or below something: [{"number": "returns-on-time", "is": "above", "value": 95, "unit": "%", "text": "above 95 %", "requirement": "1.2"}].
--
-- Nothing of the map is copied but the names of its entries, and no value of a number is kept: who may see an entry is asked when somebody looks. Of the document there are only the few words of
-- a target, which go with it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit policies, keys starting with org_id.
-- A row goes with its document. Expand only: a new table that the release before this one does not know.
create table spec_map_reads (
  org_id uuid not null,
  document_id uuid not null,
  project_id uuid not null,
  revision bigint not null check (revision >= 1),
  stamp text not null check (char_length(stamp) between 1 and 200),
  entries jsonb not null default '{}' check (jsonb_typeof(entries) = 'object' and octet_length(entries::text) <= 262144),
  targets jsonb not null default '[]' check (jsonb_typeof(targets) = 'array' and octet_length(targets::text) <= 262144),
  read_at timestamptz not null,
  primary key (org_id, document_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_map_reads_project_idx on spec_map_reads (org_id, project_id);

alter table spec_map_reads enable row level security;
alter table spec_map_reads force row level security;
create policy org_isolation on spec_map_reads using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_map_reads as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_map_reads as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_map_reads as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
