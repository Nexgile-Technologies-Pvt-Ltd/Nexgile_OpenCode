-- PLT-06: GitLab and other Git hosts through access tokens (docs/cloud/git-hosts.md).
--
-- A connection is a `git_installations` row with provider `gitlab` or `generic` and `external_id` set to the row's own
-- id (two organisations may connect the same GitLab project without learning of each other); its token is here,
-- encrypted with the organisation's data key (PLT-09, label `git-token`, the installation id as the row id), and is
-- decrypted only to validate, list and hand to a runner. `state` is `valid` until a 401 or 403 proves the token bad
-- (`invalid`) or `token_expires_at` passes (`expired`); a host that is down only records `last_error`.
--
-- GitLab: `target_id` is the project (project token) or group (group token) the token reaches, `username` is the fixed
-- `nexgile`. Generic: `target_id` is null and the repositories are the clone URLs the admin gave.
--
-- `repositories.can_push`: whether the connection's credentials may push to that repository (a generic server answers
-- this per repository); null for GitHub, whose installation permissions say it.

create table git_token_credentials (
  installation_id uuid primary key references git_installations(id),
  org_id uuid not null references organizations(id),
  base_url text not null check (base_url ~ '^https://' and length(base_url) <= 2048),
  host text not null check (length(host) between 1 and 261),
  username text not null check (length(username) between 1 and 100),
  label text not null check (length(label) between 1 and 80),
  token_encrypted bytea not null,
  scopes text[] not null default '{}' check (cardinality(scopes) <= 50),
  can_push boolean not null default false,
  target_id bigint,
  token_expires_at timestamptz,
  state text not null default 'valid' check (state in ('valid', 'invalid', 'expired')),
  validated_at timestamptz not null,
  last_error text check (length(last_error) <= 2000),
  rotated_at timestamptz,
  webhook_secret_hash bytea check (webhook_secret_hash is null or length(webhook_secret_hash) = 32),
  webhook_signing_key_encrypted bytea,
  created_at timestamptz not null default now()
);
create index git_token_credentials_org_id_idx on git_token_credentials (org_id);
-- the daily revalidation and the expiry notices
create index git_token_credentials_expires_idx on git_token_credentials (token_expires_at) where token_expires_at is not null;
alter table git_token_credentials enable row level security;
alter table git_token_credentials force row level security;
create policy org_isolation on git_token_credentials
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

alter table repositories add column can_push boolean;
