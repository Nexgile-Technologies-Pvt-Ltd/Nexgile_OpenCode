-- PLT-18 M2: an organisation's own identity providers (apps/platform-api/src/modules/sso, docs/cloud/single-sign-on.md).
--
-- An owner adds a provider (`draft`), tests it (a sign-in through it that changes no session: `tested`), activates it
-- (`active`, at most one per organisation: the partial unique index decides two activations at once) and may disable
-- it (`disabled`, which revokes the sessions it made). `kind` is `oidc` (M2) or `saml` (M3, its columns come with this
-- table). The OIDC client secret is kept only encrypted with the organisation's data key (PLT-09, label
-- `idp-secret`). `config_version` grows when the issuer, the client id or the secret changes, so a test started
-- before the change does not mark the new configuration tested. The attributes a test received are kept for 10 minutes
-- (`last_test`, `last_test_expires_at`; `sso.cleanup` clears them).
--
-- `user_sessions.identity_provider_id` names the provider a session signed in through (null: the default provider of
-- PLT-03; its index is built concurrently by 0034). `sign_in_attempts`, a global table, records the provider an
-- attempt is for, the provider's organisation (`provider_org_id`, not `org_id`: the attempt is not organisation data)
-- and whether it is a test.

create table org_identity_providers (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  kind text not null check (kind in ('oidc', 'saml')),
  display_name text not null check (length(display_name) between 1 and 80),
  state text not null check (state in ('draft', 'tested', 'active', 'disabled')),
  oidc_issuer text check (length(oidc_issuer) <= 2048),
  oidc_client_id text check (length(oidc_client_id) <= 512),
  oidc_client_secret_enc bytea,
  saml_idp_entity_id text check (length(saml_idp_entity_id) <= 1024),
  saml_sso_url text check (length(saml_sso_url) <= 2048),
  saml_certificates jsonb,
  attribute_map jsonb not null default '{}',
  jit_enabled boolean not null default false,
  default_role text not null default 'viewer' check (default_role in ('editor', 'viewer')),
  enforced boolean not null default false,
  session_max_hours int not null default 24 check (session_max_hours between 1 and 168),
  config_version int not null default 1 check (config_version >= 1),
  tested_at timestamptz,
  last_test jsonb,
  last_test_expires_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  check (kind <> 'oidc' or (oidc_issuer is not null and oidc_client_id is not null)),
  check ((last_test is null) = (last_test_expires_at is null))
);
create index org_identity_providers_org_idx on org_identity_providers (org_id);
-- One active provider per organisation.
create unique index org_identity_providers_active_key on org_identity_providers (org_id) where state = 'active';
create index org_identity_providers_last_test_idx on org_identity_providers (last_test_expires_at) where last_test_expires_at is not null;
alter table org_identity_providers enable row level security;
alter table org_identity_providers force row level security;
create policy org_isolation on org_identity_providers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

alter table user_sessions add column identity_provider_id uuid;

alter table sign_in_attempts add column identity_provider_id uuid;
alter table sign_in_attempts add column provider_org_id uuid;
alter table sign_in_attempts add column purpose text not null default 'sign_in' check (purpose in ('sign_in', 'test'));
-- A test is started by an owner: who, and which configuration of the provider it tests.
alter table sign_in_attempts add column test_user_id uuid;
alter table sign_in_attempts add column provider_config_version int;
alter table sign_in_attempts add constraint sign_in_attempts_provider_check check ((identity_provider_id is null) = (provider_org_id is null));
alter table sign_in_attempts add constraint sign_in_attempts_test_check check (purpose <> 'test' or (identity_provider_id is not null and test_user_id is not null and provider_config_version is not null));
