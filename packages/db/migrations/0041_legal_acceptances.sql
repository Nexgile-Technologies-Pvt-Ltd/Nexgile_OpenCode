-- OPS-14: which versions of the terms, the acceptable use policy and the privacy notice each person accepted
-- (apps/platform-api/src/legal/acceptance.ts; the versions are in packages/platform-client/src/legal.ts). One row per
-- person, document and version: accepting the same version again changes nothing.
--
-- A person's table, not an organisation's (GLOBAL_TABLES.md): row-level security on `user_id = app.user_id`, so
-- `Db.withUser` reads and writes only that person's rows. Rows are never changed or deleted by the request role; they
-- go with the person (the foreign key's cascade when the account is deleted, OPS-07).

create table legal_acceptances (
  user_id uuid not null references users(id) on delete cascade,
  document text not null check (document in ('terms', 'acceptable-use', 'privacy')),
  version text not null check (version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  accepted_at timestamptz not null default now(),
  primary key (user_id, document, version)
);
alter table legal_acceptances enable row level security;
alter table legal_acceptances force row level security;
create policy user_isolation on legal_acceptances
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
revoke update, delete, truncate on legal_acceptances from nexgile_app;
