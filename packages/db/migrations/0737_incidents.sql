-- AUT-6 (#2353): an agent that looks into alarms (apps/platform-api/src/incidents, docs/cloud/alerts-and-incidents.md).
--
-- incident_agents: one that was set up. project_ids: the Specs projects whose alarms it hears; tools, severities, services, environments: only these alarms,
-- all when empty. workspace_id: where its threads work; repository_ids: the code that it reads. sources, read_commands, secrets: the sources of
-- that workspace, the commands that read, and the names of the secrets that its threads get, and nothing else. note: what it should know. tell: where it reports:
-- to nobody, to the address of a webhook (tell_address, encrypted with the key of the organisation and bound to this row; tell_host: what is shown
-- of it) or to a channel that the organisation's chat program is in (room_id). may_repair: whether it may prepare a repair as a pull request. per_day: how many
-- incidents it looks into within 24 hours. time_zone: the one of the times that it writes. acts_for: the person whose rights its threads
-- have. problem: why it could not begin the last time. on_since: alarms from before that moment are not its own.
-- incidents: what it looks into, or did not (why). is_storm: many different alarms at once, together. service, environment: of its first alarm.
-- began_at: when the first of its alarms began; over_at: when the last one was over. round: how many threads were begun for it.
-- report: what the thread found out, and reports how often it said so. says, said_at: how often the thread was told of
-- something new, and when last. repair_*: the thread that prepares the repair, and its pull request. draft: the report afterwards that
-- people write.
-- incident_alarms: its alarms. An item of the feedback belongs to one incident at a time (is_current): one that comes back days later goes to
--   another. seen_*: how it stood when it was looked at last.
-- incident_events: what happened, for the time line. is_news: the thread was not told of it yet.
-- incident_messages: what is told, n of its kind. content: the words and links, without secrets and without data about people.
-- cowork_threads.alarm_rules: of a thread that began because of an alarm: whether it only looks, and the names and commands above.
-- cowork_threads.incident_report: what it found out, as its runner says.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and
-- indexes starting with org_id. Expand only: new tables and new columns.
create table incident_agents (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  is_on boolean not null default true,
  on_since timestamptz not null,
  project_ids uuid[] not null check (cardinality(project_ids) between 1 and 20),
  tools text[] not null default '{}' check (cardinality(tools) <= 10),
  severities text[] not null default '{}' check (cardinality(severities) <= 20),
  services text[] not null default '{}' check (cardinality(services) <= 50),
  environments text[] not null default '{}' check (cardinality(environments) <= 20),
  workspace_id uuid references workspaces (id) on delete set null,
  repository_ids uuid[] not null check (cardinality(repository_ids) between 1 and 5),
  sources text[] not null default '{}' check (cardinality(sources) <= 20),
  read_commands text[] not null default '{}' check (cardinality(read_commands) <= 5),
  secrets text[] not null default '{}' check (cardinality(secrets) <= 20),
  note text check (char_length(note) between 1 and 2000),
  tell text not null default 'nobody' check (tell in ('nobody', 'webhook', 'channel')),
  tell_address bytea,
  tell_host text check (char_length(tell_host) between 1 and 255),
  room_id uuid,
  may_repair boolean not null default false,
  budget_usd numeric(10, 2) not null check (budget_usd > 0),
  per_day integer not null check (per_day between 1 and 200),
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  acts_for uuid references users (id) on delete set null,
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  problem_at timestamptz,
  version integer not null default 1 check (version >= 1),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  check ((problem is null) = (problem_at is null)),
  check ((tell = 'webhook') = (tell_address is not null and tell_host is not null)),
  foreign key (org_id, room_id) references cowork_chat_rooms (org_id, id) on delete set null (room_id)
);
create unique index incident_agents_name on incident_agents (org_id, lower(name));
create index incident_agents_workspace on incident_agents (workspace_id) where workspace_id is not null;
create index incident_agents_room on incident_agents (org_id, room_id) where room_id is not null;
create index incident_agents_acts_for on incident_agents (acts_for) where acts_for is not null;
create index incident_agents_created_by on incident_agents (created_by) where created_by is not null;
alter table incident_agents enable row level security;
alter table incident_agents force row level security;
create policy org_isolation on incident_agents
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on incident_agents as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on incident_agents as permissive for select to nexgile_backup using (true);
create policy guest_limit on incident_agents as restrictive for select to nexgile_app using ((select public.guest_open()));

create table incidents (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  number integer not null check (number >= 1),
  agent_id uuid,
  project_id uuid not null,
  title text not null check (char_length(title) between 1 and 200),
  service text check (char_length(service) between 1 and 200),
  environment text check (char_length(environment) between 1 and 200),
  severity text check (char_length(severity) between 1 and 40),
  tool text not null check (tool ~ '^[a-z]{1,20}$'),
  is_storm boolean not null default false,
  repository_ids uuid[] not null default '{}' check (cardinality(repository_ids) <= 5),
  state text not null check (state in ('waiting', 'looking', 'needs_you', 'reported', 'not_looked', 'failed')),
  why text check (why ~ '^[a-z][a-z_]{0,59}$'),
  began_at timestamptz not null,
  first_alarm_at timestamptz not null,
  last_alarm_at timestamptz not null,
  over_at timestamptz,
  round integer not null default 0 check (round >= 0),
  begun_at timestamptz,
  thread_id uuid,
  report jsonb check (jsonb_typeof(report) = 'object' and octet_length(report::text) <= 32768),
  report_at timestamptz,
  reports integer not null default 0 check (reports >= 0),
  says integer not null default 0 check (says >= 0),
  said_at timestamptz,
  repair_state text check (repair_state in ('asked', 'working', 'needs_you', 'ready', 'merged', 'closed', 'no_change', 'failed')),
  repair_why text check (repair_why ~ '^[a-z][a-z_]{0,59}$'),
  repair_round integer not null default 0 check (repair_round >= 0),
  repair_thread_id uuid,
  repair_by uuid references users (id) on delete set null,
  repair_number integer check (repair_number > 0),
  repair_url text check (char_length(repair_url) between 1 and 2000),
  draft text check (char_length(draft) <= 60000),
  draft_version integer not null default 0 check (draft_version >= 0),
  draft_at timestamptz,
  draft_by uuid references users (id) on delete set null,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, number),
  check ((report is null) = (report_at is null)),
  check ((repair_number is null) = (repair_url is null)),
  foreign key (org_id, agent_id) references incident_agents (org_id, id) on delete set null (agent_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete set null (thread_id),
  foreign key (org_id, repair_thread_id) references cowork_threads (org_id, id) on delete set null (repair_thread_id)
);
create index incidents_project on incidents (org_id, project_id, last_alarm_at desc);
create index incidents_agent on incidents (org_id, agent_id, created_at desc) where agent_id is not null;
create unique index incidents_thread on incidents (org_id, thread_id) where thread_id is not null;
create unique index incidents_repair_thread on incidents (org_id, repair_thread_id) where repair_thread_id is not null;
create index incidents_repair_by on incidents (repair_by) where repair_by is not null;
create index incidents_draft_by on incidents (draft_by) where draft_by is not null;
create index incidents_changed on incidents (org_id, changed_at);
alter table incidents enable row level security;
alter table incidents force row level security;
create policy org_isolation on incidents
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on incidents as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on incidents as permissive for select to nexgile_backup using (true);
create policy guest_limit on incidents as restrictive for select to nexgile_app using ((select public.guest_open()));

create table incident_alarms (
  org_id uuid not null,
  item_id uuid not null,
  incident_id uuid not null,
  added_at timestamptz not null,
  seen_times integer not null check (seen_times >= 1),
  seen_state text not null check (seen_state in ('firing', 'resolved')),
  seen_began_at timestamptz not null,
  is_current boolean not null default true,
  primary key (org_id, incident_id, item_id),
  foreign key (org_id, item_id) references feedback_items (org_id, id) on delete cascade,
  foreign key (org_id, incident_id) references incidents (org_id, id) on delete cascade
);
create unique index incident_alarms_item on incident_alarms (org_id, item_id) where is_current;
create index incident_alarms_items on incident_alarms (org_id, item_id);
alter table incident_alarms enable row level security;
alter table incident_alarms force row level security;
create policy org_isolation on incident_alarms
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on incident_alarms as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on incident_alarms as permissive for select to nexgile_backup using (true);
create policy guest_limit on incident_alarms as restrictive for select to nexgile_app using ((select public.guest_open()));

create table incident_events (
  org_id uuid not null,
  id uuid not null,
  incident_id uuid not null,
  at timestamptz not null,
  kind text not null check (kind ~ '^[a-z][a-z_]{0,39}$'),
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 8000),
  is_news boolean not null default false,
  by_user uuid references users (id) on delete set null,
  primary key (org_id, id),
  foreign key (org_id, incident_id) references incidents (org_id, id) on delete cascade
);
create index incident_events_incident on incident_events (org_id, incident_id, at, id);
create index incident_events_news on incident_events (org_id, incident_id) where is_news;
create index incident_events_by_user on incident_events (by_user) where by_user is not null;
alter table incident_events enable row level security;
alter table incident_events force row level security;
create policy org_isolation on incident_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on incident_events as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on incident_events as permissive for select to nexgile_backup using (true);
create policy guest_limit on incident_events as restrictive for select to nexgile_app using ((select public.guest_open()));

create table incident_messages (
  org_id uuid not null,
  id uuid not null,
  incident_id uuid not null,
  kind text not null check (kind ~ '^[a-z][a-z_]{0,39}$'),
  n integer not null check (n >= 1),
  place text not null check (char_length(place) between 1 and 300),
  content jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 16000),
  state text not null default 'waiting' check (state in ('waiting', 'sent', 'failed')),
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  tries integer not null default 0 check (tries >= 0),
  wanted_at timestamptz not null,
  sent_at timestamptz,
  primary key (org_id, id),
  unique (org_id, incident_id, kind, n),
  foreign key (org_id, incident_id) references incidents (org_id, id) on delete cascade
);
alter table incident_messages enable row level security;
alter table incident_messages force row level security;
create policy org_isolation on incident_messages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on incident_messages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on incident_messages as permissive for select to nexgile_backup using (true);
create policy guest_limit on incident_messages as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table cowork_threads
  add column alarm_rules jsonb check (jsonb_typeof(alarm_rules) = 'object' and octet_length(alarm_rules::text) <= 16384),
  add column incident_report jsonb check (jsonb_typeof(incident_report) = 'object' and octet_length(incident_report::text) <= 32768);
