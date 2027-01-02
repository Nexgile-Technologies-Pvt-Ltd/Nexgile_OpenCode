-- 0317_said_no: who has said no to what agents do with them, without a name (#2215). docs/agents/said-no.md

create table said_no (
  area_id text not null references areas (id),
  number int not null check (number > 0),
  what text not null check (what in ('decide', 'write', 'use')), -- no program decides about them alone; no agent writes to them; no agent does anything about them
  request int,                                     -- the request of this person behind it (`person_requests`). Null: none
  noted_by text not null,                          -- a person, or `key:<id>` of the program that has told it
  noted_at timestamptz not null,
  ended_by text,                                   -- who has taken it back. Null: it holds
  ended_at timestamptz,
  primary key (area_id, number),
  check ((ended_by is null) = (ended_at is null))
);
create index said_no_open_idx on said_no (area_id, number) where ended_at is null;

-- By what they are known again: an address, a telephone number, the number of a customer. What was written lies encrypted, and is opened by nobody but
-- by the program that gives it another key. All of it goes when the no is taken back.
create table said_no_marks (
  area_id text not null,
  number int not null,
  mark int not null check (mark > 0),
  kind text not null check (kind in ('email', 'phone', 'number')),
  written bytea not null,
  key_id text not null,
  primary key (area_id, number, mark),
  foreign key (area_id, number) references said_no (area_id, number) on delete cascade
);
create index said_no_marks_key_idx on said_no_marks (area_id, key_id);

-- One telephone number is written in several ways, so one mark has several prints. A table of its own: with row security, the index of a list of them is not used.
create table said_no_prints (
  area_id text not null,
  print text not null,
  number int not null,
  mark int not null,
  primary key (area_id, print, number, mark),
  foreign key (area_id, number, mark) references said_no_marks (area_id, number, mark) on delete cascade
);
create index said_no_prints_mark_idx on said_no_prints (area_id, number, mark);

grant select, insert, update, delete on said_no, said_no_marks to nexgile_agents;
grant select, insert, delete on said_no_prints to nexgile_agents;
alter table said_no enable row level security;
alter table said_no force row level security;
create policy one_area on said_no
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table said_no_marks enable row level security;
alter table said_no_marks force row level security;
create policy one_area on said_no_marks
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table said_no_prints enable row level security;
alter table said_no_prints force row level security;
create policy one_area on said_no_prints
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
