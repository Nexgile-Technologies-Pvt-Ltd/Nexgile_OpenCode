-- EVA-2 (#2187): how bad a finding of a ready judge is in this organisation (docs/agents/judges.md#how-bad-a-finding-is, apps/platform-api/src/studio/judges/severity.ts).
--
-- studio_judge_severities: one row for each judge that comes with the program and for which somebody wrote other values than those of the program. `severity`: up to which
-- result a finding is critical, high, medium or low, such as {"critical": 2, "high": 3}. A judge that the organisation wrote has it in its own file. What a project holds stands in
-- the files of the project, so a change here changes no release: the next one of a project that is looser waits.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, a key starting with org_id.
-- Expand only: a new table.
create table studio_judge_severities (
  org_id uuid not null references organizations (id) on delete cascade,
  ready text not null check (ready ~ '^[a-z][a-z0-9-]{0,62}$'),
  severity jsonb not null check (jsonb_typeof(severity) = 'object'),
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, ready)
);
alter table studio_judge_severities enable row level security;
alter table studio_judge_severities force row level security;
create policy org_isolation on studio_judge_severities
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_judge_severities as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_judge_severities as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_judge_severities as restrictive for select to nexgile_app using ((select public.guest_open()));
