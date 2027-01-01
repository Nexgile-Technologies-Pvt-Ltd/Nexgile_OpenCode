-- 0233_page_pieces: everything on a page that is a picture (BLD-4, #2203): what is written by hand, tables, formulas, charts, stamps, signatures, pictures
-- and tick boxes, beside the words of `read_pages`. docs/agents/files.md

create table page_pieces (
  area_id text not null,
  file_id text not null,                           -- of `files`, or of `question_files`
  page int not null check (page between 1 and 100000), -- a picture has one
  run_id text,                                     -- to which the file belongs: with the values of this run, the pieces go too. Null: of a file of a knowledge base
  state text not null check (state in ('reading', 'waiting', 'read', 'failed')),
  busy_until timestamptz,                          -- a program reads it, and nobody else does until then
  due_at timestamptz,                              -- who reads it was away: it is asked again then
  tries int not null default 1 check (tries >= 1), -- how often a program has begun to read it
  why text check (why in ('too_much', 'broken', 'not_allowed', 'no_money', 'too_many', 'away')),
  reader text not null default '',                 -- `here`: the small models of this machine. Else the role of the model in the settings of the area
  model text,                                      -- the connection and the name of the model or of the service
  pieces int not null default 0 check (pieces >= 0),
  unsure_pieces int not null default 0 check (unsure_pieces between 0 and pieces),
  words int not null default 0 check (words >= 0), -- of the pieces and of `read_pages` together, as an agent gets them
  unsure int not null default 0 check (unsure between 0 and words),
  certainty numeric(5, 2) not null default 0,
  cost_usd numeric(18, 9) not null default 0 check (cost_usd >= 0), -- of all its readings together
  held_usd numeric(18, 9) not null default 0 check (held_usd >= 0), -- set aside for the one that goes on now
  content bytea,                                   -- the pieces with their places, encrypted as the words are. While it is read again, those of before
  version int not null default 1 check (version >= 1), -- each piece that a person puts right adds one, and so does each reading
  read_at timestamptz,
  primary key (area_id, file_id, page),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((state = 'reading') = (busy_until is not null)),
  check ((state = 'waiting') = (due_at is not null)),
  check (state <> 'failed' or why is not null),
  check (state <> 'read' or (content is not null and read_at is not null and why is null))
);
create index page_pieces_run_idx on page_pieces (area_id, run_id);
create index page_pieces_due_idx on page_pieces (area_id, due_at) where state = 'waiting';

-- What this may cost on a day is set aside before a page is sent, and what it did cost takes its place.
create table page_reading_costs (
  area_id text not null references areas (id),
  day date not null,                               -- in the time zone of the area
  usd numeric(18, 9) not null default 0 check (usd >= 0),
  pages int not null default 0 check (pages >= 0),
  primary key (area_id, day)
);

-- How well the pages of the made-up test are read here. The pages are drawn when they are needed, and none is kept.
create table page_reading_tests (
  area_id text not null references areas (id),
  id text not null,
  state text not null check (state in ('running', 'done', 'stopped', 'failed')),
  reader text not null,
  model text,
  pages int not null check (pages between 1 and 200), -- so many are read
  done int not null default 0 check (done >= 0),
  score jsonb not null default '{}'::jsonb,        -- what is right, and out of how many, for each kind
  ms bigint not null default 0,
  cost_usd numeric(18, 9) not null default 0,
  most_usd numeric(18, 9),
  busy_until timestamptz,
  why text,
  begun_by text not null,
  begun_at timestamptz not null,
  ended_at timestamptz,
  primary key (area_id, id)
);
create unique index page_reading_tests_one_idx on page_reading_tests (area_id) where state = 'running';
create index page_reading_tests_idx on page_reading_tests (area_id, begun_at desc);

grant select, insert, update, delete on page_pieces, page_reading_tests to nexgile_agents;
grant select, insert, update on page_reading_costs to nexgile_agents;
alter table page_pieces enable row level security;
alter table page_pieces force row level security;
create policy one_area on page_pieces
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table page_reading_costs enable row level security;
alter table page_reading_costs force row level security;
create policy one_area on page_reading_costs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table page_reading_tests enable row level security;
alter table page_reading_tests force row level security;
create policy one_area on page_reading_tests
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
