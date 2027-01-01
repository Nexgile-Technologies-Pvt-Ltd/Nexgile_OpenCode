-- USE-3 (#2467): kept answers and "each Monday at 8" over the company map (docs/cloud/data-questions.md, "A page over the company map"). Behind cloud.company_map, off: while it is off nobody
-- writes such a page, and those that are there are shown to nobody and asked by no clock.
--
-- data_pages.connection_id: null for a page over the company map. Its statement and check_statement are then questions in the names of the map, and no SQL of a database.
--   source_ids: the connections that it reached when it was asked last, for whoever may ask all of them. One that is taken away stays here, so that the page does not open for more people than
--   before. kept_asked: what each of them was asked for the kept numbers, {"<connection>": ["select …"]}, without keys and values of rows: of it is the digest in kept_rules.
--   map_version_at: the moment of the version of the map with which the page was made.
--
-- data_page_changes_read: up to which version of the map a person has read, on this page, what changed in it. Only for whoever said that they did.
--
-- data_schedules.map_told_at: up to which version whoever gets the answer was told what changed, so that it is said in one message and not in each. Null: nothing was said yet.
--
-- data_schedule_runs.away_source: the name of the source that did not answer, when it came later because of it. It stays when the answer was sent.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: a column that may be null from now on, new ones with a default or null, and a new table. The release before reads pages with their connection, so it does not see those without one.
alter table data_pages
  alter column connection_id drop not null,
  add column source_ids uuid[] not null default '{}' check (cardinality(source_ids) <= 50),
  add column kept_asked jsonb check (jsonb_typeof(kept_asked) = 'object'),
  add column map_version_at timestamptz,
  add constraint data_pages_of_one_kind check ((connection_id is null) = (cardinality(source_ids) > 0));
alter table data_schedules add column map_told_at timestamptz;
alter table data_schedule_runs add column away_source text check (char_length(away_source) between 1 and 200);

create table data_page_changes_read (
  org_id uuid not null,
  page_id uuid not null,
  person_id uuid not null,
  map_version_at timestamptz not null,
  read_at timestamptz not null,
  primary key (org_id, page_id, person_id),
  foreign key (org_id, page_id) references data_pages (org_id, id) on delete cascade,
  foreign key (org_id, person_id) references memberships (org_id, user_id) on delete cascade
);
create index data_page_changes_read_person_idx on data_page_changes_read (org_id, person_id);

alter table data_page_changes_read enable row level security;
alter table data_page_changes_read force row level security;
create policy org_isolation on data_page_changes_read using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on data_page_changes_read as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on data_page_changes_read as permissive for select to nexgile_backup using (true);
create policy guest_limit on data_page_changes_read as restrictive for select to nexgile_app using ((select public.guest_open()));
