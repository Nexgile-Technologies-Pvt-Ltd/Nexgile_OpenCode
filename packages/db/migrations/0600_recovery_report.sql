-- WHL-5 (#2248): the report at the end of a long recovery run (docs/specs/recovery-runs.md#the-report,
-- apps/platform-api/src/specs/recovery/report.ts). The report itself is not stored: it is counted from what the run left whenever it is read.
--
-- recovery_runs.report: how the run came to its end (`early`: the reason of the pause in which somebody stopped it) and how the agent weighs its
-- lines (`order`: state, error, the agent job, what that cost). Null: a run that has not ended, or that ended before this.
--
-- recovery_report_lines: what the agent and people said of one line of a report. same_key: a digest of what the line is about, the same in the
-- report of every run of the project, so that nobody decides or weighs a thing twice. files: files of Knowledge that it rests on; whoever may
-- not open one of them does not see the line, and gets no row of it in an export. score, costs, reason: what it costs when it is wrong,
-- the most costly first, and one sentence why; weighed_by: who said so; is_moved: a person gave it its place. point_id: the open point that it
-- became, where a decision then stands; asked_at: somebody was asked with it. choice, decision, why, decided_by, decided_at: what a
-- person decided in the report of the run decided_in; of a line without an open point (not everybody may open the file it rests on) that is all there is.
-- change_job_id: the newest agent job that suggests on a page what the decision says. Null again once the job's row goes.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit policies,
-- indexes starting with org_id. Everything goes with the project. Expand only.
alter table recovery_runs add column report jsonb check (jsonb_typeof(report) = 'object' and octet_length(report::text) <= 4096);

create table recovery_report_lines (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  same_key text not null check (same_key ~ '^[0-9a-f]{64}$'),
  files uuid[] not null default '{}' check (cardinality(files) <= 500),
  score double precision check (score between 0 and 100),
  costs text[] not null default '{}' check (costs <@ array['safety', 'law', 'money', 'often']),
  reason text check (char_length(reason) between 1 and 200),
  weighed_by text check (weighed_by in ('agent', 'person')),
  is_moved boolean not null default false,
  point_id uuid,
  asked_at timestamptz,
  choice text check (choice in ('paper', 'code', 'other', 'nothing')),
  decision text check (char_length(decision) between 1 and 2000),
  why text check (char_length(why) between 1 and 2000),
  decided_by uuid references users (id) on delete set null,
  decided_in uuid,
  decided_at timestamptz,
  change_job_id uuid,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((choice is null) = (decided_at is null)),
  check (choice is not null or (decision is null and why is null and decided_in is null)),
  check (weighed_by is null or score is not null),
  unique (org_id, id),
  unique (org_id, project_id, same_key),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, point_id) references open_points (org_id, id) on delete set null (point_id),
  foreign key (org_id, decided_in) references recovery_runs (org_id, id) on delete set null (decided_in),
  foreign key (org_id, change_job_id) references agent_jobs (org_id, id) on delete set null (change_job_id)
);
create index recovery_report_lines_point_idx on recovery_report_lines (org_id, point_id) where point_id is not null;
create index recovery_report_lines_run_idx on recovery_report_lines (org_id, decided_in) where decided_in is not null;
create index recovery_report_lines_change_idx on recovery_report_lines (org_id, change_job_id) where change_job_id is not null;
create index recovery_report_lines_person_idx on recovery_report_lines (decided_by) where decided_by is not null;
alter table recovery_report_lines enable row level security;
alter table recovery_report_lines force row level security;
create policy org_isolation on recovery_report_lines
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_report_lines as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_report_lines as permissive for select to nexgile_backup using (true);
create policy area_limit on recovery_report_lines as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
