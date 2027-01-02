-- 0340_start_lists: a person begins a run for each line of a table (#2215). docs/agents/start-lists.md
--
-- A list has the lines of the table with the numbers that they have there. A program begins them one after the other, as if the person had pressed the button
-- for each of them. What stands in a line is only kept until its run is there: from then on the run has it, with its class, its time and its deletion.
create table start_lists (
  area_id text not null references areas (id),
  id uuid not null,                                -- of whoever asks: the same one twice is one list
  name text not null check (length(name) between 1 and 200),
  start text not null,                             -- the start of a workflow that people press: 'refunds.refund.by-hand'
  package text not null,
  workflow text not null,
  made_by text not null references people (id),    -- each run is started by this person, with the roles that they have in that moment
  made_at timestamptz not null,
  in_their_name boolean not null,
  class text,                                      -- what the person says of each of the cases, as in the form of one
  connections jsonb check (jsonb_typeof(connections) = 'object'),
  columns jsonb not null check (jsonb_typeof(columns) = 'array'), -- [{"field": "amount", "column": "Betrag"}]: which column has filled which field
  lines int not null check (lines >= 1),
  first int check (first >= 1),                    -- so many begin, and then it waits until somebody has looked at them. Null: all begin
  state text not null check (state in ('going', 'held', 'over')),
  why text check (why in ('first', 'person', 'no_right', 'unreadable', 'refused', 'many_refused', 'many_failed', 'restored', 'stopped', 'too_long')), -- why it is held, or over before its last line
  refusal text,                                    -- what the start said, when it is held because no line can begin
  since timestamptz not null,                      -- it stands like this
  changed_by text references people (id),          -- who did that. Null: the program
  went_on_at timestamptz,                          -- what had failed or was refused before this does not hold it again
  next_at timestamptz not null,
  taken_by text,                                   -- the program that begins its lines now, and until when it has it
  taken_until timestamptz,
  data_key bytea,                                  -- what waits in its lines is encrypted with it, and it is encrypted with a key of the Runtime. Gone when the list is over
  key_id text,
  primary key (area_id, id),
  check ((taken_by is null) = (taken_until is null)),
  check (state <> 'held' or why is not null),
  check (state <> 'going' or why is null),
  check ((refusal is null) or why = 'refused'),
  check ((data_key is null) = (key_id is null)),
  check ((data_key is null) = (state = 'over'))
);
create index start_lists_newest_idx on start_lists (area_id, made_at desc, id desc);
create index start_lists_open_idx on start_lists (area_id, next_at) where state <> 'over';

create table start_list_lines (
  area_id text not null,
  list_id uuid not null,
  line int not null check (line >= 1),             -- as the program counts it in which the person has the table
  state text not null check (state in ('waiting', 'begun', 'there', 'refused', 'left_out')), -- there: its case had a run already; left_out: somebody stopped the list before it began
  input bytea,                                     -- what its run will get, encrypted: of a line that waits, and of no other
  run_id text,
  reason text,                                     -- why it was refused, as the start says it
  fields jsonb check (jsonb_typeof(fields) = 'array'), -- [{"field": "amount", "code": "not_a_number"}], and never what stood there
  says text check (length(says) between 1 and 1000), -- the words of a check of the area
  tried_at timestamptz,
  primary key (area_id, list_id, line),
  foreign key (area_id, list_id) references start_lists (area_id, id) on delete cascade,
  foreign key (area_id, run_id) references runs (area_id, id),
  check ((state = 'waiting') = (input is not null)),
  check ((state in ('begun', 'there')) = (run_id is not null)),
  check ((state = 'refused') = (reason is not null)),
  check (state = 'refused' or (fields is null and says is null)),
  check ((state in ('waiting', 'left_out')) = (tried_at is null))
);
create index start_list_lines_waiting_idx on start_list_lines (area_id, list_id, line) where state = 'waiting';
create index start_list_lines_run_idx on start_list_lines (area_id, run_id) where run_id is not null;

grant select, insert, update on start_lists, start_list_lines to nexgile_agents;
grant delete on start_lists to nexgile_agents;     -- an area that keeps its records for some time keeps its lists as long
do $$
declare
  named text;
begin
  foreach named in array array['start_lists', 'start_list_lines'] loop
    execute format('alter table %I enable row level security', named);
    execute format('alter table %I force row level security', named);
    execute format($policy$create policy one_area on %I
      using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
      with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')$policy$, named);
  end loop;
end
$$;
-- as for every table with something of a run (0257)
create policy who_sees_it on start_list_lines as restrictive for select using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_run(area_id, run_id) else 0 end = 1));

-- an email when a list waits for the person who began it, or is through (docs/agents/start-lists.md)
alter table notices drop constraint notices_about_check;
alter table notices add constraint notices_about_check check (about in ('approval', 'question', 'stop', 'map', 'page', 'harm', 'base', 'round', 'case_set', 'start_list'));

-- a request of a person is looked for in the lines that wait, too, and for the requests that are open at this moment (docs/agents/requests-of-people.md)
alter table person_request_finds drop constraint person_request_finds_place_check;
alter table person_request_finds add constraint person_request_finds_place_check check (place in ('cases', 'memory', 'kept', 'bases', 'channels', 'messages', 'starts')) not valid;
alter table person_request_finds validate constraint person_request_finds_place_check;
select set_config('agent_runtime.area_id', '*', true);
update person_requests set work = 'look', tries = 0, after = null where state = 'open' and proven_at is not null and work is null and places ? 'looked';
