-- DBR-5 (#1016): the state of feature flags as a configuration table (apps/platform-api/src/specs/config-tables/flags.ts,
-- docs/specs/feature-flags.md).
--
-- config_tables.kind: `settings` a table of a system (DBR-2); `flags` a list of feature flags, whose columns are flag,
--   environment, state, since and detail, with a row for each flag and environment. live_environments: of a list of flags,
--   the environments that customers use, as the person who imported it said.
--
-- config_table_rows.same_since: of a list of flags, the day of the first export in a row that has the state of now; null
--   of any other table.
--
-- Expand only: three new columns.
alter table config_tables add column kind text not null default 'settings' check (kind in ('settings', 'flags'));
alter table config_tables add column live_environments text[] not null default '{}' check (cardinality(live_environments) <= 50);
alter table config_table_rows add column same_since date;
