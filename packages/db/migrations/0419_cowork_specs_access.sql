-- CWK-1 (#1915): what a Cowork workspace reads Specs with (apps/platform-api/src/cowork, docs/security/cowork-specs-access.md).
--
-- oauth_tokens: an access token of the first-party client `nexgile-cowork` names the workspace it was made for, as the token of a
-- chat turn names its turn (0087). It is a person's, for the calls of the sessions of that workspace, for at most 15 minutes and
-- without a refresh token. Null for every other token; both are set together.
--
-- oauth_clients: the client itself. Its tokens are made by the platform only, never through the authorization endpoint: its
-- redirect URI is no address.
--
-- Expand only: nullable columns and one row; the release before this one leaves them alone.
alter table oauth_tokens
  add column cowork_org_id uuid,
  add column cowork_workspace_id uuid,
  add constraint oauth_tokens_cowork_check check ((cowork_org_id is null) = (cowork_workspace_id is null));

insert into oauth_clients (id, kind, client_name, redirect_uris, allowed_resources)
values ('nexgile-cowork', 'first_party', 'Cowork', '{urn:nexgile:cowork}', '{/mcp}')
on conflict (id) do nothing;
