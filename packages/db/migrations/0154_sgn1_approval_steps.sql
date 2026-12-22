-- SGN-1 (#1066, #1067): approval steps, ordered groups that each give their own approvals of a phase
-- (apps/platform-api/src/specs/approvals.ts; the rules are packages/spec-model/src/approval-steps.ts).
--
-- - specs.approval_steps: the parts of a spec's approval policy that are about steps (packages/platform-client
--   `ApprovalStepRules`: the steps, a rule for single phases, and what happens to earlier approvals); null for a policy
--   of one list and one number, which is every policy of today. `approval_policy` keeps the roles, people and number, for
--   a policy with steps their totals, so the release before this one still reads a policy that is not wider.
-- - spec_phase_approvals.step_id, step_name: the step an approval was given in and its name at that time. Every approval
--   of today is in `default`, the one step of a policy without steps. `changed_told_at`: when its approver was told that
--   the text changed since (once).
-- - withdraw_reason: also `policy_changed` (fits no open step of a changed policy), `sent_back` and `text_changed`.
-- - spec_phase_reopens.cause: also `sent_back`: a step sent the phase back while it was still open, with the step's name
--   and the comment thread that holds the reason (null once the thread is gone).
--
-- Expand only: new nullable columns, one with a constant default (no rewrite), and checks that allow more than before,
-- added `not valid` and validated afterwards. The one-approval-per-person index becomes one per person and step in
-- 0155_sgn1_approval_step_indexes.sql, built concurrently.
alter table specs add column if not exists approval_steps jsonb;
alter table specs drop constraint if exists specs_approval_steps_check;
alter table specs add constraint specs_approval_steps_check
  check (approval_steps is null or (jsonb_typeof(approval_steps) = 'object' and pg_column_size(approval_steps) <= 131072)) not valid;
alter table specs validate constraint specs_approval_steps_check;

alter table spec_phase_approvals add column if not exists step_id text not null default 'default';
alter table spec_phase_approvals add column if not exists step_name text;
alter table spec_phase_approvals add column if not exists changed_told_at timestamptz;
alter table spec_phase_approvals drop constraint if exists spec_phase_approvals_step_check;
alter table spec_phase_approvals add constraint spec_phase_approvals_step_check
  check (step_id ~ '^[a-z0-9][a-z0-9-]{0,39}$' and length(step_name) <= 60) not valid;
alter table spec_phase_approvals validate constraint spec_phase_approvals_step_check;
alter table spec_phase_approvals drop constraint if exists spec_phase_approvals_withdraw_reason_check;
alter table spec_phase_approvals add constraint spec_phase_approvals_withdraw_reason_check
  check (withdraw_reason in ('withdrawn', 'reopened', 'approver_removed', 'policy_changed', 'sent_back', 'text_changed')) not valid;
alter table spec_phase_approvals validate constraint spec_phase_approvals_withdraw_reason_check;

alter table spec_phase_reopens add column if not exists step_name text;
alter table spec_phase_reopens add column if not exists thread_id uuid;
alter table spec_phase_reopens drop constraint if exists spec_phase_reopens_cause_check;
alter table spec_phase_reopens add constraint spec_phase_reopens_cause_check
  check (cause in ('person', 'suggestion', 'sent_back') and length(step_name) <= 60) not valid;
alter table spec_phase_reopens validate constraint spec_phase_reopens_cause_check;
alter table spec_phase_reopens drop constraint if exists spec_phase_reopens_thread_fk;
alter table spec_phase_reopens
  add constraint spec_phase_reopens_thread_fk foreign key (org_id, thread_id) references spec_comment_threads (org_id, id) on delete set null (thread_id) not valid;
alter table spec_phase_reopens validate constraint spec_phase_reopens_thread_fk;
