-- SGN-5 (#1079): requests from one project to another, with dates (apps/platform-api/src/specs/project-requests/).
--
-- project_requests: one row for each thing a project needs from another project of its organisation. `project_id` asks,
-- `item_id` or `spec_id` is what it asks for, `to_project_id` answers. `number` makes the request's key in the asking
-- project (`NEX-R4`), which its line in `tasks.md` carries. `state`: `sent`; `accepted` for the date `accepted_for`,
-- with the work item that answers it (`answer_item_id`); `refused` with a reason; `done` when that item is done;
-- `withdrawn` by the asking project. The promised date follows the due date of the answering item, so `accepted_for`
-- keeps the last one when the item loses its date or is deleted.
--
-- Rows go with the asking project. When the receiving project, an item, a spec or a person is deleted, the row stays
-- (`set null`); `to_project_name` is the receiving project's name when the request was sent, for a project that is gone.
-- `unanswered_noticed_at` is when the asking side heard that nobody answered.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies. Expand only: one new table that nothing before this release reads. The settings of a receiving project
-- (whether it takes requests, and who hears of them) are `spec_projects.settings.requests`.
create table project_requests (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  number integer not null check (number >= 1),
  item_id uuid,
  spec_id uuid,
  to_project_id uuid,
  to_project_name text not null check (char_length(to_project_name) between 1 and 120),
  title text not null check (char_length(title) between 1 and 300),
  need text not null check (octet_length(need) between 1 and 16384),
  needed_by date not null,
  state text not null default 'sent' check (state in ('sent', 'accepted', 'refused', 'done', 'withdrawn')),
  accepted_for date,
  answer_item_id uuid,
  refusal_reason text check (char_length(refusal_reason) between 1 and 2000),
  created_by uuid references users(id) on delete set null,
  sent_at timestamptz not null,
  answered_by uuid references users(id) on delete set null,
  answered_at timestamptz,
  closed_at timestamptz,
  unanswered_noticed_at timestamptz,
  version integer not null default 1 check (version >= 1),
  updated_at timestamptz not null,
  unique (org_id, id),
  check (item_id is null or spec_id is null),
  check (state not in ('accepted', 'done') or accepted_for is not null),
  check ((state = 'refused') = (refusal_reason is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, to_project_id) references spec_projects (org_id, id) on delete set null (to_project_id),
  foreign key (org_id, item_id) references work_items (org_id, id) on delete set null (item_id),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete set null (spec_id),
  foreign key (org_id, answer_item_id) references work_items (org_id, id) on delete set null (answer_item_id)
);
create unique index project_requests_number_key on project_requests (org_id, project_id, number);
create index project_requests_received_idx on project_requests (org_id, to_project_id, sent_at desc, id desc) where to_project_id is not null;
create index project_requests_item_idx on project_requests (org_id, item_id) where item_id is not null;
create index project_requests_spec_idx on project_requests (org_id, spec_id) where spec_id is not null;
create index project_requests_answer_idx on project_requests (org_id, answer_item_id) where answer_item_id is not null;
create index project_requests_waiting_idx on project_requests (sent_at) where state = 'sent' and unanswered_noticed_at is null;
create index project_requests_created_by_idx on project_requests (created_by) where created_by is not null;
create index project_requests_answered_by_idx on project_requests (answered_by) where answered_by is not null;
alter table project_requests enable row level security;
alter table project_requests force row level security;
create policy org_isolation on project_requests
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on project_requests as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on project_requests as permissive for select to nexgile_backup using (true);
