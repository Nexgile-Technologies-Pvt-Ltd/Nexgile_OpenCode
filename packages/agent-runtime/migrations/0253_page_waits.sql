-- 0253_page_waits: the runs that wait until the scanned pages of a long file are read (STP-7, #2175). A program reads them behind the run, which holds nobody meanwhile.
-- docs/agents/files.md#a-long-scan

create table page_waits (
  area_id text not null,
  id text not null,                                -- the name of the signal that the run gets
  file_id text not null,
  run_id text not null,
  step_key text not null,                          -- the step that reads the file
  pages int[] not null check (cardinality(pages) > 0),  -- all pictures of the file that the step gets, also those that are read already
  asked_at timestamptz not null,
  told_at timestamptz,                             -- the signal is on its way. Then the row goes
  primary key (area_id, id),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create unique index page_waits_step_idx on page_waits (area_id, run_id, step_key) where told_at is null;
create index page_waits_run_idx on page_waits (area_id, run_id);
create index page_waits_file_idx on page_waits (area_id, file_id);

grant select, insert, update, delete on page_waits to nexgile_agents;

alter table page_waits enable row level security;
alter table page_waits force row level security;
create policy one_area on page_waits
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
