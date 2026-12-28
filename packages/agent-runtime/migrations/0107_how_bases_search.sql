-- 0107_how_bases_search: each knowledge base says how its documents are cut and how it is searched (KBS-4, #1997). docs/agents/knowledge-bases.md
--
-- The settings are a part of a version, so a run goes on with those that it began with, and going back to a version brings its settings back too.
-- Another length of the parts needs another index. It is made beside the documents of before, on the same shelf and in no edition of it, while those go
-- on answering, and the next version has the new ones all at once.

-- As `SearchSettings` of store/knowledge-bases.ts. Of a base: for its next version and for what is read from now on. Null: from before this
-- migration, and it is cut and searched as it was then
alter table knowledge_bases add column settings jsonb;
alter table knowledge_versions add column settings jsonb;
-- settings: it has the documents of the version before, and is searched in another way
alter table knowledge_versions drop constraint knowledge_versions_what_check;
alter table knowledge_versions add constraint knowledge_versions_what_check check (what in ('change', 'back', 'refused', 'settings'));

-- What is known about a document beside its text: its country, its language, the day from which it holds. Each name and value as they are compared
-- (`comparable` of the package format): {"country": ["de", "at"]}. As people wrote them, they are in `about`
alter table search_documents add column fields jsonb not null default '{}';
-- How its text was cut: letters of a part, and how many of them stand in the next one again
alter table search_documents add column cut text not null default '1600/0';
-- What somebody says about the fields of a document of a change. Null: they stay as they are
alter table knowledge_items add column fields jsonb;

-- Settings that need another index. While it is made, the ones of before answer.
create table knowledge_rebuilds (
  area_id text not null,
  base_id text not null,
  settings jsonb not null,
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  answers boolean not null,                        -- its version answers at once: whoever wants it may approve versions, or nobody has to
  primary key (area_id, base_id),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);

-- The documents that are cut once more for it. Every one of the newest version whose text is cut in another way gets a row.
create table knowledge_rereads (
  area_id text not null,
  of uuid not null,                                -- the document as it is now
  base_id text not null,
  document_id uuid,                                -- once it is read: the same text in other parts, in no edition yet
  held_by text,
  held_until timestamptz,
  tries int not null default 0,
  added_at timestamptz not null,
  primary key (area_id, of),
  foreign key (area_id, of) references search_documents (area_id, id) on delete cascade,
  foreign key (area_id, base_id) references knowledge_rebuilds (area_id, base_id) on delete cascade
);
create index knowledge_rereads_waiting_idx on knowledge_rereads (area_id, added_at, of) where document_id is null;
create index knowledge_rereads_base_idx on knowledge_rereads (area_id, base_id);

-- What the answers cost that a model drafts to search with, for each base and day of the area.
create table knowledge_draft_costs (
  area_id text not null,
  base_id text not null,
  day date not null,
  usd numeric not null default 0 check (usd >= 0), -- with what is set aside for the ones that are being written
  drafts int not null default 0 check (drafts >= 0),
  primary key (area_id, base_id, day),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);

grant select, insert, update, delete on knowledge_rebuilds, knowledge_rereads to nexgile_agents;
-- what was spent stays spent: it goes only with its base
grant select, insert, update on knowledge_draft_costs to nexgile_agents;

alter table knowledge_rebuilds enable row level security;
alter table knowledge_rebuilds force row level security;
create policy one_area on knowledge_rebuilds
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_rereads enable row level security;
alter table knowledge_rereads force row level security;
create policy one_area on knowledge_rereads
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_draft_costs enable row level security;
alter table knowledge_draft_costs force row level security;
create policy one_area on knowledge_draft_costs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- As `parts_with_words` of 0096, of these documents alone: a search that takes only some of them has chosen them already, once for all of its words.
-- Parts with a frequent word are very many, so the documents are looked up in one table in the memory, and never one after another.
create function parts_with_words_among(p_documents uuid[], p_asked text[], p_most int) returns table (asked int, document_id uuid, number int, length int)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp set enable_seqscan = off set enable_nestloop = off set enable_mergejoin = off set enable_material = off as $$
declare
  a text := area_of_transaction();
begin
  return query
    with d as materialized (select u.id from unnest(p_documents) u (id))
    select q.i::int, f.document_id, f.number, f.length from unnest(p_asked) with ordinality q (one, i) cross join lateral (
      select p.document_id, p.number, p.length from search_parts p join d on d.id = p.document_id where p.words @@ q.one::tsquery and p.area_id = a limit p_most) f;
end
$$;
revoke all on function parts_with_words_among(uuid[], text[], int) from public;
grant execute on function parts_with_words_among(uuid[], text[], int) to nexgile_agents;
