-- 0231_kinds_for_old_entries: the entries of the memory from before an area had kinds get one, once, in the background (REM-3, #2167). docs/agents/memory.md
--
-- One row for each area: the work that is under way, or the last one. Which entries nobody has looked at stands in agent_memory_state (kind_by is null).

create table agent_memory_kind_jobs (
  area_id text primary key references areas (id),
  number int not null,                             -- 1 is the first one of the area
  state text not null check (state in ('open', 'paused', 'done', 'stopped')),
  why text check (why in ('no_money', 'no_price', 'no_model', 'away')), -- why it waits for a person
  step text not null check (step in ('words', 'ask')), -- first the words that the area has for a kind, which cost nothing, then a model
  after_memory text,                               -- so far the words are compared
  after_number int,
  entries int not null,                            -- so many had no kind when it began
  by_words int not null default 0,                 -- so many a word has said
  by_model int not null default 0,                 -- so many the model has said
  without int not null default 0,                  -- so many the model has seen, and no kind fits
  most_usd numeric not null check (most_usd >= 0), -- it never costs more
  usd numeric not null default 0 check (usd >= 0), -- what it has cost, with what is set aside for the calls that are under way
  calls int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  begun_by text not null,                          -- the person
  begun_at timestamptz not null,
  ended_at timestamptz,
  held_by text,                                    -- the program that is at it. Without one, nobody takes it before held_until: the model did not answer
  held_until timestamptz,
  rests int not null default 0,                    -- so often in a row the model did not answer
  check ((state = 'paused') = (why is not null) and (state in ('done', 'stopped')) = (ended_at is not null)),
  check ((after_memory is null) = (after_number is null) and (held_by is null or state = 'open'))
);

grant select, insert, update on agent_memory_kind_jobs to nexgile_agents;

alter table agent_memory_kind_jobs enable row level security;
alter table agent_memory_kind_jobs force row level security;
create policy one_area on agent_memory_kind_jobs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- As in 0222_memory_kinds. A model has said that no kind fits to what stood there before: with another text the entry is one again that nobody has looked at
create or replace function note_memory_entry() returns trigger language plpgsql as $$
begin
  insert into agent_memory_state as s (area_id, memory_id, number, package, agent, version, changed_at, until, first_at, idle_since, kind, kind_by)
    select new.area_id, new.memory_id, new.number, m.package, m.agent, new.version, new.written_at, new.until, new.written_at, new.written_at, new.kind, case when new.kind is not null then coalesce(new.kind_by, 'writer') end
    from agent_memories m where m.area_id = new.area_id and m.id = new.memory_id and m.try_case = ''
    on conflict (area_id, memory_id, number) do update set version = excluded.version, changed_at = excluded.changed_at, until = excluded.until,
      idle_since = greatest(s.idle_since, excluded.idle_since), read_by = null, reading_until = null,
      kind = case when excluded.kind is null or s.kind_by = 'person' then s.kind else excluded.kind end,
      kind_by = case when excluded.kind is null and s.kind is null and s.kind_by = 'model' then null when excluded.kind is null or s.kind_by = 'person' then s.kind_by else excluded.kind_by end;
  update agent_memories set changed_at = new.written_at
    where area_id = new.area_id and id = new.memory_id and try_case = '' and (changed_at is null or changed_at < new.written_at);
  return null;
end
$$;
