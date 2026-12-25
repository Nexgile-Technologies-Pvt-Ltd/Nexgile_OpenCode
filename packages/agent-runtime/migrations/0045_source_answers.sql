-- 0045_source_answers: what people have said about two approved sources that disagree (KDL-5, #1400).
--
-- An answer holds as long as both sources have these versions: nobody is asked the same again. It is also a draft for the business map.

create table source_answers (
  area_id text not null,
  package text not null,                           -- the field belongs to an agent of a package: another one can mean something else with the same name
  agent text not null,
  field text not null,
  first_source text not null,                      -- the connection and the number of a page, or rule:<id>; the smaller one of the two stands first
  first_version text not null,
  second_source text not null,
  second_version text not null,
  right_source text check (right_source in (first_source, second_source)), -- null: none of the two is right
  note text,                                       -- why, in the words of the person; it goes with the data of the case
  said jsonb not null,                             -- [{"title", "address", "owner", "quote"}, ...]: both as the person saw them
  answered_by text not null,                       -- the id of a person
  answered_at timestamptz not null,
  run_id text not null,                            -- the first run that asked; it can be deleted before this row
  primary key (area_id, package, agent, field, first_source, second_source),
  check (first_source < second_source)
);

grant select, insert, update, delete on source_answers to nexgile_agents;

alter table source_answers enable row level security;
alter table source_answers force row level security;
create policy one_area on source_answers
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- Several runs can have the very same question: one answer counts for all of them. They are found among the open questions to one role,
-- which have an index.
alter table questions add column same_as text;
