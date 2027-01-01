-- migrate: no-transaction
-- WIS-4 (#2366): the way from a database to its open connections, which go with it, and the databases that a system of a relay is used for: what closes
-- when the relay's file changes. Built concurrently so that writes go on during the build, and dropped concurrently first, because a failed build
-- leaves an invalid index and the file runs again from the top.
drop index concurrently if exists relay_tunnels_data_connection;
create index concurrently relay_tunnels_data_connection on relay_tunnels (org_id, data_connection_id) where data_connection_id is not null;
drop index concurrently if exists data_connections_relay_system;
create index concurrently data_connections_relay_system on data_connections (org_id, relay_system_id) where relay_system_id is not null;
