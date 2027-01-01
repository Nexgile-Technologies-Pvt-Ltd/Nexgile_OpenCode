-- 0276_heard_events: which steps have heard an event that its sender has a name for (#2215, END-5). When no answer came, the sender sends the same event
-- again, and the run has gone on meanwhile: the step that waits for the next event of this kind must not take it for that. docs/agents/starts.md
create table heard_events (
  area_id text not null,
  id text not null check (length(id) between 1 and 200),  -- a digest of the sender, of its name for the event, and of what the event is about, by a key of this installation
  run_id text not null,
  step text not null,                              -- the key of the step, as in `run_steps`
  heard_at timestamptz not null,
  primary key (area_id, id, run_id, step),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);
create index heard_events_run_idx on heard_events (area_id, run_id);
create index heard_events_old_idx on heard_events (area_id, heard_at);

grant select, insert, delete on heard_events to nexgile_agents;

alter table heard_events enable row level security;
alter table heard_events force row level security;
create policy one_area on heard_events
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
-- whoever may not see the run sees nothing of it here either (0257_classes_of_information)
create policy who_sees_it on heard_events as restrictive for select
  using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));
