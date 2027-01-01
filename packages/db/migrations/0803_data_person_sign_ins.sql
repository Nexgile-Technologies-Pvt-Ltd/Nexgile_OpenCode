-- ACR-8 (#2463): a person signs in on a page of Salesforce, ServiceNow or Microsoft Dynamics, so that a question of theirs gets what they may see there
-- (docs/cloud/data-apps.md, apps/platform-api/src/data-connections/own-sign-in.ts).
--
-- data_person_accounts: the tokens of such a sign-in stand in secret_encrypted, encrypted with the key of the organisation. It is null when the system does not take the sign-in any more: the
--   row stays, so that the person reads that they have to sign in again. account is null when the system did not say who signed in. renewing_until: one program renews the tokens until then, and
--   the others wait for it, because a renewal often works once.
-- data_person_tries: sign-ins that a person began and that did not come back yet. Of the state in the address only the SHA-256 is kept. place_version: the code is for the place at which the
--   sign-in began. A row goes when the person comes back, and is good for 10 minutes: the daily `source_sign_ins.sweep` deletes the others.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id. What is kept of a person
-- goes when they leave the organisation, everything of a connection with it, and all with the organisation.
-- Expand only: one new table, one new column, and two columns that may be null. The release before this one writes neither of them null.
alter table data_person_accounts alter column account drop not null, alter column secret_encrypted drop not null, add column renewing_until timestamptz;

create table data_person_tries (
  org_id uuid not null,
  id uuid not null,
  state_hash bytea not null check (octet_length(state_hash) = 32),
  connection_id uuid not null,
  user_id uuid not null,
  place_version integer not null,
  verifier_encrypted bytea not null check (octet_length(verifier_encrypted) <= 4096),
  expires_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, state_hash),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index data_person_tries_connection_idx on data_person_tries (org_id, connection_id);
create index data_person_tries_user_idx on data_person_tries (org_id, user_id);

alter table data_person_tries enable row level security;
alter table data_person_tries force row level security;
create policy org_isolation on data_person_tries using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on data_person_tries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on data_person_tries as permissive for select to nexgile_backup using (true);
create policy guest_limit on data_person_tries as restrictive for select to nexgile_app using ((select public.guest_open()));
