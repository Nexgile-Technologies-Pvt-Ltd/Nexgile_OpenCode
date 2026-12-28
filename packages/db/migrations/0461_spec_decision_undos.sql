-- LIV-5 (#1897): a decision on suggestions can be undone (apps/platform-api/src/specs/decision-undos.ts,
-- docs/specs/suggestions.md#undo).
--
-- spec_decision_undos: one row for each decision of a person, on one suggestion or on many at once, with what it takes to have them wait
-- again. `suggestion_ids` are those decided and `taken_ids` the ones that an accepted one took along (outdated since). `places`: for each place
-- of the document that the decision changed, what stands there now, what stood there with the marks of the suggestions, where it is, and
-- whose it is. `sources`: the rows of requirement_sources, and of what hangs on them, that waited with the suggestions, as they were, and the
-- ids of those whose place they took (null: none waited).
--
-- Only the person who decided can undo it, for a day. The retention job (`privacy.retention`) deletes older rows: they hold text of the
-- document. A row goes with its document, and with the account of its person.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, area_limit and
-- private_area policies as those of spec_suggestions. Expand only: a new table.
create table spec_decision_undos (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  document_id uuid not null,
  decided_by uuid not null references users(id) on delete cascade,
  decision text not null check (decision in ('accept', 'reject')),
  suggestion_ids uuid[] not null check (cardinality(suggestion_ids) between 1 and 500),
  taken_ids uuid[] not null default '{}' check (cardinality(taken_ids) <= 500),
  places jsonb not null check (jsonb_typeof(places) = 'array'),
  sources jsonb check (jsonb_typeof(sources) = 'object'),
  decided_at timestamptz not null,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index spec_decision_undos_document_idx on spec_decision_undos (org_id, document_id, decided_by, decided_at);
create index spec_decision_undos_project_idx on spec_decision_undos (org_id, project_id);
create index spec_decision_undos_decided_by_idx on spec_decision_undos (decided_by);
create index spec_decision_undos_decided_at_idx on spec_decision_undos (decided_at);

alter table spec_decision_undos enable row level security;
alter table spec_decision_undos force row level security;
create policy org_isolation on spec_decision_undos using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_decision_undos as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_decision_undos as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_decision_undos as restrictive for select to nexgile_app
  using ((select public.area_open()) or not (project_id = any ((select array(select public.area_projects()))::uuid[])) or document_id in (select public.area_documents()));
create policy private_area on spec_decision_undos as restrictive for select to nexgile_app
  using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()));
