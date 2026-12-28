-- DFT-5 (#1913): who is asked about a difference, and who is asked too when nobody answers
-- (apps/platform-api/src/drift/differences/who.ts and asked-too.ts, docs/specs/drift-checks.md#who-is-asked).
--
-- drift_differences: why its person was found. responsible_document_id, responsible_at: the document that they look after, agreed to
-- or wrote, and when; no foreign key, a document that is deleted for good leaves its id. responsible_by, responsible_words: who
-- handed it to them, with which line. waits_since: when the days of its person began: when it was found, merged, opened again,
-- asked or handed over. Null until its pull request is merged, and in the rows of the release before this one, whose days
-- begin when the job of the reminders sees them first.
--
-- drift_difference_asks: who was asked too, besides its person. why: deputy (they stand in for its person), next (the next one
-- of the rule), admin (an Owner or Admin of the project). told_at: when they got the message. A row goes when somebody else is asked,
-- when the difference is opened again, and when the person may not answer any more.
--
-- spec_projects: after how many working days the second person and the project's Admins are asked too, null when they are not;
-- and the time zone that its days and weekends are counted in, null for UTC.
--
-- Tenant convention as in 0428: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies. Expand only: nullable columns and columns with a constant default (metadata only), and a new table. The
-- release before this one neither reads nor writes them. The index of responsible_by is in the next migration.
alter table drift_differences add column responsible_document_id uuid;
alter table drift_differences add column responsible_at timestamptz;
alter table drift_differences add column responsible_by uuid;
alter table drift_differences add column responsible_words text;
alter table drift_differences add column waits_since timestamptz;
alter table drift_differences add constraint drift_differences_responsible_words_check check (char_length(responsible_words) between 1 and 1000) not valid;
alter table drift_differences validate constraint drift_differences_responsible_words_check;
alter table drift_differences add constraint drift_differences_responsible_by_fkey foreign key (responsible_by) references users (id) on delete set null not valid;
alter table drift_differences validate constraint drift_differences_responsible_by_fkey;

alter table spec_projects add column time_zone text;
alter table spec_projects add column drift_second_after_days smallint default 3;
alter table spec_projects add column drift_admins_after_days smallint default 7;
alter table spec_projects add constraint spec_projects_time_zone_check check (char_length(time_zone) between 1 and 64) not valid;
alter table spec_projects validate constraint spec_projects_time_zone_check;
alter table spec_projects add constraint spec_projects_drift_days_check check (drift_second_after_days between 1 and 30 and drift_admins_after_days between 1 and 60) not valid;
alter table spec_projects validate constraint spec_projects_drift_days_check;

create table drift_difference_asks (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  difference_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  why text not null check (why in ('deputy', 'next', 'admin')),
  asked_at timestamptz not null,
  told_at timestamptz,
  primary key (org_id, difference_id, user_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, difference_id) references drift_differences (org_id, id) on delete cascade
);
create index drift_difference_asks_project_idx on drift_difference_asks (org_id, project_id, user_id);
create index drift_difference_asks_user_idx on drift_difference_asks (user_id);

alter table drift_difference_asks enable row level security;
alter table drift_difference_asks force row level security;
create policy org_isolation on drift_difference_asks using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on drift_difference_asks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on drift_difference_asks as permissive for select to nexgile_backup using (true);
create policy area_limit on drift_difference_asks as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[])
  or difference_id in (select p.difference_id from public.drift_difference_places p where p.org_id = drift_difference_asks.org_id and p.document_id in (select public.area_documents())));
