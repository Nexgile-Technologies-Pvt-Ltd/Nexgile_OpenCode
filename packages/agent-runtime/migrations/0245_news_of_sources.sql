-- A change in a document system is in the answers within minutes (KNW-7, #2161). docs/agents/document-systems.md

alter table knowledge_sources
  add column at_once boolean not null default true; -- what changes there is taken over within minutes. False: only when the source is read by its schedule

-- Why a reading was begun, and what it has done to rights
alter table knowledge_readings
  add column because text check (because in ('notice', 'look')), -- null: its schedule, or somebody who asked for it
  add column heard int not null default 0 check (heard >= 0),    -- so many notices came for it
  add column heard_at timestamptz,                               -- the first one of them
  add column rights int not null default 0 check (rights >= 0),  -- documents that others may read now
  add column groups int not null default 0 check (groups >= 0),  -- groups with other people in them now
  add column one_name text,                                      -- one of the documents that it has brought in or taken out: what its system calls it, never its title
  add column one_what text check (one_what in ('put', 'remove')),
  add column changed_at timestamptz,                             -- when the first of its documents was changed there, after the reading before it
  add column is_news boolean not null default false;             -- it has brought something, or has seen other rights, and was not the first one

-- A place of a document system of which notices are wanted. Several sources can read folders of one library, and Microsoft allows one subscription for it
create table knowledge_source_watches (
  area_id text not null,
  id uuid not null,
  system text not null check (length(system) between 1 and 40),
  connection text not null,
  place text not null check (length(place) between 1 and 1000),   -- as the system names it, such as the root of a library
  state text not null default 'asked' check (state in ('asked', 'arrive', 'none')),
  why text,                                                       -- why none arrive, or why somebody has to look whether they do
  about_why text,                                                 -- a word of the system
  since timestamptz not null,                                     -- of the state
  next_at timestamptz not null,                                   -- when somebody asks for them, renews them, or looks whether they still come
  last_at timestamptz,                                            -- the last notice
  taken bigint not null default 0 check (taken >= 0),
  refused bigint not null default 0 check (refused >= 0),         -- without the right proof
  repeated bigint not null default 0 check (repeated >= 0),       -- a number that was there already
  primary key (area_id, id),
  unique (area_id, connection, place)
);
create index knowledge_source_watches_next_idx on knowledge_source_watches (area_id, next_at);

-- What the system over there has of it: Microsoft calls it a subscription, and Google a channel. Two of them while a new one takes the place of the old one
create table knowledge_source_channels (
  area_id text not null,
  id uuid not null,                                -- stands in each notice
  watch_id uuid not null,
  proof text not null check (length(proof) = 64),  -- sha-256 of the secret that each notice has to bring
  address text not null,                           -- of this Runtime, to which the notices go
  there text,                                      -- its number over there. Null: nobody has heard it yet
  about_there text,                                -- what else it takes to end it
  made_at timestamptz not null,
  asked_at timestamptz not null,                   -- when it was asked for, or renewed. It lasts from then on
  ends_at timestamptz,
  begun_at timestamptz,                            -- the system has reached the address
  last_number bigint,                              -- the highest one, where the system counts its notices
  seen text[] not null default '{}',               -- the numbers or names of the last ones
  leaves_at timestamptz,                           -- it is to end over there, and nobody hears it any more after that
  primary key (area_id, id),
  foreign key (area_id, watch_id) references knowledge_source_watches (area_id, id) on delete cascade
);
create index knowledge_source_channels_watch_idx on knowledge_source_channels (area_id, watch_id);

-- Of a source of a document system: when somebody asks next whether something is new, and what was heard of it
create table knowledge_source_news (
  area_id text not null,
  source_id uuid not null,
  watch_id uuid,                                   -- its notices. Null: `why` says why there are none
  why text,
  tend_at timestamptz default now(),               -- its settings are new, and somebody has to see which notices it needs. Null: that is done
  look_at timestamptz,                             -- the next short question to the system. Null: none, because notices arrive, or it is not read by itself
  looked_at timestamptz,                           -- the last one
  mark bytea,                                      -- encrypted: where things were when the last listing began, for systems without a marker
  mark_key text,
  heard int not null default 0 check (heard >= 0), -- notices that no reading has taken up yet
  heard_at timestamptz,                            -- the first one of them
  rights_at timestamptz,                           -- when somebody saw last that others may read a document now
  primary key (area_id, source_id),
  foreign key (area_id, source_id) references knowledge_sources (area_id, id) on delete cascade,
  foreign key (area_id, watch_id) references knowledge_source_watches (area_id, id) on delete set null (watch_id)
);
create index knowledge_source_news_tend_idx on knowledge_source_news (area_id, tend_at) where tend_at is not null;
create index knowledge_source_news_look_idx on knowledge_source_news (area_id, look_at) where look_at is not null;
create index knowledge_source_news_watch_idx on knowledge_source_news (area_id, watch_id) where watch_id is not null;

grant select, insert, update, delete on knowledge_source_watches, knowledge_source_channels, knowledge_source_news to nexgile_agents;

alter table knowledge_source_watches enable row level security;
alter table knowledge_source_watches force row level security;
create policy one_area on knowledge_source_watches
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_source_channels enable row level security;
alter table knowledge_source_channels force row level security;
create policy one_area on knowledge_source_channels
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_source_news enable row level security;
alter table knowledge_source_news force row level security;
create policy one_area on knowledge_source_news
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
