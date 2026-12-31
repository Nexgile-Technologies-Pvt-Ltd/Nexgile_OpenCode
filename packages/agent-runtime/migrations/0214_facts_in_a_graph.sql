-- 0214_facts_in_a_graph: the facts of a knowledge base also lie in a Neo4j of the customer, and what somebody changes there is noticed (KNW-4, #2158). docs/agents/knowledge-facts.md
--
-- Which document says what, who has approved it and who may read it stays here (0161_knowledge_facts): so nothing is lost with the graph, and it can be written again at any time.

create table fact_graphs (
  area_id text not null references areas (id),
  id uuid not null,
  base_id text not null,                           -- it stays when the base is gone, until nothing of ours lies over there any more
  connection text not null,                        -- the setting that says where it is
  place text not null,                             -- a digest of that: after a change of the address this one is somewhere else
  whose text not null,                             -- the database and its address, for people
  key text not null check (key ~ '^[a-z0-9]{10,40}$'), -- how the id of every node and every relation of ours begins there
  names jsonb,                                     -- what they are called there now: {"all": "Nx_Thing", "kinds": {"part": "Nx_Part"}, "links": {"built_into": "Nx_IS_BUILT_INTO"}}
  -- begins: nothing is over there yet. fills: it is being written, and nobody asks it. ready: questions ask it.
  -- goes: it is being taken away there. left: the Runtime cannot reach it any more, and a person has to take it away
  state text not null check (state in ('begins', 'fills', 'ready', 'goes', 'left')),
  taken jsonb,                                     -- who takes it away, and why: with the last node their change of the setting is made
  nodes int,                                       -- so many of ours were there when it was looked at last, and nobody has written since
  relations int,
  compared_at timestamptz,                         -- each of them was looked at one by one
  made_at timestamptz not null,
  changed_at timestamptz not null,                 -- its state
  held_by text,
  held_until timestamptz,                          -- one program at a time writes there
  failures int not null default 0 check (failures >= 0), -- so often in a row it did not work
  next_at timestamptz,                             -- nobody tries again before that
  problem text,                                    -- the last thing that did not work, in a whole sentence
  primary key (area_id, id)
);
create index fact_graphs_base_idx on fact_graphs (area_id, base_id);

-- What of ours lies over there: a node for each thing, and a relation for each fact.
create table fact_graph_items (
  area_id text not null,
  graph_id uuid not null,
  what text not null check (what in ('thing', 'fact')),
  item_id bigint not null,                         -- it stays when the thing or the fact is gone here, until it is gone there, too
  called text not null,                            -- its label or its type there. Empty: a node without a label of its own
  digest text not null,                            -- of its values, as they were written
  from_id bigint,                                  -- of a fact: the nodes that it joins
  to_id bigint,
  primary key (area_id, graph_id, what, item_id),
  foreign key (area_id, graph_id) references fact_graphs (area_id, id) on delete cascade,
  check ((what = 'fact') = (from_id is not null and to_id is not null))
);

-- What has changed here since then. A trigger writes it in the transaction of the change, so nothing is over there that nobody here knows to be old.
create table fact_graph_changes (
  area_id text not null,
  graph_id uuid not null,
  number bigint generated always as identity,
  what text not null check (what in ('thing', 'fact')),
  item_id bigint not null,
  is_forced boolean not null default false,        -- a person wants it there as it is here, whatever somebody has made of it over there
  primary key (area_id, graph_id, number),
  foreign key (area_id, graph_id) references fact_graphs (area_id, id) on delete cascade
);

-- What somebody has changed over there. It waits for a person: they take it over, or put it back.
create table fact_graph_differences (
  area_id text not null,
  graph_id uuid not null,
  what text not null check (what in ('thing', 'fact')),
  item_id bigint not null,
  -- gone: it is not there any more. changed: it has other values. held: nothing here names it any more, and a relation that is not ours holds it there
  kind text not null check (kind in ('gone', 'changed', 'held')),
  theirs jsonb,                                    -- what stands there now
  seen_at timestamptz not null,
  primary key (area_id, graph_id, what, item_id),
  foreign key (area_id, graph_id) references fact_graphs (area_id, id) on delete cascade
);

create function facts_to_graphs() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into fact_graph_changes (area_id, graph_id, what, item_id)
    select g.area_id, g.id, 'fact', n.id from new_rows n join fact_graphs g on g.area_id = n.area_id and g.base_id = n.base_id and g.state in ('fills', 'ready') where n.state = 'approved';
  elsif tg_op = 'DELETE' then
    insert into fact_graph_changes (area_id, graph_id, what, item_id)
    select g.area_id, g.id, 'fact', o.id from old_rows o join fact_graphs g on g.area_id = o.area_id and g.base_id = o.base_id and g.state in ('fills', 'ready') where o.state = 'approved';
  else
    insert into fact_graph_changes (area_id, graph_id, what, item_id)
    select g.area_id, g.id, 'fact', x.id from (
      select area_id, base_id, id from new_rows where state = 'approved' union select area_id, base_id, id from old_rows where state = 'approved') x
    join fact_graphs g on g.area_id = x.area_id and g.base_id = x.base_id and g.state in ('fills', 'ready');
  end if;
  return null;
end
$$;
create trigger fact_added after insert on knowledge_facts referencing new table as new_rows for each statement execute function facts_to_graphs();
create trigger fact_changed after update on knowledge_facts referencing old table as old_rows new table as new_rows for each statement execute function facts_to_graphs();
create trigger fact_deleted after delete on knowledge_facts referencing old table as old_rows for each statement execute function facts_to_graphs();

-- A name that belongs to another thing now takes its facts along.
create function things_to_graphs() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    insert into fact_graph_changes (area_id, graph_id, what, item_id)
    select distinct g.area_id, g.id, 'thing', o.root_id from old_rows o join fact_graphs g on g.area_id = o.area_id and g.base_id = o.base_id and g.state in ('fills', 'ready');
    return null;
  end if;
  insert into fact_graph_changes (area_id, graph_id, what, item_id)
  with c as materialized (
    select n.area_id, g.id as graph, n.id, o.root_id as before, n.root_id as now from new_rows n join old_rows o on o.area_id = n.area_id and o.id = n.id
    join fact_graphs g on g.area_id = n.area_id and g.base_id = n.base_id and g.state in ('fills', 'ready')
    where n.root_id <> o.root_id or n.name <> o.name)
  select c.area_id, c.graph, 'thing', x.id from c cross join lateral (values (c.before), (c.now)) x (id)
  union select c.area_id, c.graph, 'fact', f.id from c join knowledge_facts f on f.area_id = c.area_id and f.from_id = c.id and f.state = 'approved' where c.before <> c.now
  union select c.area_id, c.graph, 'fact', f.id from c join knowledge_facts f on f.area_id = c.area_id and f.to_id = c.id and f.state = 'approved' where c.before <> c.now;
  return null;
end
$$;
create trigger thing_changed after update on knowledge_things referencing old table as old_rows new table as new_rows for each statement execute function things_to_graphs();
create trigger thing_deleted after delete on knowledge_things referencing old table as old_rows for each statement execute function things_to_graphs();

-- Who may read a document, what it is called, and in which versions it is.
create function documents_to_graphs() returns trigger language plpgsql as $$
begin
  if exists (select 1 from fact_graphs where area_id = new.area_id) then
    insert into fact_graph_changes (area_id, graph_id, what, item_id)
    select g.area_id, g.id, 'fact', f.id from knowledge_facts f join fact_graphs g on g.area_id = f.area_id and g.base_id = f.base_id and g.state in ('fills', 'ready')
    where f.area_id = new.area_id and f.document_id = new.id and f.state = 'approved';
  end if;
  return null;
end
$$;
create trigger document_of_facts_changed after update of editions, readers, name, title, about on search_documents for each row
  when ((old.editions, old.readers, old.name, old.title, old.about) is distinct from (new.editions, new.readers, new.name, new.title, new.about)) execute function documents_to_graphs();

-- Another version answers: the facts of the documents that are only in one of the two.
create function versions_to_graphs() returns trigger language plpgsql as $$
begin
  insert into fact_graph_changes (area_id, graph_id, what, item_id)
  select g.area_id, g.id, 'fact', f.id from fact_graphs g join search_documents d on d.area_id = g.area_id and d.shelf_id = new.shelf_id and (d.editions @> old.in_use) <> (d.editions @> new.in_use)
  join knowledge_facts f on f.area_id = d.area_id and f.document_id = d.id and f.state = 'approved'
  where g.area_id = new.area_id and g.base_id = new.id and g.state in ('fills', 'ready');
  return null;
end
$$;
create trigger version_of_facts_changed after update of in_use on knowledge_bases for each row when (old.in_use <> new.in_use) execute function versions_to_graphs();

grant select, insert, update, delete on fact_graphs, fact_graph_items, fact_graph_changes, fact_graph_differences to nexgile_agents;
-- after a restore from a backup nothing new gets a number that lies over there already
grant usage, update on sequence knowledge_things_id_seq, knowledge_facts_id_seq to nexgile_agents;

alter table fact_graphs enable row level security;
alter table fact_graphs force row level security;
create policy one_area on fact_graphs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table fact_graph_items enable row level security;
alter table fact_graph_items force row level security;
create policy one_area on fact_graph_items
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table fact_graph_changes enable row level security;
alter table fact_graph_changes force row level security;
create policy one_area on fact_graph_changes
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table fact_graph_differences enable row level security;
alter table fact_graph_differences force row level security;
create policy one_area on fact_graph_differences
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
