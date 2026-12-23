-- RPO-3.1 (#970): Azure DevOps organisations (docs/cloud/azure-devops.md).
--
-- A connection is a git_installations row with provider `azure_devops`, as GitLab's are; `account_login` is the Azure
-- DevOps organisation, and git_token_credentials holds what signs in, encrypted with the organisation's data key as
-- before (label `git-token`):
--   sign_in `client_secret` or `certificate`: a service principal of the customer's Microsoft Entra tenant, `tenant` and
--     `client_id` its directory and application id. What is encrypted is the secret, or the certificate with its key;
--     the access tokens made from it last an hour and are kept in memory only.
--   sign_in `token`: the encrypted value is the token itself (GitLab, generic servers, and an Azure DevOps personal
--     access token). Every row so far is one of these.
-- A repository's external_id is `<its id at Azure DevOps>@<installation>`, so a renamed one stays the same repository. Both
-- are UUIDs, 73 characters together: the column takes 100 now, not 64.
--
-- Expand only: the release before this one makes no such row and reads the new columns nowhere.
alter table git_installations drop constraint if exists git_installations_provider_check;
alter table git_installations
  add constraint git_installations_provider_check check (provider in ('github', 'gitlab', 'generic', 'import', 'azure_devops')) not valid;
alter table repositories drop constraint if exists repositories_provider_check;
alter table repositories
  add constraint repositories_provider_check check (provider in ('github', 'gitlab', 'generic', 'import', 'azure_devops')) not valid;
alter table repositories drop constraint if exists repositories_external_id_check;
alter table repositories
  add constraint repositories_external_id_check check (length(external_id) between 1 and 100) not valid;
alter table git_installations validate constraint git_installations_provider_check;
alter table repositories validate constraint repositories_external_id_check;
alter table repositories validate constraint repositories_provider_check;

alter table git_token_credentials
  add column sign_in text not null default 'token' check (sign_in in ('token', 'client_secret', 'certificate')),
  add column tenant text check (length(tenant) between 1 and 253),
  add column client_id uuid,
  add constraint git_token_credentials_principal_check check ((sign_in = 'token') = (tenant is null) and (sign_in = 'token') = (client_id is null)) not valid;
alter table git_token_credentials validate constraint git_token_credentials_principal_check;
