-- STU-3 (#1404): the workspace in which Studio's assistant works (apps/platform-api/src/modules/runners/agent-workspace.ts). An
-- organisation has one, `kind = 'studio_agent'`: no spec project, no repository, and nobody connects to it.
--
-- Expand only: one more value of `workspaces.kind`. No row changes.
alter table workspaces drop constraint workspaces_kind_check;
alter table workspaces add constraint workspaces_kind_check check (kind in ('interactive', 'specs_agent', 'studio_agent')) not valid;
alter table workspaces validate constraint workspaces_kind_check;
