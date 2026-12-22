-- migrate: no-transaction
-- SGN-1 (#1067): the indexes of 0154, built concurrently on their existing tables so that writes go on during the build.
-- Each is dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the
-- top.
--
-- One open approval per person and step of a phase (before: per person and phase). A policy lets one person approve in
-- one step only unless it says otherwise; apps/platform-api/src/specs/approvals.ts checks that with the spec row locked.
drop index concurrently if exists spec_phase_approvals_open_step_key;
create unique index concurrently spec_phase_approvals_open_step_key
  on spec_phase_approvals (org_id, spec_id, phase, step_id, user_id) where withdrawn_at is null;
drop index concurrently if exists spec_phase_approvals_open_key;
-- The send backs of a thread, for the foreign key's `set null (thread_id)` when a thread goes.
drop index concurrently if exists spec_phase_reopens_thread;
create index concurrently spec_phase_reopens_thread
  on spec_phase_reopens (org_id, thread_id) where thread_id is not null;
-- The specs whose policy has a reminder, for the job that reads them (specs/approval-reminders.ts).
drop index concurrently if exists specs_approval_reminders;
create index concurrently specs_approval_reminders
  on specs (org_id, id) where jsonb_exists(approval_steps, 'remindAfterDays') and deleted_at is null;
