-- Documents of SharePoint, Google Drive, Confluence and Notion in a knowledge base, with those who may read them there (KBS-8, #2001). docs/agents/document-systems.md

-- Of a source: where the next listing begins, and from when on somebody has to have asked who may read a document
alter table knowledge_sources
  add column marker bytea,                         -- encrypted: it can hold a token of the system. Null: everything is listed
  add column marker_key text,
  add column rights_from timestamptz,              -- when the last whole reading began. A right that is older is asked for again before an answer
  add column rights_next_at timestamptz,           -- when somebody looks next for rights that were asked for long ago
  add column there_next_at timestamptz;            -- when it is read next. A website has that in `next_at`: a program of the release before reads everything as a website that it finds there

-- Of a reading: how far the listing is, so that another program goes on from there
alter table knowledge_readings
  add column kind text not null default 'website', -- of its source
  add column listing uuid,                         -- names what this one has listed
  add column marker bytea,
  add column marker_key text,
  add column is_listed boolean not null default false,
  add column is_full boolean not null default false, -- everything is listed, so what is not in it is gone
  -- a program of the release before would read a folder as a website without a page, and take out all of its documents
  add constraint knowledge_readings_holder_check check (kind = 'website' or held_by is null or held_by like 'there:%') not valid,
  add constraint knowledge_readings_hosts_check check (cardinality(hosts) > 0) not valid;

-- What is there now, as a listing has said it. The other columns say what the base has of it
alter table knowledge_source_pages
  add column there jsonb,                          -- {"id", "name", "parent", "folders", "url", "version", "at", "type", "size", "attachedTo", "leftOut"}. Null: it is gone
  add column listed uuid,                          -- the listing that has seen it last
  add column url text,                             -- where a person opens it
  add column folder text,                          -- the names of its folders
  add column readers text[],                       -- who may read it there, as search_documents.readers names them
  add column readers_at timestamptz,               -- when that was asked
  add column readers_why text;                     -- why nobody may read it for now

-- The folders and pages of a system with the one that each is in. No text of a page
create table knowledge_source_nodes (
  area_id text not null,
  source_id uuid not null,
  node_id text not null check (length(node_id) between 1 and 400),
  kind text not null check (kind in ('page', 'folder', 'attachment')),
  parent_id text,
  name text not null,
  url text,
  version text,
  modified_at timestamptz,
  made_at timestamptz,
  media_type text,
  size_bytes bigint check (size_bytes >= 0),
  listing uuid not null,                           -- the last one that has seen it
  asked_in uuid,                                   -- the last one that has asked what is below it
  shared_in uuid,                                  -- of a folder: the last one that has said that others may read now what is below it
  chosen boolean not null default false,           -- the source takes it
  folders jsonb not null default '[]',
  primary key (area_id, source_id, node_id),
  foreign key (area_id, source_id) references knowledge_sources (area_id, id) on delete cascade
);
create index knowledge_source_nodes_parent_idx on knowledge_source_nodes (area_id, source_id, parent_id);
create index knowledge_source_nodes_title_idx on knowledge_source_nodes (area_id, source_id, lower(left(name, 200))) where kind = 'page';

-- People and groups as a system knows them. Nothing here names somebody: Google's id of a person is their address, so an id is a digest like the address
create table knowledge_readers (
  area_id text not null,
  source_id uuid not null,
  number bigint not null generated always as identity, -- search_documents.readers names it as 'there:<number>'
  kind text not null check (kind in ('person', 'group')),
  external_id text not null check (length(external_id) = 64), -- sha-256 of the source, the kind and the id there
  address text,                                    -- of a person: sha-256 of the source and the address
  sign_in text,
  asked_at timestamptz,                            -- of a group, when its members were read. Of a person, when the address was
  why text,                                        -- of a group: its members are not known, or too many
  primary key (area_id, source_id, number),
  unique (area_id, source_id, kind, external_id),
  foreign key (area_id, source_id) references knowledge_sources (area_id, id) on delete cascade
);
create index knowledge_readers_address_idx on knowledge_readers (area_id, source_id, address) where address is not null;
create index knowledge_readers_sign_in_idx on knowledge_readers (area_id, source_id, sign_in) where sign_in is not null;

create table knowledge_reader_members (
  area_id text not null,
  source_id uuid not null,
  group_number bigint not null,
  member_number bigint not null,
  primary key (area_id, source_id, group_number, member_number),
  foreign key (area_id, source_id, group_number) references knowledge_readers (area_id, source_id, number) on delete cascade,
  foreign key (area_id, source_id, member_number) references knowledge_readers (area_id, source_id, number) on delete cascade
);
create index knowledge_reader_members_member_idx on knowledge_reader_members (area_id, source_id, member_number);

-- Readers of a document that has to be open in several places, such as a page below another one: whoever reads it stands in each layer
create table knowledge_reader_sets (
  area_id text not null,
  source_id uuid not null,
  name text not null,                              -- 's' with a digest of all that is in it. search_documents.readers names it as 'there:<name>'
  layer int not null check (layer >= 0),
  number bigint not null,
  primary key (area_id, source_id, name, layer, number),
  foreign key (area_id, source_id, number) references knowledge_readers (area_id, source_id, number) on delete cascade
);
create index knowledge_reader_sets_number_idx on knowledge_reader_sets (area_id, source_id, number);

grant select, insert, update, delete on knowledge_source_nodes, knowledge_readers, knowledge_reader_members, knowledge_reader_sets to nexgile_agents;

alter table knowledge_source_nodes enable row level security;
alter table knowledge_source_nodes force row level security;
create policy one_area on knowledge_source_nodes
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_readers enable row level security;
alter table knowledge_readers force row level security;
create policy one_area on knowledge_readers
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_reader_members enable row level security;
alter table knowledge_reader_members force row level security;
create policy one_area on knowledge_reader_members
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_reader_sets enable row level security;
alter table knowledge_reader_sets force row level security;
create policy one_area on knowledge_reader_sets
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
