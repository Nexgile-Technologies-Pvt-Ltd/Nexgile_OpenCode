-- 0130_memory_proposals: what a model has found in a case that is worth keeping, and a person says yes or no (#2081).
--
-- A row stays after the answer without its words, until the time is over for which it would have been kept: so the same sentence of the next
-- letter is not proposed once more to somebody who has said no. The proposals of a try are never here.

create table agent_memory_proposals (
  area_id text not null,
  id text not null,
  memory_id text not null,
  package text not null,                           -- both as in agent_memories, so that a page of the list needs no other table
  agent text not null,
  run_id text not null,                            -- in which it was found; the record of the run can be deleted before this row
  request_key text not null,                       -- of the call in this run: the same call proposes once
  case_id text not null,
  kind text,                                       -- what the package says is worth keeping. This one and the next three: null after the answer
  text text check (length(text) between 1 and 500),
  sentence text check (length(sentence) between 1 and 1000), -- out of the case, in which it stands; a hidden value is its sign
  place text,                                      -- where the sentence stands: a field of the input, a file, or empty for a message of a person
  said text not null,                              -- the digest of the sentence with a key of the Runtime
  keep_ms bigint not null check (keep_ms > 0),     -- for how long the package keeps an entry
  over_at timestamptz,                             -- from then on it is no longer right, as the case says
  against_number int,                              -- the entry that says something else, and which version of it was compared
  against_version int,
  at timestamptz(3) not null,
  expires_at timestamptz not null,
  decided_at timestamptz,
  decided_by text,
  decision text check (decision in ('kept', 'replaced', 'refused')),
  primary key (area_id, id),
  unique (area_id, run_id, request_key),
  foreign key (area_id, memory_id) references agent_memories (area_id, id) on delete cascade,
  check ((against_number is null) = (against_version is null)),
  check ((decision is null) = (decided_at is null) and (decision is null) = (decided_by is null)),
  check ((decision is null) = (text is not null) and (decision is null) = (sentence is not null) and (decision is null) = (kind is not null) and (decision is null) = (place is not null))
);
create index agent_memory_proposals_waiting_idx on agent_memory_proposals (area_id, at desc, id desc) where decision is null;
create index agent_memory_proposals_memory_idx on agent_memory_proposals (area_id, memory_id);
create index agent_memory_proposals_expires_idx on agent_memory_proposals (area_id, expires_at);

alter table agent_memory_entries add column agreed_by text; -- who said yes to it, when a model has found it in a case. Null: nobody was asked

-- Whether a proposal has to stay for a legal case, as `memory_is_held` says it of an entry.
create function proposal_is_held(area text, memory text, of_case text) returns boolean language sql stable cost 1000 as $$
  select exists (select from legal_holds h where h.area_id = area and h.ended_at is null and ((h.kind = 'memory' and h.target = memory) or (h.kind = 'case' and h.target = of_case)))
$$;

-- As in 0124_memory_seen. A memory with a proposal stays while its entries go, also for an older program that cleans at night.
create or replace function keep_held_memory() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'agent_memories' then
    if exists (select from agent_memory_state s where s.area_id = old.area_id and s.memory_id = old.id and memory_is_held(s.area_id, s.memory_id, s.number)) then return null; end if;
    if exists (select from agent_memory_proposals p where p.area_id = old.area_id and p.memory_id = old.id) then return null; end if;
  elsif memory_is_held(old.area_id, old.memory_id, old.number) then return null;
  end if;
  return old;
end
$$;

grant select, insert, update, delete on agent_memory_proposals to nexgile_agents;

alter table agent_memory_proposals enable row level security;
alter table agent_memory_proposals force row level security;
create policy one_area on agent_memory_proposals
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
