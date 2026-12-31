-- 0225_connection_proofs: a check of a database, an index, a model or a service that looks at texts, from its page (RDY-4, #2130).
-- docs/agents/check-a-connection.md
--
-- One row for each: its last check, and the names of what is still there of the ones before. A program that ends in the middle leaves behind what the check
-- had made until then. So its name stands here before it is made, and whoever goes on takes it away first. All names are made up by the check, and nothing
-- of the company is here: no value, no text and no secret.
create table connection_proofs (
  area_id text not null,
  kind text not null check (kind in ('database', 'index', 'model', 'cloud-check')),
  name text not null,                              -- of the connection, of the role of a model, or the id of the service in the settings file
  id uuid not null,                                -- made by whoever asked, so that asking twice is one check
  system text not null,                            -- such as postgresql or qdrant
  checked_what text not null,                      -- a digest of the settings. With another one by now, nothing goes out any more
  given json not null,                             -- what whoever asked allows: whether it makes something, asks what costs more, and which schema is for it
  asked_by text not null,
  asked_at timestamptz not null,
  state text not null check (state in ('open', 'leaving', 'done', 'stopped', 'failed')), -- leaving: it only takes away what it has made
  why text,                                        -- why it ends, or has ended, before its time. Null: it came to its end, or it has none yet
  is_stop_asked boolean not null default false,
  report json,                                     -- what is known so far: names of steps and types, codes, counts and times
  made text[] not null default '{}',               -- what it has made there and not yet taken away
  ended_at timestamptz,
  tried_at timestamptz,                            -- the last one that came to its end
  tried_what text,                                 -- and its digest
  held_by text,                                    -- the program that works on it
  held_until timestamptz,
  takes int not null default 0,
  primary key (area_id, kind, name),
  check ((state in ('done', 'stopped', 'failed')) = (ended_at is not null)),
  check ((tried_at is null) = (tried_what is null))
);
create index connection_proofs_open_idx on connection_proofs (asked_at) where state in ('open', 'leaving');

grant select, insert, update, delete on connection_proofs to nexgile_agents;
alter table connection_proofs enable row level security;
alter table connection_proofs force row level security;
create policy one_area on connection_proofs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
