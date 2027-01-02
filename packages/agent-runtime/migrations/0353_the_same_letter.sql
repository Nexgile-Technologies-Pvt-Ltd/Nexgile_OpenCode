-- 0353_the_same_letter: a customer writes one letter to two addresses of the company, and two runs answer it (#2215). So for thirty days each letter with which a run began, or that came for one
-- later, can be known again: by digests with a key of the Runtime that is never in the database. Nobody reads here who wrote what. docs/agents/the-same-letter.md
create table letters_in (
  area_id text not null references areas (id) on delete cascade,
  run_id text not null,
  number integer not null,                           -- 0: the run began with it. Else the number that it has in `case.came_again`
  case_id text not null,
  print text not null,                               -- a digest of the workflow, of who wrote it and of its words
  beside text[] not null,                            -- a digest of each thing that stood beside the words
  way text not null,                                 -- a digest of the start over which it came and of the address to which it went
  written_at timestamptz not null,                   -- over there, where its system says it
  at timestamptz not null,
  primary key (area_id, run_id, number),
  foreign key (area_id, run_id) references runs (area_id, id) on delete cascade
);
create index letters_in_print_idx on letters_in (area_id, print, at desc);
-- with the personal data of its case they go
create index letters_in_case_idx on letters_in (area_id, case_id);
create index letters_in_old_idx on letters_in (area_id, at);

grant select, insert, delete on letters_in to nexgile_agents;

alter table letters_in enable row level security;
alter table letters_in force row level security;
create policy one_area on letters_in
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- A run that began with a letter that had come before: with which run, and when it was written. It stays with the run, and its agents and its page say it.
alter table starts add column letter_before_run text;
alter table starts add column letter_before_at timestamptz;
