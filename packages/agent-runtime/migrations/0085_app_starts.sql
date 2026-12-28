-- 0085_app_starts: what happens in a ready connection starts runs (CNX-3, #2011). The Runtime asks the system again and again, also when the
-- system tells it by itself: an event can be lost.

alter table triggers drop constraint triggers_kind_check;
alter table triggers add constraint triggers_kind_check check (kind in ('manual', 'api', 'event', 'app', 'schedule'));

create table app_starts (
  area_id text not null,
  trigger_id text not null,
  since timestamptz not null,                      -- the start is there since then: what happened before starts nothing
  asked_until timestamptz not null,                -- everything that happened before is known
  next_at timestamptz not null,                    -- when to ask again. Whoever asks moves it first, so that no other program does the same
  asked_at timestamptz,                            -- the last answer of the system
  event_at timestamptz,                            -- the last event that the system sent for it by itself
  failed int not null default 0 check (failed >= 0), -- how often nobody could ask, one after the other
  problem_code text,
  problem text,
  primary key (area_id, trigger_id),
  foreign key (area_id, trigger_id) references triggers (area_id, id) on delete cascade,
  check ((problem_code is null) = (problem is null)),
  check (since <= asked_until)
);
create index app_starts_next_at_idx on app_starts (next_at);

grant select, insert, update, delete on app_starts to nexgile_agents;

alter table app_starts enable row level security;
alter table app_starts force row level security;
create policy one_area on app_starts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
