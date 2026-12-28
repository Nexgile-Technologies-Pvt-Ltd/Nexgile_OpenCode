-- 0082_outside_answers: people outside the company answer one question or one approval, without an account (FLW-9, #2070).
--
-- `outside_people` has who was asked and how far each of them is, and `outside_mails` the emails to them. Neither holds a name, an address or a
-- text: those stand in the request of the question or of the approval, and go with it. `outside_domains` and `outside_rules` are what the area
-- allows. Without a row it allows nothing.

-- Whom `decisions` and `question_files` name for all of them, because an older program looks for a person there. Nobody can sign in as this one
insert into people (id, issuer, subject, name, created_at, deactivated_at) values ('outside', 'nexgile', 'outside', 'Somebody outside the company', now(), now()) on conflict do nothing;

create table outside_people (
  area_id text not null references areas (id),
  id text not null,
  approval_id text,
  question_id text,
  place int not null check (place >= 0),                             -- in the list of the request, which has the address and the words
  -- not_needed: somebody else has answered; closed: too many wrong codes; taken_back: by a person, or because the run is over
  state text not null check (state in ('asked', 'answered', 'not_needed', 'taken_back', 'over', 'closed', 'not_delivered', 'not_allowed')),
  why text,                                                          -- not_allowed: a word
  asked_at timestamptz not null,
  ends_at timestamptz not null,                                      -- the link is good until then
  next_at timestamptz,                                               -- the reminder, and then the end
  reminded_at timestamptz,
  link_number int not null default 1,                                -- a new link ends the one of before
  link bytea,                                                        -- its secret, encrypted: the reminder has the same one
  key_id text,
  tries int not null default 0,                                      -- wrong links and wrong codes
  wait_until timestamptz,                                            -- after five of them, the next try waits
  codes int not null default 0,                                      -- sent in the hour that began at `codes_since`
  codes_since timestamptz,
  code_hash text,                                                    -- of the last code, together with the secret of the link
  code_at timestamptz,
  session_hash text,                                                 -- of the cookie that the right code gives
  session_until timestamptz,
  opened_at timestamptz,                                             -- with a code, the last time
  ended_at timestamptz,
  ended_by text references people (id),                              -- who took it back
  primary key (area_id, id),
  foreign key (area_id, approval_id) references approvals (area_id, id) on delete cascade,
  foreign key (area_id, question_id) references questions (area_id, id) on delete cascade,
  unique (area_id, approval_id, place),
  unique (area_id, question_id, place),
  check ((approval_id is null) <> (question_id is null)),
  check ((link is null) = (key_id is null)),
  check ((state = 'asked') = (ended_at is null) and (state = 'asked') = (next_at is not null))
);
create index outside_people_due_idx on outside_people (area_id, next_at) where next_at is not null;

create table outside_mails (
  area_id text not null,
  id text not null,
  outside_id text not null,
  kind text not null check (kind in ('asked', 'remind', 'again', 'taken_back')),
  link_number int not null,
  created_at timestamptz not null,
  next_at timestamptz,                                               -- the next try; null when it is done
  tries int not null default 0 check (tries >= 0),
  begun boolean not null default false,                              -- it was handed to the mail server, and nobody has heard yet how that ended
  ended_at timestamptz,
  -- unsure: a program ended while it sent it, and then it was not needed any more
  result text check (result in ('sent', 'unsure', 'not_needed', 'refused', 'given_up')),
  primary key (area_id, id),
  unique (area_id, outside_id, kind, link_number),
  foreign key (area_id, outside_id) references outside_people (area_id, id) on delete cascade,
  check ((ended_at is null) = (result is null) and (ended_at is null) = (next_at is not null))
);
create index outside_mails_next_idx on outside_mails (area_id, next_at) where next_at is not null;

create table outside_domains (
  area_id text not null references areas (id),
  domain text not null check (domain = lower(domain) and domain not like '%@%'),
  packages text[],                                                   -- null: every package of the area may ask people there
  reason text not null,
  added_by text not null references people (id),
  added_at timestamptz not null,
  primary key (area_id, domain)
);

create table outside_rules (
  area_id text primary key references areas (id),
  kinds text[] not null,                                             -- of values that an email may hold: amount, person, text
  reason text not null,
  set_by text not null references people (id),
  set_at timestamptz not null
);

-- Which of them it was. `person_id` is 'outside' then
alter table decisions add column outside_id text;
alter table question_files add column outside_id text;

grant select, insert, update on outside_people, outside_mails, outside_rules to nexgile_agents;
grant select, insert, update, delete on outside_domains to nexgile_agents;

alter table outside_people enable row level security;
alter table outside_people force row level security;
create policy one_area on outside_people
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table outside_mails enable row level security;
alter table outside_mails force row level security;
create policy one_area on outside_mails
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table outside_domains enable row level security;
alter table outside_domains force row level security;
create policy one_area on outside_domains
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table outside_rules enable row level security;
alter table outside_rules force row level security;
create policy one_area on outside_rules
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
