-- 0026_person_access: the access of a person to a business system, with their own account there (GTW-7, #1384), and the questions of runs
-- that wait until a person has connected it. What gives access is encrypted with a key that is not in this database.

create table person_access (
  area_id text not null,
  connection text not null,
  person_id text not null references people (id) on delete cascade,
  state text not null check (state in ('ready', 'over', 'taken_back')),
  ciphertext bytea,                                -- the tokens, bound to the area, the connection and the person
  key_id text,
  connected_at timestamptz not null,               -- when the person agreed the last time
  changed_at timestamptz not null,
  primary key (area_id, connection, person_id),
  foreign key (area_id, connection) references connections (area_id, name) on delete cascade,
  check ((state = 'ready') = (ciphertext is not null and key_id is not null))
);
create index person_access_person_idx on person_access (person_id);

create table access_questions (
  area_id text not null,
  question_id text not null,                       -- it goes with the question
  connection text not null,                        -- of the area, and it may be gone
  person_id text not null references people (id) on delete cascade,
  primary key (area_id, question_id),
  foreign key (area_id, question_id) references questions (area_id, id) on delete cascade
);
create index access_questions_person_idx on access_questions (area_id, connection, person_id);

grant select, insert, update, delete on person_access to nexgile_agents;
grant select, insert on access_questions to nexgile_agents;

alter table person_access enable row level security;
alter table person_access force row level security;
create policy one_area on person_access
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table access_questions enable row level security;
alter table access_questions force row level security;
create policy one_area on access_questions
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
