-- 0019_releases: which keys signed a release (RTM-6, #1372).

-- The ids of the public keys (SHA-256) that had signed it and were trusted when it was installed. A key that is revoked takes its releases along.
alter table releases add column key_ids text[] not null default '{}';

-- A release that is retired is active no longer.
grant delete on active_releases to nexgile_agents;
