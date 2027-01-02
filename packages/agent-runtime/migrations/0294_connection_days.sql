-- 0294_connection_days: how many calls each system of a connection got on each day (#2215). The calls that a system takes in a day are there for the whole company, so
-- a connection can say how many of them the Runtime takes, and its page shows how many it has taken. docs/agents/connections.md#the-calls-of-a-day

create table connection_days (
  area_id text not null references areas (id),
  connection text not null,
  day date not null,                               -- on the clock of the area
  calls bigint not null default 0 check (calls >= 0),
  said_used bigint,                                -- what the system said last about the calls of everybody in the company: so many …
  said_all bigint,                                 -- … of so many
  said_at timestamptz,
  primary key (area_id, connection, day),
  check ((said_used is null) = (said_at is null) and (said_all is null) = (said_at is null))
);

create table connection_day_uses (
  area_id text not null references areas (id),
  connection text not null,
  day date not null,
  package text not null default '',                -- of the run that asked. Empty: no run did
  workflow text not null default '',
  calls bigint not null check (calls > 0),
  primary key (area_id, connection, day, package, workflow)
);

grant select, insert, update, delete on connection_days, connection_day_uses to nexgile_agents;

alter table connection_days enable row level security;
alter table connection_days force row level security;
create policy one_area on connection_days
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

alter table connection_day_uses enable row level security;
alter table connection_day_uses force row level security;
create policy one_area on connection_day_uses
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
