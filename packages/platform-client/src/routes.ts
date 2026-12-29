/**
 * ROUTES: the one route table of apps/platform-api, assembled from the schema files of each area.
 * Every endpoint issue adds its schema file under `schemas/` and its routes here (PLT-13 owns the route rules).
 */
import { ACTIVITY_ROUTES } from './schemas/activity.ts'
import { AGENT_LIMITS_ROUTES } from './schemas/agent-limits.ts'
import { DIRECTORY_ROUTES } from './schemas/directory.ts'
import { AI_SETTINGS_ROUTES } from './schemas/ai-settings.ts'
import { MODEL_WORDS_ROUTES } from './schemas/model-words.ts'
import { API_TOKEN_ROUTES } from './schemas/api-tokens.ts'
import { OPENAPI_ROUTES } from './schemas/openapi.ts'
import { AUDIT_ROUTES } from './schemas/audit.ts'
import { AUTH_ROUTES } from './schemas/auth.ts'
import { BILLING_ROUTES } from './schemas/billing.ts'
import { FILE_TRANSFER_ROUTES } from './schemas/file-transfers.ts'
import { FLAGS_ROUTES } from './schemas/flags.ts'
import { GIT_ROUTES } from './schemas/git.ts'
import { GIT_CONNECTION_ROUTES } from './schemas/git-connections.ts'
import { KNOWLEDGE_CONNECTION_ROUTES } from './schemas/knowledge-connections.ts'
import { KNOWLEDGE_MAIL_ROUTES } from './schemas/knowledge-mail.ts'
import { KNOWLEDGE_MEETING_ROUTES } from './schemas/knowledge-meetings.ts'
import { KNOWLEDGE_THREAD_ROUTES } from './schemas/knowledge-threads.ts'
import { KNOWLEDGE_PRIVATE_ROUTES } from './schemas/knowledge-private.ts'
import { KNOWLEDGE_TREE_ROUTES } from './schemas/knowledge-tree.ts'
import { KNOWLEDGE_REMOVAL_ROUTES } from './schemas/knowledge-removals.ts'
import { KNOWLEDGE_LABEL_ROUTES } from './schemas/knowledge-label-routes.ts'
import { SPECS_RESTRICTED_ROUTES } from './schemas/specs-restricted.ts'
import { KNOWLEDGE_SHARED_ROUTES } from './schemas/knowledge-shared.ts'
import { GIT_IDENTITY_ROUTES } from './schemas/git-identities.ts'
import { GUEST_ROUTES } from './schemas/guests.ts'
import { HEALTH_ROUTES } from './schemas/health.ts'
import { HOME_ROUTES } from './schemas/home.ts'
import { INVITATION_ROUTES } from './schemas/invitations.ts'
import { KEY_ROUTES } from './schemas/keys.ts'
import { LEGAL_ROUTES } from './schemas/legal.ts'
import { ME_ROUTES } from './schemas/me.ts'
import { COMPANY_ROUTES } from './schemas/company.ts'
import { ROLE_REQUEST_ROUTES } from './schemas/role-requests.ts'
import { MCP_ROUTES } from './schemas/mcp.ts'
import { MEMBER_ROUTES } from './schemas/members.ts'
import { NOTIFICATION_ROUTES } from './schemas/notifications.ts'
import { USAGE_ROUTES } from './schemas/usage.ts'
import { OAUTH_ROUTES } from './schemas/oauth.ts'
import { OBJECT_ROUTES } from './schemas/objects.ts'
import { ORG_ROUTES } from './schemas/orgs.ts'
import { PRIVACY_ROUTES } from './schemas/privacy.ts'
import { RELAY_ROUTES } from './schemas/relay.ts'
import { REPOSITORY_ROUTES } from './schemas/repositories.ts'
import { SECRET_ROUTES } from './schemas/secrets.ts'
import { SOURCE_SIGN_IN_ROUTES } from './schemas/source-sign-ins.ts'
import { STUDIO_ROUTES } from './schemas/studio.ts'
import { STUDIO_ACCESS_ROUTES } from './schemas/studio-access.ts'
import { STUDIO_ONE_PERSON_ROUTES } from './schemas/studio-one-person.ts'
import { STUDIO_LOCK_ROUTES } from './schemas/studio-locks.ts'
import { STUDIO_UNIT_ROUTES } from './schemas/studio-units.ts'
import { STUDIO_UNIT_RULE_ROUTES } from './schemas/studio-unit-rules.ts'
import { STUDIO_NOTE_ROUTES } from './schemas/studio-notes.ts'
import { STUDIO_PACKAGES_ROUTES } from './schemas/studio-packages.ts'
import { STUDIO_ASSISTANT_ROUTES } from './schemas/studio-assistant.ts'
import { STUDIO_DOCUMENT_ROUTES } from './schemas/studio-documents.ts'
import { STUDIO_AGENT_ROUTES } from './schemas/studio-agents.ts'
import { STUDIO_ALL_RUNTIMES_ROUTES } from './schemas/studio-all-runtimes.ts'
import { STUDIO_REGISTRY_ROUTES } from './schemas/studio-registry.ts'
import { STUDIO_PIPELINE_ROUTES } from './schemas/studio-pipeline.ts'
import { STUDIO_PROGRESS_ROUTES } from './schemas/studio-progress.ts'
import { GIVEN_CHECKER_ROUTES, STUDIO_GIVEN_ROUTES } from './schemas/studio-given.ts'
import { STUDIO_STORE_ROUTES } from './schemas/studio-store.ts'
import { STUDIO_CONTENT_RULES_ROUTES } from './schemas/studio-content-rules.ts'
import { STUDIO_RULE_SETS_ROUTES } from './schemas/studio-rule-sets.ts'
import { STUDIO_RULE_TRY_ROUTES } from './schemas/studio-rule-tries.ts'
import { STUDIO_CASE_TEST_ROUTES } from './schemas/studio-case-tests.ts'
import { STUDIO_TREND_ROUTES } from './schemas/studio-test-trend.ts'
import { STUDIO_CLASS_ROUTES } from './schemas/studio-classes.ts'
import { STUDIO_JUDGE_ROUTES } from './schemas/studio-judges.ts'
import { STUDIO_ROUND_ROUTES } from './schemas/studio-rounds.ts'
import { STUDIO_IMPROVE_ROUTES } from './schemas/studio-improve.ts'
import { STUDIO_SYSTEMS_ROUTES } from './schemas/studio-systems.ts'
import { STUDIO_TRIAL_ROUTES, TRIAL_OPERATOR_ROUTES } from './schemas/studio-trials.ts'
import { STUDIO_ANSWER_ROUTES } from './schemas/studio-answers.ts'
import { STUDIO_TABLES_ROUTES } from './schemas/studio-tables.ts'
import { STUDIO_DECISION_TABLE_ROUTES } from './schemas/studio-decision-tables.ts'
import { STUDIO_TEXT_ROUTES } from './schemas/studio-texts.ts'
import { STUDIO_SKILL_ROUTES } from './schemas/studio-skills.ts'
import { STUDIO_GIT_ROUTES } from './schemas/studio-git.ts'
import { STUDIO_MAP_ROUTES } from './schemas/studio-map.ts'
import { STUDIO_LINK_ROUTES } from './schemas/studio-link.ts'
import { STUDIO_PROJECT_ROUTES } from './schemas/studio-projects.ts'
import { STUDIO_RUNTIME_ROUTES } from './schemas/studio-runtimes.ts'
import { STUDIO_RELEASE_ROUTES } from './schemas/studio-releases.ts'
import { STUDIO_TESTS_ROUTES } from './schemas/studio-tests.ts'
import { STUDIO_TRIES_ROUTES } from './schemas/studio-tries.ts'
import { STUDIO_TRY_FILE_ROUTES } from './schemas/studio-try-files.ts'
import { STUDIO_TOUR_ROUTES } from './schemas/studio-tours.ts'
import { STUDIO_TRY_PIN_ROUTES } from './schemas/studio-try-pins.ts'
import { STUDIO_TRY_PLACE_ROUTES } from './schemas/studio-try-place.ts'
import { SPECS_ROUTES } from './schemas/specs.ts'
import { SETUP_HANDOVER_ROUTES } from './schemas/setup-handovers.ts'
import { SPECS_HOME_ROUTES } from './schemas/specs-home.ts'
import { SPECS_WORKFLOW_ROUTES } from './schemas/specs-workflow-view.ts'
import { SPECS_COLLAB_ROUTES } from './schemas/specs-collab.ts'
import { SPECS_SUGGESTIONS_ROUTES } from './schemas/specs-suggestions.ts'
import { SPECS_PROJECT_DOCS_ROUTES } from './schemas/specs-project-docs.ts'
import { SPECS_DESIGN_DOCS_ROUTES } from './schemas/specs-design-docs.ts'
import { SPECS_TEMPLATE_ROUTES } from './schemas/specs-templates.ts'
import { SPECS_PARITY_ROUTES } from './schemas/specs-parity.ts'
import { SPECS_TRANSITION_ROUTES } from './schemas/specs-transition.ts'
import { SPECS_CLOSING_ROUTES } from './schemas/specs-closing.ts'
import { SPECS_PRODUCT_MERGE_ROUTES } from './schemas/specs-product-merges.ts'
import { SPECS_CUTOVER_ROUTES } from './schemas/specs-cutover.ts'
import { SPECS_RECHECK_ROUTES } from './schemas/specs-rechecks.ts'
import { SPECS_OLD_SPECS_ROUTES } from './schemas/specs-old-specs.ts'
import { SPECS_CODE_SORTS_ROUTES } from './schemas/specs-code-sorts.ts'
import { SPECS_RULE_VERDICT_ROUTES } from './schemas/specs-rule-verdicts.ts'
import { SPECS_RULE_SAMPLE_ROUTES } from './schemas/specs-rule-samples.ts'
import { SPECS_OLD_SYSTEM_FILE_ROUTES } from './schemas/specs-old-system-files.ts'
import { SPECS_WORD_CHANGE_ROUTES } from './schemas/specs-word-changes.ts'
import { SPECS_OLD_SYSTEM_ROUTES } from './schemas/specs-old-system.ts'
import { SPECS_FORK_ROUTES } from './schemas/specs-forks.ts'
import { SPECS_COMPARISON_ROUTES } from './schemas/specs-comparisons.ts'
import { SPECS_RECOVERY_ROUTES } from './schemas/specs-recovery.ts'
import { SPECS_CONNECTION_ROUTES } from './schemas/specs-connections.ts'
import { SPECS_DESIGN_MAP_ROUTES } from './schemas/specs-design-map.ts'
import { SPECS_CONTENTS_ROUTES } from './schemas/specs-contents.ts'
import { SPECS_PLACE_ROUTES } from './schemas/specs-places.ts'
import { SPECS_LOST_PROGRAM_ROUTES } from './schemas/specs-lost-programs.ts'
import { SPECS_MEASUREMENT_ROUTES } from './schemas/specs-measurements.ts'
import { SPECS_RESULT_ROUTES } from './schemas/specs-results.ts'
import { SPECS_SHARED_REQUIREMENT_ROUTES } from './schemas/specs-shared-requirements.ts'
import { SPECS_PLATFORM_ROUTES } from './schemas/specs-platform-upgrades.ts'
import { SPECS_PARITY_RUN_ROUTES } from './schemas/specs-parity-runs.ts'
import { SPECS_REPOSITORY_TEMPLATE_ROUTES } from './schemas/specs-repository-templates.ts'
import { SPECS_TERM_ROUTES } from './schemas/specs-terms.ts'
import { SPECS_QUALITY_ROUTES } from './schemas/specs-quality.ts'
import { SPECS_CONTROL_ROUTES } from './schemas/specs-controls.ts'
import { SPECS_DEMAND_ROUTES } from './schemas/specs-demands.ts'
import { SPECS_TOPIC_ROUTES } from './schemas/specs-topics.ts'
import { SPECS_SCOPE_ROUTES } from './schemas/specs-scope.ts'
import { SPECS_VARIANT_ROUTES } from './schemas/specs-variants.ts'
import { SPECS_GOALS_ROUTES } from './schemas/specs-goals.ts'
import { SPECS_QUESTION_SET_ROUTES } from './schemas/specs-question-sets.ts'
import { SPECS_SKILLS_ROUTES } from './schemas/specs-skills.ts'
import { SPECS_FEATURE_ROUTES } from './schemas/specs-features.ts'
import { SPECS_RETIREMENT_ROUTES } from './schemas/specs-retirement.ts'
import { SPECS_API_CALLER_ROUTES } from './schemas/specs-api-callers.ts'
import { SPECS_CONTRACT_ROUTES } from './schemas/specs-contracts.ts'
import { SPECS_FEATURE_RULE_ROUTES } from './schemas/specs-feature-rules.ts'
import { SPECS_NEW_CODE_ROUTES } from './schemas/specs-new-code.ts'
import { SPECS_URGENT_FIX_ROUTES } from './schemas/specs-urgent-fixes.ts'
import { HANDOVER_ROUTES } from './schemas/handover.ts'
import { SPECS_DEPUTY_ROUTES } from './schemas/specs-deputies.ts'
import { SPECS_PROJECT_REQUEST_ROUTES } from './schemas/specs-project-requests.ts'
import { SPECS_PROGRAMME_RELEASE_ROUTES } from './schemas/specs-programme-releases.ts'
import { SPECS_PROGRAMME_ROUTES } from './schemas/specs-programmes.ts'
import { SPECS_OVERLAP_ROUTES } from './schemas/specs-overlaps.ts'
import { SPECS_IMPACT_ROUTES } from './schemas/specs-impact.ts'
import { SPECS_AGENT_CHAT_ROUTES } from './schemas/specs-agent-chat.ts'
import { SPECS_AGENT_JOB_ROUTES } from './schemas/specs-agent-jobs.ts'
import { SPECS_STATUS_PROPOSAL_ROUTES } from './schemas/specs-status-proposals.ts'
import { SPECS_DRIFT_ROUTES } from './schemas/specs-drift.ts'
import { SPECS_DIFFERENCE_ROUTES } from './schemas/specs-differences.ts'
import { SPECS_FEEDBACK_ROUTES } from './schemas/specs-feedback.ts'
import { SPECS_FEEDBACK_ALARM_ROUTES } from './schemas/specs-feedback-alarms.ts'
import { SPECS_FEEDBACK_MAIL_ROUTES } from './schemas/specs-feedback-mail.ts'
import { SPECS_FEEDBACK_SENDER_ROUTES } from './schemas/specs-feedback-senders.ts'
import { SPECS_RELEASE_FIXES_ROUTES } from './schemas/specs-release-fixes.ts'
import { SPECS_RELEASES_ROUTES } from './schemas/specs-releases.ts'
import { SPECS_TESTS_ROUTES } from './schemas/specs-tests.ts'
import { SPECS_AUTOMATION_NOTE_ROUTES } from './schemas/specs-automation-notes.ts'
import { SPECS_AUTOMATION_OVERVIEW_ROUTES } from './schemas/specs-automation-overview.ts'
import { SPECS_SKILL_PROPOSAL_ROUTES } from './schemas/specs-skill-proposals.ts'
import { SPECS_AUTOMATIONS_ROUTES } from './schemas/specs-automations.ts'
import { HANDOFF_ROUTES } from './schemas/handoff.ts'
import { CODE_INDEX_ROUTES } from './schemas/code-index.ts'
import { CODE_REPOSITORIES_ROUTES } from './schemas/specs-code-repositories.ts'
import { SPECS_CHECKS_ROUTES } from './schemas/specs-checks.ts'
import { SPECS_COMMENT_CHECK_ROUTES } from './schemas/specs-comment-checks.ts'
import { SPECS_FEATURE_DESIGN_ROUTES } from './schemas/specs-feature-designs.ts'
import { SPECS_COMMENTS_ROUTES } from './schemas/specs-comments.ts'
import { SPECS_OFFER_ROUTES } from './schemas/specs-offers.ts'
import { SPECS_APPROVAL_TEMPLATE_ROUTES } from './schemas/specs-approval-templates.ts'
import { SPECS_CODE_IMPORT_ROUTES } from './schemas/specs-code-imports.ts'
import { SPECS_CODE_OWNER_ROUTES } from './schemas/specs-code-owners.ts'
import { SPECS_CODE_USES_ROUTES } from './schemas/specs-code-uses.ts'
import { SPECS_DOCUMENT_FILE_ROUTES } from './schemas/specs-document-files.ts'
import { SPECS_RETURNED_FILE_ROUTES } from './schemas/specs-returned-files.ts'
import { SPECS_APPROVAL_ROUTES } from './schemas/specs-approvals.ts'
import { SPECS_SIGNATURE_ROUTES } from './schemas/specs-signatures.ts'
import { SPECS_WORK_ITEM_ROUTES } from './schemas/specs-work-items.ts'
import { SPECS_VERSIONS_ROUTES } from './schemas/specs-versions.ts'
import { SPECS_PAST_VERSION_ROUTES } from './schemas/specs-past-versions.ts'
import { SPECS_TICKET_FIELDS_ROUTES } from './schemas/specs-ticket-fields.ts'
import { SPECS_TICKET_LEVELS_ROUTES } from './schemas/specs-ticket-levels.ts'
import { SPECS_TRACKER_SENDING_ROUTES } from './schemas/specs-tracker-sending.ts'
import { SPECS_TRACKER_SYNC_ROUTES } from './schemas/specs-tracker-sync.ts'
import { SPECS_TRACKER_ROUTES } from './schemas/specs-trackers.ts'
import { SPECS_REPO_ROUTES } from './schemas/specs-repo.ts'
import { SPECS_PRS_ROUTES } from './schemas/specs-prs.ts'
import { SPECS_VIEW_ROUTES } from './schemas/specs-views.ts'
import { SPECS_PROGRAM_WORK_ROUTES } from './schemas/specs-program-work.ts'
import { SPECS_ATTACHMENT_ROUTES } from './schemas/specs-attachments.ts'
import { SPECS_KNOWLEDGE_ROUTES } from './schemas/specs-knowledge.ts'
import { SKILLS_LIBRARY_ROUTES } from './skills-library.ts'
import { SPECS_SEARCH_ROUTES } from './schemas/specs-search.ts'
import { SPECS_FINDING_ROUTES } from './schemas/specs-findings.ts'
import { SPECS_STANDARDS_ROUTES } from './schemas/specs-standards.ts'
import { SPECS_AREA_ROUTES } from './schemas/specs-areas.ts'
import { SPECS_SHARE_ROUTES } from './schemas/specs-shares.ts'
import { SPECS_RULE_ID_ROUTES } from './schemas/specs-rule-ids.ts'
import { SPECS_RULE_CHECK_ROUTES } from './schemas/specs-rule-checks.ts'
import { SPECS_FIGMA_ROUTES } from './schemas/specs-figma.ts'
import { SPECS_SYSTEMS_ROUTES } from './schemas/specs-systems.ts'
import { SPECS_PUBLISHING_ROUTES } from './schemas/specs-publishing.ts'
import { SPECS_CONFIG_TABLE_ROUTES } from './schemas/specs-config-tables.ts'
import { SPECS_UNUSED_CODE_ROUTES } from './schemas/specs-unused-code.ts'
import { SPECS_RULE_WHY_ROUTES } from './schemas/specs-rule-why.ts'
import { SPECS_PAGE_ALERT_ROUTES } from './schemas/specs-page-alerts.ts'
import { SPECS_REVIEW_WALK_ROUTES } from './schemas/specs-review-walk.ts'
import { SPECS_MEETINGS_ROUTES } from './schemas/specs-meetings.ts'
import { SPECS_SECOND_LOOK_ROUTES } from './schemas/specs-second-look.ts'
import { SPECS_EXPERT_INTERVIEWS_ROUTES } from './schemas/specs-expert-interviews.ts'
import { SPECS_LINE_TEST_ROUTES } from './schemas/specs-line-tests.ts'
import { SPECS_DRAWING_ROUTES } from './schemas/specs-drawings.ts'
import { SPECS_SUMMARY_ROUTES } from './schemas/specs-summaries.ts'
import { SPECS_RULE_TESTS_ROUTES } from './schemas/specs-rule-tests.ts'
import { SPECS_AI_TEST_ROUTES } from './schemas/specs-ai-tests.ts'
import { SPECS_SOURCE_QUESTIONS_ROUTES } from './schemas/specs-source-questions.ts'
import { SPECS_SOURCES_ROUTES } from './schemas/specs-sources.ts'
import { SPECS_OPEN_POINT_ROUTES } from './schemas/specs-open-points.ts'
import { SPECS_CHANGE_REQUEST_ROUTES } from './schemas/specs-change-requests.ts'
import { SPECS_MIGRATION_ROUTES } from './schemas/specs-migration.ts'
import { SPECS_THEME_CASES_ROUTES } from './schemas/specs-theme-cases.ts'
import { SPECS_THEME_VERDICT_ROUTES } from './schemas/specs-theme-verdicts.ts'
import { SPECS_THEME_ANSWER_ROUTES } from './schemas/specs-theme-answers.ts'
import { SSO_ROUTES } from './schemas/sso.ts'
import { WORKSPACE_ROUTES } from './schemas/workspaces.ts'
// PLT-15: the runner routes of the internal listener; their schemas stay under the `/internal` subpath.
import { RUNNER_ROUTES } from './internal/routes.ts'
// OPS-10: the operator routes of the internal listener (`/internal/v1/ops/`)
import { OPS_ROUTES } from './internal/ops.ts'

