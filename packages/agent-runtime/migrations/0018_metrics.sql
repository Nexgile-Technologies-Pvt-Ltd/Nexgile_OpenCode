-- 0018_metrics: the numbers that go to the customer's own system (CNS-5, #1435).
--
-- They are counted in the transaction that deletes the note of an event, so each event counts once, also when a program stops in the
-- middle, and a restart does not begin at 0 again. The labels are names of the package and codes, so there are few rows.

create table event_counts (
  area_id text not null references areas (id),
  name text not null,
  labels jsonb not null,
  value double precision not null,                 -- the sum; for a duration in seconds
  times bigint not null default 0,                 -- how many there were
  buckets bigint[],                                -- for a duration: how many were in each range
  primary key (area_id, name, labels)
);

grant select, insert, update on event_counts to nexgile_agents;

alter table event_counts enable row level security;
alter table event_counts force row level security;
create policy one_area on event_counts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
