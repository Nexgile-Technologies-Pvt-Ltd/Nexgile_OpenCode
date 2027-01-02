/**
 * OPS-13 step 1: the limits catalogue. Writes docs/cloud/limits.md, one table per area: what is limited, what it is
 * counted per, the limit, the window, what a client gets over it, and the issue that owns it.
 *
 * Everything is read from the code: each route's rules from its handler and the limits handlers count themselves
 * (platform-api's `limits/catalogue.ts`), the configuration's defaults (`testConfig()`, so only defaults, never URLs,
 * tokens or modes), the constants of the gateway, storage, runners, notifications and Specs, the runner's own
 * defaults, the `default` plan's limits from PLT-11's migration, the edge's from OPS-02's `api-service` module and the
 * per-environment cap from the OPS-02 tfvars.
 * `scripts/__tests__/limits-catalogue.test.ts` regenerates the page and fails when it differs from the committed one.
 *
 *   bun scripts/limits/catalogue.ts           # write docs/cloud/limits.md
 *   bun scripts/limits/catalogue.ts --check   # exit 1, naming the lines, when the committed page is out of date
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  CLOUD_RUN_LIMITS,
  CHAT_DATA_LIMITS,
  CHAT_PROGRAM_LIMITS,
  COWORK_THREAD_API_LIMITS,
  COWORK_THREAD_LIMITS,
  CODE_RULE_LIMITS,
  DATA_DEFAULTS,
  COMPANY_SOURCE_LIMITS,
  DATA_LIMITS,
  COMPANY_MAP_CHANGE_LIMITS, COMPANY_MAP_GRAPH_LIMITS, COMPANY_MAP_HOME_LIMITS, COMPANY_MAP_LIMITS, COMPANY_MODEL_LIMITS, COMPANY_NOTE_LIMITS, DATA_NOTE_LIMITS, DATA_PAGE_LIMITS, MAP_ASK_LIMITS, MAP_MATCH_LIMITS, NUMBER_WATCH_LIMITS, MAP_QUALITY_LIMITS, MAP_WRONG_LIMITS,
  MEMBERSHIP_DAYS_MAX,
  AGENT_CHAT_HELPER_LIMITS,
  AGENT_CHAT_LIMITS,
  TAKE_OVER_LIMITS,
  REPOSITORY_FILTERS_MAX,
  TASK_CHECK_LIMITS,
  TASK_START_LIMITS,
  TASK_TRIGGER_LIMITS,
  AGENT_JOB_LIMITS,
  type AgentLimitName,
  AI_CONNECTIONS_PER_ORG,
  AI_POLICY_GLOB_MAX,
  AI_POLICY_LIST_MAX,
  API_CALLER_LIMITS,
  APPROVAL_LIMITS,
  APPROVAL_TEMPLATE_LIMITS,
  ATTACHMENT_LIMITS,
  AUTOMATION_LIMITS,
  COMMENT_LIMITS,
  CONTRACT_LIMITS,
  DESIGN_REGISTRY_LIMITS,
  DIFFERENCE_LIMITS,
  DRIFT_CONTRACT_CHANGES_MAX,
  DRIFT_CONTRACTS_MAX,
  EGRESS_MAX_HOSTS,
  EXPERT_INTERVIEW_LIMITS,
  FEATURE_RULE_LIMITS,
  FEEDBACK_ATTACHMENT_LIMITS,
  FEEDBACK_ALARM_LIMITS,
  FEEDBACK_SENDER_LIMITS,
  SENT_FEEDBACK_LIMITS,
  FEEDBACK_LIMITS,
  IDLE_STOP_MINUTES_DEFAULT,
  IDLE_STOP_MINUTES_MAX,
  IDLE_STOP_MINUTES_MIN,
  KNOWLEDGE_ATTACHMENTS_DEPTH,
  KNOWLEDGE_ATTACHMENTS_MAX,
  KNOWLEDGE_COMPARE_MAX_CHARS,
  KNOWLEDGE_COPY_FILES_MAX,
  KNOWLEDGE_COPY_GROUPS_MAX,
  KNOWLEDGE_OWNER_LABEL_MAX_CHARS,
  KNOWLEDGE_VALIDITY_WARN_DAYS,
  KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS,
  KNOWLEDGE_PASSWORD_MAX_CHARS,
  KNOWLEDGE_PASSWORD_TRIES,
  KNOWLEDGE_PASSWORD_WINDOW_SECONDS,
  KNOWLEDGE_DELETED_DAYS,
  KNOWLEDGE_FOLDER_MAX_DEPTH,
  HELD_TEXT_DAYS,
  HELD_TEXTS_WAITING_MAX,
  KNOWLEDGE_LABEL_NAME_MAX_CHARS,
  KNOWLEDGE_LABELS_ADDED_MAX,
  KNOWLEDGE_LABELS_FOUND_MAX,
  KNOWLEDGE_FOLDER_NAME_MAX_CHARS,
  KNOWLEDGE_EXTERNAL_ID_MAX_CHARS,
  KNOWLEDGE_FOLDERS_PER_PLACE,
  KNOWLEDGE_CONTENTS_MAX,
  KNOWLEDGE_QUOTES_MAX,
  KNOWLEDGE_READ_FILES_MAX,
  KNOWLEDGE_READ_NAMED_MAX,
  KNOWLEDGE_TEXT_PARTS,
  KNOWLEDGE_PICTURES_MAX,
  KNOWLEDGE_SEEN_MAX_IDS,
  KNOWLEDGE_RECORDING_WAIT_DAYS,
  KNOWLEDGE_RECORDINGS_WAITING_MAX,
  KNOWLEDGE_SOURCE_NAME_MAX_CHARS,
  KNOWLEDGE_SOURCE_URL_MAX_CHARS,
  KNOWLEDGE_SOURCE_VERSION_MAX_CHARS,
  KNOWLEDGE_CONNECTION_LIMITS,
  NETWORK_LIMITS,
  PERSON_SOURCES_LIMITS,
  RELAY_LIMITS,
  KNOWLEDGE_READERS_MAX_PEOPLE,
  KNOWLEDGE_SOURCE_ASK_MAX_CHARS,
  KNOWLEDGE_SOURCE_PROJECTS_MAX,
  KNOWLEDGE_MAIL_LIMITS,
  KNOWLEDGE_PLACE_LIMITS,
  KNOWLEDGE_THREAD_LIMITS,
  KNOWLEDGE_SOURCES_PER_PLACE,
  KNOWLEDGE_SPEAKER_NAME_MAX_CHARS,
  KNOWLEDGE_SPEAKERS_MAX,
  KNOWLEDGE_SYNC_ASK_MINUTES,
  KNOWLEDGE_SYNC_MINUTES,
  NEW_CODE_LIMITS,
  RELEASE_FIX_LIMITS,
  SECRET_VALUE_MAX_BYTES,
  SPECS_SHARE_LIMITS,
  CHANGE_REQUEST_LIMITS,
  OPEN_POINT_LIMITS,
  MEETING_LIMITS,
  RULE_CHECK_LIMITS,
  RULE_SAMPLE_FILE_LIMITS,
  RULE_SAMPLE_LIMITS,
  WORD_CHANGE_LIMITS,
  OLD_SYSTEM_FILE_LIMITS,
  RULE_TEST_LIMITS,
  REQUIREMENT_SOURCE_LIMITS,
  SOURCE_QUESTION_LIMITS,
  SUGGESTION_LIMITS,
  WORK_ITEM_LIMITS,
  WORK_ITEM_STATUS_LIMITS,
  VERSION_LIMITS,
  VIEW_LIMITS,
  WIREFRAME_LIMITS,
  WORK_ITEM_EXPORT_LIMITS,
  WORK_ITEM_QUERY_LIMITS,
  REHEARSAL_LIMITS,
  PROJECT_HOME_LIMITS,
  PAST_VERSION_LIMITS,
  PAST_WORK_LIMITS,
  RELEASE_LIMITS,
  REPO_SYNC_LIMITS,
  DOCUMENT_FILE_LIMITS,
  WORD_TEMPLATE_LIMITS,
  RETURNED_FILE_LIMITS,
  SKILL_LEARNING_LIMITS,
  SPEC_DOCUMENT_MAX_BYTES,
  SPEC_QUALITY_LIMITS,
  CONTROL_LIMITS,
  TOPIC_LIMITS,
  REQUIREMENT_CASE_LIMITS,
  QUESTION_SET_LIMITS,
  SPEC_VARIANT_LIMITS,
  GOALS_LIMITS,
  SCOPE_LIMITS,
  DEMAND_LIMITS,
  PARITY_LIMITS,
  CUTOVER_LIMITS,
  COMPARISON_LIMITS,
  OLD_SPEC_LIMITS,
  CODE_SORT_LIMITS,
  OLD_SYSTEM_LIMITS,
  FORK_LIMITS,
  RECHECK_LIMITS,
  SECOND_LOOK_LIMITS,
  CODE_OWNER_LIMITS,
  RECOVERY_LIMITS,
  RECOVERY_TREE_LIMITS,
  CLOSING_LIMITS,
  PARITY_RUN_LIMITS,
  LOST_PROGRAM_LIMITS,
  MEASUREMENT_LIMITS,
  SHARED_REQUIREMENT_LIMITS,
  PLATFORM_LIMITS,
  SIGNATURE_LIMITS,
  SIGNATURE_RULE_LIMITS,
  PLACE_LIMITS,
  SPEC_CONTENTS_LIMITS,
  TRANSITION_LIMITS,
  REPOSITORY_TEMPLATE_LIMITS,
  RESULT_LIMITS,
  RETIREMENT_LIMITS,
  SPEC_TERM_LIMITS,
  SPECS_SEARCH_LIMITS,
  SECURITY_FINDING_LIMITS,
  STANDARDS_API_LIMITS,
  TEST_ACCOUNT_LIMITS,
  TEST_AGENT_EVIDENCE_PER_TURN,
  TEST_AGENT_LIMITS,
  TEST_BUG_LIMITS,
  TEST_IMPORT_LIMITS,
  TEST_RULE_LIMITS,
  TEST_LIMITS,
  TEST_RUN_LIMITS,
  THEME_ANSWER_LIMITS,
  THEME_CASE_LIMITS,
  THEME_LIVE_LIMITS,
  GUEST_LIMITS,
  OWN_ROLE_LIMITS,
  MESSAGE_RULE_LIMITS,
  ORG_PLUGIN_LIMITS,
  CLOUD_SIGN_IN_LIMITS, PERSONAL_SECRET_LIMITS, RULE_SET_LIMITS,
  SETTINGS_LIMITS,
  PRODUCT_MERGE_LIMITS,
  PROGRAMME_LIMITS,
  SPECS_AREA_LIMITS,
  PROGRAMME_RELEASE_LIMITS,
  AGENT_WORKSPACE_REPOSITORIES,
  CODE_COVERAGE_LIMITS,
  CODE_RELEASES_OPENED_MAX,
  CODE_REPOSITORIES_OPENED_MAX,
  CODE_SEARCH_NAMED_MAX,
  PROJECT_REPOSITORIES_MAX,
  DEPUTY_LIMITS,
  DRAWINGS_LIMITS,
  ONE_PAGE_LIMITS,
  HANDOVER_LIMITS,
  OVERLAP_LIMITS,
  PROJECT_REQUEST_LIMITS,
  TRACKER_LIMITS,
  CONFIG_TABLE_LIMITS,
  UNUSED_CODE_LIMITS,
  STUDIO_ANSWER_LIMITS,
  STUDIO_ASSISTANT_LIMITS,
  STUDIO_GIT_LIMITS,
  STUDIO_MAP_LIMITS,
  STUDIO_TEST_SETS_LIMITS,
  STUDIO_TESTS_LIMITS,
  STUDIO_TOOL_TEXTS_LIMITS,
  STUDIO_TRY_FILE_LIMITS, STUDIO_TRY_PIN_LIMITS,
  STUDIO_TRY_LIMITS,
  STUDIO_PROJECT_LIMITS,
  STUDIO_RELEASE_LIMITS,
  STUDIO_RUNTIME_LIMITS,
  STUDIO_HOSTED_LIMITS,
  STUDIO_HOSTED_MOST,
  STUDIO_HOSTED_WATCH,
  STUDIO_TRIAL_LIMITS,
  STUDIO_AGENTS_LIMITS,
  STUDIO_REGISTRY_LIMITS,
  STUDIO_VALUES_LIMITS,
  STUDIO_ACCESS_LIMITS, STUDIO_BRANCH_LIMITS, STUDIO_LOCK_LIMITS, STUDIO_PROMOTION_LIMITS, STUDIO_UNIT_LIMIT_LIMITS, STUDIO_UNIT_LIMITS, STUDIO_UNIT_RULE_LIMITS, STUDIO_WAY_LIMITS,
  STUDIO_GIVEN_LIMITS,
  STUDIO_STORE_LIMITS,
  STUDIO_CONTENT_RULES_LIMITS,
  STUDIO_RULE_PAPERS_LIMITS,
  STUDIO_CASE_TEST_LIMITS,
  STUDIO_TREND_LIMITS,
  STUDIO_CLASS_LIMITS,
  STUDIO_COMPANY_MAP_LIMITS,
  STUDIO_DECISION_TABLE_LIMITS,
  STUDIO_MAIL_DESIGN_LIMITS,
  STUDIO_JUDGE_LIMITS,
  STUDIO_IMPROVE_LIMITS,
  STUDIO_ROUND_LIMITS,
  STUDIO_TABLES_LIMITS,
  STUDIO_SKILL_LIMITS,
  STUDIO_SKILL_SOURCE_LIMITS,
  STUDIO_TEXT_LIMITS,
  STUDIO_TEST_RUNTIME_LIMITS,
  FIGMA_LIMITS,
  PUBLISHING_LIMITS,
  SYSTEM_LIMITS,
  TRACKER_SENDING_LIMITS,
  ROOM_LIMITS,
  TRACKER_SYNC_LIMITS,
  URGENT_FIX_LIMITS,
  THREAD_MACHINES_MAX,
  WORKSPACE_REPOSITORIES_MAX,
  CODE_IMPORT_LIMITS,
  CODE_UPLOAD_LIMITS,
  WORKSPACE_UPLOADS_MAX,
  isAgentLimitInUsd,
  ORG_WIKI_USD,
  PULL_REQUEST_LIMITS,
  PULL_REQUEST_REVIEW_LIMITS,
  WIKI_DEFAULTS,
  WIKI_LIMITS,
  WORKSPACE_LINE_LIMITS,
  PREVIEW_MAX_DAYS,
  ALL_WORK_LIMITS,
  SHARED_CHAT_LIMITS,
  CHAT_MOVE_LIMITS,
  PUBLICATION_DAYS,
  COMPUTER_LIMITS,
  TALK_LIMITS,
  TUNNEL_LIMITS,
  PUBLICATION_LIMITS,
  PUBLICATION_MAX_DAYS,
  PREVIEW_PEOPLE_MAX,
  PREVIEWS_PER_WORKSPACE,
  APPROVAL_FILES_MAX,
  APPROVAL_LINES_DEFAULT,
  APPROVAL_LINES_MAX,
  APPROVAL_PER_DAY_DEFAULT,
  APPROVAL_PER_DAY_MAX,
  APPROVAL_RULES_MAX,
  APPROVAL_WATCH_DAYS,
  REVIEW_EXPORT_MAX_MONTHS,
  REVIEW_LIMIT_MAX_USD,
  REVIEW_LIMIT_MIN_USD,
  PUBLIC_CODE_LIMITS,
} from '@nexgile/platform-client'
import { CODE_READING_LIMITS } from '../../packages/protocol/src/code-reading.ts'
import { CODE_RELEASE_LIMITS } from '../../packages/protocol/src/code-releases.ts'
import { DESCRIBE_CHAPTERS_MAX, DESCRIBE_CHAPTERS_TEXT_CHARS } from '../../packages/shared/src/specs/describe-chapters.ts'
import { DESCRIBE_DRAWINGS_MAX_PICTURES } from '../../packages/shared/src/specs/describe-drawings.ts'
import { agentLimitBounds } from '../../apps/platform-api/src/agent-limits/limits.ts'
import { ATTACHED_TO_PDF_MAX_BYTES } from '../../apps/platform-api/src/knowledge/attached-files.ts'
import { STOPPED_MAX } from '../../apps/platform-api/src/knowledge/long-files.ts'
import { REVIEW_MAX_FINDINGS } from '../../packages/spec-model/src/agent-jobs-review.ts'
import { REVIEW_LIMITS } from '../../apps/platform-api/src/review/env.ts'
import { READING_FILE_MAX_CHARS, READING_MAX_CHARS } from '../../apps/platform-api/src/review/reading.ts'
import { RULES_LIMITS as REVIEW_RULES_LIMITS } from '../../apps/platform-api/src/review/rules.ts'
import { DESCRIBED_FROM_CHARS } from '../../apps/platform-api/src/knowledge/outline/outline.ts'
import { OWNER_LOOK_UP_LIMITS } from '../../apps/platform-api/src/knowledge/owners/look-up.ts'
import { LOOK_LIMITS as NEWS_LOOKS, NEWS_MAX } from '../../apps/platform-api/src/cowork/repository-news/shape.ts'
import { RECONVERT_BATCH, RECONVERT_RUN_MS } from '../../apps/platform-api/src/knowledge/reconvert.ts'
import { SYNC_CONVERTING_MAX, SYNC_COPIES_PER_INSTANCE, SYNC_COPIES_PER_SOURCE, SYNC_ITEM_TRIES } from '../../apps/platform-api/src/knowledge/sync.ts'
import { CHANGE_COMMENTS_MAX } from '../../apps/platform-api/src/specs/repo-sync/git-host.ts'
import { RULE_WHY_LIMITS } from '../../apps/platform-api/src/specs/rule-why/collect.ts'
import { WHY_FRESH_MS } from '../../apps/platform-api/src/specs/rule-why/service.ts'
import { QUESTIONS_AT_ONCE } from '../../apps/platform-api/src/pull-requests/ask/handlers.ts'
import { ASK_LIMITS } from '../../apps/platform-api/src/pull-requests/ask/question.ts'
import { QUESTION_LIMITS } from '../../apps/platform-api/src/pull-requests/explain/question.ts'
import { OPEN_MAX } from '../../apps/platform-api/src/pull-requests/jobs.ts'
import { REPOSITORIES_MAX } from '../../apps/platform-api/src/pull-requests/store.ts'
import { MOST_READERS } from '../../apps/platform-api/src/cowork/chat/data/audience.ts'
import { TOO_OLD_MS as CHAT_TOO_OLD_MS } from '../../apps/platform-api/src/cowork/chat/desk.ts'
import { MAP_ASK_SECONDS } from '../../apps/platform-api/src/company-map/ask/answer.ts'
import { TALK_DAYS_KEPT } from '../../apps/platform-api/src/cowork/talk/minutes.ts'
import { CHAT_EVENTS_PER_MINUTE } from '../../apps/platform-api/src/cowork/chat/routes.ts'
import { TURN_WAIT_MS } from '../../apps/platform-api/src/handoff/turns.ts'
import { WAITING_PER_CALLER, WAITING_PER_PROGRAM } from '../../apps/platform-api/src/cowork/threads/api/follow.ts'
import { READ_LIMITS as WIKI_READ_LIMITS } from '../../apps/platform-api/src/wiki/choose.ts'
import { EVENTS_AT_ONCE as COMPANY_MAP_EVENTS_AT_ONCE } from '../../apps/platform-api/src/company-map/events.ts'
import { TEACHES_EVERY } from '../../packages/data-across/src/match/teach.ts'
import { MOST_QUESTIONS as MATCH_QUESTIONS } from '../../apps/platform-api/src/company-map/matches/lists.ts'
import { PERSON_AT_ONCE } from '../../apps/platform-api/src/data-connections/ask.ts'
import { bytesInWords } from '../../packages/shared/src/databases/index.ts'
import { AT_ONCE, WAKE_MS } from '../../apps/platform-api/src/data-connections/sessions.ts'
import { AUTOMATIC_A_DAY } from '../../apps/platform-api/src/wiki/jobs.ts'
import { RUN_LIMITS as WIKI_RUN_LIMITS } from '../../apps/platform-api/src/wiki/run.ts'
import { OWN_PAGES_MAX, WIKI_FILE_MAX_BYTES } from '../../apps/platform-api/src/wiki/settings-file.ts'
import { PERSON_SOURCE_BODY_BYTES, RUNNER_DATA_LIMITS, RUNNER_PUBLIC_CODE_LIMITS, SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS, SOURCE_SIGN_INS_PENDING_PER_WORKSPACE } from '@nexgile/platform-client/internal'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { WORKFLOW_STATE_LIMITS } from '@nexgile/platform-client/schemas/specs-workflows'
import { SPEC_AGENT_NAMED_SOURCES_MAX } from '@nexgile/spec-model'
import { CHANGE_REASON_LIMITS } from '@nexgile/spec-model/change-reason'
import { MAX_CONTRACT_DEPTH, MAX_CONTRACT_NODES } from '@nexgile/spec-model/contracts/source'
import { DESIGN_BLOCK_LIMITS } from '@nexgile/spec-model/design-blocks'
import { MAX_FEATURES_PER_PROJECT, MAX_FEATURES_PER_SPEC } from '@nexgile/spec-model/features'
import { MEETING_CASES } from '@nexgile/spec-model/meeting-cases'
import { MEETING_POINTS } from '@nexgile/spec-model/meeting-points'
import { COMPARED_RULES_MAX } from '@nexgile/spec-model/rule-comparison'
import { RULE_ROUNDS } from '@nexgile/spec-model/rule-verdicts'
import { MAX_DESIGN_DOCS_PER_PROJECT, MAX_PROJECT_DOC_BYTES, MAX_PROJECT_DOCS_PER_PROJECT } from '@nexgile/spec-model/project-docs'
import { MAX_SPEC_CHECK_FINDINGS } from '@nexgile/spec-model/checks'
import { STANDARDS_LIMITS } from '@nexgile/spec-model/standards'
import { TERM_LIMITS } from '@nexgile/spec-model/terms'
import { CODE_OWNERS_LIMITS } from '@nexgile/shared/codebase-index/code-owners'
import { INDEXED_FILE_MAX_BYTES, SOURCE_FILE_MAX_BYTES } from '@nexgile/shared/codebase-index/file-rules'
import { SUBMODULE_LIMITS } from '@nexgile/shared/codebase-index/git-pointers'
import { LARGE_FILE_MAX_BYTES } from '@nexgile/shared/large-files'
import { AGENT_CHAT_PROMPT_REPOSITORIES, AGENT_CHAT_PROMPT_SKILL_CHARS, AGENT_CHAT_PROMPT_SKILLS, AGENT_CHAT_PROMPT_SOURCE_CHARS, AGENT_CHAT_RELEASES_NAMED } from '@nexgile/shared/specs/agent-chat-prompt'
import { SPEC_AGENT_HELPER_MAX_MS, SPEC_AGENT_HELPERS_FINISH_AT, SPEC_AGENT_HELPERS_PER_CALL } from '@nexgile/shared/specs/agent-helpers'
import { SPEC_AGENT_WEB_OPEN_TIMEOUT_MS, SPEC_AGENT_WEB_PAGES_PER_TURN, SPEC_AGENT_WEB_SEARCHES_PER_TURN, SPEC_AGENT_WEB_TEXT_MAX } from '@nexgile/shared/specs/agent-web'
import { WORK_ITEM_CONTRACTS_MAX, WORK_ITEM_CONTRACTS_MAX_BYTES } from '@nexgile/shared/threads/work-items'
import { PARTS_MAX } from '../../apps/platform-api/src/specs/frames/content.ts'
import { ASK_EVERY_MS } from '../../apps/platform-api/src/specs/frames/store.ts'
import { MAKING_AT_ONCE } from '../../apps/platform-api/src/trackers/send/making.ts'
import { PROMPT_DOCUMENTS_MAX, PROMPT_DOCUMENTS_SHORT } from '../../apps/platform-api/src/specs/agent-chat/prompt-documents.ts'
import { STEER_WAIT_MS } from '../../apps/platform-api/src/specs/agent-chat/queue.ts'
import { JOBS_AT_ONCE } from '../../apps/platform-api/src/specs/code-sorts/work.ts'
import { JOBS_AT_ONCE as PAST_WORK_JOBS, TRIES as PAST_WORK_TRIES } from '../../apps/platform-api/src/specs/past-work/work.ts'
import { RULES_PER_RUN } from '../../apps/platform-api/src/specs/rule-verdicts/collect.ts'
import { BATCH_FILES, BATCH_RULES } from '../../apps/platform-api/src/specs/rule-verdicts/work.ts'
import { CUT_LIMITS } from '../../apps/platform-api/src/specs/recovery/branches.ts'
import { KEPT_BACK } from '../../apps/platform-api/src/specs/recovery/course.ts'
import { READ_LIMITS } from '../../apps/platform-api/src/specs/recovery/read-parts.ts'
import { READING_LIMITS } from '../../apps/platform-api/src/specs/recovery/reading.ts'
import { PRODUCT_TREE_LIMITS } from '@nexgile/spec-model/product-reading'
import { APART_MAX, COMPARED_TOGETHER, ONE_SIDED, REPAIR_ROUNDS } from '../../apps/platform-api/src/specs/recovery/reading-tree.ts'
import { RUN_MAP_LIMITS } from '../../apps/platform-api/src/specs/recovery/run-map.ts'
import { AREA_TIMEOUT_MS, MAP_MAX_USD, MAP_TIMEOUT_MS, MAP_TRIES, ROUNDS_PER_TRY } from '../../apps/platform-api/src/specs/recovery/work.ts'
import { DEFAULT_MAX_CLIENTS } from '../../apps/cloud-runner/src/config.ts'
import { testConfig, type PlatformConfig } from '../../apps/platform-api/src/config.ts'
import type { RateLimitRule } from '../../apps/platform-api/src/http/middleware/rate-limit.ts'
import { HAND_COUNTED_LIMITS, routeLimits, type CountedKey, type CountedLimit, type RouteLimits } from '../../apps/platform-api/src/limits/catalogue.ts'
import { BURST_FACTOR, USER_MESSAGES_PER_SECOND } from '../../apps/platform-api/src/modules/gateway/limits.ts'
import { OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE } from '../../apps/platform-api/src/modules/oauth/auth.ts'
import { DEVICE_INTERVAL_SECONDS } from '../../apps/platform-api/src/modules/oauth/device.ts'
import { MAX_LIVE_GRANTS } from '../../apps/platform-api/src/modules/oauth/store.ts'
import { FILES_KEPT, FOLDERS_KEPT } from '../../apps/platform-api/src/specs/new-code/folders.ts'
import { FILES_READ } from '../../apps/platform-api/src/specs/release-fixes/answers.ts'
import { COMMITS } from '../../apps/platform-api/src/specs/release-fixes/look.ts'
import { FINDING_SOURCE_LIMITS } from '../../packages/platform-client/src/schemas/finding-sources.ts'
import { ADVISORY_LIMITS } from '../../apps/platform-api/src/security/packages/advisories.ts'
import { PACKAGE_LIMITS } from '../../apps/platform-api/src/security/packages/env.ts'
import { SERVICE_MS } from '../../apps/platform-api/src/security/public-code/outside.ts'
import { MAX_SET_BYTES } from '../../apps/platform-api/src/security/public-code/set.ts'
import { CHECKS_KEPT_DAYS } from '../../apps/platform-api/src/security/public-code/store.ts'
import { KEPT_DAYS } from '../../apps/platform-api/src/specs/release-fixes/store.ts'
import { JOB_SOURCE_PROMPT_CHARS } from '../../apps/platform-api/src/specs/agent-jobs/sources.ts'
import { CODE_TTL_SECONDS as OAUTH_CODE_TTL_SECONDS, REQUEST_TTL_SECONDS as OAUTH_REQUEST_TTL_SECONDS } from '../../apps/platform-api/src/modules/oauth/tokens.ts'
import { CONNECTING_QUEUE_MAX, UPSTREAM_QUEUE_MAX_BYTES } from '../../apps/platform-api/src/modules/gateway/connection.ts'
import { MAX_PENDING, REFUSALS_PER_MINUTE } from '../../apps/platform-api/src/modules/gateway/relay.ts'
import { ALL_WORK_WORDS_DAYS } from '../../apps/platform-api/src/cowork/all-work/store.ts'
import { MOVE_LIFETIME_MS } from '../../apps/platform-api/src/modules/chat-moves/store.ts'
import { PLACE_WAIT_MS, PREVIEW_BYTES, PREVIEW_IN_FLIGHT, PREVIEW_LOOK_UPS, PREVIEW_REQUESTS } from '../../apps/platform-api/src/modules/previews/limits.ts'
import { ANSWER_MS as PREVIEW_ANSWER_MS } from '../../apps/platform-api/src/modules/previews/door.ts'
import { LONG_STREAMS, SHORT_STREAMS } from '../../apps/cloud-runner/src/previews.ts'
import { SILENT_MS } from '../../apps/cloud-runner/src/preview-apps.ts'
import { IDLE_MS, MOST_EDITORS } from '../../apps/cloud-runner/src/web-editor/editors.ts'
import { WEB_EDITOR_FILE_CHARS, WEB_EDITOR_KEPT_CHARS, WEB_EDITOR_KEPT_EXTENSIONS, WEB_EDITOR_KEPT_FILES } from '../../packages/platform-client/src/internal/web-editor-calls.ts'
import { COMMENTS } from '../../apps/platform-api/src/modules/previews/comments.ts'
import { UNLOCKS_OF_ONE } from '../../apps/platform-api/src/modules/previews/limits.ts'
import { WRITES_OF_A_PAGE } from '../../apps/platform-api/src/modules/publications/limits.ts'
import { PREVIEW_COMMENT_CHARS, PREVIEW_PICTURE_BYTES } from '../../packages/platform-client/src/internal/preview-calls.ts'
import { CAPACITY_RETRY_AFTER_SECONDS } from '../../apps/platform-api/src/modules/runners/capacity.ts'
import { RESOURCE_CLASSES } from '../../apps/platform-api/src/modules/runners/provider.ts'
import { WAKE_DEFER_MS } from '../../apps/platform-api/src/modules/runners/reconciler.ts'
import { PLACE_REQUESTS_PER_ORG_HOUR, PREVIEWS_PER_ORG_HOUR } from '../../apps/platform-api/src/knowledge/connections/choose.ts'
import { CONNECTION_CHECKS_PER_ORG_HOUR, CONNECTION_TRIES_PER_ORG_HOUR } from '../../apps/platform-api/src/knowledge/connections/service.ts'
import { RECOGNISE_RUN_MS } from '../../apps/platform-api/src/knowledge/recognise-job.ts'
import { TRANSCRIBE_RUN_MS } from '../../apps/platform-api/src/knowledge/recordings/job.ts'
import { RELAY_REQUESTS_PER_MINUTE, RELAY_TUNNELS_PER_MINUTE } from '../../apps/platform-api/src/relay/routes.ts'
import { ANSWER_BYTES as PERSON_SOURCE_ANSWER_BYTES, CALLS_PER_PERSON_MINUTE, CALLS_PER_RUNNER_MINUTE } from '../../apps/platform-api/src/modules/person-sources/call.ts'
import { SYSTEM_LIMITS as INNER_SYSTEM_LIMITS } from '../../apps/platform-api/src/relay/systems/rules.ts'
import { LISTED_TAKEN_BACK } from '../../apps/platform-api/src/studio/releases/store.ts'
import { LOOK_LIMITS } from '../../apps/platform-api/src/studio/skills/repository.ts'
import { TRIAL_REQUESTS } from '../../apps/platform-api/src/studio/hosted/door.ts'
import { TRIAL_MODEL_BYTES, TRIAL_MODEL_CALLS } from '../../apps/platform-api/src/studio/hosted/models.ts'
import { HOLD_MS as HOSTED_HOLD_MS, HOSTED_STRANGERS } from '../../apps/platform-api/src/studio/hosted/real/door.ts'
import { PLACES_WRONG_KEYS } from '../../apps/platform-api/src/studio/hosted/watch/places.ts'
import { TRIAL_USUAL } from '../../apps/platform-api/src/studio/hosted/settings.ts'
import { LINK_REQUESTS_PER_ADDRESS_MINUTE, LINK_REQUESTS_PER_MINUTE } from '../../apps/platform-api/src/studio/runtimes/link-routes.ts'
import { OPEN_ORDERS, OPEN_TRIES, ORDER_DAYS } from '../../apps/platform-api/src/studio/runtimes/orders.ts'
import { IMPROVE_LIMITS } from '../../packages/agent-spec/src/improve/index.ts'
import { STUDIO_LINK_LIMITS, TRY_LIMITS } from '../../packages/agent-spec/src/studio-link/index.ts'
import { GIT_RELAY_API_BODY_BYTES, GIT_RELAY_PER_ADDRESS_MINUTE, GIT_RELAY_PER_WORKSPACE_MINUTE } from '../../apps/platform-api/src/relay/workspace-git.ts'
import { NOTION_CALLS_AT_ONCE } from '../../apps/platform-api/src/knowledge/connectors/notion.ts'
import { CELL_MAX_CHARS, COLUMNS_MAX, LOOKUP_COLUMNS_MAX } from '../../apps/platform-api/src/knowledge/connectors/sharepoint-list-text.ts'
import { LIST_ROWS_MAX, OWN_MAX, ROWS_PER_FILE } from '../../apps/platform-api/src/knowledge/connectors/sharepoint-lists.ts'
import { CHECK_MS, CHECKED_FILES_MAX } from '../../apps/platform-api/src/knowledge/readers/fresh.ts'
import { SEARCH_RANKED_PASSAGES } from '../../apps/platform-api/src/knowledge/retrieve.ts'
import { SOURCE_FILES_PER_HOUR } from '../../apps/platform-api/src/knowledge/sources.ts'
import { ASKED_AT_ONCE, ASKED_FILES, ASKED_MS } from '../../apps/platform-api/src/knowledge/withdrawals/ask-source.ts'
import { TESTS_KEPT } from '../../apps/platform-api/src/feedback/connect.ts'
import { FORM_ITEMS_PER_DAY } from '../../apps/platform-api/src/feedback/limits.ts'
import { TOLD_ADDRESS_DAYS } from '../../apps/platform-api/src/feedback/told.ts'
import { ASK_AGAIN_MS } from '../../apps/platform-api/src/company-map/notes/decide.ts'
import { NOTES_AT_ONCE } from '../../apps/platform-api/src/company-map/notes/read.ts'
import { EMAIL_LIMITS } from '../../apps/platform-api/src/notifications/email/sender.ts'
import { GITHUB_WAKE_WINDOW_SECONDS } from '../../apps/platform-api/src/modules/runners/watches.ts'
import { OBJECT_CLASSES } from '../../apps/platform-api/src/modules/storage/classes.ts'
import { PERIOD_LIMITS, type LimitKey } from '../../apps/platform-api/src/modules/usage/limits.ts'
import { STREAMS_PER_USER } from '../../apps/platform-api/src/notifications/stream.ts'
import { HANDOVERS_PER_ORG_DAY } from '../../apps/platform-api/src/modules/setup-handovers/handlers.ts'
import { GUEST_INVITATIONS_PER_ORG_DAY, GUEST_INVITATIONS_PER_ORG_HOUR } from '../../apps/platform-api/src/specs/guests/invitation-quota.ts'
import { PAGE_EDIT_LIMITS } from '../../apps/platform-api/src/doc-files/page-edits.ts'
import { PAGE_EDITS_TOLD } from '../../apps/platform-api/src/specs/publishing/edits.ts'
import { PUBLISH_TARGET_TRIES_PER_ORG_HOUR } from '../../apps/platform-api/src/specs/publishing/routes.ts'
import { CHECKS_RETRY_AFTER_SECONDS } from '../../apps/platform-api/src/specs/checks/handlers.ts'
import { CHECKS_MAX_QUEUED, CHECKS_RUN_TIMEOUT_MS } from '../../apps/platform-api/src/specs/checks/runner.ts'
import { ARCHIVE_TIMEOUT_MS } from '../../apps/platform-api/src/specs/code-imports/archives/thread.ts'
import { COMPARED_FILE_BYTES } from '../../apps/platform-api/src/specs/code-imports/comparison.ts'
import { READING_TIMEOUT_MS } from '../../apps/platform-api/src/specs/code-imports/thread.ts'
import { CONTRACT_MAX_QUEUED, CONTRACT_RUN_TIMEOUT_MS } from '../../apps/platform-api/src/specs/contracts/runner.ts'
import { MAX_REACHED_BYTES, MAX_REACHED_FILES } from '../../apps/platform-api/src/specs/contracts/texts.ts'
import { DIAGRAM_LIMITS } from '../../apps/platform-api/src/doc-files/diagrams.ts'
import { PICTURE_LIMITS } from '../../apps/platform-api/src/doc-files/pictures.ts'
import { MAKER_LIMITS } from '../../apps/platform-api/src/doc-files/run-maker.ts'
import { RULES as OLD_SYSTEM_PDF_RULES } from '../../apps/platform-api/src/specs/old-system-files/pdf.ts'
import { TEMPLATE_LIMITS } from '../../apps/platform-api/src/doc-files/word-template.ts'
import { ASSET_LIMITS } from '../../apps/platform-api/src/specs/repo-sync/assets.ts'
import { RUNNING_CHECKS_MAX } from '../../apps/platform-api/src/standards/checks.ts'
import { CODE_CHECK_BUDGET_MS, CODE_FILE_MAX_BYTES } from '../../apps/platform-api/src/specs/rule-evidence/check.ts'
import { EVIDENCE_CHECK_MAX_ATTEMPTS } from '../../apps/platform-api/src/specs/rule-evidence/jobs.ts'
import { SOURCES_FILE_MAX_BYTES } from '../../apps/platform-api/src/specs/repo-sync/sources-file.ts'
import { CHAT_STREAMS_PER_PERSON } from '../../apps/platform-api/src/specs/agent-chat/events.ts'
import { ATTACHMENT_TEXT_MAX_CHARS, UNSENT_RETENTION_DAYS } from '../../apps/platform-api/src/specs/agent-chat/attachments.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
export const LIMITS_DOC = join(ROOT, 'docs', 'cloud', 'limits.md')

/** One limit: a row of the page. */
export interface Limit {
  what: string
  key: string
  limit: string
  window: string
  over: string
  owner: string
  /** The configuration variables that set it (platform-api's), so the test can find limits nobody catalogued. */
  variables?: readonly string[]
}

export interface LimitArea {
  title: string
  intro: string
  limits: readonly Limit[]
}

/** A limit a later issue adds, listed until it lands (then its owner adds it to the areas above). */
export interface PendingLimit {
  what: string
  /** The configuration variables it will add: a name, or a prefix ending in `*`. */
  variables: readonly string[]
  owner: string
}

/** Route owners: an exact route id, or a prefix ending in `.*`; the longest match wins. */
export const ROUTE_OWNERS: ReadonlyArray<readonly [pattern: string, owner: string]> = [
  ['health.*', 'PLT-01'],
  ['openapi.get', 'PLT-14'],
  ['auth.*', 'PLT-03'],
  ['me.get', 'PLT-03'],
  ['me.update', 'PLT-03'],
  ['me.sessions.*', 'PLT-03'],
  ['me.broken_page', 'END-5'],
  ['me.currentOrg.*', 'PLT-04'],
  ['me.personalSpace.*', 'PLT-04'],
  ['me.company.*', 'PLT-04'],
  ['me.notifications.*', 'PLT-12'],
  ['me.notificationPreferences.*', 'PLT-12'],
  ['me.push.*', 'EVR-1'],
  ['push.arrived', 'EVR-1'],
  ['orgs.containers.*', 'MCH-5'],
  ['orgs.phones.*', 'MCH-8'],
  ['orgs.push.*', 'EVR-1'],
  ['orgs.pushMessages.*', 'EVR-1'],
  ['me.objects.*', 'PLT-17'],
  ['me.apiTokens.*', 'PLT-14'],
  ['me.oauthGrants.*', 'HND-06'],
  ['me.gitIdentities.*', 'BRN-4'],
  ['me.gitAccounts.*', 'PRQ-6'],
  ['me.gitSigning.*', 'PRQ-7'],
  ['me.connectionTries.*', 'SWI-2'],
  ['me.delete', 'OPS-07'],
  ['me.export.*', 'OPS-07'],
  ['legal.*', 'OPS-14'],
  ['orgs.*', 'PLT-04'],
  ['orgs.setup.*', 'PLT-04'],
  ['orgs.timeZone.*', 'TRC-4'],
  ['orgs.fileLimit.*', 'SHW-8'],
  ['orgs.domainJoin.*', 'PLT-18'],
  ['orgs.egress.*', 'RUN-09'],
  ['orgs.specsWebSearch.*', 'AGT-8'],
  ['orgs.agentHelpers.*', 'LIV-3'],
  ['orgs.coworkSpecs.*', 'CWK-1'],
  ['pullRequests.*', 'PRQ-4'],
  ['pullRequestReview.*', 'PRQ-5'],
  ['wiki.*', 'WIS-3'],
  ['installation.*', 'CTL-10'],
  ['companyMap.ask', 'USE-10'],
  ['companyMap.ask.*', 'USE-10'],
  ['companyMap.leads.*', 'ONE-5'],
  ['companyMap.match.look', 'ONE-4'],
  ['companyMap.match.answer', 'ONE-4'],
  ['companyMap.match.answers', 'ONE-4'],
  ['companyMap.match.back', 'ONE-4'],
  ['companyMap.match.*', 'ONE-3'],
  ['companyMap.quality.*', 'PRV-2'],
  ['companyMap.wrong.*', 'DRF-5'],
  ['data.notes', 'WIS-5'],
  ['data.addNote', 'WIS-5'],
  ['data.updateNote', 'WIS-5'],
  ['data.deleteNote', 'WIS-5'],
  ['companySources.*', 'CMP-3'],
  ['data.across.*', 'ACR-3'],
  ['data.*', 'WIS-4'],
  ['companyMap.*', 'CMP-1'],
  ['companyMapGraph.find', 'GRF-5'],
  ['companyMapGraph.here', 'GRF-5'],
  ['companyMapGraph.parts', 'GRF-5'],
  ['companyMapGraph.texts', 'GRF-2'],
  ['companyMapGraph.tryLink', 'GRF-2'],
  ['companyMapGraph.save', 'GRF-2'],
  ['companyMapGraph.*', 'GRF-1'],
  ['companyMapModels.*', 'DRF-4'],
  ['companyMapNotes.*', 'CMP-6'],
  ['companyMapVersions.*', 'CMP-7'],
  ['companyMapNumbers.*', 'USE-9'],
  ['companyMapWatched.*', 'USE-6'],
  ['companyMapFiles.*', 'USE-9'],
  ['companyMapHome.*', 'USE-9'],
  ['companyMapTours.*', 'PRV-5'],
  ['companyMapWords.*', 'USE-1'],
  ['coworkTours.*', 'LST-6'],
  ['threads.*', 'DOR-2'],
  ['callbackHosts.*', 'DOR-2'],
  ['threadDoors.*', 'DOR'],
  ['orgs.personalData.*', 'DSI-6'],
  ['orgs.describePictures.*', 'DRD-8'],
  ['orgs.refuseSecretFiles.*', 'DRD-9'],
  ['orgs.acceptOneByOne.*', 'BIG-3'],
  ['orgs.keepRecordings.*', 'DRD-14'],
  ['orgs.realTestData.*', 'OLD-8'],
  ['orgs.apiTokens.*', 'PLT-14'],
  ['orgs.apiTokens.workspaces.*', 'DOR-2'],
  ['orgs.restore', 'OPS-07'],
  ['orgs.exports.*', 'OPS-07'],
  ['invitations.*', 'PLT-04'],
  ['setupHandovers.*', 'PLT-04'],
  ['secrets.*', 'PLT-09'],
  ['keys.*', 'PLT-09'],
  ['audit.*', 'PLT-10'],
  ['activity.*', 'PLT-10'],
  ['git.*', 'PLT-05'],
  ['git.settings.*', 'BRN-4'],
  ['git.settings.remind', 'PRQ-6'],
  ['git.signIns.*', 'PRQ-6'],
  ['git.commits.*', 'PRQ-6'],
  ['git.signing.*', 'PRQ-7'],
  ['git.peopleCallback', 'PRQ-6'],
  ['repositoryRights.*', 'CTL-5'],
  ['webhooks.jira', 'JSY-2'],
  ['webhooks.azure_boards', 'JSY-4'],
  ['webhooks.github_issues', 'JSY-4'],
  ['webhooks.gitlab_issues', 'JSY-4'],
  ['webhooks.linear', 'DOR-8'],
  ['webhooks.figma', 'DSI-5'],
  ['webhooks.mail', 'SRC-13'],
  ['specs.knowledgeMail.*', 'SRC-13'],
  ['webhooks.slack', 'SRC-13'],
  ['webhooks.teams', 'SRC-13'],
  ['webhooks.*', 'PLT-05'],
  ['repositories.*', 'PLT-05'],
  ['workspaces.*', 'PLT-07'],
  ['chatMoves.*', 'CLI-5'],
  ['allWork.*', 'CLI-8'],
  ['sharedChats.*', 'SHW-4'],
  ['runner.sharedChats.*', 'SHW-4'],
  ['runner.allWork', 'CLI-8'],
  ['runner.chatMoves.*', 'CLI-5'],
  ['publications.*', 'SHW-3'],
  ['computers.*', 'CLI-7'],
  ['talk.*', 'EVR-4'],
  ['tunnels.*', 'CLI-4'],
  ['previews.create', 'SHW-1'],
  ['previews.end', 'SHW-1'],
  ['previews.list', 'SHW-1'],
  ['previews.open', 'SHW-1'],
  ['previews.*', 'SHW-2'],
  ['runner.previews.*', 'SHW-2'],
  ['runner.computers', 'CLI-7'],
  ['runner.computerCall', 'CLI-7'],
  ['webEditor.*', 'SHW-6'],
  ['runner.webEditor.*', 'SHW-6'],
  ['workspaces.rpc', 'PLT-08'],
  ['workspaces.codeIndex.*', 'SAG-07'],
  ['workspaces.line', 'TIM-4'],
  ['starts.*', 'AUT-1'],
  ['tasks.*', 'AUT-1'],
  ['runner.tasks', 'AUT-1'],
  ['threadMachines.*', 'MCH-1'],
  ['runner.rules', 'CTL-6'],
  ['runner.rulesHeld', 'CTL-6'],
  ['runner.threadMachines', 'MCH-2'],
  ['runner.threadMachineStart', 'MCH-2'],
  ['runner.threadMachineRest', 'MCH-2'],
  ['runner.threadMachineCall', 'MCH-2'],
  ['runner.threadHome', 'MCH-2'],
  ['workspaces.line.ask', 'TIM-4'],
  ['specs.projects.workspaceLine', 'TIM-4'],
  ['specs.*', 'SPC-01'],
  ['specs.collab.*', 'SPC-02'],
  ['specs.events.*', 'SPC-02'],
  ['specs.suggestions.*', 'SPC-04'],
  ['specs.suggestions.pendingDocuments', 'EDT-2'],
  ['specs.sources.*', 'TRC-1'],
  ['specs.openPoints.*', 'REG-1'],
  ['specs.openPoints.holdTest', 'IMP-7'],
  ['specs.changeRequests.*', 'SCP-3'],
  ['specs.sources.confirm', 'RUL-1'],
  ['specs.sources.validity.*', 'TRC-4'],
  ['specs.sourceQuestions.*', 'TRC-5'],
  ['specs.sources.codeFiles', 'RUL-1'],
  ['specs.projectDocs.*', 'SPC-08'],
  ['specs.designDocs.coverage', 'BRN-2'],
  ['specs.designDocs.coverageLeftOut', 'CIX-1'],
  ['specs.designDocs.elsewhere', 'RPO-1'],
  ['specs.codeRules.*', 'CIX-5'],
  ['incidents.*', 'AUT-6'],
  ['security.sources.*', 'SCN-3'],
  ['security.batches.*', 'SCN-3'],
  ['security.packages.*', 'SCN-4'],
  ['security.*', 'SCN-1'],
  ['codeIndex.*', 'WIS-1'],
  ['codeSearches.*', 'SCN-2'],
  ['attackTests.*', 'SCN-6'],
  ['publicCode.*', 'SCN-7'],
  ['specs.codeUses.*', 'DBR-4'],
  ['specs.codeOwners.*', 'RPO-12'],
  ['specs.configTables.*', 'DBR-2'],
  ['specs.unusedCode.*', 'DBR-8'],
  ['specs.codeAreas.*', 'RPO-6'],
  ['specs.codePage.*', 'CIX-9'],
  ['specs.newCode.*', 'RPO-8'],
  ['specs.releaseFixes.*', 'RPO-14'],
  ['specs.differences.*', 'DFT-1'],
  ['specs.agentJobs.*', 'SAG-01'],
  ['specs.statusProposals.*', 'SAG-08'],
  ['specs.agentChats.*', 'SAG-09'],
  ['specs.pagesToTake.*', 'BIG-2'],
  ['specs.pageTakes.*', 'BIG-3'],
  ['specs.sentPages.*', 'BIG-3'],
  ['specs.agentChats.steps', 'LIV-1'],
  ['specs.agentChats.helper', 'LIV-3'],
  ['specs.agentChats.stopHelper', 'LIV-3'],
  ['specs.agentChats.memory', 'LIV-6'],
  ['specs.agentChats.goOn', 'LIV-6'],
  ['specs.agentChats.correctSummary', 'LIV-6'],
  ['specs.agentChats.changes', 'EDT-1'],
  ['specs.agentChats.decideChanges', 'EDT-1'],
  ['specs.agentChats.shares', 'AGT-6'],
  ['specs.agentChats.share', 'AGT-6'],
  ['specs.agentChats.itemShares', 'AGT-6'],
  ['specs.agentChats.itemShare', 'AGT-6'],
  ['specs.agentChats.unshare', 'AGT-6'],
  ['specs.agentChats.update', 'AGT-5'],
  ['specs.agentChats.read', 'AGT-5'],
  ['specs.agentChats.export', 'AGT-5'],
  ['specs.agentModels.list', 'AGT-7'],
  ['specs.agentChats.removeQueued', 'AGT-9'],
  ['specs.agentChats.changeWaiting', 'TIM-4'],
  ['specs.severalAnswers.*', 'NXT-2'],
  ['specs.checks.*', 'SPC-08'],
  ['specs.versions.*', 'SPC-06'],
  ['specs.exports.*', 'SPC-13'],
  ['specs.archives.*', 'SPC-13'],
  ['specs.imports.*', 'SPC-13'],
  ['specs.documentFiles.*', 'SGN-3'],
  ['specs.wordTemplate.*', 'SGN-3'],
  ['specs.returnedFiles.*', 'SGN-3'],
  ['specs.repoStatus.*', 'SPC-13'],
  ['specs.document.checks', 'SPC-08'],
  ['specs.traceability.*', 'SPC-08'],
  ['specs.comments.*', 'SPC-05'],
  ['specs.approvals.*', 'SPC-07'],
  ['specs.phases.*', 'SPC-07'],
  ['specs.workItems.*', 'SPC-10'],
  ['specs.workItems.pullRequests', 'SPC-12'],
  ['specs.workItems.groups', 'SPC-11'],
  ['specs.workItems.bulk', 'SPC-11'],
  ['specs.programWork.*', 'QAL-1'],
  ['specs.workItems.move', 'SPC-11'],
  ['specs.workItems.export', 'WI-6'],
  ['specs.workItems.myWork', 'SPC-11'],
  ['specs.workItems.ticketTargets', 'JSY-2'],
  ['specs.workItems.makeTicket', 'JSY-2'],
  ['specs.workItems.retryTicket', 'JSY-2'],
  ['specs.workItems.planTickets', 'JSY-2'],
  ['specs.workItems.makePlanTickets', 'JSY-2'],
  ['specs.views.*', 'SPC-11'],
  ['specs.phases.list', 'SPC-11'],
  ['specs.phases.create', 'SPC-11'],
  ['specs.phases.update', 'SPC-11'],
  ['specs.phases.delete', 'SPC-11'],
  ['specs.projects.settings', 'SPC-12'],
  ['specs.projects.updateSettings', 'SPC-12'],
  ['specs.repositories.rescan', 'SPC-12'],
  ['specs.repositories.update', 'RPO-5'],
  ['specs.codeRepositories.get', 'RPO-5'],
  ['specs.codeRepositories.read', 'HLP-4'],
  ['specs.search.code', 'EAS-5'],
  ['specs.cloudRuns.film*', 'CWK-5'],
  ['specs.cloudRuns.publicPicture', 'CWK-5'],
  ['specs.cloudRuns.find', 'CWK-5'],
  ['specs.cloudRuns.*', 'HND-02'],
  ['specs.drift.*', 'SAG-06'],
  ['reviews.*', 'PRQ-1'],
  ['commentCommands.*', 'DOR-9'],
  ['reviews.overview', 'PRQ-2'],
  ['reviews.numbers.*', 'PRQ-2'],
  ['reviews.missed.*', 'PRQ-2'],
  ['reviews.rules.*', 'PRQ-2'],
  ['reviews.kinds.*', 'PRQ-2'],
  ['reviews.approvals.*', 'PRQ-9'],
  ['specs.knowledge.*', 'SAG-02'],
  ['specs.knowledge.completeUpload', 'SRC-1'],
  ['specs.knowledge.personalData.*', 'DSI-6'],
  ['specs.knowledge.quotes', 'TRC-1'],
  ['specs.knowledge.text', 'TRC-6'],
  ['specs.knowledge.validity.*', 'TRC-4'],
  ['specs.knowledge.owner.*', 'TRC-5'],
  ['specs.knowledge.unlock', 'DRD-13'],
  ['specs.knowledge.private.*', 'KNW-3'],
  ['specs.knowledge.tree.*', 'KNW-2'],
  ['specs.knowledge.pictures.*', 'DRD-8'],
  ['specs.knowledge.pages.*', 'DRD-5'],
  ['specs.knowledge.org.sources.*', 'SRC-1'],
  ['specs.knowledge.project.sources.*', 'SRC-1'],
  ['specs.knowledge.sources.*', 'SRC-1'],
  ['specs.knowledge.sources.sync', 'SRC-5'],
  ['specs.knowledgeConnections.*', 'SRC-2'],
  ['specs.knowledgeConnections.places', 'SRC-4.2'],
  ['specs.knowledgeConnections.createSource', 'SRC-4.2'],
  ['specs.knowledgeConnections.preview', 'SRC-4.2'],
  ['specs.knowledgeConnections.start', 'SRC-4.2'],
  ['specs.knowledgeConnections.findPlace', 'SRC-3.2'],
  ['specs.knowledgeConnections.choice', 'SRC-3.2'],
  ['specs.knowledgeConnections.recount', 'SRC-3.2'],
  ['specs.knowledgeConnections.discard', 'SRC-3.2'],
  ['specs.knowledgeConnections.pairingCode', 'SRC-10'],
  ['environments.*', 'MCH-3'],
  ['machines.*', 'MCH-9'],
  ['workspaces.places', 'MCH-9'],
  ['relay.body', 'RPO-9'],
  ['relay.part', 'RPO-9'],
  ['relay.end', 'RPO-9'],
  ['relay.event', 'RPO-9'],
  ['relay.systems', 'MCH-12'],
  ['relay.*', 'SRC-10'],
  ['network.systems.*', 'MCH-12'],
  ['browserSignIns.*', 'SHW-9'],
  ['runner.browserSignIns.*', 'SHW-9'],
  ['personSources.*', 'CTL-7'],
  ['addressList.*', 'CTL-4'],
  ['me.waysBack.*', 'CTL-4'],
  ['me.sourceSignIns.*', 'CTL-7'],
  ['runner.personSources', 'CTL-7'],
  ['runner.personSourceStates', 'CTL-7'],
  ['git.relays.list', 'RPO-9'],
  ['specs.knowledgeConnections.validity.*', 'TRC-4'],
  ['specs.knowledgeConnections.owner.*', 'TRC-5'],
  ['specs.search.*', 'SPC-14'],
  ['specs.shares.*', 'EDT-7'],
  ['specs.deputies.*', 'SGN-8'],
  ['specs.areas.*', 'SGN-7'],
  ['specs.programmes.*', 'SGN-4'],
  ['specs.programmeReleases.*', 'SGN-4'],
  ['specs.programmeWeeks.*', 'SGN-4'],
  ['specs.guests.*', 'SGN-2'],
  ['guests.*', 'SGN-2'],
  ['guest.*', 'SGN-2'],
  ['handover.*', 'SGN-9'],
  ['studio.access.people', 'FIN-3'],
  ['studio.access.person', 'FIN-3'],
  ['studio.access.personProjects', 'FIN-3'],
  ['studio.access.*', 'ORG-1'],
  ['studio.groups.*', 'ORG-1'],
  ['studio.locks.*', 'ORG-4'],
  ['studio.branches.*', 'BLD-8'],
  ['studio.promotions.*', 'BLD-9'],
  ['studio.ways.*', 'BLD-9'],
  ['studio.units.*', 'ORG-3'],
  ['studio.notes.*', 'FLW-8'],
  ['studio.assistant.*', 'STU-3'],
  ['studio.documents.*', '#1765'],
  ['studio.protect.*', 'STP-1'],
  ['studio.git.*', 'STU-11'],
  ['studio.home.get', 'STU-1'],
  ['studio.contentRules.time*', 'GRD-1'],
  ['studio.contentRules.measure*', 'GRD-4'],
  ['studio.contentRules.*', 'SAF-1'],
  ['studio.rulePapers.*', 'GRD-3'],
  ['studio.caseTests.*', 'QUA-3'],
  ['studio.testReports.*', 'QUA-6'],
  ['studio.judges.*', 'QUA-1'],
  ['studio.decisionTables.*', 'FLW-4'],
  ['studio.companyMap.*', 'CMP-5'],
  ['studio.mailDesigns.*', 'STP-3'],
  ['studio.rounds.*', 'QUA-4'],
  ['studio.improve.*', 'QUA-5'],
  ['studio.findings.*', 'EVA-7'],
  ['studio.modelChoice.*', 'BLD-2'],
  ['studio.watches.*', 'EVA-7'],
  ['studio.classes.*', 'FLW-6'],
  ['studio.packages.*', 'FLW-5'],
  ['studio.systems.*', 'CNX-8'],
  ['studio.tables.*', 'DAT-4'],
  ['studio.answers.*', 'DAT-6'],
  ['studio.examples.*', 'DAT-6'],
  ['studio.tours.*', 'LIB-5'],
  ['studio.toolTexts.*', 'TOL-3'],
  ['studio.map.*', 'ONT-6'],
  ['studio.pipeline.*', 'OPN-1'],
  ['studio.progress.*', 'STU-1'],
  ['studio.store.*', '#1775'],
  ['studio.given.*', 'LIB-4'],
  ['studio.giving.*', 'LIB-4'],
  ['me.given.*', 'LIB-4'],
  ['studio.texts.*', '#1771'],
  ['studio.skills.*', 'LIB-2'],
  ['studio.skills.addresses', 'BLD-7'],
  ['studio.skills.allow', 'BLD-7'],
  ['studio.skills.take', 'BLD-7'],
  ['studio.skills.decideAll', 'BLD-7'],
  ['studio.skills.together', 'BLD-7'],
  ['studio.skills.lookAgain', 'BLD-7'],
  ['studio.skills.newer', 'BLD-7'],
  ['studio.skills.takeNewer', 'BLD-7'],
  ['studio.readySkills.*', 'BLD-6'],
  ['studio.agents.*', '#1770'],
  ['studio.registry.*', 'LIB-1'],
  ['studio.allRuntimes.*', 'OBS-5'],
  ['studio.builders.*', 'SEE-4'],
  ['orgs.people.*', 'SEE-5'],
  ['studio.tests.*', 'EVL-4'],
  ['studio.tries.*', 'STU-10'],
  ['studio.tryFiles.*', 'FIL-1'],
  ['studio.tryPins.*', 'FLW-10'],
  ['studio.releases.*', 'STU-8'],
  ['studio.signing.*', 'STU-8'],
  ['studio.projects.*', 'STU-2'],
  ['studio.versions.*', 'STU-2'],
  ['studio.runtimes.*', 'STU-12'],
  ['studio.trial.*', 'HST-1'],
  ['studio.parts.*', 'RDY-1'],
  ['me.trials.*', 'HST-1'],
  ['studio.hosted.*', 'RDY-6'],
  ['studio.hosted.copies', 'RDY-7'],
  ['studio.hosted.copiesHistory', 'RDY-7'],
  ['studio.hosted.askRestore', 'RDY-7'],
  ['studio.hosted.answerRestore', 'RDY-7'],
  ['studio.hosted.useRestore', 'RDY-7'],
  ['studio.hosted.dropRestore', 'RDY-7'],
  ['studio.hosted.setWindow', 'RDY-7'],
  ['studio.hosted.updateNow', 'RDY-7'],
  ['studio.hosted.makeExport', 'RDY-7'],
  ['studio.hosted.takeExport', 'RDY-7'],
  ['studio.hosted.state', 'RDY-8'],
  ['studio.hosted.breaks', 'RDY-8'],
  ['studio.hosted.measurements', 'RDY-8'],
  ['studio.hosted.setTold', 'RDY-8'],
  ['studio.hosted.tryTold', 'RDY-8'],
  ['studio.hosted.doors', 'RDY-8'],
  ['studio.hosted.askHelp', 'RDY-8'],
  ['studio.hosted.endHelp', 'RDY-8'],
  ['me.hosted.*', 'RDY-8'],
  ['me.tryPlace.*', 'MDL-4'],
  ['studioLink.*', 'STU-12'],
  ['guest.changeRequests.*', 'SCP-3'],
  ['specs.skills.*', 'SSK-1'],
  ['specs.skills.builtinList', 'SSK-3.1'],
  ['specs.skills.addBuiltin', 'SSK-3.1'],
  ['specs.skills.updateBuiltin', 'SSK-3.1'],
  ['specs.skills.updateBuiltins', 'QAL'],
  ['specs.skills.keepBuiltin', 'SSK-3.1'],
  ['specs.skills.publish', 'SSK-4'],
  ['specs.skills.libraryList', 'SSK-4'],
  ['specs.skills.addFromLibrary', 'SSK-4'],
  ['specs.skills.updateFromLibrary', 'SSK-4'],
  ['specs.skills.mergeLibrary', 'SSK-4'],
  ['specs.skills.keepLibrary', 'SSK-4'],
  ['specs.skills.ratings', 'EDT-8'],
  ['specs.projects.copy', 'SPJ-1'],
  ['specs.projects.copyRecord', 'SPJ-1'],
  ['specs.projects.copyRest', '#2408'],
  ['specs.projects.keepCopy', '#2408'],
  ['specs.projects.home', 'ACC-3'],
  ['specs.projects.areaStep', 'RPL-4'],
  ['specs.feedback.send', 'BTN-1'],
  ['specs.feedback.sendFile', 'BTN-1'],
  ['specs.feedbackSenders.workItem', 'BTN-3'],
  ['specs.feedbackSenders.tests', 'BTN-3'],
  ['specs.feedbackMail.*', 'BTN-3'],
  ['specs.feedbackSenders.*', 'BTN-1'],
  ['specs.feedback.alarm', 'BTN-4'],
  ['specs.feedback.forgetSender', 'FDB-3'],
  ['specs.themes.live', 'FDB-3'],
  ['specs.themes.notLive', 'FDB-3'],
  ['specs.themes.tell', 'FDB-3'],
  ['specs.themes.holdMessage', 'FDB-3'],
  ['specs.feedbackAlarms.*', 'BTN-4'],
  ['specs.feedback.*', 'SAG-05'],
  ['specs.themes.*', 'SAG-05'],
  ['specs.feedbackLinks.*', 'SAG-05'],
  ['specs.themeProposals.*', 'SAG-05'],
  ['specs.codeImports.*', 'DBR-1.2'],
  ['specs.codeUploads.*', 'RPO-17'],
  ['specs.themeCases.*', 'SCP-8'],
  ['specs.automations.notes', 'LRN-3'],
  ['specs.automations.changeNotes', 'LRN-3'],
  ['specs.automations.noteVersions', 'LRN-3'],
  ['specs.automations.restoreNotes', 'LRN-3'],
  ['specs.themeVerdicts.*', 'FDB-1'],
  ['specs.themeAnswers.*', 'FDB-2'],
  ['specs.automations.*', 'SAG-04'],
  ['ticketStarts.*', 'DOR-7'],
  ['chatPrograms.*', 'DOR-4'],
  ['specs.templates.*', 'DOC-5'],
  ['specs.terms.*', 'DSI-4'],
  ['specs.pastVersions.*', 'JSY-5'],
  ['specs.trackers.*', 'JSY-1'],
  ['specs.trackerSync.*', 'JSY-2'],
  ['specs.trackerSending.*', 'JSY-2'],
  ['specs.figma.*', 'DSI-5'],
  ['specs.systems.*', 'SRC'],
  ['specs.publishTargets.*', 'SRC-17'],
  ['specs.publishing.*', 'SRC-17'],
  ['specs.publication.*', 'SRC-17'],
  ['specs.orgTerms.*', 'DSI-4'],
  ['specs.quality.*', 'SCP-5'],
  ['specs.drawings.*', 'KNW-5'],
  ['specs.parity.*', 'RPL-1'],
  ['specs.cutover.*', 'RPL-5'],
  ['specs.recovery.*', 'RPO-7'],
  ['specs.parityRuns.*', 'RPL-6'],
  ['specs.closing.*', 'RPL-9'],
  ['specs.retirement.*', 'IMP-11'],
  ['specs.results.*', 'SHL-5'],
  ['specs.rechecks.*', 'RUL-7'],
  ['specs.oldSpecs.*', 'RUL-9'],
  ['specs.codeSorts.*', 'OLD-2'],
  ['specs.pastWork.*', 'PAS-1'],
  ['specs.ruleReasons.*', 'SOU-5'],
  ['specs.oldSystem.*', 'OLD-1'],
  ['specs.ruleVerdicts.*', 'OLD-3'],
  ['specs.ruleSamples.*', 'OLD-5'],
  ['specs.wordChanges.*', 'OLD-6'],
  ['specs.valueChanges.*', 'SOU-3'],
  ['specs.outsideActions.*', 'NXT-1'],
  ['specs.outsideActionKinds.*', 'NXT-1'],
  ['specs.outsideActionAccounts.*', 'NXT-1'],
  ['specs.oldSystemFiles.*', 'OLD-7'],
  ['specs.productMerges.*', 'RPL-8'],
  ['specs.comparisons.*', 'RPO-16'],
  ['specs.forks.*', 'RPO-15'],
  ['specs.contents.*', 'DOC-7'],
  ['specs.places.*', 'RPL-7'],
  ['specs.transition.*', 'RPL-3'],
  ['specs.controls.*', 'SCP-7'],
  ['specs.controlProofs.*', 'SCP-7'],
  ['specs.controlLists.*', 'SCP-7'],
  ['specs.scope.*', 'SCP-11'],
  ['specs.goals.*', 'SCP-14'],
  ['specs.measurements.*', 'IMP-8'],
  ['specs.platform.*', 'IMP-9'],
  ['specs.questionSets.*', 'SCP-6'],
  ['specs.variants.*', 'SCP-10'],
  ['specs.questionAnswers.*', 'SCP-6'],
  ['guest.questionSets.*', 'SCP-6'],
  ['specs.shared.*', 'SGN-6'],
  ['specs.lostPrograms.*', 'DBR-10'],
  ['specs.signing.*', 'SGN-11'],
  ['specs.signatures.*', 'SGN-11'],
  ['specs.demandLists.*', 'SCP-1'],
  ['specs.demandSections.*', 'SCP-1'],
  ['specs.demands.*', 'SCP-1'],
  ['specs.demandLinks.*', 'SCP-1'],
  ['specs.demandRequirements.*', 'SCP-1'],
  ['specs.documentDemands.*', 'SCP-1'],
  ['specs.repositoryTemplates.*', 'SCP-9'],
  ['specs.repositoryCreations.*', 'SCP-9'],
  ['specs.features.*', 'DOC-1'],
  ['specs.rehearsals.*', 'RPL-2'],
  ['specs.features.tree', 'DOC-2'],
  ['specs.features.connected', 'DOC-6'],
  ['specs.connections.get', 'LNK-1'],
  ['specs.connections.evidence', 'LNK-4'],
  ['specs.connections.checkEvidence', 'LNK-4'],
  ['specs.designMap.*', 'MAP-1'],
  ['specs.designMap.change', 'MAP-2'],
  ['specs.features.move', 'DOC-2'],
  ['specs.room.*', 'BIG-1'],
  ['specs.featureRules.list', 'IMP-3'],
  ['specs.featureRules.confirm', 'RUL-2'],
  ['specs.featureRules.unconfirm', 'RUL-2'],
  ['specs.ruleChanges.*', 'IMP-3'],
  ['specs.ruleIds.*', 'RUL-1'],
  ['specs.overlaps.*', 'IMP-6'],
  ['specs.impact.*', 'IMP-1'],
  ['specs.impact.hold', 'IMP-2'],
  ['specs.ruleChecks.*', 'RUL-3'],
  ['specs.meetings.*', 'KNW-4'],
  ['specs.arrivals.*', 'KNW-6'],
  ['specs.expertInterviews.*', 'RUL-5'],
  ['specs.expertQuestions.*', 'RUL-5'],
  ['specs.ruleWhy.*', 'DBR-3'],
  ['specs.secondLook.*', 'RUL-6'],
  ['specs.orgTemplates.*', 'DOC-5'],
  ['specs.testCases.*', 'TST-1'],
  ['specs.testCases.import', 'DBR-7'],
  ['specs.testCases.importTools', 'DBR-7'],
  ['specs.testCaseRules.*', 'DBR-7'],
  ['specs.testCases.executions', 'TST-3'],
  ['specs.testRuns.*', 'TST-3'],
  ['specs.testRuns.exportCases', 'RUL-8'],
  ['specs.testRuns.importResults', 'RUL-8'],
  ['specs.testRuns.agentRunGet', 'TST-4'],
  ['specs.testRuns.agentRun', 'TST-4'],
  ['specs.testRuns.agentRunStop', 'TST-4'],
  ['specs.testAccounts.*', 'TST-4'],
  ['specs.testAccounts.environments', 'RUL-8'],
  ['specs.testExecutions.*', 'TST-3'],
  ['specs.testBugs.*', 'TST-5'],
  ['specs.aiTestSets.*', 'DSI-7'],
  ['skills.library.*', 'SAG-03'],
  ['objects.*', 'PLT-17'],
  ['storage.*', 'PLT-17'],
  ['notifications.*', 'PLT-12'],
  ['flags.*', 'OPS-16'],
  ['waitlist.*', 'OPS-16'],
  ['runner.*', 'PLT-15'],
  ['runner.codeIndex.report', 'CIX-5'],
  ['fileTransfers.*', 'WEB-14'],
  ['runner.fileTransfers.*', 'WEB-14'],
  ['runner.runFilms.*', 'CWK-5'],
  ['sourceSignIns.*', 'WEB-16'],
  ['runner.sourceSignIns.*', 'WEB-16'],
  ['ai.*', 'WEB-17'],
  ['benefit.*', 'CTL-11'],
  ['budgets.*', 'CTL-1'],
  ['roles.*', 'CTL-3'],
  ['ruleSets.*', 'CTL-6'],
  ['messageRules.*', 'CTL-13'],
  ['orgPlugins.*', 'CTL-14'],
  ['cloudSignIns.*', 'MCH-13'],
  ['customerKey.*', 'CTL-9'],
  ['personalSecrets.*', 'CTL-8'],
  ['me.secrets.*', 'CTL-8'],
  ['runner.personalSecrets', 'CTL-8'],
  ['identity.*', 'MCH-13'],
  ['runner.identityTokens', 'MCH-13'],
  ['settingsApi.*', 'CLI-10'],
  ['runner.spend', 'CTL-1'],
  ['runner.aiSettings', 'WEB-17'],
  ['runner.librarySkills.*', 'SAG-03'],
  ['runner.specsAccess', 'CWK-1'],
  ['runner.commitSigning', 'PRQ-7'],
  ['runner.commitSigningSign', 'PRQ-7'],
  ['runner.personGit', 'PRQ-6'],
  ['runner.publicCode', 'SCN-7'],
  ['runner.publicCodeCheck', 'SCN-7'],
  ['runner.publicCodeLines', 'SCN-7'],
  ['runner.personGitPull', 'PRQ-6'],
  ['runner.personGitPush', 'PRQ-6'],
  ['runner.personGitRead', 'PRQ-6'],
  ['runner.personGitBot', 'CTL-5'],
  ['runner.repositoryWiki', 'WIS-3'],
  ['runner.data', 'WIS-4'],
  ['runner.dataAsk', 'WIS-4'],
  ['runner.dataNote', 'WIS-5'],
  ['runner.dataMap', 'ACR-3'],
  ['runner.dataMapWords', 'USE-1'],
  ['runner.dataAskAcross', 'ACR-3'],
  ['runner.tunnels', 'CLI-4'],
  ['usage.containers', 'MCH-5'],
  ['usage.*', 'PLT-11'],
  ['plan.*', 'PLT-11'],
  ['billing.*', 'PLT-16'],
  ['sso.*', 'PLT-18'],
  ['scim.*', 'PLT-18'],
  ['oauth.device*', 'CLI-1'],
  ['oauth.*', 'HND-06'],
  ['mcp.*', 'HND-01'],
  ['ops.*', 'OPS-10'],
]

/** The issue that owns a route, or null when no entry of ROUTE_OWNERS matches. */
export function routeOwner(id: string): string | null {
  let best: { length: number; owner: string } | null = null
  for (const [pattern, owner] of ROUTE_OWNERS) {
    const prefix = pattern.endsWith('.*') ? pattern.slice(0, -1) : null
    const hit = prefix ? id.startsWith(prefix) : id === pattern
    // An exact id beats any prefix.
    const length = prefix ? prefix.length : Number.MAX_SAFE_INTEGER
    if (hit && (!best || length > best.length)) best = { length, owner }
  }
  return best?.owner ?? null
}

/** The limits later issues add, with their owners (OPS-13 step 1's list); the page has a part for them while there are any. */
export const NOT_ON_MAIN: readonly PendingLimit[] = []

/** True when `name` is one of `patterns` (a name, or a prefix with `*`, which may also stand inside the name). */
export function matchesVariable(name: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => new RegExp(`^${p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[A-Z0-9_]*')}$`).test(name))
}

// ---- formatting ----

const KiB = 1024
const MiB = 1024 * KiB
const GiB = 1024 * MiB

export const num = (v: number): string => v.toLocaleString('en-US')

export function bytes(v: number): string {
  for (const [unit, size] of [['GiB', GiB], ['MiB', MiB], ['KiB', KiB]] as const) if (v >= size && v % size === 0) return `${num(v / size)} ${unit}`
  return `${num(v)} bytes`
}

export function duration(seconds: number): string {
  if (seconds % 86_400 === 0) return seconds === 86_400 ? '1 day' : `${num(seconds / 86_400)} days`
  if (seconds % 3600 === 0) return seconds === 3600 ? '1 hour' : `${num(seconds / 3600)} hours`
  if (seconds % 60 === 0) return `${num(seconds / 60)} min`
  return `${num(seconds)} s`
}

/** Whose requests a rule counts, when not everybody's. */
const CALLER_NAMES: Record<NonNullable<RateLimitRule['callers']>, string> = {
  session: 'signed in (not a token)',
  apps: "without the product's own agents",
  agents: "only the product's own agents",
}

const KEY_NAMES: Record<CountedKey, string> = {
  ip: 'IP address',
  user: 'person',
  caller: 'person, or token of the organisation',
  org: 'organisation',
  token: 'API token',
  runner: 'runner instance',
  global: 'all callers together',
  project: 'spec project',
  workspace: 'workspace',
  installation: 'GitHub installation, connection to GitLab or Azure DevOps, or webhook of a tracker or of Figma',
  domain: 'domain',
  client: 'OAuth client',
  repository: 'repository',
  email: 'email address',
  task_address: 'address of a task',
}

const code = (s: string) => `\`${s}\``
const withVariable = (value: string, variable: string) => `${value} (${code(variable)})`
const RATE_LIMITED = '429 `rate_limited` with `Retry-After`'

function owned(id: string): string {
  const owner = routeOwner(id)
  if (!owner) throw new Error(`Route "${id}" has no owner in ROUTE_OWNERS (scripts/limits/catalogue.ts)`)
  return owner
}

// ---- areas ----

function routeArea(routes: readonly RouteLimits[]): LimitArea {
  const limits: Limit[] = []
  for (const r of routes) {
    const what = `${code(r.id)} (${r.method} ${r.path})`
    if (r.exempt !== undefined) {
      limits.push({ what, key: '—', limit: 'none', window: '—', over: `exempt: ${r.exempt}`, owner: owned(r.id) })
      continue
    }
    for (const rule of r.rules) {
      limits.push({
        what,
        key: rule.callers ? `${KEY_NAMES[rule.key]}, ${CALLER_NAMES[rule.callers]}` : KEY_NAMES[rule.key],
        limit: rule.eachAddress ? `${num(rule.limit)}, and ${num(rule.eachAddress)} of each IP address that do not count` : num(rule.limit),
        window: duration(rule.windowSeconds),
        over: r.countedBy === 'gateway' ? `${RATE_LIMITED}, before the upgrade` : RATE_LIMITED,
        owner: owned(r.id),
      })
    }
  }
  return {
    title: 'Every route',
    intro:
      'The rules each route declares (PLT-13; the binder refuses a route without one). Counted in a sliding window per ' +
      'key; a person signed in through an API token is counted as that person. What is refused for a rule of one address or ' +
      'person does not count for an organisation or for all callers together. The WebSocket route is counted by the ' +
      'gateway before the upgrade. In development and test only, `PLATFORM_RATE_LIMIT_FACTOR` multiplies these limits ' +
      'and the next table\'s (the local stack sets 100 for the end-to-end suites).',
    limits,
  }
}

function handCountedArea(counted: readonly CountedLimit[]): LimitArea {
  return {
    title: 'Counted by the handler',
    intro:
      'Limits a handler counts itself, after authorization, so only members of an organisation use up its count; on top ' +
      'of the route rules above.',
    limits: counted.map((c) => ({
      what: `${code(c.route)}: ${c.what}`,
      key: KEY_NAMES[c.key],
      limit: num(c.limit),
      window: duration(c.windowSeconds),
      over: c.over,
      owner: owned(c.route),
    })),
  }
}

/** The edge rule's defaults, read from OPS-02's `api-service` module. */
export function edgeDefaults(variablesTf = readFileSync(join(ROOT, 'infra', 'tofu', 'modules', 'api-service', 'variables.tf'), 'utf8')): { perMinute: number; maxBodyMb: number } {
  const read = (name: string) => {
    const m = new RegExp(`variable "${name}" \\{[^}]*?default\\s*=\\s*(\\d+)`, 's').exec(variablesTf)
    if (!m) throw new Error(`infra/tofu/modules/api-service/variables.tf has no default for ${name}`)
    return Number(m[1])
  }
  return { perMinute: read('edge_rate_limit_per_minute'), maxBodyMb: read('edge_max_body_mb') }
}

/** The later migrations that give the `default` plan another limit (`update plans set limits = limits || '{…}'::jsonb where id = 'default'`). */
const LATER_PLAN_LIMITS = ['0211_guests.sql']
/** Limits that the row of the default plan does not name, which is the same as none: a release from before takes a plan with a key that it does not know for one without any limit. */
const NOT_IN_THE_ROW = { 'code_index.repositories.max': null } satisfies Partial<Record<LimitKey, null>>

/** The `default` plan as PLT-11's migration seeds it (`insert into plans … values ('default', 'Default', '{…}')`), with the limits later ones add. */
export function defaultPlanLimits(migration = readFileSync(join(ROOT, 'packages', 'db', 'migrations', '0021_usage.sql'), 'utf8')): Record<string, unknown> {
  const m = /insert into plans \(id, name, limits\) values \('default', 'Default', '(\{[^']*\})'\)/.exec(migration)
  if (!m) throw new Error('packages/db/migrations/0021_usage.sql does not seed the default plan')
  const later = LATER_PLAN_LIMITS.map((file) => {
    const update = /update plans set limits = limits \|\| '(\{[^']*\})'::jsonb where id = 'default'/.exec(readFileSync(join(ROOT, 'packages', 'db', 'migrations', file), 'utf8'))
    if (!update) throw new Error(`packages/db/migrations/${file} adds no limit to the default plan`)
    return JSON.parse(update[1]!) as Record<string, unknown>
  })
  return Object.assign(JSON.parse(m[1]!) as Record<string, unknown>, ...later, NOT_IN_THE_ROW) as Record<string, unknown>
}

/** `api.max_running_runners` of the OPS-02 tfvars of `env`. */
export function capOf(env: 'staging' | 'production'): number {
  const text = readFileSync(join(ROOT, 'infra', 'tofu', 'tests', 'compose', `${env}.tfvars`), 'utf8')
  const m = /max_running_runners\s*=\s*(\d+)/.exec(text)
  if (!m) throw new Error(`infra/tofu/tests/compose/${env}.tfvars has no max_running_runners`)
  return Number(m[1])
}

function requestArea(c: PlatformConfig, routes: readonly RouteLimits[]): LimitArea {
  const edge = edgeDefaults()
  return {
    title: 'Requests and the edge',
    intro:
      'The load balancer or WAF in front of platform-api (OPS-02\'s `api-service` module, its `edge` output) refuses ' +
      'before platform-api sees the request; in staging only, OPS-08\'s load-test addresses, and the penetration ' +
      'testers\' addresses during their window (OPS-15), are let past the rate limit. See ' +
      '[capacity-and-cost.md](capacity-and-cost.md).',
    limits: [
      { what: 'Requests to any path', key: 'IP address', limit: withVariable(num(edge.perMinute), 'edge_rate_limit_per_minute'), window: '1 min', over: '429 from the edge', owner: 'OPS-13' },
      { what: "The same on Cloudflare's edge (staging), where each session or token of an address counts on its own", key: 'IP address', limit: num(10 * edge.perMinute), window: '1 min', over: '429 from the edge', owner: 'OPS-13' },
      { what: 'A request body, at the edge', key: 'request', limit: withVariable(`${num(edge.maxBodyMb)} MB`, 'edge_max_body_mb'), window: '—', over: '413 from the edge', owner: 'OPS-13' },
      { what: 'A request body', key: 'request', limit: withVariable(bytes(c.maxBodyBytes), 'PLATFORM_MAX_BODY_BYTES'), window: '—', over: '413 `payload_too_large`', owner: 'PLT-01', variables: ['PLATFORM_MAX_BODY_BYTES'] },
      ...routes
        .filter((r) => r.maxBodyBytes !== undefined)
        .map((r) => ({ what: `A request body of ${code(r.id)}`, key: 'request', limit: bytes(r.maxBodyBytes!), window: '—', over: '413 `payload_too_large`', owner: owned(r.id) })),
      { what: 'Time to answer a request', key: 'request', limit: withVariable(duration(c.requestTimeoutMs / 1000), 'PLATFORM_REQUEST_TIMEOUT_MS'), window: '—', over: '503 `unavailable`', owner: 'PLT-01' },
    ],
  }
}

/** The plan limits that are not deployment settings (those have their own rows): what each counts and refuses. */
const PLAN_LIMITS: Readonly<Record<Exclude<LimitKey, 'members.max' | 'workspaces.max' | 'runners.running.max' | 'storage.bytes.max'>, { what: string; over: string }>> = {
  'guests.max': { what: 'Guests and addresses invited as one, apart from the members', over: 'the next invitation refused; nobody loses what they were given' },
  'runner.resource_classes': { what: 'Resource classes a workspace may use', over: 'create, a change of the size, start and wake refused' },
  'runner.seconds.monthly': { what: 'Runner seconds', over: 'starts and wakes refused from 100 %; running workspaces stopped past the grace' },
  'ai.cost_estimate_microusd.monthly': { what: 'Estimated cost of the platform\'s AI connections, in millionths of a dollar', over: "running workspaces stopped past the grace; agent jobs do not check it (their cost has its own daily limit, `SPECS_AGENT_ORG_DAILY_COST_USD`)" },
  'specs.agent_jobs.daily': { what: 'Specs agent jobs', over: 'new agent jobs refused' },
  'api_tokens.service.max': { what: 'Active service tokens', over: 'a new service token refused' },
  'code_index.repositories.max': { what: 'Repositories whose code index lies on the platform', over: 'no index for the others, and their page says so; picked ones come first, then the ones that were connected first' },
  'quota.grace_percent': { what: 'How far past 100 % a monthly limit goes before running workspaces stop', over: 'running workspaces stop 10 min after the final notice' },
}

function planValue(key: LimitKey, value: unknown): string {
  if (value === null || value === undefined) return 'none'
  if (key === 'quota.grace_percent') return `${num(Number(value))} %`
  if (Array.isArray(value)) return value.map((v) => code(String(v))).join(', ')
  return num(Number(value))
}

function accountArea(c: PlatformConfig, plan: Record<string, unknown> = defaultPlanLimits()): LimitArea {
  const quota = (limit: string) => `402 \`quota_exceeded\` (\`details.limit\`: ${code(limit)})`
  const planQuota = (key: string) => `402 \`quota_exceeded\` (\`details.limitKey\`: ${code(key)})`
  const planRows: Limit[] = Object.entries(PLAN_LIMITS).map(([key, l]) => {
    const period = (PERIOD_LIMITS as Record<string, { period: 'month' | 'day' }>)[key]?.period
    return {
      what: `${l.what} (${code(key)})`,
      key: 'organisation',
      limit: `${planValue(key as LimitKey, plan[key])} on \`default\``,
      window: period === 'month' ? '1 month, from the organisation\'s anchor day' : period === 'day' ? '1 day (UTC)' : key === 'api_tokens.service.max' || key === 'guests.max' ? 'at once' : '—',
      over: key === 'quota.grace_percent' ? l.over : `${planQuota(key)}: ${l.over}`,
      owner: 'PLT-11',
    }
  })
  return {
    title: 'Accounts, organisations and workspaces',
    intro:
      'Each organisation\'s limits come from its plan with its own overrides on top (PLT-11, ' +
      '[usage-and-quotas.md](usage-and-quotas.md)). Below are the `default` plan\'s: four come from the deployment\'s ' +
      'settings, the others from the plan PLT-11\'s migration seeds; `none` means no limit. Monthly limits warn owners ' +
      'and admins at 80 % and 100 %.',
    limits: [
      { what: 'A session, from its sign-in', key: 'session', limit: withVariable(duration(c.identity.sessionMaxDays * 86_400), 'PLATFORM_SESSION_MAX_DAYS'), window: '—', over: '401 `unauthenticated`: sign in again', owner: 'PLT-03', variables: ['PLATFORM_SESSION_MAX_DAYS'] },
      { what: 'A session without use', key: 'session', limit: withVariable(duration(c.identity.sessionIdleDays * 86_400), 'PLATFORM_SESSION_IDLE_DAYS'), window: '—', over: '401 `unauthenticated`: sign in again', owner: 'PLT-03' },
      {
        what: 'An OAuth access token of an app signed in as the person ([oauth.md](oauth.md))',
        key: 'token',
        limit: withVariable(duration(c.oauth.accessTokenTtlSeconds), 'OAUTH_ACCESS_TOKEN_TTL_SECONDS'),
        window: '—',
        over: '401 `invalid_token`: the app refreshes it',
        owner: 'HND-06',
        variables: ['OAUTH_ACCESS_TOKEN_TTL_SECONDS'],
      },
      { what: 'An OAuth refresh token without use', key: 'token', limit: withVariable(duration(c.oauth.refreshIdleDays * 86_400), 'OAUTH_REFRESH_IDLE_DAYS'), window: '—', over: '400 `invalid_grant`: the app signs in again', owner: 'HND-06', variables: ['OAUTH_REFRESH_IDLE_DAYS'] },
      {
        what: "An app's OAuth sign-in, from its code exchange, refreshes included",
        key: 'sign-in',
        limit: withVariable(duration(c.oauth.refreshAbsoluteDays * 86_400), 'OAUTH_REFRESH_ABSOLUTE_DAYS'),
        window: '—',
        over: '400 `invalid_grant`: the app signs in again',
        owner: 'HND-06',
        variables: ['OAUTH_REFRESH_ABSOLUTE_DAYS'],
      },
      { what: 'An OAuth authorization request waiting for the person', key: 'request', limit: duration(OAUTH_REQUEST_TTL_SECONDS), window: '—', over: 'the consent page says the request is gone', owner: 'HND-06' },
      { what: 'An OAuth authorization code', key: 'code', limit: `${duration(OAUTH_CODE_TTL_SECONDS)}, used once`, window: '—', over: '400 `invalid_grant`; a second use also ends the tokens the first gave', owner: 'HND-06' },
      { what: 'A program that waits for a sign-in with a code', key: 'code', limit: `${duration(OAUTH_REQUEST_TTL_SECONDS)}, used once`, window: '—', over: '400 `expired_token`: the program begins again; a second use of the device code also ends the tokens the first gave', owner: 'CLI-1' },
      { what: 'How often a program asks whether its code was allowed', key: 'code', limit: `every ${DEVICE_INTERVAL_SECONDS} s`, window: '—', over: '400 `slow_down`, and 5 s more between two questions', owner: 'CLI-1' },
      { what: 'Apps signed in as one person (live OAuth grants)', key: 'person', limit: num(MAX_LIVE_GRANTS), window: 'at once', over: 'the grant used least recently is revoked (`grant_limit`)', owner: 'HND-06' },
      {
        what: 'Refused OAuth bearer tokens from one address',
        key: 'IP address',
        limit: num(OAUTH_FAILED_AUTH_PER_IP_PER_MINUTE),
        window: '1 min',
        over: "the address's next OAuth bearer requests answer 429 `rate_limited` with `Retry-After`",
        owner: 'HND-06',
      },
      { what: 'Organisations a person created and belongs to', key: 'person', limit: withVariable(num(c.orgs.maxOrgsPerUser), 'PLATFORM_MAX_ORGS_PER_USER'), window: 'at once', over: quota('orgs_per_user'), owner: 'PLT-04', variables: ['PLATFORM_MAX_ORGS_PER_USER'] },
      { what: 'Members and open invitations (`members.max`)', key: 'organisation', limit: withVariable(num(c.orgs.defaultMaxMembers), 'PLATFORM_DEFAULT_MAX_MEMBERS'), window: 'at once', over: quota('members'), owner: 'PLT-04, PLT-11', variables: ['PLATFORM_DEFAULT_MAX_MEMBERS'] },
      { what: 'Own roles ([roles.md](roles.md))', key: 'organisation', limit: num(OWN_ROLE_LIMITS.roles), window: 'at once', over: '422 `limit_reached` (`details.limit`: `own_roles`)', owner: 'CTL-3' },
      { what: 'People, groups and tokens that get a role together', key: 'request', limit: num(OWN_ROLE_LIMITS.give), window: '—', over: '400 `validation_failed`', owner: 'CTL-3' },
      { what: 'Sets of rules ([rule-sets.md](rule-sets.md))', key: 'organisation', limit: num(RULE_SET_LIMITS.sets), window: 'at once', over: '422 `limit_reached` (`details.limit`: `rule_sets`)', owner: 'CTL-6' },
      { what: 'Sign-ins to cloud accounts ([cloud-sign-in.md](cloud-sign-in.md))', key: 'organisation', limit: num(CLOUD_SIGN_IN_LIMITS.signIns), window: 'at once', over: '422 `limit_reached` (`details.limit`: `cloud_sign_ins`)', owner: 'MCH-13' },
      { what: 'Repositories, or sets of rules, of one sign-in to a cloud account', key: 'sign-in', limit: num(CLOUD_SIGN_IN_LIMITS.places), window: 'at once', over: '400 `validation_failed`', owner: 'MCH-13' },
      { what: 'Tokens for cloud accounts that one piece of work gets together', key: 'request', limit: num(CLOUD_SIGN_IN_LIMITS.atOnce), window: '—', over: 'The first ones by the names of the sign-ins; a command gets any other by its audience', owner: 'MCH-13' },
      { what: 'Secrets of their own ([personal-secrets.md](personal-secrets.md))', key: 'person in an organisation', limit: num(PERSONAL_SECRET_LIMITS.perPerson), window: 'at once', over: '422 `limit_reached` (`details.limit`: `personal_secrets`)', owner: 'CTL-8' },
      { what: 'All secrets of one person together, because each command gets them', key: 'person in an organisation', limit: bytesInWords(PERSONAL_SECRET_LIMITS.bytesPerPerson), window: 'at once', over: '422 `limit_reached` (`details.limit`: `personal_secrets_bytes`)', owner: 'CTL-8' },
      { what: 'Workspaces, or repositories, of one secret of a person', key: 'secret', limit: num(PERSONAL_SECRET_LIMITS.places), window: 'at once', over: '400 `validation_failed`', owner: 'CTL-8' },
      { what: 'Rules for messages ([message-rules.md](message-rules.md))', key: 'organisation', limit: num(MESSAGE_RULE_LIMITS.rules), window: 'at once', over: '422 `limit_reached` (`details.limit`: `message_rules`)', owner: 'CTL-13' },
      { what: 'What all rules for messages look for, together', key: 'organisation', limit: bytesInWords(MESSAGE_RULE_LIMITS.allBytes), window: 'at once', over: '422 `limit_reached` (`details.limit`: `message_rules_bytes`)', owner: 'CTL-13' },
      { what: 'Plugins on the list, with the forbidden ones ([plugin-rules.md](plugin-rules.md))', key: 'organisation', limit: num(ORG_PLUGIN_LIMITS.plugins), window: 'at once', over: '422 `limit_reached` (`details.limit`: `org_plugins`)', owner: 'CTL-14' },
      { what: 'Marketplaces of plugins', key: 'organisation', limit: num(ORG_PLUGIN_LIMITS.marketplaces), window: 'at once', over: '422 `limit_reached` (`details.limit`: `org_plugin_marketplaces`)', owner: 'CTL-14' },
      { what: 'Plugins that are read out of one marketplace', key: 'marketplace', limit: num(ORG_PLUGIN_LIMITS.ofMarketplace), window: 'each look', over: 'The others are left out, and the page says so', owner: 'CTL-14' },
      { what: 'Files of one version of a plugin, and their bytes together', key: 'plugin', limit: `${num(ORG_PLUGIN_LIMITS.files)} files, ${bytesInWords(ORG_PLUGIN_LIMITS.bytes)}`, window: '—', over: '422 `bundle_invalid` (`details.rule`); one from a repository is kept with the problem', owner: 'CTL-14' },
      { what: 'Older versions of a plugin that stay, to go back to', key: 'plugin', limit: num(ORG_PLUGIN_LIMITS.versions), window: 'at once', over: 'the oldest one that is not used is deleted', owner: 'CTL-14' },
      { what: 'Places that get a set of rules together', key: 'request', limit: num(RULE_SET_LIMITS.give), window: '—', over: '400 `validation_failed`', owner: 'CTL-6' },
      { what: 'Settings in one question what would change ([settings-api.md](settings-api.md))', key: 'request', limit: num(SETTINGS_LIMITS.check), window: '—', over: '400 `validation_failed`', owner: 'CLI-10' },
      { what: 'Steps of the setup handed over to a colleague', key: 'organisation', limit: num(HANDOVERS_PER_ORG_DAY), window: '1 day', over: '429 `rate_limited` with `Retry-After`', owner: 'PLT-04' },
      { what: 'Workspaces (`workspaces.max`)', key: 'organisation', limit: withVariable(num(c.runners.maxWorkspaces), 'PLATFORM_DEFAULT_MAX_WORKSPACES'), window: 'at once', over: planQuota('workspaces.max'), owner: 'PLT-07, PLT-11', variables: ['PLATFORM_DEFAULT_MAX_WORKSPACES'] },
      {
        what: 'Workspaces running (`runners.running.max`)',
        key: 'organisation',
        limit: withVariable(num(c.runners.maxRunning), 'PLATFORM_DEFAULT_MAX_RUNNING'),
        window: 'at once',
        over: `${planQuota('runners.running.max')}; a scheduled wake is tried again ${duration(WAKE_DEFER_MS / 1000)} later; work that can wait stands in [the line](workspaces-and-runners.md#the-line) instead`,
        owner: 'PLT-07, PLT-11',
        variables: ['PLATFORM_DEFAULT_MAX_RUNNING'],
      },
      { what: 'Asking the people of a busy workspace to stop it ([who is busy](workspaces-and-runners.md#who-is-busy))', key: 'person and workspace', limit: num(WORKSPACE_LINE_LIMITS.asksPerHour), window: '1 hour', over: '429 `rate_limited` with `Retry-After`', owner: 'TIM-4' },
      ...planRows,
      { what: 'Machines of its threads ([a machine for a thread](workspaces-and-runners.md#a-machine-for-a-thread)), those that wait to be deleted included', key: 'workspace', limit: num(THREAD_MACHINES_MAX), window: 'at once', over: 'the one that is over for the longest time is deleted for a new one; when none is over, 409 `conflict` (`too_many_thread_machines`)', owner: 'MCH-1' },
      { what: 'One file that a person puts into a workspace, where the organisation chose no smaller limit (Settings, Workspaces)', key: 'file', limit: withVariable(`${num(c.fileTransfers.uploadMaxMb)} MiB`, 'PLATFORM_FILE_UPLOAD_MAX_MB'), window: '—', over: '413 `payload_too_large` (`details.maxBytes`)', owner: 'SHW-8', variables: ['PLATFORM_FILE_UPLOAD_MAX_MB'] },
      { what: 'Repositories of one workspace', key: 'workspace', limit: num(WORKSPACE_REPOSITORIES_MAX), window: '—', over: '400 `validation_failed`', owner: 'PLT-07' },
      { what: 'Hosts on the egress allow list', key: 'organisation', limit: num(EGRESS_MAX_HOSTS), window: '—', over: '400 `validation_failed`', owner: 'RUN-09' },
      { what: 'The value of one secret', key: 'secret', limit: bytes(SECRET_VALUE_MAX_BYTES), window: '—', over: '400 `validation_failed`', owner: 'PLT-09' },
      {
        what: 'Shared AI connections ([organisation-ai.md](organisation-ai.md))',
        key: 'organisation',
        limit: num(AI_CONNECTIONS_PER_ORG),
        window: '—',
        over: "402 `quota_exceeded` with `details.limit: 'ai_connections_per_org'`",
        owner: 'WEB-17',
      },
      {
        what: 'Entries of an allowed-models or allowed-MCP-servers list',
        key: 'organisation',
        limit: `${num(AI_POLICY_LIST_MAX)}, each at most ${num(AI_POLICY_GLOB_MAX)} characters`,
        window: '—',
        over: '400 `validation_failed`',
        owner: 'WEB-17',
      },
      ...agentLimitRows(c),
    ],
  }
}

/** AUT-1: what comes in for the scheduled tasks of a workspace from outside. */
const taskStartLimits = (): Limit[] => [
  { what: 'One message to the address of a task ([start a task from outside](start-a-task.md))', key: 'message', limit: `${bytes(TASK_START_LIMITS.messageBytes)}; JSON at most ${num(TASK_START_LIMITS.levels)} levels deep`, window: '—', over: '413 `payload_too_large`; 422 `message_refused` for the levels', owner: 'AUT-1' },
  { what: 'Messages of a task that wait for its workspace', key: 'task', limit: `${num(TASK_START_LIMITS.waiting)}, together ${bytes(TASK_START_LIMITS.waitingBytes)}`, window: 'at once', over: RATE_LIMITED, owner: 'AUT-1' },
  { what: 'How long a message waits for its workspace', key: 'message', limit: duration(TASK_START_LIMITS.waitingHours * 3600), window: '—', over: 'it starts nothing any more; the list of the task says so, and Start again works', owner: 'AUT-1' },
  { what: 'What the list of a task keeps', key: 'task', limit: `messages of ${num(TASK_START_LIMITS.days)} days, the contents of the last ${num(TASK_START_LIMITS.contents)}, and the last ${num(TASK_START_LIMITS.refused)} that were refused`, window: '—', over: 'the older ones are deleted', owner: 'AUT-1' },
  { what: 'Fields of a message that somebody chooses for a task', key: 'task', limit: `${num(TASK_START_LIMITS.fields)}, a name at most ${num(TASK_START_LIMITS.fieldName)} characters`, window: '—', over: '400 `validation_failed`', owner: 'AUT-1' },
  {
    what: 'Triggers of a task ([start a task from outside](start-a-task.md#triggers))',
    key: 'task',
    limit: `${num(TASK_TRIGGER_LIMITS.perTask)}; ${num(REPOSITORY_FILTERS_MAX)} filters for an event of a repository; ${num(TASK_TRIGGER_LIMITS.values)} values in one filter`,
    window: 'at once',
    over: '400 `validation_failed`, 422 `limit_reached`',
    owner: 'AUT-2, AUT-3',
  },
  { what: 'The check of a task before a run begins ([only when](start-a-task.md#only-when))', key: 'task', limit: `a sentence of ${num(TASK_CHECK_LIMITS.sentence)} characters, or a script with ${num(TASK_CHECK_LIMITS.scriptSeconds)} seconds, ${num(TASK_CHECK_LIMITS.results)} values of ${num(TASK_CHECK_LIMITS.resultChars)} characters for the run`, window: '—', over: '400 `validation_failed`; a script is ended, and the check failed', owner: 'AUT-4' },
  { what: 'Questions of a check that wait for a person', key: 'task', limit: `${num(TASK_CHECK_LIMITS.asking)}, each for ${duration(TASK_START_LIMITS.askingHours * 3600)}`, window: 'at once', over: 'what comes after them is skipped, and the list says so', owner: 'AUT-4' },
  { what: 'Contents of messages that a check skipped, for Run it anyway', key: 'task', limit: `the last ${num(TASK_CHECK_LIMITS.kept)}`, window: `${num(TASK_CHECK_LIMITS.keptDays)} days`, over: 'the older ones are deleted; the line stays', owner: 'AUT-4' },
  { what: 'Runs that the same ticket, document, pull request or work item starts of a task', key: 'task and thing', limit: num(TASK_TRIGGER_LIMITS.sameInAnHour), window: '1 hour', over: 'the list of the task says that it may be a loop', owner: 'AUT-2' },
  {
    what: 'Looks at a repository whose events start a task ([events of a Git host](start-a-task.md#events-of-a-git-host))',
    key: 'repository',
    limit: `1, that reaches back ${num(NEWS_LOOKS.days)} day at most and brings ${num(NEWS_MAX)} entries of a list at most`,
    window: `${num(NEWS_LOOKS.quietMinutes)} minutes; ${num(NEWS_LOOKS.toldMinutes)} where the host's messages arrive`,
    over: 'what was left out is one line in the list of the task',
    owner: 'AUT-3',
  },
  { what: 'Tasks of a workspace that the platform knows of', key: 'workspace', limit: num(TASK_START_LIMITS.tasks), window: 'at once', over: 'the others get no address', owner: 'AUT-1' },
]

function runnerArea(c: PlatformConfig): LimitArea {
  const classes = Object.entries(RESOURCE_CLASSES).map(([name, r]) => ({
    what: `One ${code(name)} runner (Proposed${name === 'small' ? '; one peaked at 1.01 vCPU and 468 MiB in OPS-08\'s local runs' : ''})`,
    key: 'runner',
    limit: `${num(r.cpus)} vCPU, ${bytes(r.memoryMiB * MiB)} memory, ${bytes(r.diskGiB * GiB)} disk, ${num(r.pids)} processes`,
    window: '—',
    over: 'enforced by the host: CPU is slowed, a process past the memory limit is ended, new processes past the limit fail',
    owner: 'RUN-09',
  }))
  return {
    title: 'Runners',
    intro:
      'What one environment runs at once and how long a runner or a turn runs; [capacity-and-cost.md](capacity-and-cost.md) ' +
      'explains the cap and how its value per environment is chosen.',
    limits: [
      {
        what: 'Runners running',
        key: 'environment',
        limit:
          `${withVariable(num(c.runners.maxRunningRunners), 'PLATFORM_MAX_RUNNING_RUNNERS')} in development and test; ` +
          `${num(capOf('staging'))} in staging and ${num(capOf('production'))} in production (OPS-08: the small runners the most hosts fit)`,
        window: 'at once',
        over:
          `503 \`capacity_full\` with \`Retry-After: ${CAPACITY_RETRY_AFTER_SECONDS}\`; opening a stopped workspace closes 4102 ` +
          `\`workspace_capacity\`; a scheduled wake is tried again ${duration(WAKE_DEFER_MS / 1000)} later`,
        owner: 'OPS-13',
        variables: ['PLATFORM_MAX_RUNNING_RUNNERS'],
      },
      {
        what: 'One agent turn',
        key: 'turn',
        limit: withVariable(`${num(c.runners.maxTurnMinutes)} min`, 'RUNNER_MAX_TURN_MINUTES'),
        window: '—',
        over: 'the turn is stopped with `cloud.task.durationLimit`; the next message continues the chat',
        owner: 'OPS-13',
        variables: ['RUNNER_MAX_TURN_MINUTES'],
      },
      {
        what: 'A runner nobody uses',
        key: 'workspace',
        limit: `${duration(IDLE_STOP_MINUTES_DEFAULT * 60)} by default (\`idleStopMinutes\`, ${IDLE_STOP_MINUTES_MIN} to ${IDLE_STOP_MINUTES_MAX})`,
        window: '—',
        over: 'the runner is stopped (reason `idle`)',
        owner: 'PLT-07',
      },
      {
        what: 'Restarts of a runner that keeps exiting',
        key: 'workspace',
        limit: withVariable(num(c.runners.maxRestarts), 'RUNNER_MAX_RESTARTS'),
        window: '—',
        over: 'the workspace ends `failed` (`crash_loop`); only a start by a person runs it again',
        owner: 'PLT-07',
        variables: ['RUNNER_MAX_RESTARTS'],
      },
      { what: 'Wakes for GitHub events', key: 'workspace', limit: '1', window: duration(GITHUB_WAKE_WINDOW_SECONDS), over: 'later events in the window wake nothing', owner: 'PLT-15' },
      { what: 'Clients of one runner', key: 'runner', limit: withVariable(num(DEFAULT_MAX_CLIENTS), 'NEXGILE_RUNNER_MAX_CLIENTS'), window: 'at once', over: 'one more is closed with 4008', owner: 'RUN-01' },
      {
        what: 'Source sign-ins waiting for the provider ([sources.md](sources.md))',
        key: 'workspace',
        limit: num(SOURCE_SIGN_INS_PENDING_PER_WORKSPACE),
        window: 'at once',
        over: 'the runner\'s record answers 429 `rate_limited` (`too_many_pending`); the sign-in is cancelled and the tab says to try again',
        owner: 'WEB-16',
      },
      {
        what: 'A source sign-in link',
        key: 'sign-in',
        limit: `${duration(SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS)}, used once`,
        window: '—',
        over: 'the callback sends the person to `/oauth/done?result=expired`',
        owner: 'WEB-16',
      },
      ...classes,
      ...taskStartLimits(),
    ],
  }
}

function gatewayArea(c: PlatformConfig): LimitArea {
  const g = c.gateway
  const tooMany = (limit: string) => `429 \`rate_limited\` (\`too_many_connections\`, \`limit: ${limit}\`), before the upgrade`
  return {
    title: 'Gateway',
    intro: 'The browser\'s WebSocket to a workspace (PLT-08; [runner-gateway.md](runner-gateway.md)). Upgrades are counted with the routes above (`workspaces.rpc`).',
    limits: [
      { what: 'Open connections', key: 'person', limit: withVariable(num(g.maxConnectionsPerUser), 'GATEWAY_MAX_CONNECTIONS_PER_USER'), window: 'at once', over: tooMany('user'), owner: 'PLT-08', variables: ['GATEWAY_MAX_CONNECTIONS_PER_USER'] },
      { what: 'Open connections', key: 'workspace', limit: withVariable(num(g.maxConnectionsPerWorkspace), 'GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE'), window: 'at once', over: tooMany('workspace'), owner: 'PLT-08', variables: ['GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE'] },
      { what: 'Open connections', key: 'organisation', limit: withVariable(num(g.maxConnectionsPerOrg), 'GATEWAY_MAX_CONNECTIONS_PER_ORG'), window: 'at once', over: tooMany('org'), owner: 'PLT-08', variables: ['GATEWAY_MAX_CONNECTIONS_PER_ORG'] },
      {
        what: 'Messages from a browser',
        key: 'connection',
        limit: `${withVariable(num(g.messagesPerSecond), 'GATEWAY_MESSAGES_PER_SECOND')}, bursts of ${num(g.messagesPerSecond * BURST_FACTOR)}`,
        window: '1 s',
        over: 'a final `RATE_LIMITED` message, then 4105 `messages`',
        owner: 'PLT-08',
        variables: ['GATEWAY_MESSAGES_PER_SECOND'],
      },
      { what: 'Bytes from a browser', key: 'connection', limit: withVariable(bytes(g.bytesPerSecond), 'GATEWAY_BYTES_PER_SECOND'), window: '1 s', over: '4105 `bytes`', owner: 'PLT-08', variables: ['GATEWAY_BYTES_PER_SECOND'] },
      { what: 'Messages from one person\'s connections on one instance', key: 'person', limit: `${num(USER_MESSAGES_PER_SECOND)}, bursts of ${num(USER_MESSAGES_PER_SECOND * BURST_FACTOR)}`, window: '1 s', over: '4105 `user_messages`', owner: 'PLT-08' },
      { what: 'One message, either way', key: 'message', limit: withVariable(bytes(g.maxMessageBytes), 'GATEWAY_MAX_MESSAGE_BYTES'), window: '—', over: 'the connection ends (1006); the message is not relayed', owner: 'PLT-08', variables: ['GATEWAY_MAX_MESSAGE_BYTES'] },
      { what: 'Bytes waiting for a browser that does not read', key: 'connection', limit: withVariable(bytes(g.maxOutboundQueueBytes), 'GATEWAY_MAX_OUTBOUND_QUEUE_BYTES'), window: '—', over: '4107 `browser_too_slow`', owner: 'PLT-08', variables: ['GATEWAY_MAX_OUTBOUND_QUEUE_BYTES'] },
      { what: 'Bytes waiting for a runner that does not read', key: 'connection', limit: bytes(UPSTREAM_QUEUE_MAX_BYTES), window: '—', over: '4107 `runner_too_slow`', owner: 'PLT-08' },
      { what: 'Messages sent before the runner connection is open', key: 'connection', limit: num(CONNECTING_QUEUE_MAX), window: '—', over: '4104 `queue_full`', owner: 'PLT-08' },
      { what: 'Calls the gateway refuses', key: 'connection', limit: num(REFUSALS_PER_MINUTE), window: '1 min', over: '4104 `too_many_refusals`', owner: 'PLT-08' },
      { what: 'Calls from the runner waiting for the browser\'s answer', key: 'connection', limit: num(MAX_PENDING), window: 'at once', over: 'the oldest is dropped', owner: 'PLT-08' },
    ],
  }
}

/** SHW-1 and SHW-2: what one address of an app may use, and whom it lets in. */
function previewsArea(): LimitArea {
  const row = (what: string, key: string, limit: string, over: string, window = '—', owner = 'SHW-1'): Limit => ({ what, key, limit, window, over, owner })
  return {
    title: 'Preview addresses',
    intro: 'An app that runs in a workspace, at an address of its own ([previews.md](previews.md)). Counted together over all copies of platform-api, except what is open at once.',
    limits: [
      row('Addresses that work at once', 'workspace', num(PREVIEWS_PER_WORKSPACE), '422 `limit_reached` (`details.limit`: `previews_per_workspace`)'),
      row('How long an address works (`PLATFORM_PREVIEWS_DAYS`)', 'address', `${num(PREVIEW_MAX_DAYS)} days`, 'it ends, for everybody'),
      row('Requests, and WebSockets that are opened', 'address', num(PREVIEW_REQUESTS.limit), '429 with `Retry-After`', duration(PREVIEW_REQUESTS.windowSeconds)),
      row('Bytes of bodies and messages, both ways together', 'address', bytes(PREVIEW_BYTES.limit), '429 with `Retry-After`; what is on its way breaks off', duration(PREVIEW_BYTES.windowSeconds)),
      row('Requests and WebSockets open at once on one copy of platform-api', 'address', num(PREVIEW_IN_FLIGHT), `requests wait up to ${duration(PLACE_WAIT_MS / 1000)}, then 503 \`busy\`; WebSockets get it at once`, 'at once'),
      row('Short requests, and streams with WebSockets, to the app at once', "app's sandbox", `${num(SHORT_STREAMS)} and ${num(LONG_STREAMS)}`, 'requests wait for their turn; streams get 503 `busy`', 'at once'),
      row('Time until the app begins to answer', 'request', duration(PREVIEW_ANSWER_MS / 1000), '502 `no_answer`'),
      row('Requests without a pass that is known', 'IP address', num(PREVIEW_LOOK_UPS.limit), '429 with `Retry-After`', duration(PREVIEW_LOOK_UPS.windowSeconds)),
      row('People whom an address names', 'address', num(PREVIEW_PEOPLE_MAX), '400 `validation_failed`', '—', 'SHW-2'),
      row('Passwords that are tried, from everywhere', 'address', num(UNLOCKS_OF_ONE.limit), '429 `rate_limited` with `Retry-After`', duration(UNLOCKS_OF_ONE.windowSeconds), 'SHW-2'),
      row('Comments of a visitor', 'person and address', num(COMMENTS.limit), '429 `too_many_comments`, with when the next one can go', duration(COMMENTS.windowSeconds), 'SHW-2'),
      row('One comment, and its picture', 'comment', `${num(PREVIEW_COMMENT_CHARS)} characters and ${bytes(PREVIEW_PICTURE_BYTES)}`, '422 `validation_failed`; the page makes the picture smaller first', '—', 'SHW-2'),
      row('Time until an app that is started again must answer', 'start', duration(SILENT_MS / 1000), 'the page says that nothing answers; whoever may change the workspace starts it again', '—', 'SHW-2'),
    ],
  }
}

/** SHW-6: VS Code in the browser. */
function webEditorArea(): LimitArea {
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'SHW-6' })
  return {
    title: 'VS Code in the browser',
    intro: 'An editor of its own for each person in a workspace ([web-editor.md](web-editor.md)). Its page counts as an address of an app does, above.',
    limits: [
      row('Editors that run', 'workspace', num(MOST_EDITORS), 'the panel says that as many people have it open as may (`busy`)', 'at once'),
      row('How long one runs without a window', 'editor', duration(IDLE_MS / 1000), 'it ends, and starts again with the files that were open'),
      row('One settings file, and all that is kept of a person', 'person and organisation', `${bytes(WEB_EDITOR_FILE_CHARS)} and ${bytes(WEB_EDITOR_KEPT_CHARS)}`, 'the panel says that they stay in this workspace'),
      row('Settings files, and extensions, that are kept', 'person and organisation', `${num(WEB_EDITOR_KEPT_FILES)} and ${num(WEB_EDITOR_KEPT_EXTENSIONS)}`, 'what is above it stays in this workspace'),
    ],
  }
}

/** SHW-3: creations with an address. */
function publicationsArea(): LimitArea {
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'SHW-3' })
  return {
    title: 'Published creations',
    intro: 'A creation at an address, shown from a copy that the platform keeps ([published-creations.md](published-creations.md)). Counted together over all copies of platform-api.',
    limits: [
      row('Pages that are out', 'organisation', num(PUBLICATION_LIMITS.perOrganisation), '422 `limit_reached` (`details.reason`: `too_many_pages`)'),
      row('The page of one version', 'version', bytes(PUBLICATION_LIMITS.pageBytes), '409 `too_large`'),
      row('Versions that are kept', 'page', num(PUBLICATION_LIMITS.versions), 'the oldest one is deleted'),
      row('How long a page is out', 'page', `${num(PUBLICATION_DAYS)} days, ${num(PUBLICATION_MAX_DAYS)} at most`, 'it ends (`expired`), and its files are deleted; an administrator sets the days, and a person prolongs it'),
      row('People whom a page names', 'page', num(PUBLICATION_LIMITS.people), '400 `validation_failed`'),
      row('What is kept with a page', 'page', `${num(PUBLICATION_LIMITS.rows)} rows, ${num(PUBLICATION_LIMITS.collections)} collections and ${bytes(PUBLICATION_LIMITS.rowsBytes)}`, '422 `limit_reached` (`details.reason`: `too_large`)'),
      row('One row, and rows in one request', 'request', `${bytes(PUBLICATION_LIMITS.rowBytes)} and ${num(PUBLICATION_LIMITS.writes)}`, '422 `limit_reached`, 400 `validation_failed`'),
      row('Requests that write, from everybody', 'page', num(WRITES_OF_A_PAGE.limit), '429 `rate_limited` (`details.reason`: `busy_page`)', duration(WRITES_OF_A_PAGE.windowSeconds)),
      row('Questions to a model', 'page', num(PUBLICATION_LIMITS.asksPerDay), '429 `rate_limited` (`details.reason`: `asks_of_a_day`)', duration(86_400)),
    ],
  }
}

/** CLI-4: workspaces and their ports from people's own computers. */
function tunnelsArea(): LimitArea {
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'CLI-4' })
  return {
    title: 'SSH and ports from an own computer',
    intro: 'Connections of the `nexgile` program to a workspace ([ssh.md](ssh.md)). Connections are counted by each copy of platform-api, and by the workspace.',
    limits: [
      row('Connections at the same time', 'person and workspace', num(TUNNEL_LIMITS.perPerson), 'the line is refused (`too_many`)'),
      row('How long a key may be used', 'SSH connection', duration(TUNNEL_LIMITS.sshSeconds), 'the program asks again'),
      row('How long a port may be used without asking again', 'forwarded port', duration(TUNNEL_LIMITS.portSeconds), 'the program asks again by itself'),
      row('Ports that can be reached', 'port', `${num(1024)} to ${num(65535)}`, '400 `validation_failed`'),
      row('A public key', 'key', `${num(TUNNEL_LIMITS.keyChars)} characters`, '400 `validation_failed`'),
      row('How long a silent line stays', 'line', 'no limit, as long as both ends answer', 'a computer that is gone is noticed within a minute'),
      row('How long what runs in `tmux` stays without a connection', 'person and workspace', duration(12 * 3600), 'it ends; without a job after 30 minutes'),
    ],
  }
}

/** CLI-7: folders of people's own computers. */
function computersArea(): LimitArea {
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'CLI-7' })
  return {
    title: 'Folders of own computers',
    intro: 'A folder of a computer that its person lets their own chats in the cloud use ([share-a-folder.md](../desktop/share-a-folder.md)). Computers are counted together over all copies of platform-api, calls by the computer itself.',
    limits: [
      row('Computers that share', 'person and organisation', num(COMPUTER_LIMITS.perPerson), '422 `limit_reached` (`details.reason`: `computers`)'),
      row('Folders', 'computer', num(COMPUTER_LIMITS.folders), 'the desktop app says it'),
      row('How long a computer shares', 'share', duration(COMPUTER_LIMITS.hours * 3600), 'it ends (`time`); the person allows it again'),
      row('A file that a chat reads', 'file', bytes(COMPUTER_LIMITS.readBytes), 'the agent is told'),
      row('A file that a chat writes', 'file', bytes(COMPUTER_LIMITS.writeBytes), 'the agent is told'),
      row('How long a question waits at the computer', 'question', duration(COMPUTER_LIMITS.askSeconds), 'it counts as a No'),
      row('How long a command runs', 'command', duration(COMPUTER_LIMITS.runSeconds), 'it is ended, and the chat is told what it said until then'),
    ],
  }
}

/** EVR-4: talking with the agent. */
function talkArea(): LimitArea {
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'EVR-4' })
  return {
    title: 'Talking with the agent',
    intro: 'A talk of a person with the agent ([talk-with-the-agent.md](talk-with-the-agent.md)). The minutes are counted in the database, so together over all copies of platform-api.',
    limits: [
      row('Minutes of talking', 'person and organisation', `${num(TALK_LIMITS.minutesPerDay)}; an Owner or Admin chooses 1 to ${num(TALK_LIMITS.minutesMax)}, or no limit`, 'the talk ends and says so (`limit`)', 'a day (UTC)'),
      row('Talks at once', 'person and organisation', '1', 'the one that begins takes the place of the other (`elsewhere`)', 'at once'),
      row('What one turn says', 'turn', `${num(TALK_LIMITS.message)} characters`, '400 `validation_failed`'),
      row('One sentence for the voice', 'sentence', `${num(TALK_LIMITS.sentence)} characters`, '400 `validation_failed`'),
      row('Things that one answer proposes', 'turn', num(TALK_LIMITS.deeds), 'the others are left out'),
      row('How long the use of a day is kept', 'person and organisation', `${num(TALK_DAYS_KEPT)} days`, 'it is deleted'),
    ],
  }
}

/** CLI-5: a chat that goes from a computer into a workspace. */
function chatMovesArea(): LimitArea {
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'CLI-5' })
  return {
    title: 'Chats that move',
    intro: 'A chat that a person sends from their computer into a workspace ([move-a-chat.md](move-a-chat.md)). Counted together over all copies of platform-api.',
    limits: [
      row('One move', 'move', bytes(CHAT_MOVE_LIMITS.bytes), 'the desktop app says it before sending; 400 `validation_failed`'),
      row('Moves that are under way', 'person', num(CHAT_MOVE_LIMITS.underWay), '429 `rate_limited` (`details.reason`: `too_many_under_way`)', 'at once'),
      row('Moves that begin', 'person and organisation', num(CHAT_MOVE_LIMITS.hourly), '429 `rate_limited` (`details.reason`: `hourly`)', duration(3600)),
      row('One part of a move', 'part', bytes(CHAT_MOVE_LIMITS.partBytes), '400 `bad_request` (`details.reason`: `part_size`)'),
      row('How long what was sent is kept', 'move', duration(MOVE_LIFETIME_MS / 1000), 'the move ends (`expired`) and what was sent is deleted'),
      row('Folders of a chat, and commits asked for in each', 'request', `${num(CHAT_MOVE_LIMITS.folders)} and ${num(CHAT_MOVE_LIMITS.commits)}`, '400 `validation_failed`'),
    ],
  }
}

/** CLI-8: one list of the chats and threads of a person. */
function allWorkArea(): LimitArea {
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'CLI-8' })
  return {
    title: 'The list of all work',
    intro: 'What the chats and threads of every workspace are now, in one list ([all-work.md](all-work.md)).',
    limits: [
      row('Chats and threads that the list knows', 'workspace, and computer', num(ALL_WORK_LIMITS.entries), 'what waits and works is kept, then what changed last; the others are in their workspace'),
      row('Entries in one answer', 'organisation', num(ALL_WORK_LIMITS.listed), '`hasMore`; the search finds the others'),
      row('What a search finds', 'organisation', num(ALL_WORK_LIMITS.found), '`hasMore`'),
      row('An answer in words', 'answer', `${num(ALL_WORK_LIMITS.answer)} characters`, '400 `validation_failed`'),
      row('A question that is answered in the list', 'entry', `${num(ALL_WORK_LIMITS.question)} characters and ${num(ALL_WORK_LIMITS.choices)} suggested answers`, 'the chat is opened to answer it'),
      row('The last words of a chat', 'entry', `${num(ALL_WORK_LIMITS.result)} characters, for ${num(ALL_WORK_WORDS_DAYS)} days after its last change`, 'the rest is in the chat'),
    ],
  }
}

/** SHW-4: one chat of a workspace, shared with people of the organisation. */
function sharedChatsArea(): LimitArea {
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'SHW-4' })
  const L = SHARED_CHAT_LIMITS
  return {
    title: 'Shared chats',
    intro: 'One chat of a workspace, shared with people of the organisation ([share-a-chat.md](share-a-chat.md)).',
    limits: [
      row('People and groups that a chat is shared with', 'chat', num(L.people), '422 `limit_reached`'),
      row('People and groups that one search shows', 'request', num(L.found), 'the panel says that there are more; type more of the name'),
      row('Chats that are shared at the same time', 'workspace', num(L.perWorkspace), '422 `limit_reached`'),
      row('How far away the day may be on which it ends', 'person or group', `${num(L.days)} days`, '400 `validation_failed`; without a day it does not end by itself'),
      row('Messages and steps in the copy', 'chat', num(L.entries), 'the first ones are left out, and the page says so'),
      row('A message, or what a step returned', 'message', `${num(L.text)} characters`, 'the rest is left out, and the page says so'),
      row('Files that the copy shows', 'chat', `${num(L.files)}, at most ${num(L.filesPerEntry)} for each message and ${bytes(L.fileBytes)} each`, 'the page names the file and says why it is not there'),
      row('What a reader writes', 'message', `${num(L.message)} characters`, '400 `validation_failed`'),
      row('Messages that wait for a workspace that sleeps', 'chat', num(L.waiting), '422 `limit_reached`'),
      row('Messages and steps in one answer', 'request', num(L.page), 'the page asks for older ones when somebody goes up'),
      row('How long a page waits for the next change', 'request', `${num(L.waitSeconds)} seconds`, 'an answer without a change; the page asks again'),
      row('Steps that somebody leaves out, or lets through, one by one', 'chat', `${num(L.chosen)} of each`, '400 `validation_failed`'),
    ],
  }
}

function storageArea(c: PlatformConfig): LimitArea {
  return {
    title: 'Storage',
    intro: 'Objects in the buckets (PLT-17; [object-storage.md](object-storage.md)).',
    limits: [
      { what: 'Bytes stored (`storage.bytes.max`)', key: 'organisation', limit: withVariable(bytes(c.storage.defaultBytesMax), 'PLATFORM_DEFAULT_STORAGE_BYTES_MAX'), window: '—', over: '402 `quota_exceeded` (`details.limitKey`: `storage.bytes.max`)', owner: 'PLT-17, PLT-11', variables: ['PLATFORM_DEFAULT_STORAGE_BYTES_MAX'] },
      ...Object.entries(OBJECT_CLASSES).map(([name, spec]) => ({
        what: `One object of class ${code(name)}${spec.developmentOnly ? ' (development and test only)' : ''}`,
        key: 'object',
        limit: `${bytes(spec.maxBytes)}, kept ${spec.retentionDays === null ? 'until deleted' : duration(spec.retentionDays * 86_400)}`,
        window: '—',
        over: '413 `payload_too_large`',
        owner: spec.owner,
      })),
    ],
  }
}

function notificationArea(c: PlatformConfig): LimitArea {
  return {
    title: 'Notifications and email',
    intro: 'PLT-12.',
    limits: [
      { what: 'Emails sent', key: 'environment', limit: withVariable(num(c.email.maxPerMinute), 'PLATFORM_EMAIL_MAX_PER_MINUTE'), window: '1 min', over: 'the rest wait for the next minute', owner: 'PLT-12', variables: ['PLATFORM_EMAIL_MAX_PER_MINUTE'] },
      { what: 'Emails to one person, without the mandatory ones', key: 'person', limit: withVariable(num(c.email.maxPerPersonHour), 'PLATFORM_EMAIL_MAX_PER_PERSON_HOUR'), window: '1 h', over: 'the rest wait for a digest', owner: 'PLT-12', variables: ['PLATFORM_EMAIL_MAX_PER_PERSON_HOUR'] },
      { what: 'Open notification streams', key: 'person', limit: num(STREAMS_PER_USER), window: 'at once', over: '429 `rate_limited`', owner: 'PLT-12' },
      { what: 'Open notification streams', key: 'platform-api instance', limit: withVariable(num(c.notifications.sseMax), 'PLATFORM_SSE_MAX'), window: 'at once', over: '503 `unavailable`', owner: 'PLT-12', variables: ['PLATFORM_SSE_MAX'] },
    ],
  }
}

function specsArea(c: PlatformConfig): LimitArea {
  const s = c.specs
  const k = c.specsCollab
  const reached = (limit: string) => `422 \`limit_reached\` (\`details.limit\`: ${code(limit)})`
  const row = (what: string, key: string, value: string, variable: string, limit: string): Limit => ({ what, key, limit: withVariable(value, variable), window: '—', over: reached(limit), owner: 'SPC-01', variables: [variable] })
  const collab = (what: string, key: string, value: string, variable: string, window: string, over: string): Limit => ({ what, key, limit: withVariable(value, variable), window, over, owner: 'SPC-02', variables: [variable] })
  return {
    title: 'Specs',
    intro:
      'SPC-01, and co-editing (SPC-02: the collaboration socket, which opens with a single-use ticket of ' +
      '`specs.collab.ticket`), suggestions (SPC-04), agent jobs (SAG-01), cloud runs of work items (HND-02) and knowledge files (SAG-02); later SPC ' +
      'and SAG issues add theirs (see the last table).',
    limits: [
      row('Projects not archived', 'organisation', num(s.maxProjectsPerOrg), 'SPECS_MAX_PROJECTS_PER_ORG', 'projects_per_org'),
      row('Members', 'project', num(s.maxMembersPerProject), 'SPECS_MAX_MEMBERS_PER_PROJECT', 'members_per_project'),
      row('Specs not deleted', 'project', num(s.maxSpecsPerProject), 'SPECS_MAX_SPECS_PER_PROJECT', 'specs_per_project'),
      row('Documents', 'project', num(s.maxDocumentsPerProject), 'SPECS_MAX_DOCUMENTS_PER_PROJECT', 'documents_per_project'),
      row('The Markdown of one document', 'document', bytes(s.maxDocumentBytes), 'SPECS_MAX_DOCUMENT_BYTES', 'document_bytes'),
      row('A spec title', 'spec', `${num(s.maxTitleChars)} characters`, 'SPECS_MAX_TITLE_CHARS', 'title_chars'),
      { what: 'Suggestions waiting for a decision', key: 'document', limit: withVariable(num(s.maxPendingSuggestions), 'SPECS_MAX_PENDING_SUGGESTIONS'), window: '—', over: reached('pending_suggestions'), owner: 'SPC-04', variables: ['SPECS_MAX_PENDING_SUGGESTIONS'] },
      { what: 'Suggestions created by one API token or MCP client', key: 'token or MCP client', limit: num(SUGGESTION_LIMITS.programPerMinute), window: '1 min', over: '429 `rate_limited` with `Retry-After`', owner: 'SPC-04' },
      {
        what: 'Suggestions from one agent run, automation, MCP client or API token',
        key: 'source and document',
        limit: num(SUGGESTION_LIMITS.perSourceHourly),
        window: '1 h',
        over: '429 `suggestions_paused` with `Retry-After` until the oldest is an hour old; the people who may decide are told once',
        owner: 'SPC-04',
      },
      { what: 'Suggestions decided at once', key: 'request', limit: num(SUGGESTION_LIMITS.bulkMax), window: '—', over: '400 `validation_failed`', owner: 'SPC-04' },
      { what: 'Sources of the requirements of one document, waiting ones too', key: 'document', limit: num(REQUIREMENT_SOURCE_LIMITS.perDocument), window: '—', over: reached('requirement_sources'), owner: 'TRC-1' },
      { what: 'Sources of one criterion, requirement or heading', key: 'place', limit: num(REQUIREMENT_SOURCE_LIMITS.perAnchor), window: '—', over: reached('requirement_sources'), owner: 'TRC-1' },
      { what: 'The words one source quotes', key: 'source', limit: `${num(REQUIREMENT_SOURCE_LIMITS.quoteChars)} characters`, window: '—', over: '422 `source_refused` (`details.problem`: `quote_too_long`)', owner: 'TRC-1' },
      { what: 'Lines of code one source names, and their characters', key: 'source', limit: `${num(REQUIREMENT_SOURCE_LIMITS.codeLines)}; ${num(REQUIREMENT_SOURCE_LIMITS.codeChars)}`, window: '—', over: '422 `source_refused` (`details.problem`: `too_many_lines`, `lines_too_long`)', owner: 'RUL-1' },
      { what: 'A file whose lines are compared with a source', key: 'file', limit: bytes(CODE_FILE_MAX_BYTES), window: '—', over: '422 `source_refused` (`details.problem`: `file_too_large`)', owner: 'RUL-1' },
      { what: "Reading files of a repository while a source's lines are compared", key: 'request or call', limit: duration(CODE_CHECK_BUDGET_MS / 1000), window: '—', over: 'the rest are stored as not checked yet, and compared later', owner: 'RUL-1' },
      { what: 'Comparing lines again while the repository does not answer', key: 'suggestion or document', limit: `${num(EVIDENCE_CHECK_MAX_ATTEMPTS)} tries`, window: '—', over: 'they stay not checked yet', owner: 'RUL-1' },
      { what: 'Sentences of a knowledge file in one answer of **Add source**', key: 'request', limit: num(KNOWLEDGE_QUOTES_MAX), window: '—', over: 'the first are answered, with `more`', owner: 'TRC-1' },
      { what: '**Why?** of one rule while nothing of it changed', key: 'rule', limit: 'one job', window: `${WHY_FRESH_MS / 3_600_000} hours`, over: 'the stored answer', owner: 'DBR-3' },
      { what: 'Places of code that **Why?** follows; commits of these it reads', key: 'question', limit: `${num(RULE_WHY_LIMITS.pieces)}; the ${num(RULE_WHY_LIMITS.newest)} newest and ${num(RULE_WHY_LIMITS.oldest)} oldest`, window: '—', over: 'the rest is not read', owner: 'DBR-3' },
      { what: 'Tickets **Why?** looks up; comments it reads of a pull request', key: 'question', limit: `${num(CHANGE_REASON_LIMITS.tickets)}; ${num(CHANGE_COMMENTS_MAX)}`, window: '—', over: 'the rest is not read; a ticket is shown by its key', owner: 'DBR-3' },
      { what: 'Asking the Git host for **Why?**', key: 'question', limit: `${num(RULE_WHY_LIMITS.callsAtOnce)} calls at once`, window: `${num(RULE_WHY_LIMITS.hostMs / 1000)} s in all`, over: 'the answer says that something may be missing', owner: 'DBR-3' },
      { what: 'Rules sent to one person that wait for their answer, in all projects', key: 'person and organisation', limit: num(RULE_CHECK_LIMITS.waitingPerPerson), window: '—', over: `${reached('rule_checks_waiting')}, with who has how many (\`details.people\`); nothing of the send is stored`, owner: 'RUL-3' },
      { what: 'Rules sent at once', key: 'request', limit: num(RULE_CHECK_LIMITS.rulesPerSend), window: '—', over: reached('rule_checks_send'), owner: 'RUL-3' },
      { what: 'Features one send names, and the people each goes to', key: 'request', limit: `${num(RULE_CHECK_LIMITS.areasPerSend)}; ${num(RULE_CHECK_LIMITS.peoplePerArea)}`, window: '—', over: '400 `validation_failed`', owner: 'RUL-3' },
      { what: 'Reminders of rules that wait', key: 'person and project', limit: `${num(RULE_CHECK_LIMITS.remindAfterDays.length)}, after ${RULE_CHECK_LIMITS.remindAfterDays.join(' and ')} working days`, window: '—', over: 'no more is sent', owner: 'RUL-3' },
      { what: 'Rules drawn for a sample of an old system; people who grade one', key: 'sample', limit: `${num(RULE_SAMPLE_LIMITS.drawn)}; ${num(RULE_SAMPLE_LIMITS.people)}`, window: '—', over: 'a sample never asks for more rules; 400 `validation_failed` for more people', owner: 'OLD-5' },
      { what: 'A drawn rule that is kept for the person who has it before them', key: 'person and sample', limit: 'one rule', window: `${num(RULE_SAMPLE_LIMITS.heldMinutes)} minutes`, over: 'somebody else gets it; the answer of the first person still counts as a second one', owner: 'OLD-5' },
      { what: 'A table with verdicts of experts that somebody brings back; its rows with something in them', key: 'request', limit: `${bytes(RULE_SAMPLE_FILE_LIMITS.fileBytes)}; ${num(RULE_SAMPLE_FILE_LIMITS.rows)}`, window: '—', over: 'refused, with what to do (`details.reason`)', owner: 'EAS-6' },
      { what: 'Tables with verdicts that one sample keeps', key: 'sample', limit: num(RULE_SAMPLE_FILE_LIMITS.files), window: '—', over: '409 `conflict` with `details.reason` `file_many`', owner: 'EAS-6' },
      { what: 'Characters of a meeting that are read at once for what was decided', key: 'agent job', limit: num(MEETING_POINTS.partChars), window: '—', over: 'the next part is a job of its own', owner: 'KNW-4' },
      { what: 'Parts of a meeting that are read', key: 'file and project', limit: num(MEETING_POINTS.parts), window: '—', over: 'the rest is not read, and the panel says so', owner: 'KNW-4' },
      { what: 'Decisions, things to do and what was only talked about of a meeting', key: 'file and project', limit: `${num(MEETING_LIMITS.points)}, ${num(MEETING_POINTS.points)} of one part`, window: '—', over: 'the rest is left out, and the panel says how many', owner: 'KNW-4' },
      { what: 'Decisions of a meeting that are suggested at once', key: 'request', limit: num(MEETING_LIMITS.suggest), window: '—', over: '400 `validation_failed`', owner: 'KNW-4' },
      { what: 'Decisions of a meeting whose cases an agent goes through at once', key: 'agent job', limit: num(MEETING_CASES.decisions), window: '—', over: 'the others are a job of their own', owner: 'SOU-4' },
      { what: 'Criteria that one decision needs besides; questions that it leaves open; possible answers to one', key: 'decision', limit: `${num(MEETING_CASES.criteria)}; ${num(MEETING_CASES.questions)}; ${num(MEETING_CASES.answers)}`, window: '—', over: 'the rest is left out', owner: 'SOU-4' },
      { what: 'Questions of a meeting that go into one draft for people', key: 'request', limit: num(MEETING_LIMITS.ask), window: '—', over: '400 `validation_failed`', owner: 'SOU-4' },
      { what: 'Words changed at once; what a person says about how rules are written', key: 'request', limit: `${num(WORD_CHANGE_LIMITS.words)}; ${num(WORD_CHANGE_LIMITS.writingChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'OLD-6' },
      { what: 'Changes of words under way; changes of a project that are kept', key: 'project', limit: `1; ${num(WORD_CHANGE_LIMITS.changes)}`, window: '—', over: '409 `conflict` (`details.reason`: `other_change`); the oldest that are over go', owner: 'OLD-6' },
      { what: 'Rules in one publishing of an old system; areas that it names', key: 'request', limit: `${num(OLD_SYSTEM_FILE_LIMITS.rules)}; ${num(OLD_SYSTEM_FILE_LIMITS.areas)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `old_system_file_rules`); 400 `validation_failed`', owner: 'OLD-7' },
      { what: 'Publishings of an old system that are kept; their files', key: 'system', limit: `${num(OLD_SYSTEM_FILE_LIMITS.publications)}; ${num(OLD_SYSTEM_FILE_LIMITS.keptDays)} days`, window: '—', over: 'the oldest goes; the files are deleted (`specs.old_system_files.sweep`)', owner: 'OLD-7' },
      { what: 'Making the files of an old system', key: 'publishing', limit: `${duration(MAKER_LIMITS.old_system.timeoutMs / 1000)} and ${num(MAKER_LIMITS.old_system.maxRssMb)} MB of memory, and for each ${num(OLD_SYSTEM_PDF_RULES)} rules of its PDF as for any PDF, in processes of their own, one publishing at a time`, window: '—', over: 'it fails with `too_large`', owner: 'OLD-7' },
      { what: 'The trial of a change of words, before anybody names an amount', key: 'change', limit: `${num(WORD_CHANGE_LIMITS.trial)} texts, US$${num(WORD_CHANGE_LIMITS.trialUsd)}`, window: '—', over: 'the change makes a break (`budget`)', owner: 'OLD-6' },
      { what: 'Questions an interview is sent with', key: 'interview', limit: `${num(EXPERT_INTERVIEW_LIMITS.questions)} and the last one, “What did we not ask?”`, window: '—', over: '400 `validation_failed`; the agent asks no more', owner: 'RUL-5' },
      { what: 'Further questions about an answer', key: 'answer', limit: num(1), window: '—', over: 'none is asked', owner: 'RUL-5' },
      { what: 'Questions of an interview with those that were added since', key: 'interview', limit: num(EXPERT_INTERVIEW_LIMITS.questionsInAll), window: '—', over: `${reached('expert_questions')} for one that is passed on; no further question is asked`, owner: 'RUL-5' },
      { what: "Characters of an answer to an expert's question", key: 'answer', limit: num(EXPERT_INTERVIEW_LIMITS.answerChars), window: '—', over: '400 `validation_failed`', owner: 'RUL-5' },
      { what: 'Interviews', key: 'project', limit: num(EXPERT_INTERVIEW_LIMITS.perProject), window: '—', over: reached('expert_interviews'), owner: 'RUL-5' },
      { what: 'Interviews of one person that did not end', key: 'person and project', limit: num(1), window: '—', over: '409 `conflict` (`details.reason`: `open_interview`)', owner: 'RUL-5' },
      { what: 'Open points, decided and dismissed ones too', key: 'project', limit: num(OPEN_POINT_LIMITS.perProject), window: '—', over: reached('open_points'), owner: 'REG-1' },
      { what: 'Open points an agent proposed that wait for a person', key: 'project', limit: num(OPEN_POINT_LIMITS.proposedPerProject), window: '—', over: reached('open_points_proposed'), owner: 'REG-1' },
      { what: 'Sides of an open point', key: 'point', limit: `${num(OPEN_POINT_LIMITS.sidesMin)} to ${num(OPEN_POINT_LIMITS.sidesMax)}`, window: '—', over: '400 `validation_failed`', owner: 'REG-1' },
      { what: 'What an assumption says: what the team goes on with, how to check it, what changes when it is wrong', key: 'text', limit: `${num(OPEN_POINT_LIMITS.assumptionChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'REG-4' },
      { what: 'Questions of a chat kept as assumptions', key: 'press', limit: num(OPEN_POINT_LIMITS.keptQuestions), window: '—', over: 'the rest with another press', owner: 'REG-4' },
      { what: 'Requirements, designs and work items listed of those that rest on an assumption', key: 'point, each', limit: num(OPEN_POINT_LIMITS.restsOnIt), window: '—', over: 'the rest is not listed', owner: 'REG-4' },
      { what: 'Files or places in files of an oddity', key: 'point', limit: num(OPEN_POINT_LIMITS.codePlaces), window: '—', over: '400 `validation_failed`', owner: 'IMP-7' },
      { what: 'Who relies on what looks wrong', key: 'text', limit: `${num(OPEN_POINT_LIMITS.reliedOnByChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'IMP-7' },
      { what: 'Oddities without a decision that the list of all open points leaves out', key: 'point', limit: `${num(OPEN_POINT_LIMITS.oddityDays)} days`, window: 'since it was added', over: 'it is in the list', owner: 'IMP-7' },
      { what: 'Specs, documents and places an open point concerns', key: 'point', limit: num(OPEN_POINT_LIMITS.links), window: '—', over: reached('open_point_links'), owner: 'REG-1' },
      { what: 'Lines of the history of an open point, comments among them', key: 'point', limit: num(OPEN_POINT_LIMITS.events), window: '—', over: reached('open_point_history'), owner: 'REG-1' },
      { what: 'Change requests, decided ones too', key: 'project', limit: num(CHANGE_REQUEST_LIMITS.perProject), window: '—', over: reached('change_requests'), owner: 'SCP-3' },
      { what: 'Places, and suggestions, one change request names', key: 'request', limit: `${num(CHANGE_REQUEST_LIMITS.places)}; ${num(CHANGE_REQUEST_LIMITS.suggestions)}`, window: '—', over: '400 `validation_failed`', owner: 'SCP-3' },
      { what: 'Entries of each kind the effect of a change request names', key: 'request', limit: num(CHANGE_REQUEST_LIMITS.effectEntries), window: '—', over: 'the rest are counted, not named', owner: 'SCP-3' },
      { what: 'Open points in one answer', key: 'request', limit: num(OPEN_POINT_LIMITS.page), window: '—', over: '400 `validation_failed`', owner: 'REG-1' },
      { what: 'Product and steering documents not deleted', key: 'project', limit: num(MAX_PROJECT_DOCS_PER_PROJECT), window: '—', over: reached('project_documents_per_project'), owner: 'SPC-08' },
      { what: 'System design documents not deleted', key: 'project', limit: num(MAX_DESIGN_DOCS_PER_PROJECT), window: '—', over: reached('design_documents_per_project'), owner: 'SPC-09' },
      { what: 'Rehearsals of a spec that moves data', key: 'spec', limit: num(REHEARSAL_LIMITS.perSpec), window: '—', over: reached('rehearsals_per_spec'), owner: 'RPL-2' },
      {
        what: 'One rehearsal: its checks with values, its rules with a count, and its values as CSV',
        key: 'rehearsal',
        limit: `${num(REHEARSAL_LIMITS.checks)} checks; ${num(REHEARSAL_LIMITS.checks)} rules; ${num(REHEARSAL_LIMITS.csvChars)} characters`,
        window: '—',
        over: '400 `validation_failed`',
        owner: 'RPL-2',
      },
      { what: 'People one document is shared with', key: 'document', limit: num(SPECS_SHARE_LIMITS.perDocument), window: '—', over: reached('shares_per_document'), owner: 'EDT-7' },
      { what: 'Guests and open invitations of one document or spec', key: 'document or spec', limit: num(GUEST_LIMITS.perTarget), window: '—', over: reached('guests_per_document'), owner: 'SGN-2' },
      { what: 'Guests and open invitations with a role on one whole project', key: 'project', limit: num(GUEST_LIMITS.perProject), window: '—', over: reached('guests_per_project'), owner: 'SGN-10' },
      { what: 'Documents one invitation of a guest names', key: 'request', limit: num(GUEST_LIMITS.documentsPerInvitation), window: '—', over: '400 `validation_failed`', owner: 'SGN-2' },
      { what: "The last day of a guest's access", key: 'access', limit: `${num(GUEST_LIMITS.maxDays)} days away (${num(GUEST_LIMITS.defaultDays)} when nobody says otherwise)`, window: '—', over: '400 `validation_failed`', owner: 'SGN-2' },
      { what: 'The last day of a membership', key: 'member', limit: `${num(MEMBERSHIP_DAYS_MAX)} days away`, window: '—', over: '400 `validation_failed`', owner: 'SGN-10' },
      { what: 'Answers of the agent a guest asks for, where the organisation allows it', key: 'guest and organisation', limit: `${num(GUEST_LIMITS.agentAnswers)} (a setting, at most ${num(GUEST_LIMITS.agentAnswersMax)})`, window: 'a month (UTC)', over: '429 `rate_limited` with `Retry-After` (`details.reason`: `guest_month`)', owner: 'SGN-10' },
      { what: 'Months between two reviews of the guests of a project, and days to answer', key: 'organisation', limit: `${num(GUEST_LIMITS.reviewMonths)} (a setting: 0 to ${num(GUEST_LIMITS.reviewMonthsMax)}, 0 for none); ${num(GUEST_LIMITS.reviewDays)}`, window: '—', over: 'the access is paused until somebody confirms it', owner: 'SGN-10' },
      { what: 'Mail domains guests may come from', key: 'organisation', limit: num(GUEST_LIMITS.domains), window: '—', over: '400 `validation_failed`', owner: 'SGN-2' },
      { what: 'Invitations of guests, made or sent again', key: 'organisation', limit: `${num(GUEST_INVITATIONS_PER_ORG_HOUR)} an hour, ${num(GUEST_INVITATIONS_PER_ORG_DAY)} a day`, window: '1 h, 1 day', over: '429 `rate_limited` with `Retry-After`', owner: 'SGN-2' },
      { what: 'Feature documents not deleted', key: 'project', limit: num(MAX_FEATURES_PER_PROJECT), window: '—', over: reached('features_per_project'), owner: 'DOC-1' },
      { what: 'Feature documents deleted at once, after they were taken into a second project', key: 'request', limit: num(ROOM_LIMITS.deletedAtOnce), window: '—', over: '400 `validation_failed`', owner: 'BIG-1' },
      { what: 'Features one spec changes', key: 'spec', limit: num(MAX_FEATURES_PER_SPEC), window: '—', over: reached('features_per_spec'), owner: 'DOC-1' },
      { what: 'People with a role on a part of a project', key: 'project', limit: num(SPECS_AREA_LIMITS.membersPerProject), window: '—', over: reached('area_members_per_project'), owner: 'SGN-7' },
      { what: 'Features of the part one person has a role on', key: 'person and project', limit: num(SPECS_AREA_LIMITS.areasPerMember), window: '—', over: '400 `validation_failed`', owner: 'SGN-7' },
      { what: 'Documents asked about at once: who gains and who loses', key: 'request', limit: num(SPECS_AREA_LIMITS.documentsPerQuestion), window: '—', over: '400 `validation_failed`', owner: 'SGN-7' },
      { what: 'Names of each kind in "What can this person see?"', key: 'answer', limit: num(SPECS_AREA_LIMITS.namedPerKind), window: '—', over: 'the numbers count all of them', owner: 'SGN-7' },
      { what: 'Programmes not archived', key: 'organisation', limit: num(PROGRAMME_LIMITS.perOrg), window: '—', over: reached('programmes_per_org'), owner: 'SGN-4' },
      { what: 'Projects of a programme', key: 'programme', limit: num(PROGRAMME_LIMITS.projects), window: '—', over: reached('projects_per_programme'), owner: 'SGN-4' },
      { what: 'Releases of a programme, planned and frozen', key: 'programme', limit: num(PROGRAMME_RELEASE_LIMITS.perProgramme), window: '—', over: reached('programme_releases_per_programme'), owner: 'SGN-4' },
      { what: 'The page about the week of a programme', key: 'page', limit: `${num(PROGRAMME_RELEASE_LIMITS.weekChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'SGN-4' },
      { what: 'Deputies set, current and coming ones', key: 'person', limit: num(DEPUTY_LIMITS.perPerson), window: '—', over: reached('deputies_per_person'), owner: 'SGN-8' },
      { what: 'Projects one deputy is set for by name', key: 'deputy', limit: num(DEPUTY_LIMITS.projects), window: '—', over: '400 `validation_failed`', owner: 'SGN-8' },
      { what: 'Days somebody stands in', key: 'deputy', limit: `${num(DEPUTY_LIMITS.days)} days, from at most ${num(DEPUTY_LIMITS.aheadDays)} days away`, window: '—', over: '400 `validation_failed`', owner: 'SGN-8' },
      { what: 'Entries of the history from before Nexgile, waiting ones too', key: 'document', limit: num(PAST_VERSION_LIMITS.perDocument), window: '—', over: reached('past_versions_per_document'), owner: 'JSY-5' },
      { what: 'Entries taken over or removed at once', key: 'request', limit: num(PAST_VERSION_LIMITS.perRequest), window: '—', over: '400 `validation_failed`', owner: 'JSY-5' },
      { what: 'A table of the history of many documents', key: 'file', limit: `${bytes(PAST_VERSION_LIMITS.tableBytes)}, ${num(PAST_VERSION_LIMITS.tableRows)} rows`, window: '—', over: '422 `limit_reached` (`details.limit`: `past_versions_table_bytes`, `past_versions_table_rows`)', owner: 'JSY-5' },
      { what: 'Clickable designs and slides', key: 'project', limit: num(DRAWINGS_LIMITS.perProject), window: '—', over: reached('drawings_per_project'), owner: 'KNW-5' },
      { what: 'Versions of a clickable design or of slides', key: 'drawing', limit: num(DRAWINGS_LIMITS.versions), window: '—', over: reached('drawing_versions'), owner: 'KNW-5' },
      { what: 'Page of a clickable design or of slides', key: 'version', limit: `${bytes(DRAWINGS_LIMITS.htmlBytes)}; ${num(DRAWINGS_LIMITS.slides)} slides`, window: '—', over: '400 `validation_failed` (`details.reason`: `too_large`, `too_many_slides`)', owner: 'KNW-5' },
      { what: 'Comments on a clickable design or on slides', key: 'drawing', limit: `${num(DRAWINGS_LIMITS.comments)}, each ${num(DRAWINGS_LIMITS.commentChars)} characters`, window: '—', over: reached('drawing_comments'), owner: 'KNW-5' },
      { what: 'Words of a one-page summary, as the agent proposes it', key: 'page', limit: num(ONE_PAGE_LIMITS.words), window: '—', over: 'refused (`invalid_input`) with how many are too many', owner: 'PGE-7' },
      { what: 'Different sources of a one-page summary', key: 'page', limit: `${num(ONE_PAGE_LIMITS.sources)}, ${num(ONE_PAGE_LIMITS.sourcesPerStatement)} for each statement`, window: '—', over: 'refused (`invalid_input`)', owner: 'PGE-7' },
      { what: 'Terms', key: 'project', limit: num(SPEC_TERM_LIMITS.perList), window: '—', over: reached('terms_per_project'), owner: 'DSI-4' },
      { what: 'Parity plans', key: 'project', limit: num(PARITY_LIMITS.plansPerProject), window: '—', over: reached('parity_plans_per_project'), owner: 'RPL-1' },
      { what: 'Features and rules of a parity plan', key: 'plan', limit: num(PARITY_LIMITS.itemsPerPlan), window: '—', over: 'the rest is left out, and the plan says so', owner: 'RPL-1' },
      { what: 'Plans for a switch-over', key: 'project', limit: num(CUTOVER_LIMITS.plans), window: '—', over: reached('cutover_plans'), owner: 'RPL-5' },
      { what: 'Steps of a plan for a switch-over', key: 'plan', limit: num(CUTOVER_LIMITS.steps), window: '—', over: reached('cutover_steps'), owner: 'RPL-5' },
      { what: 'Steps one step of a switch-over waits for, and conditions of a decision', key: 'step', limit: `${num(CUTOVER_LIMITS.waitsFor)} and ${num(CUTOVER_LIMITS.conditions)}`, window: '—', over: '400 `validation_failed`', owner: 'RPL-5' },
      { what: 'Rehearsals and runs of a switch-over', key: 'plan', limit: num(CUTOVER_LIMITS.runs), window: '—', over: reached('cutover_runs'), owner: 'RPL-5' },
      { what: 'Entries in the log of a run', key: 'run', limit: num(CUTOVER_LIMITS.entries), window: '—', over: '422 `limit_reached` (`details.limit` is `cutover_entries`); going back and ending the run stay possible', owner: 'RPL-5' },
      { what: 'Length of a step of a switch-over, and of its window', key: 'plan', limit: `${num(CUTOVER_LIMITS.stepMinutes / 1440)} days and ${num(CUTOVER_LIMITS.windowDays)} days`, window: '—', over: '400 `validation_failed`', owner: 'RPL-5' },
      { what: 'Long recovery runs that have not ended', key: 'project', limit: '1', window: '—', over: '409 `conflict` (`details.reason`: `recovery_active`)', owner: 'RPO-7' },
      { what: 'Areas of a long recovery run', key: 'run', limit: num(RECOVERY_LIMITS.areas), window: '—', over: `the files of any more are left out of the plan; dividing one more: ${reached('recovery_areas')}`, owner: 'RPO-7' },
      { what: 'Pages of the design that a long recovery run writes beside its features, the overview among them', key: 'run', limit: num(RUN_MAP_LIMITS.pages), window: '—', over: 'the parts of the system that come after have no page; the overview names them', owner: 'DGN-2' },
      { what: 'Features of the tree of a long recovery run; levels', key: 'run', limit: `${num(RECOVERY_TREE_LIMITS.features)}; ${num(RECOVERY_TREE_LIMITS.levels)}`, window: '—', over: '409 `conflict` (`details.reason`: `tree_too_many`, `tree_too_deep`)', owner: 'WHL-2' },
      { what: 'Changes of a tree in one request; that can be taken back', key: 'run', limit: `${num(RECOVERY_TREE_LIMITS.changes)}; ${num(RECOVERY_TREE_LIMITS.undoSteps)}`, window: '—', over: '400 `validation_failed`; older ones stay as they are', owner: 'WHL-2' },
      { what: 'Files that a place of a tree shows; the text of one', key: 'answer', limit: `${num(RECOVERY_TREE_LIMITS.placeFiles)}; ${num(RECOVERY_TREE_LIMITS.fileChars)} characters`, window: '—', over: 'the answer says how many more there are, or that the text is cut', owner: 'WHL-2' },
      { what: 'Files of an area', key: 'area', limit: `${num(RECOVERY_LIMITS.filesPerAreaMin)} to ${num(RECOVERY_LIMITS.filesPerAreaMax)} (${num(RECOVERY_LIMITS.filesPerArea)})`, window: '—', over: '400 `validation_failed`; putting two together: 409 `conflict`', owner: 'RPO-7' },
      { what: 'Size of a CODEOWNERS file that is read', key: 'repository', limit: bytes(CODE_OWNERS_LIMITS.bytes), window: '—', over: "the file is not read, and the project's settings say so", owner: 'RPO-12' },
      { what: 'Lines with a pattern in a CODEOWNERS file; of these with a wildcard that no folder limits', key: 'repository; section', limit: `${num(CODE_OWNERS_LIMITS.rules)}; ${num(CODE_OWNERS_LIMITS.wildcards)}`, window: '—', over: 'any more are left out and counted', owner: 'RPO-12' },
      { what: 'People chosen for one code owner', key: 'owner', limit: num(CODE_OWNER_LIMITS.people), window: '—', over: '400 `validation_failed`', owner: 'RPO-12' },
      { what: 'Code owners that a project lists', key: 'project', limit: num(CODE_OWNER_LIMITS.owners), window: '—', over: 'the first of the files are listed, and the page says how many there are', owner: 'RPO-12' },
      { what: 'What a long recovery run may cost', key: 'run', limit: `${num(RECOVERY_LIMITS.budgetMinUsd)} to ${num(RECOVERY_LIMITS.budgetMaxUsd)} US dollars`, window: '—', over: '400 `validation_failed`', owner: 'RPO-7' },
      { what: 'Differences in one compared run of a parity plan', key: 'run', limit: num(PARITY_RUN_LIMITS.rows), window: '—', over: '400 `validation_failed`, `too_many_rows`', owner: 'RPL-6' },
      { what: 'Fields that one compared run names', key: 'run', limit: num(PARITY_RUN_LIMITS.fields), window: '—', over: '400 `validation_failed`, `too_many_fields`', owner: 'RPL-6' },
      { what: 'Differences of a compared run', key: 'run', limit: `${num(PARITY_RUN_LIMITS.keepDays)} days`, window: '—', over: 'deleted (`specs.parity_runs.sweep`); the numbers of the run stay', owner: 'RPL-6' },
      { what: 'Expected differences of a parity plan', key: 'plan', limit: num(PARITY_RUN_LIMITS.rules), window: '—', over: reached('parity_run_rules'), owner: 'RPL-6' },
      { what: 'Kinds of differences one parity plan keeps', key: 'plan', limit: num(PARITY_RUN_LIMITS.groups), window: '—', over: 'new ones go by their kind (more, less, to zero) and not by their values', owner: 'RPL-6' },
      { what: 'Documents of one area of a long recovery run that its page lists', key: 'area', limit: num(RECOVERY_LIMITS.areaDocuments), window: '—', over: 'the first are listed; the others are in the chat of the area', owner: 'RPO-7' },
      { what: 'Points of the list for closing an old system', key: 'parity plan', limit: num(CLOSING_LIMITS.points), window: '—', over: reached('closing_points'), owner: 'RPL-9' },
      { what: 'Later dates of a closed system', key: 'parity plan', limit: num(CLOSING_LIMITS.dates), window: '—', over: reached('closing_dates'), owner: 'RPL-9' },
      { what: 'Points the agent proposes for closing an old system, and the passages of each', key: 'call', limit: `${num(CLOSING_LIMITS.proposedPoints)} and ${num(CLOSING_LIMITS.sources)}`, window: '—', over: 'refused (`invalid_input`)', owner: 'RPL-9' },
      { what: 'Reminders of a later date that nobody ticked', key: 'date', limit: 'one', window: `${num(CLOSING_LIMITS.remindEveryDays)} days`, over: 'the next one comes after that', owner: 'RPL-9' },
      { what: 'How far away the day is on which a feature is retired', key: 'plan', limit: `${num(RETIREMENT_LIMITS.years)} years`, window: '—', over: '400 `validation_failed`', owner: 'IMP-11' },
      { what: 'Open specs, places in the code and test cases that the page of a feature lists before it is retired', key: 'feature', limit: `${num(RETIREMENT_LIMITS.specsShown)}, ${num(RETIREMENT_LIMITS.codeShown)} and ${num(RETIREMENT_LIMITS.casesShown)}`, window: '—', over: 'the first are listed, and the page says how many there are', owner: 'IMP-11' },
      { what: 'Retired features that the feature tree lists', key: 'project', limit: num(RETIREMENT_LIMITS.listed), window: '—', over: 'the ones retired last are listed; the others keep their pages', owner: 'IMP-11' },
      { what: 'Projects in the results of an organisation', key: 'organisation and person', limit: num(RESULT_LIMITS.projects), window: '—', over: 'the first by name are listed, and the page says how many more there are; the six numbers are over all of them', owner: 'SHL-5' },
      { what: 'How far back the results go', key: 'period', limit: `${num(RESULT_LIMITS.yearsBack)} years`, window: '—', over: '400 `validation_failed`', owner: 'SHL-5' },
      { what: 'Looks at what changed since the rules were read, at work', key: 'project', limit: '1', window: '—', over: '409 `conflict` (`details.reason`: `recheck_active`)', owner: 'RUL-7' },
      { what: 'Changed files of one feature that are compared', key: 'feature document', limit: num(RECHECK_LIMITS.filesPerFeature), window: '—', over: 'the feature is not compared, and the page says so', owner: 'RUL-7' },
      { what: 'Changed files one look compares', key: 'look', limit: num(RECHECK_LIMITS.filesPerLook), window: '—', over: 'the features after that wait for the next look', owner: 'RUL-7' },
      { what: 'Systems of one look for the same capability, and of one comparison', key: 'look, comparison', limit: num(COMPARISON_LIMITS.systems), window: '—', over: '400 `validation_failed`; a feature of a fourth project makes a comparison of its own', owner: 'RPO-16' },
      { what: 'Features of one comparison of systems', key: 'comparison', limit: num(COMPARISON_LIMITS.features), window: '—', over: 'the next pair makes a comparison of its own', owner: 'RPO-16' },
      { what: 'Pairs of features that could be the same, the most alike first', key: 'look', limit: num(COMPARISON_LIMITS.pairs), window: '—', over: 'the others are left out', owner: 'RPO-16' },
      { what: 'Rules that one comparison of systems takes', key: 'comparison', limit: `${num(COMPARISON_LIMITS.rules)}, ${num(COMPARISON_LIMITS.ruleChars)} characters`, window: '—', over: reached('rules_per_feature_comparison'), owner: 'RPO-16' },
      { what: 'Comparisons of systems', key: 'organisation', limit: num(COMPARISON_LIMITS.perOrg), window: '—', over: reached('feature_comparisons_per_org'), owner: 'RPO-16' },
      { what: 'Rules that one long run checks against the code', key: 'run', limit: num(RULES_PER_RUN), window: '—', over: 'a run that checks rules takes the first ones; the next run takes the others', owner: 'OLD-3' },
      { what: 'Times an agent writes a rule again that does not say what its code does', key: 'rule', limit: num(RULE_ROUNDS), window: '—', over: 'a person decides, with every version', owner: 'OLD-3' },
      { what: 'Rules of one agent job that checks them', key: 'job', limit: `${num(BATCH_RULES)}, of ${num(BATCH_FILES)} files`, window: '—', over: 'the next job takes the others', owner: 'OLD-3' },
      { what: 'Old systems', key: 'project', limit: num(OLD_SYSTEM_LIMITS.systems), window: '—', over: '409 `conflict` (`details.reason`: `too_many_systems`)', owner: 'OLD-1' },
      { what: 'Repositories of an old system', key: 'old system', limit: num(OLD_SYSTEM_LIMITS.repositories), window: '—', over: '400 `validation_failed`; without a choice the first ones by name are taken', owner: 'OLD-1' },
      { what: 'What the steps of an old system may cost that start by themselves', key: 'old system', limit: `the amount who allows it says, ${num(OLD_SYSTEM_LIMITS.autoMinUsd)} to ${num(OLD_SYSTEM_LIMITS.autoMaxUsd)} US dollars`, window: 'since somebody allowed it', over: 'no step starts by itself any more', owner: 'OLD-1' },
      { what: 'Sortings of code into business and technical', key: 'project', limit: num(CODE_SORT_LIMITS.sorts), window: '—', over: '409 `conflict` (`details.reason`: `too_many_sorts`)', owner: 'OLD-2' },
      { what: 'Repositories whose code is sorted together', key: 'sorting', limit: num(CODE_SORT_LIMITS.repositories), window: '—', over: '400 `validation_failed`; without a choice the first ones by name are taken', owner: 'OLD-2' },
      { what: 'Files with code that are cut into pieces', key: 'repository', limit: num(CODE_SORT_LIMITS.files), window: '—', over: 'the ones after that, by path, are not read, and the answer says so (`truncated`)', owner: 'OLD-2' },
      { what: 'What sorting code may cost', key: 'sorting', limit: `the amount who starts it says, ${num(CODE_SORT_LIMITS.budgetMinUsd)} to ${num(CODE_SORT_LIMITS.budgetMaxUsd)} US dollars`, window: '—', over: 'it pauses until somebody allows more', owner: 'OLD-2' },
      { what: 'Jobs that sort code at the same time', key: 'sorting', limit: `the agent jobs an organisation may have at once but one, at most ${num(JOBS_AT_ONCE)}`, window: '—', over: 'the next one starts when one ends', owner: 'OLD-2' },
      { what: 'Jobs that sort code and fail one after another', key: 'sorting', limit: num(CODE_SORT_LIMITS.failuresInARow), window: '—', over: 'it pauses until somebody starts it again', owner: 'OLD-2' },
      { what: 'How often an agent is asked what a piece of code is', key: 'piece and agent', limit: num(CODE_SORT_LIMITS.tries), window: '—', over: 'the third agent decides, or a person', owner: 'OLD-2' },
      { what: 'Pieces of code that a person decides about at once', key: 'request', limit: num(CODE_SORT_LIMITS.decide), window: '—', over: '400 `validation_failed`', owner: 'OLD-2' },
      { what: 'Repositories whose history is read together', key: 'project', limit: num(PAST_WORK_LIMITS.repositories), window: '—', over: 'the ones that were connected last are not read', owner: 'PAS-1' },
      { what: 'Pieces of merged work and finished tickets that are read', key: 'project', limit: num(PAST_WORK_LIMITS.works), window: '—', over: 'the oldest ones after that are not read, and the answer says so (`truncated`)', owner: 'PAS-1' },
      { what: 'Phases that the past of the code becomes', key: 'project', limit: num(PAST_WORK_LIMITS.phases), window: '—', over: 'what is newer goes to the last one', owner: 'PAS-1' },
      { what: 'What reading the history may cost', key: 'project', limit: `the amount who starts it says, ${String(PAST_WORK_LIMITS.budgetMinUsd)} to ${num(PAST_WORK_LIMITS.budgetMaxUsd)} US dollars; without one ${num(PAST_WORK_LIMITS.budgetUsd)}`, window: '—', over: 'it pauses until somebody allows more', owner: 'PAS-1' },
      { what: 'Jobs that read the history at the same time', key: 'project', limit: `the agent jobs an organisation may have at once but one, at most ${num(PAST_WORK_JOBS)}`, window: '—', over: 'the next one starts when one ends', owner: 'PAS-1' },
      { what: 'Jobs that read the history and fail one after another', key: 'project', limit: num(PAST_WORK_LIMITS.failuresInARow), window: '—', over: 'the reading pauses until somebody starts it again', owner: 'PAS-1' },
      { what: 'How often an agent is asked what a piece of work was', key: 'piece of work', limit: num(PAST_WORK_TRIES), window: '—', over: 'the item takes the words of the history as they are', owner: 'PAS-1' },
      { what: 'Phases that people may make of the past', key: 'project', limit: num(PAST_WORK_LIMITS.phasesMost), window: '—', over: reached('past_work_phases'), owner: 'PAS-2' },
      { what: 'Items from the past that one correction changes', key: 'request', limit: num(PAST_WORK_LIMITS.itemsAtOnce), window: '—', over: '400 `validation_failed`', owner: 'PAS-2' },
      { what: 'Requirements without code that are listed, and become work items, at once', key: 'request', limit: num(PAST_WORK_LIMITS.leftToBuild), window: '—', over: 'the answer says how many there are; the next request takes the others', owner: 'PAS-2' },
      { what: 'Old specs that are compared together', key: 'folder or source', limit: num(OLD_SPEC_LIMITS.files), window: '—', over: 'the ones after that, by name, are left out, and the page says how many', owner: 'RUL-9' },
      { what: 'Old specs that the agent compares in one run', key: 'run', limit: `${num(OLD_SPEC_LIMITS.filesPerRun)}; ${num(OLD_SPEC_LIMITS.charsPerRun)} characters`, window: '—', over: 'the others, and the rest of a long one, wait for the next run', owner: 'RUL-9' },
      { what: 'Folders and sources of old specs that are compared', key: 'project', limit: num(OLD_SPEC_LIMITS.plans), window: '—', over: '409 `conflict` (`details.reason`: `too_many_plans`)', owner: 'RUL-9' },
      { what: 'What the comparison of a folder or source may cost', key: 'folder or source', limit: `the amount who starts it says, ${num(OLD_SPEC_LIMITS.budgetMinUsd)} to ${num(OLD_SPEC_LIMITS.budgetMaxUsd)} US dollars`, window: '—', over: 'it pauses until somebody allows more', owner: 'RUL-9' },
      { what: 'Runs over old specs that fail one after another', key: 'folder or source', limit: num(OLD_SPEC_LIMITS.failuresInARow), window: '—', over: 'it pauses until somebody goes on with it; a file fails after as many tries of its own', owner: 'RUL-9' },
      { what: 'Forks of a product', key: 'project', limit: num(FORK_LIMITS.forks), window: '—', over: '400 `validation_failed`', owner: 'RPO-15' },
      { what: 'Newest commits in which the last one that a fork and its base have in common is looked for', key: 'repository', limit: num(FORK_LIMITS.commits), window: '—', over: 'the files are compared as they are, and the page says that nobody can tell who changed them', owner: 'RPO-15' },
      { what: 'Files of a fork that differ and whose text is compared', key: 'comparison', limit: num(FORK_LIMITS.filesPerComparison), window: '—', over: 'the features after that say that too many files are different', owner: 'RPO-15' },
      { what: 'Files that differ of one feature or folder of a fork', key: 'feature or folder', limit: num(FORK_LIMITS.filesPerItem), window: '—', over: 'it is not compared, and the page says so', owner: 'RPO-15' },
      { what: 'Folders of code that no feature describes, in the table of the forks', key: 'project', limit: num(FORK_LIMITS.areas), window: '—', over: 'the rest is in one row, "Other files"', owner: 'RPO-15' },
      { what: 'Differences that the agent names, and places in the code that a cell opens', key: 'feature or folder', limit: `${num(FORK_LIMITS.findings)} and ${num(FORK_LIMITS.places)}`, window: '—', over: 'the first are there; the page counts the other places', owner: 'RPO-15' },
      { what: 'Features and folders of forks that the agent reads at the same time', key: 'project', limit: num(FORK_LIMITS.atOnce), window: '—', over: 'the others wait', owner: 'RPO-15' },
      { what: 'Features whose changes the agent reads at the same time', key: 'project', limit: num(RECHECK_LIMITS.atOnce), window: '—', over: 'the others wait', owner: 'RUL-7' },
      { what: 'Merges of products', key: 'project', limit: num(PRODUCT_MERGE_LIMITS.perProject), window: '—', over: reached('product_merges_per_project'), owner: 'RPL-8' },
      { what: 'Old products of a merge', key: 'merge', limit: num(PRODUCT_MERGE_LIMITS.sides), window: '—', over: 'refused (400 `validation_failed`)', owner: 'RPL-8' },
      { what: 'Rows of a merge that are chosen for, and rows that become one', key: 'request', limit: `${num(PRODUCT_MERGE_LIMITS.rowsPerChange)} and ${num(PRODUCT_MERGE_LIMITS.rowsPerJoin)}`, window: '—', over: 'refused (400 `validation_failed`)', owner: 'RPL-8' },
      { what: 'Rows of a merge that the agent proposes for, and the sentences of a difference', key: 'call', limit: `${num(SPECS_MCP_LIMITS.mergeRows)} and ${num(PRODUCT_MERGE_LIMITS.differenceSentences)}`, window: '—', over: 'refused (`invalid_input`)', owner: 'RPL-8' },
      { what: 'Rules of each side that a second look compares', key: 'feature document', limit: num(COMPARED_RULES_MAX), window: '—', over: 'those after them are counted on the page', owner: 'RUL-6' },
      { what: 'Rules of a second look that one press takes over', key: 'request', limit: num(SECOND_LOOK_LIMITS.take), window: '—', over: '400 `validation_failed`', owner: 'RUL-6' },
      { what: 'Folders of a specification', key: 'project', limit: num(SPEC_CONTENTS_LIMITS.folders), window: '—', over: reached('folders_per_project'), owner: 'DOC-7' },
      { what: 'Levels of the folders of a specification', key: 'project', limit: num(SPEC_CONTENTS_LIMITS.depth), window: '—', over: '409 `tree_invalid` (`too_deep`)', owner: 'DOC-7' },
      { what: 'Folders, specs and documents that are moved at once', key: 'request', limit: num(SPEC_CONTENTS_LIMITS.entries), window: '—', over: '400 `validation_failed`', owner: 'DOC-7' },
      { what: 'Folders and new specs of a structure that is made at once', key: 'request', limit: `${num(SPEC_CONTENTS_LIMITS.arrangeFolders)} and ${num(SPEC_CONTENTS_LIMITS.arrangeSpecs)}`, window: '—', over: '400 `validation_failed`', owner: 'DOC-7' },
      { what: 'Documents whose headings are read at once, and headings of each', key: 'request', limit: `${num(SPEC_CONTENTS_LIMITS.headingDocuments)} and ${num(SPEC_CONTENTS_LIMITS.headings)}`, window: '—', over: '400 `validation_failed`; the answer counts the other headings', owner: 'DOC-7' },
      { what: 'Places of a project (countries, customers or sites)', key: 'project', limit: num(PLACE_LIMITS.places), window: '—', over: reached('places'), owner: 'RPL-7' },
      { what: 'Changes of the states in places that can be taken back', key: 'project', limit: num(PLACE_LIMITS.changes), window: '—', over: 'the oldest one is no longer kept', owner: 'RPL-7' },
      { what: 'Transition steps of a parity plan', key: 'plan', limit: num(TRANSITION_LIMITS.steps), window: '—', over: reached('transition_steps'), owner: 'RPL-3' },
      { what: 'Kinds of record of the transition steps', key: 'plan', limit: num(TRANSITION_LIMITS.records), window: '—', over: reached('transition_records'), owner: 'RPL-3' },
      { what: 'Features one transition step names', key: 'step', limit: num(TRANSITION_LIMITS.featuresPerStep), window: '—', over: reached('transition_features_per_step'), owner: 'RPL-3' },
      { what: 'Features the table of the transition steps lists', key: 'plan', limit: num(TRANSITION_LIMITS.featuresListed), window: '—', over: 'the rest is left out, and the table says so', owner: 'RPL-3' },
      { what: 'Features or rules one is paired with', key: 'item of a parity plan', limit: num(PARITY_LIMITS.pairsPerItem), window: '—', over: '400 `validation_failed`', owner: 'RPL-1' },
      { what: 'Features or rules decided on, or proposals answered, at once', key: 'request', limit: num(PARITY_LIMITS.itemsPerDecision), window: '—', over: '400 `validation_failed`', owner: 'RPL-1' },
      { what: 'Programs whose source is lost', key: 'project', limit: num(LOST_PROGRAM_LIMITS.programs), window: '—', over: reached('lost_programs'), owner: 'DBR-10' },
      { what: 'Screens of such a program', key: 'program', limit: num(LOST_PROGRAM_LIMITS.screens), window: '—', over: reached('lost_program_screens'), owner: 'DBR-10' },
      { what: 'Fields, buttons and messages of a screen', key: 'screen', limit: `${num(LOST_PROGRAM_LIMITS.fields)}, ${num(LOST_PROGRAM_LIMITS.buttons)} and ${num(LOST_PROGRAM_LIMITS.messages)}`, window: '—', over: '400 `validation_failed`', owner: 'DBR-10' },
      { what: 'Values tried on a screen', key: 'screen', limit: num(LOST_PROGRAM_LIMITS.tries), window: '—', over: reached('lost_program_tries'), owner: 'DBR-10' },
      { what: 'Pictures and recordings of a screen', key: 'screen', limit: num(ATTACHMENT_LIMITS.perProgramScreen), window: '—', over: reached('attachments_per_program_screen'), owner: 'DBR-10' },
      { what: 'Wishes, questions and entries set aside of such a program', key: 'program', limit: num(LOST_PROGRAM_LIMITS.notes), window: '—', over: reached('lost_program_notes'), owner: 'DBR-10' },
      { what: 'Sessions in which the test agent goes through such a program, at the same time', key: 'project', limit: '1', window: '—', over: '409 `conflict` with `reason: session_running`', owner: 'DBR-10' },
      { what: 'Rows of one file of measurements, and its size', key: 'file', limit: `${num(MEASUREMENT_LIMITS.rows)} and ${num(MEASUREMENT_LIMITS.bytes / 1024 / 1024)} MiB`, window: '—', over: '400 `validation_failed`, `too_many_rows`; 413 `payload_too_large`', owner: 'IMP-8' },
      { what: 'Names in one file of measurements', key: 'file', limit: num(MEASUREMENT_LIMITS.names), window: '—', over: '400 `validation_failed`, `too_many_names`', owner: 'IMP-8' },
      { what: 'Imported files of measurements', key: 'project', limit: num(MEASUREMENT_LIMITS.imports), window: '—', over: reached('measurement_imports'), owner: 'IMP-8' },
      { what: 'Targets suggested from measurements at once', key: 'request', limit: num(MEASUREMENT_LIMITS.targets), window: '—', over: '400 `validation_failed`', owner: 'IMP-8' },
      { what: 'Requirements shared with other projects, the withdrawn ones included', key: 'project', limit: num(SHARED_REQUIREMENT_LIMITS.perProject), window: '—', over: reached('shared_requirements'), owner: 'SGN-6' },
      { what: 'Characters of a shared requirement', key: 'requirement', limit: num(SHARED_REQUIREMENT_LIMITS.textChars), window: '—', over: '422 `requirement_not_shareable` (`details.problem`: `too_long`)', owner: 'SGN-6' },
      { what: 'Versions of a shared requirement', key: 'requirement', limit: num(SHARED_REQUIREMENT_LIMITS.versions), window: '—', over: reached('shared_requirement_versions'), owner: 'SGN-6' },
      { what: 'Places that use a shared requirement', key: 'requirement', limit: num(SHARED_REQUIREMENT_LIMITS.places), window: '—', over: reached('shared_requirement_places'), owner: 'SGN-6' },
      { what: 'Components of an inventory of SAP or Salesforce', key: 'project', limit: num(PLATFORM_LIMITS.objects), window: '—', over: 'the rest is left out, and the page says so', owner: 'IMP-9' },
      { what: 'Files whose text an inventory reads', key: 'repository', limit: num(PLATFORM_LIMITS.files), window: '—', over: 'the others count by their name, and the page says so', owner: 'IMP-9' },
      { what: 'Vendor upgrades', key: 'project', limit: num(PLATFORM_LIMITS.upgrades), window: '—', over: reached('platform_upgrades'), owner: 'IMP-9' },
      { what: "Files with the vendor's notes", key: 'upgrade', limit: num(PLATFORM_LIMITS.notes), window: '—', over: '400 `validation_failed`', owner: 'IMP-9' },
      { what: 'Cases, rules, features and components that a test plan lists', key: 'upgrade', limit: `${num(PLATFORM_LIMITS.planned)} each`, window: '—', over: 'the rest is counted', owner: 'IMP-9' },
      { what: 'Meanings a signature can have, and characters of one', key: 'approval policy', limit: `${num(SIGNATURE_RULE_LIMITS.meanings)} and ${num(SIGNATURE_RULE_LIMITS.meaningChars)}`, window: '—', over: '400 `validation_failed`', owner: 'SGN-11' },
      { what: 'From choosing the meaning of a signature until signing', key: 'signature', limit: `${num(SIGNATURE_LIMITS.requestMinutes)} minutes`, window: '—', over: '409 `conflict` (`details.reason`: `ended`)', owner: 'SGN-11' },
      { what: 'From signing in again until signing', key: 'signature', limit: `${num(SIGNATURE_LIMITS.confirmMinutes)} minutes, and one signature`, window: '—', over: '409 `conflict` (`details.reason`: `sign_in`)', owner: 'SGN-11' },
      { what: 'Signatures the page of a document lists', key: 'document', limit: num(SIGNATURE_LIMITS.listed), window: '—', over: 'the newest are there; the page says so', owner: 'SGN-11' },
      { what: 'Requirements a Scope board shows', key: 'spec or planned release', limit: num(SCOPE_LIMITS.requirements), window: '—', over: reached('requirements_per_scope'), owner: 'SCP-11' },
      { what: 'Goals that one requirement serves', key: 'requirement', limit: num(GOALS_LIMITS.perRequirement), window: '—', over: reached('goals_per_requirement'), owner: 'SCP-14' },
      { what: 'Requirements that one requirement needs', key: 'requirement', limit: num(SCOPE_LIMITS.needs), window: '—', over: reached('needs_per_requirement'), owner: 'SCP-11' },
      { what: "Variants of a project's text (countries, customers, editions), and the lists they are in", key: 'project', limit: `${num(SPEC_VARIANT_LIMITS.variants)} and ${num(SPEC_VARIANT_LIMITS.dimensions)}`, window: '—', over: '400 `validation_failed`', owner: 'SCP-10' },
      { what: 'Question sets', key: 'project', limit: num(QUESTION_SET_LIMITS.perProject), window: '—', over: reached('question_sets'), owner: 'SCP-6' },
      { what: 'Question sets that an agent proposed and nobody sent', key: 'project', limit: num(QUESTION_SET_LIMITS.proposed), window: '—', over: reached('question_sets_proposed'), owner: 'SCP-6' },
      { what: 'Questions of a set (of one that an agent proposes)', key: 'set', limit: `${num(QUESTION_SET_LIMITS.questions)} (${num(QUESTION_SET_LIMITS.agentQuestions)})`, window: '—', over: '400 `validation_failed`', owner: 'SCP-6' },
      { what: 'People of a set', key: 'set', limit: num(QUESTION_SET_LIMITS.people), window: '—', over: `400 \`validation_failed\`, or ${reached('question_set_people')}`, owner: 'SCP-6' },
      { what: 'Question sets sent in one step', key: 'request', limit: num(QUESTION_SET_LIMITS.sendAtOnce), window: '—', over: '400 `validation_failed`', owner: 'SCP-6' },
      { what: 'Questions whose answers are compared', key: 'project', limit: num(QUESTION_SET_LIMITS.answersListed), window: '—', over: 'those of older sets are left out, and the page says so', owner: 'SCP-6' },
      { what: 'Reminders of one person about a set', key: 'person and set', limit: '1 a day', window: '1 day', over: '409 `conflict` (`reminded_today`)', owner: 'SCP-6' },
      { what: 'Lists of demands (of tenders, contracts, regulations)', key: 'project', limit: num(DEMAND_LIMITS.listsPerProject), window: '—', over: reached('demand_lists_per_project'), owner: 'SCP-1' },
      { what: 'Demands', key: 'version of the source of a list', limit: num(DEMAND_LIMITS.perList), window: '—', over: `${reached('demands_per_list')}; a source with more places that look like one: 422 \`demands_refused\` before it is read`, owner: 'SCP-1' },
      { what: 'Knowledge files a list of demands is read from', key: 'version of its source', limit: num(DEMAND_LIMITS.filesPerList), window: '—', over: '400 `validation_failed`', owner: 'SCP-1' },
      { what: 'Demands accepted or declined at once; sections a person reads at once', key: 'request', limit: `${num(DEMAND_LIMITS.decide)}; ${num(DEMAND_LIMITS.readSections)}`, window: '—', over: '400 `validation_failed`; the answer says how many sections are left', owner: 'SCP-1' },
      { what: 'Demands changed at once; proposed requirements decided at once', key: 'request', limit: `${num(DEMAND_LIMITS.changeMany)}; ${num(DEMAND_LIMITS.decideLinks)}`, window: '—', over: '400 `validation_failed`', owner: 'SCP-1' },
      { what: 'Requirements that answer a demand, proposed ones too', key: 'demand', limit: num(DEMAND_LIMITS.linksPerDemand), window: '—', over: reached('requirements_per_demand'), owner: 'SCP-1' },
      { what: 'Proofs a person added', key: 'control and project', limit: num(CONTROL_LIMITS.proofsPerControl), window: '—', over: reached('proofs_per_control'), owner: 'SCP-7' },
      { what: 'Files of a proof that a point of closing an old system is done', key: 'point', limit: num(ATTACHMENT_LIMITS.perClosingPoint), window: '—', over: reached('attachments_per_closing_point'), owner: 'RPL-9' },
      { what: 'Files of a proof', key: 'proof', limit: num(ATTACHMENT_LIMITS.perControlProof), window: '—', over: reached('attachments_per_control_proof'), owner: 'SCP-7' },
      { what: "The organisation's lists of controls a project uses; the projects that use one", key: 'project; list', limit: `${num(CONTROL_LIMITS.usedListsPerProject)}; ${num(CONTROL_LIMITS.projectsPerList)}`, window: '—', over: `${reached('control_lists_per_project')}; ${reached('projects_per_control_list')}`, owner: 'SCP-7' },
      { what: "The customer's Excel file that is filled in with the answers", key: 'file', limit: bytes(DEMAND_LIMITS.workbookBytes), window: '—', over: '422 `demands_refused` (`details.problem`: `too_large`)', owner: 'SCP-1' },
      { what: 'Repositories of a project', key: 'project', limit: num(PROJECT_REPOSITORIES_MAX), window: '—', over: reached('repositories_per_project'), owner: 'RPO-5' },
      { what: 'Repositories a project admin chose to keep open for the agent', key: 'project', limit: num(AGENT_WORKSPACE_REPOSITORIES), window: '—', over: '409 `conflict` (`details.reason`: `five_kept_open`)', owner: 'RPO-5' },
      { what: 'Repository templates', key: 'organisation', limit: num(REPOSITORY_TEMPLATE_LIMITS.perOrg), window: '—', over: reached('repository_templates_per_org'), owner: 'SCP-9' },
      { what: 'New repositories from a template that wait to be connected', key: 'project', limit: num(REPOSITORY_TEMPLATE_LIMITS.openPerProject), window: '—', over: reached('repository_creations_per_project'), owner: 'SCP-9' },
      { what: 'Terms of the organisation, used in every project', key: 'organisation', limit: num(SPEC_TERM_LIMITS.perList), window: '—', over: reached('terms_per_org'), owner: 'DSI-4' },
      { what: 'Other words, words not to use, and phrases that are fine, each', key: 'term', limit: num(SPEC_TERM_LIMITS.words), window: '—', over: '400 `validation_failed`', owner: 'DSI-4' },
      { what: 'Agreed terms an agent job gets', key: 'job', limit: `${num(TERM_LIMITS.promptTerms)}, ${num(TERM_LIMITS.promptChars)} characters`, window: '—', over: 'the most used first; the rest are left out', owner: 'DSI-4' },
      { what: "The organisation's own entries of the quality targets", key: 'organisation', limit: num(SPEC_QUALITY_LIMITS.ownPerOrg), window: '—', over: reached('quality_entries_per_org'), owner: 'SCP-5' },
      { what: "The organisation's own topics that documents are checked against", key: 'organisation', limit: num(TOPIC_LIMITS.ownPerOrg), window: '—', over: reached('own_topics_per_org'), owner: 'SCP-12' },
      { what: 'Own cases that requirements go through', key: 'list of a project or the organisation', limit: num(REQUIREMENT_CASE_LIMITS.own), window: '—', over: reached('own_cases_per_list'), owner: 'DPH-3' },
      { what: 'Words a topic of the organisation is looked for by', key: 'topic', limit: num(TOPIC_LIMITS.words), window: '—', over: '400 `validation_failed`', owner: 'SCP-12' },
      { what: 'Blanks, and usual values with their sources, each', key: 'entry of the quality targets', limit: `${num(SPEC_QUALITY_LIMITS.blanks)}; ${num(SPEC_QUALITY_LIMITS.usual)}`, window: '—', over: '400 `validation_failed`', owner: 'SCP-5' },
      { what: 'Criteria of one spec linked to rules of its features', key: 'spec', limit: num(FEATURE_RULE_LIMITS.changesPerSpec), window: '—', over: reached('rule_changes_per_spec'), owner: 'IMP-3' },
      { what: 'Rules read from one feature document', key: 'document', limit: num(FEATURE_RULE_LIMITS.perFeature), window: '—', over: 'later lines are not rules', owner: 'IMP-3' },
      { what: 'Open specs that change the same, in one answer', key: 'spec', limit: num(OVERLAP_LIMITS.listed), window: '—', over: 'conflicts first; the rest are counted', owner: 'IMP-6' },
      { what: 'Rules, features and files named of two specs that change the same, each', key: 'pair', limit: num(OVERLAP_LIMITS.named), window: '—', over: 'the rest are counted', owner: 'IMP-6' },
      { what: 'What two authors agreed about specs that change the same', key: 'pair', limit: `${num(OVERLAP_LIMITS.howChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'IMP-6' },
      { what: 'Open urgent fixes, where the project stops new ones', key: 'project', limit: `the project's own number, 1 to ${num(URGENT_FIX_LIMITS.blockAtMax)}; off by default`, window: '—', over: reached('open_urgent_fixes'), owner: 'IMP-5' },
      { what: 'Urgent fixes in one export', key: 'quarter of a project', limit: num(URGENT_FIX_LIMITS.exportRows), window: '—', over: reached('rows_per_export'), owner: 'IMP-5' },
      { what: 'Open requests to other projects', key: 'work item', limit: num(PROJECT_REQUEST_LIMITS.openPerItem), window: '—', over: reached('open_requests_per_item'), owner: 'SGN-5' },
      { what: 'Open requests to other projects', key: 'project', limit: num(PROJECT_REQUEST_LIMITS.openPerProject), window: '—', over: reached('open_requests_per_project'), owner: 'SGN-5' },
      { what: 'Things of one kind passed on from a person', key: 'action', limit: num(HANDOVER_LIMITS.perKind), window: '—', over: 'the answer says `more: true`; the same again passes on the rest', owner: 'SGN-9' },
      { what: 'Folders counted or left out by choice', key: 'repository of a project', limit: num(CODE_RULE_LIMITS.choices), window: '—', over: reached('code_folders'), owner: 'CIX-5' },
      { what: 'Folders listed as not counted', key: 'repository of a project', limit: num(CODE_RULE_LIMITS.folders), window: '—', over: 'the ones with a choice and the most files first; the answer says so', owner: 'CIX-5' },
      { what: 'A file of source code, of a database, of page templates or of Salesforce metadata in the code index', key: 'file', limit: bytes(SOURCE_FILE_MAX_BYTES), window: '—', over: 'left out of the index and the code coverage as too large', owner: 'CIX-9' },
      { what: 'Any other file in the code index', key: 'file', limit: bytes(INDEXED_FILE_MAX_BYTES), window: '—', over: 'left out of the index and the code coverage as too large', owner: 'CIX-9' },
      { what: 'Submodules of a repository that are read or named', key: 'repository', limit: num(SUBMODULE_LIMITS.perRepository), window: '—', over: 'the rest stay empty folders and are not named', owner: 'RPO-11' },
      { what: 'Submodules inside submodules, levels', key: 'repository', limit: num(SUBMODULE_LIMITS.depth), window: '—', over: 'a deeper one is not read, and the status says so', owner: 'RPO-11' },
      { what: 'A file of Git LFS that the agent fetches (`fetch_large_file`)', key: 'file', limit: bytes(LARGE_FILE_MAX_BYTES), window: '—', over: 'the agent is told that it is too large', owner: 'RPO-11' },
      { what: 'Folders of new code listed; folders left out listed', key: 'project', limit: `${num(NEW_CODE_LIMITS.folders)}; ${num(NEW_CODE_LIMITS.folders)}`, window: '—', over: 'the ones that wait longest first, and the last left out; the answer says how many more wait', owner: 'RPO-8' },
      { what: 'Folders of new code kept', key: 'repository of a project', limit: num(FOLDERS_KEPT), window: '—', over: 'the ones with the most files stay', owner: 'RPO-8' },
      { what: 'Files named; files kept', key: 'folder of new code', limit: `${num(NEW_CODE_LIMITS.files)}; ${num(FILES_KEPT)}`, window: '—', over: 'the first by path; the rest are counted', owner: 'RPO-8' },
      { what: 'Why a folder was left out', key: 'folder of new code', limit: `${num(NEW_CODE_LIMITS.reasonChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'RPO-8' },
      { what: 'Fixes on release branches that the default branch does not have; closed ones listed', key: 'project', limit: `${num(RELEASE_FIX_LIMITS.open)}; ${num(RELEASE_FIX_LIMITS.closed)}`, window: '—', over: 'more fixes are not taken in, and 409 `conflict` when one is opened again; the last closed ones are listed', owner: 'RPO-14' },
      { what: 'Changes of one push to a release branch that are looked at one by one', key: 'push', limit: num(COMMITS), window: '—', over: 'the older ones are one change together; a branch that comes with more is looked at from its next push on', owner: 'RPO-14' },
      { what: 'Files of one change that are compared with the default branch', key: 'change', limit: num(FILES_READ), window: '—', over: 'the rest cannot be told, and the fix says so', owner: 'RPO-14' },
      { what: 'Why the default branch does not need a fix', key: 'fix', limit: `${num(RELEASE_FIX_LIMITS.reasonChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'RPO-14' },
      { what: 'Closed fixes, and release branches that are gone, kept', key: 'project', limit: `${num(KEPT_DAYS)} days`, window: '—', over: 'deleted at the next push to a release branch; a fix that a person closed stays', owner: 'RPO-14' },
      { what: 'Design categories', key: 'project', limit: num(DESIGN_REGISTRY_LIMITS.categoriesPerProject), window: '—', over: reached('design_categories_per_project'), owner: 'DOC-3' },
      { what: 'Component, model and integration blocks the registry holds', key: 'document', limit: num(DESIGN_BLOCK_LIMITS.blocksPerDocument), window: '—', over: 'later blocks show as cards but are not in the registry', owner: 'DOC-3' },
      { what: 'The text inside one component, model or integration block', key: 'block', limit: `${num(DESIGN_BLOCK_LIMITS.sourceChars)} characters`, window: '—', over: 'the card shows an error and the block is left out of the registry (its text is kept)', owner: 'DOC-3' },
      { what: 'Blocks the registry lists', key: 'project', limit: num(DESIGN_REGISTRY_LIMITS.entries), window: '—', over: 'the rest are not listed (by name)', owner: 'DOC-3' },
      { what: 'Components named as using a block', key: 'block', limit: num(DESIGN_REGISTRY_LIMITS.usedBy), window: '—', over: 'the rest are not named', owner: 'DSI-3' },
      {
        what: 'The Markdown of one product, steering or system design document',
        key: 'document',
        limit: bytes(MAX_PROJECT_DOC_BYTES),
        window: '—',
        over: 'co-editing refuses growth (the socket closes with 4413) and the stored Markdown stays at the last text within the limit',
        owner: 'SPC-08',
      },
      {
        what: 'One run of the checks (`specs.checks.get`, `specs.document.checks`, `specs.traceability.get`)',
        key: 'request',
        limit: `${num(CHECKS_RUN_TIMEOUT_MS / 1000)} s`,
        window: '—',
        over: `the run is stopped: 503 \`unavailable\` with \`Retry-After: ${CHECKS_RETRY_AFTER_SECONDS}\`, nothing kept (alert \`SpecsChecksStopped\`)`,
        owner: 'SPC-08',
      },
      { what: 'Runs of the checks waiting for a thread', key: 'platform-api instance', limit: num(CHECKS_MAX_QUEUED), window: 'at once', over: `503 \`unavailable\` with \`Retry-After: ${CHECKS_RETRY_AFTER_SECONDS}\``, owner: 'SPC-08' },
      { what: 'Findings the checks list', key: 'request', limit: num(MAX_SPEC_CHECK_FINDINGS), window: '—', over: 'the rest are counted in `omitted`', owner: 'SPC-08' },
      ...agentRows(c),
      ...mcpRows(c),
      ...cloudRunRows(c),
      ...knowledgeRows(c),
      ...feedbackRows(c),
      ...automationRows(c),
      ...contractRows(),
      ...apiCallerRows(),
      ...codeImportRows(),
      ...releaseRows(),
      ...testCaseRows(),
      ...testRunRows(),
      ...testAgentRows(c),
      ...testBugRows(),
      ...securityFindingRows(),
      ...standardsRows(),
      {
        what: 'A search (`specs.search.query`, the MCP tool `search_specs`)',
        key: 'request',
        limit: `${num(SPECS_SEARCH_LIMITS.queryChars)} characters, ${num(SPECS_SEARCH_LIMITS.pageMax)} results a page, ${num(SPECS_SEARCH_LIMITS.pages)} pages`,
        window: '—',
        over: '400 `validation_failed`',
        owner: 'SPC-14',
      },
      {
        what: 'One search statement',
        key: 'request',
        limit: `${num(SPECS_SEARCH_LIMITS.timeoutMs / 1000)} s`,
        window: '—',
        over: '503 `unavailable` with `Retry-After: 5` (`details.reason`: `search_timeout`)',
        owner: 'SPC-14',
      },
      { what: 'Comments written (new threads and replies)', key: 'person', limit: num(COMMENT_LIMITS.perMinute), window: '1 min', over: RATE_LIMITED, owner: 'SPC-05' },
      { what: 'Comment threads', key: 'document', limit: num(COMMENT_LIMITS.threadsPerDocument), window: '—', over: reached('threads_per_document'), owner: 'SPC-05' },
      { what: 'Comments', key: 'comment thread', limit: num(COMMENT_LIMITS.commentsPerThread), window: '—', over: reached('comments_per_thread'), owner: 'SPC-05' },
      { what: 'One comment', key: 'comment', limit: `${num(COMMENT_LIMITS.bodyChars)} characters, ${num(COMMENT_LIMITS.mentionsPerComment)} mentions`, window: '—', over: '400 `validation_failed` (characters), 422 `too_many_mentions`', owner: 'SPC-05' },
      { what: 'Editing a comment', key: 'comment', limit: `${num(COMMENT_LIMITS.editDays)} days after it was written`, window: '—', over: '403 `edit_window_closed`', owner: 'SPC-05' },
      { what: 'Review requests', key: 'phase of a spec', limit: '1', window: `${num(APPROVAL_LIMITS.reviewRequestMinutes)} min`, over: RATE_LIMITED, owner: 'SPC-07' },
      { what: 'People asked in one review request', key: 'review request', limit: num(APPROVAL_LIMITS.reviewRequestPeople), window: '—', over: '400 `validation_failed`', owner: 'SPC-07' },
      {
        what: 'Approvals a phase needs (`required`)',
        key: 'spec',
        limit: `${num(APPROVAL_LIMITS.requiredMin)} to ${num(APPROVAL_LIMITS.requiredMax)}`,
        window: '—',
        over: '400 `validation_failed`; more than the people who may approve: 422 `not_enough_approvers`',
        owner: 'SPC-07',
      },
      { what: 'People named in an approval policy (`approvers`)', key: 'spec', limit: num(APPROVAL_LIMITS.approvers), window: '—', over: '400 `validation_failed`', owner: 'SPC-07' },
      {
        what: 'Approval steps, and the characters of a step\'s name',
        key: 'phase of a spec',
        limit: `${num(APPROVAL_LIMITS.steps)} steps, ${num(APPROVAL_LIMITS.stepNameChars)} characters`,
        window: '—',
        over: '400 `validation_failed`; a step with fewer people than approvals: 422 `not_enough_approvers`',
        owner: 'SGN-1',
      },
      { what: 'Days between two reminders of an open approval step', key: 'spec', limit: `1 to ${num(APPROVAL_LIMITS.reminderDaysMax)}`, window: '—', over: '400 `validation_failed`', owner: 'SGN-1' },
      { what: 'Approval templates', key: 'organisation', limit: num(APPROVAL_TEMPLATE_LIMITS.perOrg), window: '—', over: reached('approval_templates'), owner: 'SGN-1' },
      { what: 'Name of an approval template', key: 'template', limit: `${num(APPROVAL_TEMPLATE_LIMITS.nameChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'SGN-1' },
      { what: 'Approval note', key: 'approval', limit: `${num(APPROVAL_LIMITS.noteChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'SPC-07' },
      { what: 'Reopen reason', key: 'reopen', limit: `${num(APPROVAL_LIMITS.reasonChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'SPC-07' },
      { what: 'Work items', key: 'spec project', limit: num(WORK_ITEM_LIMITS.itemsPerProject), window: '—', over: reached('work_items_per_project'), owner: 'SPC-10' },
      { what: 'Work items from the past, beside those', key: 'spec project', limit: num(WORK_ITEM_LIMITS.itemsPerProject), window: '—', over: reached('work_items_per_project'), owner: 'PAS-3' },
      { what: 'Items a work item waits for', key: 'work item', limit: num(WORK_ITEM_LIMITS.dependenciesPerItem), window: '—', over: reached('dependencies_per_item'), owner: 'SPC-10' },
      { what: 'Pull requests, threads and external links linked to a work item', key: 'work item', limit: num(WORK_ITEM_LIMITS.linksPerItem), window: '—', over: reached('links_per_item'), owner: 'SPC-10' },
      { what: 'External links (`https` addresses) of a work item', key: 'work item', limit: num(WORK_ITEM_LIMITS.externalLinksPerItem), window: '—', over: reached('external_links_per_item'), owner: 'WI-7' },
      {
        what: 'Context links of a work item (documents, knowledge files, feedback and themes together; links to deleted ones do not count)',
        key: 'work item',
        limit: num(WORK_ITEM_LIMITS.contextLinksPerItem),
        window: '—',
        over: reached('context_links_per_item'),
        owner: 'WI-3',
      },
      { what: 'Context picker results (`context-targets`)', key: 'request', limit: num(WORK_ITEM_LIMITS.contextTargetsPage), window: '—', over: 'the first ones by name; the search narrows them', owner: 'WI-3' },
      { what: 'Work item labels', key: 'spec project', limit: num(WORK_ITEM_LIMITS.labelsPerProject), window: '—', over: reached('labels_per_project'), owner: 'SPC-10' },
      {
        what: 'Work item statuses of a project (its own list)',
        key: 'spec project',
        limit: `${num(WORK_ITEM_STATUS_LIMITS.statusesPerProject)} statuses (at least one per category), a name of ${num(WORK_ITEM_STATUS_LIMITS.nameChars)} characters`,
        window: '—',
        over: '400 `validation_failed`',
        owner: 'WI-4',
      },
      {
        what: 'One work item',
        key: 'work item',
        limit: `title ${num(WORK_ITEM_LIMITS.titleChars)} characters, each description section ${bytes(WORK_ITEM_LIMITS.sectionBytes)}, ${num(WORK_ITEM_LIMITS.acceptanceLines)} acceptance lines, ${num(WORK_ITEM_LIMITS.labelsPerItem)} labels, Blocked reason ${num(WORK_ITEM_LIMITS.blockedReasonChars)} characters`,
        window: '—',
        over: '400 `validation_failed`',
        owner: 'SPC-10',
      },
      { what: 'Work item comments', key: 'work item', limit: num(COMMENT_LIMITS.commentsPerThread), window: '—', over: reached('comments_per_item'), owner: 'SPC-10' },
      {
        what: 'One work item query (list, groups, "My work")',
        key: 'request',
        limit: `${num(WORK_ITEM_QUERY_LIMITS.pageMax)} items a page (${num(WORK_ITEM_QUERY_LIMITS.pageDefault)} by default), ${num(WORK_ITEM_QUERY_LIMITS.valuesPerFilter)} values a filter, ${num(WORK_ITEM_QUERY_LIMITS.sortKeys)} sort keys, a cursor of ${num(WORK_ITEM_QUERY_LIMITS.cursorChars)} characters`,
        window: '—',
        over: '400 `validation_failed`',
        owner: 'SPC-11',
      },
      { what: 'Groups one count answers', key: 'request', limit: '1,000 people, phases or labels (the largest)', window: '—', over: '`truncated: true`', owner: 'SPC-11' },
      { what: 'Items one bulk edit changes', key: 'request', limit: num(WORK_ITEM_QUERY_LIMITS.bulkItems), window: '—', over: '400 `validation_failed`', owner: 'SPC-11' },
      { what: 'Items one CSV export of a view holds', key: 'request', limit: num(WORK_ITEM_EXPORT_LIMITS.rows), window: '—', over: `${reached('rows_per_export')} with the view's count; nothing is written`, owner: 'WI-6' },
      { what: 'Personal saved views', key: 'person and spec project (or "My work")', limit: num(VIEW_LIMITS.personalPerProject), window: '—', over: reached('saved_views_per_person'), owner: 'SPC-11' },
      { what: 'Shared saved views', key: 'spec project', limit: num(VIEW_LIMITS.sharedPerProject), window: '—', over: reached('shared_views_per_project'), owner: 'SPC-11' },
      { what: 'Phases', key: 'spec project', limit: num(VIEW_LIMITS.phasesPerProject), window: '—', over: reached('phases_per_project'), owner: 'SPC-11' },
      { what: 'Phases from the past, beside those', key: 'spec project', limit: num(VIEW_LIMITS.phasesPerProject), window: '—', over: reached('phases_per_project'), owner: 'PAS-3' },
      { what: 'A saved view or a phase', key: 'view or phase', limit: `name ${num(VIEW_LIMITS.nameChars)} characters; a view's query and layout 16 KB each, ${num(VIEW_LIMITS.columns)} columns`, window: '—', over: '400 `validation_failed`', owner: 'SPC-11' },
      { what: 'Work item comments written', key: 'person', limit: num(COMMENT_LIMITS.perMinute), window: '1 min', over: RATE_LIMITED, owner: 'SPC-10' },
      { what: 'Work item brief (`?include=brief`)', key: 'work item', limit: `${bytes(WORK_ITEM_LIMITS.briefBytes)}; ${num(WORK_ITEM_LIMITS.briefSectionMs / 1000)} s per added section`, window: '—', over: 'the text is cut with a note; a slower or failing section is left out and logged', owner: 'SPC-10' },
      { what: 'Version names (naming the current state, naming or renaming a version)', key: 'person', limit: num(VERSION_LIMITS.namesPerMinute), window: '1 min', over: RATE_LIMITED, owner: 'SPC-06' },
      { what: 'Version compares', key: 'person', limit: num(VERSION_LIMITS.comparesPerMinute), window: '1 min', over: RATE_LIMITED, owner: 'SPC-06' },
      { what: 'Version restores (a document, or a spec to a point in time)', key: 'person', limit: num(VERSION_LIMITS.restoresPerMinute), window: '1 min', over: RATE_LIMITED, owner: 'SPC-06' },
      { what: 'A version name', key: 'version', limit: `${num(VERSION_LIMITS.nameChars)} characters, unique in its document`, window: '—', over: '400 `validation_failed`; 409 `name_taken`', owner: 'SPC-06' },
      { what: 'Exports to a repository', key: 'spec project', limit: num(REPO_SYNC_LIMITS.exportsPerHour), window: '1 hour', over: '429 `rate_limited` (`details.limit`: `exports_per_hour`) with `Retry-After`', owner: 'SPC-13' },
      { what: 'Running exports', key: 'spec project and repository', limit: '1', window: 'at once', over: '409 `export_running` with the running export and who started it', owner: 'SPC-13' },
      {
        what: 'One export, or one archive',
        key: 'export',
        limit: `${num(REPO_SYNC_LIMITS.specsPerTransfer)} specs, ${num(REPO_SYNC_LIMITS.filesPerTransfer)} files, paths of ${num(REPO_SYNC_LIMITS.pathChars)} characters`,
        window: '—',
        over: `${reached('specs_per_export')} or ${code('files_per_export')}`,
        owner: 'SPC-13',
      },
      { what: 'One archive (zip)', key: 'archive', limit: bytes(REPO_SYNC_LIMITS.archiveBytes), window: '—', over: reached('archive_bytes'), owner: 'SPC-13' },
      ...documentFileRows(),
      { what: 'The images, prototypes and videos of one export or archive', key: 'export', limit: `${bytes(ASSET_LIMITS.exportBytes)} in all (each image at most ${bytes(ATTACHMENT_LIMITS.maxBytes)})`, window: '—', over: reached('export_asset_bytes'), owner: 'SPC-17' },
      {
        what: 'One prototype or video of a document (an embed)',
        key: 'attachment',
        limit: `an HTML prototype ${bytes(ATTACHMENT_LIMITS.maxHtmlBytes)}, an MP4 or WebM video ${bytes(ATTACHMENT_LIMITS.maxVideoBytes)} (another file ${bytes(ATTACHMENT_LIMITS.maxBytes)}); ${num(ATTACHMENT_LIMITS.imagesPerDocument)} images, prototypes and videos a document`,
        window: '—',
        over: `413 \`payload_too_large\` (\`details.maxBytes\`); ${reached('images_per_document')}`,
        owner: 'EDT-3',
      },
      {
        what: "A wireframe the chat agent proposes (propose_wireframe)",
        key: 'wireframe',
        limit: `${bytes(WIREFRAME_LIMITS.htmlBytes)} of HTML a version, ${num(WIREFRAME_LIMITS.versions)} versions (each counted in the document's ${num(ATTACHMENT_LIMITS.imagesPerDocument)} files)`,
        window: '—',
        over: 'the tool error `too_large` (HTML) or `limit_reached` (versions, files)',
        owner: 'UX-1',
      },
      { what: 'A clickable design or slides that the chat agent proposes (`propose_drawing`)', key: 'version', limit: `${num(SPECS_MCP_LIMITS.drawingHtmlChars)} characters of HTML`, window: '—', over: 'refused (`invalid_input`)', owner: 'KNW-5' },
      { what: 'An export left running', key: 'export', limit: `${num(REPO_SYNC_LIMITS.abandonedAfterMinutes)} minutes after its last step`, window: 'the next export, or the hourly sweep', over: '`failed` with `error: abandoned`, which frees the project and repository', owner: 'SPC-13' },
      { what: 'Import previews from a repository', key: 'spec project', limit: num(REPO_SYNC_LIMITS.importsPerHour), window: '1 hour', over: '429 `rate_limited` (`details.limit`: `imports_per_hour`) with `Retry-After`', owner: 'SPC-13' },
      { what: 'Applying an import', key: 'spec project and repository', limit: '1', window: 'at once, and none while an export runs', over: '409 `export_running` (`details.reason`: `import_running` for another apply)', owner: 'SPC-13' },
      {
        what: 'One import',
        key: 'import',
        limit: `${num(REPO_SYNC_LIMITS.specsPerTransfer)} specs, ${num(REPO_SYNC_LIMITS.filesPerTransfer)} files, ${bytes(REPO_SYNC_LIMITS.importTextBytes)} of text`,
        window: '—',
        over: `422 ${code('import_too_large')} (${code('details.limit')}: ${code('specs_per_import')}, ${code('files_per_import')} or ${code('import_text_bytes')})`,
        owner: 'SPC-13',
      },
      { what: 'One file of an import', key: 'file', limit: bytes(SPEC_DOCUMENT_MAX_BYTES), window: '—', over: 'listed as `refused` (`too_large`) and never read', owner: 'SPC-13' },
      { what: "A spec's `sources.json` in an import", key: 'file', limit: bytes(SOURCES_FILE_MAX_BYTES), window: '—', over: 'listed as `refused` (`too_large`) and never read', owner: 'TRC-1' },
      {
        what: 'Images added in the repository, one import',
        key: 'import',
        limit: `${num(ASSET_LIMITS.importFiles)} images and ${bytes(ASSET_LIMITS.importBytes)}; each at most ${bytes(ATTACHMENT_LIMITS.maxBytes)}, ${num(ATTACHMENT_LIMITS.imagesPerDocument)} a document`,
        window: '—',
        over: 'listed as `refused` (`asset_limit_reached`, `asset_too_large`) and never read',
        owner: 'SPC-17',
      },
      {
        what: 'Versions of a document',
        key: 'document',
        limit: withVariable(num(c.specsVersions.maxPerDocument), 'SPECS_MAX_VERSIONS_PER_DOCUMENT'),
        window: 'hourly retention job',
        over: `the oldest unnamed automatic versions are deleted first; past ${num(c.specsVersions.keepAllDays)} days one is kept per hour, past ${num(c.specsVersions.keepHourlyDays)} days one per day`,
        owner: 'SPC-06',
        variables: ['SPECS_MAX_VERSIONS_PER_DOCUMENT'],
      },
      collab('Co-editing connections', 'document', num(k.maxConnectionsPerDocument), 'SPECS_COLLAB_MAX_CONNECTIONS_PER_DOCUMENT', 'at once', '429 `limit_reached` before the upgrade'),
      collab('Co-editing connections', 'person', num(k.maxConnectionsPerPerson), 'SPECS_COLLAB_MAX_CONNECTIONS_PER_PERSON', 'at once', '429 `limit_reached` before the upgrade'),
      collab('Co-editing messages', 'connection', num(k.messagesPerSecond), 'SPECS_COLLAB_MESSAGES_PER_SECOND', '1 s', `the socket closes with 4429 once its burst (${num(k.messagesBurst)}, \`SPECS_COLLAB_MESSAGES_BURST\`) is spent`),
      collab('One co-editing message', 'message', bytes(k.maxMessageBytes), 'SPECS_COLLAB_MAX_MESSAGE_BYTES', '—', 'the socket closes with 4413'),
      collab("A document's co-editing state", 'document', bytes(k.maxStateBytes), 'SPECS_COLLAB_MAX_STATE_BYTES', '—', 'the update is refused and the socket closes with 4413'),
      collab('Edits held while the database cannot be written', 'platform-api instance', bytes(k.maxBufferedBytes), 'SPECS_COLLAB_MAX_BUFFERED_BYTES', 'at once', "the rooms close with 4503; browsers keep the edits and send them again"),
      collab('A co-editing socket without messages', 'connection', duration(k.idleCloseSeconds), 'SPECS_COLLAB_IDLE_CLOSE_SECONDS', '—', 'the socket closes with 4408'),
      collab('Offline edits sent without asking', 'person', `${num(k.offlineMaxDays)} days`, 'SPECS_COLLAB_OFFLINE_MAX_DAYS', '—', 'older offline edits wait for the person to send or discard them'),
    ],
  }
}

/** HND-01's Specs MCP endpoint (`POST /mcp`): the person's requests across apps, and each app's (OAuth grant's) tool calls. */
function mcpRows(c: PlatformConfig): Limit[] {
  const m = c.mcp
  const row = (what: string, key: string, value: number, variable: string): Limit => ({ what, key, limit: withVariable(num(value), variable), window: '1 hour', over: RATE_LIMITED, owner: 'HND-01', variables: [variable] })
  return [
    row('MCP requests (`POST /mcp`), every app together', 'person', m.callsPerHourPerUser, 'MCP_CALLS_PER_HOUR_PER_USER'),
    row("MCP requests of the product's own agents that work for one person (Ask the agent, the helpers of a run), all answers together", 'person', m.agentCallsPerHourPerUser, 'MCP_AGENT_CALLS_PER_HOUR_PER_USER'),
    row('MCP tool calls of one app', 'OAuth grant', m.callsPerHourPerGrant, 'MCP_CALLS_PER_HOUR_PER_GRANT'),
    row("MCP tool calls that change something (status, links, comments, suggestions) of one app; an Ask the agent answer's are bounded by its own limits instead (AGT-2.3)", 'OAuth grant', m.writesPerHourPerGrant, 'MCP_WRITES_PER_HOUR_PER_GRANT'),
    {
      what: 'MCP requests of one app (or one Ask the agent answer) running at once on a platform-api instance; the others wait their turn',
      key: 'OAuth grant, personal API token or answer',
      limit: withVariable(num(m.concurrentRequestsPerGrant), 'MCP_CONCURRENT_REQUESTS_PER_GRANT'),
      window: 'at once',
      over: 'a request that waits 30 s, or finds 256 waiting, answers 429 `rate_limited` with `Retry-After`',
      owner: 'HND-01',
      variables: ['MCP_CONCURRENT_REQUESTS_PER_GRANT'],
    },
  ]
}

/** HND-02's cloud runs of work items: each refusal is counted in `handoff_budget_refusals_total{limit}`. */
function cloudRunRows(c: PlatformConfig): Limit[] {
  const h = c.handoff
  const usd = (n: number) => `${n.toFixed(2)} USD`
  const row = (what: string, key: string, value: string, variable: string, window: string, over: string): Limit => ({ what, key, limit: withVariable(value, variable), window, over, owner: 'HND-02', variables: [variable] })
  return [
    row("A cloud run's budget when the request names none", 'run', usd(h.defaultBudgetUsd), 'HND_CLOUD_RUN_DEFAULT_BUDGET_USD', '—', 'the runner stops the thread at it: the run ends `stopped` / `budget_reached`'),
    row("A cloud run's budget", 'run', usd(h.maxBudgetUsd), 'HND_CLOUD_RUN_MAX_BUDGET_USD', '—', '422 `budget_invalid` (`details.max`)'),
    row('Times a person asks for cloud runs (stories handed over at once are one)', 'person', num(h.personRunsPerHour), 'HND_CLOUD_RUNS_PER_PERSON_PER_HOUR', '1 h', RATE_LIMITED),
    row('Cloud runs at work', 'organisation', num(h.activePerOrg), 'HND_CLOUD_RUNS_ACTIVE_PER_ORG', 'at once', "a person's next run waits for its turn; an automation's: 402 `quota_exceeded` (`details.limitKey`: `handoff.cloud_run.active_runs`)"),
    row(
      'Cost of cloud runs (spent by runs that finished today, plus the budget of each run that started and is not final)',
      'organisation',
      usd(h.orgDailyBudgetUsd),
      'HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD',
      '1 day (UTC)',
      "a person's next run waits for its turn; an automation's: 402 `quota_exceeded` (`details.limitKey`: `handoff.cloud_run.daily_budget`)",
    ),
    { what: 'Cloud runs that wait (for other work, or for their turn)', key: 'organisation', limit: num(CLOUD_RUN_LIMITS.waitingPerOrg), window: 'at once', over: '402 `quota_exceeded` (`details.limitKey`: `handoff.cloud_run.waiting_runs`)', owner: 'HND-02' },
    { what: 'Cloud runs not final', key: 'work item', limit: '1', window: 'at once', over: '409 `run_active`, naming who started it', owner: 'HND-02' },
  ]
}

/** SGN-3's Word files and PDFs: what a person may ask for, what fits in one, how it is made, and the organisation's template. */
function documentFileRows(): Limit[] {
  const row = (what: string, key: string, limit: string, window: string, over: string): Limit => ({ what, key, limit, window, over, owner: 'SGN-3' })
  const reached = (limit: string) => `422 \`limit_reached\` (\`details.limit\`: ${code(limit)})`
  const failed = (reason: string) => `the file is \`failed\` with \`failure: ${reason}\``
  const minutes = (operation: 'make' | 'template' | 'returned') => duration(MAKER_LIMITS[operation].timeoutMs / 1000)
  return [
    row('Word files and PDFs waiting or being made', 'person', num(DOCUMENT_FILE_LIMITS.unfinishedPerPerson), 'at once', reached('document_files_unfinished')),
    row('Word files and PDFs asked for', 'person', num(DOCUMENT_FILE_LIMITS.perHour), '1 hour', RATE_LIMITED),
    row('Documents in one Word file or PDF', 'file', `${num(DOCUMENT_FILE_LIMITS.specs)} specs, ${num(DOCUMENT_FILE_LIMITS.documents)} documents, ${bytes(DOCUMENT_FILE_LIMITS.textBytes)} of text`, '—', reached('document_file_bytes')),
    row('Pictures in one Word file or PDF', 'file', `${bytes(DOCUMENT_FILE_LIMITS.pictureBytes)}, each at most ${num(PICTURE_LIMITS.pixels / 1_000_000)} million pixels and made at most ${num(PICTURE_LIMITS.side)} pixels long`, '—', 'the rest are named only, and counted in `picturesLeftOut`'),
    row('Diagrams drawn in one Word file or PDF', 'file', `${num(DIAGRAM_LIMITS.perFile)}, each ${num(DIAGRAM_LIMITS.sourceChars)} characters of source and ${duration(DIAGRAM_LIMITS.timeMs / 1000)}`, '—', 'the rest are shown as their source'),
    row('Making one Word file or PDF', 'file', `${minutes('make')} and ${num(MAKER_LIMITS.make.maxRssMb)} MB of memory, in a process of its own (a PDF of about 500 pages)`, '—', `${failed('timeout')} or \`too_large\``),
    row('A finished Word file or PDF', 'file', `${num(DOCUMENT_FILE_LIMITS.keptDays)} days`, '—', 'deleted (`specs.document_files.sweep`, `storage.sweep`)'),
    row('Word template', 'organisation', `1, ${bytes(WORD_TEMPLATE_LIMITS.bytes)}; its header and footer hold ${bytes(TEMPLATE_LIMITS.pictureBytes)} of pictures`, '—', '413 `payload_too_large` or 422 `word_template_refused` (`details.reason`: `too_large`)'),
    row('Reading a Word template', 'upload', `${minutes('template')} and ${num(MAKER_LIMITS.template.maxRssMb)} MB of memory, in a process of its own`, '—', '422 `word_template_refused` (`details.reason`: `unreadable`)'),
    row('A Word file that comes back with comments', 'file', `${bytes(RETURNED_FILE_LIMITS.bytes)}, ${num(RETURNED_FILE_LIMITS.items)} comments and tracked changes`, '—', '413 `payload_too_large` or 422 `word_file_refused` (`details.reason`: `too_many`)'),
    row('Reading a Word file that comes back', 'file', `${minutes('returned')} and ${num(MAKER_LIMITS.returned.maxRssMb)} MB of memory (about 20 MB of the file's text and markup), in a process of its own, one at a time; waits at most 30 s`, '—', '422 `word_file_refused` (`details.reason`: `too_large`), or 503 `unavailable` after the wait'),
    row('A comment or tracked change of a Word file', 'item', `${num(RETURNED_FILE_LIMITS.textChars)} characters, and ${num(RETURNED_FILE_LIMITS.wordsChars)} of the words it is on`, '—', 'the rest is left out, with …'),
    row('Comments and tracked changes added from a Word file', 'request', num(RETURNED_FILE_LIMITS.addedAtOnce), '—', '400 `validation_failed` (the web app sends several requests)'),
  ]
}

/** SAG-02's knowledge files: the limits of an upload, of the converter, and of what is kept. */
function knowledgeRows(c: PlatformConfig): Limit[] {
  const k = c.knowledge
  const failed = (reason: string) => `the file ends \`failed\` / ${code(reason)} (it stays downloadable)`
  const unheard = (reason: string) => `the file ends \`failed\` / ${code(reason)}; nobody can open the recording`
  const reachedAt = (limit: string) => `422 \`limit_reached\` (\`details.limit\`: ${code(limit)})`
  const row = (what: string, key: string, value: string, variable: string, window: string, over: string): Limit => ({ what, key, limit: withVariable(value, variable), window, over, owner: 'SAG-02', variables: [variable] })
  return [
    row('One knowledge file', 'file', bytes(k.fileMaxBytes), 'KNOWLEDGE_FILE_MAX_BYTES', '—', '413 `payload_too_large`'),
    { ...row('One PDF or Word file (`.docx`)', 'file', bytes(k.largeFileMaxBytes), 'KNOWLEDGE_LARGE_FILE_MAX_BYTES', '—', '413 `payload_too_large`'), owner: 'DRD-12' },
    { ...row('Text kept of one PDF, Word file, Markdown file or plain text', 'file', `${num(k.largeFileMaxChars)} characters`, 'KNOWLEDGE_LARGE_FILE_MAX_CHARS', '—', 'the pages or parts after it are left out, and the file names them (`pages_left_out`)'), owner: 'DRD-12' },
    row('Knowledge files not deleted', 'project (and the organisation\'s own files)', num(k.projectMaxFiles), 'KNOWLEDGE_PROJECT_MAX_FILES', '—', reachedAt('knowledge_project_files')),
    row('Bytes of knowledge files, every version', 'organisation', bytes(k.orgMaxBytes), 'KNOWLEDGE_ORG_MAX_BYTES', '—', reachedAt('knowledge_org_bytes')),
    row('Versions kept of one knowledge file', 'file', num(k.versionsKept), 'KNOWLEDGE_VERSIONS_KEPT', '—', 'the oldest go first, never version 1 or the current one'),
    row('Converting one knowledge file, or one page of a PDF or part of a long Word file or text (DRD-12)', 'file or part', duration(k.extractTimeoutMs / 1000), 'KNOWLEDGE_EXTRACT_TIMEOUT_MS', '—', `${failed('timeout')}; a page or part is left out, and past ${num(STOPPED_MAX)} of them the file fails`),
    row('Text of one knowledge file, or of one page or part', 'file or part', `${num(k.extractMaxChars)} characters`, 'KNOWLEDGE_EXTRACT_MAX_CHARS', '—', failed('too_large')),
    row('Memory of one conversion', 'file', `${num(k.extractMaxRssMb)} MB`, 'KNOWLEDGE_EXTRACT_MAX_RSS_MB', '—', failed('too_large')),
    { ...row('Reading one page of a scan', 'page', `${num(k.ocrPageTimeoutMs / 1000)} s`, 'KNOWLEDGE_OCR_PAGE_TIMEOUT_MS', '—', 'it is read once more, with three times as long, then not at all; the others are'), owner: 'DRD-5' },
    { ...row('Scanned pages that are read', 'file', num(k.ocrMaxPages), 'KNOWLEDGE_OCR_MAX_PAGES', '—', 'the pages after them are not read, and the file says so'), owner: 'DRD-5' },
    { ...row('One recording of a meeting', 'file', bytes(k.recordingMaxBytes), 'KNOWLEDGE_RECORDING_MAX_BYTES', '—', '413 `payload_too_large`'), owner: 'DRD-14' },
    { ...row('Length of one recording', 'file', `${num(k.recordingMaxMinutes)} minutes`, 'KNOWLEDGE_RECORDING_MAX_MINUTES', '—', unheard('too_long')), owner: 'DRD-14' },
    { ...row('Writing five minutes of a recording down', 'file', `${num(k.speechStretchTimeoutMs / 60_000)} minutes`, 'KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS', '—', unheard('timeout')), owner: 'DRD-14' },
    { ...row('Memory of the process that writes a recording down', 'file', `${num(k.speechMaxRssMb)} MB`, 'KNOWLEDGE_SPEECH_MAX_RSS_MB', '—', unheard('too_large')), owner: 'DRD-14' },
    { what: 'Recordings that wait to be written down', key: 'organisation', limit: num(KNOWLEDGE_RECORDINGS_WAITING_MAX), window: 'at once', over: reachedAt('knowledge_recordings_waiting'), owner: 'DRD-14' },
    { what: 'Recordings that are written down (`knowledge.transcribe`)', key: 'platform-api instance', limit: '1', window: 'at once', over: `the next one waits; after ${duration(TRANSCRIBE_RUN_MS / 1000)} a recording lets the others go first`, owner: 'DRD-14' },
    { what: 'A recording that nobody wrote down, or that failed', key: 'file', limit: `${num(KNOWLEDGE_RECORDING_WAIT_DAYS)} days`, window: '—', over: 'it is deleted, and the file says so', owner: 'DRD-14' },
    { what: 'Names of speakers given at once', key: 'request', limit: `${num(KNOWLEDGE_SPEAKERS_MAX)}, each ${num(KNOWLEDGE_SPEAKER_NAME_MAX_CHARS)} characters`, window: '—', over: '400 `validation_failed`', owner: 'DRD-14' },
    { what: 'Files whose scanned pages are read (`knowledge.recognise`)', key: 'platform-api instance', limit: '1', window: 'at once', over: `the next one waits; after ${duration(RECOGNISE_RUN_MS / 1000)} a file lets the others go first`, owner: 'DRD-5' },
    row('Conversions running', 'platform-api instance', num(k.ingestConcurrency), 'KNOWLEDGE_INGEST_CONCURRENCY', 'at once', 'the next waits for a place'),
    row('Memory of a process that computes vectors', 'process, two an instance', `${num(k.embedMaxRssMb)} MB`, 'KNOWLEDGE_EMBED_MAX_RSS_MB', '—', 'stopped and started again; the passage waits, a question is searched by words'),
    row('Time that files from before take to get their vectors', 'platform-api instance', `${num(k.embedFillPercent)} %`, 'KNOWLEDGE_EMBED_FILL_PERCENT', '—', 'the rest of the time is left free; a new file does not wait'),
    { what: 'Passwords entered for a locked file', key: 'file', limit: num(KNOWLEDGE_PASSWORD_TRIES), window: duration(KNOWLEDGE_PASSWORD_WINDOW_SECONDS), over: '429 `rate_limited` (`details.reason`: `password_tries`)', owner: 'DRD-13' },
    { what: 'Password of a locked file', key: 'request', limit: `${num(KNOWLEDGE_PASSWORD_MAX_CHARS)} characters`, window: '—', over: '400 `validation_failed`', owner: 'DRD-13' },
    { what: 'Groups of similar knowledge files on a page', key: 'request', limit: num(KNOWLEDGE_COPY_GROUPS_MAX), window: '—', over: 'the page says how many there are; the others follow once these are decided', owner: 'REG-2' },
    { what: 'Similar knowledge files a decision names, and a group shows', key: 'request', limit: num(KNOWLEDGE_COPY_FILES_MAX), window: '—', over: '400 `validation_failed`; a longer group says how much of it is shown', owner: 'REG-2' },
    { what: 'Text compared of each of two similar files', key: 'request', limit: `${num(KNOWLEDGE_COMPARE_MAX_CHARS)} characters`, window: '—', over: 'the text after them is not compared, and the page says so', owner: 'REG-2' },
    { what: 'Files attached to a saved email or a PDF that become knowledge files', key: 'file', limit: num(KNOWLEDGE_ATTACHMENTS_MAX), window: '—', over: 'the others stay in it, and its note `attachments_left_out` counts them', owner: 'DRD-11' },
    { what: 'Files of one PDF that become knowledge files, unpacked', key: 'file', limit: bytesInWords(ATTACHED_TO_PDF_MAX_BYTES), window: '—', over: 'the same; a smaller one after them still becomes a file', owner: '#2215' },
    { what: 'Emails and PDFs attached to one another, one inside the other', key: 'file', limit: num(KNOWLEDGE_ATTACHMENTS_DEPTH), window: '—', over: 'what is attached to the last one stays in it, counted in its note', owner: 'DRD-11' },
    { what: 'Pictures of a knowledge file that people and the agent can describe', key: 'file', limit: num(KNOWLEDGE_PICTURES_MAX), window: '—', over: 'the pictures after them are counted in the file\'s note, without a mark in its text', owner: 'DRD-8' },
    { what: 'Pictures one Describe the drawings looks at', key: 'agent job', limit: num(DESCRIBE_DRAWINGS_MAX_PICTURES), window: '—', over: 'the others wait for the next time someone presses the button', owner: 'DRD-8' },
    {
      what: 'Knowledge files read again after the converter improved (`knowledge.reconvert`)',
      key: 'organisation',
      limit: `${num(RECONVERT_BATCH)}, and none started after ${duration(RECONVERT_RUN_MS / 1000)}`,
      window: '1 run',
      over: 'the next run goes on',
      owner: 'DRD-1',
    },
    { what: 'Confidentiality labels that people add', key: 'organisation', limit: num(KNOWLEDGE_LABELS_ADDED_MAX), window: '—', over: reachedAt('knowledge_labels'), owner: 'SRC-15' },
    { what: 'Confidentiality labels that sources and files send', key: 'organisation', limit: num(KNOWLEDGE_LABELS_FOUND_MAX), window: '—', over: 'what comes after them has the label **All other labels**, with a rule like any other', owner: 'SRC-15' },
    { what: 'Texts from restricted sources that wait for a person (chats, automations and programs; a draft always waits)', key: 'person and project', limit: num(HELD_TEXTS_WAITING_MAX), window: '—', over: 'the agent is told to stop, and that the person has to decide first (`limit_reached`)', owner: 'TRC-9' },
    { what: 'How long such a text waits', key: 'text', limit: `${num(HELD_TEXT_DAYS)} days`, window: 'from when it was written', over: 'it is gone', owner: 'TRC-9' },
    { what: 'Name of a confidentiality label', key: 'label', limit: `${num(KNOWLEDGE_LABEL_NAME_MAX_CHARS)} characters`, window: '—', over: '400 `validation_failed`; a longer one of a source is cut', owner: 'SRC-15' },
    { what: 'Knowledge folders (KB-2)', key: "project (and the organisation's own files)", limit: num(KNOWLEDGE_FOLDERS_PER_PLACE), window: '—', over: reachedAt('knowledge_folders'), owner: 'KB-2' },
    { what: 'Levels of knowledge folders, the top one included', key: 'folder', limit: num(KNOWLEDGE_FOLDER_MAX_DEPTH), window: '—', over: '409 `tree_invalid` (`details.reason`: `too_deep`)', owner: 'KB-2' },
    { what: 'How long knowledge that was deleted with everything below it can be brought back', key: 'deletion', limit: `${num(KNOWLEDGE_DELETED_DAYS)} days`, window: 'from the deletion', over: 'its rows and stored files are deleted for good', owner: 'KNW-2' },
    { what: "A knowledge folder's name", key: 'folder', limit: `${num(KNOWLEDGE_FOLDER_NAME_MAX_CHARS)} characters`, window: '—', over: '400 `validation_failed`', owner: 'KB-2' },
    { what: 'Knowledge files a script sends with an API token (SRC-1; files whose bytes are here already do not count)', key: 'source', limit: num(SOURCE_FILES_PER_HOUR), window: '1 hour from the first', over: '429 `rate_limited` with `Retry-After`; nothing of the request is changed', owner: 'SRC-1' },
    { what: 'Sources of knowledge files', key: "project (and the organisation's own files)", limit: num(KNOWLEDGE_SOURCES_PER_PLACE), window: '—', over: reachedAt('knowledge_sources'), owner: 'SRC-1' },
    {
      ...row('Files copied from one connected source (not counted in the files of the project)', 'source', num(k.sourceMaxFiles), 'KNOWLEDGE_SOURCE_MAX_FILES', '—', 'a choice that finds more cannot be started (422 `limit_reached`, `details.limit`: `knowledge_source_files`); a later sync that finds more ends as failed, `source_max_files`, before it copies'),
      owner: 'SRC-5',
    },
    {
      ...row('Bytes copied from one connected source, every version (not counted in the bytes of the organisation)', 'source', bytes(k.sourceMaxBytes), 'KNOWLEDGE_SOURCE_MAX_BYTES', '—', 'the same with `knowledge_source_bytes` and `source_max_bytes`'),
      owner: 'SRC-5',
    },
    { what: 'How often a connected source is synced', key: 'source', limit: `every ${duration(KNOWLEDGE_SYNC_MINUTES.min * 60)} to ${duration(KNOWLEDGE_SYNC_MINUTES.max * 60)}, ${duration(KNOWLEDGE_SYNC_MINUTES.default * 60)} at first`, window: '—', over: '400 `validation_failed`', owner: 'SRC-5' },
    { what: 'Syncs started by hand (**Sync now**)', key: 'source', limit: '1', window: duration(KNOWLEDGE_SYNC_ASK_MINUTES * 60), over: '429 `rate_limited` with `Retry-After`; while a sync runs, the answer is that one', owner: 'SRC-5' },
    { what: 'Originals of a connected source read at a time', key: 'source', limit: num(SYNC_COPIES_PER_SOURCE), window: 'at once', over: 'the next waits', owner: 'SRC-5' },
    { what: 'Originals of all connected sources read at a time', key: 'platform-api instance', limit: num(SYNC_COPIES_PER_INSTANCE), window: 'at once', over: 'the next waits', owner: 'SRC-5' },
    { what: 'Copied files that wait for their conversion', key: 'source', limit: num(SYNC_CONVERTING_MAX), window: 'at once', over: 'copying waits until there is room', owner: 'SRC-5' },
    { what: 'Tries to read one original', key: 'original and sync', limit: num(SYNC_ITEM_TRIES), window: '1 sync', over: 'it is told as failed, and the next sync tries again', owner: 'SRC-5' },
    { what: 'Originals that are gone, asked for why (the others have no reason)', key: 'sync', limit: `${num(ASKED_FILES)}, ${num(ASKED_AT_ONCE)} at a time, for ${duration(ASKED_MS / 1000)}`, window: '1 sync', over: 'they are withdrawn all the same, without a reason', owner: 'TRC-3' },
    { what: 'Role or team that keeps a file', key: 'knowledge file', limit: `${num(KNOWLEDGE_OWNER_LABEL_MAX_CHARS)} characters`, window: '—', over: '400 `validation_failed`; the name a source gives is cut there', owner: 'TRC-5' },
    { what: 'Owners a run of a source looks up at the source', key: 'run', limit: `${num(OWNER_LOOK_UP_LIMITS.people)} people, ${num(OWNER_LOOK_UP_LIMITS.seconds)} seconds`, window: '—', over: 'the next run looks up the rest; until then a file has no owner', owner: 'TRC-5' },
    { what: 'Question about a source', key: 'question', limit: `${num(SOURCE_QUESTION_LIMITS.chars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'TRC-5' },
    { what: 'Questions that wait for an answer', key: 'source of a requirement', limit: '1', window: '—', over: '409 `conflict` (`details.reason`: `question_open`)', owner: 'TRC-5' },
    { what: 'Reminders of a question without an answer', key: 'question', limit: num(SOURCE_QUESTION_LIMITS.remindAfterDays.length), window: `after ${SOURCE_QUESTION_LIMITS.remindAfterDays.join(' and ')} working days`, over: 'no more are sent; it stays on the list', owner: 'TRC-5' },
    { what: 'Days before its last day from which people are asked about a rule that ends', key: 'source of a requirement', limit: num(KNOWLEDGE_VALIDITY_WARN_DAYS), window: '—', over: 'it is listed among the sources to check, and once more on the day after its last one', owner: 'TRC-4' },
    { what: 'What a person writes about a file they mark as withdrawn', key: 'file', limit: `${num(KNOWLEDGE_WITHDRAWAL_NOTE_MAX_CHARS)} characters`, window: '—', over: '400 `validation_failed`', owner: 'TRC-3' },
    { what: 'People chosen to read the files of a connected source', key: 'source', limit: num(KNOWLEDGE_READERS_MAX_PEOPLE), window: '—', over: '400 `validation_failed`', owner: 'SRC-6' },
    { what: 'Copied files whose source is asked before an answer who may read them (when that was longer ago than an hour)', key: 'answer', limit: num(CHECKED_FILES_MAX), window: duration(CHECK_MS / 1000), over: 'the others are left out and named by their source; they are asked about in the background', owner: 'SRC-6' },
    { what: 'Rows and folders of a SharePoint list with permissions of their own, in one file', key: 'file', limit: num(OWN_MAX), window: '—', over: 'nobody reads the file until an Admin chooses who does', owner: 'SRC-6' },
    { what: 'Connections to document systems', key: 'organisation', limit: num(KNOWLEDGE_CONNECTION_LIMITS.perOrg), window: '—', over: reachedAt('knowledge_connections'), owner: 'SRC-2' },
    { what: 'Emails that one person sends to projects, for Knowledge and for Feedback together', key: 'person', limit: num(KNOWLEDGE_MAIL_LIMITS.perPersonDay), window: '24 hours', over: 'the email is refused, and comes back to its sender', owner: 'SRC-13' },
    { what: 'Threads that one person saves from Slack or Microsoft Teams', key: 'person', limit: num(KNOWLEDGE_THREAD_LIMITS.perPersonDay), window: '24 hours', over: 'the dialog in the chat says so, and nothing is saved', owner: 'SRC-13' },
    { what: 'Threads of one chat in a project', key: 'project', limit: num(KNOWLEDGE_THREAD_LIMITS.perSource), window: '—', over: 'the dialog in the chat says so, and nothing is saved; a thread that is there can be saved again', owner: 'SRC-13' },
    { what: 'Messages of a thread that are copied', key: 'thread', limit: num(KNOWLEDGE_THREAD_LIMITS.messages), window: '—', over: 'the first ones are copied, and the file says that there are more', owner: 'SRC-13' },
    { what: 'Projects that one source of the organisation is shared with', key: 'source', limit: num(KNOWLEDGE_SOURCE_PROJECTS_MAX), window: '—', over: reachedAt('knowledge_source_projects'), owner: 'SRC-8' },
    { what: "What a project's Admin asks the organisation for", key: 'question', limit: `${num(KNOWLEDGE_SOURCE_ASK_MAX_CHARS)} characters`, window: '—', over: '400 `validation_failed`', owner: 'SRC-8' },
    { what: 'Notifications about what a project asks for', key: 'project', limit: '1', window: '1 day', over: 'the question changes, and nobody is told again', owner: 'SRC-8' },
    { what: 'Sites, spaces or projects of one connection', key: 'connection', limit: num(KNOWLEDGE_CONNECTION_LIMITS.places), window: '—', over: '400 `validation_failed`', owner: 'SRC-2' },
    { what: 'Connections made and credentials changed, refused ones included', key: 'organisation', limit: num(CONNECTION_TRIES_PER_ORG_HOUR), window: '1 hour', over: '429 `rate_limited` with `Retry-After`; nothing is called', owner: 'SRC-2' },
    { what: 'Checks of connections (**Check**, resuming, choosing other places, looking up a site by its address)', key: 'organisation', limit: num(CONNECTION_CHECKS_PER_ORG_HOUR), window: '1 hour', over: '429 `rate_limited` with `Retry-After`; nothing is called', owner: 'SRC-2' },
    { what: 'A code that pairs a relay', key: 'connection', limit: '1', window: duration(RELAY_LIMITS.codeMinutes * 60), over: 'a new one takes its place; it works once', owner: 'SRC-10' },
    { what: 'Requests of one relay', key: 'relay', limit: num(RELAY_REQUESTS_PER_MINUTE), window: '1 minute', over: '429 `rate_limited` with `Retry-After`; the relay goes on after it', owner: 'SRC-10' },
    { what: 'Sources of one relay', key: 'connection', limit: num(RELAY_LIMITS.sources), window: '—', over: "the relay does not start with such a file, and says so", owner: 'SRC-10' },
    { what: 'Orders that a relay works on at the same time', key: 'relay', limit: num(RELAY_LIMITS.atOnce), window: '—', over: 'the others wait', owner: 'SRC-10' },
    { what: 'How far the clock of a relay may be from ours', key: 'request', limit: duration(RELAY_LIMITS.clockMs / 1000), window: '—', over: '401 `unauthenticated` (`details.reason`: `clock`) with our time, which the relay goes by from then on', owner: 'SRC-10' },
    { what: 'Git servers of one relay', key: 'relay', limit: num(RELAY_LIMITS.gitHosts), window: '—', over: 'the relay does not start with such a file, and says so', owner: 'RPO-9' },
    { what: 'Jiras and spaces to publish to of one relay', key: 'relay', limit: num(RELAY_LIMITS.trackers), window: '—', over: 'the relay does not start with such a file, and says so', owner: 'SRC-10' },
    { what: 'Projects that the file of a relay lists for one Jira', key: 'connection', limit: num(RELAY_LIMITS.trackerProjects), window: '—', over: 'the relay does not start with such a file, and says so; `*` stands for all', owner: 'SRC-10' },
    { what: 'Repositories of one Git server behind a relay', key: 'connection', limit: num(RELAY_LIMITS.gitRepositories), window: '—', over: 'the others are left out, and the connection says so', owner: 'RPO-9' },
    { what: 'Sources that each person signs in to with their own account', key: 'org', limit: num(PERSON_SOURCES_LIMITS.perOrganisation), window: '—', over: '409 `conflict` with `too_many`', owner: 'CTL-7' },
    { what: "Calls to sources with people's own sign-ins", key: 'runner', limit: num(CALLS_PER_RUNNER_MINUTE), window: '1 minute', over: RATE_LIMITED, owner: 'CTL-7' },
    { what: "Calls to sources with one person's own sign-ins", key: 'person', limit: num(CALLS_PER_PERSON_MINUTE), window: '1 minute', over: RATE_LIMITED, owner: 'CTL-7' },
    { what: 'What one such call sends', key: 'call', limit: bytes(PERSON_SOURCE_BODY_BYTES), window: '—', over: '413 `payload_too_large`', owner: 'CTL-7' },
    { what: 'What one such call gets back', key: 'call', limit: bytes(PERSON_SOURCE_ANSWER_BYTES), window: '—', over: 'the answer ends there', owner: 'CTL-7' },
    { what: 'Systems of one relay that programs in workspaces reach', key: 'relay', limit: num(RELAY_LIMITS.systems), window: '—', over: 'the relay does not start with such a file, and says so', owner: 'MCH-12' },
    { what: 'Names of one such system', key: 'system', limit: num(RELAY_LIMITS.systemNames), window: '—', over: 'the relay does not start with such a file, and says so', owner: 'MCH-12' },
    { what: 'Workspaces, and repositories, that such a system is open for by name', key: 'system', limit: num(NETWORK_LIMITS.openings), window: '—', over: '400 `validation_failed`; **All workspaces** has no limit', owner: 'MCH-12' },
    { what: 'Connections of programs through one relay at the same time', key: 'relay', limit: num(RELAY_LIMITS.tunnelsAtOnce), window: '—', over: 'the next one is turned down, and the command says why; the file of the relay can say less for a system (`"connections"`)', owner: 'MCH-12' },
    { what: "Connections of programs into the company's network at the same time", key: 'workspace', limit: num(INNER_SYSTEM_LIMITS.perWorkspace), window: '—', over: 'the next one is turned down, and the command says why', owner: 'MCH-12' },
    { what: "Tries to connect into the company's network", key: 'workspace', limit: num(INNER_SYSTEM_LIMITS.triesPerMinute), window: '1 minute', over: 'the command says to try again in a minute', owner: 'MCH-12' },
    { what: "What a workspace sends and gets from the company's network, all connections together", key: 'workspace', limit: bytes(INNER_SYSTEM_LIMITS.bytesPerSecond), window: '1 s', over: 'it goes on more slowly; nothing is lost', owner: 'MCH-12' },
    { what: 'Lines that a relay opens for connections of programs', key: 'relay', limit: num(RELAY_TUNNELS_PER_MINUTE), window: '1 minute', over: '429 `rate_limited`; the command says that the relay did not answer', owner: 'MCH-12' },
    { what: 'Requests to Git servers that a relay works on at the same time', key: 'relay', limit: num(RELAY_LIMITS.gitAtOnce), window: '—', over: 'the others wait; after 45 seconds Git is told to try again in a minute', owner: 'RPO-9' },
    { what: 'Requests of workspaces to Git servers behind a relay', key: 'workspace', limit: num(GIT_RELAY_PER_WORKSPACE_MINUTE), window: '1 minute', over: '429 `rate_limited` with `Retry-After`', owner: 'RPO-9' },
    { what: 'The same, from one address', key: 'IP address', limit: num(GIT_RELAY_PER_ADDRESS_MINUTE), window: '1 minute', over: '429 `rate_limited` with `Retry-After`', owner: 'RPO-9' },
    { what: 'A push through a relay', key: 'request', limit: bytes(RELAY_LIMITS.gitBodyBytes), window: '—', over: '413; Git says to push fewer commits at a time', owner: 'RPO-9' },
    { what: "What a workspace sends to a Git server's REST API behind a relay", key: 'request', limit: bytes(GIT_RELAY_API_BODY_BYTES), window: '—', over: '413', owner: 'RPO-9' },
    { what: "What an export sends to a Git server's REST API behind a relay", key: 'request', limit: bytes(RELAY_LIMITS.gitJsonBytes), window: '—', over: 'the export fails, and says so', owner: 'RPO-9' },
    { what: 'An answer of a Git server behind a relay that is no pack (a pack has no limit)', key: 'request', limit: bytes(RELAY_LIMITS.gitListBytes), window: '—', over: 'it ends there, and Git says so', owner: 'RPO-9' },
    { what: 'Projects of trackers that are copied (Jira, Azure DevOps, GitHub Issues, GitLab Issues)', key: 'project', limit: num(TRACKER_LIMITS.perProject), window: '—', over: reachedAt('trackers_per_project'), owner: 'JSY-1' },
    { what: 'Tickets of one project of a tracker', key: 'copied project of a tracker', limit: num(TRACKER_LIMITS.tickets), window: '—', over: 'the reading ends as failed, `too_many_tickets`', owner: 'JSY-1' },
    { what: "A ticket's text, and one of its own fields", key: 'ticket', limit: `${num(TRACKER_LIMITS.bodyChars)} and ${num(TRACKER_LIMITS.fieldChars)} characters`, window: '—', over: 'the rest is cut', owner: 'JSY-1' },
    { what: 'Own fields of tickets that are copied', key: 'copied project of a tracker', limit: num(TRACKER_LIMITS.fields), window: '—', over: '400 `validation_failed`', owner: 'JSY-1' },
    { what: 'Comments of a ticket that are copied, the newest first', key: 'ticket', limit: num(TRACKER_LIMITS.comments), window: '—', over: 'the older ones are counted as not read', owner: 'JSY-3' },
    { what: 'A comment of a ticket', key: 'comment', limit: `${num(TRACKER_LIMITS.commentChars)} characters`, window: '—', over: 'the rest is cut', owner: 'JSY-3' },
    { what: 'Attached files of a ticket that are listed, the newest first', key: 'ticket', limit: num(TRACKER_LIMITS.files), window: '—', over: 'the older ones are not listed', owner: 'JSY-3' },
    { what: 'Names of programs whose comments are left out', key: 'copied project of a tracker', limit: num(TRACKER_LIMITS.bots), window: '—', over: '400 `validation_failed`', owner: 'JSY-3' },
    { what: 'Mappings of tickets kept as a set', key: 'organisation', limit: num(TRACKER_LIMITS.mappingSets), window: '—', over: reachedAt('tracker_mapping_sets_per_org'), owner: 'JSY-1' },
    { what: 'How often a copied project of a tracker is read', key: 'copied project of a tracker', limit: '1', window: duration(TRACKER_LIMITS.everyMinutes * 60), over: 'the next is due an hour later', owner: 'JSY-1' },
    { what: 'Readings started by hand (**Read now**)', key: 'copied project of a tracker', limit: '1', window: duration(TRACKER_LIMITS.askMinutes * 60), over: '429 `rate_limited` with `Retry-After`; not after one that failed; while one runs, the answer is that one', owner: 'JSY-1' },
    { what: 'Finding spaces, pages, sites, libraries and folders to connect (each answer is a part of the list)', key: 'organisation', limit: num(PLACE_REQUESTS_PER_ORG_HOUR), window: '1 hour', over: '429 `rate_limited` with `Retry-After`; nothing is called', owner: 'SRC-4.2' },
    { what: 'Counts of what a source would copy, a new one or one with other filters', key: 'organisation', limit: num(PREVIEWS_PER_ORG_HOUR), window: '1 hour', over: '429 `rate_limited` with `Retry-After`; nothing is called', owner: 'SRC-4.2' },
    { what: 'A count that nobody started', key: 'source', limit: '1', window: duration(KNOWLEDGE_PLACE_LIMITS.previewHours * 3600), over: 'it is deleted with what it listed', owner: 'SRC-4.2' },
    { what: 'How often a project is read whose tickets work items follow', key: 'copied project of a tracker', limit: '1', window: duration(TRACKER_SYNC_LIMITS.everyMinutes * 60), over: 'the next is due that much later', owner: 'JSY-2' },
    { what: 'People and priorities of a tracker that the page lists, the most used first', key: 'copied project of a tracker', limit: `${num(TRACKER_SYNC_LIMITS.people)} and ${num(TRACKER_SYNC_LIMITS.priorities)}`, window: '—', over: 'the others are not listed', owner: 'JSY-2' },
    { what: 'Folders left out of one source', key: 'source', limit: num(KNOWLEDGE_PLACE_LIMITS.leaveOut), window: '—', over: '400 `validation_failed`', owner: 'SRC-3.2' },
    { what: 'Parts of the text of a knowledge file in one answer (each at most 1,500 characters)', key: 'request', limit: num(KNOWLEDGE_TEXT_PARTS), window: '—', over: 'the page reads the next ones on request', owner: 'TRC-6' },
    { what: 'Headings in the contents of a knowledge file', key: 'file', limit: num(KNOWLEDGE_CONTENTS_MAX), window: '—', over: 'the upper levels only, with how many are left out', owner: 'TRC-6' },
    { what: 'Headings, or pieces of about 5,000 characters, in one answer about the outline of a knowledge file', key: 'request', limit: num(SPECS_MCP_LIMITS.outlineEntries), window: '—', over: 'the deepest levels are left out and counted, and `next` goes on', owner: 'TRC-8' },
    { what: 'Numbered headings named in the pieces of a text without headings, in one answer about the outline of a knowledge file', key: 'request', limit: num(SPECS_MCP_LIMITS.outlineNumberedHeadings), window: '—', over: 'each piece names the same number of its own and counts the others', owner: 'TRC-8' },
    { what: 'Sections named of the passages of a file that a search did not show', key: 'file of an answer', limit: num(SPECS_MCP_LIMITS.knowledgeMoreSections), window: '—', over: 'the others are counted', owner: 'TRC-8' },
    { what: 'Chapters of a long knowledge file that an agent describes in one sentence', key: 'agent job', limit: `${num(DESCRIBE_CHAPTERS_MAX)}, of a file above ${num(DESCRIBED_FROM_CHARS)} characters, from at most ${num(DESCRIBE_CHAPTERS_TEXT_CHARS)} characters of it`, window: '1 reading of the file', over: 'the others stand in the outline with their headings alone', owner: 'TRC-8' },
    { what: 'Long files an answer names as read in part, and chapters it names of each', key: 'answer', limit: `${num(KNOWLEDGE_READ_FILES_MAX)}, ${num(KNOWLEDGE_READ_NAMED_MAX)}`, window: '—', over: 'the other chapters are counted', owner: 'TRC-8' },
    { what: 'Rows of a SharePoint list, or pages of a Notion database, that is copied', key: 'list', limit: num(LIST_ROWS_MAX), window: '—', over: 'the list is left out, with this as its reason; a copy that is here stays as it is', owner: 'SRC-14' },
    { what: 'Rows of a SharePoint list, or of a Notion database, in one file', key: 'file', limit: num(ROWS_PER_FILE), window: '—', over: 'the next rows, by their IDs or the time they were made, are another file', owner: 'SRC-14' },
    { what: 'Columns of a SharePoint list that are copied, and of them the ones that look up people, terms or other lists', key: 'list', limit: `${num(COLUMNS_MAX)} and ${num(LOOKUP_COLUMNS_MAX)}`, window: '—', over: 'the file names the ones that are missing', owner: 'SRC-14' },
    { what: 'A value of a SharePoint list or a Notion database', key: 'row and column', limit: `${num(CELL_MAX_CHARS)} characters`, window: '—', over: 'the rest is cut, and the value says so', owner: 'SRC-14' },
    { what: 'A Doc, a Sheet or Slides copied from Google Drive', key: 'file', limit: '10 MB as an Office file', window: '—', over: 'it is left out as `export_too_large`: Google hands over no more', owner: 'SRC-12' },
    { what: 'Properties of a Notion database that are copied', key: 'database', limit: num(COLUMNS_MAX), window: '—', over: 'the file names the ones that are missing', owner: 'SRC-12' },
    { what: 'Calls to Notion at the same time', key: 'source', limit: num(NOTION_CALLS_AT_ONCE), window: '—', over: 'the next one waits; a 429 of Notion makes the run wait as long as it says', owner: 'SRC-12' },
    { what: 'Passages ranked for one search of Knowledge, for each language it is read in', key: 'search', limit: num(SEARCH_RANKED_PASSAGES), window: '—', over: 'only where the files a person may read have more passages than that: those with the rarest words of the question come first, then those nearest to the start of their files', owner: 'SRC-3.2' },
    { what: 'Changes that wait for a tracker, and what it refused, that the page lists', key: 'copied project of a tracker', limit: `${num(TRACKER_SENDING_LIMITS.shown)} each`, window: '—', over: 'the page says that there are more; all are sent', owner: 'JSY-2' },
    { what: 'How often one field of a ticket is put right that something there changes back', key: 'field of a ticket', limit: num(TRACKER_SENDING_LIMITS.putRight), window: duration(3600), over: 'the value from there stays, and the work item says so', owner: 'JSY-2' },
    { what: 'Labels of the rule by which new tickets become work items', key: 'copied project of a tracker', limit: num(TRACKER_SYNC_LIMITS.newLabels), window: '—', over: '400 `validation_failed`', owner: 'JSY-2' },
    { what: 'Tickets that are being made of work items', key: 'copied project of a tracker', limit: num(MAKING_AT_ONCE), window: duration(24 * 3600), over: '409 `conflict` with `reason: too_many`; made ones do not count', owner: 'JSY-2' },
    { what: "Questions of an agent to a project's connected systems with an MCP server", key: 'answer or job', limit: num(SYSTEM_LIMITS.callsPerAnswer), window: '1 hour', over: 'the tool says that the agent goes on with what it has', owner: 'SRC' },
    { what: "Questions of agents to an organisation's connected systems with an MCP server", key: 'organisation', limit: num(SYSTEM_LIMITS.callsPerOrgMinute), window: '1 min', over: 'the tool says to go on without it, or to try again in a minute', owner: 'SRC' },
    { what: 'What one answer of such a system gives the agent', key: 'question', limit: `${num(SYSTEM_LIMITS.answerChars)} characters`, window: '—', over: 'the rest is left out, and the answer says so', owner: 'SRC' },
    { what: 'Places that an organisation publishes specs to', key: 'organisation', limit: num(PUBLISHING_LIMITS.targetsPerOrg), window: '—', over: reachedAt('publish_targets'), owner: 'SRC-17' },
    { what: 'Places to publish to that are added or checked, and credentials changed, refused ones included', key: 'organisation', limit: num(PUBLISH_TARGET_TRIES_PER_ORG_HOUR), window: '1 hour', over: '429 `rate_limited` with `Retry-After`; nothing is called', owner: 'SRC-17' },
    { what: 'Spaces of a Confluence that a credential for publishing may see: each is asked whether it could write there', key: 'place to publish to', limit: num(PUBLISHING_LIMITS.spacesLookedAt), window: '—', over: 'the credential is refused (`too_many_places`)', owner: 'SRC-17' },
    { what: 'A page that is published in Confluence', key: 'document', limit: bytes(PUBLISHING_LIMITS.pageBytes), window: '—', over: 'it is not published, and the spec says so (`too_large`)', owner: 'SRC-17' },
    { what: 'A PDF that is published in SharePoint', key: 'document', limit: bytes(PUBLISHING_LIMITS.fileBytes), window: '—', over: 'it is not published, and the spec says so (`too_large`)', owner: 'SRC-17' },
    { what: 'Days in which somebody decides what was changed in a published page of Confluence', key: 'published page', limit: num(PUBLISHING_LIMITS.editDays), window: '—', over: 'the page is written with the approved text; the suggestions and comments stay', owner: 'SRC-18' },
    { what: 'Changes of a published page that become suggestions, and comments at their paragraph', key: 'published page', limit: `${num(PAGE_EDITS_TOLD.suggestions)} and ${num(PAGE_EDITS_TOLD.comments)}`, window: 'per look', over: `one comment quotes ${num(PAGE_EDITS_TOLD.quotes)} of the others and counts the rest`, owner: 'SRC-18' },
    { what: 'Changes that are found in a published page', key: 'published page', limit: `${num(PAGE_EDIT_LIMITS.edits)}, each with ${num(PAGE_EDIT_LIMITS.textChars)} characters of new text`, window: 'per look', over: 'the rest is only counted', owner: 'SRC-18' },
    { what: 'Comparing a published page with what it says now', key: 'published page', limit: `${duration(MAKER_LIMITS.edits.timeoutMs / 1000)} and ${num(MAKER_LIMITS.edits.maxRssMb)} MB of memory, in a process of its own`, window: '—', over: 'one comment says that something was changed', owner: 'SRC-18' },
    { what: 'Configuration tables of a project', key: 'project', limit: num(CONFIG_TABLE_LIMITS.perProject), window: '—', over: reachedAt('config_tables_per_project'), owner: 'DBR-2' },
    { what: 'Rows, columns and size of the file of a configuration table', key: 'file', limit: `${num(CONFIG_TABLE_LIMITS.rows)} rows, ${num(CONFIG_TABLE_LIMITS.columns)} columns and ${bytes(CONFIG_TABLE_LIMITS.fileBytes)}`, window: '—', over: '422 `config_table_refused` with the reason and the counts (a larger body is 413)', owner: 'DBR-2' },
    { what: 'Characters of one cell, and of all cells of a configuration table', key: 'file', limit: `${num(CONFIG_TABLE_LIMITS.cellChars)} and ${num(CONFIG_TABLE_LIMITS.tableChars)}`, window: '—', over: '422 `config_table_refused` with the reason', owner: 'DBR-2' },
    { what: 'Imports of a configuration table that are kept, and of them the ones that name their changed rows', key: 'table', limit: `${num(CONFIG_TABLE_LIMITS.imports)} and ${num(CONFIG_TABLE_LIMITS.importsWithChanges)}`, window: '—', over: `the oldest are deleted; an import names at most ${num(CONFIG_TABLE_LIMITS.changes)} changed rows and counts all`, owner: 'DBR-2' },
    { what: 'Lists of what production called', key: 'project', limit: num(UNUSED_CODE_LIMITS.lists), window: '—', over: reachedAt('usage_lists_per_project'), owner: 'DBR-8' },
    { what: 'Size and names of the file of such a list', key: 'file', limit: `${bytes(UNUSED_CODE_LIMITS.fileBytes)} and ${num(UNUSED_CODE_LIMITS.entries)}`, window: '—', over: '422 `usage_list_refused` with the reason and the counts (a larger body is 413)', owner: 'DBR-8' },
    { what: 'Pieces of code that a look at a repository keeps: those that nothing uses, and those that a list can name', key: 'repository', limit: `${num(UNUSED_CODE_LIMITS.found)} and ${num(UNUSED_CODE_LIMITS.startable)}`, window: '—', over: 'the rest is counted, and the page says that there is more', owner: 'DBR-8' },
    { what: 'Pieces of code that people put back into the runs', key: 'repository', limit: num(UNUSED_CODE_LIMITS.kept), window: '—', over: reachedAt('unused_code_kept'), owner: 'DBR-8' },
    { what: 'Characters of what one batch job waits for, in a plan of batch jobs', key: 'job', limit: num(CONFIG_TABLE_LIMITS.longCellChars), window: '—', over: '422 `config_table_refused` with the reason', owner: 'DBR-6' },
    { what: 'Jobs of one page of a plan of batch jobs, and its chains and circles that are listed', key: 'request', limit: `${num(CONFIG_TABLE_LIMITS.jobsPage)}, ${num(CONFIG_TABLE_LIMITS.jobChains)} and ${num(CONFIG_TABLE_LIMITS.jobCircles)}`, window: '—', over: 'the next page has the other jobs; chains and circles after these are only counted', owner: 'DBR-6' },
    { what: 'What one list of a plan beside the code names', key: 'request', limit: num(CONFIG_TABLE_LIMITS.jobFindings), window: '—', over: 'the page says how many more there are', owner: 'DBR-6' },
    { what: 'Files in Figma that a project reads frames of', key: 'project', limit: num(FIGMA_LIMITS.filesPerProject), window: '—', over: reachedAt('figma_files_per_project'), owner: 'DSI-5' },
    { what: 'Frames of one file in Figma that sources name', key: 'file in Figma', limit: num(FIGMA_LIMITS.framesPerFile), window: '—', over: reachedAt('figma_frames_per_file'), owner: 'DSI-5' },
    { what: 'How often a file in Figma is asked for that no webhook tells of', key: 'file in Figma', limit: '1', window: duration(ASK_EVERY_MS / 1000), over: 'the next is due a day later; **Ask now** does not wait', owner: 'DSI-5' },
    { what: 'Parts of one frame that are kept and compared', key: 'frame', limit: num(PARTS_MAX), window: '—', over: 'those after them are left out', owner: 'DSI-5' },
    { what: "Differences of a frame that a source names", key: 'source', limit: num(FIGMA_LIMITS.differences), window: '—', over: 'the page says how many more there are', owner: 'DSI-5' },
    { what: "Ids of one source's full run (`seen`)", key: 'request', limit: num(KNOWLEDGE_SEEN_MAX_IDS), window: '—', over: '400 `validation_failed`', owner: 'SRC-1' },
    { what: "A source's name, an original's id, its address and its version", key: 'source or file', limit: `${num(KNOWLEDGE_SOURCE_NAME_MAX_CHARS)}, ${num(KNOWLEDGE_EXTERNAL_ID_MAX_CHARS)}, ${num(KNOWLEDGE_SOURCE_URL_MAX_CHARS)} and ${num(KNOWLEDGE_SOURCE_VERSION_MAX_CHARS)} characters`, window: '—', over: '400 `validation_failed`', owner: 'SRC-1' },
  ]
}

/** STU-12: the Runtimes in the customers' networks that are connected with Studio. */
function runtimeRows(): Limit[] {
  const [r, l] = [STUDIO_RUNTIME_LIMITS, STUDIO_LINK_LIMITS]
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'STU-12' })
  return [
    row('Runtimes', 'organisation', num(r.runtimes), '422 `limit_reached` (`details.limit`: `studio_runtimes_per_org`)'),
    row('A code that pairs a Runtime', 'Runtime', '1', 'a new one takes its place; it works once', duration(l.codeMinutes * 60)),
    row('Requests of one Runtime', 'Runtime', num(LINK_REQUESTS_PER_MINUTE), '429 `rate_limited` with `Retry-After`; the Runtime goes on after it', '1 minute'),
    row('How far the clock of a Runtime may be from ours', 'request', duration(l.clockMs / 1000), '401 `unauthenticated` (`details.reason`: `clock`) with our time, which the Runtime goes by from then on'),
    row('Orders that a program of a Runtime works on at the same time', 'program', num(l.atOnce), 'the others wait'),
    row('Tries beside them that wait for a person, a time or an event', 'program', num(l.waiting), 'the next ones take a place of those that work'),
    row('Orders of one Runtime that did not end', 'Runtime', num(OPEN_ORDERS), '409 `conflict` (`details.reason`: `too_many_orders`)'),
    row('Tries that a Runtime works on and that did not end, beside these', 'Runtime', num(OPEN_TRIES), '409 `conflict` (`details.reason`: `too_many_orders`)'),
    row('An order with its input, and what comes back', 'order', `${bytes(l.orderBytes)} and ${bytes(l.resultBytes)}`, '422 `limit_reached` (`details.limit`: `studio_order_bytes`); 413 for the Runtime, which says that the result is too large'),
    row('What somebody typed into a try, and what came of it', 'order', duration(ORDER_DAYS * 86_400), 'it is deleted'),
    row('Releases in the list that a Runtime gets', 'organisation', num(l.releases), `nothing is refused: what was taken back is in it (the last ${num(LISTED_TAKEN_BACK)}), then the newest release of each package, then the newest of the others`),
    row('Days for which the numbers of a Runtime are kept', 'Runtime', duration(r.numberDays * 86_400), 'older days are deleted'),
  ]
}

/** HST-1: the Runtimes for trials that Nexgile runs. An installation sets most of them itself. */
function trialRows(): Limit[] {
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'HST-1' })
  const full = (limit: string) => `422 \`limit_reached\` (\`details.limit\`: \`${limit}\`)`
  return [
    row('Trials that were ready once', 'organisation', num(STUDIO_TRIAL_LIMITS.perOrganization), full('studio_trials_per_org')),
    row('Trials at once (`STUDIO_TRIALS_MOST`)', 'installation', num(TRIAL_USUAL.most), full('studio_trials')),
    row('How long a trial lasts (`STUDIO_TRIALS_DAYS`)', 'trial', `${num(TRIAL_USUAL.days)} days`, `it ends, and everything in it is deleted; a mail says so ${num(STUDIO_TRIAL_LIMITS.tellDays)} days before; an operator can let it go on longer`),
    row('US dollars for the models of a trial (`STUDIO_TRIALS_LIMIT_USD`)', 'trial', num(TRIAL_USUAL.limitUsd), 'the maker of the models is not asked; 403 `permission_error` for its Runtime, whose page says why'),
    row('How long nobody uses a trial until it sleeps (`STUDIO_TRIALS_IDLE_MINUTES`)', 'trial', duration(TRIAL_USUAL.idleMinutes * 60), 'its machine ends; the next person who opens it wakes it'),
    row('Calls of a model', 'trial', num(TRIAL_MODEL_CALLS.limit), '429 `rate_limit_error` with `Retry-After`', duration(TRIAL_MODEL_CALLS.windowSeconds)),
    row('One call of a model', 'request', bytes(TRIAL_MODEL_BYTES), '413 `request_too_large`'),
    row('Requests to the addresses of trials', 'address', num(TRIAL_REQUESTS.limit), '429 with `Retry-After`', duration(TRIAL_REQUESTS.windowSeconds)),
  ]
}

/** RDY-6: the Runtimes for real work that Nexgile runs. */
function hostedRows(): Limit[] {
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'RDY-6' })
  const l = STUDIO_HOSTED_LIMITS
  const watched = (...[what, key, limit, over, window]: Parameters<typeof row>): Limit => ({ ...row(what, key, limit, over, window), owner: 'RDY-8' })
  const full = (limit: string) => `422 \`limit_reached\` (\`details.limit\`: \`${limit}\`)`
  return [
    row('Hosted Runtimes at once (`STUDIO_HOSTED_<REGION>_MOST`)', 'region', num(l.mostUsual), full('studio_hosted')),
    row('Hosted Runtimes that did not end', 'organisation', num(1), '409 `conflict` (`details.reason`: `is_there`)'),
    row('Addresses that a hosted Runtime may reach', 'Runtime', num(l.addresses), full('studio_hosted_addresses')),
    row('Secrets of its settings, and the characters of one', 'Runtime', `${num(l.secrets)} and ${num(l.secretValue)}`, `${full('studio_hosted_secrets')}; 400 \`validation_failed\``),
    row('Characters of its settings', 'Runtime', num(l.settings), '400 `validation_failed`'),
    row('Keys with which it encrypted something', 'Runtime', num(l.keys), full('studio_hosted_keys')),
    row('How old a sign-in may be for what an Owner alone does', 'session', duration(l.recentMinutes * 60), '401 `reauth_required`'),
    row('Days until everything is deleted after somebody left', 'Runtime', num(l.leavingDays), 'it is deleted with its export; an Owner can end it earlier, or let it go on'),
    row('How long a request waits while its Runtime gets another machine', 'request', duration(HOSTED_HOLD_MS / 1000), '503 with `Retry-After`; a person sees a page that says why'),
    row('Requests to addresses of hosted Runtimes that nobody has', 'address', num(HOSTED_STRANGERS.limit), '429 with `Retry-After`', duration(HOSTED_STRANGERS.windowSeconds)),
    ...(['small', 'medium'] as const).flatMap((size) => {
      const { runs, bytes, people, calls } = STUDIO_HOSTED_MOST[size]
      return [
        watched(`Runs at a time in a ${size} hosted Runtime`, 'Runtime', num(runs), 'the next ones wait in line, and none is lost'),
        watched(`Bytes of the database and the files of a ${size} hosted Runtime`, 'Runtime', num(bytes), 'nothing new begins and no file is taken in; what is at work goes on'),
        watched(`People who used a ${size} hosted Runtime`, 'Runtime', num(people), 'the next one cannot sign in; an administrator always can', '30 days'),
        watched(`Requests of programs to a ${size} hosted Runtime`, 'Runtime', num(calls), '429 with `Retry-After`', '1 min'),
      ]
    }),
    watched('Keys of a measuring place that open nothing', 'address', num(PLACES_WRONG_KEYS.limit), '429', duration(PLACES_WRONG_KEYS.windowSeconds)),
    watched('Runtimes and minutes of each in one report of a measuring place', 'report', '1,000 and 1,440', '422'),
    watched('People of Nexgile who may look into a hosted Runtime at once', 'Runtime', num(STUDIO_HOSTED_WATCH.doors), full('studio_hosted_doors')),
    watched('Hours for which one may look', 'door', num(STUDIO_HOSTED_WATCH.hours), '400 `validation_failed`; a door ends by itself, also when nobody says yes within a day'),
    watched('Months of measurements', 'Runtime', `${num(STUDIO_HOSTED_WATCH.months - 1)} and the one of now`, 'older ones are deleted, with their breaks'),
    watched('How long a message to the own address of a customer is tried', 'message', '1 day', 'the page says that it did not arrive'),
  ]
}

/** STU-10: tries of a draft. */
function tryRows(): Limit[] {
  const l = STUDIO_TRY_LIMITS
  const o = STUDIO_TEST_RUNTIME_LIMITS
  const f = STUDIO_TRY_FILE_LIMITS
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'STU-10' })
  const p = STUDIO_TRY_PIN_LIMITS
  const ofFiles = (what: string, key: string, limit: string, over: string): Limit => ({ ...row(what, key, limit, over), owner: 'FIL-1' })
  const a = STUDIO_ANSWER_LIMITS
  const ofAnswers = (what: string, key: string, limit: string, over: string): Limit => ({ ...row(what, key, limit, over), owner: 'DAT-6' })
  return [
    row('Models that work on the same input side by side', 'request', num(l.models), '400 `validation_failed`'),
    row('Tries in the list', 'project', num(l.list), 'the newest ones are there, and the page says that there are more'),
    row('What people say to a try while it runs, and one answer', 'try', `${num(TRY_LIMITS.said)} and ${bytes(l.sayBytes)}`, '422 `limit_reached` (`details.limit`: `studio_try_answers` or `studio_try_answer_bytes`)'),
    ofFiles('Files to try a draft with, and their size together', 'project', `${num(f.files)} and ${bytes(f.bytes)}`, '422 `limit_reached` (`details.limit`: `studio_try_files` or `studio_try_file_bytes`)'),
    ofFiles('How long a file to try a draft with is kept', 'file', duration(f.days * 86_400), 'it is deleted; a try that needs it is refused (409 `conflict`, `details.reason`: `file_gone`)'),
    ofFiles('Files in the input of a try or in an answer to it', 'request', num(f.perInput), '400 `validation_failed`'),
    ofFiles('The text of a file that a test takes', 'file', `${num(f.textChars)} characters`, '422 `limit_reached` (`details.limit`: `studio_try_file_chars`)'),
    { ...row('Pinned answers for tries of one person, and of everybody in the project, and their size together', 'project', `${num(p.each)} and ${bytes(p.allBytes)}`, '422 `limit_reached` (`details.limit`: `studio_try_pins` or `studio_try_pins_bytes`)'), owner: 'FLW-10' },
    { ...row('One pinned answer', 'pin', bytes(p.bytes), '422 `limit_reached` (`details.limit`: `studio_try_pin_bytes`)'), owner: 'FLW-10' },
    { ...row('Days without a try that had it, after which a pinned answer goes', 'pin', num(p.days), 'it is deleted'), owner: 'FLW-10' },
    row('Steps that are kept, and their size together', 'try', `${num(l.steps)} and ${bytes(l.storedBytes)}`, 'the run goes on; later steps are not kept, or without their input and output, and the page says so'),
    row('Steps in one answer', 'answer', bytes(l.lookBytes), 'the page asks for the rest at once'),
    ofAnswers('What somebody writes about an answer that was not right', 'answer', `${num(a.words)} characters`, '400 `validation_failed`'),
    ofAnswers('The question of an example of a right answer', 'example', `${num(a.question)} characters`, '400 `validation_failed`'),
    ofAnswers('People who are told of one answer that was not right, when nobody answers for its number or table', 'answer', num(a.told), 'the others who may approve in the project read it at the entry'),
    ofAnswers('Days for which it is kept what people said about answers, and of an answer that was not right and that nobody has looked at', 'answer', `${num(a.days)} and ${num(a.openDays)}`, 'it is deleted'),
    row('Tries in the test Runtime of ours that did not end', 'organisation', num(o.open), '422 `limit_reached` (`details.limit`: `studio_test_runtime_open`)'),
    { ...row('Tries in the test Runtime of ours', 'organisation', num(o.perDay), '422 `limit_reached` (`details.limit`: `studio_test_runtime_day`)'), window: '24 hours' },
    row('How long a try in the test Runtime of ours may take', 'try', duration(o.minutes * 60), 'it is stopped'),
    { ...row('Requests of the test Runtime of ours', 'Runtime', num(LINK_REQUESTS_PER_ADDRESS_MINUTE), '429 `rate_limited` with `Retry-After`; the Runtime goes on after it'), window: '1 minute' },
  ]
}

/** PRQ-4's page of a pull request (docs/cloud/read-pull-requests.md). */
function pullRequestArea(): LimitArea {
  const l = PULL_REQUEST_LIMITS
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'PRQ-4' })
  return {
    title: 'Pull requests to read',
    intro: 'PRQ-4 ([read-pull-requests.md](read-pull-requests.md)): the list of the open pull requests and the page that shows one.',
    limits: [
      row('Repositories whose open pull requests are listed', 'organisation', num(REPOSITORIES_MAX), 'those with the newest pushes are listed'),
      row('Open pull requests that are listed', 'repository', num(OPEN_MAX), 'those that changed last are listed'),
      row('Changed files that the page shows', 'pull request', num(l.files), 'the page says that there are more, with a link to the Git host'),
      row('Commits that the page shows', 'pull request', num(l.commits), 'the same'),
      row('The difference that is shown', 'file', `${num(l.differenceChars)} characters`, 'it ends there, and the page says so'),
      row('Files whose differences are read at once', 'question', num(l.differencesAtOnce), '400 `validation_failed`'),
      row('Places that a search finds', 'pull request', num(l.searchHits), 'the first ones are shown, and the page says that there are more'),
      row('Changed lines that the model gets for an explanation', 'pull request', `${num(QUESTION_LIMITS.chars)} characters, and ${num(QUESTION_LIMITS.fileChars)} of a file`, 'the files where a mistake matters most are shown to it, and the page says how many were not'),
      row('How long the answer of the model may be', 'explanation', `${num(QUESTION_LIMITS.answerTokens)} tokens`, 'it is asked once more, then the page says that there is none'),
      row('Explanations that a person asks for', 'person', '20', '429 `rate_limited` with `Retry-After`', '1 minute'),
      row('A picture that is shown', 'file', bytes(l.pictureBytes), 'the page says that it is too large, with a link to the Git host'),
    ],
  }
}

/** PRQ-5: what people write about a pull request on its page (docs/cloud/review-pull-requests.md). */
function pullRequestReviewArea(): LimitArea {
  const l = PULL_REQUEST_REVIEW_LIMITS
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'PRQ-5' })
  const invalid = '400 `validation_failed`'
  return {
    title: 'What people write about pull requests',
    intro: 'PRQ-5 ([review-pull-requests.md](review-pull-requests.md)): comments, decisions, questions and repairs on the page of a pull request.',
    limits: [
      row('The text of a review, and each comment', 'text', `${num(l.bodyChars)} characters`, invalid),
      row('Comments that are not sent yet', 'person and pull request', num(l.drafts), '409 `conflict` with the reason `too_many`'),
      row('Lines that one comment may stand at', 'comment', num(l.lines), invalid),
      row('Conversations that the page shows, and comments of one', 'pull request', `${num(l.conversations)}, and ${num(l.comments)} of one`, 'the page says that there are more, with a link to the Git host'),
      row('Reviews, merges and repairs that a person asks for', 'person', '30 of each', '429 `rate_limited` with `Retry-After`', '1 minute'),
      row('A question', 'text', `${num(l.questionChars)} characters`, invalid),
      row('Questions that a person asks', 'person', '20', '429 `rate_limited` with `Retry-After`', '1 minute'),
      row('Questions that wait for their answer', 'person and pull request', num(QUESTIONS_AT_ONCE), '409 `conflict` with the reason `too_many`'),
      row('Questions that are kept', 'person and pull request', num(l.questions), 'the oldest ones go'),
      row('Changed lines that the model gets for an answer', 'question', `${num(ASK_LIMITS.chars)} characters, and ${num(ASK_LIMITS.fileChars)} of a file`, 'the files where a mistake matters most are shown to it, and it is told what is missing'),
      row('Files of the repository that it reads besides', 'question', `${num(ASK_LIMITS.filesAtOnce)} at a time, ${num(ASK_LIMITS.rounds - 1)} times, ${num(ASK_LIMITS.readChars)} characters in all`, 'it answers with what it has, and says what it could not look at'),
      row('How long the answer of the model may be', 'question', `${num(ASK_LIMITS.answerTokens)} tokens`, 'it is asked once more, then the page says that there is none'),
    ],
  }
}

/** WIS-3's wikis of repositories (docs/cloud/repository-wiki.md). */
function wikiArea(): LimitArea {
  const w = WIKI_LIMITS
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'WIS-3' })
  const invalid = '400 `validation_failed`'
  return {
    title: 'Wikis of repositories',
    intro: 'WIS-3 ([repository-wiki.md](repository-wiki.md)): the pages that the agent writes about a connected repository.',
    limits: [
      row('What the wikis of an organisation may cost, as long as nobody set another limit', 'organisation', `${num(ORG_WIKI_USD)} USD`, 'the run ends and says so; it goes on in the next month', '1 month (UTC)'),
      row('What one wiki may cost, as long as nobody set another limit', 'repository', `${num(WIKI_DEFAULTS.monthlyUsd)} USD`, 'the same', '1 month (UTC)'),
      row('What can be set for them', 'limit', `${num(w.usdMin)} to ${num(w.usdMax)} USD`, invalid),
      row('Wikis that begin by themselves for repositories that were connected', 'organisation', num(AUTOMATIC_A_DAY), 'the others begin on the days after', '1 day'),
      row('Files that a run looks at closely', 'repository', num(WIKI_READ_LIMITS.files), 'it chooses them, and the page says how many files are left out, and where'),
      row('A file that a run reads', 'file', bytes(WIKI_READ_LIMITS.fileBytes), 'it is not read'),
      row('Pages that are written at the same time', 'run', num(WIKI_RUN_LIMITS.pagesAtOnce), 'the others wait'),
      row('Tries in a row that a model or a Git host does not answer', 'run', num(WIKI_RUN_LIMITS.failures), 'the run ends with what is written; it is tried again the next day'),
      row('Pages of one’s own that `.nexgile/wiki.yaml` can name', 'repository', num(OWN_PAGES_MAX), 'the others are not made, and the page says so'),
      row('The size of `.nexgile/wiki.yaml`', 'file', bytes(WIKI_FILE_MAX_BYTES), 'it is not read, and the page says so'),
      row('The text of a page that a person changes', 'page', `${num(w.pageChars)} characters and ${num(w.sections)} headings`, invalid),
      row('Folders and patterns to leave out', 'repository', num(w.leftOut), invalid),
    ],
  }
}

/** WIS-4's databases that a chat can ask (docs/cloud/data-connections.md). */
function dataArea(): LimitArea {
  const [d, usual] = [DATA_LIMITS, DATA_DEFAULTS]
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'WIS-4' })
  const noted = (...of: Parameters<typeof row>): Limit => ({ ...row(...of), owner: 'WIS-5' })
  const asks = (...of: Parameters<typeof row>): Limit => ({ ...row(...of), owner: 'USE-10' })
  const invalid = '400 `validation_failed`'
  const size = (from: number, to: number) => `${bytesInWords(from)} to ${bytesInWords(to)}`
  const notAsked = (reason: string) => `the question is not asked, and stands in the record with ${code(reason)}`
  return {
    title: 'Databases that a chat can ask',
    intro: 'WIS-4 ([data-connections.md](data-connections.md)): an Owner or Admin sets the limits of each connection between the smallest and the largest one here.',
    limits: [
      row('Connections', 'organisation', num(d.connections), '422 `limit_reached` (`details.limit`: `data_connections`)'),
      row('What one question may read, by the estimate of the database', 'connection', `${bytesInWords(usual.bytes)}; ${size(d.bytesMin, d.bytesMax)} can be set`, notAsked('bytes')),
      row('What one person may read', 'connection and person', `${bytesInWords(usual.personDayBytes)}; ${size(d.bytesMin, d.bytesMax)} can be set`, notAsked('day'), '1 day (UTC)'),
      row('How long the database works on one question', 'connection', `${usual.seconds} s; ${d.secondsMin} to ${d.secondsMax} s can be set`, 'the database stops it, and the record says `time`'),
      row('How long a question waits for a database that has to wake up, on top of that', 'question', duration(WAKE_MS / 1000), 'the same'),
      row('Rows of an answer', 'connection', `${num(usual.rows)}; ${num(d.rowsMin)} to ${num(d.rowsMax)} can be set`, 'the first ones are given, and it is said that there are more'),
      row('Questions at the same time', 'connection and person', num(PERSON_AT_ONCE), notAsked('too_many_at_once')),
      row('Questions at the same time', 'connection and instance', num(AT_ONCE), 'the others wait up to 20 s'),
      row('The length of a statement', 'question', `${num(d.statementChars)} characters`, invalid),
      row('Tables and views that are read of a database', 'connection', num(d.tablesKept), 'the others cannot be asked, and the page says so'),
      row('Rules for hidden columns', 'connection', num(d.hidden), invalid),
      row('Schemas and single tables that may be seen', 'connection', `${num(d.schemas)} and ${num(d.tables)}`, invalid),
      { ...row('Fields that are kept of a person so that a column says whose a row is, and the values of one', 'person', `${num(d.fields)} and ${num(d.fieldValues)}`, invalid), owner: 'ACR-5' },
      { ...row('The length of the name of such a field, and of a value', 'person', `${num(d.fieldChars)} and ${num(d.fieldValueChars)} characters`, invalid), owner: 'ACR-5' },
      { ...row('Tables that are counted when somebody looks what another person would get', 'connection', num(d.triedTables), 'it says how many more there are'), owner: 'ACR-5' },
      noted('Notes that people keep on tables and words', 'connection', num(DATA_NOTE_LIMITS.notes), '422 `limit_reached` (`details.limit`: `data_notes`)'),
      noted('Notes that agents have proposed and nobody has taken over', 'connection', num(DATA_NOTE_LIMITS.proposed), 'the agent is told that it cannot propose one'),
      noted('The length of a note, and of the word that it is about', 'note', `${num(DATA_NOTE_LIMITS.noteChars)} and ${num(DATA_NOTE_LIMITS.termChars)} characters`, invalid),
      noted('Answers that are kept as pages', 'organisation', num(DATA_PAGE_LIMITS.pages), '422 `limit_reached` (`details.limit`: `data_pages`)'),
      noted('Schedules of one person', 'page and organisation', `${num(DATA_PAGE_LIMITS.schedules)} and ${num(DATA_PAGE_LIMITS.schedulesOfPerson)}`, '422 `limit_reached` (`details.limit`: `data_schedules` or `data_schedules_of_person`)'),
      noted('Rows of an answer that a page keeps', 'page', num(DATA_PAGE_LIMITS.points), 'the page says that there are more'),
      noted('How long it is tried again when the database is away at the time of a schedule', 'time', '12 hours, and never into its next time', 'the answer is left out, and the person is told'),
      noted('How long the record of the times is kept', 'time', `${num(DATA_PAGE_LIMITS.runsKeptDays)} days`, 'it is deleted'),
      noted('Notes that an agent gets at once', 'question', num(RUNNER_DATA_LIMITS.notes), 'those that fit come first, and it is said that there are more'),
      row('How long the record of the questions is kept', 'question', `${num(d.questionsKeptDays)} days`, 'it is deleted'),
      asks('The length of a question to the company map', 'question', `${num(MAP_ASK_LIMITS.questionChars)} characters`, invalid),
      asks('Questions that a question goes on from', 'question', num(MAP_ASK_LIMITS.follows), 'the older ones are not told to the model'),
      asks('How long a question to the company map is worked on', 'question', duration(MAP_ASK_SECONDS), 'it ends with `timeout`, and can be asked once more'),
      asks('Questions to the company map that are kept', 'person', `${num(MAP_ASK_LIMITS.kept)}, for ${num(MAP_ASK_LIMITS.keptDays)} days`, 'the oldest ones are deleted'),
    ],
  }
}

/** CMP-3's sources of the company map (docs/cloud/company-map-sources.md). */
function sourcesArea(): LimitArea {
  const s = COMPANY_SOURCE_LIMITS
  const c = COMPANY_MAP_CHANGE_LIMITS
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'CMP-3' })
  const change = (...[what, key, limit, over]: Parameters<typeof row>): Limit => ({ ...row(what, key, limit, over), owner: 'CMP-8' })
  return {
    title: 'Sources of the company map',
    intro: 'CMP-3 ([company-map-sources.md](company-map-sources.md)): the systems of a company that can be asked, whoever reaches them.',
    limits: [
      row('Sources', 'organisation', num(s.sources), '422 `limit_reached` (`details.limit`: `company_sources`); a database of Cowork can still be connected, and waits outside the list'),
      row('Ways to one source', 'source', num(s.ways), '422 `limit_reached` (`details.limit`: `company_source_ways`)'),
      row('Name and sentence of a source', 'source', `${num(s.nameChars)} and ${num(s.aboutChars)} characters`, '400 `validation_failed`'),
      row('People who see a source that only Runtimes reach', 'source', num(s.people), '400 `validation_failed`'),
      row('What waits for a word, in one answer', 'organisation', num(s.found), 'the first ones are given, and how many there are'),
      change('Changes of one source, in one answer', 'source', num(c.changes), 'the first ones are given, and how many there are'),
      change('Entries that are named at a change', 'source', num(c.hits), 'the first ones are given, and how many there are'),
      change('New tables that are named', 'source', `${num(c.tables)}, for ${num(c.newDays)} days`, 'the first ones are given, and how many there are; after that time a table is not new any more'),
      change('How long an entry stays in use while somebody is asked about a type', 'entry', '7 days', 'it is outdated, and gives no answer ([when a source changes](company-map-changes.md))'),
    ],
  }
}

/** CMP-1: the company map (docs/cloud/company-map.md). */
function companyMapArea(): LimitArea {
  const m = COMPANY_MAP_LIMITS
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'CMP-1' })
  const invalid = '400 `validation_failed`'
  return {
    title: 'The company map',
    intro: 'CMP-1 ([company-map.md](company-map.md)): what the map of an organisation takes, and what one request may ask for.',
    limits: [
      row('Entries, without those that somebody took out', 'organisation', num(m.entries), '422 `limit_reached` (`details.limit`: `company_map_entries`)'),
      row('The size of an entry, and of everything that a program sends at once', 'request', `${bytes(m.entryBytes)} and ${bytes(m.draftBytes)}`, '413 `payload_too_large`; an entry of a program that is larger is left out and counted'),
      row('Entries on one page of the list', 'request', num(m.page), invalid),
      row('Entries that are decided together', 'request', num(m.together), invalid),
      row('Decisions of the past in one answer', 'request', num(m.history), 'the answer says that there are more'),
      row('Open pages that hear what changes', 'person and instance', num(m.streams), '429 `limit_reached` (`details.limit`: `company_map_streams`)'),
      row('Changes that an open page is told one by one', 'moment', num(COMPANY_MAP_EVENTS_AT_ONCE), 'it is told to read the map again'),
      { ...row('Files that changed in the home of the map since the last look', 'commit', num(COMPANY_MAP_HOME_LIMITS.files), 'nothing of it comes in, and the page says so (`too_many`): bring the map in as an archive first'), owner: 'USE-9' },
      { ...row('Time between two looks at the home of the map, when nobody tells of a push', 'organisation', `${COMPANY_MAP_HOME_LIMITS.lookMinutes} min`, '**Look now** on its page'), owner: 'USE-9' },
      row('The length of a reason, of the name of an area and of a search', 'request', `${num(m.note)}, ${num(m.areaChars)} and ${num(m.searchChars)} characters`, invalid),
      { ...row('Boxes of the graph that are moved at once', 'request', num(COMPANY_MAP_GRAPH_LIMITS.places), invalid), owner: 'GRF-1' },
      { ...row('Entries of which the graph says at once what is in them', 'request', num(COMPANY_MAP_GRAPH_LIMITS.whole), 'with more it comes short, and `…/graph/parts` says it of the ones that are asked for'), owner: 'GRF-5' },
      { ...row('Entries that are asked for in `…/graph/parts`, and those of one answer', 'request', `${num(COMPANY_MAP_GRAPH_LIMITS.textsOf)} and ${num(COMPANY_MAP_GRAPH_LIMITS.near)}`, '400 `validation_failed`; `more`: read the graph'), owner: 'GRF-5' },
      { ...row('People who look at the graph at the same time and are named, and entries that one of them has open', 'organisation', `${num(COMPANY_MAP_GRAPH_LIMITS.lookers)} and ${num(COMPANY_MAP_GRAPH_LIMITS.opened)}`, 'the rest is counted'), owner: 'GRF-5' },
      { ...row('Entries that somebody changed in the graph and saves at once', 'request', num(m.saved), invalid), owner: 'GRF-2' },
      { ...row('What hangs on an entry that somebody changes in the graph', 'request', `${num(COMPANY_MAP_GRAPH_LIMITS.texts)} entries and ${bytes(COMPANY_MAP_GRAPH_LIMITS.textBytes)}`, '422 `limit_reached` (`details.limit`: `company_map_texts`)'), owner: 'GRF-2' },
    ],
  }
}

/** CMP-6: notes and terms beside the company map (docs/cloud/company-map-notes.md). */
function companyNoteArea(): LimitArea {
  const row = (what: string, key: string, limit: string, window: string, over: string): Limit => ({ what, key, limit, window, over, owner: 'CMP-6' })
  return {
    title: 'Notes and terms for the company map',
    intro: 'CMP-6 ([company-map-notes.md](company-map-notes.md)): how the notes on databases and the terms of Specs are read, and decided about.',
    limits: [
      row('Notes and terms that are read at once', 'organisation', num(NOTES_AT_ONCE), 'minute', 'the rest is read a minute later, the oldest first'),
      row('Notes and terms in one page of the list', 'request', num(COMPANY_NOTE_LIMITS.mostPage), '—', '400 `validation_failed`'),
      row('Asking whoever wrote a note or a term', 'note or term', '1', `${ASK_AGAIN_MS / 3_600_000} hours`, '409 `conflict`, `details.reason`: `asked`'),
    ],
  }
}

/** DRF-4: a model of another program (docs/cloud/company-map-models.md). */
function companyModelArea(): LimitArea {
  const m = COMPANY_MODEL_LIMITS
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'DRF-4' })
  const invalid = '400 `validation_failed`'
  return {
    title: 'Models of other programs for the company map',
    intro: 'DRF-4 ([company-map-models.md](company-map-models.md)): what a model of another program may hold that comes into the map.',
    limits: [
      row('The files of a model', 'file or folder', `${bytes(m.folderBytes)} together, ${num(m.files)} files`, 'the page says so before it reads them; a folder of a repository answers 409 `conflict` (`details.reason`: `too_large` or `too_many_files`)'),
      row('Tables of a model that are looked for', 'request', num(m.tables), invalid),
      row('Entries that come in at once', 'request', `${bytes(COMPANY_MAP_LIMITS.draftBytes)}, as from every program`, '413 `payload_too_large`'),
      row('Models that the map remembers, to bring in a newer file', 'organisation', num(m.models), 'the oldest one goes out of the list, and its entries stay'),
      row('Numbers that are tried in their source', 'request', num(m.tries), `${invalid}; a number for which no time is left says so, and can be tried again`),
    ],
  }
}

/** ONE-3: lists without a common number that are matched (docs/agents/matching.md). */
function mapMatchArea(): LimitArea {
  const m = MAP_MATCH_LIMITS
  const row = (what: string, key: string, limit: string, over: string, owner = 'ONE-3'): Limit => ({ what, key, limit, window: '—', over, owner })
  const says = 'the match ends and says so, with what to do'
  return {
    title: 'Matches of the company map',
    intro: 'ONE-3 ([matching.md](../agents/matching.md)): how large two lists may be that are compared by name, address and phone. Their sources have their own limits, which are kept too.',
    limits: [
      row('Records of each list, when its pairs are found anew for each question', 'match', num(m.rowsAnew), says),
      row('Records of each list, when its pairs are kept', 'match', num(m.rowsKept), says),
      row('Questions to one source for one list', 'match', num(MATCH_QUESTIONS), says),
      row('Pairs on one page', 'request', num(m.pairs), 'the next page has the others'),
      row('Doubtful pairs that are read from both sources at once', 'request', num(m.looks), 'the next request has the others', 'ONE-4'),
      row('Answers after which the program learns from them', 'match', num(TEACHES_EVERY), 'the next ones are counted from 0', 'ONE-4'),
      row('How long the numbers of a match are kept', 'match', `${num(m.keptDays)} days`, 'they are deleted'),
    ],
  }
}

/** DRF-5: answers that somebody called wrong (docs/cloud/company-map-wrong-answers.md). */
function mapWrongArea(): LimitArea {
  const w = MAP_WRONG_LIMITS
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'DRF-5' })
  return {
    title: 'Answers that somebody called wrong',
    intro: 'DRF-5 ([company-map-wrong-answers.md](company-map-wrong-answers.md)): "This is wrong" of an answer about data. The agent looks why with the rights and the limits of whoever said it, as with any other question.',
    limits: [
      row('Answers that one person called wrong and that nobody has looked at yet', 'person', num(w.ofPerson), '422 `limit_reached` (`details.limit`: `company_wrong_answers_person`)'),
      row('The same of an organisation', 'organisation', num(w.open), '422 `limit_reached` (`details.limit`: `company_wrong_answers`)'),
      row('The length of what somebody writes', 'request', `${num(w.saidChars)} characters`, '400 `validation_failed`'),
      row('Changes of the map that the agent tries for one', 'answer', '40 by the program and 10 by the model', 'it says that it found nothing'),
      row('What the model may cost for one', 'answer', 'US$0.50', 'it ends with what it has'),
      row('How long it is kept after it ended', 'answer', `${num(w.keptDays)} days`, 'it is deleted, with what people wrote'),
    ],
  }
}

/** USE-6: numbers that somebody watches (docs/cloud/company-map-watched-numbers.md). */
function watchedNumbersArea(): LimitArea {
  const n = NUMBER_WATCH_LIMITS
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'USE-6' })
  const invalid = '400 `validation_failed`'
  return {
    title: 'Numbers that somebody watches',
    intro: 'USE-6 ([company-map-watched-numbers.md](company-map-watched-numbers.md)): each look asks its number like any other question to the company map, with the rights and the limits of whoever made the watch.',
    limits: [
      row('Watches of one person', 'organisation', num(n.ofPerson), '422 `limit_reached` (`details.limit`: `watched_numbers`)'),
      row('Other people and channels that hear it', 'watch', `${num(n.people)} and ${num(n.rooms)}`, invalid),
      row('The days that its value is over, and the days of silence after it was told', 'watch', `${num(n.days)} and ${num(n.quietDays)}`, invalid),
      row('How long it is tried again when a source is away', 'look', '12 hours, and never into the next look', 'the look is left out, and whoever made the watch is told once'),
      row('How long a look with its value is kept', 'look', `${num(n.looksKeptDays)} days`, 'it is deleted'),
    ],
  }
}

/** PRV-2: questions whose answer somebody knows (docs/cloud/company-map-quality.md). */
function mapQualityArea(): LimitArea {
  const m = MAP_QUALITY_LIMITS
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'PRV-2' })
  const invalid = '400 `validation_failed`'
  return {
    title: 'How right the company map is',
    intro: 'PRV-2 ([company-map-quality.md](company-map-quality.md)): the questions whose answer somebody knows. Asking them is asked and paid for like any other question to the company map.',
    limits: [
      row('Questions with a known answer', 'organisation', num(m.questions), '422 `limit_reached` (`details.limit`: `company_map_questions`)'),
      row('The length of a question', 'request', `${num(m.questionChars)} characters`, invalid),
      row('Rows of a known answer, and the length of a name in it', 'request', `${num(m.rows)}, and ${num(m.labelChars)} characters`, invalid),
      row('Numbers that are right too', 'question', num(m.also), invalid),
      row('Sources that a question needs', 'question', num(m.sources), invalid),
      row('How long it is kept what came out of a question', 'question', `${num(m.keptDays)} days`, 'it is deleted, except what came out last'),
    ],
  }
}

/** DOR-1 and DOR-2: threads that somebody starts from outside the app. Money and threads at once are those of cloud runs, counted together. */
function threadsArea(c: PlatformConfig): LimitArea {
  const [t, a, h] = [COWORK_THREAD_LIMITS, COWORK_THREAD_API_LIMITS, c.handoff]
  const usd = (n: number) => `${n.toFixed(2)} USD`
  const row = (what: string, key: string, limit: string, window: string, over: string, owner = 'DOR-2', variable?: string): Limit => ({ what, key, limit: variable ? withVariable(limit, variable) : limit, window, over, owner, ...(variable && { variables: [variable] }) })
  const named = (status: string, limitKey: string) => `${status} (\`details.limitKey\`: ${code(limitKey)}) with \`details.resetsAt\``
  const invalid = '400 `validation_failed`'
  return {
    title: 'Threads from outside',
    intro:
      'DOR-1 ([threads-from-outside.md](threads-from-outside.md)) and DOR-2 ([api-threads.md](api-threads.md)), DOR-4 ([chat-programs.md](chat-programs.md)): every way to start a thread from outside the app has the same limits. ' +
      'The budgets and the threads at once are those of cloud runs of work items, and both are counted together.',
    limits: [
      row('Threads that one API token starts', 'token', num(c.coworkThreads.tokenLimits.perHour), '1 h', named('429 `rate_limited`', 'cowork_threads.token_hour'), 'DOR-2', 'COWORK_THREADS_PER_TOKEN_PER_HOUR'),
      row('Threads that one API token starts', 'token', num(c.coworkThreads.tokenLimits.perDay), '1 day', named('429 `rate_limited`', 'cowork_threads.token_day'), 'DOR-2', 'COWORK_THREADS_PER_TOKEN_PER_DAY'),
      row('Threads and cloud runs that one person starts', 'person', num(h.personRunsPerHour), '1 h', named('429 `rate_limited`', 'cowork_threads.person_hour'), 'DOR-1', 'HND_CLOUD_RUNS_PER_PERSON_PER_HOUR'),
      row("A thread's budget when the call names none", 'thread', usd(h.defaultBudgetUsd), '—', 'the thread stops at it', 'DOR-1', 'HND_CLOUD_RUN_DEFAULT_BUDGET_USD'),
      row("A thread's budget", 'thread', usd(h.maxBudgetUsd), '—', '422 `budget_invalid` (`details.max`)', 'DOR-1', 'HND_CLOUD_RUN_MAX_BUDGET_USD'),
      row('Cost of threads and cloud runs', 'organisation', usd(h.orgDailyBudgetUsd), '1 day (UTC)', named('402 `quota_exceeded`', 'cowork_threads.daily_budget'), 'DOR-1', 'HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD'),
      row('Threads and cloud runs at work', 'organisation', num(h.activePerOrg), 'at once', 'the next one waits, as `queued`', 'DOR-1', 'HND_CLOUD_RUNS_ACTIVE_PER_ORG'),
      row('Threads and cloud runs that wait', 'organisation', num(t.waitingPerOrg), 'at once', '402 `quota_exceeded` (`details.limitKey`: `cowork_threads.waiting`)', 'DOR-1'),
      row('Messages that wait for one thread', 'thread', num(t.waitingMessages), 'at once', '409 `conflict` (`details.reason`: `too_many_waiting`)', 'DOR-1'),
      row('How long `waitFor=change` waits', 'call', `${num(a.waitMax)} s; ${num(a.wait)} s when the call names none`, '—', `${invalid}; at the end of the time the thread comes back as it stands`),
      row('Time that a call waits which starts a thread or writes to one, while others of the organisation do so', 'organisation', `${num(TURN_WAIT_MS / 1000)} s`, '—', '429 `rate_limited` with `Retry-After` (`details.limitKey`: `cowork_threads.turns`)'),
      row('Calls that wait for a change', 'caller', num(WAITING_PER_CALLER), 'at once', '429 `rate_limited` (`details.limitKey`: `cowork_threads.waiting_calls`)'),
      row('Calls that wait for a change', 'instance', num(WAITING_PER_PROGRAM), 'at once', 'the same'),
      row('Workspaces of a service token', 'token', num(a.tokenWorkspaces), '—', invalid),
      row('Hosts that may hear of changes', 'organisation', num(a.callbackHosts), '—', '409 `conflict` (`details.reason`: `too_many_hosts`)'),
      row('The length of `callbackUrl`', 'thread', `${num(a.callbackUrl)} characters`, '—', invalid),
      row('How long the address of a caller has to answer', 'call', '10 s', '—', 'the call is tried again'),
      row('How long a call that nobody takes is tried again', 'change', '1 day: after 10 s, 30 s, 1, 5, 15 and 30 minutes, then each hour', '—', 'it is given up, and the list of calls says so'),
      row('Chat programs', 'organisation', num(CHAT_PROGRAM_LIMITS.programs), '—', '402 `quota_exceeded` (`details.limitKey`: `cowork_chat.programs`)', 'DOR-4'),
      row('What a chat program sends', 'chat program', num(CHAT_EVENTS_PER_MINUTE), '1 minute', '429 `rate_limited` with `Retry-After`', 'DOR-4'),
      row('How late a message to the bot may arrive', 'message', duration(CHAT_TOO_OLD_MS / 1000), '—', 'nothing is done, and the bot says so', 'DOR-4'),
      row('A link that connects an account in a chat program', 'account', '10 minutes; 5 tries of its number', '—', 'the bot sends a new one, after wrong numbers only an hour later', 'DOR-4'),
      row('People that are named for a channel', 'channel', num(CHAT_PROGRAM_LIMITS.named), '—', invalid, 'DOR-4'),
      row('Questions for a number', 'channel', num(CHAT_DATA_LIMITS.roomDay), '24 hours', 'the bot says so, once an hour to each person', 'USE-4'),
      row('Questions for a number in chat programs', 'person', num(CHAT_DATA_LIMITS.personDay), '24 hours', 'the bot says so, once an hour', 'USE-4'),
      row('People in a channel whose rights are looked at for an answer', 'channel', num(MOST_READERS), '—', 'the answer goes to the person who asked, alone', 'USE-4'),
    ],
  }
}

function studioArea(): LimitArea {
  const s = STUDIO_PROJECT_LIMITS
  const m = STUDIO_MAP_LIMITS
  const g = STUDIO_GIT_LIMITS
  const [t, ts] = [STUDIO_TESTS_LIMITS, STUDIO_TEST_SETS_LIMITS]
  const a = STUDIO_ASSISTANT_LIMITS
  const e = STUDIO_RELEASE_LIMITS
  const o = STUDIO_STORE_LIMITS
  const given = STUDIO_GIVEN_LIMITS
  const y = STUDIO_REGISTRY_LIMITS
  const v = STUDIO_VALUES_LIMITS
  const row = (what: string, key: string, limit: string, over: string): Limit => ({ what, key, limit, window: '—', over, owner: 'STU-2' })
  const reached = (limit: string) => `422 \`limit_reached\` (\`details.limit\`: ${code(limit)})`
  const files = '400 `validation_failed` naming each file'
  return {
    title: 'Studio',
    intro: 'STU-2: projects, and the packages of agents in them. STU-3: the assistant that writes them. ONT-6: the review of their business maps. STU-11: their folders in Git. STU-12: the Runtimes that are connected. EVL-4: the settled cases that a project tests with. STU-10: tries of a draft.',
    limits: [
      row('Projects not deleted', 'organisation', num(s.projects), reached('studio_projects_per_org')),
      row('Versions', 'project', num(s.versions), `the oldest ones from the middle of a sitting go into the next one that stays; when nothing can go, ${reached('studio_versions_per_project')}`),
      row('Number of the newest version', 'project', num(s.versionNumber), reached('studio_versions_per_project')),
      row('Files of a package, and their size together', 'version', `${num(s.files)} and ${bytes(s.packageBytes)}`, '422 `limit_reached` (`details.limit`: `studio_files_per_package` or `studio_package_bytes`)'),
      row('One file, and the characters of its path', 'file', `${bytes(s.fileBytes)} and ${num(s.path)}`, files),
      row('What all versions store together (a version stores only the files it changed)', 'project', bytes(s.storedBytes), reached('studio_stored_bytes')),
      row('Places of a conflict that an answer names, and the characters of a value in it', 'answer', `${num(s.conflicts)} and ${num(s.conflictValueChars)}`, 'the answer counts all of them, and says that a value is long'),
      row('A deleted project can be brought back', 'project', duration(s.deletedDays * 86_400), 'it is gone, with all its versions'),
      { what: 'How often the assistant may propose files in one answer', key: 'answer', limit: num(a.rounds), window: '—', over: 'the assistant is told to end, and the person sees what is still wrong', owner: 'STU-3' },
      { what: 'Files that a draft of the assistant changes, and their size together', key: 'chat', limit: `${num(a.draftFiles)} and ${bytes(a.draftBytes)}`, window: '—', over: 'the assistant is told, and the draft stays as it was', owner: 'STU-3' },
      { what: 'Characters of a message to the assistant, and of an answer', key: 'message', limit: `${num(a.messageChars)} and ${num(a.answerChars)}`, window: '—', over: '400 `validation_failed`; an answer is cut', owner: 'STU-3' },
      { what: 'Messages of a chat with the assistant', key: 'chat', limit: num(a.messages), window: '—', over: '409 `chat_full`', owner: 'STU-3' },
      { what: "A person's chats with the assistant", key: 'person and project', limit: num(a.chats), window: '—', over: reached('studio_chats'), owner: 'STU-3' },
      { what: 'A document for the assistant', key: 'file', limit: bytes(a.documentBytes), window: '—', over: '413 `payload_too_large`', owner: 'STU-3' },
      { what: 'Documents of a chat with the assistant, and their characters together', key: 'chat', limit: `${num(a.documents)} and ${num(a.documentChars)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `studio_documents_per_chat` or `studio_document_chars`)', owner: 'STU-3' },
      { what: 'Findings of the check in an answer about a draft', key: 'answer', limit: num(a.findings), window: '—', over: 'the answer counts all of them', owner: 'STU-3' },
      { what: 'Entries on one page of the list of a business map', key: 'page', limit: num(m.page), window: '—', over: '400 `validation_failed`; the page says where the next one begins', owner: 'ONT-6' },
      { what: 'Entries of a business map, without those that a person took out', key: 'project', limit: num(m.entries), window: '—', over: reached('studio_map_entries_per_project'), owner: 'ONT-6' },
      { what: 'One entry that comes into a business map with a file or from a program', key: 'entry', limit: `${m.entryBytes / 1024 / 1024} MB`, window: '—', over: 'left out and counted in the answer (`notReadable`); the others come in', owner: 'ONT-6' },
      { what: 'Drafts in one import, and the guesses, questions and warnings of one of them', key: 'request', limit: `${num(m.entries)} and ${num(m.points)}`, window: '—', over: '400 `validation_failed`', owner: 'ONT-6' },
      { what: 'Tools of a service in one round of better texts, and texts that are taken over in one request', key: 'request', limit: `${num(STUDIO_TOOL_TEXTS_LIMITS.calls)} and ${num(STUDIO_TOOL_TEXTS_LIMITS.page)}`, window: '—', over: '400 `validation_failed`; every open proposal of a round goes in one request', owner: 'TOL-3' },
      { what: 'Entries that one click approves together', key: 'request', limit: num(m.together), window: '—', over: '400 `validation_failed`', owner: 'ONT-6' },
      { what: 'Characters of the reason or the note of a decision', key: 'decision', limit: num(m.note), window: '—', over: '400 `validation_failed`', owner: 'ONT-6' },
      { what: 'Decisions, problems and changed fields in the answer about one entry', key: 'answer', limit: `${num(m.history)}, ${num(m.problems)} and ${num(m.changes)}`, window: '—', over: 'the others are left out', owner: 'ONT-6' },
      { what: 'Approvals that are marked as very fast in the list of who approved how many, and in the audit log', key: 'person and project', limit: num(m.fastApprovals), window: duration(m.fastSeconds), over: 'nothing is refused', owner: 'ONT-6' },
      { what: 'Characters of a folder in a repository and of the name of a branch', key: 'project', limit: `${num(g.folder)} and ${num(g.branch)}`, window: '—', over: '400 `validation_failed`', owner: 'STU-11' },
      { what: 'Versions whose commits an answer about Git names, and the files and places in it', key: 'answer', limit: `${num(g.commits)} and ${num(g.names)}`, window: '—', over: 'the answer counts all of them', owner: 'STU-11' },
      { what: 'Looks at a repository whose Git host does not tell of a push', key: 'project', limit: '1', window: duration(g.lookMinutes * 60), over: 'a person can ask for a look at once', owner: 'STU-11' },
      { what: 'Sets of settled cases', key: 'project', limit: num(t.sets), window: '—', over: reached('studio_test_sets_per_project'), owner: 'EVL-4' },
      { what: 'Settled cases of all sets, and their size together', key: 'project', limit: `${num(t.cases)} and ${bytes(t.storedBytes)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `studio_test_cases_per_project` or `studio_test_cases_bytes`)', owner: 'EVL-4' },
      { what: 'A file of settled cases, and what went into one case', key: 'file', limit: `${bytes(t.fileBytes)} and ${bytes(t.caseBytes)}`, window: '—', over: '413 `payload_too_large` for the file; a larger case is a row that cannot be used', owner: 'EVL-4' },
      { what: 'A test set as a file, as it stands on a disk and packed for the way, and one real run in a set', key: 'file', limit: `${bytes(ts.fileBytes)}, ${bytes(ts.packedBytes)} and ${bytes(t.runBytes)}`, window: '—', over: '400 `validation_failed` or 413 `payload_too_large` for the file; a larger run is a line that cannot be used', owner: 'EVA-6' },
      { what: 'Lines of each list in the answer to a look at a saved test set, and problems of a proposed one', key: 'answer', limit: `${num(ts.shown)} and ${num(ts.problems)}`, window: '—', over: 'the answer counts all of them', owner: 'EVA-6' },
      { what: 'A set of real runs that a Runtime began to send and whose other parts do not come', key: 'set', limit: '1', window: duration(90 * 86_400), over: 'deleted with the next set for the project. The Runtime can send it again', owner: 'EVA-6' },
      { what: 'Cases of the sample that a person looks at, and unusable rows and possible names in the answer', key: 'answer', limit: `${num(t.sample)}, ${num(t.unusable)} and ${num(t.names)}`, window: '—', over: 'the answer counts all of them', owner: 'EVL-4' },
      { what: 'Cases on one page, and cases that one click locks', key: 'request', limit: `${num(t.page)} and ${num(t.locks)}`, window: '—', over: '400 `validation_failed`', owner: 'EVL-4' },
      { what: 'Open cases of test sets that run with the tests of a release, together with the locked ones and the real runs, and their size', key: 'run of the tests', limit: `${num(t.releaseCases)} and ${bytes(t.releaseBytes)}`, window: '—', over: 'the locked ones and the real runs run all the same; open ones without room do not run, and the page of the set and of the releases count them (`noRoom`)', owner: 'EVA-6' },
      { what: 'Reading a file, running the cases of the rules, or making the tests of the rules', key: 'request', limit: '25 seconds', window: '—', over: '400 `validation_failed` (`details.reason`: `too_long`); the page is shown without what no test touches', owner: 'EVL-4' },
      { what: 'Characters of what somebody writes about a release, and of the name of a signing key', key: 'request', limit: `${num(e.words)} and ${num(e.keyName)}`, window: '—', over: '400 `validation_failed`', owner: 'STU-8' },
      { what: 'A test report that somebody adds', key: 'file', limit: bytes(e.reportBytes), window: '—', over: '400 `validation_failed`; 413 `payload_too_large` for a request over 15 MiB', owner: 'STU-8' },
      { what: 'Test reports of a project that are kept', key: 'project', limit: num(e.reports), window: '—', over: 'the oldest one that belongs to no release goes', owner: 'STU-8' },
      { what: 'Sign-in before a person approves or signs a release, makes a signing key or allows an exception', key: 'person', limit: `not older than ${num(e.recentMinutes)} minutes`, window: '—', over: '401 `reauth_required`', owner: 'STU-8' },
      { what: 'Days that a test report counts at most, when an organisation says so, and that an exception from a rule of the tests lasts', key: 'organisation; exception', limit: `1 to ${num(e.reportDays)}; ${num(e.exceptionDays)}`, window: '—', over: '400 `validation_failed`', owner: 'STU-8' },
      { what: 'Agents that the list of all agents looks at', key: 'organisation', limit: num(STUDIO_AGENTS_LIMITS.looked), window: '—', over: 'those of the projects that changed last are in it, and the page says that there are more', owner: '#1770' },
      { what: 'Agents that one request puts into a folder, gives a tag or somebody who answers for them, and agents on one page of the list', key: 'request', limit: `${num(y.atOnce)} and ${num(y.page)}`, window: '—', over: '400 `validation_failed`; the page says where the next one begins', owner: 'LIB-1' },
      { what: 'Folders for agents', key: 'organisation', limit: num(y.folders), window: '—', over: reached('studio_registry_folders'), owner: 'LIB-1' },
      { what: 'Tags of an agent, and the characters of one', key: 'agent', limit: `${num(y.tags)} and ${num(y.tag)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `studio_agent_tags`); 400 `validation_failed` for the characters', owner: 'LIB-1' },
      { what: 'Agents of other platforms', key: 'organisation', limit: num(y.outside), window: '—', over: reached('studio_registry_outside'), owner: 'LIB-1' },
      { what: 'The card of an agent of another platform, and the skills in it that are kept', key: 'card', limit: `${bytes(y.card)} and ${num(y.skills)}`, window: '—', over: '400 `validation_failed` (`details.reason`: `too_large`); the other skills are left out', owner: 'LIB-1' },
      { what: 'Asking an agent of another platform for its card', key: 'agent', limit: '1', window: duration(y.askMinutes * 60), over: 'the next one waits', owner: 'LIB-1' },
      { what: 'Lists of agents that a person keeps', key: 'person and organisation', limit: num(y.views), window: '—', over: reached('studio_registry_views'), owner: 'LIB-1' },
      { what: 'Choices that a filter of the list offers', key: 'answer', limit: num(y.choices), window: '—', over: 'those with the most agents are offered', owner: 'LIB-1' },
      { what: 'Notes that every agent of an organisation has', key: 'organisation', limit: num(v.fields), window: '—', over: reached('studio_registry_fields'), owner: 'BLD-3' },
      { what: 'Notes that one agent has of its own beside them', key: 'agent', limit: num(v.own), window: '—', over: reached('studio_agent_notes'), owner: 'BLD-3' },
      { what: 'Characters of the name of a note, of its value, and of one choice', key: 'note', limit: `${num(v.name)}, ${num(v.text)} and ${num(v.choice)}`, window: '—', over: '400 `validation_failed`', owner: 'BLD-3' },
      { what: 'Choices of a note, and those that one agent can have at once', key: 'note', limit: `${num(v.choices)} and ${num(v.chosen)}`, window: '—', over: '400 `validation_failed`', owner: 'BLD-3' },
      { what: 'Notes that one request writes', key: 'request', limit: num(v.atOnce), window: '—', over: '400 `validation_failed`', owner: 'BLD-3' },
      { what: 'What a note was before', key: 'note', limit: num(v.history), window: '—', over: 'the oldest one goes', owner: 'BLD-3' },
      { what: 'A file with notes about agents: its size, its rows and its columns', key: 'file', limit: `${bytes(v.fileBytes)}, ${num(v.fileRows)} and ${num(v.fileColumns)}`, window: '—', over: '400 `validation_failed` (`details.reason`); 413 `payload_too_large`', owner: 'BLD-3' },
      { what: 'Rows with a mistake that the look at such a file names', key: 'answer', limit: num(v.fileWrong), window: '—', over: 'the answer counts all of them', owner: 'BLD-3' },
      { what: 'Values of a filter of the list, and columns that a person puts into it', key: 'request', limit: `${num(y.values)} and ${num(v.columns)}`, window: '—', over: '400 `validation_failed`', owner: 'BLD-3' },
      { what: 'Projects in the app store, those that were taken out too', key: 'organisation', limit: num(o.entries), window: '—', over: reached('studio_store_entries'), owner: '#1775' },
      { what: 'What all versions in the app store have together', key: 'organisation', limit: bytes(o.storedBytes), window: '—', over: reached('studio_store_bytes'), owner: '#1775' },
      { what: 'Approved versions of a project in the app store that are kept', key: 'project in the store', limit: num(o.versions), window: '—', over: 'the oldest one goes. What was made from it stays, and nobody can compare it with a newer one', owner: '#1775' },
      { what: 'Characters of what is new in a version of the app store, and of the reason of a refusal', key: 'version', limit: `${num(o.note)} and ${num(o.reason)}`, window: '—', over: '400 `validation_failed`', owner: '#1775' },
      { what: 'Places in the files that a refusal of the app store names', key: 'answer', limit: num(o.places), window: '—', over: 'the answer counts all of them', owner: '#1775' },
      { what: 'Projects that an organisation gives to others at the same time', key: 'organisation', limit: num(given.projects), window: '—', over: reached('studio_given_projects'), owner: 'LIB-4' },
      { what: 'What all versions of them have together', key: 'organisation', limit: bytes(given.storedBytes), window: '—', over: reached('studio_given_bytes'), owner: 'LIB-4' },
      { what: 'Approved versions of such a project that are kept', key: 'project', limit: num(given.versions), window: '—', over: 'the oldest one goes. What was made from it stays, and nobody can compare it with a newer one', owner: 'LIB-4' },
      { what: 'Characters of what is new in a version, of a report about a project, and of the reason of a refusal or an end', key: 'version; report', limit: `${num(given.note)}, ${num(given.words)} and ${num(given.reason)}`, window: '—', over: '400 `validation_failed`', owner: 'LIB-4' },
      { what: 'Reports about one project that Nexgile has not answered', key: 'organisation and project', limit: num(given.reports), window: '—', over: reached('studio_given_reports'), owner: 'LIB-4' },
      { what: 'Projects of other organisations on one page, and projects on one page of those at Nexgile who check', key: 'request', limit: `${num(given.page)} and ${num(given.checks)}`, window: '—', over: 'the page says where the next one begins', owner: 'LIB-4' },
      { what: 'Shared texts', key: 'organisation', limit: num(STUDIO_TEXT_LIMITS.texts), window: '—', over: reached('studio_texts'), owner: '#1771' },
      { what: 'Characters of a shared text, and of the words that say when to read it', key: 'text', limit: `${num(STUDIO_TEXT_LIMITS.text)} and ${num(STUDIO_TEXT_LIMITS.description)}`, window: '—', over: '400 `validation_failed`', owner: '#1771' },
      { what: 'Versions of a shared text that are kept', key: 'text', limit: num(STUDIO_TEXT_LIMITS.versions), window: '—', over: 'the oldest one goes, but none that a project has', owner: '#1771' },
      { what: 'Skills in the library, the shared texts among them, with the switch `studio.gaps.lib`', key: 'organisation', limit: num(STUDIO_SKILL_LIMITS.skills), window: '—', over: reached('studio_texts'), owner: 'LIB-2' },
      { what: 'Files of a skill with its text, what they have together, and one of them', key: 'version', limit: `${num(STUDIO_SKILL_LIMITS.files)}, ${bytes(STUDIO_SKILL_LIMITS.bytes)} and ${bytes(s.fileBytes)}`, window: '—', over: '400 `validation_failed`, with the file and the reason', owner: 'LIB-2' },
      { what: 'Files of all skills in all versions that are kept', key: 'organisation', limit: bytes(STUDIO_SKILL_LIMITS.storedBytes), window: '—', over: reached('studio_skill_bytes'), owner: 'LIB-2' },
      { what: 'Projects that a skill names, when it is not for everybody', key: 'skill', limit: num(STUDIO_SKILL_LIMITS.projects), window: '—', over: '400 `validation_failed`', owner: 'LIB-2' },
      { what: 'Skills that a look into a repository shows, and the files and bytes that it reads', key: 'request', limit: `${num(STUDIO_SKILL_LIMITS.found)}; ${num(LOOK_LIMITS.files)} and ${bytes(LOOK_LIMITS.bytes)}`, window: '—', over: 'the page says that there are more', owner: 'LIB-2' },
      { what: 'Lines of the list of addresses from which skills may come, and characters of one', key: 'organisation; line', limit: `${num(STUDIO_SKILL_SOURCE_LIMITS.allowed)}; ${num(STUDIO_SKILL_SOURCE_LIMITS.allowedLine)}`, window: '—', over: '400 `validation_failed`', owner: 'BLD-7' },
      { what: 'Skills that come in, or are decided about, with one press', key: 'request', limit: num(STUDIO_SKILL_SOURCE_LIMITS.atOnce), window: '—', over: '400 `validation_failed`', owner: 'BLD-7' },
      { what: 'Characters of a link to a repository', key: 'request', limit: num(STUDIO_SKILL_SOURCE_LIMITS.address), window: '—', over: '400 `validation_failed`', owner: 'BLD-7' },
      { what: 'Looks at a repository from which skills came, whatever their number', key: 'organisation and repository', limit: 'one', window: '1 day', over: 'a person can look at once', owner: 'BLD-7' },
      { what: 'What a person sends as a skill, its files as Base64', key: 'request', limit: bytes(STUDIO_SKILL_LIMITS.requestBytes), window: '—', over: '413 `payload_too_large`', owner: 'LIB-2' },
      { what: 'People and groups that a project names', key: 'project', limit: num(STUDIO_ACCESS_LIMITS.entries), window: '—', over: reached('studio_access_entries'), owner: 'ORG-1' },
      { what: 'Groups that an organisation makes, and people in one of them', key: 'organisation; group', limit: `${num(STUDIO_ACCESS_LIMITS.groups)}; ${num(STUDIO_ACCESS_LIMITS.groupPeople)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `org_groups` or `org_group_people`)', owner: 'ORG-1' },
      { what: 'Characters of the name of a group, of the words about it, and of the reason to let oneself into a project', key: 'request', limit: `${num(STUDIO_ACCESS_LIMITS.groupName)}, ${num(STUDIO_ACCESS_LIMITS.groupDescription)} and ${num(STUDIO_ACCESS_LIMITS.reason)}`, window: '—', over: '400 `validation_failed`', owner: 'ORG-1' },
      { what: 'People and groups on one page of a list, and those that a search answers with', key: 'answer', limit: `${num(STUDIO_ACCESS_LIMITS.page)} and ${num(STUDIO_ACCESS_LIMITS.found)}`, window: '—', over: 'the page says that there are more', owner: 'ORG-1' },
      { what: 'Characters of a version of the content rules of an organisation, as JSON', key: 'version', limit: num(STUDIO_CONTENT_RULES_LIMITS.rulesChars), window: '—', over: '400 `validation_failed`', owner: 'SAF-1' },
      { what: 'Versions of these content rules that somebody writes at the same time', key: 'organisation', limit: '1', window: '—', over: '409 `conflict` (`details.reason`: `has_draft`)', owner: 'SAF-1' },
      { what: 'Characters of why a version of them is as it is, and of what the reviewer says', key: 'request', limit: num(STUDIO_CONTENT_RULES_LIMITS.words), window: '—', over: '400 `validation_failed`', owner: 'SAF-1' },
      { what: 'Lines of a difference between two versions of them', key: 'answer', limit: num(STUDIO_CONTENT_RULES_LIMITS.changes), window: '—', over: 'the answer says how many more there are', owner: 'SAF-1' },
      { what: 'Files for an assessor, and their size together', key: 'assessment', limit: `${num(STUDIO_RULE_PAPERS_LIMITS.files)} and ${bytes(STUDIO_RULE_PAPERS_LIMITS.bytes)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `studio_rule_papers` or `studio_rule_paper_bytes`)', owner: 'GRD-3' },
      { what: 'Points that such a file shows', key: 'file', limit: num(STUDIO_RULE_PAPERS_LIMITS.pointsOfFile), window: '—', over: '400 `validation_failed`', owner: 'GRD-3' },
      { what: 'Characters of why a control of a standard stands as somebody says', key: 'control', limit: num(STUDIO_RULE_PAPERS_LIMITS.reason), window: '—', over: '400 `validation_failed`', owner: 'GRD-3' },
      { what: 'Tests of real cases that wait for a person, and the size of one', key: 'project; test', limit: `${num(STUDIO_CASE_TEST_LIMITS.open)}; ${bytes(STUDIO_CASE_TEST_LIMITS.testBytes)}`, window: '—', over: 'Studio does not take it: the Runtime keeps it, says why, and sends it again', owner: 'QUA-3' },
      { what: 'Such tests that were taken over or declined, and are kept', key: 'project', limit: num(STUDIO_CASE_TEST_LIMITS.decided), window: '—', over: 'the oldest one goes. What was taken over stays in the project', owner: 'QUA-3' },
      { what: 'Test reports whose numbers are kept for the trend, and the tests of one whose outcome is', key: 'project; report', limit: `${num(STUDIO_TREND_LIMITS.reports)}; ${num(STUDIO_TREND_LIMITS.tests)}`, window: '—', over: 'the numbers of the oldest report go, unless a release has it; of a larger report nobody can say which test began to fail', owner: 'QUA-6' },
      { what: 'Marked cases of a step that decides between classes, and what they have together', key: 'step', limit: `${num(STUDIO_CLASS_LIMITS.cases)} and ${bytes(STUDIO_CLASS_LIMITS.caseBytes)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `studio_class_cases` or `studio_class_case_bytes`)', owner: 'FLW-6' },
      { what: 'Characters of such a case', key: 'case', limit: num(STUDIO_CLASS_LIMITS.caseChars), window: '—', over: '400 `validation_failed`', owner: 'FLW-6' },
      { what: 'Measurements of the scores of a step that are kept', key: 'step', limit: num(STUDIO_CLASS_LIMITS.measurements), window: '—', over: 'the oldest measurement goes', owner: 'FLW-6' },
      { what: 'Decision tables in the library', key: 'organisation', limit: num(STUDIO_DECISION_TABLE_LIMITS.tables), window: '—', over: reached('studio_decision_tables'), owner: 'FLW-4' },
      { what: 'Versions of a decision table that are kept', key: 'table', limit: num(STUDIO_DECISION_TABLE_LIMITS.versions), window: '—', over: 'the oldest one goes, but not the one that projects can take, and none that a project has', owner: 'FLW-4' },
      { what: 'Entries that a project takes from the company map or gives to it in one step, without those that come along', key: 'request', limit: num(STUDIO_COMPANY_MAP_LIMITS.chosen), window: '—', over: '400 `validation_failed`', owner: 'CMP-5' },
      { what: 'Places that both the project and the company map changed, about which a person decides in one step', key: 'request', limit: num(STUDIO_COMPANY_MAP_LIMITS.decisions), window: '—', over: '400 `validation_failed`', owner: 'CMP-5' },
      { what: 'Designs of emails', key: 'organisation', limit: num(STUDIO_MAIL_DESIGN_LIMITS.designs), window: '—', over: reached('studio_mail_designs'), owner: 'STP-3' },
      { what: 'Versions of a design of emails that are kept', key: 'design', limit: num(STUDIO_MAIL_DESIGN_LIMITS.versions), window: '—', over: 'the oldest one goes', owner: 'STP-3' },
      { what: 'Pages that may stand in front of the page for people outside', key: 'organisation', limit: num(STUDIO_MAIL_DESIGN_LIMITS.fronts), window: '—', over: reached('studio_mail_fronts'), owner: 'STP-3' },
      { what: 'Judges that an organisation writes', key: 'organisation', limit: num(STUDIO_JUDGE_LIMITS.judges), window: '—', over: reached('studio_judges'), owner: 'QUA-1' },
      { what: 'Versions of a judge that are kept', key: 'judge', limit: num(STUDIO_JUDGE_LIMITS.versions), window: '—', over: 'the oldest one goes, but none that a project has', owner: 'QUA-1' },
      { what: 'Answers that people mark for a judge, and what they have together', key: 'judge', limit: `${num(STUDIO_JUDGE_LIMITS.answers)} and ${bytes(STUDIO_JUDGE_LIMITS.answerBytes)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `studio_judge_answers` or `studio_judge_answer_bytes`)', owner: 'QUA-1' },
      { what: 'Characters of such an answer, and of each text that belongs to it', key: 'text', limit: num(STUDIO_JUDGE_LIMITS.answerChars), window: '—', over: '400 `validation_failed`', owner: 'QUA-1' },
      { what: 'Measurements of a judge that are kept, and how often it looks at each answer in one of them', key: 'judge; measurement', limit: `${num(STUDIO_JUDGE_LIMITS.measurements)}; ${num(STUDIO_JUDGE_LIMITS.times)}`, window: '—', over: 'the oldest measurement goes; 400 `validation_failed`', owner: 'QUA-1' },
      { what: 'Simulated users, wishes and conversations of a round, and the conversations at once', key: 'round', limit: `${num(STUDIO_ROUND_LIMITS.users)}, ${num(STUDIO_ROUND_LIMITS.wishes)} and ${num(STUDIO_ROUND_LIMITS.conversations)}; ${num(STUDIO_ROUND_LIMITS.atOnce)}`, window: '—', over: '400 `validation_failed`', owner: 'QUA-4' },
      { what: 'Messages of a simulated user in one conversation, and what a round may cost at most', key: 'conversation; round', limit: `${num(STUDIO_ROUND_LIMITS.turns)}; US$${num(STUDIO_ROUND_LIMITS.usd)}`, window: '—', over: '400 `validation_failed`', owner: 'QUA-4' },
      { what: 'What the conversations of a round take in the database, and how long they are kept', key: 'round', limit: `${bytes(STUDIO_ROUND_LIMITS.storedBytes)}; ${num(STUDIO_ROUND_LIMITS.days)} days`, window: '—', over: 'the page says which conversations are there without their messages', owner: 'QUA-4' },
      { what: 'Characters with which a person says why a conversation is good or not', key: 'request', limit: num(STUDIO_ROUND_LIMITS.note), window: '—', over: '400 `validation_failed`', owner: 'QUA-4' },
      { what: 'Days of real work that a look at what goes wrong goes back, ways that are tried for one change, and what a look or a change may cost at most', key: 'request', limit: `${num(STUDIO_IMPROVE_LIMITS.days)}; ${num(STUDIO_IMPROVE_LIMITS.ways)}; US$${num(STUDIO_IMPROVE_LIMITS.usd)}`, window: '—', over: '400 `validation_failed`', owner: 'QUA-5' },
      { what: 'Looks at what goes wrong, and changes for one group of it, that are under way at the same time', key: 'project; group', limit: '1; 1', window: '—', over: '409 `conflict` (`under_way`)', owner: 'QUA-5' },
      { what: 'Decisions about proposed changes that are kept, those that go with the next order, and characters with which a person says why not', key: 'project; order; request', limit: `${num(STUDIO_IMPROVE_LIMITS.decided)}; ${num(IMPROVE_LIMITS.refused)}; ${num(STUDIO_IMPROVE_LIMITS.why)}`, window: '—', over: 'the oldest one goes; those of the same group come first; 400 `validation_failed`', owner: 'QUA-5' },
      { what: 'Tables that Studio asks a Runtime to draft at once, entries that one check in a database is about, and how long the last draft is offered again', key: 'request; request; person and project', limit: `${num(STUDIO_TABLES_LIMITS.drafted)}; ${num(STUDIO_TABLES_LIMITS.checked)}; ${num(STUDIO_TABLES_LIMITS.lastHours)} h`, window: '—', over: '400 `validation_failed`; 422 `limit_reached` (`studio_tables_checked`); the draft is made again', owner: 'DAT-4' },
      { what: 'Locks that hold at the same time in a project of Studio, and those that ended and are kept', key: 'project', limit: `${num(STUDIO_LOCK_LIMITS.open)} and ${num(STUDIO_LOCK_LIMITS.ended)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `studio_locks`); of those that ended the oldest go', owner: 'ORG-4' },
      { what: 'Characters of the reason of a lock, and of the words of whoever asks to unlock', key: 'request', limit: `${num(STUDIO_LOCK_LIMITS.reason)} each`, window: '—', over: '400 `validation_failed`', owner: 'ORG-4' },
      { what: 'Time until a lock ends by itself, when it has an end', key: 'request', limit: `${num(STUDIO_LOCK_LIMITS.days)} days`, window: '—', over: '400 `validation_failed`', owner: 'ORG-4' },
      { what: 'Branches of a project of Studio, the main one among them', key: 'project', limit: num(STUDIO_BRANCH_LIMITS.branches), window: '—', over: reached('studio_branches'), owner: 'BLD-8' },
      { what: 'Characters of the name of a branch, and bytes, because Git makes a file with it', key: 'request', limit: `${num(STUDIO_BRANCH_LIMITS.name)} and ${num(STUDIO_BRANCH_LIMITS.nameBytes)}`, window: '—', over: '400 `validation_failed`', owner: 'BLD-8' },
      { what: 'Places that both branches changed and about which one person decides when a branch of a project of Studio is brought into another one, and characters of the words that go with it and with a yes or a no', key: 'request', limit: `${num(STUDIO_PROMOTION_LIMITS.decisions)}; ${num(STUDIO_PROMOTION_LIMITS.message)} and ${num(STUDIO_PROMOTION_LIMITS.note)}`, window: '—', over: '400 `validation_failed`', owner: 'BLD-9' },
      { what: 'Of a pull request with which a branch of a project of Studio is brought into another one, shown in Studio: conversations, comments of one, characters of one comment', key: 'request', limit: `${num(STUDIO_PROMOTION_LIMITS.conversations)}; ${num(STUDIO_PROMOTION_LIMITS.comments)}; ${num(STUDIO_PROMOTION_LIMITS.commentChars)}`, window: '—', over: 'the page says that there are more at the Git server', owner: 'BLD-9' },
      { what: 'Ways of an organisation from development to live, steps of one, people of whom one says yes before a step, and areas that get its releases', key: 'org', limit: `${num(STUDIO_WAY_LIMITS.ways)}; ${num(STUDIO_WAY_LIMITS.stepsLeast)} to ${num(STUDIO_WAY_LIMITS.stepsMost)}; ${num(STUDIO_WAY_LIMITS.people)}; ${num(STUDIO_WAY_LIMITS.places)}`, window: '—', over: `${reached('studio_ways')}; the rest 400 \`validation_failed\``, owner: 'BLD-9' },
      { what: 'Values of the steps of its way that a project of Studio names, and characters of one that somebody writes', key: 'project', limit: `${num(STUDIO_WAY_LIMITS.values)}; ${num(STUDIO_WAY_LIMITS.value)}`, window: '—', over: `${reached('studio_step_values')}; 400 \`validation_failed\``, owner: 'BLD-9' },
      { what: 'Units of an organisation, and levels of their tree', key: 'organisation', limit: `${num(STUDIO_UNIT_LIMITS.units)} and ${num(STUDIO_UNIT_LIMITS.levels)}`, window: '—', over: '422 `limit_reached` (`details.limit`: `org_units` or `org_unit_levels`)', owner: 'ORG-3' },
      { what: 'People and groups that a unit names', key: 'unit', limit: num(STUDIO_UNIT_LIMITS.entries), window: '—', over: reached('org_unit_people'), owner: 'ORG-3' },
      { what: 'Characters of the name of a unit', key: 'request', limit: num(STUDIO_UNIT_LIMITS.name), window: '—', over: '400 `validation_failed`', owner: 'ORG-3' },
      { what: 'People and groups of a unit on one page of the list, those that a search answers with, and people whom a preview calls by name', key: 'answer', limit: `${num(STUDIO_UNIT_LIMITS.page)}, ${num(STUDIO_UNIT_LIMITS.found)} and ${num(STUDIO_UNIT_LIMITS.names)}`, window: '—', over: 'the answer says how many there are', owner: 'ORG-3' },
      { what: 'Models, ready connections and kinds of data that the rules of a unit or of the organisation name', key: 'request', limit: `${num(STUDIO_UNIT_RULE_LIMITS.models)}, ${num(STUDIO_UNIT_RULE_LIMITS.connections)} and ${num(STUDIO_UNIT_RULE_LIMITS.content)}`, window: '—', over: '400 `validation_failed`', owner: 'ORG-3' },
      { what: 'Budget of a unit for a month', key: 'request', limit: `US$${num(STUDIO_UNIT_RULE_LIMITS.monthUsd)}`, window: '—', over: '400 `validation_failed`', owner: 'ORG-3' },
      { what: 'Limits over several Runtimes in one set of rules, and Runtimes of a limit that a page names', key: 'place', limit: `${num(STUDIO_UNIT_LIMIT_LIMITS.limits)} and ${num(STUDIO_UNIT_LIMIT_LIMITS.runtimes)}`, window: '—', over: '400 `validation_failed`; the others are counted together', owner: 'BLD-10' },
      { what: 'Amount of such a limit: money, tokens and runs', key: 'request', limit: `US$${num(STUDIO_UNIT_LIMIT_LIMITS.money)}, ${num(STUDIO_UNIT_LIMIT_LIMITS.tokens)} and ${num(STUDIO_UNIT_LIMIT_LIMITS.runs)}`, window: 'an hour to a month', over: '400 `validation_failed`', owner: 'BLD-10' },
      { what: 'How long more is given for once, and characters of what whoever is held back reads', key: 'request', limit: `${num(STUDIO_UNIT_LIMIT_LIMITS.moreDays)} days and ${num(STUDIO_UNIT_LIMIT_LIMITS.says)}`, window: '—', over: '400 `too_long` and `validation_failed`', owner: 'BLD-10' },
      { what: 'Older sets of the rules of one place that are kept', key: 'place', limit: num(STUDIO_UNIT_RULE_LIMITS.kept), window: '—', over: 'the oldest ones go', owner: 'ORG-3' },
      ...tryRows(),
      ...runtimeRows(),
      ...trialRows(),
      ...hostedRows(),
    ],
  }
}

/** SAG-05's feedback: the fields of an item, the public form's day, how long an outsider's name and email stay, and a theme's business case (SCP-8). */
function feedbackRows(c: PlatformConfig): Limit[] {
  const f = FEEDBACK_LIMITS
  const cases = THEME_CASE_LIMITS
  const answers = THEME_ANSWER_LIMITS
  const invalid = '422 `invalid_feedback` naming the field; nothing is stored'
  return [
    { what: "A feedback item's title and text", key: 'item', limit: `${num(f.titleChars)} and ${num(f.bodyChars)} characters`, window: '—', over: invalid, owner: 'SAG-05' },
    { what: "A feedback item's metadata (flat: text, numbers and true or false)", key: 'item', limit: bytes(f.metadataBytes), window: '—', over: invalid, owner: 'SAG-05' },
    { what: "A public form sender's name and email", key: 'item', limit: `${num(f.nameChars)} and ${num(f.emailChars)} characters`, window: '—', over: invalid, owner: 'SAG-05' },
    {
      what: 'External links (`https` addresses) of a feedback item or a theme',
      key: 'item or theme',
      limit: num(f.externalLinks),
      window: '—',
      over: '422 `limit_reached` (`details.limit`: `external_links_per_feedback_item` or `external_links_per_theme`)',
      owner: 'WI-7',
    },
    {
      what: 'Items one public feedback form takes',
      key: 'spec project',
      limit: num(FORM_ITEMS_PER_DAY),
      window: '1 day (UTC)',
      over: '429 `rate_limited` with `Retry-After` until midnight UTC; API, MCP and member intake go on',
      owner: 'SAG-05',
    },
    {
      what: 'Files of one feedback item (screenshots, logs, PDFs; not refused)',
      key: 'item',
      limit: num(FEEDBACK_ATTACHMENT_LIMITS.perItem),
      window: '—',
      over: '422 `limit_reached` (`details.limit: attachments_per_feedback_item`)',
      owner: 'SAG-05',
    },
    {
      what: 'Adding files to feedback one sent (later: someone who triages the project)',
      key: 'item',
      limit: `${num(FEEDBACK_ATTACHMENT_LIMITS.submitterWindowHours)} hour after sending it`,
      window: '—',
      over: '403 `forbidden`',
      owner: 'SAG-05',
    },
    {
      what: "Senders of a project (the places its feedback button stands in), and the addresses each may send from",
      key: 'spec project, sender',
      limit: `${num(FEEDBACK_SENDER_LIMITS.perProject)} and ${num(FEEDBACK_SENDER_LIMITS.addresses)}`,
      window: '—',
      over: '422 `limit_reached` (`details.limit: feedback_senders_per_project`); 400 `validation_failed` for the addresses',
      owner: 'BTN-1',
    },
    {
      what: 'Test messages of a feedback button that are kept',
      key: 'sender',
      limit: `${num(TESTS_KEPT)}, for ${num(FEEDBACK_SENDER_LIMITS.testHours)} hours`,
      window: '—',
      over: 'the oldest ones go',
      owner: 'BTN-3',
    },
    {
      what: "Messages of a customer's own application through one sender (a repeated one counts each time)",
      key: 'sender',
      limit: num(FEEDBACK_SENDER_LIMITS.perDay),
      window: '1 day (UTC)',
      over: '429 `rate_limited` with `Retry-After` until midnight UTC; the other senders, the form, the API, MCP and members go on',
      owner: 'BTN-1',
    },
    { what: "The words of a customer's own application", key: 'message', limit: `${num(SENT_FEEDBACK_LIMITS.textChars)} characters`, window: '—', over: invalid, owner: 'BTN-1' },
    {
      what: "What a customer's own application says besides: the page, the version, the device, its person's id, its last errors",
      key: 'message',
      limit: `${num(SENT_FEEDBACK_LIMITS.pageChars)}, ${num(SENT_FEEDBACK_LIMITS.versionChars)}, ${num(SENT_FEEDBACK_LIMITS.deviceChars)} and ${num(SENT_FEEDBACK_LIMITS.personChars)} characters, ${num(SENT_FEEDBACK_LIMITS.errors)} errors of ${num(SENT_FEEDBACK_LIMITS.errorChars)} characters each`,
      window: '—',
      over: 'cut to the length; more than 5 errors answer 400 `validation_failed`',
      owner: 'BTN-1',
    },
    {
      what: "Files of a message of a customer's own application: one picture, and other files",
      key: 'message',
      limit: `${bytes(SENT_FEEDBACK_LIMITS.pictureBytes)}, and ${num(SENT_FEEDBACK_LIMITS.otherFiles)} of ${bytes(SENT_FEEDBACK_LIMITS.otherFileBytes)} each; each through an address that is good once, for ${num(SENT_FEEDBACK_LIMITS.uploadMinutes)} minutes`,
      window: '—',
      over: '400 `validation_failed`; 413 `payload_too_large` for the bytes',
      owner: 'BTN-1',
    },
    {
      what: "Files of the messages of one sender together",
      key: 'sender',
      limit: bytes(FEEDBACK_SENDER_LIMITS.fileBytesPerDay),
      window: '1 day (UTC)',
      over: 'the message is stored and gets no address for the file; the item says that it did not arrive',
      owner: 'BTN-1',
    },
    {
      what: 'Different alarms of a monitoring tool that get a feedback item of their own',
      key: 'spec project',
      limit: num(FEEDBACK_ALARM_LIMITS.differentAnHour),
      window: '1 hour',
      over: `they stand together in one item, "Many alarms at once", which lists ${num(FEEDBACK_ALARM_LIMITS.listed)} of them and says how many more there are; the same alarm again within ${num(FEEDBACK_ALARM_LIMITS.sameWithinDays)} days is the same item`,
      owner: 'BTN-4',
    },
    {
      what: "An outsider's name and email on a feedback item, and the id a customer's own application gave them",
      key: 'item',
      limit: withVariable(`${num(c.feedback.submitterRetentionDays)} days`, 'FEEDBACK_SUBMITTER_RETENTION_DAYS'),
      window: '—',
      over: 'the daily `feedback.retention` job removes them; the item stays',
      owner: 'SAG-05',
      variables: ['FEEDBACK_SUBMITTER_RETENTION_DAYS'],
    },
    {
      what: 'The email address of somebody who was told that what they wrote about is live',
      key: 'message',
      limit: `${num(TOLD_ADDRESS_DAYS)} days`,
      window: '—',
      over: 'the daily `feedback.retention` job deletes it; the person can do it at once with the link in the message',
      owner: 'FDB-3',
    },
    {
      what: 'The message that something is live: its subject and its words',
      key: 'message',
      limit: `${num(THEME_LIVE_LIMITS.subjectChars)} and ${num(THEME_LIVE_LIMITS.wordsChars)} characters`,
      window: '—',
      over: '400 `validation_failed`',
      owner: 'FDB-3',
    },
    { what: 'People that one press of Send tells', key: 'theme', limit: num(THEME_LIVE_LIMITS.peopleAtOnce), window: '—', over: 'the page says how many are left; the next press tells them', owner: 'FDB-3' },
    {
      what: 'Emails to people outside who wrote feedback, that what they wrote about is live',
      key: 'organisation; address',
      limit: `${num(EMAIL_LIMITS.toldPerOrgPerHour)} an hour and ${num(EMAIL_LIMITS.toldPerOrgPerDay)} a day; ${num(EMAIL_LIMITS.toldPerAddressPerDay)} a day`,
      window: '1 hour, 24 hours',
      over: 'the rest wait, and the page says how many are on their way',
      owner: 'FDB-3',
    },
    {
      what: "A theme's business case: problem, value, risks and if we do nothing; who has it and how it is measured; a unit; where a number comes from",
      key: 'theme',
      limit: `${num(cases.textChars)}; ${num(cases.shortTextChars)}; ${num(cases.unitChars)}; ${num(cases.fromChars)} characters`,
      window: '—',
      over: '400 `validation_failed`',
      owner: 'SCP-8',
    },
    { what: 'The reason of a decision, and the note on what came of it', key: 'decision', limit: `${num(cases.reasonChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'SCP-8' },
    { what: 'Decisions about one business case', key: 'theme', limit: num(cases.decisions - 1), window: '—', over: '422 `limit_reached` (`details.limit: decisions_per_theme_case`)', owner: 'SCP-8' },
    { what: 'How far ahead a decision Later may lie', key: 'decision', limit: `${num(cases.laterDays)} days`, window: '—', over: '400 `validation_failed`', owner: 'SCP-8' },
    { what: 'Why somebody decided what should happen with a feedback theme', key: 'decision', limit: `${num(answers.reasonChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'FDB-2' },
    { what: 'Decisions about what should happen with one feedback theme', key: 'theme', limit: num(answers.history), window: '—', over: '422 `limit_reached` (`details.limit: answers_per_theme`)', owner: 'FDB-2' },
    { what: 'How far ahead the day of a Not now may lie', key: 'decision', limit: `${num(answers.lookAgainDays)} days`, window: '—', over: '400 `validation_failed`', owner: 'FDB-2' },
    { what: 'Business cases side by side on the Compare page', key: 'page', limit: num(cases.compare), window: '—', over: 'no other can be ticked', owner: 'SCP-8' },
  ]
}

/** TST-1's test cases: how many a project holds, the fields of one case, its discussion, and one bulk change. */
function testCaseRows(): Limit[] {
  const t = TEST_LIMITS
  const invalid = '422 `invalid_test_case` naming the field; nothing is stored'
  const reached = (limit: string) => `422 \`limit_reached\` (\`details.limit\`: ${code(limit)})`
  return [
    { what: 'Rows of one file of test cases, and its size', key: 'file', limit: `${num(TEST_IMPORT_LIMITS.rows)} and ${num(TEST_IMPORT_LIMITS.fileBytes / 1024 / 1024)} MiB`, window: '—', over: '400 `validation_failed`, `too_many_rows`; 413 `payload_too_large`', owner: 'DBR-7' },
    { what: 'Tools whose columns are kept', key: 'spec project', limit: num(TEST_IMPORT_LIMITS.toolsPerProject), window: '—', over: 'the one used longest ago is forgotten', owner: 'DBR-7' },
    { what: 'Rules a case is linked to, with those that are proposed for it', key: 'test case', limit: num(TEST_RULE_LIMITS.rulesPerCase), window: '—', over: `${reached('rules_per_case')}; a proposal of the agent is refused`, owner: 'DBR-7' },
    { what: 'Proposed rules that one call decides, and that one answer lists', key: 'request', limit: `${num(TEST_RULE_LIMITS.decide)} and ${num(TEST_RULE_LIMITS.listed)}`, window: '—', over: '400 `validation_failed`; a list counts all', owner: 'DBR-7' },
    { what: 'Test cases (not deleted)', key: 'spec project', limit: num(t.casesPerProject), window: '—', over: reached('cases_per_project'), owner: 'TST-1' },
    {
      what: "A test case's title, description and preconditions",
      key: 'test case',
      limit: `${num(t.titleChars)}, ${num(t.descriptionChars)} and ${num(t.preconditionsChars)} characters`,
      window: '—',
      over: invalid,
      owner: 'TST-1',
    },
    { what: "A test case's steps (an action and an expected result each)", key: 'test case', limit: `${num(t.stepsPerCase)} steps of ${num(t.stepChars)} characters each`, window: '—', over: invalid, owner: 'TST-1' },
    {
      what: "A test case's labels, work items and criteria",
      key: 'test case',
      limit: `${num(t.labelsPerCase)}, ${num(t.workItemsPerCase)} and ${num(t.criteriaPerCase)}`,
      window: '—',
      over: `400 \`validation_failed\`; over ${num(t.labelsPerCase)} labels after a bulk change: 422 \`invalid_test_case\``,
      owner: 'TST-1',
    },
    { what: 'Comments on a test case', key: 'test case', limit: num(t.commentsPerCase), window: '—', over: reached('comments_per_case'), owner: 'TST-1' },
    { what: 'One test case comment', key: 'comment', limit: `${num(t.commentChars)} characters, ${num(t.mentionsPerComment)} mentions`, window: '—', over: '400 `validation_failed` (characters), 422 `too_many_mentions`', owner: 'TST-1' },
    { what: 'Test cases one bulk change names', key: 'request', limit: num(t.bulkIds), window: '—', over: '400 `validation_failed`', owner: 'TST-1' },
  ]
}

/** DBR-1.2's imported databases and RPO-17's uploaded code: how many a project has, what one file may be, how long it is read, and what a comparison reads. */
function codeImportRows(): Limit[] {
  const c = CODE_IMPORT_LIMITS
  const u = CODE_UPLOAD_LIMITS
  const failed = (reason: string) => `the version is marked \`failed\` (${code(reason)}); the version before stays`
  return [
    { what: 'Imported databases', key: 'spec project', limit: num(c.perProject), window: '—', over: '422 `limit_reached` (`details.limit`: `code_imports_per_project`)', owner: 'DBR-1.2' },
    { what: 'Versions of an imported database', key: 'import', limit: num(c.versions), window: '—', over: '422 `limit_reached` (`details.limit`: `code_import_versions`)', owner: 'DBR-1.2' },
    { what: "An export's text, unpacked", key: 'upload', limit: bytes(c.textBytes), window: '—', over: failed('too_large'), owner: 'DBR-1.2' },
    { what: 'Reading an export', key: 'upload', limit: duration(READING_TIMEOUT_MS / 1000), window: '—', over: failed('too_slow'), owner: 'DBR-1.2' },
    { what: 'SQL files read of each other repository of the project for a comparison, and the size of one', key: 'comparison', limit: `${num(c.comparedFiles)}, ${bytes(COMPARED_FILE_BYTES)}`, window: '—', over: 'the rest are left out; the comparison says so', owner: 'DBR-1.2' },
    { what: 'Entries of each list of an import or a comparison (changed files, hidden places, routines)', key: 'answer', limit: num(c.listed), window: '—', over: 'the rest are counted', owner: 'DBR-1.2' },
    { what: 'A file of an imported database or of uploaded code shown in the web app', key: 'file', limit: bytes(c.shownBytes), window: '—', over: 'cut there; the page says so', owner: 'DBR-1.2, RPO-17' },
    { what: 'Folders of code uploaded as an archive', key: 'spec project', limit: num(c.perProject), window: '—', over: '422 `limit_reached` (`details.limit`: `code_imports_per_project`)', owner: 'RPO-17' },
    { what: 'Versions of uploaded code', key: 'upload', limit: num(c.versions), window: '—', over: '422 `limit_reached` (`details.limit`: `code_import_versions`)', owner: 'RPO-17' },
    { what: 'One archive of code (zip, tar, tar.gz), and each part it is sent in', key: 'version', limit: `${bytes(u.fileBytes)}, ${bytes(u.partBytes)}`, window: '—', over: '400 `validation_failed` (the archive), 400 `bad_request` with `details.reason` `part_size` (a part that is not as long as it has to be)', owner: 'RPO-17' },
    { what: 'Files and links in an archive of code, and their bytes unpacked', key: 'version', limit: `${num(u.files)}, ${bytes(u.unpackedBytes)}`, window: '—', over: `${failed('too_many_files')} or ${code('too_large')}`, owner: 'RPO-17' },
    { what: 'One file in an archive of code', key: 'file', limit: bytes(u.oneFileBytes), window: '—', over: 'left out of the repository; the version says so', owner: 'RPO-17' },
    { what: 'Times a file over 1 MiB in an archive of code is larger than it is packed', key: 'file', limit: num(u.growth), window: '—', over: failed('too_compressed'), owner: 'RPO-17' },
    { what: 'Reading an archive of code', key: 'version', limit: duration(ARCHIVE_TIMEOUT_MS / 1000), window: '—', over: failed('too_slow'), owner: 'RPO-17' },
    { what: 'Uploaded code offered for a new workspace', key: 'person', limit: num(WORKSPACE_UPLOADS_MAX), window: '—', over: 'the ones changed longest ago are left out', owner: 'RPO-17' },
  ]
}

/** DSI-1's API contracts: how many a spec holds, what one file may be, and what a check and a comparison read and list. */
function contractRows(): Limit[] {
  const c = CONTRACT_LIMITS
  return [
    { what: 'API contracts (OpenAPI or AsyncAPI files)', key: 'spec', limit: num(c.perSpec), window: '—', over: '422 `limit_reached` (`details.limit`: `contracts_per_spec`)', owner: 'DSI-1' },
    { what: 'The text of one API contract', key: 'document', limit: bytes(c.bytes), window: '—', over: '422 `limit_reached` (`details.limit`: `document_bytes`); co-editing refuses growth (the socket closes with 4413)', owner: 'DSI-1' },
    { what: 'Levels of an API contract, and its values with every alias written out', key: 'document', limit: `${num(MAX_CONTRACT_DEPTH)} and ${num(MAX_CONTRACT_NODES)}`, window: '—', over: 'the Checks tab says so at the line, and the file is not compared', owner: 'DSI-1' },
    { what: 'Other files an API contract reaches through its references', key: 'check or comparison', limit: `${num(MAX_REACHED_FILES)}, ${bytes(MAX_REACHED_BYTES)}`, window: '—', over: 'the Checks tab says it was not checked; a comparison answers 422 `limit_reached` (`details.limit`: `contract_references`)', owner: 'DSI-1' },
    { what: 'One run over an API contract (check, outline or comparison)', key: 'request', limit: `${num(CONTRACT_RUN_TIMEOUT_MS / 1000)} s`, window: '—', over: 'the run is stopped: 503 `unavailable` with `Retry-After: 5` (alert `SpecsChecksStopped`)', owner: 'DSI-1' },
    { what: 'Runs over API contracts waiting for a thread', key: 'platform-api instance', limit: num(CONTRACT_MAX_QUEUED), window: 'at once', over: '503 `unavailable` with `Retry-After: 5`', owner: 'DSI-1' },
    { what: 'Breaking changes and other changes a comparison lists, each', key: 'comparison', limit: num(c.changes), window: '—', over: 'the rest are counted in `omitted`', owner: 'DSI-1' },
    { what: 'API contracts compared in a drift check, and the differences named for each', key: 'drift check', limit: `${num(DRIFT_CONTRACTS_MAX)} and ${num(DRIFT_CONTRACT_CHANGES_MAX)}`, window: '—', over: 'the rest are counted', owner: 'DSI-1' },
    { what: "API contracts a cloud run gets as files (its spec's first, then those they refer to)", key: 'cloud run', limit: `${num(WORK_ITEM_CONTRACTS_MAX)}, ${bytes(WORK_ITEM_CONTRACTS_MAX_BYTES)}`, window: '—', over: 'the rest are left out and named', owner: 'DSI-1' },
  ]
}

/** IMP-4's callers of an API: the file of an import, what an API keeps, and a plan for a breaking change. */
function apiCallerRows(): Limit[] {
  const c = API_CALLER_LIMITS
  const invalid = '400 `validation_failed`'
  const refused = (reason: string) => `${invalid} (\`details.reason\`: \`${reason}\`); nothing is stored`
  const row = (what: string, key: string, limit: string, over: string, window = '—'): Limit => ({ what, key, limit, window, over, owner: 'IMP-4' })
  return [
    row("A log's file with the callers of an API", 'file', bytes(c.fileBytes), '413 `payload_too_large`'),
    row('Rows, cells, columns and sheets of such a file', 'file', `${num(c.rows)}, ${num(c.cells)}, ${num(c.columns)} and ${num(c.sheets)}`, invalid),
    row('Pairs of a route and a caller in such a file', 'file', num(c.pairs), refused('too_many_callers')),
    row('Imported logs', 'API of a project', num(c.logs), '422 `limit_reached` (`details.limit`: `api_caller_logs`)'),
    row('Callers that people add, and the routes of one', 'API of a project', `${num(c.byHand)} and ${num(c.routesPerCaller)}`, `422 \`limit_reached\` (\`details.limit\`: \`api_callers\`); more routes: ${invalid}`),
    row('Routes, calls in code and callers outside of one answer', 'answer', `${num(c.routes)}, ${num(c.inside)} and ${num(c.outside)}`, 'the numbers beside them count all'),
    row('Callers named with one breaking change', 'answer', num(c.perChange), 'the rest are counted'),
    row('Names in a plan of who is told', 'API contract', num(c.planTold), invalid),
    row('Files of logs read', 'person', num(c.filesPerMinute), RATE_LIMITED, '1 minute'),
    row('Searches for calls in code', 'person', num(c.looksPerMinute), RATE_LIMITED, '1 minute'),
  ]
}

/** SCP-4's releases: how many a project keeps, their fields, and what one names. */
function releaseRows(): Limit[] {
  const r = RELEASE_LIMITS
  const invalid = '400 `validation_failed`'
  return [
    { what: 'Frozen releases (not deleted)', key: 'spec project', limit: num(r.frozenPerProject), window: '—', over: '422 `limit_reached` (`details.limit`: `frozen_releases_per_project`)', owner: 'SCP-4' },
    { what: 'Planned releases', key: 'spec project', limit: num(r.plannedPerProject), window: '—', over: '422 `limit_reached` (`details.limit`: `planned_releases_per_project`)', owner: 'SCP-4' },
    { what: "A release's name, note and the reason it is deleted for", key: 'release', limit: `${num(r.nameChars)}, ${num(r.noteChars)} and ${num(r.reasonChars)} characters`, window: '—', over: invalid, owner: 'SCP-4' },
    { what: 'Specs or features the scope of a release names, and its repositories', key: 'release', limit: `${num(r.scopeIds)} and ${num(r.repositories)}`, window: '—', over: invalid, owner: 'SCP-4' },
    { what: 'Documents, requirements and approvals a comparison of two releases lists', key: 'answer', limit: `${num(r.comparedDocuments)}, ${num(r.comparedRequirements)} and ${num(r.comparedDocuments)}`, window: '—', over: 'the list ends there (`complete: false`); the counts are whole', owner: 'SCP-4' },
    { what: 'Recorded work items, test cases or open points of a release', key: 'answer', limit: num(r.statesPage), window: '—', over: 'the rest under `nextPart`', owner: 'SCP-4' },
  ]
}

/** TST-3's test runs: the executions of one run, the fields of a run, a result's comment, and one request's ids. */
function testRunRows(): Limit[] {
  const r = TEST_RUN_LIMITS
  return [
    { what: 'Executions of a test run (one per test case)', key: 'test run', limit: num(r.executionsPerRun), window: '—', over: '422 `limit_reached` (`details.limit`: `executions_per_run`)', owner: 'TST-3' },
    {
      what: "A test run's name and environment",
      key: 'test run',
      limit: `${num(r.nameChars)} and ${num(r.environmentChars)} characters`,
      window: '—',
      over: '422 `invalid_test_run` naming the field; nothing is stored',
      owner: 'TST-3',
    },
    { what: "A result's comment", key: 'execution', limit: `${num(r.commentChars)} characters`, window: '—', over: '422 `invalid_test_run` (`body.comment`)', owner: 'TST-3' },
    {
      what: 'Evidence files of an execution (screenshots, logs, MP4 or WebM recordings)',
      key: 'execution',
      limit: `${num(ATTACHMENT_LIMITS.perTestExecution)} files; a video ${bytes(ATTACHMENT_LIMITS.maxVideoBytes)}, another file ${bytes(ATTACHMENT_LIMITS.maxBytes)}`,
      window: '—',
      over: '422 `limit_reached` (`details.limit`: `attachments_per_test_execution`); 413 `payload_too_large` (`details.maxBytes`)',
      owner: 'TST-3',
    },
    { what: 'Test cases a run create or add names, executions an assignment names', key: 'request', limit: num(r.idsPerRequest), window: '—', over: '400 `validation_failed`', owner: 'TST-3' },
    { what: 'The name of the other system that a run tests', key: 'test run', limit: `${num(RULE_TEST_LIMITS.systemNameChars)} characters`, window: '—', over: '422 `invalid_test_run` (`body.systemName`)', owner: 'RUL-8' },
    { what: "A file of a script's results", key: 'request', limit: `${bytes(RULE_TEST_LIMITS.importBytes)}; ${num(RULE_TEST_LIMITS.importRows)} rows`, window: '—', over: '413 `payload_too_large`; 400 `validation_failed` (`details.reason`: `too_many_rows`); nothing is recorded', owner: 'RUL-8' },
    { what: "Refused rows of a script's results that the answer names", key: 'request', limit: num(RULE_TEST_LIMITS.refusedListed), window: '—', over: 'the rest is counted only', owner: 'RUL-8' },
  ]
}

/** TST-4's Run with agent: one turn per execution, the agent runs of a project, and what one agent run takes. */
function testAgentRows(c: PlatformConfig): Limit[] {
  const a = c.specsTestAgent
  const usd = (n: number) => `${n.toFixed(2)} USD`
  return [
    {
      what: "One execution's turn of Run with agent",
      key: 'execution',
      limit: withVariable(duration(a.executionTimeoutMs / 1000), 'SPECS_TEST_AGENT_EXECUTION_TIMEOUT_MS'),
      window: '—',
      over: 'the runner stops the turn; an execution with no result is recorded Blocked ("stopped at the time limit") and the agent run goes on',
      owner: 'TST-4',
      variables: ['SPECS_TEST_AGENT_EXECUTION_TIMEOUT_MS'],
    },
    {
      what: "One execution's model cost in Run with agent (at most what the agent run has left)",
      key: 'execution',
      limit: withVariable(usd(a.executionMaxCostUsd), 'SPECS_TEST_AGENT_EXECUTION_MAX_COST_USD'),
      window: '—',
      over: 'the runner stops the turn; an execution with no result is recorded Blocked ("cost limit") and the agent run goes on',
      owner: 'TST-4',
      variables: ['SPECS_TEST_AGENT_EXECUTION_MAX_COST_USD'],
    },
    {
      what: 'Executions one agent run takes',
      key: 'agent run',
      limit: withVariable(num(Math.min(a.runMaxExecutions, TEST_AGENT_LIMITS.executionsPerRun)), 'SPECS_TEST_AGENT_RUN_MAX_EXECUTIONS'),
      window: '—',
      over: '422 `invalid_agent_run` (`details.rule`: `max_items`)',
      owner: 'TST-4',
      variables: ['SPECS_TEST_AGENT_RUN_MAX_EXECUTIONS'],
    },
    {
      what: "One agent run's model cost",
      key: 'agent run',
      limit: withVariable(usd(a.runMaxCostUsd), 'SPECS_TEST_AGENT_RUN_MAX_COST_USD'),
      window: '—',
      over: 'no execution starts once it is spent, or once the day of the organisation\'s agents (`SPECS_AGENT_ORG_DAILY_COST_USD`) is: the agent run ends `stopped` / `run_cost_limit` and the rest stays Untested',
      owner: 'TST-4',
      variables: ['SPECS_TEST_AGENT_RUN_MAX_COST_USD'],
    },
    { what: 'Agent runs queued or running', key: 'spec project', limit: '1', window: 'at once', over: '409 `agent_run_active` (`details.agentRunId`, `details.runId`)', owner: 'TST-4' },
    { what: 'Setup notes of an agent run', key: 'agent run', limit: `${num(TEST_AGENT_LIMITS.notesChars)} characters`, window: '—', over: '422 `invalid_agent_run` (`details.field`: `notes`)', owner: 'TST-4' },
    { what: "Evidence files one turn's `record_test_result` names", key: 'turn', limit: num(TEST_AGENT_EVIDENCE_PER_TURN), window: '—', over: 'the call is refused as invalid input; nothing is recorded', owner: 'TST-4' },
    { what: 'Test account values a project keeps (#793)', key: 'spec project', limit: num(TEST_ACCOUNT_LIMITS.secretsPerProject), window: '—', over: '422 `invalid_test_account` (`details.rule`: `too_many`)', owner: 'TST-4' },
    {
      what: 'One test account value and its name (#793)',
      key: 'value',
      limit: `${num(TEST_ACCOUNT_LIMITS.valueBytes)} bytes; a name of ${num(TEST_ACCOUNT_LIMITS.keyChars)} characters (letters, digits, \`.\`, \`_\`, \`-\`)`,
      window: '—',
      over: '422 `invalid_test_account` (`details.rule`: `value_bytes`); 400 `validation_failed` for the name',
      owner: 'TST-4',
    },
  ]
}

/** TST-5's bugs: how many a project holds, the fields of one bug, its work items and files, and the agent's bugs. */
function testBugRows(): Limit[] {
  const b = TEST_BUG_LIMITS
  const reached = (limit: string) => `422 \`limit_reached\` (\`details.limit\`: ${code(limit)})`
  return [
    { what: 'Bugs (not deleted)', key: 'spec project', limit: num(b.bugsPerProject), window: '—', over: reached('bugs_per_project'), owner: 'TST-5' },
    {
      what: "A bug's title, description and decline reason",
      key: 'bug',
      limit: `${num(b.titleChars)}, ${num(b.descriptionChars)} and ${num(b.declinedReasonChars)} characters`,
      window: '—',
      over: '422 `invalid_test_bug` naming the field; nothing is stored',
      owner: 'TST-5',
    },
    { what: 'Work items a bug is planned in', key: 'bug', limit: num(b.workItemsPerBug), window: '—', over: reached('work_items_per_bug'), owner: 'TST-5' },
    { what: 'Files attached to a bug', key: 'bug', limit: num(b.attachmentsPerBug), window: '—', over: reached('attachments_per_test_bug'), owner: 'TST-5' },
    { what: 'Comments on a bug', key: 'bug', limit: num(b.commentsPerBug), window: '—', over: reached('comments_per_bug'), owner: 'TST-5' },
    { what: "Bugs the agent files in one Ask the agent answer (`file_bug`)", key: 'answer', limit: num(b.agentBugsPerTurn), window: '—', over: 'tool error `limit_reached` (`details.limit`: `bugs_per_turn`)', owner: 'TST-5' },
  ]
}

/** IMP-10's security findings: what the agent may report, the fields of one, who sees it, and a project's contacts. */
function securityFindingRows(): Limit[] {
  const f = SECURITY_FINDING_LIMITS
  const refused = 'tool error `limit_reached`; the agent says that there is more for the security contacts to look at'
  return [
    { what: 'New security findings the agent reports in one answer (`report_security_finding`)', key: 'answer', limit: num(f.perTurn), window: '—', over: refused, owner: 'IMP-10' },
    { what: 'New security findings the agent reports for one person', key: 'person and spec project', limit: num(f.perPersonHour), window: '1 hour', over: refused, owner: 'IMP-10' },
    { what: 'Security findings', key: 'spec project', limit: num(f.perProject), window: '—', over: refused, owner: 'IMP-10' },
    { what: "A security finding's title, description and places in the code", key: 'finding', limit: `${num(f.titleChars)} and ${num(f.descriptionChars)} characters, ${num(f.evidence)} places`, window: '—', over: 'tool error `invalid_input`; nothing is reported', owner: 'IMP-10' },
    { what: 'People who see one security finding', key: 'finding', limit: num(f.people), window: '—', over: '422 `limit_reached` (`details.limit`: `people_per_finding`)', owner: 'IMP-10' },
    { what: 'Security contacts named', key: 'spec project', limit: num(f.contacts), window: '—', over: '400 `validation_failed`', owner: 'IMP-10' },
  ]
}

/** DSI-2's standards: what a file and an organisation have, what the checks may cost, and exceptions. */
function standardsRows(): Limit[] {
  const L = STANDARDS_LIMITS
  const A = STANDARDS_API_LIMITS
  const invalid = '400 `validation_failed` naming the field'
  const reached = (limit: string) => `422 \`limit_reached\` (\`details.limit\`: \`${limit}\`)`
  return [
    { what: 'Knowledge files marked as Standards', key: 'organisation', limit: num(A.files), window: '—', over: reached('standards_files'), owner: 'DSI-2' },
    { what: 'Rules read from a standards file, and the characters of one', key: 'file', limit: `${num(L.rulesPerFile)} rules, ${num(L.ruleChars)} characters`, window: '—', over: 'the rules past it are not read, a longer one is cut; the file says so in Standards', owner: 'DSI-2' },
    { what: 'Rules checked in one go', key: 'check', limit: num(L.rulesPerCheck), window: '—', over: 'the rest are checked in the next one', owner: 'DSI-2' },
    { what: 'Kinds of project an organisation names', key: 'organisation', limit: num(A.kinds), window: '—', over: invalid, owner: 'DSI-2' },
    { what: "What the checks of designs may cost (finished ones, plus the cap of each running)", key: 'organisation', limit: `5.00 USD unless an Owner or Admin sets another (${A.dailyCostMin.toFixed(2)} to ${num(A.dailyCostMax)})`, window: '1 day (UTC)', over: '402 `quota_exceeded` (`details.limitKey`: `specs.standards.daily_cost`) for a person; a check by itself waits for the next day', owner: 'DSI-2' },
    { what: 'Checks running', key: 'organisation', limit: num(RUNNING_CHECKS_MAX), window: 'at once', over: 'a check by itself waits; one a person asks for is an agent job like others', owner: 'DSI-2' },
    { what: 'Exceptions from standards, decided and ended ones too', key: 'spec project', limit: num(A.exceptionsPerProject), window: '—', over: reached('exceptions_per_project'), owner: 'DSI-2' },
    { what: 'How long an exception may last', key: 'exception', limit: `${num(A.exceptionDays)} days from the day it is asked for`, window: '—', over: invalid, owner: 'DSI-2' },
  ]
}

/** SAG-04's automations: how many a project has, what one may ask for, and the runs of an automation and of an organisation. */
function automationRows(c: PlatformConfig): Limit[] {
  const a = c.automations
  const L = AUTOMATION_LIMITS
  const LEARN = SKILL_LEARNING_LIMITS
  const invalid = '400 `validation_failed` naming the field'
  const skipped = (reason: string) => `the run is \`skipped\` / ${code(reason)}`
  return [
    {
      what: 'Automations',
      key: 'spec project',
      limit: withVariable(num(a.projectMax), 'AUTOMATION_PROJECT_MAX'),
      window: '—',
      over: '422 `limit_reached` (`details.limit`: `automations_per_project`)',
      owner: 'SAG-04',
      variables: ['AUTOMATION_PROJECT_MAX'],
    },
    { what: "An automation's name", key: 'automation', limit: `${num(L.nameChars)} characters`, window: '—', over: invalid, owner: 'SAG-04' },
    { what: "A cloud task's prompt, an agent job's instruction", key: 'automation', limit: `${num(L.promptChars)} characters`, window: '—', over: invalid, owner: 'SAG-04' },
    { what: "A webhook's body template", key: 'automation', limit: bytes(L.bodyTemplateBytes), window: '—', over: invalid, owner: 'SAG-04' },
    { what: "A webhook's headers, and its allowed hosts", key: 'automation', limit: `${num(L.webhookHeaders)} and ${num(L.webhookHosts)}`, window: '—', over: invalid, owner: 'SAG-04' },
    { what: "A code push trigger's branch globs", key: 'automation', limit: `${num(L.branches)} of ${num(L.branchChars)} characters`, window: '—', over: invalid, owner: 'SAG-04' },
    { what: 'Cost of one run (`maxCostUsdPerRun`)', key: 'automation', limit: "above 0, at most SAG-01's cost of one agent job", window: '—', over: invalid, owner: 'SAG-04' },
    { what: 'Runs that start (`maxRunsPerDay`; 24 unless set)', key: 'automation', limit: `1 to ${num(L.maxRunsPerDay)}`, window: '1 day (UTC)', over: skipped('daily_limit'), owner: 'SAG-04' },
    { what: 'Cost of a month (`maxCostUsdPerMonth`; none unless set, and never less than one run)', key: 'automation', limit: `above 0, at most ${num(L.maxCostUsdPerMonth)} USD`, window: '1 month (UTC)', over: skipped('month_limit'), owner: 'LRN-1' },
    {
      what: "Runs that start, all the organisation's automations together",
      key: 'organisation',
      limit: withVariable(num(a.orgRunsPerHour), 'AUTOMATION_ORG_RUNS_PER_HOUR'),
      window: '1 h',
      over: skipped('org_hourly_limit'),
      owner: 'SAG-04',
      variables: ['AUTOMATION_ORG_RUNS_PER_HOUR'],
    },
    { what: "An automation's notes, all together", key: 'automation', limit: `${num(L.notes)} notes with ${num(L.notesChars)} characters`, window: '—', over: '422 `limit_reached` (`details.limit`: `automation_notes`); what a run has no room for waits until there is some', owner: 'LRN-3' },
    { what: "One note of an automation", key: 'automation', limit: `${num(L.noteChars)} characters`, window: '—', over: invalid, owner: 'LRN-3' },
    { what: 'Notes that one run changes', key: 'run', limit: num(L.noteChangesPerRun), window: '—', over: 'tool error `limit_reached`', owner: 'LRN-3' },
    { what: "Versions of an automation's notes that are kept", key: 'automation', limit: num(L.noteVersions), window: '—', over: 'the oldest goes', owner: 'LRN-3' },
    { what: '**Improve our skills**: how far back a run reads, and the newest places of each kind', key: 'run', limit: `${num(LEARN.days)} days and ${num(LEARN.placesPerKind)} places`, window: '—', over: 'the older ones are not read, and the run says how many there were', owner: 'LRN-4' },
    { what: '**Improve our skills**: what a proposal needs', key: 'proposal', limit: `${num(LEARN.minPlaces)} places of ${num(LEARN.minPeople)} people or ${num(LEARN.minDays)} days`, window: '—', over: 'tool error `invalid_input` (`too_little`)', owner: 'LRN-4' },
    { what: '**Improve our skills**: proposals of a project', key: 'project', limit: num(LEARN.perNight), window: `${num(LEARN.nightHours)} h`, over: 'tool error `limit_reached`', owner: 'LRN-4' },
    { what: '**Improve our skills**: proposals that wait for a person', key: 'project', limit: num(LEARN.waiting), window: '—', over: skipped('proposals_waiting'), owner: 'LRN-4' },
    { what: '**Improve our skills**: characters that one proposal adds to a skill', key: 'proposal', limit: num(LEARN.addedChars), window: '—', over: 'tool error `limit_reached`', owner: 'LRN-4' },
    { what: "A person's reason for rejecting a proposal", key: 'proposal', limit: `${num(LEARN.reasonChars)} characters`, window: '—', over: invalid, owner: 'LRN-4' },
    { what: 'Depth of a chain of automations (work of one automation firing another)', key: 'run', limit: `${num(L.maxChainDepth)}`, window: '—', over: skipped('loop_guard'), owner: 'SAG-04' },
    { what: 'Refusals in a row (a cost limit, an action its run-as person may not take)', key: 'automation', limit: num(L.failuresToPause), window: '—', over: 'the automation is paused `failing`; its creator, run-as person and the project\'s admins are told', owner: 'SAG-04' },
  ]
}

/** What an organisation's owners and admins may set for its agents at most; the limits themselves are under Specs. */
function agentLimitRows(c: PlatformConfig): Limit[] {
  const { min, max } = agentLimitBounds(c)
  const row = (name: AgentLimitName, what: string, variable: string): Limit => ({
    what: `The most an organisation may set for ${what} ([organisation-ai.md](organisation-ai.md#what-agents-may-spend))`,
    key: 'organisation',
    limit: withVariable(isAgentLimitInUsd(name) ? `${max[name].toFixed(2)} USD` : num(max[name]), variable),
    window: '—',
    over: name === 'specsDayUsd' ? `400 \`validation_failed\`, as for less than ${min[name].toFixed(2)} USD` : '400 `validation_failed`',
    owner: 'WEB-17',
    variables: [variable],
  })
  return [
    row('specsDayUsd', "a day's agent cost of Specs and Studio", 'AGENT_LIMITS_MAX_SPECS_DAY_USD'),
    row('recoveryDayUsd', "a day's long recovery runs", 'AGENT_LIMITS_MAX_RECOVERY_DAY_USD'),
    row('requestUsd', 'one request to write in a chat, all parts of its answer together', 'AGENT_LIMITS_MAX_REQUEST_USD'),
    row('runsDayUsd', "a day's cloud runs", 'AGENT_LIMITS_MAX_RUNS_DAY_USD'),
    row('runUsd', 'the budget of one cloud run', 'AGENT_LIMITS_MAX_RUN_USD'),
    row('runsAtOnce', 'cloud runs at once', 'AGENT_LIMITS_MAX_RUNS_AT_ONCE'),
    row('jobsAtOnce', 'agent jobs at once', 'AGENT_LIMITS_MAX_JOBS_AT_ONCE'),
    row('answersPerPerson', 'what one person asks the agents in a day', 'AGENT_LIMITS_MAX_ANSWERS_PER_PERSON'),
    // CTL-1: the organisation sets the amount itself
    ...(['organisation', 'person'] as const).map((key): Limit => ({
      what: `What ${key === 'person' ? 'one person' : 'the organisation'} may spend on models, whoever pays them, in all or for one kind of work ([budgets.md](budgets.md))`,
      key,
      limit: 'what the organisation set; none without a budget',
      window: 'a day, a week or a month, in the time zone of the organisation',
      over: '402 `quota_exceeded` (`details.limitKey`: `budget`): nothing starts that costs; what goes on is finished',
      owner: 'CTL-1',
    })),
  ]
}

/** SAG-01's agent jobs: each refusal is counted in `specs_agent_limit_refusals_total{limit}`. */
function agentRows(c: PlatformConfig): Limit[] {
  const a = c.specsAgent
  const usd = (n: number) => `${n.toFixed(2)} USD`
  const row = (what: string, key: string, value: string, variable: string, window: string, over: string): Limit => ({ what, key, limit: withVariable(value, variable), window, over, owner: 'SAG-01', variables: [variable] })
  return [
    row("An agent job's model cost", 'job', usd(a.jobMaxCostUsd), 'SPECS_AGENT_JOB_MAX_COST_USD', '—', 'the runner stops the turn; the job ends `failed` / `cost_limit`'),
    row('An agent job without an answer', 'job', duration(a.jobTimeoutMs / 1000), 'SPECS_AGENT_JOB_TIMEOUT_MS', '—', 'the job ends `failed` / `timeout` (or `lost` 60 s later when its instance restarted)'),
    row('Cost of agent jobs, answers, runs of test cases and walks through old programs (finished, plus the cap of each not final)', 'organisation', usd(a.orgDailyCostUsd), 'SPECS_AGENT_ORG_DAILY_COST_USD', '1 day (UTC)', '402 `quota_exceeded` (`details.limitKey`: `specs.agent.daily_cost`)'),
    row('Agent jobs running', 'organisation', num(a.orgConcurrentJobs), 'SPECS_AGENT_ORG_CONCURRENT_JOBS', 'at once', 'the next job stays `queued` and is looked at again 10 s later'),
    row('Agent jobs a person starts', 'person', num(a.personJobsPerHour), 'SPECS_AGENT_PERSON_JOBS_PER_HOUR', '1 h', "429 `rate_limited` with `Retry-After`; an automation's jobs do not count"),
    { what: 'Agent jobs not final', key: 'document', limit: '1', window: 'at once', over: '409 `job_running`, naming who started it', owner: 'SAG-01' },
    // GRN-6.1: the sources a person picks for Draft and Refine
    { what: 'Sources a Draft or Refine names ("Use these sources")', key: 'job', limit: num(AGENT_JOB_LIMITS.sourcesMax), window: '—', over: '400 `validation_failed`', owner: 'GRN-6' },
    { what: 'Passages among the sources of a Draft or Refine, in all', key: 'job', limit: `${num(AGENT_JOB_LIMITS.sourcePassageBytes)} bytes`, window: '—', over: '400 `validation_failed`', owner: 'GRN-6' },
    { what: "Text of a job's sources in the agent's prompt, in all", key: 'job', limit: `${num(JOB_SOURCE_PROMPT_CHARS)} characters`, window: '—', over: 'the longest are cut; with the Specs tools the agent reads the rest', owner: 'GRN-6' },
    // GRN-6.2: where a Draft or Refine had to guess, a comment on the passage
    { what: 'Guesses of one Draft or Refine that become comments', key: 'job', limit: num(AGENT_JOB_LIMITS.guessesMax), window: '—', over: 'the rest are left out; one that quotes no passage of the document, or holds a secret, is left out', owner: 'GRN-6' },
    // TRC-1: what each requirement the agent wrote rests on
    { what: 'Sources one Draft or Refine names for its requirements', key: 'job', limit: num(SPEC_AGENT_NAMED_SOURCES_MAX), window: '—', over: 'the rest are left out', owner: 'TRC-1' },
    { what: 'Areas of a product partly built, partly new that Get started keeps, and the folders of one the home names', key: 'project; area', limit: `${num(WORKFLOW_STATE_LIMITS.productAreas)}; ${num(PROJECT_HOME_LIMITS.areaPaths)}`, window: '—', over: 'the save answers `invalid_input` and nothing is stored; the other folders are in the saved run', owner: 'RPL-4' },
    { what: 'Folders of new code in `get_code_coverage`; files named for each', key: 'call', limit: `${num(SPECS_MCP_LIMITS.newCodeFolders)}; ${num(SPECS_MCP_LIMITS.newCodeNames)}`, window: '—', over: 'the ones that wait longest first; `newCode.more` counts the rest', owner: 'RPO-8' },
    { what: 'A file `read_code_file_as_rules` reads; one page of it in words; processes, decisions and rules it lists', key: 'call', limit: `${bytes(CODE_FILE_MAX_BYTES)}; ${num(SPECS_MCP_LIMITS.ruleFilePageChars)} characters; ${num(SPECS_MCP_LIMITS.ruleFileEntries)}`, window: '—', over: '`too_large`; `next`, a cursor for the next page; `entriesTotal` counts the rest', owner: 'CIX-8' },
    { what: 'Folders or files one `get_code_coverage` call asks the last change of', key: 'call', limit: num(SPECS_MCP_LIMITS.lastChangedPaths), window: '—', over: '`invalid_input`', owner: 'RPL-4' },
    { what: 'Sources one suggestion or proposed document of an agent names', key: 'call', limit: num(SPECS_MCP_LIMITS.sourcesPerCall), window: '—', over: '`invalid_input`; nothing is written', owner: 'TRC-1' },
    { what: 'Pieces of code one suggestion or proposed document of an agent names as evidence, and the characters of their lines in all', key: 'call', limit: `${num(SPECS_MCP_LIMITS.evidencePerCall)}; ${num(SPECS_MCP_LIMITS.evidenceChars)}`, window: '—', over: '`invalid_input`; nothing is written', owner: 'RUL-1' },
    { what: 'Rules one suggestion or proposed document of an agent gives a state, and the reason of one it concluded', key: 'call', limit: `${num(SPECS_MCP_LIMITS.ruleStatesPerCall)}; ${num(FEATURE_RULE_LIMITS.conclusionChars)} characters`, window: '—', over: '`invalid_input`; nothing is written', owner: 'RUL-2' },
    { what: 'Rules that were not read in the code `read_spec_document` names', key: 'answer', limit: num(SPECS_MCP_LIMITS.ruleCertainties), window: '—', over: 'the first are named, `total` counts all', owner: 'RUL-2' },
    // SAG-09's Ask the agent (the daily cost is the organisation's agent cost above: a streaming answer reserves its cap)
    { what: "An Ask the agent answer's model cost (reserved in the day's agent cost while it streams)", key: 'answer', limit: withVariable(usd(a.chatMaxCostUsd), 'SPECS_AGENT_CHAT_MAX_COST_USD'), window: '—', over: 'the runner stops the turn; the answer ends `failed` / `cost_limit`', owner: 'SAG-09', variables: ['SPECS_AGENT_CHAT_MAX_COST_USD'] },
    { what: 'An Ask the agent answer', key: 'answer', limit: withVariable(duration(a.chatTimeoutMs / 1000), 'SPECS_AGENT_CHAT_TIMEOUT_MS'), window: '—', over: 'the answer ends `failed` / `timeout`', owner: 'SAG-09', variables: ['SPECS_AGENT_CHAT_TIMEOUT_MS'] },
    // BRN-1.1: a turn that runs a workflow skill (Get started, Reverse engineering) has caps of its own
    { what: "An Ask the agent answer that runs a workflow skill (Get started, Reverse engineering, Demand list, Parity, Missing topics, Compare releases, Questions for each role, the reviews of a whole document): its model cost, reserved the same way", key: 'answer', limit: withVariable(usd(a.chatWorkflowMaxCostUsd), 'SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD'), window: '—', over: "the runner stops the turn; the answer ends `failed` / `cost_limit`, and the workflow's state keeps its last finished step. When the day's agent cost has no room for it, the answer has the cap above", owner: 'BRN-1', variables: ['SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD'] },
    { what: "An Ask the agent answer that runs a workflow skill (also one its agent took by itself), and an automation's", key: 'answer', limit: withVariable(duration(Math.max(a.chatWorkflowTimeoutMs, a.chatTimeoutMs) / 1000), 'SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS'), window: '—', over: "the answer ends `failed` / `timeout`, and the workflow's state keeps its last finished step", owner: 'BRN-1', variables: ['SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS'] },
    { what: 'One request to write in Ask the agent, all parts of its answer together: its model cost; each part at most a workflow\'s, and what the day still has', key: 'answer', limit: withVariable(usd(a.chatRequestMaxCostUsd), 'SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD'), window: '—', over: 'the work ends with what is written and says what the rest needs; `requestUsd` of the organisation holds in its place', owner: 'TIM-1', variables: ['SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD'] },
    { what: 'How long such a request goes on, all parts of its answer together', key: 'answer', limit: withVariable(duration(a.chatRequestTimeoutMs / 1000), 'SPECS_AGENT_CHAT_REQUEST_TIMEOUT_MS'), window: '—', over: 'the work ends with what is written and says what is left, with **Go on**', owner: 'TIM-1', variables: ['SPECS_AGENT_CHAT_REQUEST_TIMEOUT_MS'] },
    // RPO-7.2: an answer that works on an area of a long recovery run
    { what: 'One try of an area of a long recovery run: its model cost, reserved while it is worked on', key: 'try', limit: withVariable(usd(c.specsRecovery.areaMaxCostUsd), 'SPECS_RECOVERY_AREA_MAX_COST_USD'), window: '—', over: 'the runner stops the answer; the area waits for its next try, `cost_limit`', owner: 'RPO-7', variables: ['SPECS_RECOVERY_AREA_MAX_COST_USD'] },
    { what: "Long recovery runs' cost, all together, apart from the day's agent cost", key: 'organisation', limit: withVariable(usd(c.specsRecovery.orgDailyCostUsd), 'SPECS_RECOVERY_ORG_DAILY_COST_USD'), window: '1 day (UTC)', over: 'the run pauses, `daily_limit`, and goes on the next day by itself', owner: 'RPO-7', variables: ['SPECS_RECOVERY_ORG_DAILY_COST_USD'] },
    { what: 'Branches of a long recovery run with a tree that write', key: 'run', limit: `${num(RECOVERY_LIMITS.branchesAtOnce)}, or what the plan lets run (but ${num(RECOVERY_LIMITS.areasAtOnce)} at least), or what an admin set for the agents' work`, window: 'at once', over: 'the others wait, and the page of the run says which of the two it is', owner: 'WHL-3' },
    { what: 'Branches of a long recovery run that fail one after another, those that worked at the same time counted once', key: 'run', limit: num(RECOVERY_LIMITS.branchFailuresInARow), window: '—', over: 'the run pauses, `failures`', owner: 'WHL-3' },
    { what: 'What a person can let one branch of a long recovery run cost, at least; the part of the budget of a run with branches that no answer gets', key: 'branch; run', limit: `${usd(RECOVERY_LIMITS.branchMinUsd)}; ${num(KEPT_BACK * 100)} %`, window: '—', over: '400 `validation_failed`, or 409 `conflict` (`details.reason`: `recovery_branch_budget`) when it cost as much; the run pauses, `budget`, before it costs more than its budget', owner: 'WHL-3' },
    { what: 'Areas of a long recovery run that are worked on, each in another repository', key: 'run', limit: num(RECOVERY_LIMITS.areasAtOnce), window: 'at once', over: 'the others wait', owner: 'RPO-7' },
    // WHL-1: the reading of a product, and the branches of its tree
    { what: 'Files of the code that the readers of a long recovery run open; characters of its documents that they read', key: 'run', limit: `${num(READ_LIMITS.files)}; ${num(READ_LIMITS.documentChars)}`, window: '—', over: 'the most telling files of each folder are opened, and the others go where the files beside them go; the tree says how many were read', owner: 'WHL-1' },
    { what: 'What one reader of a product gets: characters; files', key: 'job', limit: `${num(READ_LIMITS.partChars)}; ${num(READ_LIMITS.partFiles)}`, window: '—', over: 'another reader gets the next ones', owner: 'WHL-1' },
    { what: 'Agents that read for one long recovery run', key: 'run', limit: `${num(READING_LIMITS.jobsAtOnce)}, one less than the organisation may have`, window: 'at once', over: 'the other parts wait', owner: 'WHL-1' },
    { what: 'What the reading of a product may cost while nobody said what the run may', key: 'run', limit: `${READING_LIMITS.perFileUsd} USD for each file, ${usd(READING_LIMITS.leastUsd)} to ${usd(READING_LIMITS.mostUsd)}`, window: '—', over: 'the run pauses, `budget`', owner: 'WHL-1' },
    { what: 'Rounds in which names, and what is nowhere in the tree, are asked about once more', key: 'run', limit: num(REPAIR_ROUNDS), window: '—', over: 'the server names the feature from its sentence, and a file goes where the files beside it are', owner: 'WHL-1' },
    { what: 'Features of a tree that are asked about because they may be several; that only documents describe, and the findings of the code that are looked through for them', key: 'question', limit: `${num(APART_MAX)}; ${num(ONE_SIDED.features)}, ${num(ONE_SIDED.findings)}`, window: '—', over: 'the others stay as they are, and a person sees them in the tree', owner: 'WHL-1' },
    { what: 'What one agent compares, the documents of features with their code: features; characters', key: 'job', limit: `${num(COMPARED_TOGETHER.features)}; ${num(COMPARED_TOGETHER.chars)}`, window: '—', over: 'another agent gets the next ones; one long feature is compared alone', owner: 'WHL-1' },
    { what: 'Differences that a feature of a tree shows; of these, what only one side says', key: 'feature', limit: `${num(PRODUCT_TREE_LIMITS.differs)}; ${num(PRODUCT_TREE_LIMITS.oneSided)} promises without code and ${num(PRODUCT_TREE_LIMITS.oneSided)} rules that no document names`, window: '—', over: 'what both sides say stands first, and the rest is left out', owner: 'WHL-1' },
    { what: 'Features that one branch of a tree writes', key: 'branch', limit: num(CUT_LIMITS.pages), window: '—', over: 'the family is divided into several branches', owner: 'WHL-1' },
    { what: 'Tries of an area of a long recovery run; tries that fail one after another', key: 'area; run', limit: `${num(RECOVERY_LIMITS.tries)}; ${num(RECOVERY_LIMITS.failuresInARow)}`, window: '—', over: 'the area failed, with the reason; the run pauses, `failures`', owner: 'RPO-7' },
    { what: 'An answer that works on an area; answers of one try', key: 'answer; try', limit: `${duration(AREA_TIMEOUT_MS / 1000)}; ${num(ROUNDS_PER_TRY)}`, window: '—', over: 'it goes on in the next answer when it proposed something and money is left; else the try failed, `timeout`', owner: 'RPO-7' },
    { what: 'An answer of a long recovery run that looks for the parts of the system; its model cost; answers for one map', key: 'answer; run', limit: `${duration(MAP_TIMEOUT_MS / 1000)}; ${usd(MAP_MAX_USD)}; ${num(MAP_TRIES)}`, window: '—', over: 'the map is drawn with what the rules found', owner: 'DGN-1' },
    { what: 'Notifications that areas of a long recovery run are ready', key: 'run', limit: '1', window: '1 h', over: 'the next one has them too', owner: 'RPO-7' },
    { what: 'Features a long recovery run proposes to put together', key: 'run', limit: num(RECOVERY_LIMITS.merges), window: '—', over: 'the clearest are kept', owner: 'RPO-7' },
    { what: 'Ask the agent answers a person asks for (deleted chats count)', key: 'person and organisation', limit: withVariable(num(a.chatTurnsPerPersonPerDay), 'SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY'), window: '1 day (UTC)', over: '429 `rate_limited` with `Retry-After` (the next UTC midnight)', owner: 'SAG-09', variables: ['SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY'] },
    { what: 'Ask the agent answers streaming', key: 'chat', limit: '1', window: 'at once', over: '409 `turn_in_progress` (AGT-9: a send with `delivery` queues or steers instead)', owner: 'SAG-09' },
    // AGT-9: messages sent while an answer streams (Queue, Steer)
    { what: 'Messages that wait in an Ask the agent chat while its answer streams (queued, or a steer not taken yet)', key: 'chat', limit: num(AGENT_CHAT_LIMITS.queuedPerChat), window: 'at once', over: '422 `limit_reached` (`details.limit`: `queued_messages`, `details.max`)', owner: 'AGT-9' },
    { what: 'A steer the running answer did not take', key: 'message', limit: `${num(STEER_WAIT_MS / 1000)} s`, window: '—', over: 'it waits as a queued message does and is asked after the answer (the job `agent_chat.start_queued` makes sure)', owner: 'AGT-9' },
    { what: 'Ask the agent answer streams open', key: 'person, per instance', limit: num(CHAT_STREAMS_PER_PERSON), window: 'at once', over: '429 `rate_limited` (`details.limit`: `agent_chat_streams`)', owner: 'SAG-09' },
    { what: 'Messages of an Ask the agent chat (questions and answers)', key: 'chat', limit: num(AGENT_CHAT_LIMITS.messagesPerChat), window: '—', over: '409 `chat_full`: start a new chat', owner: 'SAG-09' },
    { what: "Documents an Ask the agent chat's changes list, and one decision on them goes through", key: 'chat', limit: num(AGENT_CHAT_LIMITS.changedDocuments), window: '—', over: 'the first changed are listed (`truncated: true`) and decided; 400 `validation_failed` for more `documentIds`', owner: 'EDT-1' },
    { what: 'A question to Ask the agent', key: 'message', limit: `${num(AGENT_CHAT_LIMITS.messageChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'SAG-09' },
    { what: 'Items a question to Ask the agent points at (the @ picker, Add to chat)', key: 'message', limit: num(AGENT_CHAT_LIMITS.referencesPerMessage), window: '—', over: '400 `validation_failed`', owner: 'AGT-4' },
    { what: 'Passages a question to Ask the agent adds (Add to chat), in all', key: 'message', limit: `${num(AGENT_CHAT_LIMITS.passageBytes)} bytes`, window: '—', over: '400 `validation_failed`', owner: 'AGT-4' },
    { what: 'Documents of the project that a question to Ask the agent names to the agent', key: 'turn', limit: `${num(PROMPT_DOCUMENTS_MAX)}; ${num(PROMPT_DOCUMENTS_SHORT)} of a project that has more`, window: '—', over: 'some of each kind; the agent is told how many are missing and below which feature, and lists or searches them', owner: 'QAL, BIG-1' },
    { what: 'Specs and documents on a page of `list_spec_documents`', key: 'page', limit: `${num(SPECS_MCP_LIMITS.documentsPageMax)} (${num(SPECS_MCP_LIMITS.documentsPageDefault)} unless asked)`, window: '—', over: 'the next page (`nextCursor`)', owner: 'QAL' },
    { what: "Text of a question's references and files in the agent's prompt, in all", key: 'turn', limit: `${num(AGENT_CHAT_PROMPT_SOURCE_CHARS)} characters`, window: '—', over: 'the longest are cut; the agent reads the rest with its tools', owner: 'AGT-4' },
    // AGT-4.2: files attached to a question
    { what: 'Files a question to Ask the agent sends', key: 'message', limit: num(AGENT_CHAT_LIMITS.attachmentsPerMessage), window: '—', over: '400 `validation_failed`', owner: 'AGT-4.2' },
    { what: 'Files attached to an Ask the agent chat that no question took yet (refused and failed ones do not count)', key: 'chat', limit: num(AGENT_CHAT_LIMITS.attachmentsPerMessage), window: 'at once', over: '422 `limit_reached` (`details.limit`: `attachments_per_message`)', owner: 'AGT-4.2' },
    { what: "Text of a file attached to Ask the agent, once converted", key: 'file', limit: `${num(ATTACHMENT_TEXT_MAX_CHARS)} characters`, window: '—', over: 'the file is `failed` / `too_large`', owner: 'AGT-4.2' },
    { what: 'A file attached to Ask the agent that no question took', key: 'file', limit: `${num(UNSENT_RETENTION_DAYS)} days`, window: '—', over: 'the daily `agent_chat.attachments.sweep` deletes it (an upload never finished after 24 hours, a refused or failed file after a day)', owner: 'AGT-4.2' },
    // AGT-3.1: skills in Ask the agent
    { what: "Skills the Ask the agent's instructions list (name and description)", key: 'turn', limit: num(AGENT_CHAT_PROMPT_SKILLS), window: '—', over: 'the rest are counted; the agent lists them with `list_skills`', owner: 'AGT-3' },
    { what: "Text of the skill a question chose, in the agent's prompt", key: 'turn', limit: `${num(AGENT_CHAT_PROMPT_SKILL_CHARS)} characters`, window: '—', over: 'the rest is cut; the agent reads it with `read_skill`', owner: 'AGT-3' },
    { what: 'Skills an Ask the agent answer records (the chosen one and each one `read_skill` read)', key: 'answer', limit: num(AGENT_CHAT_LIMITS.skillsPerMessage), window: '—', over: 'the next ones are read but not recorded', owner: 'AGT-3' },
    // AGT-6: chats shared on work items
    { what: 'Ask the agent chats shared on one work item', key: 'work item', limit: num(AGENT_CHAT_LIMITS.sharedChatsPerItem), window: 'at once', over: '422 `limit_reached` (`details.limit`: `shared_chats_per_item`): unshare one first', owner: 'AGT-6' },
    { what: 'Text of the copy of a chat shared on a work item', key: 'shared chat', limit: `${num(AGENT_CHAT_LIMITS.sharedChatChars)} characters`, window: '—', over: '422 `limit_reached` (`details.limit`: `shared_chat_chars`): start a new chat', owner: 'AGT-6' },
    // LIV-6: what the agent still knows of a chat, and going on in a new one
    { what: 'What the agent gets of an Ask the agent chat with a question (the summary with which it began, and the newest messages)', key: 'chat', limit: `${num(AGENT_CHAT_LIMITS.historyChars)} characters`, window: '—', over: 'older messages are left out: the chat has a line where the agent begins to read', owner: 'LIV-6' },
    { what: 'A page of the agent that a person changed before it was made (`text` of Create; the longest page of an agent, and what the person adds)', key: 'page', limit: `${num(AGENT_CHAT_LIMITS.pageTextChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'BIG-2' },
    { what: 'Pages in the list of those that the agent wrote and that wait for a person, of one chat or one long run', key: 'list', limit: num(TAKE_OVER_LIMITS.pages), window: '—', over: 'the others are counted (`more`); those that wait come first', owner: 'BIG-2' },
    { what: 'How full an Ask the agent chat is, by that or by its messages, when the panel offers once to go on in a new one', key: 'chat', limit: `${num(AGENT_CHAT_LIMITS.goOnPercent)} %`, window: '—', over: 'the offer is shown until the person answers it', owner: 'LIV-6' },
    { what: 'The summary with which an Ask the agent chat begins that goes on from another one', key: 'chat', limit: `${num(AGENT_CHAT_LIMITS.summaryChars)} characters`, window: '—', over: "the model's is cut at the end of a line; the person's correction is refused: 400 `validation_failed`", owner: 'LIV-6' },
    // AGT-5: a person's chat history
    { what: 'Ask the agent chats a person pins in a project', key: 'person and project', limit: num(AGENT_CHAT_LIMITS.pinnedChats), window: 'at once', over: '422 `limit_reached` (`details.limit`: `pinned_chats`): unpin one first', owner: 'AGT-5' },
    { what: 'The title of an Ask the agent chat (Rename)', key: 'chat', limit: `${num(AGENT_CHAT_LIMITS.titleChars)} characters`, window: '—', over: '400 `validation_failed`', owner: 'AGT-5' },
    { what: 'An Ask the agent chat kept without use', key: 'chat', limit: withVariable(`${num(a.chatRetentionDays)} days`, 'SPECS_AGENT_CHAT_RETENTION_DAYS'), window: '—', over: 'the daily `agent_chat.purge` removes it (a deleted chat goes 24 hours after Delete chat)', owner: 'SAG-09', variables: ['SPECS_AGENT_CHAT_RETENTION_DAYS'] },
    // AGT-2.3: what one answer's turn writes through the Specs tools
    { what: 'Suggestions an Ask the agent answer makes through its tools', key: 'answer', limit: withVariable(num(a.chatSuggestionsPerTurn), 'SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN'), window: '—', over: 'the tool answers `limit_reached` (`details.limit`: `suggestions_per_turn`); the agent says what it did not do', owner: 'AGT-2', variables: ['SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN'] },
    { what: "Documents an Ask the agent answer's suggestions and comments are in", key: 'answer', limit: withVariable(num(a.chatDocumentsPerTurn), 'SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN'), window: '—', over: 'a write in another document answers `limit_reached` (`documents_per_turn`)', owner: 'AGT-2', variables: ['SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN'] },
    { what: 'Comments (on documents and work items) an Ask the agent answer writes', key: 'answer', limit: withVariable(num(a.chatCommentsPerTurn), 'SPECS_AGENT_CHAT_COMMENTS_PER_TURN'), window: '—', over: 'the tool answers `limit_reached` (`comments_per_turn`)', owner: 'AGT-2', variables: ['SPECS_AGENT_CHAT_COMMENTS_PER_TURN'] },
    // DFT-2: what the code and the documents say differently
    { what: 'New differences between code and documents that one Ask the agent answer, or one run of an automation, writes down (known ones do not count)', key: 'answer; run', limit: num(DIFFERENCE_LIMITS.perRun), window: '—', over: 'report_difference answers `limit_reached` with how many more it found so far (`details.left`); the agent says so in its answer', owner: 'DFT-2' },
    { what: 'Differences between code and documents of a project that wait for a decision', key: 'project', limit: num(DIFFERENCE_LIMITS.waiting), window: 'at once', over: 'a new one is not written down: report_difference answers `limit_reached`, a check goes on without it', owner: 'DFT-1' },
    { what: 'Proposals an Ask the agent answer carries (its tools and its text together)', key: 'answer', limit: num(AGENT_CHAT_LIMITS.proposalsPerMessage), window: '—', over: 'a proposal tool answers `limit_reached`; more in the text are dropped', owner: 'AGT-2' },
    { what: "People the Ask the agent's comment mentions (members of the project only)", key: 'comment', limit: num(AGENT_CHAT_LIMITS.mentionsPerComment), window: '—', over: 'the other mentions are left as plain names (`droppedMentions`); nothing is refused', owner: 'AGT-2' },
    // LIV-3: the helpers of one answer
    { what: 'Helpers of an Ask the agent answer that work at the same time', key: 'answer', limit: `${num(AGENT_CHAT_HELPER_LIMITS.atOnceStart)}, or what the organisation set, 0 to ${num(AGENT_CHAT_HELPER_LIMITS.atOnce)} (**Settings → AI → Helpers of the agent**)`, window: 'at once', over: 'the next ones wait until one ends', owner: 'LIV-3' },
    { what: 'Helpers the agent asks in one call; for one answer', key: 'call; answer', limit: `${num(SPEC_AGENT_HELPERS_PER_CALL)}; ${num(AGENT_CHAT_HELPER_LIMITS.perAnswer)}`, window: '—', over: 'none is started, and the agent is told', owner: 'LIV-3' },
    { what: 'A helper', key: 'helper', limit: duration(SPEC_AGENT_HELPER_MAX_MS / 1000), window: '—', over: 'it is told to finish shortly before, then ended; the agent gets what it wrote', owner: 'LIV-3' },
    { what: 'What a helper tells the agent', key: 'helper', limit: `${num(AGENT_CHAT_HELPER_LIMITS.resultWords)} words, ${num(AGENT_CHAT_HELPER_LIMITS.resultChars)} characters`, window: '—', over: 'the rest is cut, and the agent is told', owner: 'LIV-3' },
    { what: "The model cost of an answer's helpers (it is part of the answer's own cost)", key: 'answer', limit: `${num(SPEC_AGENT_HELPERS_FINISH_AT * 100)} % of what the answer may cost`, window: '—', over: 'the open helpers are told to finish and no new one begins; at 100 % they are ended, and the agent writes the answer with what it has', owner: 'LIV-3' },
    // AGT-8: the web of one answer (search_web, read_web_page)
    { what: 'Web searches an Ask the agent answer makes', key: 'answer', limit: num(SPEC_AGENT_WEB_SEARCHES_PER_TURN), window: '—', over: 'search_web answers `limit_reached`; the agent says what it could not look up', owner: 'AGT-8' },
    { what: 'Web pages an Ask the agent answer reads', key: 'answer', limit: num(SPEC_AGENT_WEB_PAGES_PER_TURN), window: '—', over: 'read_web_page answers `limit_reached`', owner: 'AGT-8' },
    { what: 'Text of one web page the agent reads', key: 'page', limit: `${num(SPEC_AGENT_WEB_TEXT_MAX)} characters`, window: '—', over: 'the rest is cut (`truncated`)', owner: 'AGT-8' },
    { what: 'Opening one web page (the agent workspace\'s browser)', key: 'page', limit: `${num(SPEC_AGENT_WEB_OPEN_TIMEOUT_MS / 1000)} s`, window: '—', over: 'the page counts as not read (`failed`); a search says "I could not search the web just now"', owner: 'AGT-8' },
    // RPO-5: the repositories an answer opens on demand (open_repository, the runner's codeReading channels)
    { what: "Repositories a project's agent keeps open", key: 'project', limit: num(AGENT_WORKSPACE_REPOSITORIES), window: 'at once', over: 'the others are opened when a question needs them', owner: 'RPO-5' },
    { what: 'Repositories an Ask the agent answer opens', key: 'answer', limit: num(CODE_REPOSITORIES_OPENED_MAX), window: '—', over: 'open_repository answers `limit_reached`; the agent names what it could not read', owner: 'RPO-5' },
    { what: 'Repositories opened on demand and open now', key: 'chat; agent workspace', limit: `${num(CODE_READING_LIMITS.openPerSession)}; ${num(CODE_READING_LIMITS.openPerWorkspace)}`, window: 'at once', over: 'the one the chat used longest ago is closed; a full workspace: `cache_full`', owner: 'RPO-5' },
    { what: 'Clones of repositories opened on demand', key: 'agent workspace', limit: num(CODE_READING_LIMITS.opening), window: 'at once', over: 'the next one waits', owner: 'RPO-5' },
    { what: 'Disk of the repositories opened on demand', key: 'agent workspace', limit: `${num(CODE_READING_LIMITS.cacheShare * 100)}% of the volume, at most ${bytes(CODE_READING_LIMITS.cacheMaxBytes)} (the runner's \`NEXGILE_READING_CACHE_BYTES\`)`, window: '—', over: 'the clones nobody reads go, the one used longest ago first; when every one is read: `cache_full`; a larger repository: `too_large`', owner: 'RPO-5' },
    { what: 'Free disk before a repository is opened on demand', key: 'agent workspace', limit: `at least ${bytes(CODE_READING_LIMITS.minFreeBytes)}`, window: '—', over: '`low_disk`: nothing is opened, and the answer says so', owner: 'RPO-5' },
    { what: 'Kept indexes of repositories that are not open', key: 'agent workspace', limit: `${num(CODE_READING_LIMITS.indexShare * 100)}% of the volume, at most ${bytes(CODE_READING_LIMITS.indexMaxBytes)}`, window: '—', over: 'the one used longest ago goes; the next search of all repositories reads it again', owner: 'RPO-5' },
    { what: 'Search of all repositories: words, repositories named, passages, passages of one repository', key: 'search', limit: `${num(CODE_READING_LIMITS.searchQueryChars)} characters; ${num(CODE_SEARCH_NAMED_MAX)}; ${num(CODE_READING_LIMITS.searchHits)}; ${num(CODE_READING_LIMITS.searchHitsPerRepository)}`, window: '—', over: 'search_code_all answers `invalid_input` for the first two; the passages with the most of the words come first', owner: 'RPO-5' },
    { what: 'Repositories the question names to the agent, of each kind', key: 'answer', limit: num(AGENT_CHAT_PROMPT_REPOSITORIES), window: '—', over: 'the rest are counted; `get_code_index_status` names them', owner: 'RPO-5' },
    // RPO-10: the code of releases (open_code_release, compare_code_releases, the runner's codeRelease channels)
    { what: 'Releases whose code an Ask the agent answer opens (one in two repositories counts twice)', key: 'answer', limit: num(CODE_RELEASES_OPENED_MAX), window: '—', over: 'open_code_release answers `limit_reached`; the agent names what it could not read', owner: 'RPO-10' },
    { what: 'Releases whose code is open at once', key: 'chat', limit: num(CODE_RELEASE_LIMITS.openPerSession), window: 'at once', over: 'the one the chat used longest ago is closed', owner: 'RPO-10' },
    { what: 'Releases whose code is on the disk', key: 'agent workspace', limit: `${num(CODE_RELEASE_LIMITS.onDisk)}, with at least ${bytes(CODE_READING_LIMITS.minFreeBytes)} free`, window: 'at once', over: 'the one used longest ago that nobody reads goes; without one: `cache_full` or `low_disk`, and the answer says so', owner: 'RPO-10' },
    { what: "A release's code nobody asked about", key: 'agent workspace', limit: `${num(CODE_RELEASE_LIMITS.unusedMs / 86_400_000)} days`, window: '—', over: 'it goes, with its index and its code graph; the next question opens it again', owner: 'RPO-10' },
    { what: 'Files a comparison of two releases lists; files whose differences one call shows', key: 'call', limit: `${num(CODE_RELEASE_LIMITS.comparedFiles)}; ${num(CODE_RELEASE_LIMITS.comparedPaths)}`, window: '—', over: 'the folders are listed instead, to be asked for one by one', owner: 'RPO-10' },
    { what: 'Differences of one file, and of all files of a call', key: 'call', limit: `${num(CODE_RELEASE_LIMITS.differenceChars)}; ${num(CODE_RELEASE_LIMITS.differencesChars)} characters`, window: '—', over: 'the rest is cut, and the answer says so', owner: 'RPO-10' },
    { what: "Releases with code the question names to the agent", key: 'answer', limit: num(AGENT_CHAT_RELEASES_NAMED), window: '—', over: 'the rest are counted; a release named in the question is found all the same', owner: 'RPO-10' },
    { what: "Calls that read a release's list of files for its coverage (GitLab)", key: 'repository', limit: num(CODE_COVERAGE_LIMITS.releasePages), window: '—', over: 'only that part is counted, and the answer says so (`truncated`)', owner: 'RPO-10' },
    // SAG-08's agent checks
    { what: 'Work items one check against code reads', key: 'job', limit: '100', window: '—', over: '422 `too_many_items` (`details.max`, `details.count`)', owner: 'SAG-08' },
    { what: "An agent check's report (`result`)", key: 'job', limit: '256 KB', window: '—', over: "the analysis's findings past 1,000 are left out (the counts stay whole); a status proposal's evidence is cut to 500 characters", owner: 'SAG-08' },
    // SAG-06's drift checks on pull requests
    {
      what: 'Drift checks a repository starts (a re-run on GitHub does not count again)',
      key: 'repository',
      limit: withVariable(num(c.drift.perRepositoryPerHour), 'DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR'),
      window: '1 h',
      over: 'the check run completes `skipped`, "Hourly limit for drift checks reached"; no agent job starts',
      owner: 'SAG-06',
      variables: ['DRIFT_CHECKS_PER_REPOSITORY_PER_HOUR'],
    },
    { what: 'Drift checks', key: 'pull request head commit', limit: '1', window: '—', over: 'a second delivery for the same commit adds nothing; a newer commit cancels the older check', owner: 'SAG-06' },
    // PRQ-1's automatic review of pull requests
    { what: 'Cost of the automatic reviews of a pull request, all its commits together', key: 'pull request', limit: `US$${num(REVIEW_LIMITS.maxCostUsd)}; an Owner or Admin may set US$${REVIEW_LIMIT_MIN_USD} to US$${num(REVIEW_LIMIT_MAX_USD)}`, window: '—', over: 'the check ends grey and says so; what was found before stays', owner: 'PRQ-2' },
    { what: 'Cost of the automatic reviews of a repository, where an Owner or Admin set it', key: 'repository', limit: 'none until it is set', window: 'a UTC day; a UTC month', over: 'the review is left out, the check says until when; after a higher limit it can be made up', owner: 'PRQ-2' },
    { what: "Characters of a team's rules for the reviews (`REVIEW.md`)", key: 'review', limit: `${num(REVIEW_RULES_LIMITS.fileChars)} of one file, ${num(REVIEW_RULES_LIMITS.reviewChars)} together`, window: '—', over: 'the end is not read; the page and the summary say so', owner: 'PRQ-2' },
    { what: 'Months in one file of the numbers of the reviews', key: 'request', limit: num(REVIEW_EXPORT_MAX_MONTHS), window: '—', over: '400 that names `to`', owner: 'PRQ-2' },
    // SCN-7: new code against public code
    { what: 'New code that is compared with public code at once', key: 'check', limit: `${num(RUNNER_PUBLIC_CODE_LIMITS.files)} files, ${num(RUNNER_PUBLIC_CODE_LIMITS.prints)} fingerprints (about 60,000 new lines)`, window: '—', over: 'the rest is not compared: the check says "Only a part was checked", and so does the pull request', owner: 'SCN-7' },
    { what: 'Passages kept of one check of public code', key: 'check', limit: num(PUBLIC_CODE_LIMITS.hits), window: '—', over: 'those that have to be written anew come first; the page says that only the first ones are kept', owner: 'SCN-7' },
    { what: 'Projects whose code may be used', key: 'organisation', limit: `${num(PUBLIC_CODE_LIMITS.allowed)} names of ${num(PUBLIC_CODE_LIMITS.allowedChars)} characters`, window: '—', over: '400 that names `allowed`', owner: 'SCN-7' },
    { what: 'Checks of public code in one file', key: 'request', limit: num(PUBLIC_CODE_LIMITS.exported), window: '—', over: 'the newest ones are in it', owner: 'SCN-7' },
    { what: 'Checks of public code kept', key: 'organisation', limit: `${num(CHECKS_KEPT_DAYS)} days`, window: '—', over: 'the daily sweep deletes them', owner: 'SCN-7' },
    { what: 'Time for the outside service that compares with public code', key: 'check', limit: `${num(SERVICE_MS / 1000)} s`, window: '—', over: 'the check goes on with our own set and says that the service gave no answer', owner: 'SCN-7' },
    { what: 'The set of fingerprints of public code', key: 'installation', limit: `${num(MAX_SET_BYTES / 1024 / 1024)} MB, in the memory of each instance`, window: '—', over: '`public-code-set.ts put` refuses it', owner: 'SCN-7' },
    // SCN-4: the packages of the repositories
    { what: 'Files that name packages', key: 'version of a repository', limit: `${num(PACKAGE_LIMITS.files)} files of ${num(PACKAGE_LIMITS.fileBytes / 1_000_000)} MB, ${num(PACKAGE_LIMITS.packages)} packages in each`, window: '—', over: 'the page names the file with the reason, and says that not every file was read', owner: 'SCN-4' },
    { what: 'Versions that are marked', key: 'repository', limit: num(PACKAGE_LIMITS.marked), window: '—', over: '422 `limit_reached` with `marked_versions`', owner: 'SCN-4' },
    { what: 'Repositories whose packages are read by themselves', key: 'organisation', limit: `${num(PACKAGE_LIMITS.dueOfOne)} at once`, window: '1 minute', over: 'the others come in the next minutes; a push is read at once', owner: 'SCN-4' },
    { what: 'A repository is looked at without a push', key: 'repository', limit: 'once', window: `${num(PACKAGE_LIMITS.everyMs / 3_600_000)} hours`, over: '—', owner: 'SCN-4' },
    { what: 'The open database of weaknesses is read', key: 'installation', limit: 'once for each system of packages', window: `${num(ADVISORY_LIMITS.everyMs / 3_600_000)} hours`, over: 'a file that is broken, or that holds less than four fifths of what was known, changes nothing; it is asked again after an hour', owner: 'SCN-4' },
    { what: 'Repositories in one start of a repair of a package', key: 'request', limit: num(FINDING_SOURCE_LIMITS.repositoriesAtOnce), window: '—', over: '400 that names `repositoryIds`; without the list the first ones are taken', owner: 'SCN-4' },
    // PRQ-9: approving by a rule
    { what: 'Days that a rule watches before it may approve', key: 'rule', limit: num(APPROVAL_WATCH_DAYS), window: '—', over: '409 `still_watching`; a change of its conditions begins them again', owner: 'PRQ-9' },
    { what: 'Rules that approve small pull requests', key: 'organisation', limit: num(APPROVAL_RULES_MAX), window: '—', over: '409 `too_many_rules`', owner: 'PRQ-9' },
    { what: 'Changed lines and changed files of a pull request that a rule approves', key: 'pull request', limit: `${num(APPROVAL_LINES_MAX)} lines, ${num(APPROVAL_LINES_DEFAULT)} unless the rule says otherwise; ${num(APPROVAL_FILES_MAX)} files`, window: '—', over: 'the rule leaves it to a person, and its record says why', owner: 'PRQ-9' },
    { what: 'Approvals by a rule', key: 'rule', limit: `${num(APPROVAL_PER_DAY_DEFAULT)} unless the rule says otherwise, ${num(APPROVAL_PER_DAY_MAX)} at most`, window: 'a UTC day', over: 'the pull request waits for the next day', owner: 'PRQ-9' },
    { what: 'Automatic reviews that work at the same time', key: 'organisation', limit: num(REVIEW_LIMITS.atOnce), window: 'at once', over: 'the others wait as `queued`', owner: 'PRQ-1' },
    { what: 'Characters of a change that a review reads, and of one file', key: 'review', limit: `${num(READING_MAX_CHARS)}; ${num(READING_FILE_MAX_CHARS)}`, window: '—', over: 'the parts where a mistake costs most are read first; the summary names the files that were not read', owner: 'PRQ-1' },
    { what: 'Findings', key: 'review', limit: num(REVIEW_MAX_FINDINGS), window: '—', over: 'the agent is asked for the most important ones; the rest is left out', owner: 'PRQ-1' },
  ]
}

/** Every area of the page, in its order. */
export function limitAreas(routes: readonly RouteLimits[] = routeLimits(), counted: readonly CountedLimit[] = HAND_COUNTED_LIMITS, config: PlatformConfig = testConfig()): LimitArea[] {
  return [
    routeArea(routes),
    handCountedArea(counted),
    requestArea(config, routes),
    accountArea(config),
    runnerArea(config),
    gatewayArea(config),
    previewsArea(),
    webEditorArea(),
    publicationsArea(),
    computersArea(),
    talkArea(),
    tunnelsArea(),
    chatMovesArea(),
    allWorkArea(),
    sharedChatsArea(),
    storageArea(config),
    notificationArea(config),
    specsArea(config),
    pullRequestArea(),
    pullRequestReviewArea(),
    wikiArea(),
    dataArea(),
    sourcesArea(),
    companyMapArea(),
    companyModelArea(),
    companyNoteArea(),
    mapMatchArea(),
    mapQualityArea(),
    watchedNumbersArea(),
    mapWrongArea(),
    threadsArea(config),
    studioArea(),
  ]
}

const cell = (s: string) => s.replace(/\|/g, '\\|')

export function renderLimits(areas: readonly LimitArea[] = limitAreas(), pending: readonly PendingLimit[] = NOT_ON_MAIN): string {
  const out: string[] = [
    '# Limits',
    '',
    '<!-- Generated by scripts/limits/catalogue.ts (OPS-13). Do not edit: run `bun scripts/limits/catalogue.ts`. -->',
    '',
    'Every limit of Nexgile Cloud, read from the code: what is limited, what it is counted per, the limit, the window, ' +
      'what a client gets over it, and the issue that owns it. The bounds each kind of route must keep are checked by ' +
      '`apps/platform-api/test/limits-policy.test.ts`; a route that needs a looser rule has an exemption with a reason ' +
      'in `apps/platform-api/test/limits-exemptions.ts`.',
    '',
  ]
  for (const area of areas) {
    out.push(`## ${area.title}`, '', area.intro, '', '| What | Per | Limit | Window | Over it | Owner |', '|---|---|---|---|---|---|')
    for (const l of area.limits) out.push(`| ${[l.what, l.key, l.limit, l.window, l.over, l.owner].map(cell).join(' | ')} |`)
    out.push('')
  }
  if (pending.length > 0) out.push(
    '## Not on main yet',
    '',
    'Limits later issues add. When one lands, its variables are added to an area above (the catalogue test fails until ' +
      'they are).',
    '',
    '| What | Variables | Owner |',
    '|---|---|---|',
    ...pending.map((p) => `| ${[p.what, p.variables.length > 0 ? p.variables.map(code).join(', ') : '—', p.owner].map(cell).join(' | ')} |`),
    '',
  )
  return out.join('\n')
}

/**
 * Why the committed page is not what the catalogue writes: the rows it lacks (`missing`, naming the route or limit)
 * and the rows it has that the code no longer gives (`stale`); empty when the two are the same text.
 */
export function driftLines(committed: string, generated: string): string[] {
  if (committed === generated) return []
  const have = new Set(committed.split('\n'))
  const want = new Set(generated.split('\n'))
  const lines = [
    ...generated.split('\n').filter((l) => !have.has(l)).map((l) => `missing: ${l}`),
    ...committed.split('\n').filter((l) => !want.has(l)).map((l) => `stale: ${l}`),
  ]
  return lines.length > 0 ? lines : ['the same lines in another order or count']
}

if (import.meta.main) {
  const generated = renderLimits()
  if (process.argv.includes('--check')) {
    const drift = driftLines(readFileSync(LIMITS_DOC, 'utf8'), generated)
    if (drift.length > 0) {
      console.error(`docs/cloud/limits.md is out of date; run \`bun scripts/limits/catalogue.ts\`:\n${drift.join('\n')}`)
      process.exit(1)
    }
    console.log('docs/cloud/limits.md is up to date')
  } else {
    writeFileSync(LIMITS_DOC, generated)
    console.log('Wrote docs/cloud/limits.md')
  }
}
