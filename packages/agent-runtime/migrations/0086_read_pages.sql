-- 0086_read_pages: the text of scans and photos (FIL-2, #2023). A program recognises it once for each page, and every step that needs it reads it here.

create table read_pages (
  area_id text not null,
  file_id text not null,                           -- of `files`, or of `question_files`
  page int not null check (page between 1 and 100000), -- a picture has one
  run_id text not null,                            -- to which the file belongs: with the values of this run, the text goes too
  state text not null check (state in ('reading', 'read', 'blank', 'failed')),
  busy_until timestamptz,                          -- a program reads it, and nobody else does until then
  tries int not null default 1 check (tries >= 1), -- how often a program has begun to read it
  why text check (why in ('too_much', 'broken')),  -- it was ended for its time or its memory, or it could not open the page
  words int not null default 0 check (words >= 0),
  unsure int not null default 0 check (unsure between 0 and words),
  certainty real not null default 0 check (certainty between 0 and 100),
  content bytea,                                   -- the words with their places, encrypted with the key of the case
  version int not null default 1 check (version >= 1), -- each word that a person corrects adds one
  read_at timestamptz,
  primary key (area_id, file_id, page),
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((state = 'reading') = (busy_until is not null)),
  check ((state = 'reading') = (read_at is null)),
  check ((state = 'failed') = (why is not null)),
  check ((state = 'read') = (content is not null))
);
create index read_pages_run_idx on read_pages (area_id, run_id);

grant select, insert, update, delete on read_pages to nexgile_agents;
alter table read_pages enable row level security;
alter table read_pages force row level security;
create policy one_area on read_pages
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
