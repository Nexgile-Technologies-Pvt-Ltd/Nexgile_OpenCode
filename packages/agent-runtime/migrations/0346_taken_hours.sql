-- 0346_taken_hours: two customers write at the same time, and two runs give both of them ten o'clock (#2215). The calendar shows an appointment only once it stands there, so
-- each action that makes or moves one writes down here which time it takes, before it asks the calendar for it. docs/agents/appointments.md

-- One line for each calendar in which the appointment stands afterwards. Whose it is stands nowhere: `print` is a digest with a key of the Runtime that is never in the database.
create table taken_hours (
  area_id text not null,
  attempt_id text not null,
  print text not null,
  hours tstzmultirange not null,                    -- of a series, all dates of its first weeks
  at timestamptz not null,
  primary key (area_id, attempt_id, print),
  foreign key (area_id, attempt_id) references action_attempts (area_id, id) on delete cascade
);
create index taken_hours_print_idx on taken_hours (area_id, print, at);
create index taken_hours_at_idx on taken_hours (area_id, at);

grant select, insert, delete on taken_hours to nexgile_agents;

alter table taken_hours enable row level security;
alter table taken_hours force row level security;
create policy one_area on taken_hours
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
