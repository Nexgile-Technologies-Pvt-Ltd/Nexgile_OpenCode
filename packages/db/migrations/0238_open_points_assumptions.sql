-- REG-4: assumptions among the open points of a project (docs/specs/open-points.md): what the team goes on with while
-- nobody knows the answer. The kind `assumption` and its states `confirmed` and `wrong` are in 0206's checks already.
--
-- assumed: what the team goes on with; how_to_check: how the answer can be found; if_wrong: what changes then. Each is
-- null until somebody writes it, and for a contradiction.
-- overdue_for: the due date the project's Admins were told of, so that they are told once for each date (as
-- due_soon_for is for the owner).
-- changes_job_id: the newest agent job that suggests what a wrong assumption changes. Null again once the job's row goes.
--
-- Expand only.
alter table open_points
  add column assumed text,
  add column how_to_check text,
  add column if_wrong text,
  add column overdue_for date,
  add column changes_job_id uuid;
alter table open_points add constraint open_points_assumption_check check (
  (kind = 'assumption' or (assumed is null and how_to_check is null and if_wrong is null))
  and char_length(assumed) between 1 and 2000 and char_length(how_to_check) between 1 and 2000 and char_length(if_wrong) between 1 and 2000
) not valid;
alter table open_points validate constraint open_points_assumption_check;
alter table open_points add constraint open_points_changes_job_fkey
  foreign key (org_id, changes_job_id) references agent_jobs (org_id, id) on delete set null (changes_job_id) not valid;
alter table open_points validate constraint open_points_changes_job_fkey;
