-- BTN-3 (#1928): the page Connect, where a project makes the ways in for its feedback
-- (apps/platform-api/src/feedback/senders.ts, tests.ts and mail/, docs/specs/feedback.md#connect).
--
-- feedback_senders: `look`: what was chosen for the sender's button and stands in its two lines (language, colour, side,
-- words, pictures, what is private); null while nothing was chosen. `first_heard_at`: when its first message came, as
-- `last_heard_at` says it of the last one. `work_item_id`: the work item that was made of it for an agent; null when none
-- was, or when it was deleted.
--
-- feedback_tests: messages that a sender's button marked as a test. They are no feedback: no number, no theme, no place in a
-- list, a count, an export or an agent's reading, and they are deleted a day after they came. `sent_from`: the address of the
-- page, or null for a test that was sent on the page Connect itself. `message_id`: the button's own id of the message, so
-- that one sent again after a lost answer is not there twice. No name and no email address is kept of a test, and no picture.
--
-- feedback_mail_addresses: the address that a member forwards an email to, which then is feedback of the project; at most
-- one of a project, as `knowledge_mail_addresses` is for its knowledge. `local_part` is the project's key, `feedback` and
-- random letters, so it is never one of those. An email that came is known by its row in `knowledge_mails`, with which a
-- person's emails of a day are counted for both.
--
-- feedback_items: the source `email`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the sender and the project; who made an address
-- becomes null. Expand only: nullable columns, two new tables, a wider check. `first_heard_at` of a sender that was heard
-- from before is the oldest message that is still there.

alter table feedback_senders
  add column look jsonb constraint feedback_senders_look_check check (jsonb_typeof(look) = 'object' and octet_length(look::text) <= 8192),
  add column first_heard_at timestamptz,
  add column work_item_id uuid;
alter table feedback_senders add constraint feedback_senders_work_item_fkey
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete set null (work_item_id) not valid;
alter table feedback_senders validate constraint feedback_senders_work_item_fkey;
create index feedback_senders_work_item_idx on feedback_senders (org_id, work_item_id) where work_item_id is not null;
update feedback_senders s
  set first_heard_at = least(s.last_heard_at, (select min(i.created_at) from feedback_items i where i.org_id = s.org_id and i.sender_id = s.id))
  where s.last_heard_at is not null;

create table feedback_tests (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  sender_id uuid not null,
  message_id text check (char_length(message_id) between 1 and 100),
  words text not null check (char_length(words) between 1 and 4000),
  kind text check (kind in ('problem', 'wish', 'praise')),
  metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object' and octet_length(metadata::text) <= 4096),
  errors jsonb check (jsonb_typeof(errors) = 'array' and jsonb_array_length(errors) between 1 and 5 and octet_length(errors::text) <= 65536),
  sent_from text check (char_length(sent_from) between 1 and 300),
  created_at timestamptz not null default now(),
  foreign key (org_id, sender_id) references feedback_senders (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- A project's tests, the newest first.
create index feedback_tests_project_idx on feedback_tests (org_id, project_id, created_at desc);
create unique index feedback_tests_message_key on feedback_tests (org_id, sender_id, message_id) where message_id is not null;
create index feedback_tests_sender_idx on feedback_tests (org_id, sender_id);
-- The daily deletion, over all organisations.
create index feedback_tests_created_idx on feedback_tests (created_at);
alter table feedback_tests enable row level security;
alter table feedback_tests force row level security;
create policy org_isolation on feedback_tests
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_tests as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_tests as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_tests as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table feedback_mail_addresses (
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  local_part text not null check (local_part ~ '^[a-z0-9]{1,8}-feedback-[a-z0-9]{8,40}$'),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- An email arrives before its organisation is known: the address is one of all organisations.
create unique index feedback_mail_addresses_local_part on feedback_mail_addresses (local_part);
create index feedback_mail_addresses_created_by_idx on feedback_mail_addresses (created_by) where created_by is not null;
alter table feedback_mail_addresses enable row level security;
alter table feedback_mail_addresses force row level security;
create policy org_isolation on feedback_mail_addresses
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_mail_addresses as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_mail_addresses as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_mail_addresses as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

alter table feedback_items drop constraint feedback_items_source_check;
alter table feedback_items add constraint feedback_items_source_check check (source in ('web_form', 'api', 'mcp', 'member', 'application', 'alarm', 'email')) not valid;
alter table feedback_items validate constraint feedback_items_source_check;
