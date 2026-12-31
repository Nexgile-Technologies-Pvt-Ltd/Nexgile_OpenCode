-- 0242_person_requests: what people ask about their own data, from the day it came to the day it was done (GRD-2, #2180). docs/agents/requests-of-people.md

-- Who asks, and what to look for, is encrypted and goes when the request is over. The days, the kind and the answer stay: several laws want them kept.
create table person_requests (
  area_id text not null references areas (id),
  number int not null check (number > 0),
  key uuid not null,                               -- of the form that somebody has sent: twice the same is one request
  what text not null check (what in ('know', 'copy', 'correct', 'delete', 'limit', 'no_sale', 'no_automation', 'explain')),
  laws jsonb not null check (jsonb_typeof(laws) = 'array'), -- the ready sets of rules by which it is answered. Empty: none of them
  came_on date not null,
  came_by text not null check (came_by in ('letter', 'email', 'phone', 'page', 'in_person', 'agent')),
  who bytea,                                       -- null: the request is over, and who asked is gone
  key_id text,
  due_on date not null,
  was_due_on date,                                 -- before somebody took the longer time. Null: nobody did
  proven_how text check (proven_how in ('signed_in', 'known_contact', 'paper', 'in_person', 'agent_paper')),
  proven_at timestamptz,
  state text not null default 'open' check (state in ('open', 'answered', 'over')), -- answered: the person has an answer, and something is still to be deleted
  answer text check (answer in ('done', 'partly', 'refused')),
  why text check (why in ('law_keeps', 'legal_case', 'not_proven', 'nothing_here', 'others_rights', 'too_much', 'other')),
  words text check (length(words) <= 1000),        -- for the record: no name in it
  answered_on date,
  done_on date,
  places jsonb not null,                           -- how far each place is: numbers and words of a list alone
  work text check (work in ('look', 'delete')),    -- what the program has to do. Null: nothing
  tries int not null default 0,
  after timestamptz,                               -- nobody tries it again before
  holder text,                                     -- the program that works on it, and until when nobody else does
  held_until timestamptz,
  version int not null default 1,
  noted_by text not null,
  noted_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (area_id, number),
  unique (area_id, key),
  check ((who is null) = (key_id is null)),
  check ((state = 'open') = (answered_on is null)),
  check ((answered_on is null) = (answer is null)),
  check ((state = 'over') = (done_on is not null))
);
create index person_requests_open_idx on person_requests (area_id, due_on, number) where state <> 'over';
create index person_requests_work_idx on person_requests (area_id, number) where work is not null;
create index person_requests_changed_idx on person_requests (area_id, changed_at);

-- What was found of the person: each case, memory, entry, value and document once.
create table person_request_finds (
  area_id text not null,
  number int not null,
  place text not null check (place in ('cases', 'memory', 'kept', 'bases', 'channels')),
  id text not null check (length(id) between 1 and 200), -- of the case, the memory and the entry, the value, or a digest of the name of the document
  about bytea not null,                            -- what it is called, encrypted: a name of a document can be the name of a person
  key_id text not null,
  state text not null check (state in ('found', 'delete', 'gone', 'right', 'stays', 'not_them')),
  why text check (why in ('open', 'held', 'away', 'outside', 'record')), -- delete: why it is not gone yet. gone, `record`: its name stands in the record, where nobody can change it
  tries int not null default 0,
  after timestamptz,
  by_whom text,                                    -- who said what becomes of it
  changed_at timestamptz not null,
  seen_at timestamptz not null,                    -- the look that found it last
  primary key (area_id, number, place, id),
  foreign key (area_id, number) references person_requests (area_id, number) on delete cascade
);
create index person_request_finds_state_idx on person_request_finds (area_id, number, state, place, id);

grant select, insert, update, delete on person_requests, person_request_finds to nexgile_agents;
alter table person_requests enable row level security;
alter table person_requests force row level security;
create policy one_area on person_requests
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table person_request_finds enable row level security;
alter table person_request_finds force row level security;
create policy one_area on person_request_finds
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- What came of the requests of a day, for the report in Studio: numbers, days and words of a list. Null: none came and none was answered.
alter table proof_days add column requests jsonb;
