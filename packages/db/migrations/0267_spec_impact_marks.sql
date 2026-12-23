-- IMP-1 (#1024): who looked at what a spec touches, and the report an approval was given with
-- (apps/platform-api/src/specs/impact/, docs/specs/impact.md).
--
-- spec_impact_marks: a person looked at an entry of a spec's impact report, or says that the entry is not affected, and
-- why. entry_key is the entry's key, the same in every report of the spec, and print a digest of what the entry was: a mark
-- counts for as long as the entry is the same. A person has one mark for an entry, beside those of other people. A mark that
-- is changed or taken back is ended and stays, so that the report of an approval shows the marks of that day.
--
-- spec_impact_approvals: the report that was the newest one when an approval was given, how many of its entries nobody had
-- marked, and why it was old then (null: it was not). Such a report is kept when a newer one is made;
-- spec_impact_reports.replaced_at says since when it is not the newest any more.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Rows go with the spec; a deleted person is set to null. Expand only.
alter table spec_impact_reports add column replaced_at timestamptz;

create table spec_impact_marks (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  entry_key text not null check (entry_key ~ '^[0-9a-f]{32}$'),
  print text not null check (length(print) <= 200),
  mark text not null check (mark in ('looked_at', 'not_affected')),
  reason text check (length(reason) between 1 and 500),
  marked_by uuid references users (id) on delete set null,
  marked_at timestamptz not null,
  ended_at timestamptz,
  check ((mark = 'not_affected') = (reason is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade
);
create unique index spec_impact_marks_person_idx on spec_impact_marks (org_id, spec_id, entry_key, marked_by) where ended_at is null;
create index spec_impact_marks_spec_idx on spec_impact_marks (org_id, spec_id, marked_at);
create index spec_impact_marks_project_idx on spec_impact_marks (org_id, project_id);
create index spec_impact_marks_marked_by_idx on spec_impact_marks (marked_by) where marked_by is not null;
alter table spec_impact_marks enable row level security;
alter table spec_impact_marks force row level security;
create policy org_isolation on spec_impact_marks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_impact_marks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_impact_marks as permissive for select to nexgile_backup using (true);

create table spec_impact_approvals (
  org_id uuid not null,
  approval_id uuid not null references spec_phase_approvals (id) on delete cascade,
  report_id uuid not null,
  open_entries integer not null check (open_entries >= 0),
  old jsonb check (jsonb_typeof(old) = 'object'),
  primary key (org_id, approval_id),
  foreign key (org_id, report_id) references spec_impact_reports (org_id, id) on delete cascade
);
create index spec_impact_approvals_report_idx on spec_impact_approvals (org_id, report_id);
create index spec_impact_approvals_approval_idx on spec_impact_approvals (approval_id);
alter table spec_impact_approvals enable row level security;
alter table spec_impact_approvals force row level security;
create policy org_isolation on spec_impact_approvals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_impact_approvals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_impact_approvals as permissive for select to nexgile_backup using (true);
