-- Automation triggers of a project's approvals and releases (apps/platform-api/src/automations/triggers/activity.ts,
-- docs/specs/automations.md#triggers). Four trigger types join the others: review_requested
-- (specs.phase.review_requested), phase_approved (specs.phase.approved), phase_reopened (specs.phase.reopened) and
-- release_frozen (specs.release.frozen).
--
-- Expand only: every trigger the release before this one can write passes the wider check too.
alter table automations drop constraint automations_trigger_check;
alter table automations add constraint automations_trigger_check check (
  jsonb_typeof(trigger) = 'object'
  and trigger->>'type' in ('schedule', 'once', 'code_push', 'document_created', 'document_edited', 'work_item_created', 'work_item_status',
                           'knowledge_file_added', 'knowledge_file_changed', 'feedback_created', 'test_case_created', 'test_case_edited',
                           'test_run_completed', 'bug_reported', 'review_requested', 'phase_approved', 'phase_reopened', 'release_frozen')
  and octet_length(trigger::text) <= 8192
) not valid;
alter table automations validate constraint automations_trigger_check;
