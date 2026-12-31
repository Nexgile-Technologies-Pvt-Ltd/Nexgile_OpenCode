-- 0222_memory_kinds: what an entry of the memory is, how important it is, and how fast it fades (REM-3, #2167). docs/agents/memory.md
--
-- A version of an entry is never written over, and a person can change the kind of an entry without writing it anew. So what holds now stands in
-- agent_memory_state, and agent_memory_entries keeps what whoever wrote the version has said.

alter table agent_memory_entries add column kind_by text;  -- 'rule': a word in the text has said it. Null: whoever wrote it

alter table agent_memory_state add column kind text;       -- what the entry is, such as agreement. Null: nobody has said it
alter table agent_memory_state add column kind_by text;    -- who has said so: 'writer', 'rule', 'model' or 'person'. With a null kind: this one has looked, and none fits
alter table agent_memory_state add column importance text; -- 'low', 'usual' or 'high', by hand. Null: as the settings say for its kind
alter table agent_memory_state add column fades text;      -- 'never', 'year', 'quarter' or 'month', by hand. Null: as the settings say for its kind
alter table agent_memory_state add constraint agent_memory_state_kind_check check (
  length(kind) between 1 and 60 and (kind is null or kind_by is not null) and kind_by in ('writer', 'rule', 'model', 'person')
  and importance in ('low', 'usual', 'high') and fades in ('never', 'year', 'quarter', 'month')
) not valid;

-- What the entry will be when somebody says yes: `kind` there is what the package wants to keep, in its own words
alter table agent_memory_proposals add column entry_kind text;
alter table agent_memory_proposals add column entry_kind_by_rule boolean;

-- As in 0129_memory_by_meaning. What a person has said about the kind stays, whatever the next version says, and the weight stays with the entry
create or replace function note_memory_entry() returns trigger language plpgsql as $$
begin
  insert into agent_memory_state as s (area_id, memory_id, number, package, agent, version, changed_at, until, first_at, idle_since, kind, kind_by)
    select new.area_id, new.memory_id, new.number, m.package, m.agent, new.version, new.written_at, new.until, new.written_at, new.written_at, new.kind, case when new.kind is not null then coalesce(new.kind_by, 'writer') end
    from agent_memories m where m.area_id = new.area_id and m.id = new.memory_id and m.try_case = ''
    on conflict (area_id, memory_id, number) do update set version = excluded.version, changed_at = excluded.changed_at, until = excluded.until,
      idle_since = greatest(s.idle_since, excluded.idle_since), read_by = null, reading_until = null,
      kind = case when excluded.kind is null or s.kind_by = 'person' then s.kind else excluded.kind end,
      kind_by = case when excluded.kind is null or s.kind_by = 'person' then s.kind_by else excluded.kind_by end;
  update agent_memories set changed_at = new.written_at
    where area_id = new.area_id and id = new.memory_id and try_case = '' and (changed_at is null or changed_at < new.written_at);
  return null;
end
$$;

-- What programs have said about their entries since 0210_program_memory
select set_config('agent_runtime.area_id', '*', true);
update agent_memory_state s set kind = e.kind, kind_by = 'writer' from agent_memory_entries e
  where e.area_id = s.area_id and e.memory_id = s.memory_id and e.number = s.number and e.version = s.version and e.kind is not null;
