-- Whether anything in the organisation's workspaces may run with Bypass permissions (docs/cloud/organisation-ai.md,
-- "Policies").
--
-- org_ai_policies.allow_bypass_permissions: true, as it was before, until an admin turns it off. False: the runner writes
-- allowBypassPermissions: false into the workspace's policy file, and whatever asks for the level gets Auto. The service
-- refuses a default of Bypass permissions beside it; a row that holds both all the same means Auto, as the engine reads it.
--
-- Expand only: the release before this one leaves the new column alone, and its saves keep it.
alter table org_ai_policies add column allow_bypass_permissions boolean not null default true;
