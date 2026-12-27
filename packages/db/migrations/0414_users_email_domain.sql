-- migrate: no-transaction
-- The accounts with an address at one domain (docs/cloud/organisations-and-roles.md#people-of-your-domains-who-are-not-here),
-- the newest first.
drop index concurrently if exists users_email_domain_idx;
create index concurrently users_email_domain_idx on users (lower(substring(primary_email::text from '@([^@]+)$')), created_at desc, id desc) where deleted_at is null;
