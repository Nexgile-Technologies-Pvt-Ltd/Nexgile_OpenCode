-- 0163_studio_trust: with whom in Studio this Runtime is connected, and which keys of releases people trust on a page and not in the settings
-- file (FIN-6, #2101). docs/agents/connect-studio.md says who may do it.
--
-- Everything here is of the whole Runtime, and what happened is never changed: a new line says what came after it. Each line has a seal made
-- with a key of the settings, so that nobody who may write into this database makes a key trusted. "keys renew" seals the lines anew.

create table studio_trust (
  change int primary key check (change > 0),       -- 1, 2, 3, over all kinds
  kind text not null check (kind in ('connected', 'left', 'key_asked', 'key_trusted', 'key_refused', 'key_ended')),
  name text not null,                              -- what Studio calls this Runtime, or the name of the key
  organization text,                               -- of the connection
  signing_key text check (signing_key ~ '^[0-9a-f]{64}$'), -- the id of the key: the SHA-256 of its public part
  public_key text check (length(public_key) between 1 and 1000),
  answers int references studio_trust (change),    -- the request to which the second person said yes or no
  by_id text not null,                             -- the id of a person, or `server:<name>` for a command
  reason text not null default '',
  at timestamptz not null,
  key_id text not null,                            -- with which key of the settings it is sealed
  seal bytea not null,
  check ((kind in ('connected', 'left')) = (organization is not null)),
  check ((kind in ('connected', 'left')) = (signing_key is null)),
  check ((kind = 'key_asked') = (public_key is not null)),
  check ((kind in ('key_trusted', 'key_refused')) = (answers is not null))
);
grant select, insert on studio_trust to nexgile_agents;
grant update (key_id, seal) on studio_trust to nexgile_agents;

-- the last change that stands in the record of the area
alter table areas add column studio_trust int not null default 0;

-- the keys with which the organisation signs its releases, as Studio said last. Null: it has not said anything yet
alter table studio_link add column signing_keys jsonb;
