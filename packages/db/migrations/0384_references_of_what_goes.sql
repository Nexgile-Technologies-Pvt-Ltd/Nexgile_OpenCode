-- migrate: no-transaction
-- #1717: when a row goes, PostgreSQL looks for the rows that name it. These references had no index that it could use, so it read all rows
-- of the organisation for each row that went (of every organisation where the reference has no org_id). The deletion of an organisation, or
-- of a project, with 20,000 feedback items and as many work items took 34 seconds, and a statement has 15. Built concurrently so that writes
-- go on during the build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists agent_jobs_spec_ref_idx;
create index concurrently agent_jobs_spec_ref_idx on agent_jobs (org_id, spec_id) where spec_id is not null;
drop index concurrently if exists agent_jobs_document_ref_idx;
create index concurrently agent_jobs_document_ref_idx on agent_jobs (org_id, document_id) where document_id is not null;
drop index concurrently if exists feedback_items_duplicate_of_ref_idx;
create index concurrently feedback_items_duplicate_of_ref_idx on feedback_items (org_id, duplicate_of) where duplicate_of is not null;
drop index concurrently if exists open_point_links_of_point_ref_idx;
create index concurrently open_point_links_of_point_ref_idx on open_point_links (org_id, point_id);
drop index concurrently if exists open_points_changes_job_ref_idx;
create index concurrently open_points_changes_job_ref_idx on open_points (org_id, changes_job_id) where changes_job_id is not null;
drop index concurrently if exists open_points_test_item_ref_idx;
create index concurrently open_points_test_item_ref_idx on open_points (org_id, test_item_id) where test_item_id is not null;
drop index concurrently if exists org_ai_connections_error_workspace_ref_idx;
create index concurrently org_ai_connections_error_workspace_ref_idx on org_ai_connections (last_error_workspace_id) where last_error_workspace_id is not null;
drop index concurrently if exists repository_creations_export_ref_idx;
create index concurrently repository_creations_export_ref_idx on repository_creations (export_id) where export_id is not null;
drop index concurrently if exists repository_creations_work_item_ref_idx;
create index concurrently repository_creations_work_item_ref_idx on repository_creations (work_item_id) where work_item_id is not null;
drop index concurrently if exists requirement_sources_of_document_ref_idx;
create index concurrently requirement_sources_of_document_ref_idx on requirement_sources (org_id, document_id);
drop index concurrently if exists rule_checks_of_rule_ref_idx;
create index concurrently rule_checks_of_rule_ref_idx on rule_checks (org_id, rule_id);
drop index concurrently if exists runner_events_runner_ref_idx;
create index concurrently runner_events_runner_ref_idx on runner_events (org_id, runner_instance_id);
drop index concurrently if exists spec_attachments_document_ref_idx;
create index concurrently spec_attachments_document_ref_idx on spec_attachments (org_id, document_id) where document_id is not null;
drop index concurrently if exists spec_phase_approvals_version_ref_idx;
create index concurrently spec_phase_approvals_version_ref_idx on spec_phase_approvals (version_id);
drop index concurrently if exists spec_projects_agent_workspace_ref_idx;
create index concurrently spec_projects_agent_workspace_ref_idx on spec_projects (agent_workspace_id) where agent_workspace_id is not null;
drop index concurrently if exists studio_chat_messages_workspace_ref_idx;
create index concurrently studio_chat_messages_workspace_ref_idx on studio_chat_messages (workspace_id) where workspace_id is not null;
drop index concurrently if exists test_bugs_of_run_ref_idx;
create index concurrently test_bugs_of_run_ref_idx on test_bugs (org_id, run_id) where run_id is not null;
drop index concurrently if exists theme_proposals_of_item_ref_idx;
create index concurrently theme_proposals_of_item_ref_idx on theme_proposals (org_id, item_id);
drop index concurrently if exists theme_proposals_theme_ref_idx;
create index concurrently theme_proposals_theme_ref_idx on theme_proposals (org_id, theme_id) where theme_id is not null;
drop index concurrently if exists work_item_context_links_document_ref_idx;
create index concurrently work_item_context_links_document_ref_idx on work_item_context_links (org_id, document_id) where document_id is not null;
drop index concurrently if exists work_item_context_links_feedback_ref_idx;
create index concurrently work_item_context_links_feedback_ref_idx on work_item_context_links (org_id, feedback_item_id) where feedback_item_id is not null;
drop index concurrently if exists work_item_context_links_theme_ref_idx;
create index concurrently work_item_context_links_theme_ref_idx on work_item_context_links (org_id, theme_id) where theme_id is not null;
drop index concurrently if exists work_item_links_of_item_ref_idx;
create index concurrently work_item_links_of_item_ref_idx on work_item_links (org_id, item_id);
