-- END-5 (#2215): the client secret of an OpenID Connect provider ends by itself, in Entra ID after two years at the latest, and then nobody can sign in.
-- docs/cloud/single-sign-on.md, "A new client secret"; apps/platform-api/src/modules/sso/client-secret.ts, apps/platform-api/src/endings/.
--
--   oidc_client_secret_ends_on: its last day, as an owner has given it. Null: nobody has said one.
--   oidc_next_secret_*: the one that an owner has given to the provider that is on. Each sign-in tries it first and goes on with the one before when the
--   identity provider does not know it, so nobody is locked out by a mistake. The first sign-in that works with it puts it in the place of the one before.
--   oidc_next_secret_refused_at: when the identity provider did not know it. It is tried again a while later, because some take minutes to know a new one.
--
-- Expand only: the release before this one reads none of them. It signs people in with the secret before, which goes on working beside the next one.
alter table org_identity_providers add column oidc_client_secret_ends_on date;
alter table org_identity_providers add column oidc_next_secret_enc bytea;
alter table org_identity_providers add column oidc_next_secret_ends_on date;
alter table org_identity_providers add column oidc_next_secret_at timestamptz;
alter table org_identity_providers add column oidc_next_secret_refused_at timestamptz;
alter table org_identity_providers add constraint org_identity_providers_next_secret_check check (
  (oidc_next_secret_enc is null) = (oidc_next_secret_at is null)
  and (oidc_next_secret_enc is not null or (oidc_next_secret_ends_on is null and oidc_next_secret_refused_at is null))
  and (kind = 'oidc' or (oidc_next_secret_enc is null and oidc_client_secret_ends_on is null))
) not valid;
alter table org_identity_providers validate constraint org_identity_providers_next_secret_check;
