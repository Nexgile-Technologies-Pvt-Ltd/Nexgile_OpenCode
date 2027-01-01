-- 0235_new_text_compared_again: an entry with another text is compared again in the next look of the night (REM-3, #2167). 0231_kinds_for_old_entries had left that out.

create or replace function note_memory_entry() returns trigger language plpgsql as $$
begin
  insert into agent_memory_state as s (area_id, memory_id, number, package, agent, version, changed_at, until, first_at, idle_since, kind, kind_by)
    select new.area_id, new.memory_id, new.number, m.package, m.agent, new.version, new.written_at, new.until, new.written_at, new.written_at, new.kind, case when new.kind is not null then coalesce(new.kind_by, 'writer') end
    from agent_memories m where m.area_id = new.area_id and m.id = new.memory_id and m.try_case = ''
    on conflict (area_id, memory_id, number) do update set version = excluded.version, changed_at = excluded.changed_at, until = excluded.until,
      idle_since = greatest(s.idle_since, excluded.idle_since), read_by = null, reading_until = null, compared_at = null,
      kind = case when excluded.kind is null or s.kind_by = 'person' then s.kind else excluded.kind end,
      kind_by = case when excluded.kind is null and s.kind is null and s.kind_by = 'model' then null when excluded.kind is null or s.kind_by = 'person' then s.kind_by else excluded.kind_by end;
  update agent_memories set changed_at = new.written_at
    where area_id = new.area_id and id = new.memory_id and try_case = '' and (changed_at is null or changed_at < new.written_at);
  return null;
end
$$;

-- Those that got another text in the meantime
select set_config('agent_runtime.area_id', '*', true);
update agent_memory_state set compared_at = null where compared_at < changed_at;
