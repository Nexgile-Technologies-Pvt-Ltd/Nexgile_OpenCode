-- 0020_stops: what a stop does to the runs that are at work (RTM-10, #1376), on top of the table `stops` of 0001_start.

alter table stops
  add column allows_reserve boolean not null default false, -- of a model or a connection: the reserve model may answer in its place
  add constraint stops_reserve_check check (not allows_reserve or covers in ('model', 'connection')),
  -- only a run can be ended
  add constraint stops_end_check check (form = 'pause' or covers in ('run', 'agent', 'workflow', 'area', 'runtime'));

-- A place at which a run waits while a stop holds. The row goes when the run goes on there, or is over.
create table stopped_runs (
  area_id text not null,
  run_id text not null,
  step text not null,                              -- the key of the step, or of the part of it, that wants to begin
  stop_id text not null,                           -- no foreign key: one of the whole Runtime has no area to hold on to
  since timestamptz not null,
  told_at timestamptz,                             -- the run has the signal that the stop is over
  primary key (area_id, run_id, step),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);
create index stopped_runs_stop_idx on stopped_runs (stop_id);

grant select, insert, update, delete on stopped_runs to nexgile_agents;

alter table stopped_runs enable row level security;
alter table stopped_runs force row level security;
create policy one_area on stopped_runs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- An email about a stop that still holds after a day.
alter table notices drop constraint notices_about_check;
alter table notices add constraint notices_about_check check (about in ('approval', 'question', 'stop'));
alter table notices drop constraint notices_kind_check;
alter table notices add constraint notices_kind_check check (kind in ('asked', 'remind', 'stand_in', 'answered', 'nobody', 'nobody_else', 'still_stopped'));
