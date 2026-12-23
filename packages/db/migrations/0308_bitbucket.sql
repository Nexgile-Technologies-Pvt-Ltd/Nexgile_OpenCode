-- RPO-4 (#973): Bitbucket (docs/cloud/bitbucket.md).
--
-- A connection is a git_installations row with provider `bitbucket`, as GitLab's are. `account_type` says what was connected
-- (`workspace` or `server`, `project`, `repository`), `account_login` its name, and git_token_credentials holds the access
-- token, encrypted with the organisation's data key as before. A repository's external_id is
-- `<its id at Bitbucket>@<installation>`. The deliveries of its webhooks are rows of webhook_deliveries.
--
-- Expand only: the release before this one makes no such row.
alter table git_installations drop constraint if exists git_installations_provider_check;
alter table git_installations
  add constraint git_installations_provider_check check (provider in ('github', 'gitlab', 'generic', 'import', 'azure_devops', 'bitbucket')) not valid;
alter table repositories drop constraint if exists repositories_provider_check;
alter table repositories
  add constraint repositories_provider_check check (provider in ('github', 'gitlab', 'generic', 'import', 'azure_devops', 'bitbucket')) not valid;
alter table webhook_deliveries drop constraint if exists webhook_deliveries_provider_check;
alter table webhook_deliveries
  add constraint webhook_deliveries_provider_check check (provider in ('github', 'gitlab', 'azure_devops', 'bitbucket')) not valid;
alter table git_installations validate constraint git_installations_provider_check;
alter table repositories validate constraint repositories_provider_check;
alter table webhook_deliveries validate constraint webhook_deliveries_provider_check;
