-- migrate: no-transaction
-- SGN-8 (#1082): the indexes of 0229 on spec_phase_approvals and spec_phase_reopens, built concurrently so that writes go on during the build.
-- Each is dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the
-- top.
--
-- One open approval for a person and step, whoever gives it for them (apps/platform-api/src/specs/approvals.ts checks both
-- people with the spec row locked), and the rows of an account that is deleted.
drop index concurrently if exists spec_phase_approvals_open_for_key;
create unique index concurrently spec_phase_approvals_open_for_key
  on spec_phase_approvals (org_id, spec_id, phase, step_id, for_user_id) where withdrawn_at is null and for_user_id is not null;
drop index concurrently if exists spec_phase_approvals_for_user_idx;
create index concurrently spec_phase_approvals_for_user_idx
  on spec_phase_approvals (for_user_id) where for_user_id is not null;
drop index concurrently if exists spec_phase_reopens_for_user_idx;
create index concurrently spec_phase_reopens_for_user_idx
  on spec_phase_reopens (for_user_id) where for_user_id is not null;
