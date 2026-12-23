-- SRC-13 (#916): an address of a project for forwarded emails (apps/platform-api/src/knowledge/mail,
-- docs/adr/0030-incoming-mail.md).
--
-- knowledge_mail_addresses: the address people forward emails to; at most one of a project. local_part is what stands
-- before the @, the project's key and random letters; what stands behind it is a setting of the deployment. A new address
-- takes the old one's place, which then belongs to nobody. folder_id: where the emails go; null: the folder was deleted, or
-- none came yet.
--
-- knowledge_mails: one row for each email that became a file: who sent it (50 a day for one person), and a digest of its
-- id, so that an email that is delivered twice is one file. Never an address, a subject or a text. Rows older than seven
-- days go when the next one comes.
--
-- People: both go with the person who sent an email, created_by becomes null. Tenant convention: org_id, row-level security
-- enabled and forced, the org_isolation, platform_roles and backup_read policies, keys starting with org_id. area_limit
-- (SGN-7): nobody with a role on a part of a project only reads them. Everything goes with the project. Expand only.
create table knowledge_mail_addresses (
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  local_part text not null check (local_part ~ '^[a-z0-9]{1,8}-[a-z0-9]{8,40}$'),
  folder_id uuid,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, folder_id) references knowledge_folders (org_id, id) on delete set null (folder_id)
);
-- An email arrives before its organisation is known: the address is one of all organisations.
create unique index knowledge_mail_addresses_local_part on knowledge_mail_addresses (local_part);
create index knowledge_mail_addresses_folder_idx on knowledge_mail_addresses (org_id, folder_id) where folder_id is not null;
create index knowledge_mail_addresses_created_by_idx on knowledge_mail_addresses (created_by) where created_by is not null;
alter table knowledge_mail_addresses enable row level security;
alter table knowledge_mail_addresses force row level security;
create policy org_isolation on knowledge_mail_addresses
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_mail_addresses as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_mail_addresses as permissive for select to nexgile_backup using (true);
create policy area_limit on knowledge_mail_addresses as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table knowledge_mails (
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  message_digest bytea not null check (octet_length(message_digest) = 32),
  user_id uuid not null references users (id) on delete cascade,
  received_at timestamptz not null,
  primary key (org_id, project_id, message_digest),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index knowledge_mails_day_idx on knowledge_mails (org_id, user_id, received_at);
create index knowledge_mails_user_idx on knowledge_mails (user_id);
alter table knowledge_mails enable row level security;
alter table knowledge_mails force row level security;
create policy org_isolation on knowledge_mails
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_mails as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_mails as permissive for select to nexgile_backup using (true);
create policy area_limit on knowledge_mails as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
