-- EVA-8 (#2193): one page for the findings of all agents, and messages about them (apps/platform-api/src/studio/improve, docs/agents/improve.md).
--
-- studio_findings: `given_to`: the person who looks after it, and `until`: the day by which it should be done. studio_finding_events: two more words of the
-- history, `given` and `note`, with `to_user`: to whom it was given.
--
-- studio_finding_choices: how a person wants to hear of findings, beside the switches of notification_preferences: once a day or once a week, at which hour of
-- which time zone, and whether of all agents that they see. `sent_on`: the last day, in that time zone, on which the message was made or nothing was new;
-- `told_until`: what happened until then stood in it; `sent_at`: when the last one went.
--
-- studio_finding_chats: a chat, or an address of the organisation's own, that hears of findings. The address is a secret of its own, so it is encrypted; `host`:
-- its host, to know it again. `unit_id`: null for projects that belong to no unit. `tells`: of what it hears. `problem`: a word for why the last message did
-- not arrive. studio_finding_sends: what goes there, with ids, numbers and names of agents and projects. `payload` is null once it is over.
--
-- studio_watch_limits: one limit of money for the looks of many agents together, `studio_agent_watches.limit_id`. studio_look_costs: what the looks and changes
-- have cost in a month that a person has begun by hand, because their orders are deleted after some weeks.
--
-- notification_rules: a way that the organisation has fixed for a type of message: it goes to whoever the type goes to, whatever they have chosen.
--
-- studio_runtime_agent_numbers: `judged`, `score_sum`: what judges said of the runs of the agent on this day. Null: the Runtime does not say it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies (project_access and
-- unit_access where a row belongs to a project or a unit), keys and indexes starting with org_id. Expand only: new tables, columns that are null, and a list of
-- words that is longer.
alter table studio_findings add column given_to uuid references users(id) on delete set null;
alter table studio_findings add column until date;
alter table studio_finding_events add column to_user uuid references users(id) on delete set null;
alter table studio_finding_events drop constraint studio_finding_events_what_check;
alter table studio_finding_events add constraint studio_finding_events_what_check
  check (what in ('opened', 'severity', 'back', 'joined', 'state', 'proposal', 'nothing_helped', 'needs', 'taken', 'refused', 'given', 'note')) not valid;
alter table studio_finding_events validate constraint studio_finding_events_what_check;

alter table studio_runtime_agent_numbers add column judged integer check (judged >= 0);
alter table studio_runtime_agent_numbers add column score_sum numeric check (score_sum >= 0);

create table studio_finding_choices (
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  every text not null check (every in ('day', 'week')),
  at_hour smallint not null check (at_hour between 0 and 23),
  time_zone text not null check (length(time_zone) between 1 and 100),
  of_all boolean not null default false,
  version integer not null default 1 check (version >= 0),
  sent_on date,
  told_until timestamptz,
  sent_at timestamptz,
  primary key (org_id, user_id)
);
create index studio_finding_choices_user on studio_finding_choices (user_id);
alter table studio_finding_choices enable row level security;
alter table studio_finding_choices force row level security;
create policy org_isolation on studio_finding_choices
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_finding_choices as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_finding_choices as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_finding_choices as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_finding_chats (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('teams', 'slack', 'webhook')),
  name text not null check (length(name) between 1 and 80),
  unit_id uuid,
  host text not null check (length(host) between 1 and 255),
  address_encrypted bytea not null check (octet_length(address_encrypted) <= 8192),
  secret_encrypted bytea check (octet_length(secret_encrypted) <= 1024),
  tells text[] not null check (cardinality(tells) between 1 and 3 and tells <@ array['critical', 'back', 'digest']),
  at_hour smallint not null check (at_hour between 0 and 23),
  time_zone text not null check (length(time_zone) between 1 and 100),
  is_on boolean not null default true,
  version integer not null default 1 check (version >= 1),
  set_by uuid references users(id) on delete set null,
  set_at timestamptz not null,
  sent_on date,
  told_until timestamptz,
  worked_at timestamptz,
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  problem_at timestamptz,
  primary key (org_id, id),
  check ((kind = 'webhook') = (secret_encrypted is not null)),
  check ((problem is null) = (problem_at is null)),
  foreign key (org_id, unit_id) references org_units (org_id, id) on delete cascade
);
create index studio_finding_chats_unit on studio_finding_chats (org_id, unit_id) where unit_id is not null;
create index studio_finding_chats_set_by on studio_finding_chats (set_by) where set_by is not null;
alter table studio_finding_chats enable row level security;
alter table studio_finding_chats force row level security;
create policy org_isolation on studio_finding_chats
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_finding_chats as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_finding_chats as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_finding_chats as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy unit_access on studio_finding_chats as restrictive for select to nexgile_app using (unit_id is null or (select public.org_units_open()) or unit_id not in (select public.org_units_shut()));

