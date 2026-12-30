-- 0177_documents_from_runs: a step of a workflow puts documents into a knowledge base, and takes them out (KNW-10, #2164).
--
-- The base says which packages may do it, beside those that search: nobody at the beginning. `knowledge_from_runs` has one row for each such step of
-- a run: with it the same step changes the base once, the run hears when its documents can be found, and the pages say what came from where.

alter table knowledge_bases add column writers text[] not null default '{}'; -- names of packages; never `*`

-- Which package, workflow, run and case have brought this text, and what in it looks like an order to a model. It comes to stand in `search_documents.about` as `kept`
alter table knowledge_items add column kept jsonb;

create table knowledge_from_runs (
  area_id text not null references areas (id),
  run_id text not null,
  step text not null,                              -- its key in the run: `keep`, `keep/2`
  case_id text not null,
  work_id text not null,                           -- the run above all others: what it searches afterwards finds what it has brought
  base_id text not null,                           -- the row stays when the base is deleted
  change int,                                      -- of the base. null: nothing was to change
  package text not null,
  workflow text not null,
  documents jsonb not null check (jsonb_typeof(documents) = 'array'), -- the name and the title of each, whether it came or went, whether it was there before, and why nobody could read it
  made_at timestamptz not null,
  needs int,                                       -- the version of the base in which all of it holds. null: not all of it is read
  result text check (result in ('answers', 'refused', 'unreadable', 'replaced', 'gone')), -- null: not known yet
  ended_at timestamptz,
  signal_due boolean not null default false,       -- the run waits, and nobody has told it yet
  primary key (area_id, run_id, step),
  check ((result is null) = (ended_at is null)),
  check (result is not null or change is not null)
);
create index knowledge_from_runs_base_idx on knowledge_from_runs (area_id, base_id) where result is null;
create index knowledge_from_runs_signal_idx on knowledge_from_runs (area_id, ended_at) where signal_due and result is not null;
create index knowledge_from_runs_case_idx on knowledge_from_runs (area_id, case_id);
create index knowledge_from_runs_work_idx on knowledge_from_runs (area_id, work_id, base_id);

grant select, insert, update, delete on knowledge_from_runs to nexgile_agents;

alter table knowledge_from_runs enable row level security;
alter table knowledge_from_runs force row level security;
create policy one_area on knowledge_from_runs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
