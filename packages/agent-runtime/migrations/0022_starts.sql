-- 0022_starts: how runs begin (RTM-7, #1373): by a person, by a program, by an event and by the clock.

-- One row for each start of an active release. When the release has it no more, the row stays: runs name it.
alter table triggers drop constraint triggers_kind_check;
alter table triggers add constraint triggers_kind_check check (kind in ('manual', 'api', 'event', 'schedule'));
alter table triggers add column gone_at timestamptz;

-- What a run needs to begin, beside its own row. It is written in the same transaction as the run, before anybody gets an answer: a run
-- that somebody was told of is never lost.
create table starts (
  area_id text not null,
  run_id text not null,
  trigger_id text not null,
  for_person text,                                 -- in whose name and with whose rights it acts
  access_key text,                                 -- the key that the program showed: whoever made it counts as the one who started the run
  content jsonb,                                   -- what the checks found in the input: kinds, numbers and places, never a value
  asked_at timestamptz not null,
  begun_at timestamptz,                            -- null: it waits in line, because the trigger has a limit
  given_at timestamptz,                            -- the engine knows the run, or it ended in the line. null: the program still has to do something
  primary key (area_id, run_id),
  foreign key (area_id, run_id) references runs (area_id, id),
  foreign key (area_id, trigger_id) references triggers (area_id, id)
);
create index starts_line_idx on starts (area_id, trigger_id, asked_at, run_id) where begun_at is null and given_at is null;
create index starts_begun_idx on starts (area_id, trigger_id, begun_at) where begun_at is not null;
create index starts_to_give_idx on starts (area_id, begun_at, run_id) where begun_at is not null and given_at is null;

grant select, insert, update on starts to nexgile_agents;

alter table starts enable row level security;
alter table starts force row level security;
create policy one_area on starts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
