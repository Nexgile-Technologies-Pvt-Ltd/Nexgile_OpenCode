-- Whether an organisation uses AI at all (docs/cloud/organisation-ai.md, "An organisation that uses no AI").
--
-- org_ai_policies.uses_ai: true, as it was before, until an owner or an admin says under Settings > AI that the organisation uses none.
-- False: every feature where an agent works or a model is asked is off for the organisation (the flag `cloud.ai`), and its workspaces
-- get no connection and no model. The connections and the other policies stay as they are.
--
-- Every instance reads the organisations without AI together with the feature flags, every 10 seconds; the index holds only those.
--
-- Expand only: the release before this one leaves the new column alone, and its saves keep it.
alter table org_ai_policies add column uses_ai boolean not null default true;
create index org_ai_policies_without_ai on org_ai_policies (org_id) where not uses_ai;