export const ROUTES = {
  ...GUEST_ROUTES,
  ...HEALTH_ROUTES,
  ...AUTH_ROUTES,
  ...ME_ROUTES,
  ...COMPANY_ROUTES,
  ...ROLE_REQUEST_ROUTES,
  ...HOME_ROUTES,
  ...SETUP_HANDOVER_ROUTES,
  ...ORG_ROUTES,
  ...MEMBER_ROUTES,
  ...INVITATION_ROUTES,
  ...SECRET_ROUTES,
  ...KEY_ROUTES,
  ...API_TOKEN_ROUTES,
  ...OPENAPI_ROUTES,
  ...AUDIT_ROUTES,
  ...ACTIVITY_ROUTES,
  ...GIT_ROUTES,
  ...GIT_CONNECTION_ROUTES,
  ...GIT_IDENTITY_ROUTES,
  ...REPOSITORY_ROUTES,
  ...WORKSPACE_ROUTES,
  ...CODE_INDEX_ROUTES,
  ...CODE_REPOSITORIES_ROUTES,
  ...SPECS_ROUTES,
  ...SPECS_HOME_ROUTES,
  ...SPECS_WORKFLOW_ROUTES,
  ...OBJECT_ROUTES,
  ...FILE_TRANSFER_ROUTES,
  ...SOURCE_SIGN_IN_ROUTES,
  ...NOTIFICATION_ROUTES,
  ...USAGE_ROUTES,
  ...BILLING_ROUTES,
  ...FLAGS_ROUTES,
  ...RUNNER_ROUTES,
  ...OPS_ROUTES,
  ...SPECS_COLLAB_ROUTES,
  ...SPECS_SUGGESTIONS_ROUTES,
  ...SPECS_SOURCES_ROUTES,
  ...SPECS_SOURCE_QUESTIONS_ROUTES,
  ...SPECS_FIGMA_ROUTES,
  ...SPECS_SYSTEMS_ROUTES,
  ...KNOWLEDGE_MEETING_ROUTES,
  ...SPECS_PUBLISHING_ROUTES,
  ...SPECS_OPEN_POINT_ROUTES,
  ...SPECS_CHANGE_REQUEST_ROUTES,
  ...SPECS_PROJECT_DOCS_ROUTES,
  ...SPECS_DESIGN_DOCS_ROUTES,
  ...SPECS_TEMPLATE_ROUTES,
  ...SPECS_REPOSITORY_TEMPLATE_ROUTES,
  ...SPECS_PARITY_ROUTES,
  ...SPECS_TRANSITION_ROUTES,
  ...SPECS_CUTOVER_ROUTES,
  ...SPECS_RECOVERY_ROUTES,
  ...SPECS_RECHECK_ROUTES,
  ...SPECS_OLD_SPECS_ROUTES,
  ...SPECS_CODE_SORTS_ROUTES,
  ...SPECS_RULE_VERDICT_ROUTES,
  ...SPECS_RULE_SAMPLE_ROUTES,
  ...SPECS_WORD_CHANGE_ROUTES,
  ...SPECS_OLD_SYSTEM_FILE_ROUTES,
  ...SPECS_OLD_SYSTEM_ROUTES,
  ...SPECS_FORK_ROUTES,
  ...SPECS_COMPARISON_ROUTES,
  ...SPECS_CONTENTS_ROUTES,
  ...SPECS_PLACE_ROUTES,
  ...SPECS_PARITY_RUN_ROUTES,
  ...SPECS_MEASUREMENT_ROUTES,
  ...SPECS_RESULT_ROUTES,
  ...SPECS_SHARED_REQUIREMENT_ROUTES,
  ...SPECS_PLATFORM_ROUTES,
  ...SPECS_CLOSING_ROUTES,
  ...SPECS_PRODUCT_MERGE_ROUTES,
  ...SPECS_TERM_ROUTES,
  ...SPECS_QUALITY_ROUTES,
  ...SPECS_DEMAND_ROUTES,
  ...SPECS_CONTROL_ROUTES,
  ...SPECS_TOPIC_ROUTES,
  ...SPECS_SCOPE_ROUTES,
  ...SPECS_GOALS_ROUTES,
  ...SPECS_VARIANT_ROUTES,
  ...SPECS_QUESTION_SET_ROUTES,
  ...SPECS_SKILLS_ROUTES,
  ...SPECS_FEATURE_ROUTES,
  ...SPECS_CONNECTION_ROUTES,
  ...SPECS_DESIGN_MAP_ROUTES,
  ...SPECS_RETIREMENT_ROUTES,
  ...SPECS_CONTRACT_ROUTES,
  ...SPECS_API_CALLER_ROUTES,
  ...SPECS_FEATURE_RULE_ROUTES,
  ...SPECS_CONFIG_TABLE_ROUTES,
  ...SPECS_UNUSED_CODE_ROUTES,
  ...SPECS_LOST_PROGRAM_ROUTES,
  ...SPECS_RULE_ID_ROUTES,
  ...SPECS_RULE_CHECK_ROUTES,
  ...SPECS_RULE_WHY_ROUTES,
  ...SPECS_SECOND_LOOK_ROUTES,
  ...SPECS_EXPERT_INTERVIEWS_ROUTES,
  ...SPECS_RULE_TESTS_ROUTES,
  ...SPECS_LINE_TEST_ROUTES,
  ...SPECS_DRAWING_ROUTES,
  ...SPECS_SUMMARY_ROUTES,
  ...SPECS_AI_TEST_ROUTES,
  ...SPECS_NEW_CODE_ROUTES,
  ...SPECS_URGENT_FIX_ROUTES,
  ...SPECS_PROJECT_REQUEST_ROUTES,
  ...SPECS_PROGRAMME_ROUTES,
  ...SPECS_PROGRAMME_RELEASE_ROUTES,
  ...SPECS_OVERLAP_ROUTES,
  ...SPECS_IMPACT_ROUTES,
  ...SPECS_AGENT_JOB_ROUTES,
  ...SPECS_AGENT_CHAT_ROUTES,
  ...SPECS_STATUS_PROPOSAL_ROUTES,
  ...SPECS_DRIFT_ROUTES,
  ...SPECS_DIFFERENCE_ROUTES,
  ...SPECS_FEEDBACK_ROUTES,
  ...SPECS_FEEDBACK_SENDER_ROUTES,
  ...SPECS_FEEDBACK_ALARM_ROUTES,
  ...SPECS_FEEDBACK_MAIL_ROUTES,
  ...SPECS_TESTS_ROUTES,
  ...SPECS_RELEASES_ROUTES,
  ...SPECS_RELEASE_FIXES_ROUTES,
  ...SPECS_AUTOMATIONS_ROUTES,
  ...SPECS_AUTOMATION_NOTE_ROUTES,
  ...SPECS_AUTOMATION_OVERVIEW_ROUTES,
  ...SPECS_SKILL_PROPOSAL_ROUTES,
  ...HANDOVER_ROUTES,
  ...SPECS_DEPUTY_ROUTES,
  ...SPECS_CHECKS_ROUTES,
  ...SPECS_COMMENTS_ROUTES,
  ...SPECS_COMMENT_CHECK_ROUTES,
  ...SPECS_FEATURE_DESIGN_ROUTES,
  ...SPECS_OFFER_ROUTES,
  ...SPECS_REVIEW_WALK_ROUTES,
  ...SPECS_MEETINGS_ROUTES,
  ...SPECS_PAGE_ALERT_ROUTES,
  ...SPECS_APPROVAL_ROUTES,
  ...SPECS_SIGNATURE_ROUTES,
  ...SPECS_APPROVAL_TEMPLATE_ROUTES,
  ...SPECS_CODE_IMPORT_ROUTES,
  ...SPECS_CODE_USES_ROUTES,
  ...SPECS_CODE_OWNER_ROUTES,
  ...SPECS_DOCUMENT_FILE_ROUTES,
  ...SPECS_RETURNED_FILE_ROUTES,
  ...SPECS_WORK_ITEM_ROUTES,
  ...HANDOFF_ROUTES,
  ...SPECS_VERSIONS_ROUTES,
  ...SPECS_PAST_VERSION_ROUTES,
  ...SPECS_TRACKER_ROUTES,
  ...SPECS_TRACKER_SYNC_ROUTES,
  ...SPECS_TRACKER_SENDING_ROUTES,
  ...SPECS_TICKET_FIELDS_ROUTES,
  ...SPECS_TICKET_LEVELS_ROUTES,
  ...SPECS_REPO_ROUTES,
  ...SPECS_PRS_ROUTES,
  ...SPECS_VIEW_ROUTES,
  ...SPECS_PROGRAM_WORK_ROUTES,
  ...SPECS_ATTACHMENT_ROUTES,
  ...SPECS_KNOWLEDGE_ROUTES,
  ...KNOWLEDGE_CONNECTION_ROUTES,
  ...RELAY_ROUTES,
  ...KNOWLEDGE_PRIVATE_ROUTES,
  ...KNOWLEDGE_TREE_ROUTES,
  ...KNOWLEDGE_REMOVAL_ROUTES,
  ...KNOWLEDGE_MAIL_ROUTES,
  ...KNOWLEDGE_THREAD_ROUTES,
  ...KNOWLEDGE_LABEL_ROUTES,
  ...SPECS_RESTRICTED_ROUTES,
  ...KNOWLEDGE_SHARED_ROUTES,
  ...SKILLS_LIBRARY_ROUTES,
  ...SPECS_SEARCH_ROUTES,
  ...SPECS_SHARE_ROUTES,
  ...SPECS_AREA_ROUTES,
  ...SPECS_MIGRATION_ROUTES,
  ...SPECS_THEME_CASES_ROUTES,
  ...SPECS_THEME_VERDICT_ROUTES,
  ...SPECS_THEME_ANSWER_ROUTES,
  ...SPECS_FINDING_ROUTES,
  ...SPECS_STANDARDS_ROUTES,
  ...SSO_ROUTES,
  ...PRIVACY_ROUTES,
  ...OAUTH_ROUTES,
  ...MCP_ROUTES,
  ...LEGAL_ROUTES,
  ...AI_SETTINGS_ROUTES,
  ...MODEL_WORDS_ROUTES,
  ...AGENT_LIMITS_ROUTES,
  ...DIRECTORY_ROUTES,
  ...STUDIO_ROUTES,
  ...STUDIO_ACCESS_ROUTES,
  ...STUDIO_ONE_PERSON_ROUTES,
  ...STUDIO_LOCK_ROUTES,
  ...STUDIO_UNIT_ROUTES,
  ...STUDIO_UNIT_RULE_ROUTES,
  ...STUDIO_PIPELINE_ROUTES,
  ...STUDIO_NOTE_ROUTES,
  ...STUDIO_PACKAGES_ROUTES,
  ...STUDIO_ASSISTANT_ROUTES,
  ...STUDIO_DOCUMENT_ROUTES,
  ...STUDIO_STORE_ROUTES,
  ...STUDIO_GIVEN_ROUTES,
  ...GIVEN_CHECKER_ROUTES,
  ...STUDIO_TEXT_ROUTES,
  ...STUDIO_SKILL_ROUTES,
  ...STUDIO_AGENT_ROUTES,
  ...STUDIO_REGISTRY_ROUTES,
  ...STUDIO_ALL_RUNTIMES_ROUTES,
  ...STUDIO_PROGRESS_ROUTES,
  ...STUDIO_GIT_ROUTES,
  ...STUDIO_CASE_TEST_ROUTES,
  ...STUDIO_TREND_ROUTES,
  ...STUDIO_JUDGE_ROUTES,
  ...STUDIO_ROUND_ROUTES,
  ...STUDIO_IMPROVE_ROUTES,
  ...STUDIO_CLASS_ROUTES,
  ...STUDIO_TRIAL_ROUTES,
  ...TRIAL_OPERATOR_ROUTES,
  ...STUDIO_CONTENT_RULES_ROUTES,
  ...STUDIO_RULE_SETS_ROUTES,
  ...STUDIO_RULE_TRY_ROUTES,
  ...STUDIO_SYSTEMS_ROUTES,
  ...STUDIO_TABLES_ROUTES,
  ...STUDIO_ANSWER_ROUTES,
  ...STUDIO_DECISION_TABLE_ROUTES,
  ...STUDIO_MAP_ROUTES,
  ...STUDIO_PROJECT_ROUTES,
  ...STUDIO_RUNTIME_ROUTES,
  ...STUDIO_LINK_ROUTES,
  ...STUDIO_RELEASE_ROUTES,
  ...STUDIO_TESTS_ROUTES,
  ...STUDIO_TRIES_ROUTES,
  ...STUDIO_TRY_FILE_ROUTES,
  ...STUDIO_TOUR_ROUTES,
  ...STUDIO_TRY_PIN_ROUTES,
  ...STUDIO_TRY_PLACE_ROUTES,
} as const

export type Routes = typeof ROUTES
export type RouteId = keyof Routes
