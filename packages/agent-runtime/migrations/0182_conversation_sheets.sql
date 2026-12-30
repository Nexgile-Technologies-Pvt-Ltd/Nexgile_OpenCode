-- 0182_conversation_sheets: what an agent puts beside a chat, and every version of it (#2176).
--
-- A version is always whole and never changes: whoever goes back to one has all of it. The next one of the agent is made for its answer, and one of a
-- person by hand. Each belongs to a message, so it is encrypted with it, goes with it, and stays with it.

create table conversation_sheets (
  area_id text not null,
  conversation_id text not null,
  number int not null check (number > 0),          -- which sheet of the conversation: 1, 2, 3 …
  version int not null check (version > 0),        -- 1, 2, 3 … of this sheet
  kind text not null check (kind in ('page', 'chart', 'table', 'document', 'diagram', 'picture', 'code')),
  made_by text not null check (made_by in ('agent', 'person')),
  based_on int,                                    -- the version that it was made from. Null: it is the first
  is_for_all boolean not null,                     -- made for an answer that others read too: nothing stands in it that is for this person alone
  run_id text not null,                            -- the run of its message; of a person's version: that of the last message before it
  turn int not null check (turn > 0),              -- the number of this message
  request_key text not null,                       -- the same call, or the same press of a button, makes one version
  head bytea not null,                             -- its title and what a list says of it, encrypted with the key of the case
  body bytea not null,                             -- all of it, encrypted in the same way
  digest text not null,                            -- SHA-256 of the encrypted body
  size int not null check (size > 0),              -- how many bytes its content has
  rests jsonb not null default '[]',               -- what was read for it, as in `runs.output_rests`
  made_at timestamptz not null,
  primary key (area_id, conversation_id, number, version),
  foreign key (area_id, conversation_id) references conversations (area_id, id) on delete cascade
);
create unique index conversation_sheets_request_idx on conversation_sheets (area_id, conversation_id, request_key);
create index conversation_sheets_run_idx on conversation_sheets (area_id, run_id);

-- a version is never written again
grant select, insert, delete on conversation_sheets to nexgile_agents;

alter table conversation_sheets enable row level security;
alter table conversation_sheets force row level security;
create policy one_area on conversation_sheets
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

-- How many sheets there were: the number of one that was deleted is not used again.
alter table conversations add column sheets int not null default 0;
