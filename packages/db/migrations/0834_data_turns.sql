-- ACR-9 (#2464): a budget for each source, over all people, chats, orders and programs (apps/platform-api/src/data-connections/turns.ts, docs/cloud/data-connections.md). Behind cloud.company_map, off:
-- while it is off nobody reads or writes the two tables, and the columns keep their defaults.
--
-- data_connections.at_once: so many questions the database gets at the same time, from every copy of the platform together. hour_minutes: so many minutes of work it may have in an hour; null: nobody
--   counts them. people_only: hours in which nothing but people may ask, {"days": [1, …], "from": "08:00", "to": "12:00", "timeZone": "Europe/Berlin"}, 1 is Monday; null: there are none.
--
-- data_questions.is_program: nobody waited for it, such as with an order by the clock. So what a source cost for a person is what that person asked.
--
-- studio_runtime_sources.at_once: so many questions each program of the Runtime asks that source at the same time, as it says itself. Null: it does not say it.
--
-- data_turns: one line for each question that waits for its turn at a source or has it, and only so long. is_program: nobody waits for it. took_at: null while it waits. seen_at: when its copy of the
--   platform last said that it is there. limit_ms: the longest that the source can go on with it after the copy is gone. id: that of the question in data_questions, or its own when somebody only
--   looks how much a question would read. across_id, part: it is for a part of a question over several sources. It goes with the connection.
--
-- data_source_load: how a source is at the moment. work: the milliseconds of work of the last hour by the minute, {"29467380": 1200, …}. away_since, tried_at: it gives no answer since then, and when
--   it was tried last. slow_since, slow_times: it answers so many times slower than it usually does. looked_at: when that was looked at last.
--
-- No row, statement or name of a source is in either of them.
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: two new tables, and five columns with a default or null.
alter table data_connections
  add column at_once smallint not null default 6 check (at_once between 1 and 50),
  add column hour_minutes integer check (hour_minutes between 1 and 3000),
  add column people_only jsonb check (jsonb_typeof(people_only) = 'object');
alter table data_questions add column is_program boolean not null default false;
alter table studio_runtime_sources add column at_once integer check (at_once between 1 and 1000);

create table data_turns (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  connection_id uuid not null,
  user_id uuid references users (id) on delete cascade,
  is_program boolean not null,
  asked_at timestamptz not null,
  took_at timestamptz,
  seen_at timestamptz not null,
  limit_ms integer not null check (limit_ms >= 0),
  across_id uuid,
  part text check (char_length(part) between 1 and 10),
  primary key (org_id, id),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade
);
create index data_turns_connection_idx on data_turns (org_id, connection_id);
create index data_turns_user_idx on data_turns (user_id) where user_id is not null;
create index data_turns_seen_idx on data_turns (seen_at);

alter table data_turns enable row level security;
alter table data_turns force row level security;
create policy org_isolation on data_turns using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on data_turns as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on data_turns as permissive for select to nexgile_backup using (true);
create policy guest_limit on data_turns as restrictive for select to nexgile_app using ((select public.guest_open()));

create table data_source_load (
  org_id uuid not null references organizations (id) on delete cascade,
  connection_id uuid not null,
  work jsonb not null default '{}' check (jsonb_typeof(work) = 'object'),
  away_since timestamptz,
  tried_at timestamptz,
  slow_since timestamptz,
  slow_times real check (slow_times > 0),
  looked_at timestamptz,
  primary key (org_id, connection_id),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade
);

alter table data_source_load enable row level security;
alter table data_source_load force row level security;
create policy org_isolation on data_source_load using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on data_source_load as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on data_source_load as permissive for select to nexgile_backup using (true);
create policy guest_limit on data_source_load as restrictive for select to nexgile_app using ((select public.guest_open()));
