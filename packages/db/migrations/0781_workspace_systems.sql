-- MCH-11 (#2336): workspaces for Windows and macOS, on machines that the organisation connected itself (docs/cloud/own-machines.md, "Windows and macOS").
--
-- workspaces.system: what the workspace is for, for good, because its disk is made there; null: Linux. Our cloud has Linux alone, so the check wants a machine or a
-- pool of the organisation beside another system. It refuses the other thing also to a release that knows no systems.
--
-- Expand only: a column without a default, and a check that no row of today breaks.
alter table workspaces add column system text;
alter table workspaces add constraint workspaces_system check (system is null or (system in ('windows', 'macos') and (own_machine_id is not null or own_machine_pool_id is not null))) not valid;
alter table workspaces validate constraint workspaces_system;
