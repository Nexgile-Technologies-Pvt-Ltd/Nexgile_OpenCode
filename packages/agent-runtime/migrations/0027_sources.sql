-- 0027_sources: the watch over the databases, services and documents that the entries of the business map rest on (ONT-7, #1393).

-- When a source was looked at, and when it is looked at again. Several programs share it, so that one of them looks.
create table source_looks (
  area_id text not null references areas (id),
  kind text not null check (kind in ('database', 'service', 'document')),
  source text not null,                            -- the name of the connection or of the document
  entries text not null,                           -- a sum of the entries that the look was for: with others it is looked at again at once
  started_at timestamptz not null,
  next_at timestamptz not null,                    -- while a look is at work: when another program may take it over
  unseen_since timestamptz not null,               -- the last look that saw the source, or the first try when none did
  failures int not null default 0 check (failures >= 0), -- since then
  why text,                                        -- the reason of the last failure
  unclear text,                                    -- a sum of the entries of which the last look could tell nothing; null: of each it could
  message_id text,                                 -- of the emails that say that nobody can look at it; null: nobody was told
  primary key (area_id, kind, source)
);

-- What an entry needs of a source, as it was when the entry was right: a column with its type, a field of an answer, a sentence. No value of
-- a row and nothing of a case.
create table entry_facts (
  area_id text not null references areas (id),
  package text not null,
  entry text not null,                             -- 'action/<id>', 'rule/<id>'
  kind text not null,
  source text not null,
  digest text not null,                            -- of the content of the entry that was approved: with another one the facts are taken anew
  facts jsonb not null,
  accepted jsonb not null,                         -- the names of changes with which the owner has said that the entry is right all the same
  taken_at timestamptz not null,
  primary key (area_id, package, entry, kind, source)
);

-- An entry whose source has changed, or whose last day is over. The row goes when the source is right again or the owner confirms.
create table entry_findings (
  area_id text not null references areas (id),
  package text not null,
  entry text not null,
  kind text not null check (kind in ('database', 'service', 'document', 'dates')),
  source text not null,                            -- empty for 'dates'
  digest text not null,
  title text not null,
  owner text not null,                             -- a role, or 'person:' and a name, as the package says
  state text not null check (state in ('waiting', 'asked', 'stopped')),
  seen text not null,                              -- names all changes together: a confirmation says it, so that nobody confirms what they have not read
  changes jsonb not null,
  evidence jsonb,                                  -- what the look found; null for 'dates'
  used_by jsonb not null,                          -- the workflows and agents that rest on the entry
  found_at timestamptz not null,
  until timestamptz,                               -- 'waiting': the second look. 'asked': the entry is used until then
  told_at timestamptz,
  message_id text,                                 -- of the emails that say it
  primary key (area_id, package, entry, kind, source),
  check ((state = 'stopped') or (until is not null))
);
create index entry_findings_message_idx on entry_findings (area_id, message_id) where message_id is not null;

grant select, insert, update, delete on source_looks, entry_facts, entry_findings to nexgile_agents;

do $$
declare
  t text;
begin
  foreach t in array array['source_looks', 'entry_facts', 'entry_findings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, t);
  end loop;
end
$$;

-- The email to the owner of entries whose source has changed, and to owners and operators when nobody can look at a source.
alter table notices drop constraint notices_about_check;
alter table notices add constraint notices_about_check check (about in ('approval', 'question', 'stop', 'map'));
alter table notices drop constraint notices_kind_check;
alter table notices add constraint notices_kind_check check (kind in ('asked', 'remind', 'stand_in', 'answered', 'nobody', 'nobody_else', 'still_stopped', 'not_done', 'changed', 'no_look'));
