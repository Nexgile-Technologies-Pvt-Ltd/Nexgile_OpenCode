-- SAF-1 (#2033): the content rules of a whole organisation (apps/platform-api/src/studio/content-rules, docs/agents/content-rules.md): what no
-- agent of the company may take in or give out. Every connected Runtime gets the newest version that was signed.
--
-- studio_content_rules: one row for each version. At most one of them is open: a draft (`draft`), one that waits for a second person (`asked`)
-- or for the signature of a key that stays with the customer (`approved`). A signed one never changes. A draft that somebody throws away is
-- deleted, and its number is free again: nobody outside of Studio ever heard of it.
-- `revision` counts the changes of the words, so that nobody overwrites or approves what they did not see. `back_to`: the older version whose
-- words it began with. `written_by`: everybody who changed it, none of whom may approve it; null stands for somebody whose account is deleted.
-- `rules_encrypted`: the rules as JSON, and `file_encrypted`: the file that is signed, both with the organisation's key, because a list of
-- words can be secret. `digest`: the SHA-256 of what was signed, by which a Runtime names the version. `signed_with`: the key.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- keys and indexes starting with org_id. Expand only: one new table.
create table studio_content_rules (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  number integer not null check (number between 1 and 1000000000),
  state text not null check (state in ('draft', 'asked', 'approved', 'signed')),
  revision integer not null check (revision >= 1),
  back_to integer check (back_to between 1 and 1000000000),
  rules_encrypted bytea not null check (octet_length(rules_encrypted) <= 8388608),
  written_by uuid[] not null default '{}',
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null,
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz,
  asked_words text check (length(asked_words) <= 2000),
  refused_by uuid references users(id) on delete set null,
  refused_at timestamptz,
  refused_words text check (length(refused_words) <= 2000),
  approved_by uuid references users(id) on delete set null,
  approved_at timestamptz,
  approved_words text check (length(approved_words) <= 2000),
  file_encrypted bytea check (octet_length(file_encrypted) <= 16777216),
  signed_by uuid references users(id) on delete set null,
  signed_at timestamptz,
  signed_with uuid,
  digest text check (digest ~ '^[0-9a-f]{64}$'),
  file_bytes integer check (file_bytes >= 1),
  primary key (org_id, id),
  unique (org_id, number),
  check ((state in ('asked', 'approved', 'signed')) = (asked_at is not null)),
  check ((state in ('approved', 'signed')) = (approved_at is not null)),
  check ((state in ('approved', 'signed')) = (file_encrypted is not null)),
  check ((state = 'signed') = (signed_at is not null and digest is not null and file_bytes is not null)),
  foreign key (org_id, signed_with) references studio_signing_keys (org_id, id)
);
create unique index studio_content_rules_open on studio_content_rules (org_id) where state <> 'signed';
create index studio_content_rules_signed on studio_content_rules (org_id, number desc) where state = 'signed';
alter table studio_content_rules enable row level security;
alter table studio_content_rules force row level security;
create policy org_isolation on studio_content_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_content_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_content_rules as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_content_rules as restrictive for select to nexgile_app using ((select public.guest_open()));
