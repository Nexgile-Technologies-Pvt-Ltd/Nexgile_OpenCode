-- RUL-3: single rules of feature documents sent to people who know them (apps/platform-api/src/specs/rule-checks/,
-- docs/specs/rule-checks.md).
--
-- rule_checks: one row per rule and person asked; asked again with other words, the same row waits again. `state`:
-- `waiting`, `confirmed` (the rule is right), `corrected` (it is not, and `right_text` is), `rejected` (it is not, and the
-- person does not know what is), `unknown` (they do not know) and `not_mine` (somebody else knows). `needed`: how many
-- people must say that the rule is right. `wording`: the rule's words when it was sent, and since the answer those the
-- answer is about; `wording_key` and `right_key`: SHA-256 of the words without spaces and case (`feature_rules.text_key`).
-- `evidence_key`: what lines of code the rule rested on then. `code_wrong`: the person said that the code does it wrong
-- too. `suggestion_id`: the correction in the document; `landed_at`: since when it is the document's text.
-- `open_point_id`: the point about two answers that contradict each other. `reminders`: how many the person got.
--
-- rule_check_answers: every answer, never changed; the newest one is the check's.
--
-- People become null when they are deleted. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles and backup_read policies, indexes starting with org_id. Rows go with their rule.
-- Expand only.

create table rule_checks (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  rule_id uuid not null,
  expert_user_id uuid references users (id) on delete set null,
  state text not null default 'waiting' check (state in ('waiting', 'confirmed', 'corrected', 'rejected', 'unknown', 'not_mine')),
  needed smallint not null default 1 check (needed between 1 and 2),
  wording text not null check (char_length(wording) <= 4000),
  wording_key text not null check (wording_key ~ '^[0-9a-f]{64}$'),
  evidence_key text not null check (evidence_key ~ '^[0-9a-f]{32}$'),
  right_text text check (char_length(right_text) between 1 and 4000),
  right_key text check (right_key ~ '^[0-9a-f]{64}$'),
  code_wrong boolean,
  suggestion_id uuid,
  landed_at timestamptz,
  open_point_id uuid,
  sent_by uuid references users (id) on delete set null,
  sent_at timestamptz not null,
  passed_by uuid references users (id) on delete set null,
  answered_at timestamptz,
  reminders smallint not null default 0 check (reminders between 0 and 2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check ((state = 'waiting') = (answered_at is null)),
  check ((state = 'corrected') = (right_text is not null) and (right_text is null) = (right_key is null)),
  check (state in ('corrected', 'rejected') or code_wrong is null),
  check (state = 'corrected' or landed_at is null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete cascade,
  foreign key (org_id, suggestion_id) references spec_suggestions (org_id, id) on delete set null (suggestion_id),
  foreign key (org_id, open_point_id) references open_points (org_id, id) on delete set null (open_point_id)
);
-- The same rule and the same person: one check.
create unique index rule_checks_person_key on rule_checks (org_id, rule_id, expert_user_id) where expert_user_id is not null;
-- A person's queue, and how much waits for them in the organisation.
create index rule_checks_expert_idx on rule_checks (org_id, expert_user_id, state);
create index rule_checks_project_idx on rule_checks (org_id, project_id, state);
create index rule_checks_document_idx on rule_checks (org_id, document_id);
create index rule_checks_suggestion_idx on rule_checks (org_id, suggestion_id) where suggestion_id is not null;
create index rule_checks_open_point_idx on rule_checks (org_id, open_point_id) where open_point_id is not null;
-- The worker's read across organisations: who waits for a reminder.
create index rule_checks_remind_idx on rule_checks (sent_at) where state = 'waiting' and reminders < 2;
create index rule_checks_expert_user_idx on rule_checks (expert_user_id) where expert_user_id is not null;
create index rule_checks_sent_by_idx on rule_checks (sent_by) where sent_by is not null;
create index rule_checks_passed_by_idx on rule_checks (passed_by) where passed_by is not null;
alter table rule_checks enable row level security;
alter table rule_checks force row level security;
create policy org_isolation on rule_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_checks as permissive for select to nexgile_backup using (true);

create table rule_check_answers (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  check_id uuid not null,
  state text not null check (state in ('confirmed', 'corrected', 'rejected', 'unknown', 'not_mine')),
  wording text not null check (char_length(wording) <= 4000),
  right_text text check (char_length(right_text) between 1 and 4000),
  code_wrong boolean,
  answered_by uuid references users (id) on delete set null,
  answered_at timestamptz not null,
  unique (org_id, id),
  check ((state = 'corrected') = (right_text is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, check_id) references rule_checks (org_id, id) on delete cascade
);
create index rule_check_answers_check_idx on rule_check_answers (org_id, check_id, answered_at desc, id desc);
create index rule_check_answers_project_idx on rule_check_answers (org_id, project_id);
create index rule_check_answers_answered_by_idx on rule_check_answers (answered_by) where answered_by is not null;
alter table rule_check_answers enable row level security;
alter table rule_check_answers force row level security;
create policy org_isolation on rule_check_answers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_check_answers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_check_answers as permissive for select to nexgile_backup using (true);
