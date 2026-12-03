-- PLT-18 M3: SAML 2.0 identity providers (apps/platform-api/src/modules/sso/saml.ts, docs/cloud/single-sign-on.md).
--
-- A SAML provider of `org_identity_providers` (0033) has the identity provider's entity id, its single sign-on URL
-- (HTTP-Redirect binding) and its signing certificates: a list of `{ pem, fingerprint, notAfter, subject }`, several
-- during a rotation, each refused once its `notAfter` has passed and warned about 30 and 7 days before by the daily
-- `sso.certificates.check` job (`saml_certificate_warnings` records which warnings were sent).
--
-- `sso_saml_assertions` is the replay cache: the id of every assertion accepted, per provider, until its
-- `NotOnOrAfter`. Every platform-api instance sees it, so the same assertion posted twice signs in once (the insert
-- with `on conflict do nothing` decides); the hourly `sso.cleanup` job deletes rows past `expires_at`. It holds no
-- customer data (ids the identity provider made up and a time) and is global (GLOBAL_TABLES.md).

alter table org_identity_providers add constraint org_identity_providers_saml_check
  check (kind <> 'saml' or (saml_idp_entity_id is not null and saml_sso_url is not null and saml_certificates is not null));
alter table org_identity_providers add column saml_certificate_warnings jsonb not null default '{}';

create table sso_saml_assertions (
  provider_id uuid not null,
  assertion_id text not null check (length(assertion_id) between 1 and 256),
  expires_at timestamptz not null,
  primary key (provider_id, assertion_id)
);
create index sso_saml_assertions_expires_idx on sso_saml_assertions (expires_at);
revoke all on sso_saml_assertions from nexgile_app;
