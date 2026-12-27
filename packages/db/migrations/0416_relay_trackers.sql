-- Jiras inside a customer's network, through the relay that runs there (docs/specs/connect-jira.md, docs/adr/0031-relay-inside-the-company-network.md).
--
-- relays.trackers: the Jiras that the relay named the last time it asked for work, with their addresses inside the network and what is
-- wrong with each, like git_hosts. A connection of such a Jira has the relay's connection and the relay's word for it in its own
-- config, and no token: that is in the relay's file.
--
-- Expand only: the release before this one leaves the new column alone.
alter table relays add column trackers jsonb not null default '[]' check (jsonb_typeof(trackers) = 'array' and octet_length(trackers::text) <= 65536);
