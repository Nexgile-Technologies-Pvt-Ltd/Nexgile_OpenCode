-- PRQ-7 (#2321): signed commits (apps/platform-api/src/modules/git/signing/, docs/cloud/signed-commits.md).
--
-- 1. `commit_signing_keys`: the SSH keys that sign commits: an organisation's (`user_id` null), or the own key of a member whose name
--    stands on commits. `private_key_encrypted`: the private half (PKCS #8), encrypted with the organisation's key; emptied once the key
--    ended, and in no answer, log line or audit row. `signs_from`, `ends_at`: a key that takes the place of another signs from the moment
--    in which the other ends, so at most one signs at a time. The key that signs is the newest `signs_from` that has come, of those that
--    did not end. `signer_name`, `signer_email`: the account at the Git servers that holds an organisation's key, which is the
--    committer; a person's is their own account there. `checks`: what each Git server said of a commit signed with it, by its address.
-- 2. `agent_commits.signature`: null: not signed; `signed`: it is, and the Git server was not asked yet or does not say; `verified` or
--    `unverified`: what the server says, and then `signature_doubt` why. `signature_tries`: how often it was asked in vain.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- keys starting with org_id. A person's rows go with their membership. Expand only: a new table, and columns that may be empty or
-- have a constant default.
create table commit_signing_keys (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  user_id uuid,
  public_key text not null check (length(public_key) between 40 and 1500),
  fingerprint text not null check (fingerprint ~ '^SHA256:[A-Za-z0-9+/]{43}$'),
  origin text not null check (origin in ('made', 'brought')),
  signer_name text check (length(signer_name) between 1 and 200),
  signer_email text check (length(signer_email) between 3 and 320),
  private_key_encrypted bytea,
  signs_from timestamptz not null,
  ends_at timestamptz,
  checks jsonb not null default '{}'::jsonb check (jsonb_typeof(checks) = 'object'),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  unique nulls not distinct (org_id, user_id, fingerprint),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  check ((user_id is null) = (signer_name is not null and signer_email is not null)),
  check (private_key_encrypted is not null or ends_at is not null)
);
create index commit_signing_keys_user_idx on commit_signing_keys (user_id) where user_id is not null;
create index commit_signing_keys_maker_idx on commit_signing_keys (created_by) where created_by is not null;
create index commit_signing_keys_ends_idx on commit_signing_keys (ends_at) where private_key_encrypted is not null and ends_at is not null;
alter table commit_signing_keys enable row level security;
alter table commit_signing_keys force row level security;
create policy org_isolation on commit_signing_keys
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on commit_signing_keys as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on commit_signing_keys as permissive for select to nexgile_backup using (true);
-- a person's own, across their organisations, for the export of their data (outside of an organisation's transaction only)
create policy person_reads on commit_signing_keys for select
  using (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid);

alter table agent_commits
  add column signature text check (signature in ('signed', 'verified', 'unverified')),
  add column signature_doubt text check (signature_doubt in ('unknown_key', 'no_account', 'address', 'ended', 'other')),
  add column signature_tries smallint not null default 0;
