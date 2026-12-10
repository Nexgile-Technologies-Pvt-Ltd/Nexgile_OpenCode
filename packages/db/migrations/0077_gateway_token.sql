-- HND-05: the desktop app opens cloud workspaces through the runner gateway with an OAuth access token (HND-06) for the
-- resource `<PLATFORM_PUBLIC_URL>/gateway` and the scope `workspaces:connect` (apps/platform-api/src/modules/gateway,
-- "Token connections").
--
-- oauth_clients: the first-party client `nexgile-desktop-cloud` (0039) may also ask for `/gateway`. Only first-party
-- clients may ask for `workspaces:connect` (apps/platform-api/src/modules/oauth/resources.ts), and only this one lists
-- the resource, so a client registered through RFC 7591 never gets a gateway token.
--
-- gateway_connections: a token connection has no web session. It keeps the OAuth grant instead (grant_id), so the
-- 60 s re-check finds a revoked grant and the revocation notification closes its connections. Exactly one of
-- session_id and grant_id is set. Rows of the previous release (session_id set, no grant_id) pass the check.
--
-- oauth_grants: revoking a grant (Connected apps, an administrator disabling the client, account deletion, refresh
-- token reuse: every path that writes `oauth.grant_revoked`) sends `pg_notify('oauth_grant_revoked', <grant id>)`.
-- The trigger sends it, so no path can forget it; NOTIFY goes out only when the transaction commits.

update oauth_clients set allowed_resources = array_append(allowed_resources, '/gateway')
  where id = 'nexgile-desktop-cloud' and not ('/gateway' = any(allowed_resources));

alter table gateway_connections alter column session_id drop not null;
alter table gateway_connections add column grant_id uuid;
alter table gateway_connections add constraint gateway_connections_session_or_grant
  check ((session_id is null) <> (grant_id is null));

create function oauth_grant_revoked_notify() returns trigger language plpgsql as $$
begin
  perform pg_notify('oauth_grant_revoked', new.id::text);
  return null;
end
$$;

create trigger oauth_grants_revoked_notify after update of revoked_at on oauth_grants
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function oauth_grant_revoked_notify();
