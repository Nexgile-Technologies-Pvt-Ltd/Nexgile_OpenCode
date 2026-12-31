-- 0203_connection_checks: a check of a ready connection with the account that it has, from its page (RDY-3, #2129). docs/agents/check-a-connection.md
--
-- One row for each connection: its last check, and what is still there of the ones before. A program that ends in the middle leaves behind what the check
-- had made until then. So that stands here before each change goes out, and whoever goes on takes it away first. No secret is here.
create table connection_checks (
  area_id text not null,
  connection text not null,
  id uuid not null,                                -- made by whoever asked, so that asking twice is one check
  app text not null,                               -- the system, by its id in the catalogue
  checked_what text not null,                      -- a digest of the settings. With another one by now, nothing goes out any more
  what text not null check (what in ('reads', 'changes')),
  lasts boolean not null,                          -- also what nobody can take away again
  asked_by text not null,
  asked_at timestamptz not null,
  state text not null check (state in ('open', 'leaving', 'done', 'stopped', 'failed')), -- leaving: it only takes away what it has made
  why text,                                        -- why it ends, or has ended, before its time. Null: it came to its end, or it has none yet
  is_stop_asked boolean not null default false,
  report json,                                     -- what is known so far: names of actions, codes and times
  question json,                                   -- what somebody has to do over there in the middle of it
  answer json,                                     -- to which question, and whether they do it
  ciphertext bytea not null,                       -- whose account it is, with what it may work, what it has made and could not take away
  key_id text not null,
  ended_at timestamptz,
  tried_at timestamptz,                            -- the last one that came to its end
  tried_what text,                                 -- and its digest
  held_by text,                                    -- the program that works on it
  held_until timestamptz,
  takes int not null default 0,
  primary key (area_id, connection),
  foreign key (area_id, connection) references connections (area_id, name) on delete cascade,
  check ((state in ('done', 'stopped', 'failed')) = (ended_at is not null)),
  check ((tried_at is null) = (tried_what is null))
);
create index connection_checks_open_idx on connection_checks (asked_at) where state in ('open', 'leaving');

grant select, insert, update, delete on connection_checks to nexgile_agents;
alter table connection_checks enable row level security;
alter table connection_checks force row level security;
create policy one_area on connection_checks
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
