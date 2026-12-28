-- PGE-6 (#1885): what somebody has to look at on a page, said beside it (apps/platform-api/src/specs/page-alerts, docs/specs/checks.md#alerts-beside-a-page).
--
-- The alerts themselves are stored nowhere: each is read from what is there. spec_alert_answers is what people said to one.
-- user_id: whose answer it is, for whom alone it counts; null: it counts for everybody (an editor said that it is no problem), and
-- said_by is who said it. answer: `later` and `not_my_part` hide the alert until `until`; `not_a_problem` hides it until then for one
-- person, and without an end for everybody; `told` hides nothing: the person told somebody (told_name) about it.
-- causes: what the alert was about then, by the ids of its causes (at most 1,000, cause_count has their number): with a new one it is
-- shown again. ended_at: it was shown again by hand, by ended_by, or another answer took its place (ended_by null).
--
-- spec_documents.text_changed_at: when the text was last written; null for a document whose text was not written since this migration.
-- updated_at is also moved by an approval, a rename and more.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies.
-- area_limit (SGN-7) and private_area (KNW-3) as the comments of the document have them; own_only: nobody reads what others said for
-- themselves. Expand only: a new table, one nullable column.
create table spec_alert_answers (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  kind text not null check (char_length(kind) between 1 and 40),
  user_id uuid references users (id) on delete cascade,
  said_by uuid references users (id) on delete set null,
  answer text not null check (answer in ('later', 'not_my_part', 'not_a_problem', 'told')),
  causes text[] not null check (cardinality(causes) between 1 and 1000),
  cause_count integer not null check (cause_count >= 1),
  until timestamptz,
  told_name text check (char_length(told_name) <= 200),
  created_at timestamptz not null,
  ended_at timestamptz,
  ended_by uuid references users (id) on delete set null,
  check (user_id is null or said_by is null),
  check (user_id is not null or answer = 'not_a_problem'),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index spec_alert_answers_hidden_key on spec_alert_answers (org_id, document_id, kind, user_id) nulls not distinct where ended_at is null and answer <> 'told';
create unique index spec_alert_answers_told_key on spec_alert_answers (org_id, document_id, kind, user_id) where ended_at is null and answer = 'told';
create index spec_alert_answers_document_idx on spec_alert_answers (org_id, document_id, created_at desc);
create index spec_alert_answers_project_idx on spec_alert_answers (org_id, project_id);
create index spec_alert_answers_user_idx on spec_alert_answers (user_id) where user_id is not null;
create index spec_alert_answers_said_by_idx on spec_alert_answers (said_by) where said_by is not null;
create index spec_alert_answers_ended_by_idx on spec_alert_answers (ended_by) where ended_by is not null;

alter table spec_alert_answers enable row level security;
alter table spec_alert_answers force row level security;
create policy org_isolation on spec_alert_answers using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_alert_answers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_alert_answers as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_alert_answers as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or document_id in (select public.area_documents()));
create policy private_area on spec_alert_answers as restrictive for select to nexgile_app
  using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()));
create policy own_only on spec_alert_answers as restrictive to nexgile_app
  using (user_id is null or coalesce(current_setting('app.user_id', true), '') = '' or user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id is null or coalesce(current_setting('app.user_id', true), '') = '' or user_id = nullif(current_setting('app.user_id', true), '')::uuid);

alter table spec_documents add column text_changed_at timestamptz;