create table studio_finding_sends (
  org_id uuid not null,
  id uuid not null,
  chat_id uuid not null,
  project_id uuid,
  what text not null check (what in ('critical', 'back', 'digest')),
  dedupe_key text not null check (length(dedupe_key) between 1 and 200),
  payload jsonb check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 16384),
  made_at timestamptz not null,
  tries smallint not null default 0 check (tries >= 0),
  next_at timestamptz,
  sent_at timestamptz,
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  primary key (org_id, id),
  unique (org_id, chat_id, dedupe_key),
  check ((next_at is null) = (payload is null)),
  foreign key (org_id, chat_id) references studio_finding_chats (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_finding_sends_due on studio_finding_sends (next_at) where next_at is not null;
create index studio_finding_sends_project on studio_finding_sends (org_id, project_id) where project_id is not null;
create index studio_finding_sends_made on studio_finding_sends (made_at);
alter table studio_finding_sends enable row level security;
alter table studio_finding_sends force row level security;
create policy org_isolation on studio_finding_sends
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_finding_sends as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_finding_sends as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_finding_sends as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_finding_sends as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id is null or project_id not in (select public.studio_projects_shut()));

create table studio_watch_limits (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  month_usd numeric not null check (month_usd > 0 and month_usd <= 100000),
  version integer not null default 1 check (version >= 1),
  set_by uuid references users(id) on delete set null,
  set_at timestamptz not null,
  primary key (org_id, id)
);
create index studio_watch_limits_set_by on studio_watch_limits (set_by) where set_by is not null;
alter table studio_watch_limits enable row level security;
alter table studio_watch_limits force row level security;
create policy org_isolation on studio_watch_limits
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_watch_limits as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_watch_limits as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_watch_limits as restrictive for select to nexgile_app using ((select public.guest_open()));
alter table studio_agent_watches add column limit_id uuid;
alter table studio_agent_watches add constraint studio_agent_watches_limit_fkey
  foreign key (org_id, limit_id) references studio_watch_limits (org_id, id) on delete set null (limit_id) not valid;
alter table studio_agent_watches validate constraint studio_agent_watches_limit_fkey;

create table studio_look_costs (
  org_id uuid not null,
  project_id uuid not null,
  month date not null check (extract(day from month) = 1),
  usd numeric not null check (usd >= 0),
  primary key (org_id, project_id, month),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
alter table studio_look_costs enable row level security;
alter table studio_look_costs force row level security;
create policy org_isolation on studio_look_costs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_look_costs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_look_costs as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_look_costs as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_look_costs as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

-- What was begun by hand until now: the sums of those that are over, and the open ones are counted when they are.
insert into studio_look_costs (org_id, project_id, month, usd)
  select b.org_id, b.project_id, date_trunc('month', o.created_at at time zone 'UTC')::date, sum(b.cost_usd) from (
    select org_id, id, project_id, cost_usd from studio_wrong_looks where watch_id is null and is_counted
    union all select org_id, id, project_id, cost_usd from studio_improvements where watch_id is null and is_counted) b
  join studio_runtime_orders o on o.org_id = b.org_id and o.id = b.id and o.state not in ('waiting', 'taken') group by 1, 2, 3 having sum(b.cost_usd) > 0;
update studio_wrong_looks l set is_counted = false from studio_runtime_orders o
  where l.watch_id is null and l.is_counted and o.org_id = l.org_id and o.id = l.id and o.state in ('waiting', 'taken');
update studio_improvements i set is_counted = false from studio_runtime_orders o
  where i.watch_id is null and i.is_counted and o.org_id = i.org_id and o.id = i.id and o.state in ('waiting', 'taken');

create table notification_rules (
  org_id uuid not null references organizations(id) on delete cascade,
  type text not null check (type ~ '^[a-z_]+(\.[a-z_]+)+$' and length(type) <= 100),
  channel text not null check (channel in ('in_app', 'email')),
  set_by uuid references users(id) on delete set null,
  set_at timestamptz not null,
  primary key (org_id, type, channel)
);
create index notification_rules_set_by on notification_rules (set_by) where set_by is not null;
alter table notification_rules enable row level security;
alter table notification_rules force row level security;
create policy org_isolation on notification_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on notification_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on notification_rules as permissive for select to nexgile_backup using (true);
create policy guest_limit on notification_rules as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy member_read on notification_rules for select
  using (exists (select 1 from memberships m where m.org_id = notification_rules.org_id and m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));
