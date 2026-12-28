-- 0121_channel_cards: approvals and questions answered in a chat program (CHN-5, #1993).

-- Whether the settings let people answer there. Without it, nobody makes a card, and the email goes out as before
alter table channels add column asks boolean not null default false;

-- The language in which somebody has their chat program: a card comes before they have written anything
alter table channel_people add column language text check (language in ('en', 'de'));

-- One card for each person of a chat program and each thing that waits for them. What stands on it is in `channel_messages`, encrypted until it is
-- sent; here is only a digest of it, made with a key of the Runtime
create table channel_cards (
  area_id text not null,
  id text not null,
  kind text not null,
  channel_person_id text not null,
  person_id text not null references people (id),                    -- whom it is for: another one who links the same number later has nothing to do with it
  about text not null check (about in ('approval', 'question')),
  about_id text not null,
  state text not null default 'open' check (state in ('open', 'closed')),
  result text,                                                       -- why it is closed, as a word
  wanted int not null default 1,                                     -- so often somebody was to hear of it, and
  round int not null default 0,                                      -- so often a message was sent for it: the last one is the card
  version int not null default 0,                                    -- one more whenever something else stands on it than what the person has seen
  mark text,                                                         -- of what the answer is about
  shown text,                                                        -- of everything on it
  has_looked boolean not null default false,                         -- the business system was asked again, and the card says what is different
  touches int not null default 0,                                    -- one more whenever something may have changed
  takes int not null default 0,                                      -- one more whenever a program takes it
  tries int not null default 0,
  look_at timestamptz,                                               -- when a program has to look at it
  asked_at timestamptz not null,
  sent_at timestamptz,                                               -- when the last message was written down
  ended_at timestamptz,
  primary key (area_id, id),
  unique (area_id, about_id, channel_person_id),
  foreign key (area_id, channel_person_id) references channel_people (area_id, id) on delete cascade,
  check ((state = 'closed') = (ended_at is not null) and (state = 'closed') = (result is not null))
);
create index channel_cards_due_idx on channel_cards (area_id, look_at) where look_at is not null;
create index channel_cards_person_idx on channel_cards (area_id, channel_person_id, sent_at);
create index channel_cards_ended_idx on channel_cards (area_id, ended_at) where state = 'closed';

grant select, insert, update, delete on channel_cards to nexgile_agents;
alter table channel_cards enable row level security;
alter table channel_cards force row level security;
create policy one_area on channel_cards
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- Whoever has the card in their chat gets no email for it
alter table notices drop constraint notices_result_check;
alter table notices add constraint notices_result_check check (result in ('sent', 'not_needed', 'no_address', 'refused', 'given_up', 'in_chat'));

-- Where somebody has answered. Null: in the Console
alter table decisions add column channel text;
