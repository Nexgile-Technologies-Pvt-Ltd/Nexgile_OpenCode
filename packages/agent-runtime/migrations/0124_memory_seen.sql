-- 0124_memory_seen: what people see of the memory of agents (#2082): how it grows, what nobody has used for a year, what is kept about a person,
-- what has to stay for a legal case, and what is being deleted.
--
-- An entry is never written over, so `agent_memory_entries` cannot say when it was used. `agent_memory_state` can: one row for each entry, with
-- what holds of its newest version. Triggers keep it, and not the program: an older program beside this one knows nothing of it. The memory of a
-- try has none.

create table agent_memory_state (
  area_id text not null,
  memory_id text not null,
  number int not null,
  package text not null,                           -- both as in agent_memories, so that a million entries are counted without it
  agent text not null,
  version int not null,                            -- the newest one, and when it was written and until when it is kept:
  changed_at timestamptz(3) not null,              -- to the millisecond, as a program says it: a page of a list begins after a time that it was given
  until timestamptz not null,
  first_at timestamptz not null,                   -- when the entry was written first
  used_at timestamptz,                             -- when an agent has read it last, to the day. Null: not since this table is there
  idle_since timestamptz(3) not null,                 -- since when nobody has read or written it. Before this table was there, nobody has counted
  deletion_id text,                                -- it is being deleted: nobody gets it any more
  primary key (area_id, memory_id, number),
  foreign key (area_id, memory_id) references agent_memories (area_id, id) on delete cascade
);

-- What people delete together. The entries vanish at once for everybody, and go one part after the other, also after the program was stopped.
create table agent_memory_deletions (
  area_id text not null references areas (id),
  id text not null,
  what text not null check (what in ('unused', 'subject', 'own')),
  person text not null,                            -- who said so
  reason text not null,
  entries int not null check (entries > 0),
  at timestamptz not null,
  done_at timestamptz,
  primary key (area_id, id)
);

-- What has to stay for a legal case: nothing deletes it, not by hand, not at night and not with the personal data of a case. `memory`: everything
-- that an agent remembers about one subject. `case`: what comes out of one case.
create table legal_holds (
  area_id text not null references areas (id),
  id text not null,
  kind text not null check (kind in ('memory', 'case')),
  target text not null,                            -- the id of the memory or of the case
  reason text not null,
  person text not null,
  at timestamptz not null,
  ended_at timestamptz,
  ended_by text,
  ended_reason text,
  primary key (area_id, id),
  check ((ended_at is null) = (ended_by is null) and (ended_at is null) = (ended_reason is null))
);
create unique index legal_holds_target_idx on legal_holds (area_id, kind, target) where ended_at is null;

alter table agent_memories add column changed_at timestamptz; -- of the entry that was written last. Null: nothing stands in it, or it is of a try

create function note_memory_entry() returns trigger language plpgsql as $$
begin
  insert into agent_memory_state as s (area_id, memory_id, number, package, agent, version, changed_at, until, first_at, idle_since)
    select new.area_id, new.memory_id, new.number, m.package, m.agent, new.version, new.written_at, new.until, new.written_at, new.written_at
    from agent_memories m where m.area_id = new.area_id and m.id = new.memory_id and m.try_case = ''
    on conflict (area_id, memory_id, number) do update set version = excluded.version, changed_at = excluded.changed_at, until = excluded.until, idle_since = greatest(s.idle_since, excluded.idle_since);
  update agent_memories set changed_at = new.written_at
    where area_id = new.area_id and id = new.memory_id and try_case = '' and (changed_at is null or changed_at < new.written_at);
  return null;
end
$$;
create trigger memory_entry_noted after insert on agent_memory_entries for each row execute function note_memory_entry();

create function note_memory_deleted() returns trigger language plpgsql as $$
begin
  delete from agent_memory_state s using (select distinct area_id, memory_id, number from gone) g
    where s.area_id = g.area_id and s.memory_id = g.memory_id and s.number = g.number
      and not exists (select from agent_memory_entries e where e.area_id = g.area_id and e.memory_id = g.memory_id and e.number = g.number);
  update agent_memories m set changed_at = (select max(s.changed_at) from agent_memory_state s where s.area_id = m.area_id and s.memory_id = m.id)
    from (select distinct area_id, memory_id from gone) g where m.area_id = g.area_id and m.id = g.memory_id and m.try_case = '';
  return null;
end
$$;
create trigger memory_deleted_noted after delete on agent_memory_entries referencing old table as gone for each statement execute function note_memory_deleted();

-- Whether this entry has to stay: nobody deletes what a hold is on, or what a case under a hold has written into it.
create function memory_is_held(area text, memory text, entry int) returns boolean language sql stable cost 1000 as $$
  select exists (select from legal_holds h where h.area_id = area and h.ended_at is null and (
    (h.kind = 'memory' and h.target = memory)
    or (h.kind = 'case' and h.target in (select r.case_id from agent_memory_entries e join runs r on r.area_id = e.area_id and r.id = e.run_id where e.area_id = area and e.memory_id = memory and e.number = entry))
  ))
$$;
-- A row that has to stay is passed over, whoever deletes: also the cleaning of an older program at night.
create function keep_held_memory() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'agent_memories' then
    if exists (select from agent_memory_state s where s.area_id = old.area_id and s.memory_id = old.id and memory_is_held(s.area_id, s.memory_id, s.number)) then return null; end if;
  elsif memory_is_held(old.area_id, old.memory_id, old.number) then return null;
  end if;
  return old;
end
$$;
create trigger memory_held before delete on agent_memories for each row execute function keep_held_memory();
create trigger memory_entry_held before delete on agent_memory_entries for each row execute function keep_held_memory();

-- What is there already. Nobody has counted when it was used, so its year begins now.
select set_config('agent_runtime.area_id', '*', true);
insert into agent_memory_state (area_id, memory_id, number, package, agent, version, changed_at, until, first_at, idle_since)
  select e.area_id, e.memory_id, e.number, m.package, m.agent, max(e.version), max(e.written_at), (array_agg(e.until order by e.version desc))[1], min(e.written_at), greatest(max(e.written_at), now())
  from agent_memory_entries e join agent_memories m on m.area_id = e.area_id and m.id = e.memory_id
  where m.try_case = '' group by e.area_id, e.memory_id, e.number, m.package, m.agent;
update agent_memories m set changed_at = s.changed_at
  from (select area_id, memory_id, max(changed_at) as changed_at from agent_memory_state group by area_id, memory_id) s where m.area_id = s.area_id and m.id = s.memory_id;

create index agent_memory_state_idle_idx on agent_memory_state (area_id, idle_since, memory_id, number);
create index agent_memory_state_deletion_idx on agent_memory_state (area_id, deletion_id) where deletion_id is not null;
create index agent_memory_deletions_open_idx on agent_memory_deletions (area_id, at) where done_at is null;
create index agent_memories_changed_idx on agent_memories (area_id, changed_at desc, id desc) where changed_at is not null;
create index agent_memories_subject_idx on agent_memories (area_id, lower(subject collate "C")) where changed_at is not null;

grant select, insert, update, delete on agent_memory_state to nexgile_agents;
grant select, insert, update, delete on agent_memory_deletions to nexgile_agents;
grant select, insert, update on legal_holds to nexgile_agents;

alter table agent_memory_state enable row level security;
alter table agent_memory_state force row level security;
create policy one_area on agent_memory_state
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table agent_memory_deletions enable row level security;
alter table agent_memory_deletions force row level security;
create policy one_area on agent_memory_deletions
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table legal_holds enable row level security;
alter table legal_holds force row level security;
create policy one_area on legal_holds
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
