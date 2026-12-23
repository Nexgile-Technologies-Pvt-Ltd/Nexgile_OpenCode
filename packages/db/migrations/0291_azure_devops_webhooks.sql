-- RPO-3.3 (#972): the service hooks of Azure DevOps (docs/cloud/azure-devops.md) are deliveries as GitHub's and GitLab's are:
-- delivery id `<connection>:<the event's id at Azure DevOps>`, and of the body only the fields the platform reads.
--
-- Expand only: the release before this one makes no such row.
alter table webhook_deliveries drop constraint if exists webhook_deliveries_provider_check;
alter table webhook_deliveries
  add constraint webhook_deliveries_provider_check check (provider in ('github', 'gitlab', 'azure_devops')) not valid;
alter table webhook_deliveries validate constraint webhook_deliveries_provider_check;
