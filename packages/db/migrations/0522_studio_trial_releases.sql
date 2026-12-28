-- HST-2 (#2086): from a release to a first answer in the trial (apps/platform-api/src/studio/hosted/releases.ts, docs/agents/trial-runtime.md).
--
-- studio_trial_releases: a release that somebody sent to the trial of the organisation (0521). One row for each, however often somebody presses.
--   state: `waiting` until the machine of the trial has it active and its made-up systems answer, `active`, or `failed`. next_at, tries: when the
--   service sends it, and how often it was tried in a row. problem, said: what went wrong, and what the trial said about it.
--   active_at: since when it is active there; also with `failed`, when only a made-up system did not answer. The newest one of a package is active.
--   plan: what the release needs, as Studio says it: the names of its connections, models, roles, chats and starts (`trialOf` of @nexgile/agent-spec).
--   systems: by the name of a connection whether its made-up system answered.
-- It goes with the trial, with the release and with the project.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and project_access
-- policies, keys starting with org_id. Expand only: one new table.
create table studio_trial_releases (
  org_id uuid not null,
  trial_id uuid not null,
  release_id uuid not null,
  project_id uuid not null,
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz not null,
  state text not null default 'waiting' check (state in ('waiting', 'active', 'failed')),
  next_at timestamptz,
  tries smallint not null default 0 check (tries >= 0),
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  said text check (length(said) between 1 and 1000),
  active_at timestamptz,
  plan jsonb not null check (jsonb_typeof(plan) = 'object' and octet_length(plan::text) <= 262144),
  systems jsonb not null default '{}' check (jsonb_typeof(systems) = 'object' and octet_length(systems::text) <= 65536),
  primary key (org_id, trial_id, release_id),
  foreign key (org_id, trial_id) references studio_trials (org_id, id) on delete cascade,
  foreign key (org_id, release_id) references studio_releases (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  check ((state = 'waiting') = (next_at is not null)),
  check (state <> 'active' or (active_at is not null and problem is null)),
  check (state <> 'failed' or problem is not null)
);
create index studio_trial_releases_waiting on studio_trial_releases (org_id, trial_id, next_at) where next_at is not null;
create index studio_trial_releases_release on studio_trial_releases (org_id, release_id);
create index studio_trial_releases_project on studio_trial_releases (org_id, project_id);
create index studio_trial_releases_asked_by on studio_trial_releases (asked_by) where asked_by is not null;
alter table studio_trial_releases enable row level security;
alter table studio_trial_releases force row level security;
create policy org_isolation on studio_trial_releases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_trial_releases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_trial_releases as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_trial_releases as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_trial_releases as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));
