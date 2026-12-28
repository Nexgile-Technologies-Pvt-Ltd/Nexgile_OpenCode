-- 0129_memory_by_meaning: what agents remember is found by its meaning too (#2081).
--
-- The words and the vector of the newest version of an entry. Both go with the entry, whoever deletes it. The memory of a try has none.

create table agent_memory_search (
  area_id text not null,
  memory_id text not null,
  number int not null,
  version int not null,                            -- of which version they are: with another one than the newest they count for nothing
  words tsvector not null,                         -- each word once as the program cuts them, without a language, and the area as a word
  model text,                                      -- names the model, its size and whose it is: vectors of two are never compared. Null: words alone
  embedding real[],                                -- null beside a model: this model has none for this text, however often it is asked
  primary key (area_id, memory_id, number),
  foreign key (area_id, memory_id, number) references agent_memory_state (area_id, memory_id, number) on delete cascade
);
-- numbers without a pattern: nothing is won by trying to make them smaller
alter table agent_memory_search alter column embedding set storage external;
create index agent_memory_search_words_idx on agent_memory_search using gin (words);

alter table agent_memory_state add column read_by text;               -- the model whose vector of the newest version there is; '' for the words alone. Null: nobody has read it for the search
alter table agent_memory_state add column reading_until timestamptz;  -- a program asks the model for its vector, and nobody else does until then
create index agent_memory_state_read_idx on agent_memory_state (area_id, read_by, memory_id, number);

-- As in 0124_memory_seen. A new version has to be read again.
create or replace function note_memory_entry() returns trigger language plpgsql as $$
begin
  insert into agent_memory_state as s (area_id, memory_id, number, package, agent, version, changed_at, until, first_at, idle_since)
    select new.area_id, new.memory_id, new.number, m.package, m.agent, new.version, new.written_at, new.until, new.written_at, new.written_at
    from agent_memories m where m.area_id = new.area_id and m.id = new.memory_id and m.try_case = ''
    on conflict (area_id, memory_id, number) do update set version = excluded.version, changed_at = excluded.changed_at, until = excluded.until,
      idle_since = greatest(s.idle_since, excluded.idle_since), read_by = null, reading_until = null;
  update agent_memories set changed_at = new.written_at
    where area_id = new.area_id and id = new.memory_id and try_case = '' and (changed_at is null or changed_at < new.written_at);
  return null;
end
$$;

grant select, insert, update, delete on agent_memory_search to nexgile_agents;

alter table agent_memory_search enable row level security;
alter table agent_memory_search force row level security;
create policy one_area on agent_memory_search
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- As for the parts of documents (0078_search): the index of words is only asked by the owner of the tables, in this one function, which gives
-- the entries of the area of the transaction alone.
create policy found_by_words on agent_memory_search for select to current_user using (true);

-- For each of `p_asked`, the entries that agents still read and that have it, at most `p_most`.
create function memory_with_words(p_asked text[], p_most int, p_now timestamptz, p_package text, p_agent text) returns table (asked int, memory_id text, number int)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp set enable_seqscan = off as $$
declare
  a text := area_of_transaction();
begin
  for i in 1 .. coalesce(cardinality(p_asked), 0) loop
    return query
      with found as materialized (select w.area_id, w.memory_id, w.number, w.version from agent_memory_search w where w.words @@ p_asked[i]::tsquery)
      select i, f.memory_id, f.number from found f join agent_memory_state s on s.area_id = f.area_id and s.memory_id = f.memory_id and s.number = f.number and s.version = f.version
      where f.area_id = a and s.deletion_id is null and s.until > p_now and (p_package is null or s.package = p_package) and (p_agent is null or s.agent = p_agent)
      limit p_most;
  end loop;
end
$$;
revoke all on function memory_with_words(text[], int, timestamptz, text, text) from public;
grant execute on function memory_with_words(text[], int, timestamptz, text, text) to nexgile_agents;
