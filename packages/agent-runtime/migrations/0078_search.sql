-- 0078_search: the search by meaning and by words over the documents that agents read (#1994).
--
-- A shelf holds documents that are searched together: those of a release, and later those of a knowledge base. A document on it never changes:
-- its next text is another row, and `editions` says in which editions of the shelf each of them stands. So whoever began with an edition goes
-- on finding what stood in it. Everything below a document goes with it in the same step.
--
-- The vectors are plain lists of numbers, so these tables need no extension. With pgvector, `migrateStore` makes the indexes over them that find
-- the nearest ones (store/vector-indexes.ts).

create table search_shelves (
  area_id text not null references areas (id),
  id uuid not null,
  kind text not null check (kind in ('release', 'base')),
  owner text not null,                             -- the digest of the release, or the id of the base
  made_at timestamptz not null,
  primary key (area_id, id),
  unique (area_id, kind, owner)
);

create table search_documents (
  area_id text not null,
  id uuid not null,
  shelf_id uuid not null,
  name text not null,                              -- it stays the same with a new text: documents/<id> of a package
  title text not null,
  digest text not null,                            -- of its parts: two with the same one are the same text
  about jsonb not null default '{}',               -- what an answer says beside the text: address, version, day of the change, notes
  parts int not null check (parts >= 0),
  words int not null check (words >= 0),           -- of all parts together
  editions int4multirange not null default '{[1,)}',
  primary key (area_id, id),
  foreign key (area_id, shelf_id) references search_shelves (area_id, id) on delete cascade
);
create index search_documents_shelf_idx on search_documents (area_id, shelf_id, name);
create index search_documents_digest_idx on search_documents (area_id, digest);

create table search_parts (
  area_id text not null,
  document_id uuid not null,
  number int not null check (number > 0),
  shelf_id uuid not null,
  length int not null,                             -- its words, counted
  place text not null,
  text text not null,
  words tsvector not null,                         -- each word once as the program cuts them, without a language, and the shelf as a word
  primary key (area_id, document_id, number),
  foreign key (area_id, document_id) references search_documents (area_id, id) on delete cascade
) with (toast_tuple_target = 128);
-- a search looks at the short columns of very many parts, and at the long ones of a few
alter table search_parts alter column text set storage external;
alter table search_parts alter column words set storage external;
create index search_parts_words_idx on search_parts using gin (words);
create index search_parts_shelf_idx on search_parts (area_id, shelf_id);

-- A shelf is read with one model at a time. Another model gets vectors of its own beside the first ones, and answers once it has all of them.
create table search_models (
  area_id text not null,
  shelf_id uuid not null,
  model text not null,                             -- names the model, its size and whose it is: vectors of two are never compared
  uses jsonb not null,                             -- the connection of the settings and the name of the model there, to ask it for the vector of a question
  made_at timestamptz not null,
  ready_at timestamptz,                            -- null: documents that were on the shelf at the beginning still wait
  primary key (area_id, shelf_id, model),
  foreign key (area_id, shelf_id) references search_shelves (area_id, id) on delete cascade
);

create table search_vectors (
  area_id text not null,
  document_id uuid not null,
  model text not null,
  number int not null,                             -- of the part
  shelf_id uuid not null,
  embedding real[] not null,
  primary key (area_id, document_id, model, number),
  foreign key (area_id, document_id, number) references search_parts (area_id, document_id, number) on delete cascade
);
-- numbers without a pattern: nothing is won by trying to make them smaller
alter table search_vectors alter column embedding set storage external;
create index search_vectors_shelf_idx on search_vectors (area_id, shelf_id, model);

-- What still has to get its vectors: a row goes when the document has all of them.
create table search_work (
  area_id text not null,
  document_id uuid not null,
  model text not null,
  shelf_id uuid not null,
  since timestamptz not null,
  held_until timestamptz,                          -- a program works on it until then, and says again and again that it goes on
  held_by text,
  gave_up boolean not null default false,          -- the model does not take some of its parts: those are found by their words alone
  primary key (area_id, document_id, model),
  foreign key (area_id, document_id) references search_documents (area_id, id) on delete cascade,
  foreign key (area_id, shelf_id, model) references search_models (area_id, shelf_id, model) on delete cascade
);
create index search_work_next_idx on search_work (area_id, model, since) where not gave_up;
create index search_work_shelf_idx on search_work (area_id, shelf_id, model);

grant select, insert, delete on search_shelves, search_parts, search_vectors to nexgile_agents;
grant select, insert, update, delete on search_documents, search_models, search_work to nexgile_agents;

alter table search_shelves enable row level security;
alter table search_shelves force row level security;
create policy one_area on search_shelves
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table search_documents enable row level security;
alter table search_documents force row level security;
create policy one_area on search_documents
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table search_parts enable row level security;
alter table search_parts force row level security;
create policy one_area on search_parts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table search_models enable row level security;
alter table search_models force row level security;
create policy one_area on search_models
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table search_vectors enable row level security;
alter table search_vectors force row level security;
create policy one_area on search_vectors
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table search_work enable row level security;
alter table search_work force row level security;
create policy one_area on search_work
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- PostgreSQL asks no index for words before it has asked the policy above for each row, because the comparison of words could tell something about
-- a row that nobody may see. So the owner of the tables, whom no program uses for its work, may read the parts without it, and does it in this one
-- function, which gives the parts of the area of the transaction alone.
create policy found_by_words on search_parts for select to current_user using (true);

-- For each of `p_asked`, a search for the shelf together with one word or several, at most `p_most` parts of an edition of the shelf that have it.
-- The index of the words is the only way to them: a plan that reads each part would be the slowest one, whatever PostgreSQL thinks of it.
create function parts_with_words(p_shelf uuid, p_edition int, p_asked text[], p_most int) returns table (asked int, document_id uuid, number int, length int)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp set enable_seqscan = off as $$
declare
  a text := area_of_transaction();
begin
  for i in 1 .. coalesce(cardinality(p_asked), 0) loop
    return query
      with found as materialized (select p.area_id, p.document_id, p.number, p.length from search_parts p where p.words @@ p_asked[i]::tsquery)
      select i, f.document_id, f.number, f.length from found f join search_documents d on d.area_id = f.area_id and d.id = f.document_id
      where d.area_id = a and d.shelf_id = p_shelf and d.editions @> p_edition
      limit p_most;
  end loop;
end
$$;
revoke all on function parts_with_words(uuid, int, text[], int) from public;
grant execute on function parts_with_words(uuid, int, text[], int) to nexgile_agents;
