-- QUA-5 (#2045): an agent gets better from what went wrong in its real work (apps/platform-api/src/studio/improve, docs/agents/improve.md). A Runtime
-- puts together what went wrong, and writes and tries a change for it. Studio has the names of the groups, numbers, the change, and what people said.
--
-- studio_wrong_looks: a look at what goes wrong, an order of the kind `groups` with the same id. `area`: the one with the real work. `usd`: the most
-- that it may cost. `looked`, `cases`: how many cases somebody has looked at, of how many; null: not known yet. What came of it is the answer of the order.
--
-- studio_improvements: a change that is tried for one group, an order of the kind `improve` with the same id. `is_own`: a person wrote it. `about_encrypted`:
-- the group as it was then, and what the person wrote. `state_encrypted`: what is known until now, so that the next program of a Runtime pays for
-- nothing twice. `ended`, `verdict`: how it ended, and whether it was better, or that something is missing. Both tables go with the order after 30 days.
--
-- studio_improve_decisions: what a person said to a proposal, which stays, because what was refused must not come back, and what was taken is tried again
-- with every later change. `body_encrypted`: the group, the change, and why. `version`: the one that it became. A refusal can be taken back: its row goes.
--
-- studio_runtime_orders.kind: two more kinds of orders, `groups` and `improve`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and
-- project_access policies, keys and indexes starting with org_id. Expand only: three new tables, and a check that takes two words more.
create table studio_wrong_looks (
  org_id uuid not null,
  id uuid not null,
  project_id uuid not null,
  area text not null check (length(area) between 1 and 100),
  days smallint not null check (days between 1 and 90),
  usd numeric not null check (usd > 0),
  cost_usd numeric not null default 0 check (cost_usd >= 0),
  looked integer check (looked >= 0),
  cases integer check (cases >= 0),
  primary key (org_id, id),
  foreign key (org_id, id) references studio_runtime_orders (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_wrong_looks_project on studio_wrong_looks (org_id, project_id, id desc);
alter table studio_wrong_looks enable row level security;
alter table studio_wrong_looks force row level security;
create policy org_isolation on studio_wrong_looks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_wrong_looks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_wrong_looks as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_wrong_looks as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_wrong_looks as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_improvements (
  org_id uuid not null,
  id uuid not null,
  project_id uuid not null,
  area text not null check (length(area) between 1 and 100),
  group_id uuid not null,
  is_own boolean not null default false,
  ways smallint not null check (ways between 1 and 5),
  usd numeric not null check (usd > 0),
  cost_usd numeric not null default 0 check (cost_usd >= 0),
  ended text check (ended in ('all', 'money', 'no_way', 'no_model', 'no_cases')),
  verdict text check (verdict in ('better', 'worse', 'same', 'unknown', 'missing')),
  about_encrypted bytea not null check (octet_length(about_encrypted) <= 65536),
  state_encrypted bytea check (octet_length(state_encrypted) <= 9437184),
  primary key (org_id, id),
  check ((ended is null) = (verdict is null)),
  foreign key (org_id, id) references studio_runtime_orders (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_improvements_project on studio_improvements (org_id, project_id, group_id, id desc);
alter table studio_improvements enable row level security;
alter table studio_improvements force row level security;
create policy org_isolation on studio_improvements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_improvements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_improvements as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_improvements as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_improvements as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_improve_decisions (
  org_id uuid not null,
  id uuid not null,
  project_id uuid not null,
  improvement_id uuid not null,
  area text not null check (length(area) between 1 and 100),
  group_id uuid not null,
  decision text not null check (decision in ('taken', 'refused')),
  version integer check (version between 1 and 5000),
  body_encrypted bytea not null check (octet_length(body_encrypted) <= 65536),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, improvement_id),
  check ((decision = 'taken') = (version is not null)),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_improve_decisions_project on studio_improve_decisions (org_id, project_id, decided_at desc, id desc);
create index studio_improve_decisions_decided_by on studio_improve_decisions (decided_by) where decided_by is not null;
alter table studio_improve_decisions enable row level security;
alter table studio_improve_decisions force row level security;
create policy org_isolation on studio_improve_decisions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_improve_decisions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_improve_decisions as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_improve_decisions as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_improve_decisions as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

alter table studio_runtime_orders drop constraint studio_runtime_orders_kind_check;
alter table studio_runtime_orders add constraint studio_runtime_orders_kind_check check (kind in ('try', 'tests', 'judge', 'tables', 'simulate', 'text', 'classify', 'fields', 'groups', 'improve')) not valid;
alter table studio_runtime_orders validate constraint studio_runtime_orders_kind_check;
