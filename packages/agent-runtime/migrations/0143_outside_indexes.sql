-- An index of its own that a knowledge base keeps in a vector store of the company (KBS-7, #2000). docs/agents/company-index.md
--
-- The vectors stay here (0078_search), and what is in the store can be made again from them without asking a model. So nothing is lost with it.

create table outside_indexes (
  area_id text not null references areas (id),
  id uuid not null,
  base_id text not null,                           -- it stays when the base is gone, until the index over there is gone, too
  shelf_id uuid not null,                          -- a base that was deleted and made again is another one
  connection text not null,                        -- the setting that says where it is
  place text not null,                             -- a digest of that: after a change of the address this one is somewhere else
  whose text not null,                             -- the store and its address, for people
  name text not null check (length(name) between 1 and 200), -- which the Runtime has given it there
  model text not null,                             -- whose vectors are in it
  size int not null check (size > 0),              -- numbers of each vector
  -- begins: the store was asked to make it, or is about to be. fills: it is there, and nobody searches in it. ready: searches ask it.
  -- goes: it is to be taken away there. left: the Runtime cannot reach it any more, and a person has to take it away
  state text not null check (state in ('begins', 'fills', 'ready', 'goes', 'left')),
  whole_to int not null default 0,                 -- of all versions up to this one, everything is in it
  made_at timestamptz not null,
  changed_at timestamptz not null,                 -- its state
  held_by text,
  held_until timestamptz,                          -- one program at a time writes there
  failures int not null default 0 check (failures >= 0), -- so often in a row it did not work
  next_at timestamptz,                             -- nobody tries again before that
  problem text,                                    -- the last thing that did not work, in a whole sentence
  primary key (area_id, id)
);
create index outside_indexes_base_idx on outside_indexes (area_id, base_id);

-- The documents of which the parts are in it, with what stands there beside them.
create table outside_documents (
  area_id text not null,
  index_id uuid not null,
  document_id uuid not null,                       -- it stays when the document is gone, until its parts over there are gone, too
  numbers int[] not null,                          -- of its parts
  since int not null,
  until int not null,                              -- the versions in which it is found: from this one on, and before that one
  readers text not null,                           -- a digest of who may read it
  primary key (area_id, index_id, document_id),
  foreign key (area_id, index_id) references outside_indexes (area_id, id) on delete cascade
);

grant select, insert, update, delete on outside_indexes, outside_documents to nexgile_agents;

alter table outside_indexes enable row level security;
alter table outside_indexes force row level security;
create policy one_area on outside_indexes
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table outside_documents enable row level security;
alter table outside_documents force row level security;
create policy one_area on outside_documents
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
