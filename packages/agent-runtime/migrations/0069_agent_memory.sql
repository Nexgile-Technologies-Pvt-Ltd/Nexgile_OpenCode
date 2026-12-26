-- 0069_agent_memory: what an agent remembers from one case for the next one (#1773).
--
-- `agent_memories` says whose memory it is, and `agent_memory_entries` what stands in it. An entry is never written over: what is new is the
-- next version of it, and the program has no right to change a row.

create table agent_memories (
  area_id text not null references areas (id),
  id text not null,
  package text not null,
  agent text not null,
  field text not null default '',                  -- of the input, such as customer_id; empty: one memory for all cases of the area
  subject text not null default '',                -- its value; hidden:<digest> of one that the area hides, sha256:<digest> of a very long one
  try_case text not null default '',               -- the case of a try of a draft, which has a memory of its own
  last_number int not null default 0,              -- of an entry; it only grows, so no new entry gets the number of an old one
  primary key (area_id, id),
  unique (area_id, package, agent, try_case, field, subject)
);

create table agent_memory_entries (
  area_id text not null,
  memory_id text not null,
  number int not null check (number > 0),
  version int not null check (version > 0),
  text text not null check (length(text) between 1 and 2000),
  person text,                                     -- who corrected it; null: the agent wrote it
  reason text,                                     -- why, in the words of the person
  run_id text,                                     -- of the agent; the record of the run can be deleted before this row
  request_key text,                                -- of the call in this run: the same call writes once
  written_at timestamptz not null,
  until timestamptz not null,                      -- the newest version says when the entry goes, with its history
  primary key (area_id, memory_id, number, version),
  unique (area_id, run_id, request_key),
  foreign key (area_id, memory_id) references agent_memories (area_id, id) on delete cascade,
  check ((run_id is null) = (request_key is null)),
  check ((person is null) <> (run_id is null))
);
create index agent_memory_entries_until_idx on agent_memory_entries (area_id, until);

grant select, insert, update, delete on agent_memories to nexgile_agents;
grant select, insert, delete on agent_memory_entries to nexgile_agents;

alter table agent_memories enable row level security;
alter table agent_memories force row level security;
create policy one_area on agent_memories
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table agent_memory_entries enable row level security;
alter table agent_memory_entries force row level security;
create policy one_area on agent_memory_entries
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
