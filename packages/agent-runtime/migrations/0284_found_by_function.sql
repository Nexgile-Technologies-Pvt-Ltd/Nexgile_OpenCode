-- 0284_found_by_function: two questions whose index served nobody (#2215).
--
-- Under row-level security PostgreSQL uses an index for a question of the program only where the comparison gives nothing away by itself (`leakproof`), and that is not so of `lower()`, of
-- `left()` and of `->>`. So the program read every page of a source for each page that links to others, and every memory of the area for each question about one person. As for the words of
-- documents (0078_search), only the owner of the tables asks these indexes, in the functions here, which answer with ids of the area of the transaction alone. Who calls them reads the rows
-- themselves, under the rule `one_area`. The rules have the name of those of 0078 and 0129, because docs/agents/restore.md and the export of a hosted Runtime look for it.

create policy found_by_words on knowledge_source_nodes for select to current_user using (true);
create policy found_by_words on agent_memories for select to current_user using (true);

-- The pages of a source with one of these titles, in any letters. Index: knowledge_source_nodes_title_idx, once for each title: with a hundred of them PostgreSQL would rather read all pages
create function pages_with_titles(p_source uuid, p_titles text[]) returns table (title text, node_id text)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp set enable_seqscan = off set enable_hashjoin = off set enable_mergejoin = off rows 20 as $$
declare
  a text := area_of_transaction();
begin
  return query
    select t.title, n.node_id from unnest(p_titles) as t (title)
      join knowledge_source_nodes n on n.area_id = a and n.source_id = p_source and n.kind = 'page' and lower(left(n.name, 200)) = lower(left(t.title, 200)) and lower(n.name) = lower(t.title);
end
$$;

-- The memories about one of these, in any letters, in which something stands. Index: agent_memories_subject_idx
create function memories_with_subjects(p_subjects text[]) returns setof text
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp set enable_seqscan = off rows 20 as $$
declare
  a text := area_of_transaction();
begin
  return query
    select m.id from agent_memories m
      where m.area_id = a and m.changed_at is not null and lower(m.subject collate "C") = any (array(select lower(s collate "C") from unnest(p_subjects) s));
end
$$;

revoke all on function pages_with_titles(uuid, text[]), memories_with_subjects(text[]) from public;
grant execute on function pages_with_titles(uuid, text[]), memories_with_subjects(text[]) to nexgile_agents;
