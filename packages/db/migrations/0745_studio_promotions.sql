-- BLD-9 (#2208): one branch of a project is brought into another one (apps/platform-api/src/studio/promotions/, docs/agents/bring-into.md).
--
-- studio_promotions: what somebody brought, or wants to bring, from one branch into another. A row is never deleted while the project is there: what two
-- branches have in common is worked out from all of them, also when one of the two branches is gone. So `source_id` and `target_id` point to no table.
--   project_id: the project of the main branch. source_name, target_name: the names of the branches at that time.
--   source_version: everything up to this version of the source comes over. target_before, target_version: the version of the target that it came upon, and
--   the one that holds both; null until it is there. They are the same when somebody merged a pull request that changed nothing any more.
--   way: `direct`, or `pull_request` at the host of the repository.
--   state: `asked` waits for somebody who says yes; `open` is a pull request that nobody has merged yet; `done`; `closed`: the host closed it without
--   merging; `withdrawn`: a person took it back before.
--   decisions: for each place that both branches changed, whose words stand there now: the file, the place in it, a digest of what both said, and `theirs`
--   (the target) or `mine`. It has no words of the package. deciders: the people who decided about them.
--   changed_count: the files of the target that are different after it. approved_before: the entries of the business map that it changed and that were approved
--   in the target until then, each with the digest of its words. Whoever brings it back gets them approved as they were.
--   request: the pull request: its number, its address, its branch and commits, what is wrong with it, and earlier ones that are still to be closed. Null for `direct`.
--   undone_version, undone_by, undone_at: the version of the target that brought it back. What others changed since then stayed.
--   lease_id, lease_until: the job that works on the pull request now, and until when nobody else does. looked_at: when one asked the host last.
--
-- studio_promotion_answers: who said yes or no to one that waits. An answer counts only for what it was given for: when the source or a decision changes, they go.
--
-- studio_branches has four more columns: how far a branch is ahead of the main one and behind it was counted anew when something was brought into one of the
-- two. `counted_own`, `counted_main`: the versions of both at that time; `ahead_then`, `behind_then`: how far it was. What came later is added.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and project_access policies.
-- Expand only: two tables, and columns without a value.
create table studio_promotions (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  project_id uuid not null,
  source_id uuid not null,
  source_name text not null check (octet_length(source_name) between 1 and 244),
  source_version integer not null check (source_version >= 1),
  target_id uuid not null,
  target_name text not null check (octet_length(target_name) between 1 and 244),
  target_before integer check (target_before >= 1),
  target_version integer check (target_version >= target_before),
  way text not null check (way in ('direct', 'pull_request')),
  state text not null check (state in ('asked', 'open', 'done', 'closed', 'withdrawn')),
  message text not null default '' check (char_length(message) <= 500),
  decisions jsonb not null default '[]' check (jsonb_typeof(decisions) = 'array' and octet_length(decisions::text) <= 4194304),
  deciders uuid[] not null default '{}',
  changed_count integer check (changed_count >= 0),
  approved_before jsonb not null default '[]' check (jsonb_typeof(approved_before) = 'array'),
  request jsonb check (jsonb_typeof(request) = 'object'),
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz not null,
  ended_by uuid references users(id) on delete set null,
  ended_at timestamptz,
  undone_version integer check (undone_version > target_version),
  undone_by uuid references users(id) on delete set null,
  undone_at timestamptz,
  lease_id uuid,
  lease_until timestamptz,
  looked_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  check (source_id <> target_id),
  check ((state = 'done') = (target_version is not null)),
  check ((state in ('asked', 'open')) = (ended_at is null)),
  check ((undone_version is null) = (undone_at is null))
);
create index studio_promotions_project_idx on studio_promotions (org_id, project_id, asked_at desc, id desc);
create unique index studio_promotions_waits_idx on studio_promotions (org_id, source_id, target_id) where state in ('asked', 'open');
create index studio_promotions_open_idx on studio_promotions (org_id, target_id) where state = 'open';
create index studio_promotions_asked_by_idx on studio_promotions (asked_by) where asked_by is not null;
create index studio_promotions_ended_by_idx on studio_promotions (ended_by) where ended_by is not null;
create index studio_promotions_undone_by_idx on studio_promotions (undone_by) where undone_by is not null;

create table studio_promotion_answers (
  org_id uuid not null references organizations(id) on delete cascade,
  promotion_id uuid not null,
  project_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  said text not null check (said in ('yes', 'no')),
  note text not null default '' check (char_length(note) <= 500),
  at timestamptz not null,
  primary key (org_id, promotion_id, user_id),
  foreign key (org_id, promotion_id) references studio_promotions (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_promotion_answers_project_idx on studio_promotion_answers (org_id, project_id);
create index studio_promotion_answers_user_idx on studio_promotion_answers (user_id);

alter table studio_branches add column counted_own integer check (counted_own >= 0);
alter table studio_branches add column counted_main integer check (counted_main >= 0);
alter table studio_branches add column ahead_then integer check (ahead_then >= 0);
alter table studio_branches add column behind_then integer check (behind_then >= 0);

alter table studio_promotions enable row level security;
alter table studio_promotions force row level security;
create policy org_isolation on studio_promotions using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_promotions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_promotions as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_promotions as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_promotions as restrictive for select to nexgile_app using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

alter table studio_promotion_answers enable row level security;
alter table studio_promotion_answers force row level security;
create policy org_isolation on studio_promotion_answers using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_promotion_answers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_promotion_answers as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_promotion_answers as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_promotion_answers as restrictive for select to nexgile_app using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));
