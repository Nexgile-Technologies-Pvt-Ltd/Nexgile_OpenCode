-- 0226_memory_health: every night the Runtime looks for what is wrong in the memory of an area, and people repair it (REM-3, #2167). docs/agents/memory.md
--
-- The look changes no entry. It writes down what it has found, and a person says what becomes of it.

-- Since when the newest version of the entry is compared with the others about the same subject. Null: nobody has done it
alter table agent_memory_state add column compared_at timestamptz;

-- How far the look of an area is, and when the next one begins. One row for each area
create table agent_memory_looks (
  area_id text primary key references areas (id),
  next_at timestamptz not null,
  said_by text not null,                           -- the time of day and the time zone by which next_at was found
  number int not null default 0,                   -- of the look that is under way, or of the last one
  began_at timestamptz,                            -- null: none is under way
  step text check (step in ('compare', 'single', 'ask')),
  after_memory text,                               -- so far the comparing is
  compared_by text,                                -- a digest of the model and the settings by which entries were compared. With another one all are compared again
  held_by text,                                    -- the program that is at it. Without one, nobody takes it before held_until: the model did not answer
  held_until timestamptz,
  rests int not null default 0,                    -- so often the model did not answer in this look
  usd numeric not null default 0 check (usd >= 0), -- what this look has cost, with what is set aside for a call that is under way
  calls int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  last_began_at timestamptz,                       -- the last look that came to its end
  last_ended_at timestamptz,
  last_why text,                                   -- why the model did not see all pairs, such as no_money. Null: it did, or there was none to ask
  check ((began_at is null) = (step is null) and (began_at is not null or held_by is null))
);

-- What a look has found. `same` and `against` are about two entries, the others about one
create table agent_memory_findings (
  area_id text not null,
  id text not null,
  what text not null check (what in ('same', 'against', 'old', 'no_source', 'left')),
  memory_id text not null,
  number int not null,
  version int not null,                            -- with another one than the newest the finding is over
  other_memory_id text,
  other_number int,
  other_version int,
  likeness real,                                   -- of the two vectors. Null: only words were compared
  state text not null check (state in ('ask', 'open', 'kept', 'nothing')), -- 'ask': a model has to say it. 'kept': a person leaves it so. 'nothing': the model has said no
  by_model boolean not null default false,
  look int not null,                               -- the last look that has seen it so
  asked_in int,                                    -- the last look in which a model was asked about it
  found_at timestamptz not null,
  decided_by text,                                 -- the person who said that it stays so
  decided_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, memory_id, number) references agent_memory_state (area_id, memory_id, number) on delete cascade,
  foreign key (area_id, other_memory_id, other_number) references agent_memory_state (area_id, memory_id, number) on delete cascade,
  check ((what in ('same', 'against')) = (other_memory_id is not null) and num_nonnulls(other_memory_id, other_number, other_version) in (0, 3)),
  check (other_memory_id is null or (memory_id collate "C", number) < (other_memory_id collate "C", other_number)),
  check (state in ('open', 'kept') or other_memory_id is not null),
  check ((state = 'kept') = (decided_at is not null) and (decided_at is null) = (decided_by is null))
);
create unique index agent_memory_findings_pair_idx on agent_memory_findings (area_id, memory_id, number, other_memory_id, other_number) where other_memory_id is not null;
create unique index agent_memory_findings_single_idx on agent_memory_findings (area_id, what, memory_id, number) where other_memory_id is null;
create index agent_memory_findings_other_idx on agent_memory_findings (area_id, other_memory_id, other_number) where other_memory_id is not null;
create index agent_memory_findings_state_idx on agent_memory_findings (area_id, state, what, found_at desc, id desc);

-- As in 0222_memory_kinds. A new version has to be compared again
create or replace function note_memory_entry() returns trigger language plpgsql as $$
begin
  insert into agent_memory_state as s (area_id, memory_id, number, package, agent, version, changed_at, until, first_at, idle_since, kind, kind_by)
    select new.area_id, new.memory_id, new.number, m.package, m.agent, new.version, new.written_at, new.until, new.written_at, new.written_at, new.kind, case when new.kind is not null then coalesce(new.kind_by, 'writer') end
    from agent_memories m where m.area_id = new.area_id and m.id = new.memory_id and m.try_case = ''
    on conflict (area_id, memory_id, number) do update set version = excluded.version, changed_at = excluded.changed_at, until = excluded.until,
      idle_since = greatest(s.idle_since, excluded.idle_since), read_by = null, reading_until = null, compared_at = null,
      kind = case when excluded.kind is null or s.kind_by = 'person' then s.kind else excluded.kind end,
      kind_by = case when excluded.kind is null or s.kind_by = 'person' then s.kind_by else excluded.kind_by end;
  update agent_memories set changed_at = new.written_at
    where area_id = new.area_id and id = new.memory_id and try_case = '' and (changed_at is null or changed_at < new.written_at);
  return null;
end
$$;

-- Several findings that people delete together
alter table agent_memory_deletions drop constraint agent_memory_deletions_what_check;
alter table agent_memory_deletions add constraint agent_memory_deletions_what_check check (what in ('unused', 'subject', 'own', 'found')) not valid;

grant select, insert, update on agent_memory_looks to nexgile_agents;
grant select, insert, update, delete on agent_memory_findings to nexgile_agents;

alter table agent_memory_looks enable row level security;
alter table agent_memory_looks force row level security;
create policy one_area on agent_memory_looks
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table agent_memory_findings enable row level security;
alter table agent_memory_findings force row level security;
create policy one_area on agent_memory_findings
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
