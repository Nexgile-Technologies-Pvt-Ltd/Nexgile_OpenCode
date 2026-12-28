-- 0092_knowledge_bases: documents of an area that many agents search in (KBS-2, #1995).
--
-- The documents of a base stand on a shelf of the search (0078_search, kind "base"), and version N of the base is edition N of its shelf. A change
-- makes the next version: it brings documents or takes some out, and answers when all of them are read. Nothing of an older version is changed by
-- it, so a run goes on with the version that it began with.

create table knowledge_bases (
  area_id text not null references areas (id),
  id text not null check (id ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' and length(id) <= 63),
  title text not null check (length(title) between 1 and 200),
  about text not null default '',
  owner text not null,                             -- a role: whoever has it approves versions
  editors text[] not null default '{}',            -- roles that may change documents, beside the owner
  searchers text[] not null default '{}',          -- roles that may search and read, beside those
  agents text[] not null default '{}',             -- packages whose agents and workflows may search in it. '*': all of the area
  needs_approval boolean not null default false,   -- a new version answers once the owner has approved it
  for_tests boolean not null default false,        -- a draft that somebody tries may search in it
  keep_days int not null default 365 check (keep_days between 1 and 3650), -- so long an old version can be opened and gone back to
  shelf_id uuid not null,
  -- Before it, a base had this name and was deleted: that one had versions up to this number. The new ones go on after it, so a number in the
  -- record of an old run never means another document
  starts_after int not null default 0 check (starts_after >= 0),
  latest int not null default 0,                   -- the newest version. The number of `starts_after`: none yet
  in_use int not null default 0,                   -- the one that answers
  changes int not null default 0,                  -- the number of the last change
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  changed_at timestamptz not null,
  told text check (told in ('waits', 'ends', 'over')), -- what its owner has heard last: a version waits, its approval ends soon, or is over
  message_id text,                                 -- of the emails that say so
  primary key (area_id, id),
  check (starts_after <= in_use and in_use <= latest),
  foreign key (area_id, shelf_id) references search_shelves (area_id, id)
);

create table knowledge_versions (
  area_id text not null,
  base_id text not null,
  number int not null check (number > 0),
  -- change: documents came, changed or went. back: the content of `back_to` again. refused: the content that answers, after the owner refused what waited
  what text not null check (what in ('change', 'back', 'refused')),
  back_to int,
  added int not null, changed int not null, removed int not null, -- documents, against the version before
  documents int not null, parts int not null, words bigint not null, -- in all
  named jsonb not null default '[]',               -- some of the documents that are different: [{"name", "title", "what": "added"}]
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  answers_from timestamptz,                        -- null: it waits for its owner, or was refused
  refused_at timestamptz,
  decided_by text,                                 -- the person who approved or refused it
  decided_at timestamptz,
  note text,
  approved_until date,                             -- agents may decide by it until this day. null: nobody has approved it
  is_gone boolean not null default false,          -- too old: its documents were deleted, unless a younger version has them too
  primary key (area_id, base_id, number),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade,
  check (answers_from is null or refused_at is null),
  check ((what = 'back') = (back_to is not null))
);

create table knowledge_changes (
  area_id text not null,
  base_id text not null,
  number int not null,
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  ended_at timestamptz,                            -- null: some of its documents are still being read
  version int,                                     -- the one that it has made. null: nothing was different
  put int not null default 0, removed int not null default 0, same int not null default 0, unreadable int not null default 0,
  primary key (area_id, base_id, number),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);
create index knowledge_changes_open_idx on knowledge_changes (area_id, base_id, number) where ended_at is null;

-- The documents of a change. After its end, only those stay that nobody could read, until they come again or are taken out.
create table knowledge_items (
  area_id text not null,
  id uuid not null,
  base_id text not null,
  change int not null,
  name text not null check (length(name) between 1 and 500), -- the document: it stays the same with a new text
  what text not null check (what in ('put', 'remove')),
  title text,                                      -- null: the document or its file says it
  address text,                                    -- where a person finds the original
  changed_on timestamptz,                          -- when it was changed where it comes from
  source text,                                     -- of what keeps it up to date by itself
  readers text[],                                  -- who may read it, as in `search_documents`
  says_readers boolean not null default false,     -- false: they stay as they are
  file_id text,
  state text not null check (state in ('waiting', 'read', 'unreadable', 'remove')),
  why text,                                        -- of an unreadable one
  document_id uuid,                                -- once it is read: it stands on the shelf, and in no edition yet
  beside int not null default 1,                   -- how many documents its change brings: one page does not wait until thousands are read
  held_by text,
  held_until timestamptz,
  tries int not null default 0,
  added_at timestamptz not null,
  primary key (area_id, id),
  unique (area_id, base_id, change, name),
  foreign key (area_id, base_id, change) references knowledge_changes (area_id, base_id, number) on delete cascade,
  check ((state = 'unreadable') = (why is not null)),
  check ((what = 'remove') = (state = 'remove'))
);
create index knowledge_items_waiting_idx on knowledge_items (area_id, beside, added_at, id) where state = 'waiting';
create index knowledge_items_name_idx on knowledge_items (area_id, base_id, name);

-- Who may read a document of a base today, for all of its versions. No row of `search_documents` says it, because a right that somebody has lost
-- must not live on in an old version. `readers`: "role:hr", "person:<id>". Null: whoever may search in the base.
alter table search_documents add column readers text[];

-- The emails to the owner of a base
alter table notices drop constraint notices_about_check;
alter table notices add constraint notices_about_check check (about in ('approval', 'question', 'stop', 'map', 'page', 'harm', 'base'));

-- A file of a base stays as long as its document does
alter table files add column base_id text;
alter table files drop constraint files_check3;
alter table files add constraint files_until_check check (state = 'gone' or (run_id is null and base_id is null) = (until is not null));
alter table files add constraint files_base_check check (base_id is null or run_id is null);

grant select, insert, update, delete on knowledge_bases, knowledge_versions, knowledge_changes, knowledge_items to nexgile_agents;

alter table knowledge_bases enable row level security;
alter table knowledge_bases force row level security;
create policy one_area on knowledge_bases
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_versions enable row level security;
alter table knowledge_versions force row level security;
create policy one_area on knowledge_versions
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_changes enable row level security;
alter table knowledge_changes force row level security;
create policy one_area on knowledge_changes
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_items enable row level security;
alter table knowledge_items force row level security;
create policy one_area on knowledge_items
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- As `parts_with_words` of 0078, for somebody who may not read each document. `p_readers`: what they are, as "role:hr" and "person:<id>".
create function parts_with_words_for(p_shelf uuid, p_edition int, p_asked text[], p_most int, p_readers text[]) returns table (asked int, document_id uuid, number int, length int)
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp set enable_seqscan = off as $$
declare
  a text := area_of_transaction();
begin
  for i in 1 .. coalesce(cardinality(p_asked), 0) loop
    return query
      with found as materialized (select p.area_id, p.document_id, p.number, p.length from search_parts p where p.words @@ p_asked[i]::tsquery)
      select i, f.document_id, f.number, f.length from found f join search_documents d on d.area_id = f.area_id and d.id = f.document_id
      where d.area_id = a and d.shelf_id = p_shelf and d.editions @> p_edition and (d.readers is null or d.readers && p_readers)
      limit p_most;
  end loop;
end
$$;
revoke all on function parts_with_words_for(uuid, int, text[], int, text[]) from public;
grant execute on function parts_with_words_for(uuid, int, text[], int, text[]) to nexgile_agents;
