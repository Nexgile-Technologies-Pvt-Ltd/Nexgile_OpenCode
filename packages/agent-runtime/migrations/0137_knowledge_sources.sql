-- Sources that keep the documents of a knowledge base up to date by themselves (KBS-6, #1999). docs/agents/knowledge-bases.md

-- A website, or another place outside. `id` stands in `about->>'source'` of each document that it has brought.
create table knowledge_sources (
  area_id text not null,
  id uuid not null,
  base_id text not null,
  kind text not null check (length(kind) between 1 and 40),
  title text not null check (length(title) between 1 and 200),
  settings jsonb not null,                         -- of its kind, for a website: {"start": [], "take": [], "leave": [], "depth": 4, "most": 2000, "files": false, "connection": null}
  repeats text,                                    -- five fields of a schedule, in the time zone of the area. Null: only when somebody asks for it
  time_zone text not null,                         -- of the area, when `next_at` was reckoned
  next_at timestamptz,                             -- null: it is paused, or does not repeat
  paused_at timestamptz,
  paused_by text,
  readings int not null default 0,                 -- the number of the last one
  from_new boolean not null default false,         -- the next one takes every page again, also those that say that nothing has changed
  failures int not null default 0 check (failures >= 0), -- so many readings in a row that came to no good end
  message_id uuid,                                 -- the email that has told the owner so. Null: there is nothing to tell
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  changed_at timestamptz not null,                 -- its settings, for two people who change them at once
  primary key (area_id, id),
  foreign key (area_id, base_id) references knowledge_bases (area_id, id) on delete cascade
);
create index knowledge_sources_base_idx on knowledge_sources (area_id, base_id);
create index knowledge_sources_next_idx on knowledge_sources (area_id, next_at) where next_at is not null;
create unique index knowledge_sources_message_idx on knowledge_sources (area_id, message_id) where message_id is not null;

-- One look at all of a source, with what came of it.
create table knowledge_readings (
  area_id text not null,
  source_id uuid not null,
  number int not null check (number > 0),
  state text not null check (state in ('open', 'done', 'in_part', 'failed', 'stopped')),
  from_new boolean not null,
  asked_as text not null check (asked_as in ('person', 'access_key', 'system')), -- system: by its schedule
  asked_by text not null,
  begun_at timestamptz not null,
  started_at timestamptz,                          -- when the first program took it
  ended_at timestamptz,
  why text,                                        -- it came to no good end: no_answer, busy, too_long, connection, no_room
  about_why text,                                  -- more about it, such as the status that the site gave
  is_cut boolean not null default false,           -- there were more pages than it may take
  hosts text[] not null,                           -- which sites it asks: one program at a time asks a site
  counts jsonb,                                    -- how many pages are in each group of the report
  change int,                                      -- of the base, with everything that is new
  rests int not null default 0,                    -- so often in a row the site had to be left alone for a while
  held_by text,
  held_until timestamptz,                          -- without `held_by`: nobody goes on with it before that
  primary key (area_id, source_id, number),
  foreign key (area_id, source_id) references knowledge_sources (area_id, id) on delete cascade
);
create unique index knowledge_readings_open_idx on knowledge_readings (area_id, source_id) where state = 'open';

-- Every address that a website has, as the last reading has found it. No text of a page.
create table knowledge_source_pages (
  area_id text not null,
  source_id uuid not null,
  address text not null check (length(address) between 1 and 1000), -- the name of its document, too
  depth int not null check (depth >= 0),           -- so many clicks away from the first page
  found_on text,                                   -- the page with the link to it. Null: somebody has named it as a first page
  place bigint not null generated always as identity, -- in the order in which they were found
  reading int not null,                            -- the last one that wants to ask for it
  turn int not null,                               -- when it is asked: first pages, then those of before, and then the new ones, those with few clicks first
  linked int not null default 0,                   -- the last reading that has found a link to it
  asked int,                                       -- the last one that has asked for it
  is_known boolean not null default false,         -- the base has the text of `mark`. Then the site is asked whether the page is another one since
  said text,                                       -- what came of it: page, same, moved, gone, closed, broken, other
  why text,
  status int,
  leads_to text,
  canonical text,                                  -- the address that the page names as its own
  title text,
  digest text,                                     -- of its text: two addresses with one text are one page
  mark text,                                       -- of all that goes into the document. The document has it, too
  etag text,
  modified text,
  changed_on timestamptz,
  file_id text,                                    -- with its new text, until the reading is over
  marks text[] not null default '{}',              -- what looks like an order to a model
  about jsonb,                                     -- for the document: {"notes": [], "noticed": [], "anchors": {}}
  result text,                                     -- its group in the report of the last reading that came to an end
  result_why text,
  same_as text,                                    -- the address of the same page
  missed int not null default 0 check (missed >= 0), -- so many readings in a row could not read it
  change int,                                      -- of the base, which has brought or taken out its text
  brought text,                                    -- the mark of the text that has come into the base last, whatever its owner has said to it
  left_out_by text,                                -- a person has taken its document out, and it does not come back
  left_out_at timestamptz,
  primary key (area_id, source_id, address),
  foreign key (area_id, source_id) references knowledge_sources (area_id, id) on delete cascade
);
create index knowledge_source_pages_next_idx on knowledge_source_pages (area_id, source_id, reading, turn, place);
create index knowledge_source_pages_result_idx on knowledge_source_pages (area_id, source_id, result, address);

-- What a source knows about a document beside its file: what its reader has left out, and where the headings stand in the page
alter table knowledge_items add column about jsonb;

grant select, insert, update, delete on knowledge_sources, knowledge_readings, knowledge_source_pages to nexgile_agents;

alter table knowledge_sources enable row level security;
alter table knowledge_sources force row level security;
create policy one_area on knowledge_sources
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_readings enable row level security;
alter table knowledge_readings force row level security;
create policy one_area on knowledge_readings
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_source_pages enable row level security;
alter table knowledge_source_pages force row level security;
create policy one_area on knowledge_source_pages
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
