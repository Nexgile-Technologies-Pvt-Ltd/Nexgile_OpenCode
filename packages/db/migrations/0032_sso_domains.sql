-- PLT-18 M1: verified email domains of an organisation (apps/platform-api/src/modules/sso, docs/cloud/single-sign-on.md).
--
-- An owner adds a domain (`pending`) and publishes a TXT record `_nexgile-verification.<domain>` with the value
-- `nexgile-domain-verification=<token>`; Verify looks it up and sets `verified`. The token is 32 random bytes: its
-- SHA-256 (`token_hash`) is what a record is matched against, and `token_enc` (the organisation's data key, PLT-09,
-- label `sso-domain-token`) lets an owner see the record again. The daily `sso.domains.recheck` counts the days a
-- verified domain's record is missing (`missing_checks`, at most one a day, from `missing_since`); after 7 it is
-- `lapsed` (`lapsed_since`). A DNS failure counts as neither found nor missing.
--
-- A domain is verified by at most one organisation: the partial unique index on `domain` holds across organisations
-- whatever row-level security shows, so of two organisations verifying it at once one gets `23505` (`domain_taken`).
-- The daily re-check lists verified domains of every organisation through `Db.system('sso.domains')`
-- (SYSTEM_DB_USES.md) and works on each in `withOrg`.

create table org_domains (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  domain citext not null check (length(domain) between 1 and 253),
  token_hash bytea not null check (length(token_hash) = 32),
  token_enc bytea not null,
  state text not null check (state in ('pending', 'verified', 'lapsed')),
  verified_at timestamptz,
  last_checked_at timestamptz,
  missing_since timestamptz,
  missing_checks int not null default 0 check (missing_checks between 0 and 1000),
  lapsed_since timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  check (state <> 'verified' or verified_at is not null),
  check (state <> 'lapsed' or lapsed_since is not null)
);
-- One row per domain in an organisation (409 `domain_exists`); also the organisation's index.
create unique index org_domains_org_domain_key on org_domains (org_id, domain);
-- One organisation per verified domain.
create unique index org_domains_verified_domain_key on org_domains (domain) where state = 'verified';
alter table org_domains enable row level security;
alter table org_domains force row level security;
create policy org_isolation on org_domains
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
