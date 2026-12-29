-- 0159_knowledge_facts: what the documents of a knowledge base say about things, and how they belong together (KBS-9, #2002). docs/agents/knowledge-facts.md

-- The kinds of things and links that the owner of a base has approved. Nothing else is read out of a document, and no question goes over another link.
create table knowledge_fact_maps (
  area_id text not null,
  base_id text not null,
  kinds jsonb not null default '[]',               -- [{"id": "part", "title": "Part", "about": "…"}]
  links jsonb not null default '[]',               -- [{"id": "built_into", "title": "is built into", "back": "contains", "from": "part", "to": "unit", "one": "to"}]
  trusted text[] not null default '{}',            -- sources whose facts nobody has to look at: the id of a source, or 'hand' for what people and programs bring
  trusted_by text,                                 -- the person who has set this rule: they approve what it lets in
  version int not null check (version > 0),        -- for two people who change it at once
  changed_by text not null,
  changed_at timestamptz not null,
  compared int not null default 0,                 -- the version of the base with whose texts the facts were compared last
  held_by text,                                    -- who compares
  held_until timestamptz,
  primary key (area_id, base_id),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);

-- One name of a thing. The same name of the same kind is the same thing. Other names of it point to one of them, which stands for all.
create table knowledge_things (
  area_id text not null,
  base_id text not null,
  id bigint generated always as identity,
  kind text not null check (length(kind) between 1 and 63),
  name text not null check (length(name) between 1 and 300), -- as a document writes it
  key text not null,                               -- of the name, without the capital letters and spaces
  loose text not null,                             -- also without the form of the company, accents and signs: two with the same one can be the same thing
  root_id bigint not null,                         -- the name that stands for the thing. Its own id: nobody has joined it with another one
  made_at timestamptz not null,
  primary key (area_id, id),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);
create unique index knowledge_things_key_idx on knowledge_things (area_id, base_id, md5(key), kind);
create index knowledge_things_loose_idx on knowledge_things (area_id, base_id, md5(loose));
create index knowledge_things_root_idx on knowledge_things (area_id, root_id);
create index knowledge_things_name_idx on knowledge_things (area_id, base_id, (left(key, 100)) text_pattern_ops, id);

-- Two names that can mean the same thing, and what a person has said about them.
create table knowledge_thing_pairs (
  area_id text not null,
  base_id text not null,
  one_id bigint not null,
  two_id bigint not null,
  why text not null check (why in ('spelling', 'said')), -- said: a document names both for one thing
  state text not null default 'open' check (state in ('open', 'same', 'two')),
  decided_by text,
  decided_at timestamptz,
  primary key (area_id, one_id, two_id),
  foreign key (area_id, one_id) references knowledge_things (area_id, id) on delete cascade,
  foreign key (area_id, two_id) references knowledge_things (area_id, id) on delete cascade,
  check (one_id < two_id),
  check ((state = 'open') = (decided_by is null)),
  check ((state = 'open') = (decided_at is null))
);
create index knowledge_thing_pairs_two_idx on knowledge_thing_pairs (area_id, two_id);
create index knowledge_thing_pairs_list_idx on knowledge_thing_pairs (area_id, base_id, state, one_id, two_id);

-- What one text of a document says. A newer text of the same document has facts of its own: those whose words still stand there keep who approved them.
create table knowledge_facts (
  area_id text not null,
  base_id text not null,
  id bigint generated always as identity,
  document_id uuid not null,
  from_id bigint not null,
  link text not null check (length(link) between 1 and 63),
  to_id bigint not null,
  words text not null check (length(words) between 1 and 2000), -- exactly as they stand in the document
  part int not null check (part > 0),              -- the first part of the text with these words
  place text not null,                             -- of this part: the page, or the headings
  state text not null check (state in ('draft', 'approved', 'refused', 'gone')), -- gone: it was approved, and a newer text of the document does not say it any more
  by_rule boolean not null default false,          -- nobody has looked at it: the document comes from a trusted source
  decided_by text,
  decided_at timestamptz,
  reading int,                                     -- the reading that has found it
  made_at timestamptz not null,
  primary key (area_id, id),
  unique (area_id, document_id, from_id, link, to_id),
  foreign key (area_id, document_id) references search_documents (area_id, id) on delete cascade,
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade,
  foreign key (area_id, from_id) references knowledge_things (area_id, id),
  foreign key (area_id, to_id) references knowledge_things (area_id, id),
  check (from_id <> to_id),
  check ((state = 'draft') = (decided_by is null)),
  check ((state = 'draft') = (decided_at is null))
);
create index knowledge_facts_from_idx on knowledge_facts (area_id, from_id, link) include (to_id, document_id, state);
create index knowledge_facts_to_idx on knowledge_facts (area_id, to_id, link) include (from_id, document_id, state);
create index knowledge_facts_state_idx on knowledge_facts (area_id, base_id, state, document_id);

-- A model reads documents, and writes down what they say about the approved kinds. One at a time for a base.
create table knowledge_fact_readings (
  area_id text not null,
  base_id text not null,
  number int not null check (number > 0),
  state text not null check (state in ('open', 'paused', 'done', 'stopped')),
  why text,                                        -- it is paused: no_money, no_model, no_price, away, full, stopped_area, or a person has said so: person
  most_usd numeric not null check (most_usd > 0),  -- it never spends more
  usd numeric not null default 0 check (usd >= 0), -- spent, or set aside for a call that is on its way
  documents int not null default 0,
  documents_read int not null default 0,
  parts int not null default 0,
  parts_read int not null default 0,
  calls int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  found int not null default 0,                    -- new facts
  approved int not null default 0,                 -- of them, by the rule
  known int not null default 0,                    -- the same text had said them already
  dropped int not null default 0,                  -- a model wrote them, and they are of no approved kind, or their words are not in the text
  kept_back int not null default 0,                -- texts that the rules of the area keep from a model
  unread int not null default 0,                   -- texts to which no answer came that can be read
  rests int not null default 0,                    -- so often in a row the model did not answer
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  ended_at timestamptz,
  held_by text,
  held_until timestamptz,                          -- without `held_by`: nobody goes on with it before that
  primary key (area_id, base_id, number),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);
create unique index knowledge_fact_readings_one_idx on knowledge_fact_readings (area_id, base_id) where state in ('open', 'paused');

create table knowledge_fact_documents (
  area_id text not null,
  base_id text not null,
  reading int not null,
  document_id uuid not null,
  parts int not null check (parts >= 0),
  parts_read int not null default 0 check (parts_read >= 0), -- what comes after them is still to be read
  tries int not null default 0,                    -- so many programs have begun the next text and written nothing down
  is_read boolean not null default false,
  primary key (area_id, base_id, reading, document_id),
  foreign key (area_id, base_id, reading) references knowledge_fact_readings (area_id, base_id, number) on delete cascade,
  foreign key (area_id, document_id) references search_documents (area_id, id) on delete cascade
);
create index knowledge_fact_documents_open_idx on knowledge_fact_documents (area_id, base_id, reading) where not is_read;
create index knowledge_fact_documents_document_idx on knowledge_fact_documents (area_id, document_id);

-- A text whose facts were compared with those of the text before it.
create table knowledge_fact_compared (
  area_id text not null,
  document_id uuid not null,
  base_id text not null,
  before_id uuid not null,
  still int not null,                              -- so many facts still stand there
  gone int not null,
  compared_at timestamptz not null,
  primary key (area_id, document_id),
  foreign key (area_id, document_id) references search_documents (area_id, id) on delete cascade
);

grant select, insert, update, delete on knowledge_fact_maps, knowledge_things, knowledge_thing_pairs, knowledge_facts, knowledge_fact_readings, knowledge_fact_documents, knowledge_fact_compared to nexgile_agents;
-- a new name stands for itself, so its number is needed before it is written
grant usage on sequence knowledge_things_id_seq to nexgile_agents;

alter table knowledge_fact_maps enable row level security;
alter table knowledge_fact_maps force row level security;
create policy one_area on knowledge_fact_maps
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_things enable row level security;
alter table knowledge_things force row level security;
create policy one_area on knowledge_things
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_thing_pairs enable row level security;
alter table knowledge_thing_pairs force row level security;
create policy one_area on knowledge_thing_pairs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_facts enable row level security;
alter table knowledge_facts force row level security;
create policy one_area on knowledge_facts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_fact_readings enable row level security;
alter table knowledge_fact_readings force row level security;
create policy one_area on knowledge_fact_readings
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_fact_documents enable row level security;
alter table knowledge_fact_documents force row level security;
create policy one_area on knowledge_fact_documents
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_fact_compared enable row level security;
alter table knowledge_fact_compared force row level security;
create policy one_area on knowledge_fact_compared
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
