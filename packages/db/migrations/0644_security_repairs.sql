-- SCN-1 (#2356): an agent repairs security findings (apps/platform-api/src/security/findings/repair.ts, docs/cloud/security-findings.md).
--
-- security_repairs: one thread that repairs one finding or many of one repository. thread_id: the thread (cowork_threads); null when that one was deleted.
-- branch: the branch that it starts from, into which its pull request goes. pr_number, pr_url: its pull request, once there is one.
-- ended_at, ended_why: merged: the pull request went into the branch; closed: somebody closed it; no_change: the thread ended without one.
-- security_repair_findings: which findings it repairs.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and
-- indexes starting with org_id. Expand only: new tables.
create table security_repairs (
  org_id uuid not null,
  id uuid not null,
  repository_id uuid not null,
  thread_id uuid,
  branch text not null check (char_length(branch) between 1 and 255),
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  pr_number integer check (pr_number >= 1),
  pr_url text check (char_length(pr_url) between 1 and 2048),
  ended_at timestamptz,
  ended_why text check (ended_why in ('merged', 'closed', 'no_change')),
  primary key (org_id, id),
  check ((ended_at is null) = (ended_why is null)),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete set null (thread_id)
);
create unique index security_repairs_thread on security_repairs (org_id, thread_id) where thread_id is not null;
create index security_repairs_pull_request on security_repairs (org_id, repository_id, pr_number) where pr_number is not null;
create index security_repairs_open on security_repairs (org_id, asked_at) where ended_at is null;
create index security_repairs_asked_by on security_repairs (asked_by) where asked_by is not null;
alter table security_repairs enable row level security;
alter table security_repairs force row level security;
create policy org_isolation on security_repairs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_repairs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_repairs as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_repairs as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_repair_findings (
  org_id uuid not null,
  repair_id uuid not null,
  finding_id uuid not null,
  primary key (org_id, repair_id, finding_id),
  foreign key (org_id, repair_id) references security_repairs (org_id, id) on delete cascade,
  foreign key (org_id, finding_id) references security_findings (org_id, id) on delete cascade
);
create index security_repair_findings_finding on security_repair_findings (org_id, finding_id);
alter table security_repair_findings enable row level security;
alter table security_repair_findings force row level security;
create policy org_isolation on security_repair_findings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_repair_findings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_repair_findings as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_repair_findings as restrictive for select to nexgile_app using ((select public.guest_open()));
