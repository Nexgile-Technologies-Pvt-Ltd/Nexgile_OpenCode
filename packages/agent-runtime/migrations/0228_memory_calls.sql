-- 0228_memory_calls: what was done with the memory of an area lately, for the page "Activity" (REM-3, #2167). docs/agents/memory.md
--
-- One row for each thing that an agent, a program, a person or the Runtime has done. It has no text and no question: the page reads the texts from the entries that are still there.

create table agent_memory_calls (
  area_id text not null references areas (id),
  id text not null,
  at timestamptz not null,
  by text not null check (by in ('agent', 'program', 'person', 'runtime')),
  who text,                                        -- the access key or the person. Null: an agent, which its run names, or the Runtime
  package text not null,                           -- whose memory it is. Both empty: programs have written it
  agent text not null,
  run_id text,                                     -- of the agent. Null as soon as the data of its case is deleted
  request_key text,                                -- of the call in this run: the same call counts once
  memory_id text,                                  -- null: several
  did text not null check (did in ('read', 'kept', 'changed', 'deleted', 'refused', 'known', 'waits')),
  why text not null default '',                    -- such as full, for something refused, or unused, for something deleted
  count int not null check (count >= 0),           -- so many entries
  entries jsonb not null default '[]',             -- the first of them: [[memory, number, version], …]
  primary key (area_id, id),
  check ((by in ('program', 'person')) = (who is not null)),
  check (by = 'agent' or run_id is null),
  check (request_key is null or run_id is not null)
);
create unique index agent_memory_calls_once_idx on agent_memory_calls (area_id, run_id, request_key, did, why) where request_key is not null;
create index agent_memory_calls_at_idx on agent_memory_calls (area_id, at desc, id desc) include (package, agent, did, count);

grant select, insert, update, delete on agent_memory_calls to nexgile_agents;

alter table agent_memory_calls enable row level security;
alter table agent_memory_calls force row level security;
create policy one_area on agent_memory_calls
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
