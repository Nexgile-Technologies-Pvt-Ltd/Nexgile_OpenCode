-- 0269_records_in_documents: a knowledge base takes things of the company map, such as the customers of the CRM, and knows in which of its documents which of them
-- stand (#2475, USE-11). Kept is the key of a record, encrypted, with the part of the document, and nothing else of it. docs/agents/knowledge-facts.md
create table knowledge_record_kinds (
  area_id text not null,
  id uuid not null,
  base_id text not null,
  package text not null check (length(package) between 1 and 200),
  thing text not null check (length(thing) between 1 and 63),
  made_by text not null,                           -- the person with whose rights the list of the source is read
  made_at timestamptz not null,
  space text check (length(space) = 64),           -- which list and which rule the keys are of. Null: nobody has looked yet
  list_mark text check (length(list_mark) = 64),   -- of the list that the documents were compared with, by a key of this installation
  version int not null default 0,                  -- of the base that was compared
  looked_at timestamptz,
  next_at timestamptz not null,                    -- when it is compared again. Another version of the base does not wait for it
  held_by uuid,
  held_until timestamptz,
  tries int not null default 0 check (tries >= 0), -- so many looks in a row that came to no good end
  problem text check (length(problem) between 1 and 40), -- of the last look. Null: all is well
  problem_since timestamptz,
  records int not null default 0,                  -- in the list, when it was read last
  primary key (area_id, id),
  unique (area_id, base_id, package, thing),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);
create index knowledge_record_kinds_next_idx on knowledge_record_kinds (area_id, next_at);

-- A record of which a document speaks, or a name for which somebody has to say which one it is. It goes with the document, the kind and the base.
create table knowledge_document_records (
  area_id text not null,
  id bigint generated always as identity,
  kind_id uuid not null,
  document_id uuid not null,
  part int not null check (part > 0),
  state text not null check (state in ('sure', 'asked', 'none')), -- 'none': a person has said that it is none of them
  how text not null check (how in ('number', 'name', 'both', 'like', 'person')),
  mark text check (length(mark) = 64),             -- of the key, by a key of this installation: whoever has the key of a record finds its documents
  said_mark text not null check (length(said_mark) = 64), -- of the words in the document: what a person has said of them holds for the next text, too
  sealed bytea not null,                           -- {"keys": ["4711"], "said": "customer no. C-004711"}, encrypted
  key_id text not null,                            -- the key that encrypted it
  decided_by text,
  decided_at timestamptz,
  primary key (area_id, id),
  foreign key (area_id, kind_id) references knowledge_record_kinds (area_id, id) on delete cascade,
  foreign key (area_id, document_id) references search_documents (area_id, id) on delete cascade,
  check ((state = 'sure') = (mark is not null)),
  check ((decided_by is null) = (decided_at is null))
);
create index knowledge_document_records_mark_idx on knowledge_document_records (area_id, mark) where mark is not null;
create index knowledge_document_records_document_idx on knowledge_document_records (area_id, document_id);
create index knowledge_document_records_kind_idx on knowledge_document_records (area_id, kind_id, state, id);
create index knowledge_document_records_key_idx on knowledge_document_records (area_id, key_id, id);

grant select, insert, update, delete on knowledge_record_kinds, knowledge_document_records to nexgile_agents;

alter table knowledge_record_kinds enable row level security;
alter table knowledge_record_kinds force row level security;
create policy one_area on knowledge_record_kinds
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_document_records enable row level security;
alter table knowledge_document_records force row level security;
create policy one_area on knowledge_document_records
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
