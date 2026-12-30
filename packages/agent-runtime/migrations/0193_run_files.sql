-- 0193_run_files: the runs that a filter finds, as a file that somebody saves (SEE-2, #2195). docs/agents/console.md#the-list-as-a-file
--
-- A program makes it beside its other work: first it writes down which rows go into it, all at the same moment, and then the lines of 1,000 rows after
-- the other. So a file has no row twice and lacks none because runs go on meanwhile, and whoever goes on after a killed program begins behind the last
-- 1,000 that are there. A day after it is ready, it is deleted.
create table run_files (
  area_id text not null references areas (id),
  id uuid not null,
  made_for_kind text not null check (made_for_kind in ('person', 'access_key')),
  made_for text not null,                          -- the person, or the access key
  asked_at timestamptz not null,                   -- it has the runs that were there then
  asked jsonb not null check (jsonb_typeof(asked) = 'object'), -- the filter with its times, the rows, their order, the columns, the kind of file, and what whoever asked may see
  state text not null default 'waiting' check (state in ('waiting', 'working', 'done', 'failed')),
  rows int check (rows >= 0),                      -- so many go into it. Null: nobody has looked yet
  is_cut boolean not null default false,           -- the filter finds more rows than a file can have
  parts int not null default 0 check (parts >= 0), -- so many are written
  written int not null default 0 check (written >= 0), -- so many rows are in them
  bytes bigint not null default 0 check (bytes >= 0),
  ended_at timestamptz,
  ends_at timestamptz,                             -- nobody opens it after that
  program text,                                    -- which one works on it, and until when it has said so
  taken_until timestamptz,
  takes int not null default 0,
  ciphertext bytea not null,                       -- the key of the parts
  key_id text not null,
  primary key (area_id, id),
  check ((state in ('done', 'failed')) = (ended_at is not null)),
  check ((state = 'working') = (taken_until is not null)),
  check ((state in ('done', 'failed')) = (ends_at is not null))
);
create index run_files_open_idx on run_files (area_id, asked_at, id) where state in ('waiting', 'working');
create index run_files_mine_idx on run_files (area_id, made_for, made_for_kind, asked_at desc);

create table run_file_parts (
  area_id text not null,
  file_id uuid not null,
  number int not null check (number >= 0),
  keys jsonb not null check (jsonb_typeof(keys) = 'array'), -- the runs or the cases of its rows, in their order
  body bytea,                                      -- compressed, then encrypted. Null: not written yet
  primary key (area_id, file_id, number),
  foreign key (area_id, file_id) references run_files (area_id, id) on delete cascade
);

grant select, insert, update, delete on run_files, run_file_parts to nexgile_agents;
do $$
declare
  named text;
begin
  foreach named in array array['run_files', 'run_file_parts'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;
