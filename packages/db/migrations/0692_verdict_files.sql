-- EAS-6: verdicts that experts without an account give in a table outside of the platform, and that come back with it
-- (apps/platform-api/src/specs/rule-samples/verdict-files/, docs/specs/rule-checks.md).
--
-- rule_sample_files: one row per table that somebody brought back for a sample. The file itself is not kept: its name, a
-- SHA-256 of its bytes and its rows are. `expert`: who filled it in, as the person who brought it says. `state`: `read` (looked at,
-- nothing changed yet), `taken` (its verdicts count) and `taken_back`. `busy_until`: somebody is writing what its verdicts do at
-- the rules, so nobody else starts. `sample_was`: what the sample was before it was taken over, to go back to.
--
-- rule_sample_file_rows: its rows that say something, or that are a rule of the sample. `said`: the cell of the verdict as it was
-- written. `answer`: what it means, or what the person who brought it decided (`decided`). `problem`: why it was not understood.
-- `check_id`, `effect`, `point`: what became of it at the rule, once it was taken over; `made_point`: the open point is there because of it.
--
-- An answer of such an expert is an answer like any other (rule_sample_grades, rule_checks): nobody's account, a name, and the file it
-- stands in. `expert_key`: the name without case and spaces, by which the same person is known again.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit
-- policies, indexes starting with org_id (those of the tables that were there: 0693). Rows go with their sample. People become null when they are deleted. Expand only.

create table rule_sample_files (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  sample_id uuid not null,
  number integer not null check (number >= 1),
  name text not null check (char_length(name) between 1 and 255),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  expert text check (char_length(expert) between 1 and 100),
  state text not null default 'read' check (state in ('read', 'taken', 'taken_back')),
  doubled integer not null default 0 check (doubled >= 0),
  brought_by uuid references users (id) on delete set null,
  brought_at timestamptz not null default now(),
  taken_by uuid references users (id) on delete set null,
  taken_at timestamptz,
  taken_back_by uuid references users (id) on delete set null,
  taken_back_at timestamptz,
  busy_until timestamptz,
  sample_was jsonb,
  updated_at timestamptz not null default now(),
  check ((state = 'read') = (taken_at is null)),
  check ((state = 'taken_back') = (taken_back_at is not null)),
  unique (org_id, id),
  unique (org_id, sample_id, number),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, sample_id) references rule_samples (org_id, id) on delete cascade
);
create index rule_sample_files_project_idx on rule_sample_files (org_id, project_id);
create index rule_sample_files_brought_by_idx on rule_sample_files (brought_by) where brought_by is not null;
create index rule_sample_files_taken_by_idx on rule_sample_files (taken_by) where taken_by is not null;
create index rule_sample_files_taken_back_by_idx on rule_sample_files (taken_back_by) where taken_back_by is not null;

create table rule_sample_file_rows (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  file_id uuid not null,
  position integer not null check (position >= 1),
  sheet text check (char_length(sheet) <= 100),
  row_number integer not null check (row_number >= 1),
  sample_rule_id uuid,
  expert text check (char_length(expert) between 1 and 100),
  said text not null default '' check (char_length(said) <= 200),
  words text check (char_length(words) <= 4000),
  answer text check (answer in ('right', 'nearly', 'wrong', 'handbook', 'unknown')),
  right_text text check (char_length(right_text) between 1 and 4000),
  sure text check (sure in ('sure', 'fairly', 'unsure')),
  remark text check (char_length(remark) between 1 and 2000),
  problem text check (problem in ('unknown_word', 'no_verdict', 'two_verdicts', 'words_changed', 'contradicts', 'too_long', 'no_rule', 'other_sample')),
  decided boolean not null default false,
  left_out boolean not null default false,
  grade_id uuid,
  check_id uuid,
  effect text check (effect in ('confirmed', 'suggested', 'point', 'marked', 'none', 'same', 'taken_back')),
  point integer check (point >= 1),
  made_point boolean not null default false,
  unique (org_id, id),
  unique (org_id, file_id, position),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references rule_sample_files (org_id, id) on delete cascade,
  foreign key (org_id, sample_rule_id) references rule_sample_rules (org_id, id) on delete cascade,
  foreign key (org_id, check_id) references rule_checks (org_id, id) on delete set null (check_id)
);
create index rule_sample_file_rows_project_idx on rule_sample_file_rows (org_id, project_id);
create index rule_sample_file_rows_rule_idx on rule_sample_file_rows (org_id, sample_rule_id) where sample_rule_id is not null;
create index rule_sample_file_rows_check_idx on rule_sample_file_rows (org_id, check_id) where check_id is not null;

do $$
declare
  t text;
begin
  foreach t in array array['rule_sample_files', 'rule_sample_file_rows'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]))', t);
  end loop;
end
$$;

-- An answer from such a file: whose it is, where it stands, and what was written beside it. A verdict from a file may say that a rule is
-- not quite right without saying what is, or "wrong" with it; an answer on the page never does. `late`: it came after the sample had ended,
-- so it does not count for the figure.
alter table rule_sample_grades
  add column expert_name text,
  add column expert_key text,
  add column file_id uuid,
  add column sure text,
  add column remark text,
  add column late boolean not null default false;
alter table rule_sample_grades drop constraint rule_sample_grades_check;
alter table rule_sample_grades
  add constraint rule_sample_grades_right_check check (file_id is not null or (answer in ('nearly', 'handbook')) = (right_text is not null)) not valid,
  add constraint rule_sample_grades_expert_check check (
    (file_id is null) = (expert_name is null) and (file_id is null) = (expert_key is null) and (file_id is null or user_id is null)
    and char_length(expert_name) between 1 and 100 and char_length(expert_key) between 1 and 100
    and sure in ('sure', 'fairly', 'unsure') and char_length(remark) between 1 and 2000) not valid,
  add constraint rule_sample_grades_file_fk foreign key (org_id, file_id) references rule_sample_files (org_id, id) on delete cascade not valid;
alter table rule_sample_grades validate constraint rule_sample_grades_right_check;
alter table rule_sample_grades validate constraint rule_sample_grades_expert_check;
alter table rule_sample_grades validate constraint rule_sample_grades_file_fk;

-- What such an expert says of a rule in its document: `brought_by` stands for it, as nobody else can.
alter table rule_checks
  add column expert_name text,
  add column expert_key text,
  add column brought_by uuid references users (id) on delete set null;
alter table rule_checks
  add constraint rule_checks_expert_check check (
    (expert_name is null) = (expert_key is null) and (expert_key is null or expert_user_id is null) and (brought_by is null or expert_key is not null)
    and char_length(expert_name) between 1 and 100 and char_length(expert_key) between 1 and 100) not valid;
alter table rule_checks validate constraint rule_checks_expert_check;

-- The rule is confirmed by what an expert without an account said: their name. `confirmed_by` is who brought it.
alter table feature_rules add column confirmed_expert text;
alter table feature_rules add constraint feature_rules_confirmed_expert_check check (confirmed_expert is null or (confirmed_at is not null and char_length(confirmed_expert) between 1 and 100)) not valid;
alter table feature_rules validate constraint feature_rules_confirmed_expert_check;
