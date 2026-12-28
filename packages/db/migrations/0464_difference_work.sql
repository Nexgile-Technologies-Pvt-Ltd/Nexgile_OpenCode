-- DFT-4 (#1912): what a decision about a difference sets in motion (apps/platform-api/src/drift/differences/work.ts,
-- docs/specs/drift-checks.md#what-follows-from-an-answer).
--
-- drift_differences.made_item_id: the bug that was made of it last. work_item_id is the one that counts now, and is empty again
-- once the difference is open; this one stays, so that the same bug is taken up when somebody decides the same again, and so
-- that one that was deleted is known. No foreign key: a deleted item leaves its id. changes_job_id: the agent job that suggests what the
-- documents have to say. changes_problem: the code of why no such job could be started (no_ai_connection, limit_reached).
-- reopened_by, reopened_at: what opened it again last (person, check, code, text, item, suggestions), for the reader of its page.
--
-- Expand only: nullable columns, metadata only. The release before this one neither reads nor writes them. The index of the
-- foreign key is in the next migration.
alter table drift_differences add column made_item_id uuid;
alter table drift_differences add column changes_job_id uuid;
alter table drift_differences add column changes_problem text;
alter table drift_differences add column reopened_by text;
alter table drift_differences add column reopened_at timestamptz;
alter table drift_differences add constraint drift_differences_reopened_by_check check (reopened_by ~ '^[a-z_]{1,30}$') not valid;
alter table drift_differences validate constraint drift_differences_reopened_by_check;
alter table drift_differences add constraint drift_differences_changes_problem_check check (changes_problem ~ '^[a-z_]{1,60}$') not valid;
alter table drift_differences validate constraint drift_differences_changes_problem_check;
alter table drift_differences add constraint drift_differences_changes_job_fkey foreign key (org_id, changes_job_id) references agent_jobs (org_id, id) on delete set null (changes_job_id) not valid;
alter table drift_differences validate constraint drift_differences_changes_job_fkey;
