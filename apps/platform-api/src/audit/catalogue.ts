/**
 * The audit action catalogue (PLT-10): every action any product writes to the audit log, with the target it names
 * and a strict schema for its `details`. `AuditAction` (the union of its keys) is the type of every audit action in
 * platform-api, so an action that is not listed here does not compile; `AuditSink.record` parses `details` with the
 * action's schema (see sink.ts).
 *
 * Rules for an entry (catalogue.test.ts checks them):
 * - the name matches `^[a-z_]+(\.[a-z_]+)+$`;
 * - `details` is a `z.strictObject`; ids, codes, counts and hashes only: never a person's name, email address,
 *   secret or token (no key named `email`, `name`, `displayName`, `token`, `secret`, `password`, `key` or `value`);
 *   every string has a `max()` of at most 200 (host names and domains: 253, the length of a DNS name);
 * - `sample` passes the schema and comes through `redactSensitiveValues` unchanged;
 * - `activity` (optional) puts a successful event in the activity feed every member reads (activity.ts, M4).
 *
 * Each issue that adds an audit action adds its entry here in its own change (PLT-05, PLT-07, PLT-09, PLT-11, …).
 * Runner-side actions (RUN-05's `repository.trusted`, RUN-11's and RUN-18's) arrive as runner events and are
 * recorded by `auditRunnerEventSink` (runner-event-sink.ts) with `actor.type = 'runner'`.
 *
 * `docs/cloud/audit-log.md` holds the table `bun scripts/audit.ts catalogue --markdown` prints (a test keeps it current).
 */
import { FLAG_KEY_PATTERN } from '@nexgile/platform-client/schemas/flags'
import { KNOWLEDGE_RECORDING_CONTENT_TYPES, KNOWLEDGE_RECORDING_REASONS } from '@nexgile/platform-client/schemas/knowledge-recordings'
import { PUSH_BROWSERS, PUSH_DEVICE_KINDS, PUSH_SHOWS, PUSH_SYSTEMS } from '@nexgile/platform-client/schemas/push'
import { KNOWLEDGE_FILE_CONTENT_TYPES } from '@nexgile/platform-client/schemas/specs-knowledge'
import { TASK_CHECK_ANSWERS, TASK_CHECK_FAILED, TASK_CHECK_KINDS, TASK_CHECK_UNSURE } from '@nexgile/platform-client/schemas/task-checks'
import { KNOWLEDGE_CONTENT_TYPES } from '../knowledge/limits.ts'
import { REFUSALS } from '../modules/own-machines/wire/messages.ts'
import {
  ACTS_THAT_NEED_A_RIGHT,
  CHAT_HOME_EVERY,
  RULES_THAT_REFUSE,
  CHAT_ROOM_WHO,
  AUDIT_LOOK_KINDS,
  RULE_CONTROL_STATES,
  RULE_EVIDENCE_GRADES,
  CODE_FINDING_SAID_STATES,
  CODE_FINDING_SEVERITIES,
  CODE_SEARCH_SCOPES,
  CODE_SEARCH_TRIGGERS,
  CODE_FINDING_STATES,
  CODE_FINDING_TELL_FROM,
  CodePageSchema,
  INVITATION_START_KINDS,
  ACCEPTED_DOCUMENTS,
  AGENT_CHAT_DOCUMENT_TYPES,
  AGENT_CHAT_PROPOSAL_KINDS,
  AGENT_WORK_ENDS,
  AGENT_CHAT_TARGET_TYPES,
  COMPANY_NOTE_CHOICES,
  MAP_WRONG_ABOUT,
  COMPANY_SOURCE_LIMITS,
  DATA_LIMITS,
  DATA_ACROSS_LIMITS,
  DATA_ACROSS_REASONS,
  DATA_QUESTION_STATES,
  DATA_REASONS,
  DATA_ROWS_BY,
  DATA_SYSTEMS,
  DATA_WAYS,
  AGENT_LIMIT_NAMES,
  BUDGET_PERIODS,
  BUDGET_ASK_SCOPES,
  BENEFIT_BY,
  BUDGET_REPORT_BY,
  BUDGET_SCOPES,
  BUDGET_SHARES,
  BUDGET_WORKS,
  SPEND_WORKS,
  AI_PERMISSION_MODES,
  AI_POLICY_GLOB_MAX,
  AI_POLICY_LIST_MAX,
  AI_PROVIDER_TYPES,
  AI_WORKSPACE_SCOPES,
  AuditExportFilters as AuditExportFiltersSchema,
  ATTACHMENT_TARGET_TYPES,
  BROWSER_SIGN_IN_ENDS,
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_EDIT_FIELDS,
  SKILL_PROPOSAL_KINDS,
  SKILL_TRY_LIMITS,
  AUTOMATION_FINAL_RUN_STATUSES,
  AUTOMATION_LIMITS,
  AUTOMATION_PAUSED_REASONS,
  AUTOMATION_RUN_STATUSES,
  AUTOMATION_LABEL_STARTER_ROLES,
  AUTOMATION_SKIP_REASONS,
  AUTOMATION_TRIGGER_TYPES,
  RecommendedEntryId,
  KNOWLEDGE_CONNECTION_KINDS,
  PERSON_SOURCE_KINDS,
  PERSONAL_SECRET_WINNERS,
  PERSON_SOURCE_MODES,
  CHAT_MOVE_FAILURES,
  PREVIEW_AUDIENCES,
  COMPUTER_ENDS, COMPUTER_REACHES, COMPUTER_SYSTEMS, PREVIEW_REACHES, PUBLICATION_AUDIENCES, PUBLICATION_REACHES,
  PREVIEW_END_REASONS,
  SharedChatCan,
  SharedChatOf,
  SharedChatRule,
  PROJECT_COPY_PARTS,
  CLOUD_RUN_MODES,
  CLOUD_RUN_STATUSES,
  COMBINED_DOWNLOAD_MODULES,
  COWORK_THREAD_DOORS,
  COWORK_THREAD_PERMISSION_MODES,
  COWORK_THREAD_STATES,
  COWORK_THREAD_WORKSPACE_CHOICES,
  DOCUMENT_FILE_FORMATS,
  DOCUMENT_FILE_PARTS,
  DECIDED_DIFFERENCE_STATES,
  DIFFERENCE_ENDS,
  DIFFERENCE_FINDERS,
  DIFFERENCE_ASKED_TOO_WHY, DIFFERENCE_REOPENERS,
  DIFFERENCE_STATES,
  FEEDBACK_LINK_FROM_KINDS,
  FEEDBACK_LINK_TO_KINDS,
  FEEDBACK_SOURCES,
  FEEDBACK_STATUSES,
  COMMIT_IDENTITIES,
  REPOSITORIES_BY,
  REPOSITORY_RIGHTS_PROBLEMS,
  GIT_SIGN_IN_PROVIDERS,
  GIT_INSTALL_ERRORS,
  PULL_REQUEST_DECISIONS,
  PULL_REQUEST_HOSTS,
  SIGNATURE_DOUBTS,
  SIGNING_CHECK_RESULTS,
  SIGNING_KEY_KINDS,
  PULL_REQUEST_MERGE_WAYS,
  PULL_REQUEST_SEND_PROBLEMS,
  GIT_PROVIDERS, GIT_SIGN_INS,
  INVITABLE_ROLES,
  LEGAL_VERSION_PATTERN,
  LIBRARY_PUBLISH_SOURCES,
  LIBRARY_PUBLISHED_FROM_KINDS,
  LIBRARY_SKILL_TARGETS,
  LIBRARY_SCAN_LEVELS,
  MACHINE_SYSTEMS,
  POOL_USED_BY,
  POOL_WHEN_FULL,
  OAUTH_CLIENT_KINDS,
  OPEN_POINT_KEY_PATTERN,
  OPEN_POINT_KINDS,
  CHANGE_REQUEST_DECISIONS,
  CHANGE_REQUEST_KEY_PATTERN,
  OPEN_POINT_LIMITS,
  OAUTH_DONE_RESULTS,
  OAUTH_RESOURCE_PATHS,
  API_TOKEN_SCOPE_NAMES, ApiTokenNumberChoice, API_TOKEN_NUMBER_LIMITS, COMPANY_MAP_VALUE_REASONS,
  OAUTH_SCOPES,
  ORG_ROLES,
  OLD_SPEC_CHANGES,
  OLD_SPEC_OUTCOMES,
  CODE_SORT_CHANGES,
  CODE_SORT_KINDS,
  CODE_SORT_PAUSES,
  PAST_WORK_CHANGES,
  RULE_REASON_CHANGES,
  RULE_REASON_PAUSES,
  PAST_WORK_PAUSES,
  OLD_SYSTEM_CHANGES, OLD_SYSTEM_FILE_RULES, OLD_SYSTEM_FORMS, RULE_GRADES, RULE_SAMPLE_CHANGES, VALUE_CHANGE_EVENTS, VALUE_CHANGE_KINDS, OUTSIDE_ACTION_EVENTS, OUTSIDE_ACTION_KINDS, OUTSIDE_ACTION_REASONS, WORD_CHANGE_EVENTS, WORD_CHANGE_PAUSES, WORD_TEXT_KINDS,
  OLD_SPEC_PAUSES,
  RECHECK_CHANGES,
  FORK_CHANGES,
  COMPARISON_ANSWERS,
  COMPARISON_CHANGES,
  RECOVERY_CHANGES,
  RELEASE_KINDS,
  PAST_VERSION_ORIGINS,
  TICKET_LEVELS,
  TRACKER_COMMENT_READING,
  TRACKER_GROUPINGS,
  CONTROL_EXPORT_FORMATS,
  EVIDENCE_PAPERS,
  RELEASE_STATES,
  DOMAIN_JOIN_ROLES,
  PERSONAL_DATA_KINDS,
  PERSONAL_DATA_REASON_MAX_CHARS,
  PERSONAL_DATA_RULES,
  NETWORK_LIMITS,
  OWN_ROLE_LIMITS,
  ROLE_HOLDER_KINDS,
  CLOSABLE_THREAD_DOORS,
  CLOUD_CHECKS, CLOUDS, KEY_CHECK_FAULTS, KEY_CHECK_STEPS, KEY_CLOUDS, STARTED_BY, RULE_PLACES,
  MESSAGE_RULE_ACTIONS,
  MESSAGE_RULE_KINDS,
  MESSAGE_RULE_LIMITS,
  ORG_PLUGIN_LIMITS,
  ORG_PLUGIN_STANDINGS,
  PLUGINS_ALLOWED,
  SETTINGS_KIND_NAMES,
  RULE_SET_LIMITS,
  OPEN_FOR,
  RESOURCE_CLASS_NAMES,
  SECRET_KINDS,
  SPEC_EXPORT_STEPS,
  SPEC_LANGUAGES,
  SPEC_STARTER_TEMPLATES,
  CONTROL_PROOF_KINDS,
  DEMAND_DECISIONS,
  CONTRACT_SCOPE_MARKS,
  DEMAND_LIST_KINDS,
  DEMAND_STATES,
  SPEC_TERM_LANGUAGES,
  SPEC_TERM_STATES,
  TEMPLATE_TYPES,
  TEST_BUG_FIELDS,
  TEST_BUG_LINK_ORIGINS,
  TEST_BUG_STATUSES,
  TEST_CASE_FIELDS,
  TEST_DATA_USED_BY,
  TEST_DATA_WAYS,
  THEME_LIVE_SOURCES,
  DRAWING_KINDS,
  THEME_VERDICT_SOURCES,
  THEME_VERDICT_ANSWERS,
  THEME_VERDICTS,
  TEST_IMPORT_TOOLS,
  TEST_AGENT_RUN_ERRORS,
  TEST_CASE_STATUSES,
  TEST_RESULTS,
  TEST_RESULT_SOURCES,
  SPECS_AREA_ROLES,
  STUDIO_ACCESS_KINDS,
  STUDIO_ACCESS_LIMITS,
  STUDIO_GIT_MAKERS, STUDIO_GIT_MODES,
  STUDIO_CASE_BECAUSE,
  STUDIO_SET_PARTS,
  STUDIO_DECISION_TABLE_FITS,
  STUDIO_GIT_PROBLEMS,
  STUDIO_GAPS_GROUPS,
  STUDIO_HOSTED_DOOR_ENDS, STUDIO_HOSTED_ENDS, STUDIO_HOSTED_RESTORES,
  STUDIO_HOSTED_KEY_PROVIDERS, STUDIO_HOSTED_LOOKS,
  STUDIO_HOSTED_SIZES,
  STUDIO_KEY_HOLDERS,
  STUDIO_LOCK_LIMITS,
  STUDIO_LOCK_PARTS,
  STUDIO_TRIAL_ENDS,
  STUDIO_UNIT_LIMIT_END, STUDIO_UNIT_LIMIT_LIMITS, STUDIO_UNIT_LIMIT_PER, STUDIO_UNIT_LIMIT_WHAT, STUDIO_UNIT_RIGHTS, STUDIO_UNIT_RULE_FIELDS, STUDIO_UNIT_RULE_LAYERS, STUDIO_UNIT_RULE_LIMITS,
  STUDIO_REPORT_SOURCES,
  STUDIO_TREND_FORMATS,
  STUDIO_TEST_RULES,
  STUDIO_WHO_WAS_RIGHT,
  STUDIO_FILE_KINDS,
  STUDIO_MADE_BY,
  STUDIO_PROJECT_ACCESS,
  STUDIO_ADDRESS_RULES,
  STUDIO_FIELD_CHANGERS,
  STUDIO_FIELD_KINDS,
  STUDIO_PART_LIMITS,
  STUDIO_SKILL_SOURCE_LIMITS,
  STUDIO_PROJECT_RIGHTS,
  THEME_STATUSES,
  EMPTY_THEME_CASE,
  THEME_CASE_OPEN_STATES,
  THEME_CASE_OUTCOMES,
  THEME_CASE_RESULTS,
  THEME_CASE_STATES,
  WORKSPACE_FAILURE_REASONS,
  WORKSPACE_KINDS,
  HIDDEN_WORKSPACE_KINDS,
  ENVIRONMENT_BUILD_CAUSES,
  ENVIRONMENT_BUILD_FAILURES,
  ENVIRONMENT_BUILD_STATES, ENVIRONMENT_PROPOSAL_FAILURES, ENVIRONMENT_PROPOSAL_STATES,
  PARITY_DECISIONS,
  CUTOVER_CHANGES,
  CUTOVER_ENTRIES,
  CUTOVER_OUTCOMES,
  CUTOVER_RUN_KINDS,
  PARITY_RUN_CHANGES,
  PLATFORM_RISKS,
  PLATFORM_WAYS,
  PLATFORMS,
  CONTENTS_CHANGES,
  PLACE_CHANGES,
  TRANSITION_CHANGES,
  CLOSING_CHANGES,
  FINDING_SOURCE_KINDS, PACKAGE_PLACE_TYPES,
  RETIREMENT_CHANGES,
  PRODUCT_MERGE_CHANGES,
  PARITY_LEVELS,
  GUEST_LIMITS,
  GUEST_GRANT_ROLES,
  HANDOVER_KINDS,
  MODEL_WORDS,
  PAGE_ALERT_KINDS,
  PROJECT_REQUEST_KEY_PATTERN,
  QUALITY_ENTRY_SYSTEMS,
  RELAY_REFUSALS,
  RELAY_GIT_KINDS,
  RELAY_SOURCE_KINDS,
  RELAY_TRACKER_KINDS,
  REPOSITORY_TEMPLATE_USERS,
  REQUIREMENT_SOURCE_KINDS,
  TASK_LIMITED_BY,
  TRACKER_CONNECTION_KINDS,
  WORK_ITEM_CONTEXT_KINDS,
  WORK_ITEM_FIELDS,
  WORK_ITEM_LIMITS,
  WORK_ITEM_LINK_KINDS,
  WORK_ITEM_LINK_ORIGINS,
  WORK_ITEM_STATUSES,
  WORK_ITEM_TICKET_FIELDS,
  WORK_ITEM_TABLE_COLUMNS,
  WORKSPACE_STATES,
  KNOWLEDGE_LOCKED_REASONS,
  KNOWLEDGE_REASONS_BY_HAND,
  LOST_PROGRAM_KINDS,
  PROGRAM_NOTE_KINDS,
  PROGRAM_SESSION_ERRORS,
  PROGRAM_SESSION_STATUSES,
  PUBLISH_TARGET_KINDS,
  RESTRICTED_WAYS,
  SETUP_HANDOVER_STEPS,
  SSO_GROUP_ROLES,
  STUDIO_GIVEN_LICENCES,
  STUDIO_GIVEN_REPORTS,
  PEOPLE_COLUMNS, STUDIO_BUILDERS_BY, STUDIO_USE_BY,
  USAGE_LIST_KINDS,
  ADDRESS_LIST_MODES, CALLER_GROUPS, OUTGOING_KINDS,
  NUMBER_WATCH_IS,
} from '@nexgile/platform-client'
import { RUNNER_AUTH_REFUSALS, SIGN_REFUSALS } from '@nexgile/platform-client/internal'
import { z } from 'zod'
import type { ActivityVerb } from './activity.ts'

export interface AuditActionSpec {
  /** The type of `target` this action names ('organization', 'user', …); null when it varies or there is none. */
  targetType: string | null
  /** A `z.strictObject` of ids, codes and counts; every string has a max() (see the rules above). */
  details: z.ZodType
  /** A successful event of this action is also an activity event every member of the organisation can read. */
  activity?: { verb: ActivityVerb; visibility: 'org' | 'resource' }
  /** One line for docs/cloud/audit-log.md. */
  description: string
  /** A realistic `details` value (catalogue.test.ts parses it; the docs show its keys). */
  sample: Record<string, unknown>
}

const Uuid = z.uuid()
const CommitSha = z.string().max(64).regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const ApprovalRuleState = z.enum(['watch', 'approve', 'off'])
const Code = z.string().max(64).regex(/^[a-z0-9_.:-]{1,64}$/)
/** SGN-8: the deputy of the member the entry is about, their first and last day, and in how many projects (null: in all). */
const DeputyDetails = z.strictObject({ deputy_user_id: Uuid, from: z.iso.date(), until: z.iso.date(), projects: z.number().int().min(1).max(50).nullable() })

/** What an action of passing on did with the things of one kind (SGN-9): how many, never which. */
const HandoverLines = z
  .array(z.strictObject({ kind: z.enum(HANDOVER_KINDS), to_user_id: Uuid.nullable(), outcome: z.enum(['passed', 'asked', 'nobody']), count: z.number().int().min(1) }))
  .max(HANDOVER_KINDS.length * 2)
/** An `authorize()` action (authz/actions.ts): lower-case words, and camelCase ones such as SPC-01's `specs.workItem.write`. */
const ActionName = z.string().max(64).regex(/^[a-z][a-zA-Z0-9_.:-]{0,63}$/)
const Role = z.enum(ORG_ROLES)
const InvitableRole = z.enum(INVITABLE_ROLES)
/** SPC-01: spec project roles and visibility. */
const SpecRole = z.enum(['owner', 'admin', 'editor', 'commenter', 'viewer'])
const SpecShareRole = z.enum(['commenter', 'viewer'])
const SpecVisibility = z.enum(['private', 'organisation'])
const Count = z.number().int().min(0).max(1_000_000_000)
/** SHW-4: with whom a chat is shared. */
const SharedChatToKind = z.enum(['person', 'group', 'directory_group'])
const SharedChatGiven = z.strictObject({ workspace_id: Uuid, chat_id: SharedChatOf, to: SharedChatToKind, to_id: Uuid, can: SharedChatCan, until: z.iso.datetime().nullable() })
/** AUT-6: what an agent for alarms may do: names and numbers, never the address of a webhook or what is in a secret. */
const IncidentAgentDetails = z.strictObject({
  calledAs: z.string().max(80), isOn: z.boolean(), projectIds: z.array(Uuid).max(20), repositoryIds: z.array(Uuid).max(5), workspaceId: Uuid, sources: z.array(z.string().max(100)).max(20), readCommands: z.array(z.string().max(200)).max(5),
  mayRead: z.array(z.string().max(100)).max(20), reportsTo: z.enum(['nobody', 'webhook', 'channel']), mayRepair: z.boolean(), budgetUsd: z.number().min(0), perDay: Count,
})
const INCIDENT_AGENT_SAMPLE = {
  calledAs: 'Look into alerts', isOn: true, projectIds: ['01a2273d-97a2-7000-9e62-918f72541d23'], repositoryIds: ['01a2273d-97a2-7000-9e62-918f72541c95'], workspaceId: '01a2273d-97a2-7000-9e62-918f72541d29', sources: ['grafana'],
  readCommands: ['kubectl logs'], mayRead: ['LOGS_READ_KEY'], reportsTo: 'webhook', mayRepair: false, budgetUsd: 3, perDay: 20,
}
const SecuritySettings = { acceptNeedsAdmin: z.boolean(), tellFrom: z.enum(CODE_FINDING_TELL_FROM), repairsAtOnce: Count } as const
/** PRQ-9: how many of each a rule names, never which. */
const APPROVAL_CONDITIONS = { paths: Count, max_lines: Count, accounts: Count, checks: Count, max_per_day: Count }
/** A ready skill with its version and its language, as the head of a copy names it (BLD-6). */
const ReadyCopy = z.string().max(80).regex(/^[a-z][a-z0-9-]{0,63} \d{1,3}\.\d{1,3} (?:en|de)$/)
/** One system of a connection that is tried by itself (`TRY_PLACES`). */
const TryPlaceName = z.string().max(40).regex(/^[a-z][a-z_]*$/)
/** DSI-7: what a run of a test set came to, and how many targets it reaches, misses and says nothing about. */
const AiCounts = { cases: Count, right: Count, dangerous: Count.nullable(), handedOver: Count.nullable(), reached: Count, missed: Count, undecided: Count }
/** SRC-15: what a confidentiality label lets happen, and whose label it is. */
const LabelRule = z.enum(['no_copy', 'search_only', 'connections', 'allow'])
const LabelOrigin = z.enum(['own', 'microsoft', 'confluence'])
/** TRC-9: how a document with the mark leaves its project (specs/restricted/ways-out.ts). */
const RestrictedWay = z.enum(RESTRICTED_WAYS)
/** Fields of a work item that a ticket sets, or gets (JSY-2). */
/** PGE-6: which alert beside a page, and the number of its causes. */
const ONE_PAGE_SUMMARY = { project_id: Uuid, document_id: Uuid, sources: z.number().int().min(0) }
const PAGE_ALERT = { project_id: Uuid, document_id: Uuid, kind: z.enum(PAGE_ALERT_KINDS), count: z.number().int().min(1) }
/** DFT-1: which difference an entry is about. */
const DIFFERENCE = { project_id: Uuid, difference_id: Uuid, number: z.number().int().min(1) }
const TicketFields = z.array(z.enum(WORK_ITEM_TICKET_FIELDS)).max(WORK_ITEM_TICKET_FIELDS.length)
/** SRC-2: rights by the names a document system gives them, such as `Sites.ReadWrite.All` or, in Notion, `Insert content`. */
const RightNames = z.array(z.string().max(100).regex(/^[\w.:-]+(?: [\w.:-]+)*$/)).max(50)
/** SRC-2: the kinds of connection to a document system. */
const ConnectionKind = z.enum(KNOWLEDGE_CONNECTION_KINDS)
const PublishKind = z.enum(PUBLISH_TARGET_KINDS)
/** DSI-6: kinds of personal data and how many of each. */
const PersonalDataCounts = z.array(z.strictObject({ kind: z.enum(PERSONAL_DATA_KINDS), count: z.number().int().min(1) })).max(PERSONAL_DATA_KINDS.length)
const ProjectDocKind = z.enum(['product', 'steering', 'skill', 'feature'])
const DesignScope = z.enum(['overview', 'service', 'module', 'decision', 'category', 'feature'])
/** DOC-5: a document template's type. */
const TemplateType = z.enum(TEMPLATE_TYPES)

const TermLanguage = z.enum(SPEC_TERM_LANGUAGES)
const TermState = z.enum(SPEC_TERM_STATES)
/** SCP-11: where a requirement stands on the Scope board. */
const ScopeColumn = z.enum(['must', 'should', 'could', 'not_now', 'unsorted'])
/** SCP-12: the product's name of a topic, or the id of one of the organisation's own. */
/** A case of the product, or the id of an own one (DPH-3). */
const CaseName = z.string().max(60).regex(/^[a-z0-9][a-z0-9_-]{0,59}$/)
/** The number of a requirement (`3`, `REQ-CHK-003`), which has no word of its text. */
const RequirementAnchor = z.string().max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._~-]*$/)
const TopicName = z.string().max(60).regex(/^[a-z0-9][a-z0-9_-]{0,59}$/)
const QualityEntryFieldName = z.enum(['hidden', 'topic', 'name', 'systems', 'question', 'sentence', 'blanks', 'usual', 'proof', 'words'])
/** SCP-1: a list of demands and a project's answers. */
const DemandListKindName = z.enum(DEMAND_LIST_KINDS)
const DemandStateName = z.enum(DEMAND_STATES)
const ControlProofDetails = z.strictObject({ project_id: Uuid, list_id: Uuid, proof_id: Uuid, kind: z.enum(CONTROL_PROOF_KINDS), good_until: z.iso.date() })
const DemandFieldName = z.enum(['kind', 'title', 'state', 'answer', 'reason', 'owner', 'due_on', 'deliverable', 'acceptance', 'has_penalty', 'accepted'])
const TermFieldName = z.enum(['term', 'meaning', 'allowed', 'avoid', 'exceptions', 'code_name', 'language', 'state', 'owner'])
/** The front matter fields `specs.steering.front_matter_changed` names (`other`: any key the panel does not know). */
export const FRONT_MATTER_FIELDS = ['inclusion', 'fileMatchPattern', 'description', 'name', 'other'] as const
/** SPC-05: what every comment thread event says about it. */
const CommentThreadDetails = z.strictObject({
  project_id: z.uuid(),
  document_id: z.uuid(),
  thread_id: z.uuid(),
  anchor: z.enum(['range', 'document']),
})
/** SPC-05: a comment's event also names the comment, its source and sizes (never its text). */
const CommentDetails = CommentThreadDetails.extend({
  comment_id: z.uuid(),
  source: z.enum(['person', 'agent', 'automation', 'mcp', 'api']),
  body_chars: Count,
  mentions: Count,
  /** A thread that began for members only: no guest reads it. */
  members_only: z.literal(true).optional(),
})
/** RVW-1: what is wrong with the passage of a thread. */
const FindingKind = z.enum(['contradicts', 'missing', 'unclear', 'twice', 'differs'])
/** Of a thread that got one, or lost it: none is a normal comment. */
const KindOfThread = z.enum([...FindingKind.options, 'none'])

/** SPC-04: what every suggestion event says about it. */
/** SPC-07: a spec's phases and the approvals a phase needs. */
const SpecPhase = z.enum(['requirements', 'bugfix', 'design', 'tasks'])
const ApprovalsRequired = z.number().int().min(1).max(5)
/** SGN-1: the approvals of all steps of a phase, and the id of one step (never its name). */
const ApprovalsInAll = z.number().int().min(1).max(50)
const ApprovalStepKey = z.string().max(40).regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
/**
 * SPC-10: what every work item event says: the item's key as `item` (a detail whose name holds `key` is redacted as a
 * secret), the fields a change touched (never their values), and a status change's words (`statusFrom`, `statusTo`:
 * SAG-04's status trigger matches them). CWK-6: the ids of the labels that were put on and taken off (`labelsAdded`,
 * `labelsRemoved`: the label trigger matches them), and for those that came from a tracker which kind it is and, for
 * each, the member who put it on there (`unlinked`: an account that nobody is linked to; `unknown`: the tracker did not say).
 */
const WorkItemStatus = z.enum(WORK_ITEM_STATUSES)
const WorkItemDetails = z.strictObject({
  item: z.string().max(20).regex(/^[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,8}$/),
  fields: z.array(z.enum(WORK_ITEM_FIELDS)).max(WORK_ITEM_FIELDS.length),
  statusFrom: WorkItemStatus.optional(),
  statusTo: WorkItemStatus.optional(),
  labelsAdded: z.array(Uuid).max(WORK_ITEM_LIMITS.labelsPerItem).optional(),
  labelsRemoved: z.array(Uuid).max(WORK_ITEM_LIMITS.labelsPerItem).optional(),
  labeledIn: z.enum(TRACKER_CONNECTION_KINDS).optional(),
  /** Who put each of `labelsAdded` on there: a person's id, `unlinked` (no account here) or `unknown`. */
  labeledBy: z.array(z.string().max(36).regex(/^(?:unlinked|unknown|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/)).max(WORK_ITEM_LIMITS.labelsPerItem).optional(),
})
const TestCaseDetails = z.strictObject({
  projectId: Uuid,
  caseId: Uuid,
  case: z.string().max(12).regex(/^TC-[1-9][0-9]{0,8}$/),
  fields: z.array(z.enum(TEST_CASE_FIELDS)).max(TEST_CASE_FIELDS.length),
  statusFrom: z.enum(TEST_CASE_STATUSES).optional(),
  statusTo: z.enum(TEST_CASE_STATUSES).optional(),
})
/** TST-5: a bug's ids and key, the field names a change touched, a status change, where it was found, the work item a link is about. */
/** SGN-5: a request between projects, in the log of the project `project_id`; `side` says whether that one asked or was asked. */
/** SGN-4: the programme and the project, seen from one of them (`side`). */
const ProgrammeDetails = z.strictObject({ project_id: Uuid, other_project_id: Uuid, side: z.enum(['programme', 'project']) })
/** SGN-4.2: what a programme alone has. */
const ProgrammeReleaseDetails = z.strictObject({ project_id: Uuid, release_id: Uuid })
const ProgrammeWeekDetails = z.strictObject({ project_id: Uuid, week_id: Uuid })
const ProjectRequestDetails = z.strictObject({ project_id: Uuid, request: z.string().max(17).regex(PROJECT_REQUEST_KEY_PATTERN), side: z.enum(['asked', 'received']) })
/** SGN-2: ids, roles and days; never an address, a name or a title. */
const GuestRoleName = z.enum(GUEST_GRANT_ROLES)
const GuestEnd = z.enum(['ended', 'expired'])
const TestBugDetails = z.strictObject({
  projectId: Uuid,
  bugId: Uuid,
  bug: z.string().max(13).regex(/^BUG-[1-9][0-9]{0,8}$/),
  fields: z.array(z.enum(TEST_BUG_FIELDS)).max(TEST_BUG_FIELDS.length),
  statusFrom: z.enum(TEST_BUG_STATUSES).optional(),
  statusTo: z.enum(TEST_BUG_STATUSES).optional(),
  runId: Uuid.optional(),
  executionId: Uuid.optional(),
  caseId: Uuid.optional(),
  workItemId: Uuid.optional(),
  workItemOrigin: z.enum(TEST_BUG_LINK_ORIGINS).optional(),
})
const SavedViewDetails = z.strictObject({ viewId: Uuid, kind: z.enum(['table', 'board', 'roadmap']), shared: z.boolean() })
const PhaseDetails = z.strictObject({ phaseId: Uuid, fields: z.array(z.enum(['name', 'position', 'startDate', 'targetDate', 'note'])).max(5) })
const WorkItemLinkDetails = WorkItemDetails.extend({ linkId: Uuid, linkKind: z.enum(WORK_ITEM_LINK_KINDS), origin: z.enum(WORK_ITEM_LINK_ORIGINS) })
const WorkItemContextDetails = WorkItemDetails.extend({ linkId: Uuid, contextKind: z.enum(WORK_ITEM_CONTEXT_KINDS), targetId: Uuid })
const SuggestionDetails = z.strictObject({
  project_id: z.uuid(),
  document_id: z.uuid(),
  source: z.enum(['person', 'agent', 'automation', 'mcp', 'api']),
  kind: z.enum(['insert', 'delete', 'replace']),
  before_bytes: Count,
  after_bytes: Count,
})
/** SCP-9: the host and who may use the template; never a repository's name or what the template is for. */
const RepositoryTemplateDetails = z.strictObject({ provider: z.enum(['github', 'gitlab']), usable_by: z.enum(REPOSITORY_TEMPLATE_USERS) })
/** TRC-1: which kind of source, and whether it waits with a suggestion; never a name, a quote or an address. */
const RequirementSourceDetails = z.strictObject({ project_id: Uuid, document_id: Uuid, kind: z.enum(REQUIREMENT_SOURCE_KINDS), proposed: z.boolean() })
/** REG-1: what every event of an open point says. */
const ChangeRequestKey = z.string().max(20).regex(CHANGE_REQUEST_KEY_PATTERN)
/** SCP-3: a change request by its key; never its title, a reason, a cost or a name. */
const ChangeRequestDetails = z.strictObject({ project_id: Uuid, request: ChangeRequestKey })
const OpenPointDetails = z.strictObject({ project_id: Uuid, point: z.string().max(20).regex(OPEN_POINT_KEY_PATTERN), kind: z.enum(OPEN_POINT_KINDS) })
/** SAG-01: what every agent job event says about the job: ids, kind, target, status, codes, counts and cost; never its instruction, document or answer. */
const AgentJobDetails = z.strictObject({
  project_id: Uuid,
  spec_id: Uuid.optional(),
  document_id: Uuid.optional(),
  kind: z.string().max(40).regex(/^[a-z][a-z0-9_]{0,39}$/),
  target: z.enum(['requirements', 'bugfix', 'design', 'tasks', 'steering-product', 'steering-tech', 'steering-structure']).optional(),
  source: z.enum(['person', 'automation']),
  status: z.enum(['queued', 'dispatched', 'running', 'succeeded', 'failed', 'canceled', 'refused']),
  error_code: Code.optional(),
  has_instruction: z.boolean().optional(),
  has_selection: z.boolean().optional(),
  /** GRN-6.1: how many sources the person picked (absent: none). */
  source_count: z.number().int().min(1).max(20).optional(),
  guess_count: z.number().int().min(1).max(10).optional(),
  max_cost_usd: z.number().min(0).max(1_000_000),
  cost_usd: z.number().min(0).max(1_000_000).optional(),
  /** The model's input and output tokens (named units: keys holding `token` are redacted as secrets). */
  input_units: Count.optional(),
  output_units: Count.optional(),
  suggestion_count: Count.optional(),
  skipped_count: Count.optional(),
  duration_ms: Count.optional(),
})
/** SAG-09: what every Ask the agent event says (ids, codes, counts and cost; never a question, an answer or a token). */
const AgentChatDetails = z.strictObject({
  project_id: Uuid,
  chat_id: Uuid,
  message_id: Uuid.optional(),
  status: z.enum(['done', 'failed', 'canceled']).optional(),
  error_code: Code.optional(),
  cost_usd: z.number().min(0).max(1_000_000).optional(),
  tool_calls: Count.optional(),
  tools_unreachable: z.boolean().optional(),
  citation_count: Count.optional(),
  proposal_count: Count.optional(),
  /** GRN-2: the questions of the answer's Questions card (0: it asked none). */
  question_count: Count.optional(),
  duration_ms: Count.optional(),
  proposal_id: z.string().max(3).regex(/^p[0-9]{1,2}$/).optional(),
  kind: z.enum(AGENT_CHAT_PROPOSAL_KINDS).optional(),
  document_id: Uuid.optional(),
  /** AGT-2.2: what a rename, move or delete is about (`AGENT_CHAT_TARGET_TYPES`), or what a new document proposal made. */
  target_type: z.enum([...AGENT_CHAT_TARGET_TYPES, ...AGENT_CHAT_DOCUMENT_TYPES]).optional(),
  target_id: Uuid.optional(),
  count: Count.optional(),
  skipped_count: Count.optional(),
  message_count: Count.optional(),
  /** TIM-1: an answer that went on over several turns: how many, and why its work ended. */
  parts: Count.optional(),
  work_ended: z.enum(AGENT_WORK_ENDS).optional(),
  /** AGT-6: a chat shared on a work item (the copy's id) and the item. */
  share_id: Uuid.optional(),
  work_item_id: Uuid.optional(),
  /** BIG-3: whom pages were sent to; null: they were taken back. */
  to_user_id: Uuid.nullable().optional(),
})
/** SAG-08: a status proposal decided (ids, the state, the commit; never the evidence). */
const StatusProposalDetails = z.strictObject({
  project_id: Uuid,
  spec_id: Uuid.optional(),
  job_id: Uuid,
  proposal_id: Uuid,
  work_item_id: Uuid,
  state: z.enum(['accepted', 'rejected', 'stale']),
  base_commit: z.string().max(64).regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
})
/**
 * HND-02: what every cloud run event says about the run: its id, the item's key, status, source, codes and amounts
 * (`item`, not `itemKey`: a key named `…key…` is masked as a secret). Never the brief, the task or the thread's text.
 */
const CloudRunDetails = z.strictObject({
  runId: Uuid,
  /** The work item's key; absent for a cloud task's run (`startCloudTask` without an item), which has no target either. */
  item: WorkItemDetails.shape.item.optional(),
  status: z.enum(CLOUD_RUN_STATUSES),
  source: z.enum(['person', 'automation']),
  workspaceId: Uuid.optional(),
  repositoryId: Uuid.optional(),
  budgetUsd: z.number().min(0).max(1_000_000).optional(),
  mode: z.enum(CLOUD_RUN_MODES).optional(),
  /** CWK-7: how hard the person said it is; absent: nobody said it. */
  model: z.enum(MODEL_WORDS).exclude(['recommended']).optional(),
  /** How many items it waits for were not done when the person started it anyway. */
  forcedWaits: Count.optional(),
  /** How many items the run does, when it does a whole story. */
  items: Count.optional(),
  /** How many items outside the run it is queued behind. */
  waitsFor: Count.optional(),
  /** CWK-2: the round that a change began. */
  round: Count.optional(),
  errorCode: Code.optional(),
  spentUsd: z.number().min(0).max(1_000_000).optional(),
  durationMs: Count.optional(),
})
/** DOR-4: which chat program (`slack`), and whose account in it; never its number or name there. */
const ChatKind = z.string().max(40)
/** AUT-8: where a workstream lives in a chat program. */
const ChatHomeWhere = { programId: Uuid, kind: ChatKind, roomId: Uuid, workspaceId: Uuid }
const ChatAccountDetails = z.strictObject({ programId: Uuid, kind: ChatKind, userId: Uuid })
/** DOR-1: a thread from outside: its door, where it works, how it stands and what it cost; never its title, task, messages or reports. */
const CoworkThreadDetails = z.strictObject({
  door: z.enum(COWORK_THREAD_DOORS),
  workspaceId: Uuid,
  repositoryId: Uuid.optional(),
  workspaceChoice: z.enum(COWORK_THREAD_WORKSPACE_CHOICES).optional(),
  state: z.enum(COWORK_THREAD_STATES),
  permissionMode: z.enum(COWORK_THREAD_PERMISSION_MODES).optional(),
  budgetUsd: z.number().min(0).max(1_000_000).optional(),
  spentUsd: z.number().min(0).max(100_000_000).optional(),
  /** A token of the organisation asked for it, on behalf of the person who made the token. */
  service: z.literal(true).optional(),
  /** Of a message whose writer does not work in the workspace: the person of the thread, with whose rights it goes on. */
  inTheNameOf: Uuid.optional(),
  errorCode: Code.optional(),
  /** CLI-2: how much came along that was not pushed yet. */
  changesBytes: z.number().int().min(1).optional(),
  /** Of an approval. */
  answer: z.enum(['approve', 'allow_thread', 'deny']).optional(),
})
/** SPC-06: what a version name event says about it: ids, the version's kind and revision, and the name's length (never the name). */
const VersionNameDetails = z.strictObject({
  project_id: Uuid,
  document_id: Uuid,
  kind: z.enum(['auto', 'named', 'approval', 'import', 'export', 'restore', 'baseline']),
  revision: z.number().int().min(0).nullable(),
  name_chars: z.number().int().min(0).max(100),
})
/** HND-06: the client an OAuth action is about, and what it was given or why it lost it. */
const OAuthDetails = z.strictObject({
  client_id: z.string().min(1).max(200),
  client_kind: z.enum(OAUTH_CLIENT_KINDS),
  scopes: z.array(z.enum(OAUTH_SCOPES)).max(OAUTH_SCOPES.length).optional(),
  resources: z.array(z.enum(OAUTH_RESOURCE_PATHS)).max(OAUTH_RESOURCE_PATHS.length).optional(),
  reason: Code.optional(),
})
/** What a workflow or a step is called in the files of a package. */
const IdInPackage = z.string().max(100).regex(/^[a-z0-9][a-z0-9-]*$/)
const PlanId = z.string().max(40).regex(/^[a-z0-9-]{1,40}$/)
const BILLING_STATUSES = ['trialing', 'active', 'past_due', 'canceled', 'incomplete'] as const
/** A size in bytes (objects of up to 5 GiB and more). */
const Bytes = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
/** SAG-03: a Skills Library bundle's SHA-256, and its settings as `skills.settings_changed` records them. */
const LibrarySha256 = z.string().max(64).regex(/^[0-9a-f]{64}$/)
const LibrarySettingsDetails = z.strictObject({ reviewRequired: z.boolean(), scanLevel: z.enum(LIBRARY_SCAN_LEVELS) })
/** PLT-17: an object class (`knowledge`, `export`, …). */
const ObjectClassCode = z.string().max(40).regex(/^[a-z_]{1,40}$/)
/** SPC-17: an attachment, what it belongs to (a test case since TST-1), its type and size. */
const AttachmentDetails = z.strictObject({
  project_id: Uuid,
  attachment_id: Uuid,
  target_type: z.enum(ATTACHMENT_TARGET_TYPES),
  target_id: Uuid,
  content_type: z.string().max(100).regex(/^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$/),
  size_bytes: Bytes,
})
const IsoTime = z.iso.datetime({ offset: false })
/** US dollars for a month, as a person wrote them. */
const MonthUsd = z.string().max(20).nullable().optional()
/** Why somebody got a right, or lost it: only when whoever did it said so. */
const WhyRight = z.string().max(STUDIO_ACCESS_LIMITS.reason).optional()
/** What somebody wrote about a unit or the whole organisation (ORG-3). */
/** Of a limit over several Runtimes: US dollars, tokens or runs. Null: there was none, or there is none any more. */
const UnitAmount = z.string().max(20).nullable()
const WrittenRules = {
  changed: z.array(z.enum(STUDIO_UNIT_RULE_FIELDS)).max(STUDIO_UNIT_RULE_FIELDS.length), budgetWas: MonthUsd, budget: MonthUsd,
  limits: z.array(z.strictObject({ per: z.enum(STUDIO_UNIT_LIMIT_PER), what: z.enum(STUDIO_UNIT_LIMIT_WHAT), was: UnitAmount, now: UnitAmount, atEnd: z.enum(STUDIO_UNIT_LIMIT_END).optional(), more: UnitAmount.optional(), until: z.iso.datetime().optional() })).max(2 * STUDIO_UNIT_LIMIT_LIMITS.limits).optional(),
  reason: z.string().max(STUDIO_UNIT_RULE_LIMITS.reason).optional(),
}
/** A DNS name or `*.` wildcard of the egress allow list (PLT-04 `EgressHost`, at most 253 characters). */
const Host = z.string().max(253)
const BrowserEnvironmentName = z.string().max(32)
/** Its first 200 characters: the whole one stands at the sign-in. */
const BrowserEnvironmentAddress = z.string().max(200)
/** PLT-07: workspace kinds, resource classes, states and the reason codes of desired-state changes. */
const WorkspaceKind = z.enum(WORKSPACE_KINDS)
const ResourceClass = z.enum(RESOURCE_CLASS_NAMES)
const WorkspaceStateCode = z.enum(WORKSPACE_STATES)
const WorkspaceReason = z.enum(['api_start', 'api_stop', 'connect', 'scheduled', 'github_event', 'gitlab_event', 'azure_devops_event', 'bitbucket_event', 'platform_call', 'idle', 'quota', 'repository_removed', 'owner_left', 'owner_changed', 'suspended', 'abuse', 'thread_over', 'machine_emptied', 'only_on_machines', 'own_key'])

/** The filters of `audit.export` (packages/platform-client, PLT-10 step 9), as `audit.exported` records them. */
export const AuditExportFilters = AuditExportFiltersSchema

/** CTL-9: the name of a key in a cloud account of the organisation, which is no secret; of a very long one the end. */
const KeyName = z.string().max(200)

/** What every audit row from a runner event keeps: which event (its id is the idempotency key) and which runner. */
const RunnerEventDetails = z.strictObject({
  runner_event_id: Uuid,
  runner_instance_id: z.string().max(200),
  session_id: z.string().max(200).optional(),
  thread_id: z.string().max(200).optional(),
})

const ORG = 'organization'

/** PLT-09: a secret's name (environment variable or lower-case name rules, at most 128 characters), scope and kind. */
const SecretLabel = z.string().max(128)
const SecretScope = z.enum(['org', 'workspace'])
const SecretKind = z.enum(SECRET_KINDS)
const SecretDetails = z.strictObject({ label: SecretLabel, scope: SecretScope, kind: SecretKind, workspace_id: Uuid.optional(), share_with_workspaces: z.boolean(), for_builds: z.boolean().optional() })

/** PLT-05: a Git provider, GitHub's numeric installation id, and an `X-GitHub-Delivery` id. */
const GitProvider = z.enum(GIT_PROVIDERS)
/** The hosts connected with a credential of the customer's (PLT-06, RPO-3.1); GitHub is an App. */
const TokenGitProvider = z.enum(['gitlab', 'generic', 'azure_devops', 'bitbucket'])
/** `read_api` at GitLab, `repository:write` at Bitbucket. */
const GitScope = z.string().max(64).regex(/^[a-z_][a-z_:-]*$/)
/** The hosts whose connections have a webhook of their own; GitHub's is the App's. */
const WebhookGitProvider = z.enum(['gitlab', 'azure_devops', 'bitbucket'])
const GitSignInKind = z.enum(GIT_SIGN_INS)
const GitExternalId = z.string().max(64).regex(/^[0-9A-Za-z_@-]{1,64}$/)
/** A Git host as connections store it: `hostname` or `hostname:port` (`unknown` before the URL could be read). */
/** A Git host as `url-normalise.ts` writes it: a name or a bracketed IPv6 address, and a port other than 443. */
const GitHost = z.string().max(253).regex(/^([a-z0-9.-]+|\[[0-9a-f:.]+\])(:\d{1,5})?$/)
/** Of a public SSH key, as `ssh-keygen -l` shows it. */
const KeyFingerprint = z.string().max(50).regex(/^SHA256:[A-Za-z0-9+/]{43}$/)
const SigningOwner = z.enum(['organisation', 'person'])
/** The id of a scheduled task in its workspace (AUT-1). */
const CoworkTaskId = z.string().min(1).max(100)
/** One of the types of `trigger-catalogue.ts` (AUT-2). */
const TaskTriggerName = z.string().max(64).regex(/^[a-z][a-z_]{0,63}$/)
/** AUT-4: what looks at the messages of a task. */
const TaskCheckDetails = { task_id: CoworkTaskId, kind: z.enum(TASK_CHECK_KINDS), not_sure: z.enum(TASK_CHECK_UNSURE), failed: z.enum(TASK_CHECK_FAILED), network: z.boolean().optional() }
const GitDeliveryId = z.string().max(100).regex(/^[0-9A-Za-z_.:-]{1,100}$/)
/** WEB-17: an organisation AI connection by its slug (never its key, name or address). */
const AiSlug = z.string().max(40).regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
/** So many people a row names whose words came in with a version of a Studio project. */
export const STUDIO_WRITERS_MAX = 100
const AiGlobs = z.array(z.string().max(AI_POLICY_GLOB_MAX)).max(AI_POLICY_LIST_MAX).nullable()
/** CTL-3: the name of an own role, and rights by their names in packages/platform-client/src/schemas/rights.ts. */
/** WIS-4: how people call a database that chats can ask, and what of it a person can change. */
const DataName = z.string().min(1).max(DATA_LIMITS.nameChars)
const DataPlace = z.enum(['me', 'chat', 'channel'])
/** Of a question over the company map: how many sources it asks. */
const OfSources = z.number().int().min(0).max(1_000).optional()
const SourceKey = z.string().max(COMPANY_SOURCE_LIMITS.keyChars).regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const SourceWayKind = z.enum(['cowork', 'runtime'])
const DATA_FIELDS = ['name', 'about', 'place', 'secret', 'seen', 'hidden', 'views', 'limits', 'price', 'people', 'paused', 'rows', 'calls', 'budget', 'only_reads'] as const
const RoleName = z.string().min(1).max(OWN_ROLE_LIMITS.name)
const SignInName = z.string().max(60)
const SignInDetails = { sign_in: SignInName, cloud: z.enum(CLOUDS), minutes: z.number().int(), outside: z.boolean(), repositories: z.number().int(), rule_sets: z.number().int() }
const OwnSecretDetails = { label: z.string().max(128), everywhere: z.boolean(), workspaces: z.number().int(), repositories: z.number().int(), ends: z.boolean(), new_value: z.boolean() }
const RuleSetName = z.string().min(1).max(RULE_SET_LIMITS.name)
const PluginNameSaid = z.string().min(1).max(ORG_PLUGIN_LIMITS.name)
const PluginStandingSaid = z.enum(ORG_PLUGIN_STANDINGS).nullable()
const PluginNumber = z.number().int().min(1).nullable()
const PluginVersionSaid = z.string().max(100).nullable()
const MessageRuleName = z.string().min(1).max(MESSAGE_RULE_LIMITS.name)
const MessageRuleSays = { kind: z.enum(MESSAGE_RULE_KINDS), then: z.enum(MESSAGE_RULE_ACTIONS).nullable(), on: z.boolean(), set: Uuid.nullable() }
const RuleKinds = z.array(z.string().max(60)).max(50)
const RoleRights = z.array(z.string().max(100)).max(500)
const GROUP_BUDGET = { group_id: z.uuid(), share: z.enum(BUDGET_SHARES), work: z.enum(BUDGET_WORKS) }
const GROUP_BUDGET_NUMBERS = { period: z.enum(BUDGET_PERIODS), amount_usd: z.number().min(0), warn_percent: z.number().int(), owner_id: z.uuid().nullable() }
const RAISE = { request_id: z.uuid(), scope: z.enum(BUDGET_ASK_SCOPES), group_id: z.uuid().optional(), work: z.enum(BUDGET_WORKS), period: z.enum(BUDGET_PERIODS), until: z.iso.datetime() }
const BENEFIT_ENTERED = z.strictObject({ request_minutes: Count.nullable(), look_minutes: Count.nullable(), people_shown: z.boolean() })
const RAISE_RULE = z.strictObject({ on: z.boolean(), amount_usd: z.number().min(0) })
const BUDGET_NUMBERS = z.strictObject({ period: z.enum(BUDGET_PERIODS), amount_usd: z.number().min(0).nullable(), warn_percent: z.number().int() })
const AI_CONNECTION_FIELDS = ['name', 'preset_id', 'provider_type', 'base_url', 'models', 'default_model', 'model_details', 'workspace_scope', 'workspaces'] as const
const AI_POLICY_FIELDS = ['allowed_models', 'allowed_mcp_servers', 'default_permission_mode', 'allow_bypass_permissions', 'allow_workspace_connections', 'allow_look_back', 'default_connection_slug'] as const

/** ONT-6: an entry of a business map as a file of a package names it. */
const MapEntryName = z.string().max(140).regex(/^(?:(?:object|link|thing|word|match|number|example|read|rule|action)\/.{1,64}|variant\/.{3,129})$/)
/** What the cases of a set test: one thing of the package (EVL-4), or whole runs of it (EVA-6). */
const TestedName = z.string().max(80).regex(/^(rule|agent|workflow|runs)\/.{1,64}$/)
const MapDigest = z.string().max(71).regex(/^sha256:[0-9a-f]{64}$/)
const SAMPLE_MAP_DIGEST = 'sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'
/** STU-8: the number of a package. */
const ReleaseNumber = z.string().max(200).regex(/^\d+\.\d+\.\d+/)
/** By which a package names a design for emails (STP-3). */
const DesignName = z.string().max(64).regex(/^[a-z][a-z0-9-]*$/)
const ReleaseDigest = z.string().max(64).regex(/^[0-9a-f]{64}$/)
/** EVA-8: a chat, or an address of an organisation's own, that hears of findings. */
const FINDING_CHAT = { kind: z.enum(['teams', 'slack', 'webhook']), title: z.string().max(80), host: z.string().max(253), tells: z.array(z.enum(['critical', 'back', 'digest'])).max(3), isOn: z.boolean() }
const SAMPLE_RELEASE_DIGEST = SAMPLE_MAP_DIGEST.slice('sha256:'.length)
const MapEntryChanged = z.strictObject({ entry: MapEntryName, digest: MapDigest.nullable(), digestAfter: MapDigest.nullable(), version: Count.nullable() })
/** An entry of the company map (CMP-1), which has two kinds more: `thing/customer`. */
const CompanyEntryName = z.string().max(80).regex(/^(?:object|link|number|example|read|rule|action|thing|word|match)\/.{1,64}$/)
const CompanyEntryChanged = z.strictObject({ entry: CompanyEntryName, digest: MapDigest.nullable(), digestAfter: MapDigest.nullable(), version: Count.nullable() })
const ProgramOfMap = z.string().max(64).regex(/^[a-z0-9][a-z0-9-]*$/)

/** MCH-10: the rule of a pool of machines. */
const MachinePoolRule = z.strictObject({ used_by: z.enum(POOL_USED_BY), only_here: z.boolean(), when_full: z.enum(POOL_WHEN_FULL), repositories: Count, people: Count })

export const AUDIT_ACTIONS = {
  // PLT-03: identity and sessions (platform rows: no organisation).
  'user.created': {
    targetType: 'user',
    details: z.strictObject({ provider: Code }),
    description: 'A person signed in for the first time and their account was made.',
    sample: { provider: 'oidc' },
  },
  'user.disabled': {
    targetType: 'user',
    details: z.strictObject({ reason: z.string().max(200) }),
    description: 'A person was disabled; their sessions end and they cannot sign in.',
    sample: { reason: 'operator_request' },
  },
  'user.name_changed': {
    targetType: 'user',
    details: z.strictObject({}),
    description: 'A person changed their own name (the name itself is not kept in the event).',
    sample: {},
  },
  // BRN-4: a person's own GitHub account (never its login or a token in the event)
  'user.git_identity_linked': {
    targetType: 'user',
    details: z.strictObject({ provider: z.enum(['github']), relinked: z.boolean() }),
    description: 'A person linked their GitHub account (GitHub\'s user id and login are kept, never a token), or linked another one in its place (BRN-4).',
    sample: { provider: 'github', relinked: false },
  },
  'user.git_identity_unlinked': {
    targetType: 'user',
    details: z.strictObject({ provider: z.enum(['github']) }),
    description: 'A person unlinked their GitHub account; with "Agents read only repositories the person can open" on, their agent reads only public repositories from then on (BRN-4).',
    sample: { provider: 'github' },
  },
  // PRQ-6: a person's account at a Git server, for commits in their name (never its login, its address or an access)
  'user.git_account_linked': {
    targetType: 'user',
    details: z.strictObject({ provider: z.enum(PULL_REQUEST_HOSTS), keeps_access: z.boolean() }),
    description: 'A person linked their account at a Git server for commits in their name; with keeps_access, also their access there is kept, encrypted (PRQ-6).',
    sample: { provider: 'github', keeps_access: true },
  },
  'user.git_account_unlinked': {
    targetType: 'user',
    details: z.strictObject({ provider: z.enum(PULL_REQUEST_HOSTS), reason: z.enum(['person', 'left', 'setting', 'sign_in', 'org_deleted', 'disabled']) }),
    description: 'A person\'s account at a Git server was unlinked and its access deleted: by the person, because they left or were disabled, because the organisation chose that nothing is kept, because people sign in at the server another way or not at all now, or with the organisation (PRQ-6).',
    sample: { provider: 'github', reason: 'person' },
  },
  'user.git_account_ended': {
    targetType: 'user',
    details: z.strictObject({ provider: z.enum(PULL_REQUEST_HOSTS), reason: z.enum(['ended', 'sso']) }),
    description: 'A Git server does not take a person\'s access any more, or its organisation wants its own sign-in first: the person links their account again (PRQ-6).',
    sample: { provider: 'github', reason: 'ended' },
  },
  'auth.sign_in.succeeded': {
    targetType: 'session',
    details: z.strictObject({ provider: Code, user_id: Uuid }),
    description: 'A person signed in and a session started.',
    sample: { provider: 'oidc', user_id: '01a2273d-97a2-7000-9e62-918f72541c7c' },
  },
  'auth.sign_in.failed': {
    targetType: 'user',
    details: z.strictObject({
      reason: Code,
      provider: Code.optional(),
      stage: Code.optional(),
      provider_unavailable: z.boolean().optional(),
      provider_error: Code.optional(),
    }),
    description: 'A sign-in was refused (state, token, provider, disabled or suspended person, domain); the person is named when known.',
    sample: { reason: 'token_invalid', provider: 'oidc', provider_error: 'other' },
  },
  'auth.sign_out': {
    targetType: 'session',
    details: z.strictObject({}),
    description: 'A person signed out.',
    sample: {},
  },
  // EVR-1: messages on a person's devices (never the device's address at its push service)
  'user.push_device_allowed': {
    targetType: 'user',
    details: z.strictObject({ kind: z.enum(PUSH_DEVICE_KINDS), system: z.enum(PUSH_SYSTEMS), browser: z.enum(PUSH_BROWSERS) }),
    description: 'A person allowed messages on one of their devices (EVR-1).',
    sample: { kind: 'phone', system: 'android', browser: 'chrome' },
  },
  'user.push_device_ended': {
    targetType: 'user',
    details: z.strictObject({}),
    description: 'A person ended the messages on one of their devices (EVR-1).',
    sample: {},
  },
  'legal.accepted': {
    targetType: 'user',
    details: z.strictObject({ document: z.enum(ACCEPTED_DOCUMENTS), version: z.string().max(10).regex(LEGAL_VERSION_PATTERN) }),
    description: 'A person accepted a version of the terms of service, the acceptable use policy or the privacy notice; one event per document (OPS-14).',
    sample: { document: 'terms', version: '2026-12-02' },
  },
  // OPS-14: the email list of subprocessor changes (legal/subprocessor-list.ts). Addresses appear only as their hash.
  'legal.subprocessor_list_requested': {
    targetType: null,
    details: z.strictObject({}),
    description:
      "Someone sent the subprocessors page's form to join the email list of subprocessor changes (OPS-14). Every address is answered the same way; a new or unconfirmed one is sent a confirmation email, at most one an hour.",
    sample: {},
  },
  'legal.subprocessor_list_confirmed': {
    targetType: 'email_address',
    details: z.strictObject({}),
    description:
      'An address on the email list of subprocessor changes was confirmed through the link of its confirmation email (OPS-14), so it gets the notices from now on. The target id is the SHA-256 of the lower-cased address, never the address.',
    sample: {},
  },
  'legal.subprocessor_list_unsubscribed': {
    targetType: 'email_address',
    details: z.strictObject({ via: z.enum(['one_click', 'page']) }),
    description:
      "An address left the email list of subprocessor changes (OPS-14) through an unsubscribe link: a mail client's RFC 8058 one-click request or the unsubscribe page. Its entry is deleted. The target id is the SHA-256 of the address.",
    sample: { via: 'page' },
  },
  'legal.subprocessor_notice_sent': {
    targetType: 'subprocessor_notice',
    details: z.strictObject({ provider: z.string().max(200), starts_on: z.string().max(10).regex(/^\d{4}-\d{2}-\d{2}$/), recipients: Count }),
    description:
      'An operator sent the notice of a new subprocessor to every confirmed address of the list (`bun run admin subprocessors notify`, OPS-14), at least 30 days before the date it starts processing customer data. The emails go out through the `legal.subprocessor_email` job.',
    sample: { provider: 'Example Mail Ltd', starts_on: '2027-01-15', recipients: 12 },
  },
  'auth.session.revoked': {
    targetType: 'session',
    details: z.strictObject({ reason: Code, user_id: Uuid, by: z.string().max(200) }),
    description: 'A session was ended other than by signing out (replaced, revoked by its person, or the person was disabled or suspended).',
    sample: { reason: 'others', user_id: '01a2273d-97a2-7000-9e62-918f72541c7c', by: '01a2273d-97a2-7000-9e62-918f72541c7c' },
  },

  // PLT-14: API tokens. Target ids are token ids; the secret is never in a row.
  'api_token.created': {
    targetType: 'api_token',
    details: z.strictObject({
      kind: z.enum(['personal', 'service']),
      scopes: z.array(z.string().max(40).regex(/^[a-z_]+:[a-z_]+$/)).min(1).max(API_TOKEN_SCOPE_NAMES.length),
      role: z.enum(['admin', 'editor', 'viewer']).nullable(),
      expires_at: z.iso.datetime({ offset: true }),
      source: z.enum(['api', 'dev_script']),
    }),
    description: 'An API token was created (personal for its creator, or a service token with a role).',
    sample: { kind: 'personal', scopes: ['org:read'], role: null, expires_at: '2027-02-28T12:00:00.000Z', source: 'api' },
  },
  'api_token.revoked': {
    targetType: 'api_token',
    details: z.strictObject({ kind: z.enum(['personal', 'service']), reason: z.enum(['revoked', 'member_removed', 'org_deleted', 'user_disabled']) }),
    description: 'An API token stopped working before its expiry: revoked by a person, or its member, organisation or person went away.',
    sample: { kind: 'personal', reason: 'revoked' },
  },
  'api_token.expired': {
    targetType: 'api_token',
    details: z.strictObject({ kind: z.enum(['personal', 'service']) }),
    description: 'An API token reached its expiry (recorded by the daily job).',
    sample: { kind: 'service' },
  },
  'api_token.workspaces_named': {
    targetType: 'api_token',
    details: z.strictObject({ added: z.array(Uuid).max(100), removed: z.array(Uuid).max(100), total: Count }),
    description: 'An administrator named the workspaces in which a service token starts threads (DOR-2). It works there in the name of that administrator, and with their right in the workspace.',
    sample: { added: ['01a2273d-97a2-7000-9e62-918f72541cb2'], removed: [], total: 1 },
  },
  'api_token.numbers_chosen': {
    targetType: 'api_token',
    details: z.strictObject({ numbers: z.array(ApiTokenNumberChoice).max(API_TOKEN_NUMBER_LIMITS.ofToken), removed: z.array(z.string().max(64)).max(API_TOKEN_NUMBER_LIMITS.ofToken) }),
    description: 'A person chose which numbers of the company map a token may ask, and by which fields it may split each (USE-9), when the token was made or later. The token asks in the name of this person. `removed`: those that it may not ask any more.',
    sample: { numbers: [{ id: 'turnover', by: ['customer.region'] }], removed: [] },
  },
  'auth.api_token_rejected': {
    targetType: 'api_token',
    details: z.strictObject({ kind: z.enum(['personal', 'service']), reason: z.enum(['expired', 'revoked']) }),
    description: 'A known API token that is expired or revoked was sent; at most one row per token an hour.',
    sample: { kind: 'personal', reason: 'revoked' },
  },

  // PLT-04: organisations, members, invitations and refusals.
  'authz.denied': {
    targetType: null,
    details: z.strictObject({ action: ActionName, reason: Code }),
    description: 'A request was refused, or a call in an open workspace by the gateway: the action asked for and why (not a member, role, resource, a repository that they may not read at its Git host, only a viewer there).',
    sample: { action: 'audit.read', reason: 'role' },
  },
  'org.created': {
    targetType: ORG,
    details: z.strictObject({ slug: z.string().max(40), personal: z.literal(true).optional() }),
    activity: { verb: 'org.created', visibility: 'org' },
    description: "An organisation was created; its creator is its owner. `personal` marks a person's personal space (ADR 0014).",
    sample: { slug: 'acme' },
  },
  'org.updated': {
    targetType: ORG,
    details: z.strictObject({
      fields: z.array(z.enum(['name', 'slug'])).min(1).max(2),
      slug: z.strictObject({ from: z.string().max(40), to: z.string().max(40) }).optional(),
    }),
    activity: { verb: 'org.updated', visibility: 'org' },
    description: "An organisation's name or slug changed (the slug change is recorded, the name is not).",
    sample: { fields: ['name', 'slug'], slug: { from: 'acme', to: 'acme-labs' } },
  },
  'org.egress_changed': {
    targetType: ORG,
    details: z.strictObject({ added: z.array(Host).max(200), removed: z.array(Host).max(200), count: Count }),
    description: "The organisation's egress allow list changed: the hosts added and removed.",
    sample: { added: ['api.example.com'], removed: ['*.example.org'], count: 1 },
  },
  // CTL-4: from which addresses the organisation is reached (docs/cloud/allowed-addresses.md)
  'address_list.updated': {
    targetType: ORG,
    details: z.strictObject({ mode: z.enum(ADDRESS_LIST_MODES), mode_before: z.enum(ADDRESS_LIST_MODES), ranges: z.number().int().min(0), anywhere: z.array(z.enum(CALLER_GROUPS)).max(3), added: z.array(z.string().max(50)).max(50), removed: z.array(z.string().max(50)).max(50) }),
    description: 'Somebody saved from which addresses the organisation is reached: whether the list is off, only watches or is on, how many ranges it has, which callers may come from anywhere, and the first 50 ranges that were added and removed.',
    sample: { mode: 'on', mode_before: 'watch', ranges: 2, anywhere: ['service_tokens'], added: ['192.0.2.0/28'], removed: [] },
  },
  'address_list.way_back_sent': {
    targetType: 'address_way_back',
    details: z.strictObject({}),
    description: 'An owner who came from an address that is not in the list asked for a way back in, and a link went to their own email address.',
    sample: {},
  },
  'address_list.way_back_used': {
    targetType: 'address_way_back',
    details: z.strictObject({ until: z.iso.datetime() }),
    description: 'The owner used the link: this one sign-in is let in from any address until then.',
    sample: { until: '2026-12-31T10:00:00.000Z' },
  },
  // CTL-10: an installation for one organisation (docs/cloud/single-customer.md)
  'installation.outgoing_switched': {
    targetType: ORG,
    details: z.strictObject({ kind: z.enum(OUTGOING_KINDS), is_on: z.boolean() }),
    description: 'In an installation for one organisation somebody switched a kind of outgoing connection on or off, such as the update service or error reports.',
    sample: { kind: 'updates', is_on: true },
  },
  'network.system_access_changed': {
    targetType: 'network_system',
    details: z.strictObject({ host: Host, port: Count, open_for_was: z.enum(OPEN_FOR), open_for: z.enum(OPEN_FOR), added: z.array(Uuid).max(3 * NETWORK_LIMITS.openings), removed: z.array(Uuid).max(3 * NETWORK_LIMITS.openings) }),
    description: "MCH-12: an Owner or Admin said for whom a system in the company's own network is open, which programs in a workspace reach through a relay: for `nobody`, for `all` workspaces, or for `some`. `added` and `removed`: the ids of the workspaces, repositories and sets of rules that it is open for since, and no more. `open_for_was` is `nobody` too when the relay's file had changed the system, which closed it.",
    sample: { host: 'packages.acme.internal', port: 443, open_for_was: 'nobody', open_for: 'some', added: ['0197f3a2-7c1e-7b3a-9d2f-1a2b3c4d5e6f'], removed: [] },
  },
  // CTL-7: never the name of an account, a key or a token
  'person_source.mode_changed': {
    targetType: 'person_source',
    details: z.strictObject({ kind: z.enum(PERSON_SOURCE_KINDS), host: Host, mode_was: z.enum(PERSON_SOURCE_MODES), mode: z.enum(PERSON_SOURCE_MODES), unattended: z.boolean(), new_client: z.boolean(), ended: Count }),
    description: 'CTL-7: an Owner or Admin chose whose sign-in is used at a source: one for `all`, each person their `own`, or `both`. `unattended`: work that nobody waits for may use the sign-in of its owner. `new_client`: how Nexgile is known at the service was entered again. `ended`: how many people were signed out by it.',
    sample: { kind: 'mcp', host: 'mcp.notion.example', mode_was: 'all', mode: 'own', unattended: false, new_client: false, ended: 0 },
  },
  'person_source.signed_in': {
    targetType: 'person_source',
    details: z.strictObject({ kind: z.enum(PERSON_SOURCE_KINDS), renews: z.boolean(), again: z.boolean() }),
    description: 'CTL-7: a person signed in to a source with their own account. `renews`: it goes on without them. `again`: in the place of a sign-in that was there.',
    sample: { kind: 'mcp', renews: true, again: false },
  },
  'person_source.signed_out': {
    targetType: 'person_source',
    details: z.strictObject({ kind: z.enum(PERSON_SOURCE_KINDS), reason: z.enum(['person', 'administrator', 'left', 'disabled', 'org_deleted']), people: Count, user_id: Uuid.optional() }),
    description: "CTL-7: people's own sign-ins at a source were ended: by the person, by an Owner or Admin, because they left the organisation or were disabled, or with the organisation. `user_id`: whose, when it was one person's; without it everybody's.",
    sample: { kind: 'mcp', reason: 'person', people: 1, user_id: '0197f3a2-7c1e-7b3a-9d2f-1a2b3c4d5e6f' },
  },
  'person_source.ended': {
    targetType: 'person_source',
    details: z.strictObject({ kind: z.enum(PERSON_SOURCE_KINDS), user_id: Uuid }),
    description: "CTL-7: a source does not take a person's own sign-in any more, and they have to sign in again.",
    sample: { kind: 'mcp', user_id: '0197f3a2-7c1e-7b3a-9d2f-1a2b3c4d5e6f' },
  },
  'browser_sign_in.shared': {
    targetType: 'browser_sign_in',
    details: z.strictObject({ environment: BrowserEnvironmentName, address: BrowserEnvironmentAddress, workspace_id: Uuid, days: z.number().int().min(1).max(30), account: z.string().max(100).nullable(), again: z.boolean() }),
    description: "SHW-9: an Owner or Admin shared a sign-in of the browser at a test environment with the whole organisation, from the browser of `workspace_id`, for `days`. `account`: the test account that makes it new when it ended. `again`: in the place of one that held.",
    sample: { environment: 'staging', address: 'https://test.shop.example', workspace_id: '0197f3a2-7c1e-7b3a-9d2f-1a2b3c4d5e6f', days: 7, account: 'buyer', again: false },
  },
  'browser_sign_in.renew_asked': {
    targetType: 'browser_sign_in',
    details: z.strictObject({ environment: BrowserEnvironmentName, address: BrowserEnvironmentAddress }),
    description: 'SHW-9: an Owner or Admin asked for a new sign-in: the old cookies were deleted, and the next workspace that opens the environment signs in again with the test account.',
    sample: { environment: 'staging', address: 'https://test.shop.example' },
  },
  'browser_sign_in.renewed': {
    targetType: 'browser_sign_in',
    details: z.strictObject({ environment: BrowserEnvironmentName, address: BrowserEnvironmentAddress, workspace_id: Uuid, account: z.string().max(100) }),
    description: 'SHW-9: the browser of `workspace_id` signed in again by itself with the shared test account, and the new sign-in holds for the whole organisation.',
    sample: { environment: 'staging', address: 'https://test.shop.example', workspace_id: '0197f3a2-7c1e-7b3a-9d2f-1a2b3c4d5e6f', account: 'buyer' },
  },
  'browser_sign_in.ended': {
    targetType: 'browser_sign_in',
    details: z.strictObject({ environment: BrowserEnvironmentName, address: BrowserEnvironmentAddress, reason: z.enum(BROWSER_SIGN_IN_ENDS) }),
    description: "SHW-9: a shared sign-in of the browser ended, and its cookies and its test account were deleted: by an Owner or Admin, because its days were over, because the environment did not take it any more, because the person whose own sign-in it was left, or because a project file marks its address as production.",
    sample: { environment: 'staging', address: 'https://test.shop.example', reason: 'person' },
  },
  'org.specs_web_search_changed': {
    targetType: ORG,
    details: z.strictObject({ enabled: z.boolean() }),
    description: "The Specs agent's web search was turned on or off for the organisation (AGT-8).",
    sample: { enabled: false },
  },
  'org.agent_helpers_changed': {
    targetType: ORG,
    details: z.strictObject({ at_once: z.number().int().min(0).max(4) }),
    description: 'How many helpers an answer of the Specs agent may have at work at the same time was changed for the organisation (LIV-3; 0: none).',
    sample: { at_once: 2 },
  },
  'org.cowork_specs_changed': {
    targetType: ORG,
    details: z.strictObject({ enabled: z.boolean() }),
    description: 'Whether Cowork workspaces know the spec projects of their repositories by themselves was turned on or off for the organisation (CWK-1).',
    sample: { enabled: false },
  },
  'org.describe_pictures_changed': {
    targetType: ORG,
    details: z.strictObject({ enabled: z.boolean() }),
    description: 'The agent was allowed to look at the pictures in knowledge files to describe them, or no longer (DRD-8).',
    sample: { enabled: true },
  },
  'org.time_zone_changed': {
    targetType: ORG,
    details: z.strictObject({ time_zone: z.string().max(64).nullable() }),
    description: 'The time zone whose calendar decides which day it is for the organisation was chosen, or taken back to UTC (TRC-4).',
    sample: { time_zone: 'Europe/Berlin' },
  },
  'org.language_changed': {
    targetType: ORG,
    details: z.strictObject({ language: z.string().max(12).nullable() }),
    description: 'The language in which the app starts for people of the organisation who chose none was set, or taken back to that of their browser (EVR-5).',
    sample: { language: 'de' },
  },
  'org.file_limit_changed': {
    targetType: ORG,
    details: z.strictObject({ mb: z.int().min(1).nullable(), was_mb: z.int().min(1).nullable() }),
    description: 'The largest file that a person may put into a workspace was changed, in MiB; null is what the installation allows (SHW-8).',
    sample: { mb: 200, was_mb: null },
  },
  // MCH-5: Docker and system packages in the workspaces (src/containers)
  'org.containers_changed': {
    targetType: ORG,
    details: z.strictObject({ is_on: z.boolean(), memory_mb: z.int().min(1), disk_gb: z.int().min(1), was_on: z.boolean(), was_memory_mb: z.int().min(1), was_disk_gb: z.int().min(1) }),
    description: 'Docker in the workspaces of the organisation was turned on or off, or what it may use at most of the memory and the disk of a workspace was changed (MCH-5).',
    sample: { is_on: true, memory_mb: 4096, disk_gb: 20, was_on: true, was_memory_mb: 2048, was_disk_gb: 8 },
  },
  // MCH-8: phones for the apps that workspaces build (src/phones)
  'org.phone_licence_accepted': {
    targetType: ORG,
    details: z.strictObject({ licence: z.iso.date() }),
    description: 'Somebody accepted the licence of the Android tools for the organisation, by the date of its text. Its workspaces may fetch them from then on (MCH-8).',
    sample: { licence: '2019-01-16' },
  },
  'org.phone_licence_withdrawn': {
    targetType: ORG,
    details: z.strictObject({}),
    description: 'The licence of the Android tools was taken back for the organisation: the phones in its workspaces end, and no workspace fetches the tools again (MCH-8).',
    sample: {},
  },
  'org.push_shows_changed': {
    targetType: ORG,
    details: z.strictObject({ shows: z.enum(PUSH_SHOWS) }),
    description: 'How much a message on a phone or a computer may show was changed: `line`, the first line of a question and the name of its thread, or `waits`, only that something waits (EVR-1).',
    sample: { shows: 'waits' },
  },
  'org.refuse_secret_files_changed': {
    targetType: ORG,
    details: z.strictObject({ enabled: z.boolean() }),
    description: 'A file with a line that looks like a secret is refused as a whole, or read without that line again (DRD-9).',
    sample: { enabled: true },
  },
  'org.accept_one_by_one_changed': {
    targetType: ORG,
    details: z.strictObject({ enabled: z.boolean() }),
    description: 'Pages of a spec that the agent wrote are accepted one by one only, or many with one press again (BIG-3).',
    sample: { enabled: true },
  },
  'org.keep_recordings_changed': {
    targetType: ORG,
    details: z.strictObject({ enabled: z.boolean() }),
    description: "The recordings of meetings are kept beside their transcripts from now on, or deleted once the transcript is there (DRD-14).",
    sample: { enabled: true },
  },
  'org.real_test_data_changed': {
    targetType: ORG,
    details: z.strictObject({ enabled: z.boolean() }),
    description: 'The owners may bring the data of real people into tests from now on, or not any more (OLD-8).',
    sample: { enabled: true },
  },
  'org.domain_join_changed': {
    targetType: ORG,
    details: z.strictObject({ from: z.enum(DOMAIN_JOIN_ROLES).nullable(), to: z.enum(DOMAIN_JOIN_ROLES).nullable() }),
    description: "People with an address at the organisation's confirmed domains may join by themselves with this role, or no longer (null).",
    sample: { from: null, to: 'editor' },
  },
  'org.domain_only_here_changed': {
    targetType: ORG,
    details: z.strictObject({ enabled: z.boolean() }),
    description: "People with an address at the organisation's confirmed domains can no longer make an organisation or a personal space of their own, or can again.",
    sample: { enabled: true },
  },
  'org.personal_data_policy_changed': {
    targetType: ORG,
    details: z.strictObject({ changes: z.array(z.strictObject({ kind: z.enum(PERSONAL_DATA_KINDS), from: z.enum(PERSONAL_DATA_RULES), to: z.enum(PERSONAL_DATA_RULES) })).max(PERSONAL_DATA_KINDS.length) }),
    description: 'What happens with a kind of personal data that is found (ask, mask, refuse, allow) was changed for the organisation (DSI-6).',
    sample: { changes: [{ kind: 'iban', from: 'ask', to: 'refuse' }] },
  },
  'org.deleted': {
    targetType: ORG,
    details: z.strictObject({ invitations_revoked: Count }),
    description: 'An organisation was deleted (its data goes later: when its time is over, or when somebody deletes it for good).',
    sample: { invitations_revoked: 2 },
  },
  'org.transferred': {
    targetType: 'user',
    details: z.strictObject({ from_user_id: Uuid, previous_role: Role }),
    activity: { verb: 'org.transferred', visibility: 'org' },
    description: 'Ownership moved to another member; the previous owner became an admin.',
    sample: { from_user_id: '01a2273d-97a2-7000-9e62-918f72541c7c', previous_role: 'admin' },
  },
  'member.role_changed': {
    targetType: 'user',
    details: z.strictObject({ from: Role, to: Role }),
    activity: { verb: 'member.role_changed', visibility: 'org' },
    description: "A member's role changed.",
    sample: { from: 'viewer', to: 'editor' },
  },
  'member.exported': {
    targetType: ORG,
    details: z.strictObject({ columns: z.array(z.enum(PEOPLE_COLUMNS)).max(PEOPLE_COLUMNS.length), lines: Count }),
    description: 'Somebody saved the list of the members as a file, with their addresses. `columns`: what it says about each of them. `lines`: how many people are in it.',
    sample: { columns: ['role', 'signed_in', 'tries'], lines: 48 },
  },
  'member.left': {
    targetType: 'user',
    details: z.strictObject({ role: Role }),
    activity: { verb: 'member.left', visibility: 'org' },
    description: 'A member left the organisation.',
    sample: { role: 'editor' },
  },
  'member.domain_joined': {
    targetType: 'user',
    details: z.strictObject({ role: z.enum(DOMAIN_JOIN_ROLES) }),
    activity: { verb: 'member.joined', visibility: 'org' },
    description: 'A person joined by themselves, because their confirmed address is at a domain of the organisation that lets its people join.',
    sample: { role: 'editor' },
  },
  'member.end_changed': {
    targetType: 'user',
    details: z.strictObject({ from: z.iso.date().nullable(), to: z.iso.date().nullable() }),
    description: 'The last day of a membership was set, moved or taken away (null: none), by the actor (SGN-10).',
    sample: { from: '2027-03-31', to: '2027-06-30' },
  },
  'member.studio_approver_changed': {
    targetType: 'user',
    details: z.strictObject({ from: z.boolean(), to: z.boolean() }),
    description: 'An owner or admin let a member approve in Studio whatever their role, or took this away: entries of the business map, test cases, releases and apps for the store.',
    sample: { from: false, to: true },
  },
  'member.auditor_changed': {
    targetType: 'user',
    details: z.strictObject({ from: z.boolean(), to: z.boolean() }),
    description: 'An owner or admin let a member read the audit log whatever their role, or took this away.',
    sample: { from: false, to: true },
  },
  'member.removed': {
    targetType: 'user',
    details: z.strictObject({ role: Role, reason: z.enum(['last_day', 'directory']).optional() }),
    activity: { verb: 'member.removed', visibility: 'org' },
    description: "A member was removed by an owner or admin, by the system because the last day of the membership was over (`last_day`, SGN-10), or because the company's directory switched them off (`directory`).",
    sample: { role: 'viewer' },
  },
  'member.access.withdrawn': {
    targetType: 'user',
    details: z.strictObject({ kind: z.enum(['task_start', 'invitation', 'alarm', 'handover']) }),
    description: 'LST-5 (#2419): an owner or admin withdrew something a member created that would have outlived their membership — a task-start address, an open invitation they sent, a step of the setup they handed over, or a feedback-alarm address. Never the address or token itself, only its kind.',
    sample: { kind: 'task_start' },
  },
  'member.work_passed_on': {
    targetType: 'organization',
    details: z.strictObject({ from_user_id: Uuid.nullable(), removed: z.boolean(), projects: z.number().int().min(0), groups: HandoverLines }),
    description: 'An owner or admin passed on what a member looks after, or looked after before they left (SGN-9): how many things of each kind and to whom, and whether the member was removed with it.',
    sample: { from_user_id: '01a2273d-97a2-7000-9e62-918f72541c90', removed: true, projects: 2, groups: [{ kind: 'work_item', to_user_id: '01a2273d-97a2-7000-9e62-918f72541c92', outcome: 'passed', count: 12 }] },
  },
  'member.deputy_set': {
    targetType: 'user',
    details: DeputyDetails,
    description: 'Somebody was made the deputy of the member (SGN-8): who, the first and the last day, and in how many projects (null: in all). The member did it, or an owner or admin for them.',
    sample: { deputy_user_id: '01a2273d-97a2-7000-9e62-918f72541c92', from: '2027-01-05', until: '2027-01-23', projects: null },
  },
  'member.deputy_changed': {
    targetType: 'user',
    details: DeputyDetails,
    description: "A deputy of the member got other days or other projects, or somebody else took the deputy's place (SGN-8): what holds now.",
    sample: { deputy_user_id: '01a2273d-97a2-7000-9e62-918f72541c92', from: '2027-01-05', until: '2027-01-30', projects: 2 },
  },
  'member.deputy_ended': {
    targetType: 'user',
    details: DeputyDetails,
    description: 'A deputy of the member was ended before the last day (SGN-8): by the member, the deputy, or an owner or admin, or because one of the two left the organisation.',
    sample: { deputy_user_id: '01a2273d-97a2-7000-9e62-918f72541c92', from: '2027-01-05', until: '2027-01-23', projects: null },
  },
  'member.handover_answered': {
    targetType: 'user',
    details: z.strictObject({ kind: z.enum(HANDOVER_KINDS), object_id: z.string().max(200), from_user_id: Uuid.nullable(), accepted: z.boolean() }),
    description: 'Somebody who was asked to look after a connection said yes or no (SGN-9).',
    sample: { kind: 'connection', object_id: 'knowledge:01a2273d-97a2-7000-9e62-918f72541c95', from_user_id: '01a2273d-97a2-7000-9e62-918f72541c90', accepted: true },
  },
  'invitation.created': {
    targetType: 'invitation',
    details: z.strictObject({
      email_sha256: z.string().max(64).regex(/^[0-9a-f]{64}$/),
      role: InvitableRole,
      replaced_invitation_id: Uuid.optional(),
      start: z.enum(INVITATION_START_KINDS).optional(),
      start_id: Uuid.optional(),
    }),
    description: 'Someone was invited (the address is stored only as its SHA-256). `start`: the spec or agent they see first; with a spec they get a role on its project when they join.',
    sample: { email_sha256: 'a'.repeat(64), role: 'editor' },
  },
  'invitation.revoked': {
    targetType: 'invitation',
    details: z.strictObject({}),
    description: 'An open invitation was revoked.',
    sample: {},
  },
  'invitation.resent': {
    targetType: 'invitation',
    details: z.strictObject({}),
    description: 'An invitation was sent again with a new link.',
    sample: {},
  },
  'invitation.accepted': {
    targetType: 'invitation',
    details: z.strictObject({ role: InvitableRole }),
    activity: { verb: 'member.joined', visibility: 'org' },
    description: 'An invitation was accepted; the person joined with its role.',
    sample: { role: 'editor' },
  },

  // Somebody with an address at a confirmed domain asks to be let in (docs/cloud/organisations-and-roles.md).
  'join_request.made': {
    targetType: 'join_request',
    details: z.strictObject({ email_sha256: z.string().max(64).regex(/^[0-9a-f]{64}$/) }),
    description: 'Somebody whose confirmed address is at a domain of the organisation asked to be let in (the address is stored only as its SHA-256).',
    sample: { email_sha256: 'a'.repeat(64) },
  },
  'join_request.accepted': {
    targetType: 'user',
    details: z.strictObject({ request_id: Uuid, role: InvitableRole }),
    activity: { verb: 'member.let_in', visibility: 'org' },
    description: 'Somebody who had asked to be let in was made a member with this role.',
    sample: { request_id: '01a2273d-97a2-7000-9e62-918f72541c7d', role: 'editor' },
  },
  'join_request.declined': {
    targetType: 'join_request',
    details: z.strictObject({ user_id: Uuid }),
    description: 'Somebody who had asked to be let in was declined. They can ask again after 7 days.',
    sample: { user_id: '01a2273d-97a2-7000-9e62-918f72541c7c' },
  },
  // A viewer asks for the role Editor (docs/cloud/organisations-and-roles.md). The change of the role itself is `member.role_changed`.
  'role_request.made': {
    targetType: 'role_request',
    details: z.strictObject({ role: z.literal('editor') }),
    description: 'A viewer asked for the role Editor.',
    sample: { role: 'editor' },
  },
  'role_request.accepted': {
    targetType: 'user',
    details: z.strictObject({ request_id: Uuid, role: z.literal('editor') }),
    description: 'A viewer who had asked for the role Editor got it; a `member.role_changed` row stands beside this one.',
    sample: { request_id: '01a2273d-97a2-7000-9e62-918f72541c7d', role: 'editor' },
  },
  'role_request.declined': {
    targetType: 'role_request',
    details: z.strictObject({ user_id: Uuid }),
    description: 'A viewer who had asked for the role Editor was declined. They can ask again after 7 days.',
    sample: { user_id: '01a2273d-97a2-7000-9e62-918f72541c7c' },
  },

  // A step of the setup handed over to a colleague (docs/cloud/setup.md). What they then change writes the rows of that change, with
  // the colleague as who did it.
  'setup.handed_over': {
    targetType: 'setup_handover',
    details: z.strictObject({ step: z.enum(SETUP_HANDOVER_STEPS), email_sha256: z.string().max(64).regex(/^[0-9a-f]{64}$/), replaced_handover_id: Uuid.optional() }),
    description: 'A step of the setup was handed over to a colleague for 7 days (the address is stored only as its SHA-256).',
    sample: { step: 'sign_in', email_sha256: 'a'.repeat(64) },
  },
  'setup.handover_accepted': {
    targetType: 'setup_handover',
    details: z.strictObject({ step: z.enum(SETUP_HANDOVER_STEPS) }),
    description: 'The colleague opened the step that was handed over to them.',
    sample: { step: 'sign_in' },
  },
  'setup.handover_extended': {
    targetType: 'setup_handover',
    details: z.strictObject({ step: z.enum(SETUP_HANDOVER_STEPS) }),
    description: 'A colleague got 7 more days for a step of the setup, also after it had ended for them. Their link is a new one.',
    sample: { step: 'sign_in' },
  },
  'setup.handover_finished': {
    targetType: 'setup_handover',
    details: z.strictObject({ step: z.enum(SETUP_HANDOVER_STEPS), with_note: z.boolean() }),
    description: 'The colleague said that they are done with the step that was handed over to them, which ended their access to it.',
    sample: { step: 'sign_in', with_note: true },
  },
  'setup.handover_revoked': {
    targetType: 'setup_handover',
    details: z.strictObject({ step: z.enum(SETUP_HANDOVER_STEPS) }),
    description: 'A step of the setup that was handed over was taken back.',
    sample: { step: 'git' },
  },

  // PLT-09: secrets and keys (docs/cloud/secrets-and-keys.md). Never a value, a hint, a ciphertext or a key. A
  // secret's name is `label`: details never carry a key called `name`, and a key containing "secret" or "key" would
  // be replaced with [REDACTED] by the audit writer.
  'secret.created': {
    targetType: 'secret',
    details: SecretDetails,
    description: 'A secret was created (its label, scope and kind; never its value).',
    sample: { label: 'DEPLOY_TOKEN', scope: 'org', kind: 'env', share_with_workspaces: true },
  },
  'secret.updated': {
    targetType: 'secret',
    details: SecretDetails,
    description: "A secret's value was replaced (its label, scope and kind; never the value).",
    sample: { label: 'npm-token', scope: 'workspace', kind: 'git_token', workspace_id: '01a2273d-97a2-7000-9e62-918f72541c80', share_with_workspaces: false },
  },
  'secret.deleted': {
    targetType: 'secret',
    details: z.strictObject({
      label: SecretLabel,
      scope: SecretScope,
      kind: SecretKind,
      workspace_id: Uuid.optional(),
      reason: z.enum(['workspace_deleted']).optional(),
    }),
    description: "A secret was deleted, by a person or with its workspace (reason workspace_deleted).",
    sample: { label: 'DEPLOY_TOKEN', scope: 'workspace', kind: 'env', workspace_id: '01a2273d-97a2-7000-9e62-918f72541c80', reason: 'workspace_deleted' },
  },
  'keys.master_rotated': {
    targetType: 'master_key',
    details: z.strictObject({ org_rows_rewrapped: Count, signing_rows_rewrapped: Count, failures: Count, rows_left: Count }),
    description: '`keys.ts rotate-master` re-wrapped the organisation and signing keys under a new master key (counts only).',
    sample: { org_rows_rewrapped: 700, signing_rows_rewrapped: 1, failures: 0, rows_left: 0 },
  },
  'keys.org_rotated': {
    targetType: ORG,
    details: z.strictObject({ from_versions: z.array(Count).max(1000), to_version: Count, values_reencrypted: Count, protector_rows_reencrypted: Count }),
    description: "`keys.ts rotate-org` gave an organisation a new data key and re-encrypted its secrets and workspace keys (counts only).",
    sample: { from_versions: [1], to_version: 2, values_reencrypted: 20, protector_rows_reencrypted: 3 },
  },
  'keys.signing_rotated': {
    targetType: 'signing_key',
    details: z.strictObject({ sort: z.literal('identity').optional(), immediate: z.boolean(), active_from: IsoTime, retiring: Count }),
    description: 'A new signing key was published (it signs from active_from; immediate for a suspected leak). `sort`: `identity` for the keys of the tokens that a customer\'s cloud checks, else those for runners.',
    sample: { immediate: false, active_from: '2026-11-30T12:00:00.000Z', retiring: 1 },
  },
  'keys.push_rotated': {
    targetType: 'push_key',
    details: z.strictObject({ leaked: z.boolean(), devices_ended: Count }),
    description: 'A new key for messages on phones and computers was made (leaked: the devices of the one before were ended).',
    sample: { leaked: true, devices_ended: 12 },
  },

  // PLT-05: the GitHub App. `external_id` is GitHub's installation id; an account's login is not recorded (it can be a
  // person's GitHub handle). Rows from webhooks have actor { type: 'webhook', id: 'github:<X-GitHub-Delivery>' }.
  // Keys avoid "token" and "auth", which the audit writer would replace with [REDACTED].
  'git.installation.started': {
    targetType: ORG,
    details: z.strictObject({ provider: GitProvider }),
    description: 'An admin started installing the GitHub App for the organisation (the install URL was handed out).',
    sample: { provider: 'github' },
  },
  'git.installation.attached': {
    targetType: 'git_installation',
    details: z.strictObject({ provider: GitProvider, external_id: GitExternalId, account_type: Code, repository_selection: z.enum(['all', 'selected']).nullable(), reattached: z.boolean() }),
    description: 'A GitHub App installation was attached to the organisation, after the installer proved they can see it.',
    sample: { provider: 'github', external_id: '1001', account_type: 'organization', repository_selection: 'selected', reattached: false },
  },
  'git.installation.attach_refused': {
    targetType: ORG,
    details: z.strictObject({ provider: GitProvider, reason: z.enum(GIT_INSTALL_ERRORS), external_id: GitExternalId.optional() }),
    description: 'An install callback attached nothing (cancelled, approval_requested, not_owner, personal_not_installed, already_attached, state_invalid, github_unavailable).',
    sample: { provider: 'github', reason: 'not_owner', external_id: '42' },
  },
  // BRN-4: the organisation's Git settings
  'git.settings_changed': {
    targetType: ORG,
    details: z.strictObject({ agent_reads_person_access: z.boolean(), commit_identity: z.enum(COMMIT_IDENTITIES).optional(), commit_identity_required: z.boolean().optional(), approve_own: z.boolean().optional(), repositories_by: z.enum(REPOSITORIES_BY).optional() }),
    description: 'An owner or admin turned "Agents read only repositories the person can open on the Git host" on or off (BRN-4), or chose whose name stands on commits and pull requests (PRQ-6; then the event names the choice), or whether people may approve pull requests of their own (PRQ-5), or which repositories a person sees: those of the list, or what the person may read at the Git host (CTL-5).',
    sample: { agent_reads_person_access: true },
  },
  // PRQ-6: how people sign in at a Git server that is not GitHub (never the application's id or secret)
  'git.sign_in_saved': {
    targetType: 'git_sign_in',
    details: z.strictObject({ provider: z.enum(GIT_SIGN_IN_PROVIDERS), host: GitHost, is_new: z.boolean(), accounts_unlinked: Count }),
    description: 'An owner or admin entered the application with which people sign in at a GitLab, Azure DevOps or Bitbucket for commits in their name, or another one in its place, which unlinks the accounts of the one before (PRQ-6).',
    sample: { provider: 'gitlab', host: 'gitlab.com', is_new: true, accounts_unlinked: 0 },
  },
  'git.sign_in_removed': {
    targetType: 'git_sign_in',
    details: z.strictObject({ provider: z.enum(GIT_SIGN_IN_PROVIDERS), host: GitHost, reason: z.enum(['person', 'detached']), accounts_unlinked: Count }),
    description: 'People cannot sign in at a Git server any more: an owner or admin took its application away, or detached the last connection to it. The accounts that people linked there are unlinked (PRQ-6).',
    sample: { provider: 'gitlab', host: 'gitlab.com', reason: 'person', accounts_unlinked: 3 },
  },
  // PRQ-7: the keys that sign commits (the public half's fingerprint, never a key)
  'git.signing_key_added': {
    targetType: 'commit_signing_key',
    details: z.strictObject({ owner: SigningOwner, origin: z.enum(['made', 'brought']), kind: z.enum(SIGNING_KEY_KINDS), fingerprint: KeyFingerprint, replaces: Uuid.nullable(), signs_from: z.iso.datetime() }),
    description: 'A key that signs commits was made here or brought: the organisation\'s, by an owner or admin, or a person\'s own. With replaces it takes the place of another at signs_from (PRQ-7).',
    sample: { owner: 'organisation', origin: 'made', kind: 'ssh-ed25519', fingerprint: 'SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU', replaces: null, signs_from: '2027-01-04T09:00:00.000Z' },
  },
  'git.signing_key_changed': {
    targetType: 'commit_signing_key',
    details: z.strictObject({ owner: SigningOwner, change: z.enum(['account', 'signs_now']), fingerprint: KeyFingerprint }),
    description: 'Another account at the Git servers holds the key that signs commits now, or the new key took the place of the old one before its day (PRQ-7).',
    sample: { owner: 'organisation', change: 'account', fingerprint: 'SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU' },
  },
  'git.signing_key_removed': {
    targetType: 'commit_signing_key',
    details: z.strictObject({ owner: SigningOwner, change: z.enum(['removed', 'change_cancelled']), fingerprint: KeyFingerprint }),
    description: 'A key signs no commits any more, or a new one was taken away before it did, and the old one goes on (PRQ-7).',
    sample: { owner: 'organisation', change: 'removed', fingerprint: 'SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU' },
  },
  'git.signing_checked': {
    targetType: 'commit_signing_key',
    details: z.strictObject({ provider: GitProvider, repository_id: Uuid, result: z.enum(SIGNING_CHECK_RESULTS), doubt: z.enum(SIGNATURE_DOUBTS).nullable() }),
    description: 'An owner or admin had an empty signed commit pushed to a branch of its own, which was deleted again, to ask the Git server whether it is verified there (PRQ-7).',
    sample: { provider: 'github', repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', result: 'verified', doubt: null },
  },
  'git.commit_signature_refused': {
    targetType: 'workspace',
    details: z.strictObject({ reason: z.enum(SIGN_REFUSALS) }),
    description: 'A workspace asked for a signature that it does not get: for a text that is no commit, for a repository of another workspace, or for a committer who is not the account of the key. Told once in ten minutes for each workspace and reason (PRQ-7).',
    sample: { reason: 'not_a_commit' },
  },
  // PRQ-1: the automatic review of pull requests. Never what was found, nor the text of the pull request.
  'review.repository_changed': {
    targetType: 'repository',
    details: z.strictObject({
      is_on: z.boolean(), forks: z.boolean(), was_on: z.boolean(), had_forks: z.boolean(),
      // PRQ-2: which parts of the setting changed; a limit with the one before
      changed: z.array(Code).optional(),
      old_limit_pr_usd: z.number().min(0).nullable().optional(), new_limit_pr_usd: z.number().min(0).nullable().optional(),
      old_limit_day_usd: z.number().min(0).nullable().optional(), new_limit_day_usd: z.number().min(0).nullable().optional(),
      old_limit_month_usd: z.number().min(0).nullable().optional(), new_limit_month_usd: z.number().min(0).nullable().optional(),
    }),
    description: 'An owner or admin changed the automatic review of pull requests for a repository: on or off, forks (PRQ-1), and drafts, branches, accounts, files, severity, language, whether its check holds a merge back, and its limits in US dollars (PRQ-2).',
    sample: { is_on: true, forks: false, was_on: true, had_forks: false, changed: ['limit_month_usd'], old_limit_month_usd: 20, new_limit_month_usd: 40 },
  },
  // PRQ-2: the rules, limits and numbers of the reviews. Never a rule itself, nor the name of a kind of finding.
  'review.numbers_exported': {
    targetType: 'organization',
    details: z.strictObject({ from: z.string().max(7).regex(/^20\d\d-\d\d$/), to: z.string().max(7).regex(/^20\d\d-\d\d$/), rows: Count }),
    description: 'Somebody took the numbers of the automatic reviews as a file, for these months (PRQ-2).',
    sample: { from: '2026-01', to: '2026-12', rows: 24 },
  },
  'review.made_up': {
    targetType: 'organization',
    details: z.strictObject({ repository_id: Uuid.optional(), pull_requests: Count }),
    description: 'An owner or admin had the reviews made up that a limit had left out (PRQ-2).',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', pull_requests: 12 },
  },
  'review.rule_added': {
    targetType: 'repository',
    details: z.strictObject({ pr_number: Count.optional() }),
    description: 'A person had a line for the rules of the reviews put into a pull request of the repository (PRQ-2). Without a number, the line stood there already.',
    sample: { pr_number: 215 },
  },
  'review.kind_changed': {
    targetType: 'repository',
    details: z.strictObject({ state: z.enum(['later', 'again']) }),
    description: 'A person put a proposed line for the rules off (later), or wants a kind of finding written again that people had closed as no problem (again; PRQ-2).',
    sample: { state: 'later' },
  },
  'review.explanation_requested': {
    targetType: 'repository',
    details: z.strictObject({ pr_number: Count, again: z.boolean() }),
    description: "A person opened a pull request in Nexgile as the first one, or asked once more: its changes went to the organisation's model, which explains them (PRQ-4).",
    sample: { pr_number: 214, again: false },
  },
  'review.sent': {
    targetType: 'repository',
    details: z.strictObject({ pr_number: Count, decision: z.enum(PULL_REQUEST_DECISIONS), as_person: z.boolean(), comments: Count, problem: z.enum(PULL_REQUEST_SEND_PROBLEMS).optional() }),
    description:
      'A person sent a review of a pull request from Nexgile to its Git host: how many comments, and whether they approved it or asked for changes. `as_person`: with their own account there; else our bot wrote it with their name, which it only does with comments. When it failed, `problem` says why, and `comments` counts what stands there all the same (PRQ-5).',
    sample: { pr_number: 214, decision: 'approve', as_person: true, comments: 2 },
  },
  'review.merged': {
    targetType: 'repository',
    details: z.strictObject({ pr_number: Count, way: z.enum(PULL_REQUEST_MERGE_WAYS), state: z.enum(['merged', 'asked']) }),
    description: 'A person merged a pull request in Nexgile, with their own account at its Git host. `asked`: the host was told to, and still works on it (PRQ-5).',
    sample: { pr_number: 214, way: 'squash', state: 'merged' },
  },
  'review.question_asked': {
    targetType: 'repository',
    details: z.strictObject({ pr_number: Count }),
    description: "A person asked something about a pull request in Nexgile: its changes, and files of the repository, went to the organisation's model, which answers. The question is not in the event (PRQ-5).",
    sample: { pr_number: 214 },
  },
  'review.repair_requested': {
    targetType: 'repository',
    details: z.strictObject({ pr_number: Count, about: z.enum(['draft', 'conversation', 'check']), thread_id: Uuid }),
    description: 'A person let an agent repair what a comment of a pull request says, or a check that failed: a thread works on it (PRQ-5).',
    sample: { pr_number: 214, about: 'conversation', thread_id: '01a2273d-97a2-7000-9e62-918f72541c84' },
  },
  'review.requested': {
    targetType: 'repository',
    details: z.strictObject({ pr_number: Count }),
    description: 'A person asked for a new review of a pull request in Nexgile (PRQ-1).',
    sample: { pr_number: 214 },
  },
  'comment_command.taken': {
    targetType: 'repository',
    details: z.strictObject({ provider: Code, pr_number: Count, command: z.enum(['task', 'review', 'drift', 'stop']), acts_for: Uuid.optional(), thread_id: Uuid.optional() }),
    description:
      'A comment on a pull request gave Nexgile a command (DOR-9): work for a thread, a review, a comparison with the documents, or to stop. The actor is the person whose account on the code host is linked, else the comment by its number there (webhook); `acts_for` is the person whose rights and budget the work has. Never the words of the comment, nor the name of the account.',
    sample: { provider: 'github', pr_number: 214, command: 'task', acts_for: '01a2273d-97a2-7000-9e62-918f72541c90', thread_id: '01a2273d-97a2-7000-9e62-918f72541c84' },
  },
  'comment_command.repository_changed': {
    targetType: 'repository',
    details: z.strictObject({ is_on: z.boolean(), was_on: z.boolean(), changed: z.array(Code), budget_usd: z.number().min(0).nullable(), acts_for: Uuid.nullable() }),
    description: 'An owner or admin changed what a comment on a pull request of a repository may start: whether commands are on, what one may cost in US dollars, and for whom a command works whose writer has no linked account (DOR-9).',
    sample: { is_on: true, was_on: true, changed: ['budget_usd'], budget_usd: 5, acts_for: null },
  },
  'review.finding_changed': {
    targetType: 'pull_request_review_finding',
    details: z.strictObject({ repository_id: Uuid, pr_number: Count, status: z.enum(['open', 'closed']) }),
    description: 'A person said that a finding of an automatic review is no problem (closed), or is one after all (open; PRQ-1).',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', pr_number: 214, status: 'closed' },
  },
  'review.finished': {
    targetType: 'pull_request_review',
    details: z.strictObject({
      repository_id: Uuid, pr_number: Count, status: z.enum(['completed', 'failed', 'canceled', 'skipped']), reason: Code.optional(), must: Count.optional(), should: Count.optional(), note: Count.optional(), cost_usd: z.number().min(0),
    }),
    description: 'An automatic review of a pull request is over (actor system): how it ended, how many findings are open, and what it cost (PRQ-1).',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', pr_number: 214, status: 'completed', must: 1, should: 1, note: 2, cost_usd: 0.34 },
  },
  // PRQ-9: approving by a rule. Never a file, an account or a check, and not what the code host said.
  'review.approvals_lock_opened': {
    targetType: 'organization',
    details: z.strictObject({}),
    description: 'An owner opened the lock "Agents never approve": from now on a rule that has watched for 14 days may be let to approve (PRQ-9). Nothing is approved by that alone.',
    sample: {},
  },
  'review.approvals_lock_closed': {
    targetType: 'organization',
    details: z.strictObject({ rules: Count, approvals: Count }),
    description: 'An owner or admin closed the lock "Agents never approve": the rules that approved watch again (`rules`), and what stood is taken back (`approvals`; PRQ-9).',
    sample: { rules: 1, approvals: 2 },
  },
  'review.approval_rule_created': {
    targetType: 'review_approval_rule',
    details: z.strictObject({ repository_id: Uuid, ...APPROVAL_CONDITIONS }),
    description: 'An owner or admin made a rule for approving small pull requests of a repository; it only watches for 14 days (PRQ-9).',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', paths: 1, max_lines: 50, accounts: 0, checks: 2, max_per_day: 10 },
  },
  'review.approval_rule_changed': {
    targetType: 'review_approval_rule',
    details: z.strictObject({ repository_id: Uuid, state: ApprovalRuleState, old_state: ApprovalRuleState, conditions_changed: z.boolean(), ...APPROVAL_CONDITIONS, approvals: Count }),
    description: 'An owner or admin let a rule approve, put it back to watching, turned it off, or changed what it asks for, after which it watches anew (PRQ-9). `approvals`: how many that stood are taken back.',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', state: 'approve', old_state: 'watch', conditions_changed: false, paths: 1, max_lines: 50, accounts: 0, checks: 2, max_per_day: 10, approvals: 0 },
  },
  'review.approval_rule_deleted': {
    targetType: 'review_approval_rule',
    details: z.strictObject({ repository_id: Uuid, old_state: ApprovalRuleState, approvals: Count }),
    description: 'An owner or admin deleted a rule for approving pull requests (PRQ-9). `approvals`: how many that stood are taken back.',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', old_state: 'approve', approvals: 1 },
  },
  'review.approval_given': {
    targetType: 'review_approval',
    details: z.strictObject({ repository_id: Uuid, pr_number: Count, commit: CommitSha, rule_id: Uuid.optional() }),
    description: 'A pull request was approved at the code host by a rule of the organisation, at this commit (actor system; PRQ-9).',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', pr_number: 214, commit: 'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3', rule_id: '01a2273d-97a2-7000-9e62-918f72541c85' },
  },
  'review.approval_refused': {
    targetType: 'review_approval',
    details: z.strictObject({ repository_id: Uuid, pr_number: Count, commit: CommitSha, rule_id: Uuid.optional(), why: Code }),
    description: 'The code host did not take an approval by a rule (actor system; PRQ-9).',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', pr_number: 214, commit: 'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3', rule_id: '01a2273d-97a2-7000-9e62-918f72541c85', why: 'host_refused' },
  },
  'review.approval_withdrawn': {
    targetType: 'review_approval',
    details: z.strictObject({ repository_id: Uuid, pr_number: Count, commit: CommitSha, rule_id: Uuid.optional(), why: Code.optional() }),
    description: 'An approval was taken back at the code host (actor system), and why: a new commit, the lock, the rule, a person, or because no rule had given it (PRQ-9).',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', pr_number: 214, commit: 'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3', rule_id: '01a2273d-97a2-7000-9e62-918f72541c85', why: 'new_commit' },
  },
  'review.approval_taken_back': {
    targetType: 'review_approval',
    details: z.strictObject({ repository_id: Uuid, pr_number: Count, commit: CommitSha }),
    description: 'A person took back an approval by a rule in Nexgile; no rule approves that pull request again (PRQ-9).',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c84', pr_number: 214, commit: 'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3' },
  },
  'git.installation.detached': {
    targetType: 'git_installation',
    details: z.strictObject({ provider: GitProvider, external_id: GitExternalId, repositories_removed: Count }),
    description: 'An admin detached a GitHub App installation; its repositories are marked removed (the App stays installed on GitHub).',
    sample: { provider: 'github', external_id: '1001', repositories_removed: 2 },
  },
  // PLT-06: GitLab and generic connections through access tokens (never the token; scopes and the host only).
  'git.connection.created': {
    targetType: 'git_installation',
    details: z.strictObject({
      provider: TokenGitProvider,
      host: GitHost,
      kind: z.enum(['project', 'group', 'server', 'organization', 'workspace', 'repository']),
      scopes: z.array(GitScope).max(50),
      expires_at: z.iso.datetime({ offset: true }).nullable(),
      repositories: Count,
      validation_path: z.enum(['self', 'fallback', 'smart_http', 'organization', 'place', 'relay']),
      sign_in: GitSignInKind.optional(),
    }),
    description: 'An admin connected a GitLab project or group, or a Git server, with an access token, or an Azure DevOps organisation with a service principal or a personal token (`sign_in`), or a workspace, project or repository of Bitbucket with an access token, after it was validated (PLT-06, RPO-3.1, RPO-4).',
    sample: { provider: 'gitlab', host: 'gitlab.com', kind: 'project', scopes: ['read_api', 'read_repository', 'write_repository'], expires_at: '2027-11-30T23:59:59.999Z', repositories: 1, validation_path: 'self' },
  },
  'git.connection.token_rotated': {
    targetType: 'git_installation',
    details: z.strictObject({ provider: TokenGitProvider, host: GitHost, scopes: z.array(GitScope).max(50), expires_at: z.iso.datetime({ offset: true }).nullable(), sign_in: GitSignInKind.optional(), repositories_removed: Count.optional() }),
    description: "An admin replaced a connection's token with a new one that was validated first (PLT-06). `repositories_removed` counts those that the new one cannot read.",
    sample: { provider: 'gitlab', host: 'gitlab.com', scopes: ['read_api', 'read_repository'], expires_at: null },
  },
  'git.connection.validation_failed': {
    targetType: 'git_installation',
    details: z.strictObject({
      provider: TokenGitProvider,
      host: GitHost,
      reason: z.string().max(40).regex(/^[a-z0-9_]+$/),
      operation: z.enum(['create', 'rotate', 'add_repositories', 'daily']),
    }),
    description: "A connection's token or host did not pass validation (missing scope, refused token, a host that may not be called): on create, rotate or adding repositories nothing was stored or changed; the daily validation marks the token invalid or expired (PLT-06).",
    sample: { provider: 'gitlab', host: 'gitlab.example.com', reason: 'missing_scope', operation: 'create' },
  },
  'git.connection.repositories_changed': {
    targetType: 'git_installation',
    details: z.strictObject({ added: Count, removed: Count }),
    description: 'An admin added or removed repositories of a generic Git connection (PLT-06).',
    sample: { added: 2, removed: 0 },
  },
  'git.connection.webhook_enabled': {
    targetType: 'git_installation',
    details: z.strictObject({ provider: WebhookGitProvider, host: GitHost, method: z.enum(['signing_token', 'secret_token']), replaced: z.boolean() }),
    description: "An admin set up the webhook of a GitLab connection with a signing token or a new secret token, or the service hooks of an Azure DevOps one with a new password, or the webhooks of a Bitbucket one with a new secret; a previous one stops working at once (PLT-06, RPO-3.3, RPO-4; never the token).",
    sample: { provider: 'gitlab', host: 'gitlab.com', method: 'signing_token', replaced: false },
  },
  'git.webhook.rejected': {
    targetType: 'git_installation',
    details: z.strictObject({ provider: WebhookGitProvider, reason: z.enum(['missing', 'stale', 'mismatch', 'not_set_up']) }),
    description: "A webhook of GitLab or Azure DevOps was refused with 401: no signature, secret token or password, a wrong one, or a timestamp more than 5 minutes off (PLT-06, RPO-3.3; at most one row per connection a minute).",
    sample: { provider: 'gitlab', reason: 'mismatch' },
  },
  'git.installation.removed_on_github': {
    targetType: 'git_installation',
    details: z.strictObject({ provider: GitProvider, external_id: GitExternalId, repositories_removed: Count, delivery_id: GitDeliveryId }),
    description: 'The App was uninstalled on GitHub (installation.deleted webhook); the installation and its repositories are marked removed.',
    sample: { provider: 'github', external_id: '1001', repositories_removed: 2, delivery_id: '72d3162e-cc78-11e3-81ab-4c9367dc0958' },
  },
  'git.installation.suspended': {
    targetType: 'git_installation',
    details: z.strictObject({ provider: GitProvider, external_id: GitExternalId, state: z.enum(['suspended', 'unsuspended']), delivery_id: GitDeliveryId }),
    description: 'The installation was suspended or unsuspended on GitHub; no tokens are issued while it is suspended.',
    sample: { provider: 'github', external_id: '1001', state: 'suspended', delivery_id: '72d3162e-cc78-11e3-81ab-4c9367dc0958' },
  },
  // LST: settings that somebody made and the platform changed, so that they go on
  'git.main_branch_followed': {
    targetType: 'repository',
    details: z.strictObject({ from: z.string().max(200), to: z.string().max(200), reviews: Count, automations: Count, task_starts: Count, searches: Count, findings: Count }),
    description: 'The main branch of a repository got another name at its Git host, and what named the earlier one names the new one now (actor system): in how many settings of reviews, automations and starts of tasks, and for how many searches and places of findings.',
    sample: { from: 'master', to: 'main', reviews: 1, automations: 0, task_starts: 2, searches: 4, findings: 31 },
  },
  'git.repositories.synced': {
    targetType: 'git_installation',
    details: z.strictObject({ provider: GitProvider, external_id: GitExternalId, trigger: z.enum(['install', 'api', 'schedule', 'webhook', 'seed']), total: Count, added: Count, updated: Count, removed: Count }),
    description: "An installation's repository list was synced from GitHub (counts only).",
    sample: { provider: 'github', external_id: '1001', trigger: 'install', total: 3, added: 3, updated: 0, removed: 0 },
  },
  'git.token.issued': {
    targetType: 'git_installation',
    details: z.strictObject({
      provider: GitProvider,
      external_id: GitExternalId,
      repositories: Count,
      permission_set: Code,
      purpose: z.enum(['runner', 'platform', 'dev_script']),
      cached: z.boolean(),
      // PLT-15: the runner instance a runner token went to (`git-credentials`); the actor is that runner.
      runner_instance_id: Uuid.optional(),
      // PLT-06: the host of a GitLab or generic connection's token
      host: GitHost.optional(),
    }),
    description: 'An installation access token was handed out (how many repositories, which permission set and for what, and the runner instance for a runner; never the token).',
    sample: { provider: 'github', external_id: '1001', repositories: 1, permission_set: 'runner', purpose: 'runner', cached: false, runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84' },
  },

  // PRQ-6: what an agent does in the name of the person who works in its session (never a branch, a title or an access)
  'git.person_push': {
    targetType: 'repository',
    details: z.strictObject({ provider: z.enum(PULL_REQUEST_HOSTS), workspace_id: Uuid, refs: Count, reason: z.enum(['right_missing', 'push_option']).optional() }),
    description: 'A push from a session was passed on to the Git server in the name of the person who works there: from which workspace, and how many branches and tags it asked to change (PRQ-6). Denied with a reason: it was for the main branch, and the person may not merge (`right_missing`), or it had an option with which the Git server does more than a push, such as merging by itself (`push_option`).',
    sample: { provider: 'github', workspace_id: '01a2273d-97a2-7000-9e62-918f72541c84', refs: 1 },
  },
  'git.bot_push': {
    targetType: 'repository',
    details: z.strictObject({ provider: z.enum(PULL_REQUEST_HOSTS), workspace_id: Uuid, refs: Count, people: Count, reason: z.enum(['right_missing', 'no_write', 'push_option']).optional() }),
    description: 'A push from a session was passed on to the Git server in the name of our bot, in an organisation where everybody does only what they may do at the Git host: from which workspace, for how many people, and how many branches and tags it asked to change. Refused (`denied`): one of them has no right to merge here and it was for the main branch (`right_missing`), or may not push to the repository there or has no account linked (`no_write`), or the push had an option with which the Git server does more than that (`push_option`).',
    sample: { provider: 'github', workspace_id: '01a2273d-97a2-7000-9e62-918f72541c84', refs: 1, people: 1 },
  },
  'git.person_pull_request': {
    targetType: 'repository',
    details: z.strictObject({ provider: z.enum(PULL_REQUEST_HOSTS), workspace_id: Uuid, number: Count }),
    description: 'A session opened a pull request in the name of the person who works there: from which workspace, and its number (PRQ-6).',
    sample: { provider: 'github', workspace_id: '01a2273d-97a2-7000-9e62-918f72541c84', number: 12 },
  },

  // PLT-07: workspaces and their runners. Names are never recorded (a workspace name is typed by a person); the
  // target is the workspace. Rows the reconciler writes have actor { type: 'system', id: 'runner.reconcile' }.
  'workspace.created': {
    targetType: 'workspace',
    details: z.strictObject({ kind: z.enum([...WORKSPACE_KINDS, ...HIDDEN_WORKSPACE_KINDS]), resource_class: ResourceClass, repositories: Count, idle_stop_minutes: Count, machine_id: Uuid.optional(), pool_id: Uuid.optional(), system: z.enum(MACHINE_SYSTEMS).optional(), fresh_from: Uuid.optional() }),
    description: 'A workspace was created (its kind, resource class, how many repositories and its idle time; on a machine of the organisation, which one; for a pool of them, which one, also while it waits for a machine there; for another system than Linux, which one; with "Start fresh", the workspace whose settings it took).',
    sample: { kind: 'interactive', resource_class: 'small', repositories: 1, idle_stop_minutes: 30 },
  },
  'workspace.updated': {
    targetType: 'workspace',
    details: z.strictObject({
      fields: z.array(z.enum(['name', 'resource_class', 'idle_stop_minutes', 'time_zone'])).max(4), resource_class: ResourceClass.optional(), idle_stop_minutes: Count.optional(),
      was: ResourceClass.optional(), rule_set_ids: z.array(Uuid).min(1).max(20).optional(),
    }),
    description: 'A workspace was renamed or its resource class, idle time or time zone changed (field names; never the name). With `rule_set_ids` it got a smaller machine at its start, because these sets of rules allow no larger one.',
    sample: { fields: ['resource_class'], resource_class: 'medium' },
  },
  'workspace.started': {
    targetType: 'workspace',
    details: z.strictObject({ reason: WorkspaceReason, from_state: WorkspaceStateCode }),
    description: 'Someone or something asked a workspace to run (api_start, connect, scheduled, github_event, gitlab_event, azure_devops_event, bitbucket_event, platform_call).',
    sample: { reason: 'api_start', from_state: 'stopped' },
  },
  'workspace.question_answered': {
    targetType: 'workspace',
    details: z.strictObject({ thread_id: z.string().max(200) }),
    description: 'A person answered a question of a thread in the message on their phone or computer (EVR-1); the answer itself is in the thread.',
    sample: { thread_id: 'th-1' },
  },
  'workspace.work_answered': {
    targetType: 'workspace',
    details: z.strictObject({ kind: z.enum(['chat', 'thread']), id: z.string().max(200), answer: z.enum(['words', 'allowed', 'refused']), yes: z.enum(['voice', 'tap']).optional() }),
    description: 'A person answered a chat or a thread of a workspace from the list of all work (CLI-8), or in a talk with the agent (EVR-4; `yes` says whether they agreed by voice or with a tap): in words, or whether it may do what it asked to do; what was asked and the words are in the chat.',
    sample: { kind: 'thread', id: 'th-1', answer: 'allowed' },
  },
  'workspace.work_told': {
    targetType: 'workspace',
    details: z.strictObject({ kind: z.enum(['chat', 'thread']), id: z.string().max(200), yes: z.enum(['voice', 'tap']) }),
    description: 'A person gave a chat or a thread of a workspace a message in a talk with the agent (EVR-4), and agreed to it by voice or with a tap. The words are in the chat.',
    sample: { kind: 'thread', id: 'th-1', yes: 'voice' },
  },
  'workspace.stopped': {
    targetType: 'workspace',
    details: z.strictObject({ reason: WorkspaceReason, from_state: WorkspaceStateCode }),
    description: 'A workspace was asked to stop: by a person (api_stop) or by the platform (idle, quota, repository_removed, owner_left, owner_changed; suspended, and abuse by the abuse detector, OPS-13).',
    sample: { reason: 'idle', from_state: 'running' },
  },
  'workspace.deleted': {
    targetType: 'workspace',
    details: z.strictObject({ from_state: WorkspaceStateCode, volume_retention_days: Count }),
    description: 'A workspace was deleted: its runner is removed at once, its volume after the retention time.',
    sample: { from_state: 'running', volume_retention_days: 7 },
  },
  'chat_move.begun': {
    targetType: 'chat_move',
    details: z.strictObject({ workspace_id: Uuid, size_bytes: Count }),
    description: 'A person began to move a chat from their computer into a workspace (CLI-5). What the chat is called and holds is not written down.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', size_bytes: 4_300_000 },
  },
  'chat_move.taken': {
    targetType: 'chat_move',
    details: z.strictObject({ workspace_id: Uuid, size_bytes: Count, chat_id: z.string().max(200) }),
    description: 'A chat that a person moved from their computer is in the workspace, with its folder and its changes (CLI-5).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', size_bytes: 4_300_000, chat_id: '261231-calm-river' },
  },
  'chat_move.failed': {
    targetType: 'chat_move',
    details: z.strictObject({ workspace_id: Uuid, failure: z.enum(CHAT_MOVE_FAILURES) }),
    description: 'A workspace could not take the chat that a person sent: its disk is full (no_room), it runs an older version (outdated), the file does not hold what it says (damaged), it could not be started (workspace), or something else (failed) (CLI-5).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', failure: 'no_room' },
  },
  'chat_move.dropped': {
    targetType: 'chat_move',
    details: z.strictObject({ workspace_id: Uuid, arrived_parts: Count, parts: Count }),
    description: 'A person stopped a move before the chat was in the workspace, and what was sent was deleted (CLI-5).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', arrived_parts: 3, parts: 12 },
  },
  'chat_move.out_begun': {
    targetType: 'chat_move',
    details: z.strictObject({ workspace_id: Uuid, chat_id: z.string().max(200) }),
    description: 'A person began to bring a chat of a workspace to their computer (CLI-6). What the chat is called and holds is not written down.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '261231-calm-river' },
  },
  'chat_move.out_taken': {
    targetType: 'chat_move',
    details: z.strictObject({ workspace_id: Uuid, size_bytes: Count, chat_id: z.string().max(200) }),
    description: 'A chat of a workspace is on the computer of the person who asked for it, with its folder and its changes (CLI-6). The one in the workspace stays.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', size_bytes: 4_300_000, chat_id: '261231-calm-river' },
  },
  'chat_move.out_failed': {
    targetType: 'chat_move',
    details: z.strictObject({ workspace_id: Uuid, failure: z.enum(CHAT_MOVE_FAILURES) }),
    description: 'A workspace could not make the file of a chat that a person wanted on their computer (CLI-6): its disk is full (no_room), it runs an older version (outdated), it could not be started (workspace), the chat weighs too much (too_large), Git is in the middle of something in its folder (folder), the chat is gone (no_chat), or something else (failed).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', failure: 'folder' },
  },
  'chat_move.out_dropped': {
    targetType: 'chat_move',
    details: z.strictObject({ workspace_id: Uuid }),
    description: 'A person stopped to bring a chat to their computer, and what was stored of it was deleted (CLI-6).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'publication.published': {
    targetType: 'publication',
    details: z.strictObject({
      workspace_id: Uuid, version: Count, first: z.boolean(), audience: z.enum(PUBLICATION_AUDIENCES), people: Count, visitors_write: z.boolean(), asks_model: z.boolean(), personal_data: z.boolean(), size_bytes: Count, expires_at: z.iso.datetime(),
    }),
    description: 'A person published a version of a creation: its page opens at an address without the workspace (SHW-3), for named people (people), the organisation (org) or everybody with the link (link). personal_data: something in it looked like personal data, and the person said that they had looked at it. What the page is called, its address and its words are not written down.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 3, first: false, audience: 'org', people: 0, visitors_write: false, asks_model: false, personal_data: false, size_bytes: 48_213, expires_at: '2027-04-07T10:00:00.000Z' },
  },
  'publication.changed': {
    targetType: 'publication',
    details: z.strictObject({
      workspace_id: Uuid.nullable(), version: Count, audience: z.enum(PUBLICATION_AUDIENCES), people: Count, visitors_write: z.boolean(), asks_model: z.boolean(), expires_at: z.iso.datetime(), new_address: z.boolean().optional(),
    }),
    description: 'A person changed whom a published page is for, for how long it is out, what its visitors may do, which of its versions is out, or its address. The details say how it is from now on (SHW-3).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 2, audience: 'link', people: 0, visitors_write: true, asks_model: false, expires_at: '2027-04-07T10:00:00.000Z' },
  },
  'publication.ended': {
    targetType: 'publication',
    details: z.strictObject({ workspace_id: Uuid.nullable(), reason: z.enum(['person', 'expired']), versions: Count }),
    description: 'A published page opens nothing any more, because a person unpublished it or its time was over. The copies of its versions and what its visitors wrote were deleted (SHW-3).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', reason: 'person', versions: 3 },
  },
  'publication.rows_written': {
    targetType: 'publication',
    details: z.strictObject({ writes: Count, without_account: z.boolean() }),
    description: 'A visitor changed what is kept with a published page, such as a note. The details say how much, and whether they came without an account; what they wrote is with the page alone (SHW-3).',
    sample: { writes: 1, without_account: false },
  },
  'publication.rules_changed': {
    targetType: 'organization',
    details: z.strictObject({ reach: z.enum(PUBLICATION_REACHES), days: Count, asks_model: z.boolean(), held_back: Count }),
    description: 'An administrator changed how far people may publish their creations, for how many days, and whether a page may ask a model. held_back: pages that were for more people and open to fewer from now on (SHW-3).',
    sample: { reach: 'org', days: 90, asks_model: false, held_back: 2 },
  },
  'computer.shared': {
    targetType: 'computer',
    details: z.strictObject({ system: z.enum(COMPUTER_SYSTEMS), writes: z.boolean(), commands: z.boolean(), until: z.iso.datetime() }),
    description: 'A person let their own chats in the cloud use folders of their computer, until a time (CLI-7). writes: a chat may change files there. commands: a chat may ask for a command, and the person is asked at the computer each time. Which folders they are is known to the computer alone.',
    sample: { system: 'windows', writes: true, commands: false, until: '2027-01-08T17:00:00.000Z' },
  },
  'computer.stopped': {
    targetType: 'computer',
    details: z.strictObject({ reason: z.enum(COMPUTER_ENDS) }),
    description: 'The cloud uses a person\'s computer no more (CLI-7): the person stopped it (person), its time was over (time), the person left or is signed out (left), or the organisation or the operator does not allow it any more (rules).',
    sample: { reason: 'person' },
  },
  'computer.used': {
    targetType: 'computer',
    details: z.strictObject({ workspace_id: Uuid, session_id: z.string().max(200), what: z.enum(['read', 'write', 'run']), came: z.enum(['done', 'no', 'not_known']) }),
    description: 'A chat in the cloud used its person\'s own computer (CLI-7): one entry for each file it wanted to change (write) and each command it asked for (run), and one a day for each chat that looked at files there (read). came: whether it was done, the computer said no, or the line was lost before it said. No name of a file or a command is in it.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', session_id: '270107-quick-otter', what: 'write', came: 'done' },
  },
  'computer.rules_changed': {
    targetType: 'organization',
    details: z.strictObject({ reach: z.enum(COMPUTER_REACHES), sharing: Count }),
    description: 'An administrator changed what chats in the cloud may do with folders of people\'s own computers (CLI-7): nothing (off), read, also change (write), or also ask for commands. sharing: the computers that let the cloud use a folder at that moment.',
    sample: { reach: 'write', sharing: 4 },
  },
  'workspace.tunnel_opened': {
    targetType: 'workspace',
    details: z.strictObject({ kind: z.enum(['ssh', 'port']), port: z.number().int().min(1024).max(65_535).nullable(), is_own: z.boolean(), connection_id: Uuid }),
    description: 'A person, or a token, reached a workspace from their own computer (CLI-4): one entry for each SSH connection, and one for each port that they brought to their computer, however many connections go through it. is_own: with an SSH key of their own and not one that the nexgile program made. connection_id: the same number stands in the logs. What was typed and what went through is not written down.',
    sample: { kind: 'ssh', port: null, is_own: false, connection_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'workspace.tunnel_rules_changed': {
    targetType: 'organization',
    details: z.strictObject({ is_on: z.boolean(), takes_own: z.boolean() }),
    description: 'An administrator changed whether people may reach workspaces with SSH from their own computers, and whether with SSH keys of their own (takes_own) (CLI-4).',
    sample: { is_on: true, takes_own: false },
  },
  'preview.created': {
    targetType: 'preview',
    details: z.strictObject({ workspace_id: Uuid, port: z.number().int().min(1024).max(65_535), audience: z.enum(PREVIEW_AUDIENCES), names_visitors: z.boolean(), days: Count }),
    description: 'A person gave an app that runs in a workspace an address, for the people of the workspace (workspace), for named people (people), for the whole organisation (org), or for everybody with its password (public), for so many days (SHW-1, SHW-2).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', port: 3000, audience: 'org', names_visitors: false, days: 7 },
  },
  'preview.opened': {
    targetType: 'preview',
    details: z.strictObject({ workspace_id: Uuid }),
    description: 'A person came in at the address of a preview in a browser. What they do in the app is not written down.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'preview.changed': {
    targetType: 'preview',
    details: z.strictObject({ workspace_id: Uuid, audience: z.enum(PREVIEW_AUDIENCES), people: Count, names_visitors: z.boolean(), in_pull_request: z.boolean(), expires_at: z.iso.datetime(), new_password: z.boolean().optional() }),
    description: 'A person changed who opens the address of a preview, for how long it works, whether the app learns the names of its visitors, or whether the address stands in the pull request. The details say how it is now; people: how many it names (SHW-2).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', audience: 'people', people: 2, names_visitors: false, in_pull_request: true, expires_at: '2027-01-07T10:00:00.000Z' },
  },
  'preview.unlocked': {
    targetType: 'preview',
    details: z.strictObject({ workspace_id: Uuid }),
    description: 'Somebody without an account came in at the address of a preview with its password (SHW-2). Wrong passwords are counted and not written down.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'preview.commented': {
    targetType: 'preview',
    details: z.strictObject({ workspace_id: Uuid, comment_id: Uuid.optional(), with_picture: z.boolean() }),
    description: 'A visitor of a preview sent a comment to the chat that the app belongs to. Its words are in the chat alone (SHW-2).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', comment_id: '5f0c8d3e-6a41-4b7e-9a55-2f4f0c1e7b9d', with_picture: true },
  },
  'preview.rules_changed': {
    targetType: 'organization',
    details: z.strictObject({ owners: z.enum(PREVIEW_REACHES), editors: z.enum(PREVIEW_REACHES), days: Count, ended: Count }),
    description: 'An administrator changed how far the owners and the editors of workspaces may share an app, and for how many days. ended: addresses that went further and ended with it (SHW-2).',
    sample: { owners: 'org', editors: 'workspace', days: 7, ended: 3 },
  },
  'preview.ended': {
    targetType: 'preview',
    details: z.strictObject({ workspace_id: Uuid, reason: z.enum(PREVIEW_END_REASONS), kind: z.literal('web_editor').optional() }),
    description: 'The address of a preview, or of a person\'s own editor (kind web_editor), ended: by a person (person), or by itself: its time was over (expired), its chat (chat_deleted) or its workspace (workspace_deleted) was deleted, who made it may no longer change the workspace (creator_left), or the rules of the organisation do not allow it any more (rules).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', reason: 'person' },
  },
  // SHW-4: one chat, shared with people of the organisation (cowork/shares). Never what the chat says, nor what it is called.
  'shared_chat.given': {
    targetType: 'shared_chat',
    details: SharedChatGiven,
    description: 'A person who works in a workspace shared one chat of it with a person, a group of the organisation or a group of its directory (to, to_id), for reading or for writing, until a day or without an end (SHW-4).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '261231-bright-harbor', to: 'person', to_id: '01a2273d-97a2-7000-9e62-918f72541c91', can: 'read', until: '2027-01-13T22:59:59.000Z' },
  },
  'shared_chat.changed': {
    targetType: 'shared_chat',
    details: SharedChatGiven,
    description: 'A person changed what somebody with whom a chat is shared may do there, or until when. The details say how it is now.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '261231-bright-harbor', to: 'group', to_id: '01a2273d-97a2-7000-9e62-918f72541c91', can: 'write', until: null },
  },
  'shared_chat.taken': {
    targetType: 'shared_chat',
    details: z.strictObject({ workspace_id: Uuid, chat_id: SharedChatOf, to: SharedChatToKind, to_id: Uuid }),
    description: 'A person ended the sharing of a chat with one person or group. Whoever had its page open lost it within seconds.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '261231-bright-harbor', to: 'person', to_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'shared_chat.ended': {
    targetType: 'shared_chat',
    details: z.strictObject({ workspace_id: Uuid, chat_id: SharedChatOf, reason: z.enum(['person', 'nobody_left', 'rules', 'chat_deleted']) }),
    description: 'A chat is not shared any more, and its copy was deleted: a person ended it (person), nobody was left with whom it was shared, because their day came, they left, or whoever shared it may not work in the workspace any more (nobody_left), the organisation does not allow it any more (rules), or the chat was deleted (chat_deleted).',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '261231-bright-harbor', reason: 'person' },
  },
  'shared_chat.hidden': {
    targetType: 'shared_chat',
    details: z.strictObject({ workspace_id: Uuid, chat_id: SharedChatOf, steps: Count, shown: Count, files: z.boolean(), from_later: z.boolean() }),
    description: 'A person changed what is left out of a shared chat: so many messages and steps, what was written into files (files), and everything up to a message (from_later). shown: steps that may hold personal data and that they let through after looking at them.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '261231-bright-harbor', steps: 1, shown: 0, files: false, from_later: false },
  },
  'shared_chat.opened': {
    targetType: 'shared_chat',
    details: z.strictObject({ workspace_id: Uuid, chat_id: SharedChatOf }),
    description: 'A person with whom a chat is shared opened its page. While they keep it open nothing more is written down.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '261231-bright-harbor' },
  },
  'shared_chat.said': {
    targetType: 'shared_chat',
    details: z.strictObject({ workspace_id: Uuid, chat_id: SharedChatOf, message_id: Uuid, length: Count }),
    description: 'A person with whom a chat is shared for writing sent a message to it, of so many signs. Its words are in the chat alone.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '261231-bright-harbor', message_id: '01a2273d-97a2-7000-9e62-918f72541c92', length: 48 },
  },
  'shared_chat.answered': {
    targetType: 'shared_chat',
    details: z.strictObject({ workspace_id: Uuid, chat_id: SharedChatOf, with: z.enum(['words', 'choice']) }),
    description: 'A person with whom a chat is shared for writing answered the question that its agent asked, in their own words or with a choice that it offered.',
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '261231-bright-harbor', with: 'choice' },
  },
  'shared_chat.rules_changed': {
    targetType: 'organization',
    details: z.strictObject({ from: SharedChatRule, to: SharedChatRule, ended: Count }),
    description: 'An administrator changed how far the people of the organisation may share a chat: not at all, for reading, or for writing too. ended: chats that were shared and are not any more.',
    sample: { from: 'write', to: 'nobody', ended: 3 },
  },
  // SHW-6: a person's own editor in the browser (web-editor/handlers.ts)
  'web_editor.opened': {
    targetType: 'workspace',
    details: z.strictObject({}),
    description: 'A person opened their own editor in this workspace in a browser: they got a way in for one minute. What they do there is not written down; what they change shows in the files and in Git.',
    sample: {},
  },
  'web_editor.closed': {
    targetType: 'workspace',
    details: z.strictObject({}),
    description: 'A person closed their own editor in this workspace, for every window of theirs. An editor that nobody looks at ends by itself after a while, without a row here.',
    sample: {},
  },
  'web_editor.settings_forgotten': {
    targetType: 'user',
    details: z.strictObject({}),
    description: 'A person had what the platform kept of their editor deleted: their settings files and the names of their extensions.',
    sample: {},
  },
  'workspace.volume_deleted': {
    targetType: 'workspace',
    // Field names avoid "secret" and "key", which the audit writer would replace with [REDACTED].
    details: z.strictObject({ stored_values_deleted: Count, protector_versions_deleted: Count }),
    description: "A deleted workspace's volume, own secrets (stored_values_deleted) and protector keys were deleted after the retention time.",
    sample: { stored_values_deleted: 1, protector_versions_deleted: 1 },
  },
  // MCH-3: environments that are built ahead (environments/service.ts, advance.ts). No row holds what a description says or what a build printed
  'environment.created': {
    targetType: 'environment',
    details: z.strictObject({ repositories: z.array(Uuid).max(5), described_by: z.enum(['repository', 'organisation']), resource_class: ResourceClass }),
    description: 'An environment that is built ahead was added: from which repositories, and whether they describe it or the organisation does.',
    sample: { repositories: ['01a2273d-97a2-7000-9e62-918f72541c91'], described_by: 'repository', resource_class: 'medium' },
  },
  'environment.updated': {
    targetType: 'environment',
    details: z.strictObject({ fields: z.array(z.enum(['name', 'description', 'resource_class', 'time_zone'])).max(4) }),
    description: 'An environment was changed (which of its fields; never what the description says).',
    sample: { fields: ['resource_class'] },
  },
  'environment.deleted': {
    targetType: 'environment',
    details: z.strictObject({ builds: Count }),
    description: 'An environment was deleted, with how many builds it had. Workspaces that began with one of them go on.',
    sample: { builds: 14 },
  },
  'environment.build_started': {
    targetType: 'environment',
    details: z.strictObject({ number: Count, cause: z.enum(ENVIRONMENT_BUILD_CAUSES) }),
    description: 'A build of an environment was asked for, by a person (`person`), or by Nexgile in the night, after a change on the default branch, or again after an address did not answer.',
    sample: { number: 14, cause: 'nightly' },
  },
  'environment.build_stopped': {
    targetType: 'environment',
    details: z.strictObject({ number: Count, state: z.enum(ENVIRONMENT_BUILD_STATES) }),
    description: 'Somebody asked for the end of a build. `state`: what it was doing.',
    sample: { number: 14, state: 'building' },
  },
  'environment.version_pinned': {
    targetType: 'environment',
    details: z.strictObject({ number: Count, before: Count.optional() }),
    description: 'Somebody chose the build that new workspaces start from, until the pin is taken out. `before`: the one that was pinned until then.',
    sample: { number: 13 },
  },
  'environment.version_unpinned': {
    targetType: 'environment',
    details: z.strictObject({ number: Count }),
    description: 'Somebody took the pin out: new workspaces start from the newest good build again.',
    sample: { number: 13 },
  },
  'environment.build_ended': {
    targetType: 'environment',
    details: z.strictObject({ number: Count, cause: z.enum(ENVIRONMENT_BUILD_CAUSES), state: z.enum(['good', 'failed', 'stopped']), seconds: Count, attempts: Count, reason: z.enum(ENVIRONMENT_BUILD_FAILURES).optional(), bytes: Bytes.optional() }),
    description: 'A build of an environment is over: how, after how many seconds and on how many machines, how large its disk is, and for a failed one the code of the reason.',
    sample: { number: 14, cause: 'nightly', state: 'good', seconds: 412, attempts: 1, bytes: 1_814_000_000 },
  },
  // MCH-4: "Write it for me" (environments/propose). No row holds a text of the repository, of the model or of a build
  'environment.proposal_started': {
    targetType: 'environment_proposal',
    details: z.strictObject({ repository: Uuid, resource_class: ResourceClass }),
    description: 'Somebody asked an agent to describe the environment of a repository: which one, and on how large a machine it is tried.',
    sample: { repository: '01a2273d-97a2-7000-9e62-918f72541c91', resource_class: 'medium' },
  },
  'environment.proposal_stopped': {
    targetType: 'environment_proposal',
    details: z.strictObject({ state: z.enum(ENVIRONMENT_PROPOSAL_STATES) }),
    description: 'Somebody asked for the end of it. `state`: what it was doing.',
    sample: { state: 'writing' },
  },
  'environment.proposal_ended': {
    targetType: 'environment_proposal',
    details: z.strictObject({
      state: z.enum(['proposed', 'failed', 'stopped']), tries: Count, questions: Count, usd: z.number().min(0), seconds: Count, reason: z.enum(ENVIRONMENT_PROPOSAL_FAILURES).optional(), pull_request: Count.optional(),
    }),
    description: 'The agent opened a pull request with a description that went well (`proposed`), or gave up: after how many builds and questions, what the model cost in US dollars, and for a failed one the code of the reason.',
    sample: { state: 'proposed', tries: 2, questions: 2, usd: 0.0214, seconds: 640, pull_request: 41 },
  },
  'environment.proposal_deleted': {
    targetType: 'environment_proposal',
    details: z.strictObject({ state: z.enum(ENVIRONMENT_PROPOSAL_STATES), pull_request: Count.optional() }),
    description: 'Somebody took a proposal that was over off the page. Its pull request stays.',
    sample: { state: 'failed' },
  },
  // MCH-9: the machines that an organisation connects itself (modules/own-machines)
  'machine.key_made': {
    targetType: 'machine_key',
    details: z.strictObject({ machine_id: Uuid.nullable() }),
    description: 'MCH-9: somebody made a key that pairs one machine, within an hour. The key is not recorded. `machine_id`: the machine that it pairs again.',
    sample: { machine_id: null },
  },
  'machine.key_withdrawn': {
    targetType: 'machine_key',
    details: z.strictObject({}),
    description: 'MCH-9: a key that no machine had used was withdrawn.',
    sample: {},
  },
  'machine.pair_refused': {
    targetType: 'machine_key',
    details: z.strictObject({ reason: z.enum(['used', 'withdrawn', 'expired', 'maker_gone']) }),
    description: "MCH-9: somebody tried to pair a machine with a key of the organisation that does not work any more: it was `used`, `withdrawn`, its hour was over (`expired`), or whoever made it left the organisation or may not look after its machines any more (`maker_gone`). A key that never was one belongs to no organisation and is only logged.",
    sample: { reason: 'used' },
  },
  'machine.paired': {
    targetType: 'machine',
    details: z.strictObject({ version: z.string().max(20), system: z.enum(MACHINE_SYSTEMS), again: z.boolean(), pairing_id: Uuid }),
    description: "MCH-9: a machine used the key `pairing_id`, and takes workspaces of the organisation from now on. `again`: a machine that was paired before got a new certificate, and the ones before are refused since.",
    sample: { version: '1.0.0', system: 'linux', again: false, pairing_id: '01a2273d-97a2-7000-9e62-918f72541c81' },
  },
  'machine.updated': {
    targetType: 'machine',
    details: z.strictObject({ fields: z.array(z.enum(['name', 'paused', 'trusted_only', 'pool'])).max(4), paused: z.boolean().optional(), trusted_only: z.boolean().optional(), pool_id: Uuid.nullable().optional() }),
    description: 'MCH-9: a machine was renamed (never which name), paused or not any more, is for trusted people only or not any more, or came into another pool (MCH-10; null: into none).',
    sample: { fields: ['paused'], paused: true },
  },
  'machine.person_added': {
    targetType: 'machine',
    details: z.strictObject({ user_id: Uuid }),
    description: 'MCH-9: a person may have workspaces on a machine that is for trusted people only.',
    sample: { user_id: '01a2273d-97a2-7000-9e62-918f72541c81' },
  },
  'machine.person_removed': {
    targetType: 'machine',
    details: z.strictObject({ user_id: Uuid }),
    description: 'MCH-9: a person may have no new workspaces any more on a machine that is for trusted people only.',
    sample: { user_id: '01a2273d-97a2-7000-9e62-918f72541c81' },
  },
  'machine.empty_planned': {
    targetType: 'machine',
    details: z.strictObject({ workspaces: Count, minutes: Count }),
    description: 'MCH-11: somebody lets everything on a machine stop in so many `minutes`, and whoever works there was told. `workspaces`: how many run now. Then follows `machine.emptied`, or `machine.updated` by whoever called it off.',
    sample: { workspaces: 3, minutes: 10 },
  },
  'machine.emptied': {
    targetType: 'machine',
    details: z.strictObject({ workspaces: Count }),
    description: 'MCH-10: somebody stopped everything on a machine, or the time that they gave was over (then by the system). Nothing starts there until its pause ends. `workspaces`: how many ran, each with a row `workspace.stopped` of its own.',
    sample: { workspaces: 3 },
  },
  'machine_pool.created': {
    targetType: 'machine_pool',
    details: MachinePoolRule,
    description: 'MCH-10: a pool of machines was made, with its rule: who it is for (`asked`: whoever chooses it; `listed`: so many repositories and people; `all`), whether their workspaces run only there, and what happens when it is full. Never its name.',
    sample: { used_by: 'listed', only_here: true, when_full: 'wait', repositories: 2, people: 0 },
  },
  'machine_pool.updated': {
    targetType: 'machine_pool',
    details: MachinePoolRule.extend({ fields: z.array(z.enum(['name', 'used_by', 'repositories', 'people', 'only_here', 'when_full'])).min(1).max(6) }),
    description: 'MCH-10: a pool of machines was changed: which of its fields, and its rule since then.',
    sample: { fields: ['when_full'], used_by: 'listed', only_here: false, when_full: 'cloud', repositories: 2, people: 0 },
  },
  'machine_pool.removed': {
    targetType: 'machine_pool',
    details: z.strictObject({ machines: Count, waiting: Count }),
    description: 'MCH-10: a pool was removed, and its rule holds no longer. Its machines stay, in no pool. `waiting`: how many workspaces waited for one of them.',
    sample: { machines: 2, waiting: 0 },
  },
  'machine.removed': {
    targetType: 'machine',
    details: z.strictObject({ workspaces: Count }),
    description: 'MCH-9: a machine was removed. Its program is refused from then on. `workspaces`: how many lie on it, and say since then that their machine is gone.',
    sample: { workspaces: 2 },
  },
  'machine.refused': {
    targetType: 'machine',
    details: z.strictObject({ reason: z.enum(REFUSALS) }),
    description: "MCH-9: a program that named a certificate of this machine was refused: it did not have the key (`signature_invalid`), the certificate had ended (`certificate_ended`) or belongs to a removed machine (`machine_removed`), or another program with the same certificate is connected (`another_copy`). The same within an hour is one row.",
    sample: { reason: 'another_copy' },
  },
  'machine.certificate_renewed': {
    targetType: 'machine',
    details: z.strictObject({ certificate_id: Uuid }),
    description: 'MCH-9: a connected machine got a certificate for a new key of its own. The one before it ends when the new one is used.',
    sample: { certificate_id: '01a2273d-97a2-7000-9e62-918f72541c81' },
  },
  'machine.program_changed': {
    targetType: 'machine',
    details: z.strictObject({ from: z.string().max(20), to: z.string().max(20) }),
    description: 'MCH-9: another version of the program runs on a machine.',
    sample: { from: '1.0.0', to: '1.1.0' },
  },
  'machine.update_failed': {
    targetType: 'machine',
    details: z.strictObject({ version: z.string().max(20), stays: z.string().max(20), reason: z.enum(['signature', 'did_not_start']) }),
    description: 'MCH-9: a machine did not take a new version of the program: it is not signed by us or is another file than was signed (`signature`), or it did not start and the machine went back by itself (`did_not_start`). `stays`: the version that works there.',
    sample: { version: '1.1.0', stays: '1.0.0', reason: 'did_not_start' },
  },
  // MCH-1: the machines of threads. The target is the workspace; `machine_id` is the machine, which has rows of its own for its starts, stops and failures.
  'thread_machine.started': {
    targetType: 'workspace',
    details: z.strictObject({ machine_id: Uuid, resource_class: ResourceClass, is_new: z.boolean() }),
    description: "Someone asked for a machine for a thread of the workspace: a new one with a copy of the workspace's disk, or the one that the thread has. It starts when there is room for it.",
    sample: { machine_id: '01a2273d-97a2-7000-9e62-918f72541c84', resource_class: 'medium', is_new: true },
  },
  'thread_machine.stopped': {
    targetType: 'workspace',
    details: z.strictObject({ machine_id: Uuid, reason: WorkspaceReason }),
    description: "The machine of a thread was told to stop, or left the line. Its disk stays.",
    sample: { machine_id: '01a2273d-97a2-7000-9e62-918f72541c84', reason: 'api_stop' },
  },
  'thread_machine.kept': {
    targetType: 'workspace',
    details: z.strictObject({ machine_id: Uuid, is_kept: z.boolean() }),
    description: 'Someone keeps the machine of a thread, and its disk, longer after the thread is over, or does not any more.',
    sample: { machine_id: '01a2273d-97a2-7000-9e62-918f72541c84', is_kept: true },
  },
  'thread_machine.ended': {
    targetType: 'workspace',
    details: z.strictObject({ machine_id: Uuid }),
    description: 'A thread is over: its machine stops, and is deleted with its disk some hours later.',
    sample: { machine_id: '01a2273d-97a2-7000-9e62-918f72541c84' },
  },
  'thread_machine.deleted': {
    targetType: 'workspace',
    details: z.strictObject({ machine_id: Uuid }),
    description: 'The machine of a thread is deleted with its disk: by a person, by its time, or with its workspace.',
    sample: { machine_id: '01a2273d-97a2-7000-9e62-918f72541c84' },
  },
  'workspace.access_granted': {
    targetType: 'workspace',
    details: z.strictObject({ user_id: Uuid, role: z.enum(['editor', 'viewer']), previous_role: z.enum(['editor', 'viewer']).optional() }),
    description: 'The owner added a member to a workspace as editor or viewer, or changed their role.',
    sample: { user_id: '01a2273d-97a2-7000-9e62-918f72541c81', role: 'editor' },
  },
  'workspace.access_revoked': {
    targetType: 'workspace',
    details: z.strictObject({ user_id: Uuid, role: z.enum(['editor', 'viewer']), reason: z.enum(['removed_by_owner', 'left_organization']) }),
    description: "A member's workspace access was removed, by the owner or because they left the organisation.",
    sample: { user_id: '01a2273d-97a2-7000-9e62-918f72541c81', role: 'viewer', reason: 'removed_by_owner' },
  },
  'workspace.access_held': {
    targetType: 'workspace',
    details: z.strictObject({ user_id: Uuid, role: z.enum(['owner', 'editor', 'viewer']), reason: z.enum(REPOSITORY_RIGHTS_PROBLEMS) }),
    description: 'A workspace was closed for one of its people, because they may not read one of its repositories at the Git host (`no_access`), or because nobody can say so: they linked no account there (`not_linked`), it works no more (`ended`, `sso`), nobody can sign in there from here (`no_sign_in`), or the host did not answer for an hour (`away`). It stays open for the others (CTL-5).',
    sample: { user_id: '01a2273d-97a2-7000-9e62-918f72541c81', role: 'editor', reason: 'no_access' },
  },
  'workspace.access_given_back': {
    targetType: 'workspace',
    details: z.strictObject({ user_id: Uuid, role: z.enum(['owner', 'editor', 'viewer']) }),
    description: 'A workspace that was closed for one of its people is open for them again: they may read all of its repositories, an owner allowed them the others, or the organisation goes by its list (CTL-5).',
    sample: { user_id: '01a2273d-97a2-7000-9e62-918f72541c81', role: 'editor' },
  },
  'workspace.repositories_allowed': {
    targetType: 'workspace',
    details: z.strictObject({ user_id: Uuid, added: z.array(Uuid).max(200), removed: z.array(Uuid).max(200) }),
    description: 'An owner of the organisation allowed a person repositories of a workspace that they may not read at the Git host (`added`), or took that back (`removed`) (CTL-5).',
    sample: { user_id: '01a2273d-97a2-7000-9e62-918f72541c81', added: ['01a2273d-97a2-7000-9e62-918f72541c84'], removed: [] },
  },
  'workspace.transferred': {
    targetType: 'workspace',
    details: z.strictObject({ from_user_id: Uuid, to_user_id: Uuid }),
    description: 'An admin gave a workspace whose owner left the organisation to a new owner.',
    sample: { from_user_id: '01a2273d-97a2-7000-9e62-918f72541c81', to_user_id: '01a2273d-97a2-7000-9e62-918f72541c82' },
  },
  'workspace.owner_changed': {
    targetType: 'workspace',
    details: z.strictObject({ from_user_id: Uuid, to_user_id: Uuid, spec_project_id: Uuid.optional() }),
    description: "A project agent's workspace got the spec project's new owner (SAG-01), or the workspace of Studio's assistant another owner of the organisation (STU-3, without `spec_project_id`); its runner is stopped first.",
    sample: { from_user_id: '01a2273d-97a2-7000-9e62-918f72541c81', to_user_id: '01a2273d-97a2-7000-9e62-918f72541c82', spec_project_id: '01a2273d-97a2-7000-9e62-918f72541c83' },
  },
  'workspace.repositories_changed': {
    targetType: 'workspace',
    details: z.strictObject({ spec_project_id: Uuid, added: z.array(Uuid).max(200), removed: z.array(Uuid).max(200), repositories: Count, on_demand: Count.optional() }),
    description: "A project agent's workspace took its spec project's connected repositories (SAG-01): the ones added and removed, how many it has now, and how many of them it opens on demand (RPO-5.1).",
    sample: { spec_project_id: '01a2273d-97a2-7000-9e62-918f72541c83', added: ['01a2273d-97a2-7000-9e62-918f72541c84'], removed: [], repositories: 12, on_demand: 7 },
  },
  // PLT-08: a person's browser connected to a workspace's runner through the gateway (written once the runner
  // accepted the handshake). The disconnect is an activity row only (`workspace.disconnected`), not audited.
  'workspace.connected': {
    targetType: 'workspace',
    details: z.strictObject({ connection_id: z.string().max(64).regex(/^[A-Za-z0-9-]{1,64}$/), runner_instance_id: Uuid, role: z.enum(['owner', 'editor', 'viewer']) }),
    description: "A person's browser connected to the workspace's runner through the gateway, with their workspace role.",
    sample: { connection_id: '01a2273d-97a2-7000-9e62-918f72541c85', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', role: 'editor' },
  },
  // AUT-1: what starts the scheduled tasks of a workspace from outside (src/cowork/task-starts). Never the address, a
  // secret for signatures or anything of a message.
  'workspace.task_address_made': {
    targetType: 'workspace',
    details: z.strictObject({ task_id: CoworkTaskId, replaced: z.boolean() }),
    description: 'An address was made for a scheduled task: whoever has it can start the task. `replaced`: the one before ended at that moment. What it starts has the rights of the person who made it.',
    sample: { task_id: 'k3xw9a', replaced: true },
  },
  'workspace.task_address_changed': {
    targetType: 'workspace',
    details: z.strictObject({ task_id: CoworkTaskId, changed: z.array(z.enum(['fields', 'id_from', 'signature'])).max(3), signed: z.boolean() }),
    description: 'Something about the address of a scheduled task was changed: the fields a run gets, where the id of a message stands, or its signature. `signed`: it takes signed messages only now.',
    sample: { task_id: 'k3xw9a', changed: ['signature'], signed: true },
  },
  'workspace.task_address_removed': {
    targetType: 'workspace',
    details: z.strictObject({ task_id: CoworkTaskId }),
    description: 'The address of a scheduled task was removed: it starts nothing any more.',
    sample: { task_id: 'k3xw9a' },
  },
  // AUT-2: never what a trigger's filters say, which can hold words of a ticket or a name
  'workspace.task_trigger_added': {
    targetType: 'workspace',
    details: z.strictObject({ task_id: CoworkTaskId, trigger_id: Uuid, type: TaskTriggerName, source_id: Uuid }),
    description: 'A scheduled task got a trigger: something that happens in a project of Specs, in a repository, in a tracker or with an alarm starts it. `source_id`: that project, repository or tracker. It hears and starts with the rights of the person who added it.',
    sample: { task_id: 'k3xw9a', trigger_id: '01a2273d-97a2-7000-9e62-918f72541c85', type: 'ticket_labeled', source_id: '01a2273d-97a2-7000-9e62-918f72541c86' },
  },
  'workspace.task_trigger_changed': {
    targetType: 'workspace',
    details: z.strictObject({ task_id: CoworkTaskId, trigger_id: Uuid, type: TaskTriggerName, changed: z.array(z.enum(['trigger', 'enabled', 'made_by'])).min(1).max(3), enabled: z.boolean() }),
    description: 'A trigger of a scheduled task was changed, switched on or off, or saved by somebody else (`made_by`), whose rights count from then on.',
    sample: { task_id: 'k3xw9a', trigger_id: '01a2273d-97a2-7000-9e62-918f72541c85', type: 'ticket_labeled', changed: ['trigger'], enabled: true },
  },
  'workspace.task_trigger_removed': {
    targetType: 'workspace',
    details: z.strictObject({ task_id: CoworkTaskId, trigger_id: Uuid, type: TaskTriggerName }),
    description: 'A trigger of a scheduled task was removed: it starts nothing any more.',
    sample: { task_id: 'k3xw9a', trigger_id: '01a2273d-97a2-7000-9e62-918f72541c85', type: 'ticket_labeled' },
  },
  // AUT-4: never the sentence, the name of the script or a word of a message
  'workspace.task_check_added': {
    targetType: 'workspace',
    details: z.strictObject(TaskCheckDetails),
    description: 'A scheduled task looks from now on at what comes in before it starts a run: a small model answers a sentence, or a script of the workspace says so. `not_sure`, `failed`: what becomes of a message then; `network`: the script may reach the network.',
    sample: { task_id: 'k3xw9a', kind: 'sentence', not_sure: 'ask', failed: 'ask' },
  },
  'workspace.task_check_changed': {
    targetType: 'workspace',
    details: z.strictObject({ ...TaskCheckDetails, changed: z.array(z.enum(['kind', 'sentence', 'model', 'month_usd', 'script', 'network', 'not_sure', 'failed'])).min(1).max(8) }),
    description: 'What a scheduled task asks before it starts a run was changed.',
    sample: { task_id: 'k3xw9a', kind: 'sentence', not_sure: 'run', failed: 'ask', changed: ['not_sure'] },
  },
  'workspace.task_check_removed': {
    targetType: 'workspace',
    details: z.strictObject({ task_id: CoworkTaskId, kind: z.enum(TASK_CHECK_KINDS) }),
    description: 'A scheduled task asks nothing any more before it starts a run: everything that comes in starts one.',
    sample: { task_id: 'k3xw9a', kind: 'sentence' },
  },
  'workspace.task_question_answered': {
    targetType: 'workspace',
    details: z.strictObject({ task_id: CoworkTaskId, message_id: Uuid, number: z.int().min(1).optional(), run: z.boolean() }),
    description: 'A person said whether a message starts a run of a scheduled task (`run`), because its check was not sure or failed. The run has their rights.',
    sample: { task_id: 'k3xw9a', message_id: '01a2273d-97a2-7000-9e62-918f72541c85', number: 41, run: true },
  },
  'workspace.task_started': {
    targetType: 'workspace',
    details: z.strictObject({
      task_id: CoworkTaskId,
      message_id: Uuid,
      number: z.int().min(1),
      for_user_id: Uuid.optional(),
      again_of: z.int().min(1).optional(),
      trigger_id: Uuid.optional(),
      trigger: TaskTriggerName.optional(),
      check: z.enum(TASK_CHECK_ANSWERS).optional(),
      thread_id: z.string().max(200).optional(),
      session_id: z.string().max(200).optional(),
    }),
    description: 'A message to the address of a scheduled task, or one of its triggers (`trigger`), started it. `for_user_id`: the person whose rights the run has; `number`: the message at this task; `check`: what the check of the task said of it.',
    sample: { task_id: 'k3xw9a', message_id: '01a2273d-97a2-7000-9e62-918f72541c85', number: 41, for_user_id: '01a2273d-97a2-7000-9e62-918f72541c84', thread_id: 'th_4mz2' },
  },
  'workspace.task_started_again': {
    targetType: 'workspace',
    details: z.strictObject({ task_id: CoworkTaskId, message_id: Uuid, number: z.int().min(1), again_of: z.int().min(1) }),
    description: 'A person had a scheduled task start again from a message that came before (`again_of`). The run has their rights.',
    sample: { task_id: 'k3xw9a', message_id: '01a2273d-97a2-7000-9e62-918f72541c85', number: 42, again_of: 41 },
  },
  // MCH-5, from runner events (src/containers): what a person did in the settings of a project
  'workspace.containers_changed': {
    targetType: 'workspace',
    details: z.strictObject({
      runner_event_id: Uuid,
      runner_instance_id: Uuid,
      change: z.enum(['docker_on', 'docker_off', 'docker_reset', 'packages_added', 'packages_removed', 'packages_reset']),
      packages: z.array(z.string().max(200)).max(30).optional(),
      count: z.int().min(1).optional(),
    }),
    description: 'A person turned Docker on or off in a workspace, deleted its images, containers and volumes (`docker_reset`), or added or removed system packages (`packages`: the first 30, `count`: all). What a command installs with `apt-get` is not here.',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c83', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', change: 'packages_added', packages: ['libvips42', 'postgresql-client'], count: 2 },
  },
  // MCH-6, from runner events (src/containers)
  'workspace.side_service_changed': {
    targetType: 'workspace',
    details: z.strictObject({
      runner_event_id: Uuid,
      runner_instance_id: Uuid,
      service: z.enum(['postgres', 'mysql', 'redis']),
      change: z.enum(['on', 'off', 'changed', 'emptied']),
      version: z.string().max(20),
    }),
    description: 'A person turned a database beside a workspace on or off, changed its version, port, file or variables, or deleted what is in it (`emptied`). What commands write into it is not here.',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c83', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', service: 'postgres', change: 'on', version: '16' },
  },
  // LST-3, from runner events (src/cowork/refused-work.ts)
  'workspace.work_refused': {
    targetType: 'workspace',
    details: z.strictObject({
      runner_event_id: Uuid,
      runner_instance_id: Uuid,
      by: z.enum(['right', 'rules']),
      what: z.enum([...ACTS_THAT_NEED_A_RIGHT, ...RULES_THAT_REFUSE]),
      host: z.string().max(253).optional(),
      typed: z.literal(true).optional(),
      session_id: z.string().max(200).optional(),
    }),
    description:
      'An agent, a terminal (`typed`) or a schedule in a workspace was kept from something, by a right that the person does not have (`by`: `right`) or by a set of rules (`rules`). `what`: the right or the rule; `host`: the address that a rule for the network did not allow. The actor is whoever it worked for. The same thing stands here once an hour for a chat, and at most 20 things of a chat in an hour; what a command or a message said is not here.',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c83', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', by: 'rules', what: 'network', host: 'files.example.test', session_id: '261230-calm-river' },
  },
  // AUT-5: the limits of a scheduled task, from runner events (src/cowork/task-starts/limit-notices.ts). `null`: no limit.
  'workspace.task_limits_changed': {
    targetType: 'workspace',
    details: z.strictObject({
      runner_event_id: Uuid,
      runner_instance_id: Uuid,
      task_id: CoworkTaskId,
      change: z.enum(['set', 'raised', 'raise_ended']),
      run_usd: z.number().min(0).nullable(),
      runs_per_hour: z.int().min(0).nullable(),
      runs_per_day: z.int().min(0).nullable(),
      month_usd: z.number().min(0).nullable(),
      at_once: z.int().min(0).nullable(),
      off_after: z.int().min(1).nullable(),
      when_full: z.enum(['skip', 'wait']),
    }),
    description: 'A person changed what a scheduled task may use at most (`set`), raised it until midnight (`raised`) or ended that (`raise_ended`). The limits that hold from then on; empty: no limit.',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c83', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', task_id: 'k3xw9a', change: 'raised', run_usd: 2, runs_per_hour: 12, runs_per_day: 40, month_usd: 90, at_once: 2, off_after: 100, when_full: 'skip' },
  },
  // AUT-7: the goal of a workstream, from runner events (src/cowork/workstream-goals.ts)
  'workspace.workstream_goal_changed': {
    targetType: 'workspace',
    details: z.strictObject({
      runner_event_id: Uuid,
      runner_instance_id: Uuid,
      project_id: z.string().min(1).max(100),
      goal_id: z.string().min(1).max(100),
      change: z.enum(['set', 'changed', 'paused', 'resumed', 'ended', 'counted', 'round']),
      measure: z.enum(['command', 'check', 'source', 'map']),
      target: z.number(),
      weekly_usd: z.number().min(0),
    }),
    description: 'A person set the goal of a workstream, changed it, paused, resumed or ended it, let its values count from now on after what measures them was changed (`counted`), or had it measured at once (`round`). How it is measured, its target and what it may cost in a week.',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c83', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', project_id: 'proj_ab12', goal_id: 'goal_ab12cd34ef56', change: 'set', measure: 'command', target: 60, weekly_usd: 20 },
  },
  // WIS-6: a look back at a chat, from runner events (src/cowork/look-back.ts)
  'workspace.look_back_changed': {
    targetType: 'workspace',
    details: z.strictObject({
      runner_event_id: Uuid,
      runner_instance_id: Uuid,
      change: z.enum(['taken', 'declined', 'undone', 'on_for_all', 'off_for_all']),
      target: z.enum(['workstream', 'folder', 'memory', 'skill', 'rule', 'service', 'packages', 'ask']).nullable(),
      session_id: z.string().min(1).max(200).nullable(),
    }),
    description: 'A person took a proposal of the look back at a chat over (`taken`), said no to it (`declined`) or took it back (`undone`), or turned the look back at every chat of the workspace on or off. Where the proposal went to and which chat it came from, never its words.',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c83', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', change: 'taken', target: 'workstream', session_id: '261231-quick-otter' },
  },
  'workspace.task_switched_off': {
    targetType: 'workspace',
    details: z.strictObject({ runner_event_id: Uuid, runner_instance_id: Uuid, task_id: CoworkTaskId, why: z.enum(['skipped', 'failed']), count: z.int().min(1), limit: z.enum(TASK_LIMITED_BY).optional() }),
    description: 'A scheduled task switched itself off, because so many starts in a row (`count`) were skipped by its limits or failed.',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c83', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', task_id: 'k3xw9a', why: 'skipped', count: 100, limit: 'hour' },
  },
  // HND-05: the desktop app opened a cloud workspace through the gateway with an OAuth token (a token connection),
  // written once the gateway accepted the token and reserved the connection. Its close is logged
  // (`gateway.token_closed`), not audited; `workspace.connected` follows once the runner accepts the handshake.
  'gateway.token_connected': {
    targetType: 'workspace',
    details: z.strictObject({ workspace_id: Uuid, grant_id: Uuid, client_id: z.string().min(1).max(200) }),
    description: "A person's desktop app opened the workspace through the gateway with an OAuth token: the workspace, the OAuth grant and its client (HND-05).",
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c84', grant_id: '01a2273d-97a2-7000-9e62-918f72541c87', client_id: 'nexgile-desktop-cloud' },
  },
  // WEB-14: a large file reached the workspace from a person's browser, or a workspace file was stored for a person
  // to download, through object storage (never the file's name or path). The actor is the person.
  'workspace.file_uploaded': {
    targetType: 'workspace',
    details: z.strictObject({ transfer_id: Uuid, size_bytes: Bytes, sha256: z.string().regex(/^[0-9a-f]{64}$/).max(64) }),
    description: "A file a person uploaded through object storage was written into the workspace by its runner (the transfer, the size and the SHA-256).",
    sample: { transfer_id: '01a2273d-97a2-7000-9e62-918f72541c86', size_bytes: 94_371_840, sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08' },
  },
  'workspace.file_downloaded': {
    targetType: 'workspace',
    details: z.strictObject({ transfer_id: Uuid, size_bytes: Bytes }),
    description: 'A workspace file a person asked to download was stored in object storage for them (the transfer and the size).',
    sample: { transfer_id: '01a2273d-97a2-7000-9e62-918f72541c86', size_bytes: 314_572_800 },
  },
  'source.signed_in': {
    targetType: 'workspace',
    details: z.strictObject({
      source_slug: z.string().max(100).regex(/^[a-z0-9-]{1,100}$/),
      result: z.enum(OAUTH_DONE_RESULTS),
      provider_error: z.string().max(64).regex(/^[a-z_]{1,64}$/).optional(),
    }),
    description:
      "A person came back from a source's OAuth sign-in through the hosted callback (WEB-16): the source, how it ended (ok, denied, error, expired, workspace_unavailable) and the provider's standard OAuth error code when it gave one; never the code, the state or a token.",
    sample: { source_slug: 'google-drive', result: 'ok' },
  },
  'runner.failed': {
    targetType: 'workspace',
    details: z.strictObject({ reason: z.enum(WORKSPACE_FAILURE_REASONS), runner_instance_id: Uuid.optional(), restarts: Count }),
    description: 'A workspace ended failed: start_timeout, crash_loop, provider_error or quota (the owner presses Start to try again), or the machine of the organisation on which it runs did not come back (machine_away) or was removed (machine_removed).',
    sample: { reason: 'crash_loop', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', restarts: 3 },
  },
  'runner.orphan_removed': {
    targetType: 'workspace',
    details: z.strictObject({ runner_instance_id: z.string().max(200), provider: Code }),
    description: 'A runner the provider still ran without an active runner instance was removed (orphan clean-up, every 10 minutes).',
    sample: { runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', provider: 'docker' },
  },
  // PLT-15: runner credentials. The actor is the runner instance; never a token.
  'runner.registered': {
    targetType: 'workspace',
    details: z.strictObject({
      runner_instance_id: Uuid,
      runner_version: z.string().max(64).regex(/^[A-Za-z0-9._+-]{1,64}$/),
      protocol_version: z.number().int().min(1).max(1000),
      image_digest: z.string().max(100).regex(/^[A-Za-z0-9:._@/+-]{1,100}$/).optional(),
    }),
    description: 'A runner instance spent its bootstrap token and got its first session token (its version and image digest).',
    sample: { runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', runner_version: '0.1.0', protocol_version: 1, image_digest: 'sha256:0f4e7d1c' },
  },
  'runner.register_refused': {
    targetType: 'workspace',
    details: z.strictObject({ reason: z.enum(RUNNER_AUTH_REFUSALS), runner_instance_id: Uuid.optional() }),
    description: 'A register call was refused: token_invalid (no such token; organisation null), token_used, token_expired, token_revoked or instance_stopped.',
    sample: { reason: 'token_used', runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84' },
  },
  'runner.token_refreshed': {
    targetType: 'workspace',
    details: z.strictObject({ runner_instance_id: Uuid }),
    description: 'A runner instance exchanged its session token for a new one (the old one works 60 s more).',
    sample: { runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84' },
  },
  // PLT-15 M2: what a runner was handed. Field names avoid "key" and "secret", which the audit writer would redact.
  'runner.protector_key_delivered': {
    targetType: 'workspace',
    details: z.strictObject({
      runner_instance_id: Uuid,
      current_id: z.string().max(64).regex(/^[A-Za-z0-9_.:-]{1,64}$/),
      previous_ids: z.array(z.string().max(64).regex(/^[A-Za-z0-9_.:-]{1,64}$/)).max(20),
    }),
    description: "A runner instance got its workspace's protector keys (the current one's id and the retired ones' ids; never a key).",
    sample: { runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', current_id: 'wk_v2_0f4e7d1c', previous_ids: ['wk_v1_9a8b7c6d'] },
  },
  'secret.delivered': {
    targetType: 'workspace',
    details: z.strictObject({
      runner_instance_id: Uuid,
      version: z.string().max(64).regex(/^[A-Za-z0-9_-]{1,64}$/),
      count: Count,
      names: z.array(z.string().max(128).regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/)).max(200),
      platform_names: z.array(z.string().max(128).regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/)).max(16).optional(),
    }),
    description: "A runner instance got its workspace's secrets: their names and version, once per instance and version (never a value); `platform_names` lists the platform's own values sent for its engine, when any.",
    sample: { runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c84', version: 'sv_0123456789abcdefghijkl', count: 2, names: ['DEPLOY_TOKEN', 'NPM_TOKEN'], platform_names: ['GOOGLE_OAUTH_CLIENT_ID'] },
  },
  // PLT-07: a platform setting changed (`scripts/settings.ts`, OPS-03's deploy and rollback jobs); organisation null.
  'platform.setting_changed': {
    targetType: 'platform_setting',
    details: z.strictObject({
      setting: Code,
      deleted: z.boolean(),
      changed_fields: z.array(z.string().max(64).regex(/^[A-Za-z0-9_]{1,64}$/)).max(50),
      // runner_image: the images of new runner instances and the canary share.
      image: z.string().max(200).optional(),
      canary_image: z.string().max(200).optional(),
      canary_percent: z.number().int().min(0).max(100).optional(),
    }),
    description: 'A platform setting was set or removed by an operator or a deploy job (runner_image: its images and canary share).',
    sample: { setting: 'runner_image', deleted: false, changed_fields: ['canaryImage', 'canaryPercent'], image: 'registry.example.com/nexgile/cloud-runner@sha256:' + 'ab12'.repeat(16), canary_image: 'registry.example.com/nexgile/cloud-runner@sha256:' + 'cd34'.repeat(16), canary_percent: 10 },
  },

  // OPS-16: feature flags, kill switches and the beta allow-list, changed by operators (`bun run admin …`; actor type
  // operator, organisation null). The full rules before and after are in `feature_flag_changes`; the allow-list entry
  // itself (an email or a domain) stays in `beta_allowlist`, never in the audit log.
  'admin.flag_changed': {
    targetType: 'feature_flag',
    details: z.strictObject({
      flag: z.string().max(100).regex(FLAG_KEY_PATTERN),
      change_id: Uuid,
      kill_switch: z.boolean(),
      enabled: z.boolean(),
      changed_fields: z.array(z.enum(['enabled', 'environments', 'denyOrgs', 'allowOrgs', 'allowUsers', 'percent', 'open', 'places'])).max(8),
      percent: z.number().int().min(0).max(100).optional(),
      deny_orgs: Count,
      allow_orgs: Count,
      allow_users: Count,
      /** A new part of Studio that organisations can turn on themselves (RDY-1): all of them, at least in one environment, and how many are named. */
      open_everybody: z.boolean().optional(),
      open_orgs: Count.optional(),
      /** SWI-2: the systems of a connection whose rules changed; whether one of them is on for everybody, and for how many organisations by themselves. */
      places: z.array(TryPlaceName).max(12).optional(),
      places_everybody: z.boolean().optional(),
      places_orgs: Count.optional(),
      reason: z.string().max(200),
    }),
    description: "An operator changed a feature flag's rules (OPS-16): whether it is a kill switch, the master switch, which fields changed, the counts of listed organisations and people, for whom a new part of Studio is open, which systems of a connection changed and for whom they are on (SWI-2), and the reason.",
    sample: { flag: 'cloud.tasks.start', change_id: '01a2273d-97a2-7000-9e62-918f72541c90', kill_switch: true, enabled: false, changed_fields: ['enabled'], deny_orgs: 0, allow_orgs: 0, allow_users: 0, reason: 'runaway agent cost, incident 42' },
  },
  'admin.studio_test_runtime_changed': {
    targetType: 'studio_runtime',
    details: z.strictObject({
      /** Every organisation may try its drafts in the Runtime from now on, or no longer. */
      lent: z.boolean(),
      /** The Runtime that was marked before. */
      before: Uuid.nullable(),
      reason: z.string().max(200),
    }),
    description: 'An operator said which Runtime of Nexgile every organisation may try drafts in (STU-10), or that none is: the Runtime, the one before it, and the reason.',
    sample: { lent: true, before: null, reason: 'the first test Runtime' },
  },
  'admin.studio_trial_longer': {
    targetType: 'studio_trial',
    details: z.strictObject({ days: Count, reason: z.string().max(200) }),
    description: 'An operator let the trial of an organisation go on for so many more days (HST-1), and why.',
    sample: { days: 14, reason: 'their first project begins next week' },
  },
  'admin.studio_hosted_explained': {
    targetType: 'studio_hosted',
    details: z.strictObject({ breakId: Uuid }),
    description: 'An operator wrote what a break of the hosted Runtime was, and what was done (RDY-8). The text stands on the page of its state.',
    sample: { breakId: '01934f5e-7a1b-7c3d-8e9f-000000000e41' },
  },
  'admin.studio_hosted_announced': {
    targetType: 'studio_hosted',
    details: z.strictObject({ from: z.iso.datetime(), until: z.iso.datetime() }),
    description: 'An operator announced work on the hosted Runtime, at least three days before: what it is away in this time does not count into its uptime.',
    sample: { from: '2027-01-16T21:00:00.000Z', until: '2027-01-16T22:00:00.000Z' },
  },
  'admin.studio_hosted_withdrawn': {
    targetType: 'studio_hosted',
    details: z.strictObject({ from: z.iso.datetime(), until: z.iso.datetime() }),
    description: 'An operator said that announced work on the hosted Runtime does not take place.',
    sample: { from: '2027-01-16T21:00:00.000Z', until: '2027-01-16T22:00:00.000Z' },
  },
  'admin.studio_trial_stopped': {
    targetType: 'studio_trial',
    details: z.strictObject({ reason: z.string().max(200) }),
    description: 'An operator ended the trial of an organisation, and why: everything of it is deleted.',
    sample: { reason: 'the organisation asked for it' },
  },
  // SWI-2: a connection to another system is tried with a real account, and switched on, by the people who run the product
  'admin.connection_try_started': {
    targetType: 'organization',
    details: z.strictObject({ place: TryPlaceName }),
    description: 'A person who runs the product began to try a connection to another system with a real account in this organisation (SWI-2). As long as the try goes on, the connection is there for this organisation.',
    sample: { place: 'zoom_meetings' },
  },
  'admin.connection_try_ended': {
    targetType: 'organization',
    details: z.strictObject({ place: TryPlaceName, how: z.enum(['passed', 'given_up']) }),
    description: 'The try of a connection in this organisation is over (SWI-2): every step was seen, or it was given up. What arrived stays.',
    sample: { place: 'zoom_meetings', how: 'passed' },
  },
  'admin.connection_switched': {
    targetType: 'organization',
    details: z.strictObject({ place: TryPlaceName, on: z.boolean() }),
    description: 'A person who runs the product switched a connection to another system on or off for this organisation (SWI-2). Off: what arrived stays.',
    sample: { place: 'zoom_meetings', on: true },
  },
  // LIB-4: a project that an organisation gives to the others, in the record of the organisation it is about (numbers only: the reason stands beside the project)
  'admin.studio_given_decided': {
    targetType: 'studio_given_project',
    details: z.strictObject({ number: Count, decision: z.enum(['approve', 'refuse']) }),
    description: 'Somebody at Nexgile read a version of a project that the organisation gives to others, and let every organisation see it, or refused it.',
    sample: { number: 2, decision: 'approve' },
  },
  'admin.studio_given_taken_down': {
    targetType: 'studio_given_project',
    details: z.strictObject({ number: Count }),
    description: 'Somebody at Nexgile took down a project that the organisation gave to others. Nobody else sees it any more, and the projects that were made from it stay. `number`: the version that everybody saw.',
    sample: { number: 2 },
  },
  'admin.studio_given_report_answered': {
    targetType: 'studio_given_project',
    details: z.strictObject({}),
    description: 'Somebody at Nexgile answered what a person of this organisation had reported about a project of another one.',
    sample: {},
  },
  // CTL-10: the first owner of an installation for one customer. Nobody else has either of the two.
  'installation.first_owner_link_made': {
    targetType: 'first_owner_link',
    details: z.strictObject({ email_sha256: z.string().max(64).regex(/^[0-9a-f]{64}$/), replaced: z.literal(true).optional() }),
    description: 'Whoever runs an installation for one customer made the link for its first owner (`bun run admin installation first-owner`): the hash of the address, and whether an earlier link stopped working with it.',
    sample: { email_sha256: 'a'.repeat(64), replaced: true },
  },
  'installation.addresses_changed': {
    targetType: ORG,
    details: z.strictObject({ people: z.array(Uuid).max(100), total: Count, invitations: Count }),
    description: 'Whoever runs an installation for one customer gave it a list with new email addresses (`bun run admin installation addresses`): whose accounts have a new one now, a hundred in one entry, how many these are in all, and how many open invitations are for a new address now.',
    sample: { people: ['01a2273d-97a2-7000-9e62-918f72541c91'], total: 1, invitations: 0 },
  },
  'installation.first_owner_joined': {
    targetType: ORG,
    details: z.strictObject({ link_id: Uuid }),
    description: 'The first owner of an installation for one customer used their link, and the organisation was made.',
    sample: { link_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'admin.beta_allowlist_changed': {
    targetType: 'beta_allowlist_entry',
    details: z.strictObject({
      change: z.enum(['added', 'removed', 'invited']),
      kind: z.enum(['email', 'domain', 'org']),
      entry_id: Uuid,
      /** The waitlist entry an invitation came from. */
      waitlist_id: Uuid.optional(),
      /** The organisation of an `org` entry. */
      org_id: Uuid.optional(),
    }),
    description: 'An operator added or removed a beta allow-list entry, or invited someone from the waitlist (OPS-16): the kind and ids, never the email or domain.',
    sample: { change: 'invited', kind: 'email', entry_id: '01a2273d-97a2-7000-9e62-918f72541c91', waitlist_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  // OPS-13: an operator suspended or unsuspended a person, an organisation or a workspace (`bun run admin suspend`,
  // actor type operator). The event of an organisation or a workspace is written in the organisation's own
  // transaction with the change, so it is in that organisation's audit log: its owners and admins see who suspended it
  // and why. A person's has no organisation. The target's id is `target`; `org_id` names the organisation of an
  // organisation or a workspace. `reason` is the first 200 characters (the whole reason, up to 500, is the target's
  // `suspended_reason`).
  'admin.suspended': {
    targetType: null,
    details: z.strictObject({
      target_kind: z.enum(['user', 'organization', 'workspace']),
      org_id: Uuid.optional(),
      reason: z.string().max(200),
      /** Runners asked to stop (an organisation's running workspaces, or the workspace). */
      runners_stopped: Count,
      /** Sessions of the person ended. */
      sessions_ended: Count,
    }),
    description: 'An operator (or the abuse detector, actor system abuse.detect) suspended a person, an organisation or a workspace (OPS-13): what, the reason, and how many runners were stopped and sessions ended.',
    sample: { target_kind: 'organization', org_id: '01a2273d-97a2-7000-9e62-918f72541c93', reason: 'mining pool contacted, abuse signal 42', runners_stopped: 3, sessions_ended: 0 },
  },
  'admin.unsuspended': {
    targetType: null,
    details: z.strictObject({
      target_kind: z.enum(['user', 'organization', 'workspace']),
      org_id: Uuid.optional(),
      reason: z.string().max(200),
    }),
    description: 'An operator lifted the suspension of a person, an organisation or a workspace (OPS-13), with the reason.',
    sample: { target_kind: 'organization', org_id: '01a2273d-97a2-7000-9e62-918f72541c93', reason: 'reviewed with the customer, false positive' },
  },
  // OPS-07 step 8: an operator sent the breach notice (`bun run admin breach-notice --send`) to the organisation's
  // owners, in the organisation's own transaction, so its owners and admins see it in their audit log. The incident's
  // reference, how many owners were told and the kinds of data; never a name or an email.
  'admin.breach_notice_sent': {
    targetType: 'organization',
    details: z.strictObject({
      incident: z.string().max(64),
      owners: Count,
      data: z.array(z.enum(['personal', 'customer-content', 'credential'])).max(3),
    }),
    description: "An operator told the organisation's owners that a security incident affected its data (OPS-07, data-breach.md): the incident's reference, how many owners and which kinds of data.",
    sample: { incident: 'INC-2026-12-01', owners: 2, data: ['personal', 'credential'] },
  },
  'waitlist.joined': {
    targetType: null,
    details: z.strictObject({}),
    description: 'Someone sent the beta waitlist form (OPS-16); the entry is in the waitlist table, and a repeated address is answered the same way.',
    sample: {},
  },

  // OPS-07: deletion requests. The target is the organisation, the workspace or the person; the details hold the
  // request id and never a name or an email. An organisation's own rows go with it at its hard deletion, so a request's
  // completion is its tombstone in deletion_requests and the `privacy.deletion.done` log line, not an audit row.
  'privacy.deletion_requested': {
    targetType: null,
    details: z.strictObject({
      request_id: Uuid,
      subject_type: z.enum(['user', 'org', 'workspace']),
      source: z.enum(['api', 'retention', 'operator', 'account']),
      hard_delete_after: IsoTime,
      /** The support ticket of an operator's request (`bun run admin delete --reason`). */
      reason: z.string().max(200).optional(),
    }),
    description: 'Deleting an organisation, a workspace or an account was requested; its data goes after hard_delete_after (OPS-07). An operator\'s request carries its ticket as the reason.',
    sample: { request_id: '01a2273d-97a2-7000-9e62-918f72541ca1', subject_type: 'org', source: 'api', hard_delete_after: '2026-12-08T10:00:00.000Z' },
  },
  'privacy.deletion_cancelled': {
    targetType: null,
    details: z.strictObject({
      request_id: Uuid,
      subject_type: z.enum(['user', 'org', 'workspace']),
      /** The support ticket of an operator's restore (`bun run admin restore --reason`). */
      reason: z.string().max(200).optional(),
    }),
    description: 'A deletion request was cancelled before its data went: an owner restored the organisation, or an operator brought a deleted account back and gave its ticket as the reason (OPS-07).',
    sample: { request_id: '01a2273d-97a2-7000-9e62-918f72541ca1', subject_type: 'org' },
  },
  // OPS-07: data exports. The target is the organisation (kind org) or the person (kind personal); the details hold the
  // export id, never a name or an email. A personal export's rows are in the person's own log (no organisation).
  'privacy.export_requested': {
    targetType: null,
    details: z.strictObject({ export_id: Uuid, kind: z.enum(['org', 'personal']) }),
    description: "An export of an organisation's data (owners and admins) or of a person's own data was requested; the privacy.export job builds it (OPS-07).",
    sample: { export_id: '01a2273d-97a2-7000-9e62-918f72541ca2', kind: 'org' },
  },
  'privacy.export_downloaded': {
    targetType: null,
    details: z.strictObject({ export_id: Uuid, kind: z.enum(['org', 'personal']), object_id: Uuid }),
    description: 'A download link of an export was issued to the person who requested it (valid 24 hours; OPS-07).',
    sample: { export_id: '01a2273d-97a2-7000-9e62-918f72541ca2', kind: 'org', object_id: '01a2273d-97a2-7000-9e62-918f72541ca3' },
  },

  // RUN-05: repository trust in the cloud, reported by the runner (PLT-15 runner events, auditRunnerEventSink).
  // actor = { type: 'runner', id: the person the event names }; the workspace and runner come from the credential.
  'repository.trusted': {
    targetType: 'workspace',
    details: RunnerEventDetails.extend({ repository: z.string().max(200).optional(), commit: z.string().max(64).optional(), path: z.string().max(200).optional() }),
    description: "A person trusted a workspace's repository checkout in the cloud, so its project settings may run (RUN-05).",
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c7d', runner_instance_id: 'ri_1', repository: 'acme/app', commit: 'a'.repeat(40), path: '/workspace/app' },
  },
  'repository.untrusted': {
    targetType: 'workspace',
    details: RunnerEventDetails.extend({ repository: z.string().max(200).optional(), path: z.string().max(200).optional(), reason: Code.optional() }),
    description: "A workspace's repository checkout lost its trust (taken back, or its record no longer matched) (RUN-05).",
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c7e', runner_instance_id: 'ri_1', repository: 'acme/app', reason: 'record_mismatch' },
  },

  // RUN-11: AI connections of a cloud workspace, reported by the runner (PLT-15 runner events, auditRunnerEventSink).
  // actor = { type: 'runner', id: the workspace owner who changed it }; never the key, token or sign-in code. The
  // connection's authType is `access_method` here: a key named like `auth_*` is redacted from audit details.
  'llm_connection.saved': {
    targetType: 'workspace',
    details: RunnerEventDetails.extend({ slug: z.string().max(100).optional(), provider_type: Code.optional(), access_method: Code.optional(), host: Host.optional() }),
    description: "A cloud workspace's AI connection was added or changed (setup, save or duplicate): its slug, provider type, access method (API key, sign-in, …) and host (RUN-11).",
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c7f', runner_instance_id: 'ri_1', slug: 'pi-api-key', provider_type: 'pi', access_method: 'api_key', host: 'api.deepseek.com' },
  },
  'llm_connection.deleted': {
    targetType: 'workspace',
    details: RunnerEventDetails.extend({ slug: z.string().max(100).optional(), provider_type: Code.optional(), access_method: Code.optional(), host: Host.optional() }),
    description: "A cloud workspace's AI connection was removed with its credentials (RUN-11).",
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c80', runner_instance_id: 'ri_1', slug: 'anthropic-api', provider_type: 'anthropic', access_method: 'api_key' },
  },
  // RUN-18: the cloud browser's test accounts and project file (PLT-15 runner events, auditRunnerEventSink).
  // actor = { type: 'runner', id: the member }; never a value or the file's content. Field names avoid "key" and
  // "secret", which the audit writer would redact: the test account's key name is `test_account`.
  'browser_secret.set': {
    targetType: 'workspace',
    details: RunnerEventDetails.extend({ test_account: z.string().max(100).optional() }),
    description: "A member saved the value of a cloud workspace's browser test account (`secret:<key>` of a project's .nexgile/browser.json): its key name, never the value (RUN-18).",
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c81', runner_instance_id: 'ri_1', test_account: 'staging-admin' },
  },
  'browser_secret.deleted': {
    targetType: 'workspace',
    details: RunnerEventDetails.extend({ test_account: z.string().max(100).optional() }),
    description: "A member deleted the value of a cloud workspace's browser test account (RUN-18).",
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c82', runner_instance_id: 'ri_1', test_account: 'staging-admin' },
  },
  'browser_project_file.approved': {
    targetType: 'workspace',
    details: RunnerEventDetails.extend({ repository: z.string().max(200).optional(), path: z.string().max(200).optional(), content_hash: z.string().max(64).optional() }),
    description: "The workspace owner approved a project's .nexgile/browser.json, so its sites open in the cloud browser for every member: the file's path in its repository and the SHA-256 the approval is bound to (RUN-18).",
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c83', runner_instance_id: 'ri_1', repository: 'acme/app', path: '.nexgile/browser.json', content_hash: 'a'.repeat(64) },
  },
  'browser_project_file.revoked': {
    targetType: 'workspace',
    details: RunnerEventDetails.extend({ repository: z.string().max(200).optional(), path: z.string().max(200).optional(), content_hash: z.string().max(64).optional() }),
    description: "The workspace owner took back the approval of a project's .nexgile/browser.json (RUN-18).",
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c84', runner_instance_id: 'ri_1', repository: 'acme/app', path: '.nexgile/browser.json', content_hash: 'a'.repeat(64) },
  },
  // CLI-9: "Bring your setup" in a cloud workspace (PLT-15 runner events). How many of each kind, never a name, a path or a key.
  'setup.taken': {
    targetType: 'workspace',
    details: RunnerEventDetails.extend({ kinds: z.string().max(200).optional() }),
    description: 'The owner of a cloud workspace took over what they had set up in other tools: how many instructions, commands, agents, skills, sources, hooks and rules for permission. Hooks, sources and commands arrive switched off (CLI-9).',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c85', runner_instance_id: 'ri_1', kinds: 'command 4, hook 1' },
  },
  'setup.keys_saved': {
    targetType: 'workspace',
    details: RunnerEventDetails,
    description: 'The owner of a cloud workspace entered the keys of a source that was taken over. Neither the source nor a key is named (CLI-9).',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c86', runner_instance_id: 'ri_1' },
  },
  'setup.commands_allowed': {
    targetType: 'workspace',
    details: RunnerEventDetails,
    description: 'The owner of a cloud workspace read the commands inside a command or a skill that was taken over, and lets them run (CLI-9).',
    sample: { runner_event_id: '01a2273d-97a2-7000-9e62-918f72541c87', runner_instance_id: 'ri_1' },
  },

  // SPC-01: spec projects, members, connected repositories and specs (apps/platform-api/src/specs). The same event is
  // the project's activity row (spec_activity.data = details). Ids, codes and counts only: never a project, spec or
  // document name, title or text. The target is the object the event is about; `project_id` names its project.
  'specs.project.created': {
    targetType: 'spec_project',
    details: z.strictObject({ visibility: SpecVisibility }),
    description: 'A spec project was created; its creator is its first owner, and it starts with the three writing-rules skills (SSK-2).',
    sample: { visibility: 'private' },
  },
  'specs.project.copied': {
    targetType: 'spec_project',
    details: z.strictObject({
      project_id: Uuid,
      source_project_id: Uuid,
      parts: z.array(z.enum(PROJECT_COPY_PARTS)).max(PROJECT_COPY_PARTS.length),
      status: z.enum(['done', 'failed', 'kept']),
      rest: z.boolean().optional(),
    }),
    description:
      'A spec project was made as a copy of another one (SPJ-1), or (`rest`) the rest of it was copied later: the project it was copied from, the parts that are there (documents, skills, templates, labels, phases, settings, automations) and whether that is every part asked for, or somebody kept it as it is. Never a name or a text.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', source_project_id: '01a2273d-97a2-7000-9e62-918f72541c91', parts: ['product', 'skills', 'labels'], status: 'done' },
  },
  'specs.project.updated': {
    targetType: 'spec_project',
    details: z.strictObject({ fields: z.array(z.enum(['name', 'description', 'visibility', 'key', 'speakerNames'])).min(1).max(5) }),
    description: "A spec project's name, description, visibility, key or whether who speaks in a meeting is named changed (which fields; never their text).",
    sample: { fields: ['name', 'visibility'] },
  },
  'specs.project.archived': {
    targetType: 'spec_project',
    details: z.strictObject({ specs: Count }),
    description: 'A spec project was deleted (archived); it is purged after 30 days.',
    sample: { specs: 3 },
  },
  'specs.project.restored': {
    targetType: 'spec_project',
    details: z.strictObject({ specs: Count }),
    description: 'An archived spec project was restored before its purge date, with its specs, members and settings (SPJ-2).',
    sample: { specs: 3 },
  },
  'specs.private_area.handed_over': {
    targetType: 'spec_project',
    details: z.strictObject({
      project_id: Uuid,
      from_user_id: Uuid,
      to_user_id: Uuid,
      files: Count,
      /** The support ticket (`bun run admin private-area hand-over --reason`). */
      reason: z.string().max(200),
    }),
    description: 'Support gave what somebody who left a project (`project_id`) had kept there for themselves (`from_user_id`) to a colleague (`to_user_id`), as an owner of the organisation asked in writing (KNW-3). The target is the private project it became, whose Owner is the colleague.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', from_user_id: '01a2273d-97a2-7000-9e62-918f72541c92', to_user_id: '01a2273d-97a2-7000-9e62-918f72541c93', files: 4, reason: 'SUP-1204' },
  },
  'specs.project.deleted': {
    targetType: 'spec_project',
    details: z.strictObject({ specs: Count, documents: Count }),
    description: 'An archived spec project was purged with its specs, documents, versions and activity.',
    sample: { specs: 3, documents: 9 },
  },
  'specs.area_member.changed': {
    targetType: 'user',
    details: z.strictObject({ project_id: Uuid, role: z.enum(SPECS_AREA_ROLES), areas: z.number().int().min(1), added: z.boolean() }),
    description: 'A person was given a role on parts of a spec project only (SGN-7), or their role or their parts changed. `areas`: how many features they were given.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', role: 'editor', areas: 2, added: true },
  },
  'specs.area_member.removed': {
    targetType: 'user',
    details: z.strictObject({ project_id: Uuid }),
    description: 'The role of a person on parts of a spec project was taken away.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.member.added': {
    targetType: 'user',
    details: z.strictObject({ project_id: Uuid, role: SpecRole }),
    description: 'A person was added to a spec project with a role.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', role: 'editor' },
  },
  'specs.member.role_changed': {
    targetType: 'user',
    details: z.strictObject({ project_id: Uuid, from: SpecRole, to: SpecRole }),
    description: "A spec project member's role changed.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', from: 'viewer', to: 'commenter' },
  },
  'specs.member.removed': {
    targetType: 'user',
    details: z.strictObject({ project_id: Uuid, role: SpecRole }),
    description: 'A person was removed from a spec project (their role when removed).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', role: 'viewer' },
  },
  'specs.repository.connected': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, git_repository_id: Uuid }),
    description: 'A repository of the organisation (PLT-05) was connected to a spec project.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', git_repository_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.repository.reading_changed': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, git_repository_id: Uuid, agent_reads: z.enum(['kept_open', 'when_needed']) }),
    description: 'A project admin chose whether the agent keeps a connected repository checked out (`kept_open`) or opens it when it needs it (`when_needed`; RPO-5.1).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', git_repository_id: '01a2273d-97a2-7000-9e62-918f72541c91', agent_reads: 'when_needed' },
  },
  'specs.repository.disconnected': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, git_repository_id: Uuid }),
    description: 'A repository was disconnected from a spec project.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', git_repository_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.repository.creation_started': {
    targetType: 'repository_creation',
    details: z.strictObject({ project_id: Uuid, template_id: Uuid, provider: z.enum(['github', 'gitlab']) }),
    description: "A person was sent to the Git host's page to create a repository for a spec project from one of the organisation's templates. The entry does not name the repository.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', template_id: '01a2273d-97a2-7000-9e62-918f72541c92', provider: 'github' },
  },
  'specs.repository.created_from_template': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, git_repository_id: Uuid, template_id: Uuid.nullable(), provider: z.enum(['github', 'gitlab']), from_template: z.boolean().nullable() }),
    description: 'A repository that a person created on the Git host from a template was connected to the spec project it was made for. `from_template` is what the host says about where it came from (null: the host does not say).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', git_repository_id: '01a2273d-97a2-7000-9e62-918f72541c91', template_id: '01a2273d-97a2-7000-9e62-918f72541c92', provider: 'github', from_template: true },
  },
  'specs.parity_plan.created': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, old_project_id: Uuid, same_project: z.boolean() }),
    description: 'A parity plan was started: what an old system does, compared with the new one (never the names of features).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', old_project_id: '01a2273d-97a2-7000-9e62-918f72541c91', same_project: false },
  },
  'specs.parity_plan.updated': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, renamed: z.boolean(), sides: z.boolean() }),
    description: 'A parity plan was renamed, or compares other folders than before (`sides`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', renamed: false, sides: true },
  },
  'specs.parity_plan.deleted': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A parity plan was deleted with its decisions and their history.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.parity.paired': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, level: z.enum(PARITY_LEVELS), pairs: z.number().int().min(0) }),
    description: 'A feature or rule of the old system was paired with others of the new one (`pairs`: how many it has now).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', level: 'feature', pairs: 1 },
  },
  'specs.parity.decided': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, decision: z.enum([...PARITY_DECISIONS, 'open']), items: z.number().int().min(1), waiting: z.number().int().min(0) }),
    description: 'A person decided on features or rules of the old system: kept, changed, dropped, or open again. `waiting` of them wait for a second person. The entry does not hold the reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', decision: 'dropped', items: 2, waiting: 2 },
  },
  'specs.parity.answered': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, agreed: z.boolean(), items: z.number().int().min(1) }),
    description: 'The second person agreed that features or rules of the old system are dropped, or refused it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', agreed: true, items: 2 },
  },
  'specs.parity.proved': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, old: z.boolean(), new: z.boolean() }),
    description: 'A test case, and the runs in which it passed on the old and on the new system, were named as the proof of a feature or rule.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', old: true, new: true },
  },
  'specs.parity.proposed': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, features: z.number().int().min(1), without_partner: z.number().int().min(0) }),
    description: 'The agent looked at features of the old system for the person of the entry and proposed what stands for them in the new one; for `without_partner` of them it found nothing. The entry does not hold a name or a rule.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', features: 12, without_partner: 2 },
  },
  'specs.parity.proposals_answered': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, answer: z.enum(['accept', 'reject', 'look_again']), items: z.number().int().min(1), accepted: z.number().int().min(0), decided: z.number().int().min(0) }),
    description: "A person answered the agent's proposals for features of the old system. `accepted`: features paired by it; `decided`: features and rules decided as the comparison suggested.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', answer: 'accept', items: 20, accepted: 20, decided: 0 },
  },
  'specs.parity.undone': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, items: z.number().int().min(1) }),
    description: 'What one earlier request paired and decided in a parity plan was taken back.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', items: 20 },
  },
  'specs.transition.changed': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, change: z.enum(TRANSITION_CHANGES), steps: Count.optional(), features: Count.optional(), records: Count.optional() }),
    description: 'The transition steps of a parity plan were changed: a step or a kind of record added, changed or deleted, what a step says about features and records, or a spec made from its rules for copying. `steps`: with a moved date also the later steps that moved. The entry holds no name and no rule.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'set', features: 12, records: 0 },
  },
  'specs.parity_runs.changed': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, change: z.enum(PARITY_RUN_CHANGES), rows: Count.optional(), fresh: Count.optional(), groups: Count.optional() }),
    description: 'The compared runs of a parity plan were changed: a run came in or was deleted, somebody decided on differences, or changed the expected ones or how many runs without a new difference are wanted. The entry holds counts, no key of a case, field, value or reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'imported', rows: 3000, fresh: 50 },
  },
  'specs.measurement.imported': {
    targetType: 'measurement_import',
    details: z.strictObject({ project_id: Uuid, rows: Count.optional(), names: Count }),
    description: 'Somebody imported what was measured of the system that runs today. The entry holds how many rows and names the file had, no name and no value.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rows: 90, names: 3 },
  },
  'specs.measurement.deleted': {
    targetType: 'measurement_import',
    details: z.strictObject({ project_id: Uuid, rows: Count.optional(), names: Count }),
    description: 'Somebody deleted an import of measured values. Targets that were set from it keep their own copy.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', names: 3 },
  },
  // SGN-6: requirements that several projects use (ids, versions and counts; never a text, a note or a reason).
  'specs.shared_requirement.published': {
    targetType: 'shared_requirement',
    details: z.strictObject({ project_id: Uuid, version: Count, places: Count }),
    description: 'Somebody published a requirement of a project for the other projects of the organisation, or its next version: which version, and how many places use the requirement.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 2, places: 12 },
  },
  'specs.shared_requirement.withdrawn': {
    targetType: 'shared_requirement',
    details: z.strictObject({ project_id: Uuid, version: Count, places: Count }),
    description: 'Somebody withdrew a requirement that a project shared. The places that use it keep their text, and each is asked whether the requirement stays.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 2, places: 12 },
  },
  'specs.platform_upgrade.created': {
    targetType: 'platform_upgrade',
    details: z.strictObject({ project_id: Uuid, platform: z.enum(PLATFORMS), files: Count }),
    description: 'An upgrade of SAP or Salesforce was added to a project, with the files that hold the vendor\'s notes. The entry holds how many files, no name.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', platform: 'salesforce', files: 1 },
  },
  'specs.platform_upgrade.changed': {
    targetType: 'platform_upgrade',
    details: z.strictObject({ project_id: Uuid, platform: z.enum(PLATFORMS), files: Count.optional() }),
    description: 'The name, the day or the files of an upgrade of SAP or Salesforce were changed. `files`: how many it has now, when these changed.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', platform: 'salesforce', files: 2 },
  },
  'specs.platform_upgrade.deleted': {
    targetType: 'platform_upgrade',
    details: z.strictObject({ project_id: Uuid, platform: z.enum(PLATFORMS) }),
    description: 'An upgrade of SAP or Salesforce was deleted, with what was found and said about it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', platform: 'sap' },
  },
  'specs.platform_upgrade.checked': {
    targetType: 'platform_upgrade',
    details: z.strictObject({ project_id: Uuid, platform: z.enum(PLATFORMS), components: Count }),
    description: 'Somebody, or the agent for them, said what an upgrade does to components of a project. The entry holds how many, no name and no reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', platform: 'salesforce', components: 1 },
  },
  'specs.platform_inventory.asked': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, platform: z.enum(PLATFORMS).optional() }),
    description: 'Somebody had the repositories of a project read for its components on SAP and Salesforce. `platform`: to compare an upgrade of it again.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.platform_risk.changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, platform: z.enum(PLATFORMS), way: z.enum(PLATFORM_WAYS), risk: z.enum([...PLATFORM_RISKS, 'usual']) }),
    description: 'Somebody changed how much an upgrade puts at risk what is made in one way on SAP or Salesforce, or took that back (`usual`). The reason is in the project, not in the entry.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', platform: 'salesforce', way: 'trigger', risk: 'high' },
  },
  'specs.closing.changed': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, change: z.enum(CLOSING_CHANGES), points: Count.optional() }),
    description: 'What has to be done to close the old system of a parity plan was changed: points added, changed, deleted, proved or confirmed by a second person, work items made from them, a proposal of the agent, or a later date added, changed, deleted or ticked. The entry holds no name, no proof and nothing that was written.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'proved', points: 1 },
  },
  'specs.feature_retirement.changed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, change: z.enum(RETIREMENT_CHANGES) }),
    description: 'The plan to retire a feature was made, changed, sent to its approver again, withdrawn, approved or refused, open work on the feature was decided about, or work items were made for what it leaves behind. The entry holds no reason, no note and no name.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'approved' },
  },
  'specs.feature_retirement.retired': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A feature was retired: on the day of its approved plan by the platform, or at once when its approver said yes on that day or later.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.feature_retirement.brought_back': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A retired feature was brought back. The entry does not hold the reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.product_merge.changed': {
    targetType: 'product_merge',
    details: z.strictObject({ project_id: Uuid, change: z.enum(PRODUCT_MERGE_CHANGES), rows: Count.optional() }),
    description: 'Something changed where two or three products become one: it was started, renamed or deleted, rows were chosen for, changed, joined or split, a proposal of the agent came or was answered, or the choices were carried out in the target. The entry holds no name of a feature, no reason and nothing that was written.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'chosen', rows: 3 },
  },
  'specs.closing.closed': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, side: z.enum(['old', 'new']), open: Count }),
    description: "The old system of a parity plan was closed. One entry for the plan's project (`side` new) and one for the old system's project, which can only be read from then on (`side` old). `open`: points without a proof, for which a person wrote a reason; the entry does not hold it.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', side: 'old', open: 0 },
  },
  'specs.closing.reopened': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, side: z.enum(['old', 'new']) }),
    description: "A closed system was opened again. One entry for the plan's project (`side` new) and one for the old system's project, which can be changed again (`side` old).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', side: 'old' },
  },
  'specs.contents.changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, folder_id: Uuid.optional(), change: z.enum(CONTENTS_CHANGES), folders: Count.optional(), specs: Count.optional(), documents: Count.optional() }),
    description: 'The folders of a project\'s specification or the order in them were changed: a folder was made, renamed, described or deleted, or folders, specs and documents were moved. Deleting a folder deletes nothing that was in it. The entry holds no name.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'moved', specs: 4 },
  },
  'specs.places.changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, change: z.enum(PLACE_CHANGES), places: Count.optional(), features: Count.optional(), cells: Count.optional() }),
    description: 'The places of a project (its countries, customers or sites) or the state of its features in them were changed, or a change was taken back. The entry holds no name of a place or a feature.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'set', features: 5, places: 10, cells: 50 },
  },
  'specs.places.exported': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, names: z.boolean(), places: Count, features: Count }),
    description: 'Where the features of a project are live was exported as CSV. `names`: with the names of the places, which can be those of customers.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', names: false, places: 11, features: 60 },
  },
  'specs.cutover.changed': {
    targetType: 'cutover_plan',
    details: z.strictObject({ project_id: Uuid, change: z.enum(CUTOVER_CHANGES), steps: Count.optional() }),
    description: 'A plan for a switch-over was made, changed or deleted: its window and people, a step, or the answer to what the agent proposed. The entry holds no name and no word of the plan.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'step_added', steps: 1 },
  },
  'specs.cutover.run_started': {
    targetType: 'cutover_plan',
    details: z.strictObject({ project_id: Uuid, run_id: Uuid, kind: z.enum(CUTOVER_RUN_KINDS), steps: Count }),
    description: 'A rehearsal of a switch-over or its real run began. Starting it changes no system.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', run_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'rehearsal', steps: 40 },
  },
  'specs.cutover.entered': {
    targetType: 'cutover_plan',
    details: z.strictObject({ project_id: Uuid, run_id: Uuid, kind: z.enum(CUTOVER_RUN_KINDS), entry: z.enum(CUTOVER_ENTRIES) }),
    description: 'Somebody pressed a button in a run of a switch-over: a step begun, done or with a problem, a condition ticked, a decision, a note, or going back. The words are in the log of the run only.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', run_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'real', entry: 'done' },
  },
  'specs.cutover.run_ended': {
    targetType: 'cutover_plan',
    details: z.strictObject({ project_id: Uuid, run_id: Uuid, kind: z.enum(CUTOVER_RUN_KINDS), outcome: z.enum(CUTOVER_OUTCOMES), entries: Count, late_minutes: z.number().int().optional() }),
    description: 'A run of a switch-over ended: every step was over, everything was taken back, or somebody stopped it. From then on its record cannot be changed. `late_minutes`: behind the plan; less than none: ahead of it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', run_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'real', outcome: 'done', entries: 96, late_minutes: 18 },
  },
  'specs.feature_recheck.changed': {
    targetType: 'feature_recheck',
    details: z.strictObject({ project_id: Uuid, change: z.enum(RECHECK_CHANGES), features: Count.optional(), changed: Count.optional(), suggestions: Count.optional() }),
    description: 'Somebody looked what changed in the code since the rules of the feature documents were read, the look was done or failed, the reading of what changed was started, stopped or done, or somebody said that a feature is right as the code is now, by the person of the entry or by the service. `features`: those looked at, or read; `changed`: those whose code may do something else now; `suggestions`: those the agent made. The entry holds no path, no name and no rule.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'looked', features: 42, changed: 3 },
  },
  'specs.old_specs.changed': {
    targetType: 'old_spec_plan',
    details: z.strictObject({ project_id: Uuid, change: z.enum(OLD_SPEC_CHANGES), files: Count.optional(), rules: Count.optional(), run: Count.optional(), reason: z.enum(OLD_SPEC_PAUSES).optional(), differences: Count.optional(), outcome: z.enum(OLD_SPEC_OUTCOMES).optional() }),
    description: 'The old specs of a folder or a connected source are compared with the documents of today: somebody sorted the files, started or stopped the comparison, went on with it or deleted it, by the person of the entry, or a run compared some files or looked for rules of the code in them, or the comparison paused, went on or was done, by the service. `files`: those of the plan, or those the run compared; `rules`: those that a run looked for; `run`: its number; `reason`: why it paused. Or somebody decided about differences or took that back (`decided`, `taken_back`): `differences`: how many; `outcome`: who is right, or that an expert was asked. The entry holds no name of a file and no statement.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'compared', files: 10, run: 3 },
  },
  'specs.code_sort.changed': {
    targetType: 'code_sort',
    details: z.strictObject({ project_id: Uuid, change: z.enum(CODE_SORT_CHANGES), repositories: Count.optional(), pieces: Count.optional(), kind: z.enum(CODE_SORT_KINDS).optional(), reason: z.enum(CODE_SORT_PAUSES).optional() }),
    description:
      'The code of a project is sorted into business and technical: somebody had repositories cut into pieces (`created`), started or stopped the agents, went on with them, said what some pieces are (`decided`) or deleted the sorting, by the person of the entry; or a repository was read for the first time, or the sorting paused, went on for new code or was done, by the service. `pieces`: those that wait, those that a person decided, or all when it is done; `kind`: what the person said; `reason`: why it paused. The entry holds no path, no name and nothing of the code.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'decided', pieces: 12, kind: 'technical' },
  },
  'specs.past_work.changed': {
    targetType: 'past_work',
    details: z.strictObject({ project_id: Uuid, change: z.enum(PAST_WORK_CHANGES), repositories: Count.optional(), phases: Count.optional(), items: Count.optional(), reason: z.enum(PAST_WORK_PAUSES).optional() }),
    description:
      'The history of the code of a project is read into phases and finished items, a proposal (PAS-1): somebody started the reading, stopped it, went on with it or deleted what it found, by the person of the entry; or it paused, went on or was done, by the service. PAS-2: somebody corrected it (`corrected`), made phases and work items of it that are done already (`taken_over`) or took those away again (`taken_back`); the items have no entry of their own. `repositories`: those whose history is read; `phases`, `items`: how many there are when it is done, or were changed, made or taken away; `reason`: why it paused. The entry holds no title and nothing of the history.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'started', repositories: 3 },
  },
  'specs.rule_reasons.changed': {
    targetType: 'rule_reasons',
    details: z.strictObject({ project_id: Uuid, change: z.enum(RULE_REASON_CHANGES), rules: Count.optional(), reason: z.enum(RULE_REASON_PAUSES).optional() }),
    description:
      'The tickets and change requests of a project are compared with the rules of its features (SOU-5): somebody started the comparison or stopped it, kept some of them as the reasons of rules (`kept`), said that they do not fit (`refused`) or took that back (`taken_back`), by the person of the entry; or it paused, went on or was done, by the service. `rules`: how many it is about; `reason`: why it paused. The entry holds nothing of a ticket and nothing of a rule.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'kept', rules: 3 },
  },
  'specs.old_system.changed': {
    targetType: 'old_system',
    details: z.strictObject({ project_id: Uuid, change: z.enum(OLD_SYSTEM_CHANGES), repositories: Count.optional(), budget_usd: z.number().min(0).optional(), step: z.enum(['sort', 'write', 'check', 'compare']).optional() }),
    description:
      'An old system of a project, a group of its repositories (OLD-1): somebody named it (`created`), changed its name, its repositories or what it is compared with (`changed`), or took the group away; let its paid steps go on by themselves for at most `budget_usd` from then on (`auto_on`), or no more (`auto_off`); or one of them did, as the person who allowed it (`auto_started`, with what the `step` may cost); or said that published files name the people who confirmed, graded and decided (`names_shown`), or do not (`names_hidden`, OLD-7). The entry holds no name.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'auto_on', budget_usd: 200 },
  },
  'specs.rule_sample.changed': {
    targetType: 'rule_sample',
    details: z.strictObject({ project_id: Uuid, change: z.enum(RULE_SAMPLE_CHANGES), sample: z.number().int().min(1), rules: Count.optional(), people: Count.optional(), place: Count.optional(), answer: z.enum(RULE_GRADES).optional(), file: Count.optional() }),
    description:
      'A sample of the rules of an old system (OLD-5): somebody had the server draw it (`drawn`, with how many `rules` its goal asks for and how many `people` grade it), said who grades it (`people`) or ended it (`ended`); an expert graded a rule (`graded`, the `answer`, and the `place` of the rule in the draw); or the sample was finished with that grade, because it is `enough` for its goal or `all` rules are graded. Verdicts that experts without an account gave in a table (EAS-6) were taken over (`file_taken`, how many `rules`, and the number of the `file` in the sample) or taken back (`file_taken_back`), after which a sample that they had finished is graded again (`reopened`). `sample`: its number in the project. The entry holds nothing of a rule, no expert\'s name and no name of a file.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'graded', sample: 1, place: 12, answer: 'right' },
  },
  'specs.old_system.published': {
    targetType: 'old_system_publication',
    details: z.strictObject({ project_id: Uuid, number: z.int().min(1), forms: z.array(z.enum(OLD_SYSTEM_FORMS)).min(1).max(OLD_SYSTEM_FORMS.length), choice: z.enum(OLD_SYSTEM_FILE_RULES), areas: z.boolean(), rules: Count, confirmed: Count, left_out: Count, names: z.boolean(), bytes: Bytes }),
    description:
      'What an old system does was published as files (OLD-7), for the person who asked: in which `forms`; every rule, only what people `confirmed` or only what `differs` from the handbook (`choice`), of all areas or of some (`areas`); how many `rules` are in it and how many of them people confirmed; how many passages of the handbook are left out because the person may not open their files (`left_out`); and whether the files name people (`names`). Never a rule, a name or the name of a file.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 2, forms: ['pages', 'excel', 'pdf', 'json'], choice: 'all', areas: false, rules: 8420, confirmed: 5210, left_out: 0, names: false, bytes: 9_184_213 },
  },
  'specs.word_change.changed': {
    targetType: 'word_change',
    details: z.strictObject({ project_id: Uuid, change: z.enum(WORD_CHANGE_EVENTS), rules: Count.optional(), names: Count.optional(), tests: Count.optional(), kind: z.enum(WORD_TEXT_KINDS).optional(), reason: z.enum(WORD_CHANGE_PAUSES).optional() }),
    description:
      'A change of words in the rules of a project (OLD-6): somebody made it (`created`, with how many `rules` it is about) and its first ten were done (`tried`); had the new words of the rest made (`making`, `continued`) until all were there (`ready`), stopped it (`stopped`), or its agents made a break (`paused`, with the `reason`); decided about one text (`decided`); had the new words written into the documents (`putting`, then `put`), then into the names or the test cases (`followed`, with the `kind`); or took them back (`going_back`, then `back`). The entry has counts and never a word.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'put', kind: 'rule', rules: 3112 },
  },
  'specs.outside_actions.changed': {
    targetType: 'outside_action_list',
    details: z.strictObject({ project_id: Uuid, change: z.enum(OUTSIDE_ACTION_EVENTS), kind: z.enum(OUTSIDE_ACTION_KINDS).optional(), count: Count.optional(), reason: Code.optional() }),
    description:
      'The list of what to do in other systems (NXT-1). A person had an agent look (`looked`), and it `found` so many entries (`count`), or none because it could not (`reason`); a person `changed` one, `left_out` some or brought them back, or said yes to some (`approved`); one was `done`, `not_done` with the `reason`, or taken `back`. `kind`: what kind of action. Never a title, a sentence or the name of what is over there.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'approved', count: 8 },
  },
  'specs.outside_actions.approved': {
    targetType: 'outside_action',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(OUTSIDE_ACTION_KINDS), connection_id: Uuid.nullable(), digest: z.string().regex(/^[0-9a-f]{64}$/).max(64) }),
    description:
      'A person said yes to one action in another system (NXT-1): the `kind`, the connection (null: Feedback, which is here), and the SHA-256 of exactly what they saw and what is sent, with its target. The content itself is in the list, never here.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'ticket_create', connection_id: '01a2273d-97a2-7000-9e62-918f72541c91', digest: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08' },
  },
  'specs.outside_actions.done': {
    targetType: 'outside_action',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(OUTSIDE_ACTION_KINDS), connection_id: Uuid.nullable() }),
    description: 'An action that a person said yes to was done in the other system, with the own account of that person (NXT-1).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'ticket_create', connection_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.outside_actions.not_done': {
    targetType: 'outside_action',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(OUTSIDE_ACTION_KINDS), connection_id: Uuid.nullable(), reason: z.enum(OUTSIDE_ACTION_REASONS), back: z.boolean() }),
    description:
      'An action that a person said yes to was not done, or nobody knows whether it was (`not_found_there`, `not_reached`): the `reason`, and whether it was about taking one back (`back`) (NXT-1). It is never tried again without another yes.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'page_change', connection_id: '01a2273d-97a2-7000-9e62-918f72541c91', reason: 'changed_there', back: false },
  },
  'specs.outside_actions.taken_back': {
    targetType: 'outside_action',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(OUTSIDE_ACTION_KINDS), connection_id: Uuid.nullable() }),
    description: 'What an action had changed in the other system was put back as it stood there before, with the own account of the person who asked for it (NXT-1).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'ticket_change', connection_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.outside_actions.kinds_set': {
    targetType: 'organization',
    details: z.strictObject({ allowed: z.array(z.enum(OUTSIDE_ACTION_KINDS)), before: z.array(z.enum(OUTSIDE_ACTION_KINDS)) }),
    description: 'An Owner or Admin said which kinds of actions people of the organisation may have done in other systems (NXT-1): the ones that are `allowed` now, and those that were `before`.',
    sample: { allowed: ['ticket_create', 'ticket_comment'], before: [] },
  },
  'specs.outside_actions.account_added': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: z.enum(KNOWLEDGE_CONNECTION_KINDS).nullable() }),
    description: 'A person gave their own token for a connected system, with which their approvals are done there (NXT-1). Never the token, nor whose account it is there.',
    sample: { kind: 'jira_cloud' },
  },
  'specs.outside_actions.account_removed': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: z.enum(KNOWLEDGE_CONNECTION_KINDS).nullable() }),
    description: 'A person took their own token for a connected system away (NXT-1).',
    sample: { kind: 'jira_cloud' },
  },
  'specs.value_change.changed': {
    targetType: 'value_change',
    details: z.strictObject({
      project_id: Uuid, document_id: Uuid, change: z.enum(VALUE_CHANGE_EVENTS), kind: z.enum(VALUE_CHANGE_KINDS),
      places: Count.optional(), same: Count.optional(), other: Count.optional(), changed: Count.optional(), suggested: Count.optional(), flagged: Count.optional(), left: Count.optional(),
    }),
    description:
      'A value, a name or a rule of a project is another one now, and other places still have the old one (SOU-3). The service found them (`found`, with how many `places`), an agent said which mean the same (`judged`, with how many are the `same` and how many `other`), or nothing is left to do (`over`). A person had the new one written into places that they ticked (`changing`, then `changed`: how many are `changed`, wait as `suggested`, have a comment as `flagged`, or are `left`), left them with a comment (`flagged`), said that places mean something else (`decided`), had everything written back (`going_back`, then `back`), or made the work item for the code (`item_made`). `kind`: what changed. The entry never has the value, the name or a sentence.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', change: 'changed', kind: 'value', changed: 6, suggested: 1, flagged: 0, left: 2 },
  },
  'specs.product_fork.changed': {
    targetType: 'product_fork',
    details: z.strictObject({ project_id: Uuid, change: z.enum(FORK_CHANGES), forks: Count.optional(), cells: Count.optional(), findings: Count.optional(), behind: Count.nullable().optional() }),
    description:
      'Somebody said which repository of a project is the base of a product and which are its forks (`named`), had forks compared with it (`asked`), had the agent read what is different (`started`) or stopped that; or a comparison was finished (`compared`), its reading was done, or it failed, by the service. The target is the fork, or the project when it is about several. `cells`: features and folders that are different and wait to be read, or were read; `findings`: the differences the agent named; `behind`: commits of the base that the fork does not have. The entry holds no name of a customer, no path and nothing of the code.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'compared', cells: 5, behind: 2000 },
  },
  'specs.recovery_run.changed': {
    targetType: 'recovery_run',
    details: z.strictObject({ project_id: Uuid, change: z.enum(RECOVERY_CHANGES), areas: Count.optional(), files: Count.optional(), features: Count.optional(), budget_usd: z.number().min(0).optional(), word: z.enum(MODEL_WORDS).optional(), may_be_weaker: z.boolean().optional() }),
    description: 'A long recovery run was planned, started, paused, continued or ended, what it may cost was set, how hard its models work was changed (`model`), an area of its plan was changed, a person said which text a rule keeps that agents checked (`rule_decided`), or the tree of its features was changed, was changed back, was given to the agent to change, or was approved (`tree_changed`, `tree_undone`, `tree_asked`, `tree_approved`), or in its report the agent said what a line costs when it is wrong (`report_weighed`), or a person put a line somewhere else (`report_ordered`), decided one (`report_decided`), took a decision back (`report_taken_back`) or asked somebody (`report_asked`), by the person of the entry or by the service. `areas`, `files` and `features`: those the change was about; `word`: how hard its models work from then on (Recommended, Strong or Quick); `may_be_weaker`: a weaker model may do the work of one that is away. The entry holds no path, no name and no reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', change: 'started', areas: 40, budget_usd: 60 },
  },
  'specs.parity.exported': {
    targetType: 'parity_plan',
    details: z.strictObject({ project_id: Uuid, rows: z.number().int().min(0), old_words: z.boolean() }),
    description: "A parity plan was exported as CSV. `old_words`: with the words of the old project's rules (the person may read them).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rows: 60, old_words: true },
  },
  'specs.repository_template.created': {
    targetType: 'repository_template',
    details: RepositoryTemplateDetails,
    description: "A repository was added to the organisation's templates for new repositories.",
    sample: { provider: 'github', usable_by: 'project_admins' },
  },
  'specs.repository_template.updated': {
    targetType: 'repository_template',
    details: RepositoryTemplateDetails,
    description: "One of the organisation's repository templates was changed.",
    sample: { provider: 'gitlab', usable_by: 'org_admins' },
  },
  'specs.repository_template.deleted': {
    targetType: 'repository_template',
    details: RepositoryTemplateDetails,
    description: "A repository was taken off the organisation's templates (the repository itself stays).",
    sample: { provider: 'github', usable_by: 'project_admins' },
  },
  'specs.repository_name_rule.updated': {
    targetType: 'organization',
    details: z.strictObject({ set: z.boolean() }),
    description: "The organisation's rule for the names of new repositories was set or taken away (never the rule).",
    sample: { set: true },
  },
  'specs.repository.code_rules_changed': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, git_repository_id: Uuid, choice: z.enum(['count', 'leave_out', 'rules']) }),
    description: "A folder of a project's repository was set to count as its own code or to be left out of the code coverage, the code index and the drift lists, or its choice was taken back (rules). The entry does not name the folder.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', git_repository_id: '01a2273d-97a2-7000-9e62-918f72541c91', choice: 'leave_out' },
  },
  'specs.repository.code_areas_changed': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, git_repository_id: Uuid, folders: Count }),
    description: "The folders of a project's repository that its code index takes first, when it has no room for all files, were chosen, put in another order or taken away. The entry says how many there are, never which.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', git_repository_id: '01a2273d-97a2-7000-9e62-918f72541c91', folders: 3 },
  },
  'specs.code_owner.people_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, people: Count }),
    description: "Who an owner in the CODEOWNERS file of a project's repository is was chosen, changed or taken back (RPO-12). The entry says how many people were chosen, never the owner's name.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', people: 3 },
  },
  'specs.repository.code_page_changed': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, git_repository_id: Uuid, code_page: CodePageSchema.nullable() }),
    description: 'The EBCDIC code page in which the mainframe files of a project\'s repository are read was named, changed or taken away (null).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', git_repository_id: '01a2273d-97a2-7000-9e62-918f72541c91', code_page: 'ibm273' },
  },
  'specs.spec.created': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, type: z.enum(['feature', 'bugfix']), flow: z.enum(['requirements-first', 'design-first', 'bugfix', 'quick']), documents: Count, template: z.enum(SPEC_STARTER_TEMPLATES).optional(), by_agent: z.literal(true).optional() }),
    description: 'A spec was created with its starter documents (type, flow, how many documents, the template it started from when it was not the usual one, and whether the person took over a text that an agent wrote).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', type: 'feature', flow: 'requirements-first', documents: 3 },
  },
  'specs.spec.updated': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(['title'])).min(1).max(1) }),
    description: "A spec's title changed (never its text).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['title'] },
  },
  'specs.spec.features_changed': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, added: Count, removed: Count, features: Count }),
    description: 'The feature documents a spec changes were set (DOC-1): how many were added and removed, and how many it has now.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', added: 1, removed: 0, features: 2 },
  },
  'specs.rule_change.created': {
    targetType: 'spec_rule_change',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, document_id: Uuid, action: z.enum(['change', 'replace', 'remove']) }),
    description: "A person said what a criterion of a spec does to a rule of a feature document (IMP-3): change, replace or remove it. Never the rule's words or the reason.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', document_id: '01a2273d-97a2-7000-9e62-918f72541c92', action: 'change' },
  },
  'specs.rule_change.proposed': {
    targetType: 'spec_rule_change',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, document_id: Uuid, action: z.enum(['change', 'replace', 'remove']) }),
    description: 'The drafting agent proposed what a criterion does to a rule of a feature document (IMP-3); it counts once a person accepts it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', document_id: '01a2273d-97a2-7000-9e62-918f72541c92', action: 'remove' },
  },
  'specs.rule_change.updated': {
    targetType: 'spec_rule_change',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, document_id: Uuid, fields: z.array(z.enum(['action', 'reason', 'status'])).min(1).max(3) }),
    description: "What a criterion does to a rule was changed, or the agent's proposal accepted (`status`, IMP-3): the fields, never their values.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', document_id: '01a2273d-97a2-7000-9e62-918f72541c92', fields: ['status'] },
  },
  'specs.rule_change.deleted': {
    targetType: 'spec_rule_change',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, document_id: Uuid, action: z.enum(['change', 'replace', 'remove']) }),
    description: "A criterion no longer changes a rule, or the agent's proposal was dismissed (IMP-3).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', document_id: '01a2273d-97a2-7000-9e62-918f72541c92', action: 'change' },
  },
  'specs.rule.confirmed': {
    targetType: 'feature_rule',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, imported: z.literal(true).optional() }),
    description: "A person said that a rule of a feature document is right (RUL-2); `imported`: an import of the repository brought the confirmation back. Never the rule's words.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.rule.unconfirmed': {
    targetType: 'feature_rule',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid }),
    description: 'A person took back the confirmation of a rule of a feature document (RUL-2).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  // IMP-6: two open specs that change the same (specs/overlaps/)
  'specs.overlap.found': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, conflicts: Count, areas: Count }),
    description: 'Other open specs were found that change a rule this spec changes (`conflicts`, also a wording that changed after an agreement), or a feature or file it works on (`areas`): how many. Written by the job that compares them.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', conflicts: 1, areas: 0 },
  },
  'specs.overlap.agreed': {
    targetType: 'spec_overlap',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, other_spec_id: Uuid }),
    description: 'A person said that two open specs that change the same were settled. Never how.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', other_spec_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.overlap.agreement_withdrawn': {
    targetType: 'spec_overlap',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, other_spec_id: Uuid }),
    description: 'What was agreed about two open specs that change the same was taken back.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', other_spec_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  // RUL-3: checks of single rules (ids, codes and counts; never a rule's words, a correction or a person's name).
  'specs.rule_check.sent': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, rules: z.number().int().min(1), checks: z.number().int().min(1), people: z.number().int().min(1) }),
    description: 'Somebody sent rules of feature documents to people to check: how many rules, checks (a rule and a person) and people.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rules: 40, checks: 80, people: 2 },
  },
  'specs.rule_check.answered': {
    targetType: 'rule_check',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, answer: z.enum(['right', 'wrong', 'unknown', 'not_mine']), corrected: z.boolean(), again: z.boolean() }),
    description: 'A person who was asked about a rule answered; `corrected`: with what is right, as a suggestion; `again`: they had answered before.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', answer: 'right', corrected: false, again: false },
  },
  'specs.rule_check.passed_on': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, rules: z.number().int().min(1) }),
    description: 'Rules that waited for one person wait for another one now: by the person who was asked, or by an editor.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rules: 12 },
  },
  'specs.rule_check.taken_back': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, rules: z.number().int().min(1) }),
    description: 'An editor took rules back that waited for a person: they wait for nobody.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rules: 12 },
  },
  // RUL-5: questions to somebody who knows the work (ids, codes and counts; never a question, an answer or a name).
  'specs.expert_interview.started': {
    targetType: 'expert_interview',
    details: z.strictObject({ project_id: Uuid }),
    description: 'Somebody had an agent write questions for a person who knows the work.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.expert_interview.sent': {
    targetType: 'expert_interview',
    details: z.strictObject({ project_id: Uuid, questions: z.number().int().min(1) }),
    description: 'The questions went to the person, or go on after they were stopped: how many.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', questions: 15 },
  },
  'specs.expert_interview.stopped': {
    targetType: 'expert_interview',
    details: z.strictObject({ project_id: Uuid }),
    description: 'Somebody stopped an interview: the person sees its questions no more until it goes on.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.expert_interview.answered': {
    targetType: 'expert_interview',
    details: z.strictObject({ project_id: Uuid, answer: z.enum(['said', 'unknown']) }),
    description: 'The person answered a question, or said that they do not know.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', answer: 'said' },
  },
  'specs.expert_interview.passed_on': {
    targetType: 'expert_interview',
    details: z.strictObject({ project_id: Uuid, questions: z.number().int().min(1) }),
    description: 'A question that the person does not know was asked of somebody else.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', questions: 1 },
  },
  'specs.expert_interview.decided': {
    targetType: 'expert_interview',
    details: z.strictObject({ project_id: Uuid, answer: z.enum(['right', 'wrong']) }),
    description: 'The person read a sentence that an agent made of their answer: it is right, and becomes a proposed rule, or it is not.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', answer: 'right' },
  },
  'specs.expert_interview.left': {
    targetType: 'expert_interview',
    details: z.strictObject({ project_id: Uuid }),
    description: 'Somebody left a sentence that the person had confirmed as it is: it becomes no rule.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.expert_interview.done': {
    targetType: 'expert_interview',
    details: z.strictObject({ project_id: Uuid }),
    description: 'No question waits any more, and the person has read everything.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.new_code.left_out': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, folder_id: Uuid, files: Count }),
    description: 'A folder of new code that no document links was left out of the list (RPO-8): its entry and how many files it had. Never the folder or the reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', folder_id: '01a2273d-97a2-7000-9e62-918f72541c91', files: 8 },
  },
  'specs.new_code.put_back': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, folder_id: Uuid, files: Count }),
    description: 'A folder of new code that was left out is on the list again (RPO-8): its entry and how many files it has. Never the folder.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', folder_id: '01a2273d-97a2-7000-9e62-918f72541c91', files: 9 },
  },
  'specs.new_code.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({
      project_id: Uuid,
      fields: z.array(z.enum(['weekly', 'alert'])).min(1).max(2),
      weekly: z.boolean(),
      alert_files: z.number().int().min(0).nullable(),
      alert_days: z.number().int().min(1).nullable(),
    }),
    description: "A project's notices about new code without a document were changed (RPO-8): which, whether the weekly summary is sent, and after how many files and days a folder is worth a notice (none when null).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['alert'], weekly: true, alert_files: 10, alert_days: 14 },
  },
  'specs.release_fixes.found': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, fix_id: Uuid }),
    description: 'A push to a release branch made a change that the default branch does not have: it is on the list (RPO-14). Never the branch, the commit or a path.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fix_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.release_fixes.on_main': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, fix_id: Uuid }),
    description: 'A push brought a fix of a release branch to the default branch: it left the list (RPO-14).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fix_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.release_fixes.taken_back': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, fix_id: Uuid }),
    description: 'A push took a fix back on its release branch: it left the list (RPO-14).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fix_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.release_fixes.item_made': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, fix_id: Uuid, work_item_id: Uuid }),
    description: 'A work item was made of a fix that is on a release branch and not on the default branch (RPO-14). Never the branch, the commit or a path.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fix_id: '01a2273d-97a2-7000-9e62-918f72541c91', work_item_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.release_fixes.not_needed': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, fix_id: Uuid }),
    description: 'A person said that the default branch does not need a fix of a release branch (RPO-14). Never the reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fix_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.release_fixes.opened': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, fix_id: Uuid }),
    description: 'A fix of a release branch that was closed as not needed is open again (RPO-14).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fix_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  // IMP-1: what a spec touches (specs/impact/)
  'specs.impact.asked': {
    targetType: 'spec_impact_report',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, names: Count, wake: z.boolean() }),
    description: "A person had a spec's impact looked at (IMP-1): how many names they added to start from, and whether the agent's machine was woken for it. Never the names.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', names: 2, wake: false },
  },
  'specs.impact.reported': {
    targetType: 'spec_impact_report',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, starts: Count, repositories: Count, missing: Count }),
    description: 'The impact report of a spec was worked out: how many places it started from, the repositories whose code graph answered, and the parts that could not be looked at. Written by the job.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', starts: 4, repositories: 1, missing: 0 },
  },
  'specs.impact.marked': {
    targetType: 'spec_impact_report',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, mark: z.enum(['looked_at', 'not_affected', 'none']), entries: Count }),
    description: 'A person marked entries of an impact report as looked at or as not affected, or took their marks back (`none`): how many. Never the entries or the reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', mark: 'looked_at', entries: 3 },
  },
  'specs.impact.held': {
    targetType: 'spec_impact_report',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, rules: Count, by_hand: Count, items: Count }),
    description: "A person had today's behaviour of rules held before their spec changes them (IMP-2): of how many rules, how many of them by hand, and how many work items were made for it. Never the rules.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', rules: 3, by_hand: 1, items: 1 },
  },
  'specs.impact.outdated': {
    targetType: 'spec_impact_report',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid }),
    description: 'A push changed a file of an impact report, or more than 50 commits came since it was made.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  // IMP-4: who calls an API (specs/api-callers/)
  'specs.api_callers.asked': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, wake: z.boolean() }),
    description: "A person had the code of the project's repositories looked at for callers of a contract's API (IMP-4), and whether the agent's machine was woken for it.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', wake: false },
  },
  'specs.api_callers.found': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, repositories: Count, missing: Count, calls: Count }),
    description: 'Callers of an API were looked for (IMP-4): how many repositories were read, how many could not be, and how many calls were found. Never a file or a route. Written by the job.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', repositories: 3, missing: 0, calls: 12 },
  },
  'specs.api_callers.log_imported': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, rows: Count, matched: Count, routes: Count, callers: Count, replaced: Count }),
    description: 'A person imported a log of who calls an API (IMP-4): its rows, those with a route of the contract, the routes and callers in them, and how many earlier imports it took the place of. Never a name or a route.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rows: 240, matched: 236, routes: 14, callers: 9, replaced: 1 },
  },
  'specs.api_callers.log_removed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid }),
    description: 'A person took an imported log of the callers of an API away (IMP-4).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.api_callers.caller_added': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, routes: Count }),
    description: 'A person added a caller of an API by hand (IMP-4), and of how many routes. Never its name or its contact.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', routes: 2 },
  },
  'specs.api_callers.caller_changed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, routes: Count }),
    description: 'A person changed a caller of an API that was added by hand (IMP-4), and of how many routes it is now. Never its name or its contact.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', routes: 3 },
  },
  'specs.api_callers.caller_removed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid }),
    description: 'A person took a caller of an API away that was added by hand (IMP-4).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.api_callers.plan_set': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, changes: Count, told: Count }),
    description: 'A person wrote or changed the plan for the breaking changes of an API contract (IMP-4): how many changes it is for, and how many are told. Never the version, the day, the note or who is told.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', changes: 2, told: 1 },
  },
  'specs.api_callers.plan_removed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid }),
    description: 'A person took the plan for the breaking changes of an API contract away (IMP-4).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.urgent_fix.recorded': {
    targetType: 'urgent_fix',
    details: z.strictObject({ project_id: Uuid, work_item_id: Uuid, origin: z.enum(['person', 'label']), owner_id: Uuid, due_on: z.iso.date(), has_pull_request: z.boolean() }),
    description: 'An urgent fix was recorded (IMP-5), by a person or by the label of a pull request: the work item made for it, who owes the spec and until when. Never the text.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', work_item_id: '01a2273d-97a2-7000-9e62-918f72541c91', origin: 'person', owner_id: '01a2273d-97a2-7000-9e62-918f72541c92', due_on: '2026-12-25', has_pull_request: true },
  },
  'specs.urgent_fix.updated': {
    targetType: 'urgent_fix',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(['text', 'owner', 'due_on', 'pull_request'])).min(1).max(4) }),
    description: 'An open urgent fix was changed (IMP-5): the fields, never their values.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['owner', 'due_on'] },
  },
  'specs.urgent_fix.draft_started': {
    targetType: 'urgent_fix',
    details: z.strictObject({ project_id: Uuid, job_id: Uuid }),
    description: 'The agent started to write from the difference of the merged pull request what an urgent fix changed (IMP-5): after the merge, or because a person asked again.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', job_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.urgent_fix.closed': {
    targetType: 'urgent_fix',
    details: z.strictObject({ project_id: Uuid, as: z.enum(['done', 'withdrawn']), test: z.enum(['case', 'file', 'none']).optional(), overdue: z.boolean() }),
    description: 'The spec of an urgent fix was written, or it was no urgent fix (IMP-5): whether a test case or a test file was named or a person said why there is none, and whether its date had passed. Never the reason or the note.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', as: 'done', test: 'case', overdue: false },
  },
  'specs.urgent_fix.reopened': {
    targetType: 'urgent_fix',
    details: z.strictObject({ project_id: Uuid, from: z.enum(['done', 'withdrawn']) }),
    description: 'A closed urgent fix was opened again (IMP-5): it owes its spec as before.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', from: 'done' },
  },
  'specs.urgent_fix.exported': {
    targetType: 'spec_project',
    details: z.strictObject({ quarter: z.string().max(7).regex(/^20\d{2}-Q[1-4]$/), rows: z.number().int().min(0) }),
    description: 'The urgent fixes of a quarter were exported as CSV (IMP-5): the quarter and the number of rows, never their content.',
    sample: { quarter: '2026-Q4', rows: 7 },
  },
  'specs.urgent_fix.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(['label', 'working_days', 'block_at'])).min(1).max(3), working_days: z.number().int().min(1), block_at: z.number().int().min(1).nullable() }),
    description: "A project's settings for urgent fixes were changed (IMP-5): which, the working days until the spec is owed, and the number of open ones that stops new ones. Never the label.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['block_at'], working_days: 3, block_at: 5 },
  },
  'specs.guest.invited': {
    targetType: null,
    details: z.strictObject({
      project_id: Uuid,
      spec_id: Uuid.optional(),
      documents: z.number().int().min(1).max(GUEST_LIMITS.documentsPerInvitation).optional(),
      /** SGN-7: each a feature with everything of its area. */
      with_area: z.literal(true).optional(),
      /** SGN-10: a role on the whole project. */
      whole_project: z.literal(true).optional(),
      questions: z.literal(true).optional(),
      role: GuestRoleName,
      ends_on: z.iso.date(),
      /** The comment threads that were there and that only members read from then on. */
      threads_kept: Count.optional(),
      added: z.boolean(),
    }),
    description: 'Somebody outside the organisation was invited to a spec or to documents of it, or is asked questions (SCP-6, `questions`), with a role and a last day (SGN-2). `added`: they were a guest already and saw it at once. The target is the invitation, or the guest. Never the address, nor the words of the invitation.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', role: 'approver', ends_on: '2027-03-22', added: false },
  },
  'specs.guest.invitation_resent': {
    targetType: 'guest_invitation',
    details: z.strictObject({ project_id: Uuid }),
    description: 'An invitation of a guest was sent again with a new link; the old one stopped working (SGN-2).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.guest.invitation_revoked': {
    targetType: 'guest_invitation',
    details: z.strictObject({ project_id: Uuid }),
    description: 'An invitation of a guest was withdrawn before they accepted it (SGN-2).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.guest.access_changed': {
    targetType: null,
    details: z.strictObject({ project_id: Uuid, grant_id: Uuid, from: GuestRoleName, to: GuestRoleName, ends_on: z.iso.date(), ended_on_before: z.iso.date().optional() }),
    description: 'What a guest (or an invited person) may do with a spec, a document or a project, or until when, was changed (SGN-2). `ended_on_before`: the last day before an extension (or a shorter access), whose giver is the actor (SGN-10).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', grant_id: '01a2273d-97a2-7000-9e62-918f72541c92', from: 'viewer', to: 'commenter', ends_on: '2027-03-22' },
  },
  'specs.guest.access_confirmed': {
    targetType: null,
    details: z.strictObject({ project_id: Uuid, grants: z.number().int().min(1).max(GUEST_LIMITS.endAtOnce), resumed: z.number().int().min(0) }),
    description: "An Owner or Admin of a project said that accesses of its guests are still right (SGN-10): how many, and how many of them were paused and give again what they gave.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', grants: 4, resumed: 1 },
  },
  'specs.guest.access_paused': {
    targetType: null,
    details: z.strictObject({ project_id: Uuid, grant_id: Uuid }),
    description: 'Nobody confirmed the access of a guest in the days there were for it, so it gives nothing until somebody does (SGN-10, by the system).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', grant_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.guest.access_ended': {
    targetType: null,
    details: z.strictObject({ project_id: Uuid, grant_id: Uuid, reason: GuestEnd }),
    description: "A guest's access to a spec or document ended (SGN-2): somebody ended it, or its last day was over (`expired`, by the system).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', grant_id: '01a2273d-97a2-7000-9e62-918f72541c92', reason: 'expired' },
  },
  'guest.accepted': {
    targetType: 'guest',
    details: z.strictObject({ invitations: z.number().int().min(1).max(1000), again: z.boolean() }),
    description: 'An invited person accepted and is a guest of the organisation (SGN-2): how many open invitations of their address that took up, and whether they were a guest already.',
    sample: { invitations: 1, again: false },
  },
  'guest.document_read': {
    targetType: 'spec_document',
    details: z.strictObject({ guest_id: Uuid }),
    description: 'A guest read a document (its text, comments or files), once a guest, document and day (SGN-2).',
    sample: { guest_id: '01a2273d-97a2-7000-9e62-918f72541c93' },
  },
  'guest.ended': {
    targetType: 'guest',
    details: z.strictObject({ reason: GuestEnd }),
    description: 'Somebody is no guest of the organisation any more (SGN-2): their access was ended, or the last of it was over. What they wrote and approved stays.',
    sample: { reason: 'ended' },
  },
  'guest.invitation_withdrawn': {
    targetType: 'guest_invitation',
    details: z.strictObject({}),
    description: 'An open invitation of a guest was withdrawn from the overview of guests, or with the end of all guests of its mail domain (SGN-2).',
    sample: {},
  },
  'guest.settings_changed': {
    targetType: 'organization',
    details: z.strictObject({ enabled: z.boolean(), domains: z.number().int().min(0).max(GUEST_LIMITS.domains), allow_with_sso: z.boolean(), review_months: z.number().int().min(0).max(GUEST_LIMITS.reviewMonthsMax), agent: z.boolean(), agent_answers: z.number().int().min(1).max(GUEST_LIMITS.agentAnswersMax) }),
    description: "The organisation's rules for guests were changed (SGN-2): whether it has any, from how many listed mail domains (0: every one), and whether beside its enforced sign-in; every how many months projects confirm their guests (0: never), and whether guests of a project may ask the agent and for how many answers a month (SGN-10).",
    sample: { enabled: true, domains: 1, allow_with_sso: false, review_months: 3, agent: false, agent_answers: 100 },
  },
  'specs.project_request.sent': {
    targetType: 'project_request',
    details: ProjectRequestDetails.extend({ needed_by: z.iso.date() }),
    description: 'A project asked another one of the organisation for something it needs by a date (SGN-5). Like every `specs.project_request` action it is written in both projects (`side`): with the person in their own, without a person in the other. Never what is needed.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'NEX-R4', side: 'asked', needed_by: '2027-05-15' },
  },
  'specs.project_request.edited': {
    targetType: 'project_request',
    details: ProjectRequestDetails.extend({ fields: z.array(z.enum(['title', 'need', 'needed_by'])).min(1).max(3) }),
    description: 'The asking project changed an open request (SGN-5): the fields, never their values.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'NEX-R4', side: 'asked', fields: ['needed_by'] },
  },
  'specs.project_request.withdrawn': {
    targetType: 'project_request',
    details: ProjectRequestDetails,
    description: 'The asking project took a request back (SGN-5).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'NEX-R4', side: 'asked' },
  },
  'specs.project_request.accepted': {
    targetType: 'project_request',
    details: ProjectRequestDetails.extend({ accepted_for: z.iso.date(), late: z.boolean(), item: z.enum(['made', 'linked']) }),
    description: 'The receiving project accepted a request for a date (SGN-5): whether that is after the one it is needed by, and whether a work item was made for it or one that existed answers it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'NEX-R4', side: 'received', accepted_for: '2027-05-12', late: false, item: 'made' },
  },
  'specs.project_request.refused': {
    targetType: 'project_request',
    details: ProjectRequestDetails,
    description: 'The receiving project refused a request (SGN-5). Never the reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'NEX-R4', side: 'received' },
  },
  'specs.project_request.moved': {
    targetType: 'project_request',
    details: ProjectRequestDetails.extend({ accepted_for: z.iso.date(), late: z.boolean() }),
    description: 'The date promised for a request changed with the due date of the work item that answers it (SGN-5), in the asking project; the change of that work item is recorded in its own.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'NEX-R4', side: 'asked', accepted_for: '2027-05-20', late: true },
  },
  'specs.project_request.done': {
    targetType: 'project_request',
    details: ProjectRequestDetails,
    description: 'The work item that answers a request was finished, so the request is done (SGN-5), in the asking project.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'NEX-R4', side: 'asked' },
  },
  'specs.project_request.reopened': {
    targetType: 'project_request',
    details: ProjectRequestDetails,
    description: 'The finished work item that answers a request was opened again or canceled, so the request waits again (SGN-5), in the asking project.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'NEX-R4', side: 'asked' },
  },
  'specs.project_request.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(['allowed', 'person'])).min(1).max(2), allowed: z.boolean() }),
    description: "A project's settings for requests from other projects were changed (SGN-5): which, and whether it takes them. Never who hears of them.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['allowed'], allowed: true },
  },
  'specs.programme.project_added': {
    targetType: 'spec_project',
    details: ProgrammeDetails,
    description: 'A project was taken into a programme (SGN-4), which gives nobody a right on it. Like every `specs.programme` action it is written in both (`side`): with the person in their own, without a person in the other.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', other_project_id: '01a2273d-97a2-7000-9e62-918f72541c91', side: 'programme' },
  },
  'specs.programme.project_removed': {
    targetType: 'spec_project',
    details: ProgrammeDetails,
    description: 'A project left a programme (SGN-4): by the people of the programme, or of the project.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', other_project_id: '01a2273d-97a2-7000-9e62-918f72541c91', side: 'project' },
  },
  'specs.programme.publishing_changed': {
    targetType: 'spec_project',
    details: ProgrammeDetails.extend({ publishes: z.boolean() }),
    description: 'The people of a project let a programme read its numbers, or no longer (SGN-4).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', other_project_id: '01a2273d-97a2-7000-9e62-918f72541c91', side: 'project', publishes: true },
  },
  'specs.programme_release.created': {
    targetType: 'programme_release',
    details: ProgrammeReleaseDetails,
    description: 'A release of a programme was planned (SGN-4.2). `project_id` is the programme, as in every action of its own.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', release_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.programme_release.updated': {
    targetType: 'programme_release',
    details: ProgrammeReleaseDetails.extend({ fields: z.array(z.enum(['name', 'date', 'note'])).min(1) }),
    description: 'The name, the date or the note of a planned release of a programme was changed; never what they say.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', release_id: '01a2273d-97a2-7000-9e62-918f72541c92', fields: ['date'] },
  },
  'specs.programme_release.deleted': {
    targetType: 'programme_release',
    details: ProgrammeReleaseDetails,
    description: 'A planned release of a programme was deleted. A frozen one cannot be.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', release_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.programme_release.left_out': {
    targetType: 'programme_release',
    details: ProgrammeDetails.extend({ release_id: Uuid, left_out: z.boolean() }),
    description: 'A project was left out of a planned release of a programme, or taken in again. Written in both (`side`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', other_project_id: '01a2273d-97a2-7000-9e62-918f72541c91', side: 'programme', release_id: '01a2273d-97a2-7000-9e62-918f72541c92', left_out: true },
  },
  'specs.programme_release.named': {
    targetType: 'programme_release',
    details: ProgrammeDetails.extend({ release_id: Uuid, readiness: z.enum(['none', 'named', 'ready', 'frozen']) }),
    description: 'The people of a project named its release for a release of a programme, or said that it is ready to be frozen, or took that back (`readiness`: where the project stands since). Written in both (`side`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', other_project_id: '01a2273d-97a2-7000-9e62-918f72541c91', side: 'project', release_id: '01a2273d-97a2-7000-9e62-918f72541c92', readiness: 'ready' },
  },
  'specs.programme_release.frozen': {
    targetType: 'programme_release',
    details: ProgrammeReleaseDetails.extend({ projects: Count }),
    description: "A release of a programme was frozen, with the release of each of its projects in the same transaction; each project's log has its own `specs.release.frozen`.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', release_id: '01a2273d-97a2-7000-9e62-918f72541c92', projects: 8 },
  },
  'specs.programme_week.written': {
    targetType: 'programme_week',
    details: ProgrammeWeekDetails.extend({ written_by: z.enum(['numbers', 'agent', 'person']) }),
    description: "The page of a programme's weekly state that waits to be sent was written or changed (SGN-4.2): from the numbers alone, by the agent, or by a person. Without a person when a project left the programme or stopped publishing, and the page was written again without it.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', week_id: '01a2273d-97a2-7000-9e62-918f72541c93', written_by: 'agent' },
  },
  'specs.programme_week.sent': {
    targetType: 'programme_week',
    details: ProgrammeWeekDetails,
    description: "A person sent the page of a programme's weekly state to its members; from then on it does not change.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', week_id: '01a2273d-97a2-7000-9e62-918f72541c93' },
  },
  'specs.programme_week.deleted': {
    targetType: 'programme_week',
    details: ProgrammeWeekDetails,
    description: "A page of a programme's weekly state that was not sent was deleted.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', week_id: '01a2273d-97a2-7000-9e62-918f72541c93' },
  },
  'specs.handover.passed_on': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, from_user_id: Uuid.nullable(), groups: HandoverLines }),
    description: 'What a person looks after in a project, or looked after before they left, was passed on in one action (SGN-9): how many things of each kind and to whom. Never what they are.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', from_user_id: '01a2273d-97a2-7000-9e62-918f72541c91', groups: [{ kind: 'work_item', to_user_id: '01a2273d-97a2-7000-9e62-918f72541c92', outcome: 'passed', count: 12 }] },
  },
  'specs.spec.deleted': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A spec was deleted; it can be restored for 30 days.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.spec.restored': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A deleted spec was restored.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  // DPH-7: a feature and the spec of the same name are one page (specs/one-page/join.ts)
  'specs.feature.joined': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid }),
    description: 'A person joined a feature with its second page, the spec of the same name: its text and what belongs to it went to the page of the feature.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.feature.join_taken_back': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid }),
    description: 'Joining a feature with its second page was taken back: the spec is there again with what belonged to it, and the page of the feature has its text of before.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.spec.purged': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, documents: Count }),
    description: 'A spec deleted more than 30 days ago was purged with its documents, versions and activity.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', documents: 3 },
  },
  // SPC-02: the Markdown copy of a co-edited document (ids and sizes only, never its text).
  'specs.document.changed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, revision: z.number().int().min(1), size_bytes: Count, previous_size_bytes: Count }),
    description: "A document's Markdown copy has a new revision (live editing or a server change; never its text).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', revision: 7, size_bytes: 2048, previous_size_bytes: 1990 },
  },
  // RVW-2: an agent went through a document for what stands in the way of building it.
  'specs.document.reviewed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, open_findings: Count }),
    description: 'An agent finished the review of a document that a person or an automation asked for; with the number of findings that are open now.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', open_findings: 7 },
  },
  // EDT-7: one document shared with a member of the organisation outside its project role (the target is that person).
  'specs.document.shared': {
    targetType: 'user',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, role: SpecShareRole }),
    description: 'A document was shared with a member of the organisation, as Viewer or Commenter on that document only.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', role: 'commenter' },
  },
  'specs.document.share_changed': {
    targetType: 'user',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, from: SpecShareRole, to: SpecShareRole }),
    description: "The role of a person's share of a document changed.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', from: 'commenter', to: 'viewer' },
  },
  'specs.document.unshared': {
    targetType: 'user',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, role: SpecShareRole }),
    description: "A person's share of a document was taken back (their role when it was); their open session of it closes.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', role: 'viewer' },
  },

  // SPC-04: tracked suggestions (ids, source, kind and byte counts; never their text).
  'specs.suggestion.created': {
    targetType: 'spec_suggestion',
    details: SuggestionDetails,
    description: 'A suggestion was proposed on a document (by a person, an agent, an automation, an MCP client or an API token).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', source: 'person', kind: 'replace', before_bytes: 10, after_bytes: 10 },
  },
  'specs.suggestion.accepted': {
    targetType: 'spec_suggestion',
    details: SuggestionDetails,
    description: 'A suggestion was accepted: its change is now in the document.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', source: 'person', kind: 'replace', before_bytes: 10, after_bytes: 10 },
  },
  'specs.suggestion.rejected': {
    targetType: 'spec_suggestion',
    details: SuggestionDetails,
    description: 'A suggestion was rejected: the document keeps its text.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', source: 'person', kind: 'replace', before_bytes: 10, after_bytes: 10 },
  },
  'specs.suggestion.withdrawn': {
    targetType: 'spec_suggestion',
    details: SuggestionDetails,
    description: 'The author took their suggestion back.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', source: 'person', kind: 'replace', before_bytes: 10, after_bytes: 10 },
  },
  'specs.suggestion.taken_back': {
    targetType: 'spec_suggestion',
    details: SuggestionDetails,
    description: 'An accepted suggestion was undone: the document has the text of before, and the comment that it had settled is open again.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', source: 'agent', kind: 'replace', before_bytes: 11, after_bytes: 16 },
  },
  'specs.suggestion.reopened': {
    targetType: 'spec_suggestion',
    details: SuggestionDetails,
    description: 'The decision on a suggestion was undone by who had made it: it waits for a decision again, and the document has the text of before.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', source: 'agent', kind: 'replace', before_bytes: 11, after_bytes: 16 },
  },
  'specs.suggestion.outdated': {
    targetType: 'spec_suggestion',
    details: SuggestionDetails,
    description: 'The text a suggestion changed is gone from the document, so it can no longer be decided.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', source: 'person', kind: 'replace', before_bytes: 10, after_bytes: 10 },
  },

  // TRC-1: the sources of a requirement (ids and the kind; never a file's name, a quote or an address).
  'specs.source.added': {
    targetType: 'requirement_source',
    details: RequirementSourceDetails,
    description: 'A source was attached to a place of a document (a criterion, a requirement or a heading): its kind, and whether it waits with a suggestion.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'knowledge', proposed: false },
  },
  'specs.source.removed': {
    targetType: 'requirement_source',
    details: RequirementSourceDetails,
    description: 'A source was taken away from a place of a document; the versions that had it still show it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'knowledge', proposed: false },
  },
  'specs.source.confirmed': {
    targetType: 'requirement_source',
    details: RequirementSourceDetails,
    description: 'A person looked at what a source says now (lines of code that a push had changed, the passage of a new version of a file, a frame in Figma, a value of a configuration table or a measurement) and said that the place of the document rests on it still.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'code', proposed: false },
  },
  'specs.source.different': {
    targetType: 'requirement_source',
    details: RequirementSourceDetails,
    description: 'A person said that a place which uses a requirement of another project differs from it on purpose (SGN-6). The reason is not in the entry.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'shared', proposed: false },
  },
  'specs.source.changed': {
    targetType: 'requirement_source',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, count: Count }),
    description: 'A knowledge file has other words where a document quotes it (TRC-2), a push changed lines of code that a rule rests on, took them away or brought them back (RUL-1), or a frame in Figma, a value of a configuration table, a measurement or a requirement of another project is another one now: once for the document and the new text or push, with how many of its sources are to be looked at; the target is the first of them.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', count: 2 },
  },

  'specs.source.withdrawn': {
    targetType: 'requirement_source',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, count: Count }),
    description: 'Knowledge files were withdrawn that a document quotes (TRC-3): with how many of its sources are to be looked at; the target is the first of them.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', count: 3 },
  },
  'specs.source.ending': {
    targetType: 'requirement_source',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, count: Count }),
    description: 'What a document quotes from knowledge files ends within 30 days (TRC-4): with how many of its sources are to be looked at; the target is the first of them.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', count: 3 },
  },
  'specs.source.ended': {
    targetType: 'requirement_source',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, count: Count }),
    description: 'What a document quotes from knowledge files holds no more since yesterday (TRC-4): with how many of its sources are to be looked at; the target is the first of them.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', count: 3 },
  },
  'specs.source.dated': {
    targetType: 'requirement_source',
    details: RequirementSourceDetails,
    description: 'A person said from which and until which day the passage holds that a source quotes, or that the days of its file count again (TRC-4).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'knowledge', proposed: false },
  },
  'specs.source.meant': {
    targetType: 'requirement_source',
    details: RequirementSourceDetails,
    description: 'A person said which of two a day or an amount means in the passage that a source quotes, such as 03/04/2027. Neither the value nor what it means is in the entry.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'knowledge', proposed: false },
  },
  'specs.source.returned': {
    targetType: 'requirement_source',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, count: Count }),
    description: 'Withdrawn knowledge files that a document quotes count again (TRC-3): with how many of its sources nobody had looked at, and need not any more; the target is the first of them.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', count: 3 },
  },

  // REG-1: the open points of a project (ids, the point's key, codes and counts; never its title, a decision or a quote).
  'specs.open_point.created': {
    targetType: 'open_point',
    details: OpenPointDetails.extend({ state: z.enum(['proposed', 'open']), sides: z.number().int().min(0).max(OPEN_POINT_LIMITS.sidesMax), links: z.number().int().min(0).max(OPEN_POINT_LIMITS.links) }),
    description: 'An open point was added, or proposed by an agent (state `proposed`): how many sides it has and how many specs, documents and places it concerns.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', point: 'OP-12', kind: 'contradiction', state: 'open', sides: 2, links: 1 },
  },
  'specs.open_point.updated': {
    targetType: 'open_point',
    details: OpenPointDetails.extend({ fields: z.array(z.enum(['title', 'note', 'assumed', 'how_to_check', 'if_wrong', 'relied_on_by', 'code', 'owner', 'due', 'bug', 'wording', 'test', 'side'])).min(1).max(13) }),
    description: 'The title, the note, the owner or the date of an open point, or what an assumption says, was changed; RUL-4: the bug of a rule that is to be fixed was filed later, or its new words were suggested; IMP-7: who relies on an oddity, the places of its code or its date were changed, or a test that holds it was planned (the field names only).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', point: 'OP-12', kind: 'contradiction', fields: ['owner', 'due'] },
  },
  'specs.open_point.decided': {
    targetType: 'open_point',
    details: OpenPointDetails.extend({ outcome: z.enum(['accepted', 'decided', 'confirmed', 'wrong', 'keep', 'fix', 'unknown', 'dismissed', 'reopened']), follows_side: z.boolean() }),
    description: 'A person accepted a proposed open point, decided or dismissed one, said that an assumption holds or was wrong, that a rule that looks wrong stays, is to be fixed or is unknown for now (RUL-4), the same of an oddity (IMP-7), or opened one again; `follows_side`: whether the decision is what one of its sides says.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', point: 'OP-12', kind: 'contradiction', outcome: 'decided', follows_side: true },
  },
  'specs.open_point.commented': {
    targetType: 'open_point',
    details: OpenPointDetails,
    description: 'Someone commented on an open point (never the comment).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', point: 'OP-12', kind: 'contradiction' },
  },
  'specs.open_point.linked': {
    targetType: 'open_point',
    details: OpenPointDetails.extend({ to: z.enum(['spec', 'document', 'place']) }),
    description: 'An open point was linked to a spec, a document or a place of one that it concerns.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', point: 'OP-12', kind: 'contradiction', to: 'place' },
  },
  'specs.open_point.unlinked': {
    targetType: 'open_point',
    details: OpenPointDetails.extend({ to: z.enum(['spec', 'document', 'place']) }),
    description: 'A spec, a document or a place was taken off an open point.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', point: 'OP-12', kind: 'contradiction', to: 'spec' },
  },

  // SCP-3: the change requests of a project (ids, the request's key, codes and counts; never a title, a reason, a cost or a name).
  'specs.change_request.created': {
    targetType: 'change_request',
    details: ChangeRequestDetails.extend({ copied_from: ChangeRequestKey.optional() }),
    description: 'A change request was written, or made as a copy of a decided one (`copied_from`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'CR-4' },
  },
  'specs.change_request.updated': {
    targetType: 'change_request',
    details: ChangeRequestDetails.extend({ fields: z.array(z.enum(['title', 'askedBy', 'why', 'what', 'places', 'suggestionIds', 'releaseId', 'effortDays', 'cost', 'newDate', 'dateStays', 'risk'])).min(1).max(12) }),
    description: 'A change request that was not sent yet was changed (the field names only).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'CR-4', fields: ['effortDays', 'cost'] },
  },
  'specs.change_request.deleted': {
    targetType: 'change_request',
    details: ChangeRequestDetails,
    description: 'A change request that was not sent yet was deleted.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'CR-4' },
  },
  'specs.change_request.sent': {
    targetType: 'change_request',
    details: ChangeRequestDetails.extend({ decided_by: z.enum(['project', 'outside']), requirements: Count, specs: Count, work_items: Count, clauses: Count }),
    description: "A change request was sent for decision, by the project's rule or by one person from outside: how many requirements, specs, work items and clauses of a contract its effect names.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'CR-4', decided_by: 'project', requirements: 3, specs: 2, work_items: 5, clauses: 1 },
  },
  'specs.change_request.taken_back': {
    targetType: 'change_request',
    details: ChangeRequestDetails,
    description: 'A change request that waited for its decision was taken back to change it; what was decided so far no longer counts.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'CR-4' },
  },
  'specs.change_request.approval_given': {
    targetType: 'change_request',
    details: ChangeRequestDetails.extend({ decision: z.enum(CHANGE_REQUEST_DECISIONS), outside: z.boolean(), forUserId: Uuid.optional() }),
    description: 'A person accepted a change request that still waits for other people; `forUserId` when a deputy did it for this person (SGN-8).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'CR-4', decision: 'accepted', outside: false },
  },
  'specs.change_request.decided': {
    targetType: 'change_request',
    details: ChangeRequestDetails.extend({ decision: z.enum(CHANGE_REQUEST_DECISIONS), outside: z.boolean(), forUserId: Uuid.optional() }),
    description: 'A change request was accepted, refused or postponed (never the reason); `outside`: by a guest of the organisation (SGN-2); `forUserId` when a deputy did it for this person (SGN-8).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'CR-4', decision: 'accepted', outside: false },
  },
  'specs.change_request.done': {
    targetType: 'change_request',
    details: ChangeRequestDetails.extend({ how: z.enum(['approved', 'person']) }),
    description: 'The change of an accepted request is made: every phase reopened for it is approved again (`approved`), or an Admin or Owner of the project said so (`person`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', request: 'CR-4', how: 'approved' },
  },
  'specs.change_request.exported': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, rows: Count }),
    description: "A project's change requests and urgent fixes were exported as CSV (how many rows).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rows: 12 },
  },
  'specs.change_request.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(['required', 'template'])).min(1).max(2), required: z.boolean(), template_id: Uuid.nullable() }),
    description: 'Whether reopening a phase after a frozen version needs an accepted change request, or which approval template decides them, was changed.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['required'], required: true, template_id: null },
  },

  // SPC-08: product and steering documents, SSK-1's project skills and DOC-1's feature documents (ids, kinds and field names; never a name, title, text or front matter value).
  'specs.project_document.created': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, kind: ProjectDocKind, from_template: z.boolean(), size_bytes: Count, uploaded: z.boolean().optional(), by_agent: z.literal(true).optional() }),
    description: 'A product or steering document, a project skill or a feature document was created (its kind, whether from a starter template, its size, for a skill whether it was uploaded from a file, and whether the person took over a text that an agent wrote).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'steering', from_template: true, size_bytes: 312 },
  },
  // SSK-2: the three writing-rules skills every project has; a new project starts with them, the hourly backfill adds them to older ones.
  'specs.project.writing_rules_added': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, count: z.number().int().min(1).max(3) }),
    description: 'The system added the writing-rules skills a project made before them lacked (how many).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', count: 3 },
  },
  // QAL: Bring skills up to date, one press for all of them (builtin-skills-all.ts).
  'specs.project.builtin_skills_updated': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, updated: z.number().int().min(0).max(200), added: z.number().int().min(0).max(200) }),
    description: "A person brought a project's built-in skills up to date in one step: how many copies that nobody had changed took the text Nexgile ships now, and how many skills were added.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', updated: 19, added: 16 },
  },
  // SSK-3.1: a project's copy of a built-in skill and the newer version the catalogue ships (its source and version, never the text).
  'specs.skill.builtin_updated': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, skill_source: z.string().max(101).regex(/^[a-z0-9][a-z0-9-]{0,49}\/[a-z0-9][a-z0-9-]{0,49}$/), version: z.number().int().min(1) }),
    description: "A person updated a project's copy of a built-in skill to the version Nexgile ships (the source and that version); the text before stays in the document's history.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', skill_source: 'writing-rules/design', version: 2 },
  },
  'specs.skill.builtin_kept': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, skill_source: z.string().max(101).regex(/^[a-z0-9][a-z0-9-]{0,49}\/[a-z0-9][a-z0-9-]{0,49}$/), version: z.number().int().min(1) }),
    description: "A person kept a project's copy of a built-in skill as it is: the notice of that version (and older ones) no longer shows.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', skill_source: 'builtin/plan', version: 3 },
  },
  // SSK-4: a project skill shared through the organisation Skills Library (the library skill's id and versions, never its name or text).
  'specs.skill.published': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, library_skill_id: Uuid, version: z.number().int().min(1), review: z.enum(['pending', 'approved']) }),
    description: "A person published a project skill to the organisation Skills Library as a Specs agent skill: the library skill and the version made, pending review or approved at once (the library's own `skills.version_published` row is written too).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', library_skill_id: '01a2273d-97a2-7000-9e62-918f72541c93', version: 2, review: 'pending' },
  },
  'specs.skill.library_updated': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, library_skill_id: Uuid, version: z.number().int().min(1) }),
    description: "A person updated a project's copy of an organisation library skill to the library's newest approved version (Update from source); the text before stays in the document's history.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', library_skill_id: '01a2273d-97a2-7000-9e62-918f72541c93', version: 3 },
  },
  'specs.skill.library_kept': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, library_skill_id: Uuid, version: z.number().int().min(1) }),
    description: "A person kept a project's copy of an organisation library skill as it is: the notice of that library version (and older ones) no longer shows.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', library_skill_id: '01a2273d-97a2-7000-9e62-918f72541c93', version: 3 },
  },
  'specs.skill.library_merged': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, library_skill_id: Uuid, version: z.number().int().min(1), suggestions: Count, conflicts: Count, skipped: Count }),
    description: "A person merged an organisation library skill's newer version into the project's copy (Merge with mine): how many agent suggestions were made, how many passages both had changed (each with an agent comment) and how many differences were not offered.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', library_skill_id: '01a2273d-97a2-7000-9e62-918f72541c93', version: 3, suggestions: 4, conflicts: 1, skipped: 0 },
  },
  // DSI-1: the API contracts of a spec (ids, sizes and field names; never a file name or its text).
  'specs.contract.created': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, from: z.enum(['text', 'repository', 'starter', 'import']), size_bytes: Count }),
    description: "An API contract (an OpenAPI or AsyncAPI file) was added to a spec: from a file or pasted text, from a connected repository's file, from the small file a new contract starts with, or by an import.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c92', from: 'text', size_bytes: 48210 },
  },
  'specs.contract.updated': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, fields: z.array(z.enum(['name', 'repository'])).min(1).max(2) }),
    description: "An API contract's file name changed, or the repository file it is compared with.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c92', fields: ['repository'] },
  },
  'specs.contract.replaced': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, revision: z.number().int().min(1), size_bytes: Count, before_version_id: Uuid }),
    description: "An API contract's whole text was replaced by a file; the text before is a version of the document.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c92', revision: 7, size_bytes: 48977, before_version_id: '01a2273d-97a2-7000-9e62-918f72541c93' },
  },
  'specs.contract.deleted': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid }),
    description: 'An API contract was taken out of its spec (it is purged 30 days later).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.contract.restored': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid }),
    description: 'A deleted API contract was put back into its spec within 30 days.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.project_document.renamed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, kind: ProjectDocKind, fields: z.array(z.enum(['name', 'title'])).min(1).max(2) }),
    description: "A product or steering document's, a project skill's or a feature document's name (its file or folder name in a repository) or title changed.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'product', fields: ['title'] },
  },
  // RPL-4: the next step of an area on the project's home, dismissed for everyone or shown again (never the area's name).
  'specs.area_step.dismissed': {
    targetType: 'spec_project',
    details: z.strictObject({ answer: z.enum(['stays', 'replaced', 'new']) }),
    description: "The next step of an area of the product was dismissed on the project's home: what happens with the area (never its name).",
    sample: { answer: 'stays' },
  },
  'specs.area_step.restored': {
    targetType: 'spec_project',
    details: z.strictObject({ answer: z.enum(['stays', 'replaced', 'new']) }),
    description: "A dismissed next step of an area of the product shows on the project's home again.",
    sample: { answer: 'stays' },
  },
  // RPO-13: Not now on the offer to keep the documents in step with the code, for the whole project.
  'specs.code_drift_offer.hidden': {
    targetType: 'spec_project',
    details: z.strictObject({ days: z.number().int().positive() }),
    description: 'A person pressed Not now on the offer to check pushes against the project\'s documents (Detect code drift): it stays away for so many days, for everybody in the project.',
    sample: { days: 60 },
  },
  // SWI-1: an automation was offered at the moment when it would have helped, and somebody answered for the project.
  'specs.automation.offer_answered': {
    targetType: 'spec_project',
    details: z.strictObject({ offer: z.enum(['compare', 'design', 'sort']), answer: z.enum(['yes', 'not_now', 'never']) }),
    description: 'A person answered the offer to switch an automation on, for everybody in the project: Switch it on, Not now (two weeks) or Never here.',
    sample: { offer: 'sort', answer: 'not_now' },
  },
  // DOC-2.1: a feature's place in the feature tree (its level, whether it is at the top, whether the siblings' keys were spread again).
  'specs.project_document.moved': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, kind: z.literal('feature'), level: z.number().int().min(1).max(5), top: z.boolean(), spread: z.boolean() }),
    description: 'A feature document was moved in the feature tree: the level it is at now, whether it is at the top, and whether its siblings got new order keys.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'feature', level: 2, top: false, spread: false },
  },
  // DGN-4: a person's word about where a feature lives on the map of the system (how many boxes, never their names)
  'specs.feature.placed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, added: z.number().int().min(0).max(100), removed: z.number().int().min(0).max(100) }),
    description: 'A person said where a feature lives on the map of the system: on how many boxes it was put, and from how many it was taken.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', added: 1, removed: 0 },
  },
  'specs.project_document.deleted': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, kind: ProjectDocKind }),
    description: 'A product or steering document, a project skill or a feature document was deleted; it is purged after 30 days and its name stays taken until then.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'steering' },
  },
  'specs.project_document.restored': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, kind: ProjectDocKind }),
    description: 'A deleted product or steering document, project skill or feature document is there again: a person restored it within its 30 days, or took back a proposal of **Improve our skills** (LRN-5).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'skill' },
  },
  'specs.steering.front_matter_changed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, kind: ProjectDocKind, revision: z.number().int().min(1), fields: z.array(z.enum(FRONT_MATTER_FIELDS)).min(1).max(FRONT_MATTER_FIELDS.length) }),
    description: "A product or steering document's front matter changed: which fields (inclusion, file patterns, description, name, other keys), never their values.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'steering', revision: 4, fields: ['inclusion', 'fileMatchPattern'] },
    },

  // SPC-09: system design documents (ids, scope and field names; never a name, title, export path or text).
  'specs.design_document.created': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, scope: DesignScope, repository_id: Uuid.nullable(), default_export_path: z.boolean(), size_bytes: Count, by_agent: z.literal(true).optional() }),
    description: 'A system design document was created from its scope\'s template (its scope, repository, whether it exports to the default path, its size, and whether the person took over a text that an agent wrote).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', scope: 'service', repository_id: '01a2273d-97a2-7000-9e62-918f72541c92', default_export_path: true, size_bytes: 702 },
  },
  'specs.design_document.updated': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(['name', 'title', 'scope', 'category', 'feature', 'export_path', 'repository'])).min(1).max(7) }),
    description: "A system design document's name, title, scope, category (DOC-3), export path or repository changed (the field names only).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['title', 'scope'] },
  },
  'specs.design_document.export_path_changed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, repository_id: Uuid.nullable(), repository_changed: z.boolean() }),
    description: 'The file a system design document is exported to changed: another path, or another connected repository (never the path itself).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', repository_id: '01a2273d-97a2-7000-9e62-918f72541c92', repository_changed: false },
  },
  'specs.design_document.deleted': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, scope: DesignScope }),
    description: 'A system design document was deleted; it is purged after 30 days and its name and export path stay taken until then.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', scope: 'module' },
  },
  'specs.design_document.restored': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, scope: DesignScope }),
    description: 'A person restored a deleted system design document within its 30 days.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', scope: 'module' },
  },
  // RPO-10: the release a project document describes.
  'specs.document.release_changed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, release_id: Uuid.nullable(), previous_release_id: Uuid.nullable() }),
    description: 'A project document was said to describe a release, whose code its links are then checked at, or the project as it is today again (the two releases).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', release_id: '01a2273d-97a2-7000-9e62-918f72541c93', previous_release_id: null },
  },
  // DOC-5: document templates (the type and sizes; never the text).
  'specs.template.updated': {
    targetType: 'spec_template',
    details: z.strictObject({ project_id: Uuid, template_type: TemplateType, size_bytes: Count }),
    description: "A project's template of a document type was saved: new documents of that type start from it (its type and size).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', template_type: 'spec-requirements', size_bytes: 812 },
  },
  'specs.template.reset': {
    targetType: 'spec_template',
    details: z.strictObject({ project_id: Uuid, template_type: TemplateType }),
    description: "A project's template of a document type was reset to the built-in text.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', template_type: 'spec-requirements' },
  },
  'specs.template.copied': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, count: Count }),
    description: "A new project copied the organisation's templates as its own (how many).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', count: 3 },
  },
  // GRN-9: a project's writing standard for requirements documents (the switches; nothing written in a document).
  'specs.writing_standard.updated': {
    targetType: 'spec_project',
    details: z.strictObject({
      project_id: Uuid,
      changed: z.array(z.enum(['requirement_ids', 'terminology', 'behaviour_rules', 'language', 'source_required'])).min(1).max(5),
      requirement_ids: z.enum(['numbered', 'stable']),
      terminology: z.boolean(),
      behaviour_rules: z.boolean(),
      language: z.enum(SPEC_LANGUAGES),
      // TRC-7; absent in what was recorded before it
      source_required: z.boolean().optional(),
    }),
    description: "A project's writing standard for requirements was saved: stable or numbered IDs, the Terminology and Behaviour and rules sections of new requirements documents, the language of new documents, and whether every requirement needs a source.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', changed: ['requirement_ids'], requirement_ids: 'stable', terminology: false, behaviour_rules: false, language: 'en', source_required: false },
  },
  'specs.org_template.updated': {
    targetType: 'organization',
    details: z.strictObject({ template_type: TemplateType, size_bytes: Count }),
    description: 'An organisation template of a document type was saved: projects created afterwards copy it (its type and size).',
    sample: { template_type: 'work-item', size_bytes: 240 },
  },
  'specs.org_template.reset': {
    targetType: 'organization',
    details: z.strictObject({ template_type: TemplateType }),
    description: 'An organisation template was reset to the built-in text; projects that copied it keep their copy.',
    sample: { template_type: 'work-item' },
  },

  // DSI-4: the terms of a project and of its organisation (the language, the state and the changed fields; never a word).
  'specs.term.created': {
    targetType: 'spec_term',
    details: z.strictObject({ project_id: Uuid, language: TermLanguage, state: TermState }),
    description: 'A term was added to a project, or proposed by the agent (state `proposed`; its language and state, never the word).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', language: 'en', state: 'agreed' },
  },
  'specs.term.updated': {
    targetType: 'spec_term',
    details: z.strictObject({ project_id: Uuid, language: TermLanguage, state: TermState, fields: z.array(TermFieldName).min(1).max(9) }),
    description: "A project's term was changed or agreed (the field names only).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', language: 'en', state: 'agreed', fields: ['meaning', 'state'] },
  },
  'specs.term.deleted': {
    targetType: 'spec_term',
    details: z.strictObject({ project_id: Uuid, language: TermLanguage, state: TermState }),
    description: 'A term of a project was deleted (or a proposed one was not taken).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', language: 'en', state: 'proposed' },
  },
  'specs.org_term.created': {
    targetType: 'spec_term',
    details: z.strictObject({ language: TermLanguage, state: TermState }),
    description: "A term was added to the organisation's list, the base of every project's.",
    sample: { language: 'de', state: 'agreed' },
  },
  'specs.org_term.updated': {
    targetType: 'spec_term',
    details: z.strictObject({ language: TermLanguage, state: TermState, fields: z.array(TermFieldName).min(1).max(9) }),
    description: "A term of the organisation's list was changed (the field names only).",
    sample: { language: 'de', state: 'agreed', fields: ['avoid'] },
  },
  'specs.org_term.deleted': {
    targetType: 'spec_term',
    details: z.strictObject({ language: TermLanguage, state: TermState }),
    description: "A term of the organisation's list was deleted.",
    sample: { language: 'fr', state: 'agreed' },
  },

  // SCP-5: an organisation's changes to the catalogue of quality targets (the entry's id and the changed fields; never its words).
  'specs.quality_entry.created': {
    targetType: 'quality_entry',
    details: z.strictObject({ hidden: z.boolean() }),
    description: "An entry of the organisation's own was added to its quality targets.",
    sample: { hidden: false },
  },
  'specs.quality_entry.updated': {
    targetType: 'quality_entry',
    details: z.strictObject({ of: z.enum(['product', 'organisation']), hidden: z.boolean(), fields: z.array(QualityEntryFieldName).min(1).max(10) }),
    description: "An entry of the organisation's quality targets was changed, hidden or shown (the field names only; `words`: back to the product's words).",
    sample: { of: 'product', hidden: true, fields: ['hidden'] },
  },
  'specs.quality_entry.reset': {
    targetType: 'quality_entry',
    details: z.strictObject({ of: z.enum(['product', 'organisation']) }),
    description: "The organisation's change to a quality target of the product was taken back, or an entry of its own was deleted.",
    sample: { of: 'organisation' },
  },

  // RPO-16: the same capability in several projects (ids, answers and counts; never a title, a rule or a sentence of the agent).
  'specs.feature_pair.answered': {
    targetType: 'spec_document',
    details: z.strictObject({ other_document_id: Uuid, answer: z.enum(COMPARISON_ANSWERS) }),
    description: 'Somebody said that two features of different projects are not the same, or took that back (`open`; `same`: they are the same after all). The target is one of the two, `other_document_id` the other.',
    sample: { other_document_id: '01a2273d-97a2-7000-9e62-918f72541c92', answer: 'different' },
  },
  'specs.feature_comparison.changed': {
    targetType: 'feature_comparison',
    details: z.strictObject({ change: z.enum(COMPARISON_CHANGES), features: Count.optional(), rows: Count.optional(), different: Count.optional() }),
    description:
      'A comparison of the same capability in several projects was made, got a feature or lost one, was given to an agent, got its table, was downloaded or deleted, by the person of the entry or by the service. `features`: those it is about, or that came or went; `rows`: those of its table; `different`: those where the systems differ.',
    sample: { change: 'compared', rows: 24, different: 7 },
  },

  // SCP-12: the topics a project's documents should speak of (ids, states and counts; never a note, a reason or a topic's words).
  'specs.own_topic.created': {
    targetType: 'own_topic',
    details: z.strictObject({}),
    description: "A topic of the organisation's own was added to the list that projects are checked against.",
    sample: {},
  },
  'specs.own_topic.updated': {
    targetType: 'own_topic',
    details: z.strictObject({ fields: z.array(z.enum(['name', 'question', 'examples', 'systems', 'words'])).min(1).max(5) }),
    description: "A topic of the organisation's own was changed (the field names only).",
    sample: { fields: ['question'] },
  },
  'specs.own_topic.deleted': {
    targetType: 'own_topic',
    details: z.strictObject({ projects: Count }),
    description: "A topic of the organisation's own was deleted, with what projects said about it (in how many projects).",
    sample: { projects: 2 },
  },
  'specs.topics.systems_set': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, systems: z.array(z.enum(QUALITY_ENTRY_SYSTEMS)).min(1).max(QUALITY_ENTRY_SYSTEMS.length) }),
    description: 'A person chose which kinds of system a project is, so which topics its documents should speak of.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', systems: ['web_shop'] },
  },
  'specs.topics.checked': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, covered: Count, partly: Count, missing: Count, not_relevant: Count }),
    description: "The agent checked topics of a project's documents (how many it found covered, partly covered, missing or not relevant).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', covered: 14, partly: 3, missing: 5, not_relevant: 1 },
  },
  'specs.topic.excluded': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, topic: TopicName }),
    description: 'A person said that a topic does not matter in a project (the topic; never the reason).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', topic: 'printing' },
  },
  'specs.topic.included': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, topic: TopicName }),
    description: 'A person took back that a topic does not matter in a project.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', topic: 'printing' },
  },
  'specs.topic.point_set': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, topic: TopicName, point: z.number().int().min(1).optional() }),
    description: 'An open point was linked to a topic of a project, or taken away from it (no `point`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', topic: 'audit', point: 12 },
  },

  // DPH-3: the cases that every requirement goes through, and how a requirement stands with them (ids and counts; never a case's words, a requirement or a reason).
  'specs.requirement_cases.updated': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, cases: Count, on: Count, own: Count, reworded: Count }),
    description: "A person changed a project's list of cases: how many it has, how many are on, how many are its own and how many of ours have other words.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', cases: 14, on: 12, own: 1, reworded: 0 },
  },
  'specs.requirement_cases.reset': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid }),
    description: "A person gave up a project's own list of cases: it follows its organisation's again, or ours.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.org_requirement_cases.updated': {
    targetType: 'organization',
    details: z.strictObject({ cases: Count, on: Count, own: Count, reworded: Count }),
    description: "The organisation's list of cases was changed, which every project without a list of its own follows.",
    sample: { cases: 15, on: 15, own: 2, reworded: 1 },
  },
  'specs.org_requirement_cases.reset': {
    targetType: 'organization',
    details: z.strictObject({}),
    description: "The organisation's list of cases was given up; our list holds again.",
    sample: {},
  },
  'specs.requirement_case.said': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, anchor: RequirementAnchor, case_id: CaseName, state: z.enum(['not_needed', 'question', 'open']) }),
    description: 'A person said that a case is not needed for a requirement or asked somebody about it, or took that back (`open`). The number of the requirement and the case; never the reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', anchor: 'REQ-CHK-003', case_id: 'two_at_once', state: 'not_needed' },
  },
  'specs.requirement_case.checked': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, requirements: Count, answered: Count, questions: Count, not_needed: Count, missing: Count }),
    description: 'An agent looked which cases the requirements of a page answer: how many requirements, and how many of their cases are answered, asked, not needed or missing.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', requirements: 3, answered: 24, questions: 4, not_needed: 9, missing: 2 },
  },

  // SCP-10: the variants of a project (counts only: a variant can be a customer, so never a name or a code).
  'specs.variants.changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, dimensions: Count, variants: Count }),
    description: 'A person changed for which countries, customers or editions a project is written (in how many ways it differs, and how many variants there are; never their names).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', dimensions: 1, variants: 4 },
  },

  // SCP-11: what fits before a date (ids, importances and counts; never a requirement's words or who said so).
  'specs.scope.changed': {
    targetType: 'spec_document',
    details: z.strictObject({
      project_id: Uuid,
      fields: z.array(z.enum(['importance', 'value', 'effort', 'saidBy', 'needs'])).min(1).max(5),
      from: ScopeColumn.optional(),
      to: ScopeColumn.optional(),
    }),
    description: 'A person changed what stands beside a requirement: its importance (from which to which), value, effort, who said so, or what it needs.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['importance'], from: 'must', to: 'not_now' },
  },
  'specs.scope.plan_set': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid.optional(), release_id: Uuid.optional(), capacity_days: z.number().min(0).optional(), until: z.iso.date().optional() }),
    description: 'A person said how many days there are for a spec or a release, or by when a spec has to be ready.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', capacity_days: 40, until: '2027-03-31' },
  },
  'specs.scope.cut_taken': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid.optional(), release_id: Uuid.optional(), left_out: Count, returned: Count, capacity_days: z.number().min(0) }),
    description: 'A person took the proposed cut of a spec or a release: how many requirements became "not now", and how many came back because others need them.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', release_id: '01a2273d-97a2-7000-9e62-918f72541c91', left_out: 10, returned: 1, capacity_days: 40 },
  },
  'specs.scope.cut_undone': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid.optional(), release_id: Uuid.optional(), restored: Count }),
    description: 'A person took back the cuts of a spec or a release: how many requirements are as important as before.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', release_id: '01a2273d-97a2-7000-9e62-918f72541c91', restored: 11 },
  },
  'specs.scope.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, small_days: z.number().positive(), medium_days: z.number().positive(), large_days: z.number().positive(), must_share: z.number().int().min(1).max(100) }),
    description: 'A project changed the days that S, M and L stand for, or the share of "must" its Scope boards warn at.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', small_days: 1, medium_days: 3, large_days: 8, must_share: 60 },
  },

  // SCP-14: the goals of a project and what serves them (ids and counts; never a goal, a requirement or a reason).
  'specs.goals.changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, added: Count, changed: Count, removed: Count }),
    description: 'A product document was stored with other goals than before: how many are new, have other words or are gone. What one person writes within an hour is one entry for each goal.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', added: 0, changed: 1, removed: 1 },
  },
  'specs.goals.explained': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, goal_id: Uuid, change_id: Uuid, has_reason: z.boolean() }),
    description: 'A person wrote why a goal changed, or took the reason away (never the reason).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', goal_id: '01a2273d-97a2-7000-9e62-918f72541c91', change_id: '01a2273d-97a2-7000-9e62-918f72541c92', has_reason: true },
  },
  'specs.goals.proposed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, proposed: Count }),
    description: 'An agent proposed which goals requirements serve; each waits for a person.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', proposed: 20 },
  },
  'specs.goals.decided': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, action: z.enum(['link', 'unlink', 'accept', 'decline', 'keep', 'change', 'drop', 'reopen']), requirements: Count, goal_id: Uuid.optional() }),
    description: 'A person said which goal requirements serve, answered what an agent proposed, or decided what becomes of requirements whose goal changed: how many, and the goal they were linked to or kept for.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', action: 'keep', requirements: 21, goal_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.goals.work_decided': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, action: z.enum(['cancel', 'keep']), items: Count }),
    description: 'A person cancelled open work items that were only for dropped requirements, or said that they stay. A cancelled one has its own entry too.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', action: 'cancel', items: 3 },
  },

  // SCP-6: questions for each role (ids, counts, days and outcomes; never a question, an answer, an address or a name).
  'specs.question_set.created': {
    targetType: 'question_set',
    details: z.strictObject({ project_id: Uuid, questions: Count, people: Count }),
    description: 'A set of questions for a role was written: by a person as a draft, or by an agent as a proposal. How many questions it has and people it names.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', questions: 10, people: 1 },
  },
  'specs.question_set.deleted': {
    targetType: 'question_set',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A set of questions that was never sent was deleted.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.question_set.sent': {
    targetType: 'question_set',
    details: z.strictObject({ project_id: Uuid, questions: z.number().int().min(1), people: z.number().int().min(1), outside: Count, due_on: z.iso.date() }),
    description: 'A set of questions was sent: how many questions, to how many people, how many of them outside the organisation, and the last day of an answer.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', questions: 10, people: 2, outside: 1, due_on: '2027-01-15' },
  },
  'specs.question_set.answered': {
    targetType: 'question_set',
    details: z.strictObject({ project_id: Uuid, again: z.boolean() }),
    description: 'A person who was asked answered all their questions of a set; `again`: they had before, and others were added since, or they changed an answer.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', again: false },
  },
  'specs.question_set.closed': {
    targetType: 'question_set',
    details: z.strictObject({ project_id: Uuid, early: z.boolean(), missing: Count }),
    description: 'A set of questions was closed: by a person (`early`), or because its last day was over. How many answers were missing.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', early: false, missing: 3 },
  },
  'specs.question_set.reminded': {
    targetType: 'question_set',
    details: z.strictObject({ project_id: Uuid, outside: z.boolean() }),
    description: 'Somebody reminded a person of the questions that wait for them; `outside`: the person is not of the organisation, and got an email. The reminders that go out by themselves are not recorded.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', outside: true },
  },
  'specs.question_set.until_changed': {
    targetType: 'question_set',
    details: z.strictObject({ project_id: Uuid, due_on: z.iso.date(), reopened: z.boolean() }),
    description: 'A sent set of questions got another last day; `reopened`: it was closed and is answered again.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', due_on: '2027-01-22', reopened: true },
  },
  'specs.question_set.people_changed': {
    targetType: 'question_set',
    details: z.strictObject({ project_id: Uuid, added: Count, removed: Count, outside: z.boolean(), passed_on: z.boolean() }),
    description: 'Somebody was added to a set of questions that was sent, or taken out of it; `outside`: they are not of the organisation; `passed_on`: a person who was asked said that they know.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', added: 1, removed: 0, outside: false, passed_on: false },
  },
  'specs.question.settled': {
    targetType: 'question_set',
    details: z.strictObject({ project_id: Uuid, outcome: z.enum(['requirement', 'open_point', 'settled']), answers: Count, by_itself: z.boolean() }),
    description: 'What became of the answers to a question: a requirement was suggested, an open point was made or got a comment, or a person settled it. `by_itself`: the answers differ, and the point was made without a person.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', outcome: 'open_point', answers: 2, by_itself: true },
  },

  // SCP-1: the demands of a tender, a contract or a regulation (ids, counts and states; never the source's words or an answer).
  'specs.demand_list.created': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, kind: DemandListKindName, sections: Count, is_limited: z.boolean().optional() }),
    description: 'A list of demands was made from knowledge files (its kind, in how many sections its source is read, and with `is_limited` whether it is for named people alone).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'tender', sections: 42, is_limited: false },
  },
  'specs.demand_list.people_changed': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, is_limited: z.boolean(), people: Count, added: Count, removed: Count }),
    description: 'A list of demands is for named people alone now, for other ones, or for everybody again (`is_limited: false`): how many people, and how many of them are new or were taken off. Its files are read by the same people. Whoever manages the project can do it without being one of them.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', is_limited: true, people: 4, added: 1, removed: 0 },
  },
  'specs.contract_scope.marked': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, mark: z.enum([...CONTRACT_SCOPE_MARKS, 'none']), features: Count, specs: Count, work_items: Count }),
    description: 'A person said why features, specs or work items are done that no clause of a contract asks for (how many of each), or took that back (`none`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', mark: 'goodwill', features: 0, specs: 2, work_items: 1 },
  },
  'specs.demand_list.updated': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(['name', 'kind', 'source'])).min(1).max(3) }),
    description: 'A list of demands got another name or kind, or another address or date of its official text (the field names only).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['name'] },
  },
  'specs.demand_list.deleted': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, kind: DemandListKindName, demands: Count }),
    description: 'A list of demands was deleted with its answers (how many demands counted in it).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'tender', demands: 300 },
  },
  'specs.demand_list.edition_started': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, edition: z.number().int().min(2), sections: Count, same_sections: Count }),
    description: 'A newer version of the source of a list of demands is read (`same_sections`: the ones with the same text as before, which are not read again).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', edition: 2, sections: 42, same_sections: 30 },
  },
  'specs.demands.found': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, sections: Count, found: Count }),
    description: 'The agent or a person read sections of the source of a list of demands (how many demands wait for a decision because of it).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', sections: 1, found: 7 },
  },
  'specs.demands.decided': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, decision: z.enum(DEMAND_DECISIONS), added: Count, changed: Count, dropped: Count }),
    description: 'A person accepted or declined found demands, or changes between two versions of the source, or took back declined demands (`restore`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', decision: 'accept', added: 3, changed: 12, dropped: 2 },
  },
  'specs.demand.created': {
    targetType: 'demand',
    details: z.strictObject({ project_id: Uuid, list_id: Uuid }),
    description: 'A person added a demand to a list by hand.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.demand.updated': {
    targetType: 'demand',
    details: z.strictObject({ project_id: Uuid, list_id: Uuid, state: DemandStateName, fields: z.array(DemandFieldName).min(1).max(11) }),
    description: "A project's answer to a demand changed (its state and the field names; never the answer).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91', state: 'met', fields: ['state', 'answer'] },
  },
  'specs.demands.changed': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, demands: Count, fields: z.array(DemandFieldName).min(1).max(7), is_undo: z.boolean() }),
    description: "A project's answers to many demands changed in one step (how many, and the field names; `is_undo`: an earlier change was taken back).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', demands: 50, fields: ['state'], is_undo: false },
  },
  'specs.demands.reopened': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, opened: Count, restored: Count }),
    description: 'Requirements of a document were deleted, so the demands they answered are open again; or they are there again, and so is the state of their demands (`restored`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', opened: 3, restored: 0 },
  },
  'specs.demand.requirement_linked': {
    targetType: 'demand',
    details: z.strictObject({ project_id: Uuid, list_id: Uuid, document_id: Uuid }),
    description: 'A person linked a demand to a requirement that answers it (the document of the requirement).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91', document_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.demand.requirement_unlinked': {
    targetType: 'demand',
    details: z.strictObject({ project_id: Uuid, list_id: Uuid, document_id: Uuid }),
    description: 'A person took a requirement away from a demand (the document of the requirement).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91', document_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.demands.requirements_proposed': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, proposed: Count }),
    description: 'The agent proposed requirements that answer demands of a list (how many wait for a decision because of it).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', proposed: 20 },
  },
  'specs.demands.requirements_decided': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, decision: z.enum(['accept', 'decline']), requirements: Count }),
    description: 'A person accepted or declined proposed requirements of demands.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', decision: 'accept', requirements: 20 },
  },
  'specs.demand_list.exported': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid, format: z.enum(['csv', 'xlsx']), demands: Count }),
    description: "A person downloaded the demands of a list with their answers, as CSV or filled into a copy of the customer's Excel file (how many demands).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', format: 'xlsx', demands: 300 },
  },

  // SCP-7: the controls of a regulation (ids, kinds and dates; never a control's words, a title or an address).
  'specs.demand_list.taken_up': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A project uses a list of controls that belongs to the organisation.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.demand_list.left': {
    targetType: 'demand_list',
    details: z.strictObject({ project_id: Uuid }),
    description: "A project stopped using a list of the organisation: its answers, requirements and proofs for the list were deleted.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.control_proof.added': {
    targetType: 'demand',
    details: ControlProofDetails,
    description: 'A person added a proof to a control (what it is, and until when it is good).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91', proof_id: '01a2273d-97a2-7000-9e62-918f72541c93', kind: 'file', good_until: '2027-06-30' },
  },
  'specs.control_proof.changed': {
    targetType: 'demand',
    details: ControlProofDetails,
    description: 'A person renewed a proof of a control or gave it another title.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91', proof_id: '01a2273d-97a2-7000-9e62-918f72541c93', kind: 'file', good_until: '2027-06-30' },
  },
  'specs.control_proof.deleted': {
    targetType: 'demand',
    details: ControlProofDetails,
    description: 'A person took a proof away from a control.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91', proof_id: '01a2273d-97a2-7000-9e62-918f72541c93', kind: 'file', good_until: '2027-06-30' },
  },
  'specs.control.checked': {
    targetType: 'demand',
    details: z.strictObject({ project_id: Uuid, list_id: Uuid }),
    description: 'A person looked at a control whose words had changed: its requirements and proofs still hold.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },

  // DOC-3: a project's design categories (ids and counts; never a name or a starting text).
  'specs.design_category.created': {
    targetType: 'spec_design_category',
    details: z.strictObject({ project_id: Uuid, starting_text_chars: Count }),
    description: 'A project admin added a design category (the length of its starting text).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', starting_text_chars: 240 },
  },
  'specs.design_category.updated': {
    targetType: 'spec_design_category',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(['name', 'starting_text'])).min(1).max(2) }),
    description: "A design category's name or starting text changed (the field names only); its documents keep their text.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['starting_text'] },
  },
  'specs.design_category.deleted': {
    targetType: 'spec_design_category',
    details: z.strictObject({ project_id: Uuid, documents: Count }),
    description: 'A design category was deleted; its documents (how many) stay, without a category.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', documents: 2 },
  },

  // SPC-05: threaded comments (ids, source and counts; never their text).
  'specs.comment.thread_created': {
    targetType: 'spec_comment_thread',
    // RVW-1: what is wrong with its passage, of a finding
    details: CommentDetails.extend({ kind: FindingKind.optional() }),
    description: 'A comment thread was started on a document (by a person, an agent, an MCP client or an API token), with its kind when it says what is wrong.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', thread_id: '01a2273d-97a2-7000-9e62-918f72541c92', anchor: 'range', comment_id: '01a2273d-97a2-7000-9e62-918f72541c93', source: 'person', body_chars: 42, mentions: 1 },
  },
  'specs.comment.replied': {
    targetType: 'spec_comment',
    details: CommentDetails,
    description: 'A reply was added to a comment thread.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', thread_id: '01a2273d-97a2-7000-9e62-918f72541c92', anchor: 'range', comment_id: '01a2273d-97a2-7000-9e62-918f72541c93', source: 'person', body_chars: 42, mentions: 1 },
  },
  'specs.comment.edited': {
    targetType: 'spec_comment',
    details: CommentDetails,
    description: 'The author changed their comment.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', thread_id: '01a2273d-97a2-7000-9e62-918f72541c92', anchor: 'range', comment_id: '01a2273d-97a2-7000-9e62-918f72541c93', source: 'person', body_chars: 42, mentions: 1 },
  },
  'specs.comment.deleted': {
    targetType: 'spec_comment',
    details: CommentDetails,
    description: 'A comment was deleted: its text and mentions are gone, its author and time stay.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', thread_id: '01a2273d-97a2-7000-9e62-918f72541c92', anchor: 'range', comment_id: '01a2273d-97a2-7000-9e62-918f72541c93', source: 'person', body_chars: 0, mentions: 0 },
  },
  'specs.comment.resolved': {
    targetType: 'spec_comment_thread',
    // EDT-8: the rating given with it, on a thread an agent started (a rating given to a resolved thread records one too)
    details: CommentThreadDetails.extend({ rating: z.enum(['up', 'down']).optional() }),
    description: 'A comment thread was resolved; on a thread an agent started, with the rating given (useful or not).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', thread_id: '01a2273d-97a2-7000-9e62-918f72541c92', anchor: 'range', rating: 'up' },
  },
  'specs.comment.reopened': {
    targetType: 'spec_comment_thread',
    details: CommentThreadDetails,
    description: 'A resolved comment thread was opened again.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', thread_id: '01a2273d-97a2-7000-9e62-918f72541c92', anchor: 'range' },
  },
  'specs.comment.audience_changed': {
    targetType: 'spec_comment_thread',
    details: CommentThreadDetails.extend({ members_only: z.boolean() }),
    description: 'Somebody changed who reads a comment thread: members only, or everybody who reads the document, guests too.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', thread_id: '01a2273d-97a2-7000-9e62-918f72541c92', anchor: 'range', members_only: true },
  },
  'specs.comment.kind_changed': {
    targetType: 'spec_comment_thread',
    details: CommentThreadDetails.extend({ kind: KindOfThread, was: KindOfThread }),
    description: 'A person set, changed or took away the kind of a comment thread (what is wrong with its passage); none is a normal comment.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', thread_id: '01a2273d-97a2-7000-9e62-918f72541c92', anchor: 'range', kind: 'missing', was: 'unclear' },
  },
  'specs.comment.orphaned': {
    targetType: 'spec_comment_thread',
    details: CommentThreadDetails,
    description: 'The text a comment thread was on was removed from the document; the thread stays listed with its quote.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', thread_id: '01a2273d-97a2-7000-9e62-918f72541c92', anchor: 'range' },
  },
  // SPC-07: approvals of a spec's phases (ids, phases, codes and counts; never a note or a reason).
  'specs.phase.approval_added': {
    targetType: 'approval',
    details: z.strictObject({
      specId: Uuid,
      phase: SpecPhase,
      approvalId: Uuid,
      versionId: Uuid,
      count: Count,
      required: ApprovalsInAll,
      stepId: ApprovalStepKey.optional(),
      forUserId: Uuid.optional(),
      guestId: Uuid.optional(),
      signatureId: Uuid.optional(),
      contracts: Count.optional(),
      breaking_changes: Count.optional(),
      reasons: Count.optional(),
    }),
    description:
      "A person approved a spec's phase (one approval, bound to an `approval` version of the document); `count` of `required` open approvals, over all steps; `stepId` for a phase with steps, `forUserId` when a deputy gave it for this person (SGN-8), `guestId` when a guest of the organisation gave it (SGN-2), `signatureId` when they signed it after signing in again (SGN-11). For a Design phase with API contracts: how many of them, their breaking changes against the last approved versions and how many reasons were given (never a reason's text).",
    sample: { specId: '01a2273d-97a2-7000-9e62-918f72541c97', phase: 'requirements', approvalId: '01a2273d-97a2-7000-9e62-918f72541c98', versionId: '01a2273d-97a2-7000-9e62-918f72541c99', count: 1, required: 2 },
  },
  'specs.phase.approved': {
    targetType: 'approval',
    details: z.strictObject({ specId: Uuid, phase: SpecPhase, versionId: Uuid, people: Count.optional() }),
    description: "A spec's phase is approved (its open approvals reached the policy's count): the document is locked at the version named; `people` approved it.",
    sample: { specId: '01a2273d-97a2-7000-9e62-918f72541c97', phase: 'requirements', versionId: '01a2273d-97a2-7000-9e62-918f72541c99', people: 2 },
  },
  'specs.phase.approval_withdrawn': {
    targetType: 'approval',
    details: z.strictObject({ specId: Uuid, phase: SpecPhase, approvalId: Uuid, reason: z.enum(['withdrawn', 'reopened', 'approver_removed', 'policy_changed', 'sent_back', 'text_changed']), count: Count, required: ApprovalsInAll }),
    description: 'An approval of a phase was withdrawn: by the approver, by a reopen, because the approver may no longer approve, or because it fits no open step of a changed policy.',
    sample: { specId: '01a2273d-97a2-7000-9e62-918f72541c97', phase: 'requirements', approvalId: '01a2273d-97a2-7000-9e62-918f72541c98', reason: 'approver_removed', count: 0, required: 2 },
  },
  'specs.phase.reopened': {
    targetType: 'approval',
    details: z.strictObject({ specId: Uuid, phase: SpecPhase, reopenId: Uuid, cause: z.enum(['person', 'suggestion']), withdrawn: Count, phases: z.array(SpecPhase).max(4), changeRequest: ChangeRequestKey.optional(), urgentFixId: Uuid.optional(), forUserId: Uuid.optional() }),
    description: 'A phase was reopened (by Reopen, or by accepting a suggestion on its approved document): it and every later phase need approval again. `changeRequest` or `urgentFixId`: the accepted change request (SCP-3) or the urgent fix it was reopened for; `forUserId` when a deputy did it for this person (SGN-8).',
    sample: { specId: '01a2273d-97a2-7000-9e62-918f72541c97', phase: 'requirements', reopenId: '01a2273d-97a2-7000-9e62-918f72541c9a', cause: 'person', withdrawn: 2, phases: ['requirements', 'design'] },
  },
  'specs.phase.sent_back': {
    targetType: 'approval',
    details: z.strictObject({ specId: Uuid, phase: SpecPhase, sendBackId: Uuid, stepId: ApprovalStepKey, threadId: Uuid, withdrawn: Count, forUserId: Uuid.optional() }),
    description: 'An approval step sent an open phase back (SGN-1); the reason is the comment thread named. `withdrawn`: the approvals the policy withdrew with it; `forUserId` when a deputy did it for this person (SGN-8).',
    sample: { specId: '01a2273d-97a2-7000-9e62-918f72541c97', phase: 'requirements', sendBackId: '01a2273d-97a2-7000-9e62-918f72541c9a', stepId: 'security', threadId: '01a2273d-97a2-7000-9e62-918f72541c9b', withdrawn: 1 },
  },
  'specs.phase.review_requested': {
    targetType: 'approval',
    details: z.strictObject({ specId: Uuid, phase: SpecPhase, requestId: Uuid, recipients: Count }),
    description: 'Someone asked people who may approve to review a phase.',
    sample: { specId: '01a2273d-97a2-7000-9e62-918f72541c97', phase: 'design', requestId: '01a2273d-97a2-7000-9e62-918f72541c9b', recipients: 2 },
  },
  'specs.rehearsal.added': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, rehearsal_id: Uuid, checks: Count, failed: Count, held: z.boolean() }),
    description: 'A rehearsal of a spec that moves data was entered (RPL-2): how many checks it has, how many of them did not hold, and whether every one held. Never a name or a value.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rehearsal_id: '01a2273d-97a2-7000-9e62-918f72541c9c', checks: 12, failed: 1, held: false },
  },
  'specs.rehearsal.deleted': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, rehearsal_id: Uuid, left: Count }),
    description: 'A rehearsal of a spec that moves data was deleted (RPL-2), and how many the spec has left.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rehearsal_id: '01a2273d-97a2-7000-9e62-918f72541c9c', left: 2 },
  },
  'specs.approval_policy.changed': {
    targetType: 'approval',
    details: z.strictObject({
      specId: Uuid,
      fields: z.array(z.enum(['approverRoles', 'approvers', 'required', 'blockOnOpenComments', 'blockOnPendingSuggestions', 'blockOnOpenPoints', 'blockOnAssumptions', 'requireImpactLookedAt', 'signature', 'requireBreakingChangeReasons', 'requireBreakingChangePlans', 'blockOnChangedSources', 'requireRehearsal', 'steps', 'phases', 'allowSamePerson', 'earlierApprovals', 'remindAfterDays'])).min(1).max(18),
      approverRoles: z.array(z.enum(['owner', 'admin', 'editor'])).max(3),
      approvers: Count,
      required: ApprovalsRequired,
      withdrawn: Count,
      steps: z.number().int().min(1).max(10).optional(),
    }),
    description: "A spec's approval policy changed (which fields; the roles, how many people are named and the count required); `withdrawn` open approvals it no longer counts; `steps`: how many steps it has, when it has any.",
    sample: { specId: '01a2273d-97a2-7000-9e62-918f72541c97', fields: ['required'], approverRoles: ['owner', 'admin'], approvers: 1, required: 2, withdrawn: 0 },
  },
  // DBR-1.2: exports of a database kept as code. Never the text of a routine, nor a value that was hidden.
  'specs.code_import.version_added': {
    targetType: 'spec_code_import',
    details: z.strictObject({ project_id: Uuid, version: z.number().int().min(1), database: z.string().max(200), objects: Count, unreadable: Count, masked: Count, bytes: Bytes }),
    description: "The export of a database was imported into a project as code: which version of the import it is, the database's name, how many objects it has, how many of them cannot be read, how many values were hidden, and the size of the upload.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 2, database: 'shop', objects: 1_240, unreadable: 3, masked: 2, bytes: 4_812_331 },
  },
  'specs.code_import.deleted': {
    targetType: 'spec_code_import',
    details: z.strictObject({ project_id: Uuid, versions: Count }),
    description: 'An imported database was deleted from a project, with its files, its repository and every version.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', versions: 2 },
  },
  // RPO-17: code uploaded as an archive. Never what a person called it, nor the name of a file.
  'specs.code_upload.version_added': {
    targetType: 'spec_code_import',
    details: z.strictObject({ project_id: Uuid, version: z.number().int().min(1), files: Count, left_out: Count, bytes: Bytes, unpacked_bytes: Bytes }),
    description: 'An uploaded folder of code became a version of its repository in a project: which version it is, how many files it has, how many were left out, the size of the upload and of its files.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 2, files: 18_204, left_out: 3, bytes: 214_812_331, unpacked_bytes: 901_244_018 },
  },
  'specs.code_upload.deleted': {
    targetType: 'spec_code_import',
    details: z.strictObject({ project_id: Uuid, versions: Count }),
    description: 'Uploaded code was deleted from a project, with its files, its repository and every version.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', versions: 2 },
  },
  // OLD-8: test data. Never its name, a heading, a value, or the reason for real data.
  'specs.test_data.created': {
    targetType: 'test_data',
    details: z.strictObject({ projectId: Uuid, way: z.enum(TEST_DATA_WAYS), tables: Count, usedBy: z.enum(TEST_DATA_USED_BY), keepUntil: z.iso.date().nullable() }),
    description: 'Someone began a set of test data in a project: how it is made (`real` is the data of real people, which only an owner brings in), how many tables it has, who may use it, and its last day.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', way: 'harmless', tables: 2, usedBy: 'project', keepUntil: '2027-03-31' },
  },
  'specs.test_data.kept': {
    targetType: 'test_data',
    details: z.strictObject({ projectId: Uuid, way: z.enum(TEST_DATA_WAYS), tables: Count, rows: Count }),
    description: 'A set of test data can be used by tests from now on: a person kept it, or the files of an owner with real data were read. The uploaded files are deleted.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', way: 'harmless', tables: 2, rows: 1_840 },
  },
  'specs.test_data.updated': {
    targetType: 'test_data',
    details: z.strictObject({ projectId: Uuid, way: z.enum(TEST_DATA_WAYS), fields: z.array(z.enum(['name', 'usedBy', 'keepUntil'])).max(3), usedBy: z.enum(TEST_DATA_USED_BY), keepUntil: z.iso.date().nullable() }),
    description: 'Someone changed a set of test data: which fields, and who may use it and its last day as they are now.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', way: 'real', fields: ['keepUntil'], usedBy: 'editors', keepUntil: '2027-01-15' },
  },
  'specs.test_data.deleted': {
    targetType: 'test_data',
    details: z.strictObject({ projectId: Uuid, way: z.enum(TEST_DATA_WAYS), reason: z.enum(['person', 'expired', 'unkept']) }),
    description: 'A set of test data was deleted with its rows and files: by a person, after its last day, or since nobody kept it for a week.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', way: 'real', reason: 'expired' },
  },
  'specs.test_data.used': {
    targetType: 'test_case',
    details: z.strictObject({ projectId: Uuid, caseId: Uuid, sets: Count, rows: Count }),
    description: 'Someone chose the rows of test data that a test case uses: from how many sets, and how many rows.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', caseId: '01a2273d-97a2-7000-9e62-918f72541ca0', sets: 1, rows: 2 },
  },
  'specs.test_data.downloaded': {
    targetType: null,
    details: z.strictObject({ projectId: Uuid, way: z.enum(TEST_DATA_WAYS), format: z.enum(['csv', 'sql']), tables: Count, rows: Count }),
    description: 'Someone downloaded test data, a whole set or the rows of a test case, as CSV or SQL. For rows of several sets `way` is `real` when one of them is.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', way: 'made_up', format: 'csv', tables: 1, rows: 6 },
  },
  // KNW-5: clickable designs and slides. Never a title, a word of the page or of a comment.
  'specs.drawing.created': {
    targetType: 'spec_drawing',
    details: z.strictObject({ kind: z.enum(DRAWING_KINDS), version: Count, byAgent: z.boolean() }),
    description: 'A clickable design or slides are there for the others from now on: somebody uploaded them, or kept what the agent had made for them (`byAgent`).',
    sample: { kind: 'clickable', version: 1, byAgent: true },
  },
  'specs.drawing.changed': {
    targetType: 'spec_drawing',
    details: z.strictObject({ kind: z.enum(DRAWING_KINDS), version: Count, byAgent: z.boolean() }),
    description: 'A clickable design or slides have a new version, which somebody uploaded, brought back or kept from the agent (`byAgent`), or a new name.',
    sample: { kind: 'clickable', version: 3, byAgent: false },
  },
  'specs.drawing.deleted': {
    targetType: 'spec_drawing',
    details: z.strictObject({ kind: z.enum(DRAWING_KINDS), versions: Count }),
    description: 'Someone deleted a clickable design or slides, with all versions and comments.',
    sample: { kind: 'slides', versions: 4 },
  },
  'specs.drawing.commented': {
    targetType: 'spec_drawing',
    details: z.strictObject({ kind: z.enum(DRAWING_KINDS), commentId: Uuid, hasPlace: z.boolean() }),
    description: 'Someone wrote a comment on a clickable design or on slides, at a place in it (`hasPlace`) or on all of it.',
    sample: { kind: 'clickable', commentId: '01a2273d-97a2-7000-9e62-918f72541ca0', hasPlace: true },
  },
  // SGN-3: Word files and PDFs of documents. Never a title, a text or a file's name.
  'specs.document_file.made': {
    targetType: null,
    details: z.strictObject({ project_id: Uuid, format: z.enum(DOCUMENT_FILE_FORMATS), include: z.array(z.enum(DOCUMENT_FILE_PARTS)).max(DOCUMENT_FILE_PARTS.length), documents: Count, bytes: Bytes, parity_plan_id: Uuid.optional(), old_rules: z.boolean().optional(), cutover_plan_id: Uuid.optional(), recovery_run_id: Uuid.optional() }),
    description: "A file was made from a document, a spec or a page's documents for the person who asked for it (the target): its format, what it holds besides the accepted text, and how many documents and bytes. A parity plan's list also names the plan, and says whether the old system's rules may be in it; the report of a long run names the run.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', format: 'docx', include: ['approvals', 'comments'], documents: 3, bytes: 84_213 },
  },
  'specs.word_template.changed': {
    targetType: 'organization',
    details: z.strictObject({ bytes: Bytes, styles: Count, missing_styles: Count, header: z.boolean(), footer: z.boolean() }),
    description: "An owner or admin uploaded the organisation's Word template: the size of the upload, how many styles it has and lacks, and whether it has a header and a footer.",
    sample: { bytes: 48_213, styles: 164, missing_styles: 2, header: true, footer: true },
  },
  'specs.word_template.removed': {
    targetType: 'organization',
    details: z.strictObject({}),
    description: "The organisation's Word template was taken away: Word files have the built-in look again.",
    sample: {},
  },

  // SGN-1: templates of approval policies. Never a name of one, or of a step or a person.
  'specs.approval_default.changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, template_id: Uuid.nullable() }),
    description: "A project chose the approval template its new specs start with (`template_id`; null: Standard). Specs that exist keep their policy.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', template_id: '01a2273d-97a2-7000-9e62-918f72541c9d' },
  },
  'specs.approval_template.created': {
    targetType: 'organization',
    details: z.strictObject({ template_id: Uuid, steps: z.number().int().min(1).max(10) }),
    description: 'An organisation made a template of an approval policy (the most steps a phase has in it).',
    sample: { template_id: '01a2273d-97a2-7000-9e62-918f72541c9d', steps: 3 },
  },
  'specs.approval_template.updated': {
    targetType: 'organization',
    details: z.strictObject({ template_id: Uuid, steps: z.number().int().min(1).max(10) }),
    description: 'An approval template was renamed or changed; specs that started with it keep their policy.',
    sample: { template_id: '01a2273d-97a2-7000-9e62-918f72541c9d', steps: 2 },
  },
  'specs.approval_template.deleted': {
    targetType: 'organization',
    details: z.strictObject({ template_id: Uuid, projects: Count }),
    description: 'An approval template was deleted; `projects` that chose it start new specs with Standard again.',
    sample: { template_id: '01a2273d-97a2-7000-9e62-918f72541c9d', projects: 1 },
  },
  // SPC-10: work items (the key, field names and status words; never a title, a description or a reason).
  'specs.work_item.created': {
    targetType: 'work_item',
    details: WorkItemDetails,
    description: 'Someone made a work item (on its own, for a spec, or from a task line of `tasks.md`); `fields` names those set besides the title.',
    sample: { item: 'NEX-12', fields: ['title', 'status', 'assignee'], statusTo: 'ready' },
  },
  'specs.work_item.updated': {
    targetType: 'work_item',
    details: WorkItemDetails,
    description: "A work item's fields changed (`fields`); a status change also names the status before and after.",
    sample: { item: 'NEX-12', fields: ['status', 'blockedReason'], statusFrom: 'in_progress', statusTo: 'blocked' },
  },
  'specs.work_item.canceled': {
    targetType: 'work_item',
    details: WorkItemDetails,
    description: 'A work item was canceled (its task line leaves `tasks.md`, so the Conductor does not run it).',
    sample: { item: 'NEX-5', fields: ['status'], statusFrom: 'ready', statusTo: 'canceled' },
  },
  'specs.work_item.restored': {
    targetType: 'work_item',
    details: WorkItemDetails,
    description: 'A canceled work item was restored to the status it had.',
    sample: { item: 'NEX-5', fields: ['status'], statusFrom: 'canceled', statusTo: 'ready' },
  },
  'specs.work_item.deleted': {
    targetType: 'work_item',
    details: WorkItemDetails,
    description: 'An admin deleted a work item (one with no linked pull request or thread); its key is never used again.',
    sample: { item: 'NEX-7', fields: [] },
  },
  'specs.work_item.linked': {
    targetType: 'work_item',
    details: WorkItemLinkDetails,
    description: 'A pull request or a cloud thread was linked to a work item.',
    sample: { item: 'NEX-12', fields: ['links'], linkId: '01a2273d-97a2-7000-9e62-918f72541ca1', linkKind: 'pull_request', origin: 'manual' },
  },
  'specs.work_item.unlinked': {
    targetType: 'work_item',
    details: WorkItemLinkDetails,
    description: 'A pull request or a cloud thread was unlinked from a work item.',
    sample: { item: 'NEX-12', fields: ['links'], linkId: '01a2273d-97a2-7000-9e62-918f72541ca1', linkKind: 'thread', origin: 'thread' },
  },
  'specs.work_item.context_linked': {
    targetType: 'work_item',
    details: WorkItemContextDetails,
    description: "A document (or one of its headings), a knowledge file, a feedback item or a theme was added to a work item's Context.",
    sample: { item: 'NEX-12', fields: ['context'], linkId: '01a2273d-97a2-7000-9e62-918f72541ca1', contextKind: 'document', targetId: '01a2273d-97a2-7000-9e62-918f72541ca2' },
  },
  'specs.work_item.context_unlinked': {
    targetType: 'work_item',
    details: WorkItemContextDetails,
    description: "A link was removed from a work item's Context.",
    sample: { item: 'NEX-12', fields: ['context'], linkId: '01a2273d-97a2-7000-9e62-918f72541ca1', contextKind: 'theme', targetId: '01a2273d-97a2-7000-9e62-918f72541ca3' },
  },
  'specs.work_item.ticket_changed': {
    targetType: 'work_item',
    details: z.strictObject({ item: WorkItemDetails.shape.item, there: z.boolean(), problems: z.array(z.enum(WORK_ITEM_TICKET_FIELDS)).max(WORK_ITEM_TICKET_FIELDS.length) }),
    description: 'JSY-2: the ticket that a work item follows was found (`there`), is not in its project of the tracker any more, or has other values than before that cannot be applied (the fields in `problems`). The item itself did not change.',
    sample: { item: 'NEX-12', there: false, problems: [] },
  },
  'specs.work_item.commented': {
    targetType: 'work_item',
    details: z.strictObject({ item: WorkItemDetails.shape.item, commentId: Uuid, source: z.enum(['person', 'agent', 'automation', 'mcp', 'api']), body_chars: Count }),
    description: "Someone wrote in a work item's discussion (the comment's id, source and length; never its text).",
    sample: { item: 'NEX-12', commentId: '01a2273d-97a2-7000-9e62-918f72541ca2', source: 'person', body_chars: 42 },
  },
  // TST-1: test cases (ids, the case's key, field names and statuses; never a title, a step or a comment's text).
  'specs.test_case.created': {
    targetType: 'test_case',
    details: TestCaseDetails,
    description: 'Someone made a test case in a project; `fields` names those set (title, steps and status always).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', caseId: '01a2273d-97a2-7000-9e62-918f72541ca0', case: 'TC-12', fields: ['title', 'steps', 'status', 'criteria'], statusTo: 'draft' },
  },
  'specs.test_case.updated': {
    targetType: 'test_case',
    details: TestCaseDetails,
    description: "A test case's fields changed (`fields`); a status change also names the status before and after.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', caseId: '01a2273d-97a2-7000-9e62-918f72541ca0', case: 'TC-12', fields: ['status'], statusFrom: 'draft', statusTo: 'active' },
  },
  'specs.test_case.deleted': {
    targetType: 'test_case',
    details: TestCaseDetails,
    description: 'A project admin deleted a test case (it leaves the list, search and the criteria counts; its history stays).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', caseId: '01a2273d-97a2-7000-9e62-918f72541ca0', case: 'TC-12', fields: ['deleted'] },
  },
  'specs.test_case.rule_linked': {
    targetType: 'test_case',
    details: z.strictObject({ projectId: Uuid, caseId: Uuid, case: z.string().max(20), documentId: Uuid }),
    description: 'Someone said that a test case checks a rule of a feature document (DBR-7; never the text of either).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', caseId: '01a2273d-97a2-7000-9e62-918f72541ca0', case: 'TC-12', documentId: '01a2273d-97a2-7000-9e62-918f72541cc0' },
  },
  'specs.test_case.rule_unlinked': {
    targetType: 'test_case',
    details: z.strictObject({ projectId: Uuid, caseId: Uuid, case: z.string().max(20), documentId: Uuid }),
    description: 'Someone took a rule of a feature document away from a test case, or declined the one that the agent proposed for it.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', caseId: '01a2273d-97a2-7000-9e62-918f72541ca0', case: 'TC-12', documentId: '01a2273d-97a2-7000-9e62-918f72541cc0' },
  },
  'specs.test_case_rules.proposed': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, links: Count }),
    description: 'The agent proposed which rules of features test cases check (how many links wait for a person because of it).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', links: 12 },
  },
  'specs.test_case_rules.decided': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, decision: z.enum(['accept', 'decline']), links: Count }),
    description: 'A person accepted or declined proposed links between test cases and rules.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', decision: 'accept', links: 12 },
  },
  'specs.test_case.commented': {
    targetType: 'test_case',
    details: z.strictObject({
      projectId: Uuid,
      caseId: Uuid,
      case: TestCaseDetails.shape.case,
      commentId: Uuid,
      source: z.enum(['person', 'agent', 'automation', 'mcp', 'api']),
      body_chars: Count,
      mentions: Count,
    }),
    description: "Someone wrote in a test case's discussion (the comment's id, source, length and how many people it mentions; never its text).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', caseId: '01a2273d-97a2-7000-9e62-918f72541ca0', case: 'TC-12', commentId: '01a2273d-97a2-7000-9e62-918f72541ca2', source: 'person', body_chars: 42, mentions: 1 },
  },
  'specs.test_cases.bulk_updated': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, count: Count, changed: Count, fields: z.array(z.enum(TEST_CASE_FIELDS)).max(TEST_CASE_FIELDS.length) }),
    description: 'Someone changed or deleted many test cases at once from the list (how many were named, how many changed, which fields); each case also has its own row.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', count: 12, changed: 10, fields: ['status', 'labels'] },
  },
  'specs.test_cases.imported': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, importId: Uuid, tool: z.enum([...TEST_IMPORT_TOOLS, 'other']), created: Count, updated: Count, leftOut: Count }),
    description: 'Someone imported test cases from a file of another tool (DBR-7): how many are new, how many changed and how many rows could not be read; never the name of the file or of a tool that we do not know.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', importId: '01a2273d-97a2-7000-9e62-918f72541cb0', tool: 'qTest', created: 940, updated: 56, leftOut: 4 },
  },
  // DSI-7: the test sets of features that use AI (ids and counts; never a case, a model or the name of a set).
  'specs.ai_test_set.imported': {
    targetType: 'ai_test_set',
    details: z.strictObject({ projectId: Uuid, setId: Uuid, version: Count, cases: Count, leftOut: Count, hidden: Count }),
    description: 'Someone imported a test set of a feature that uses AI, or a new version of one: how many cases it has, how many rows were left out and in how many cells something was hidden.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', setId: '01a2273d-97a2-7000-9e62-918f72541f10', version: 2, cases: 100, leftOut: 1, hidden: 3 },
  },
  'specs.ai_test_set.renamed': {
    targetType: 'ai_test_set',
    details: z.strictObject({ projectId: Uuid, setId: Uuid }),
    description: 'Someone renamed a test set of a feature that uses AI (never its names).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', setId: '01a2273d-97a2-7000-9e62-918f72541f10' },
  },
  'specs.ai_test_set.deleted': {
    targetType: 'ai_test_set',
    details: z.strictObject({ projectId: Uuid, setId: Uuid, version: Count, results: Count }),
    description: 'A project admin deleted a test set of a feature that uses AI, with its versions and the results of its runs.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', setId: '01a2273d-97a2-7000-9e62-918f72541f10', version: 2, results: 4 },
  },
  'specs.ai_test_set.exported': {
    targetType: 'ai_test_set',
    details: z.strictObject({ projectId: Uuid, setId: Uuid, version: Count, cases: Count }),
    description: 'Someone downloaded the cases of a version of a test set as CSV (how many; never their text).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', setId: '01a2273d-97a2-7000-9e62-918f72541f10', version: 2, cases: 100 },
  },
  'specs.ai_test_result.imported': {
    targetType: 'ai_test_set',
    details: z.strictObject({ projectId: Uuid, setId: Uuid, resultId: Uuid, version: Count, ...AiCounts, isLatest: z.boolean() }),
    description: 'Someone imported what a run of a test set came to: how many cases were right, dangerous and handed over to a person (null: the run does not say), whether it is the last run, and how many targets it reaches and misses.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', setId: '01a2273d-97a2-7000-9e62-918f72541f10', resultId: '01a2273d-97a2-7000-9e62-918f72541f20', version: 2, cases: 100, right: 93, dangerous: 0, handedOver: null, reached: 1, missed: 1, undecided: 0, isLatest: true },
  },
  'specs.ai_test_result.counted': {
    targetType: 'ai_test_set',
    details: z.strictObject({ projectId: Uuid, setId: Uuid, resultId: Uuid, version: Count, ...AiCounts }),
    description: 'Someone counted the last run of a test set again, after a target of a requirements document was added or changed.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', setId: '01a2273d-97a2-7000-9e62-918f72541f10', resultId: '01a2273d-97a2-7000-9e62-918f72541f20', version: 2, cases: 100, right: 93, dangerous: 0, handedOver: null, reached: 1, missed: 1, undecided: 0 },
  },
  'specs.ai_test_result.deleted': {
    targetType: 'ai_test_set',
    details: z.strictObject({ projectId: Uuid, setId: Uuid, resultId: Uuid, version: Count }),
    description: 'Someone deleted the result of a run of a test set, with the test run that recorded it.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', setId: '01a2273d-97a2-7000-9e62-918f72541f10', resultId: '01a2273d-97a2-7000-9e62-918f72541f20', version: 2 },
  },
  // SCP-4: releases (ids, counts and field names; never a release's name, its note or the reason's text).
  'specs.release.created': {
    targetType: 'release',
    details: z.strictObject({ projectId: Uuid, releaseId: Uuid, kind: z.enum(RELEASE_KINDS), scope: z.enum(['project', 'features', 'specs']), repositories: Count }),
    description: "A project owner or admin made a release or a baseline of a project: its kind, what it is to hold and how many repositories it names.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', releaseId: '01a2273d-97a2-7000-9e62-918f72541d10', kind: 'baseline', scope: 'project', repositories: 1 },
  },
  'specs.release.updated': {
    targetType: 'release',
    details: z.strictObject({ projectId: Uuid, releaseId: Uuid, fields: z.array(z.enum(['name', 'kind', 'date', 'note', 'scope', 'repositories'])).max(6) }),
    description: 'A project owner or admin changed a planned release (`fields`).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', releaseId: '01a2273d-97a2-7000-9e62-918f72541d10', fields: ['date', 'note'] },
  },
  'specs.release.frozen': {
    targetType: 'release',
    details: z.strictObject({
      projectId: Uuid,
      releaseId: Uuid,
      documents: Count,
      specs: Count,
      features: Count,
      approvals: Count,
      workItems: Count,
      testCases: Count,
      pendingSuggestions: Count,
      openPoints: Count,
      unapprovedPhases: Count,
      versions_written: Count,
    }),
    description:
      "A project owner or admin froze a release: how many documents, specs, feature documents, approvals, work items and test cases it holds, what it warned about (pending suggestions, open points, phases without approval), and how many document versions were written for it.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', releaseId: '01a2273d-97a2-7000-9e62-918f72541d10', documents: 42, specs: 12, features: 8, approvals: 9, workItems: 64, testCases: 30, pendingSuggestions: 0, openPoints: 2, unapprovedPhases: 3, versions_written: 5 },
  },
  'specs.release.exported': {
    targetType: 'release',
    details: z.strictObject({ projectId: Uuid, releaseId: Uuid, documents: Count, files: Count, bytes: Count }),
    description: 'Somebody downloaded a frozen release as a zip: how many documents and files it holds and its size.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', releaseId: '01a2273d-97a2-7000-9e62-918f72541d10', documents: 42, files: 51, bytes: 183_204 },
  },
  'specs.release.controls_exported': {
    targetType: 'release',
    details: z.strictObject({ projectId: Uuid, releaseId: Uuid, listId: Uuid, format: z.enum(CONTROL_EXPORT_FORMATS), controls: Count }),
    description: 'Somebody downloaded a list of controls of a frozen release for an auditor: the format, and how many controls it holds.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', releaseId: '01a2273d-97a2-7000-9e62-918f72541d10', listId: '01a2273d-97a2-7000-9e62-918f72541d20', format: 'docx', controls: 60 },
  },
  // LNK-4
  'specs.connections.evidence_made': {
    targetType: 'spec_document',
    details: z.strictObject({ projectId: Uuid, documentId: Uuid, revision: Count, parts: Count, paper: z.enum(EVIDENCE_PAPERS), number: z.string().max(39).regex(/^[0-9A-F]{4}( [0-9A-F]{4}){7}$/), sha256: z.string().max(64).regex(/^[0-9a-f]{64}$/) }),
    description: 'Somebody downloaded everything connected to a page, or to one requirement of it, as a file of evidence: of which revision, how many requirements it holds, the number at its end, and the SHA-256 of the file.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', documentId: '01a2273d-97a2-7000-9e62-918f72541d30', revision: 14, parts: 1, paper: 'a4', number: '7F3A 91C2 0B1D 44E0 5A6C 88F1 2D3E 9B07', sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08' },
  },
  'specs.release.deleted': {
    targetType: 'release',
    details: z.strictObject({ projectId: Uuid, releaseId: Uuid, state: z.enum(RELEASE_STATES), documents: Count, reason_chars: Count }),
    description: 'A project owner deleted a release: whether it was frozen, how many documents it held and how long the reason is (the reason itself stays with the release).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', releaseId: '01a2273d-97a2-7000-9e62-918f72541d10', state: 'frozen', documents: 42, reason_chars: 58 },
  },
  'specs.release_policy.changed': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, pendingSuggestions: z.enum(['warn', 'stop']), openPoints: z.enum(['warn', 'stop']), unapprovedPhases: z.enum(['warn', 'stop']) }),
    description: "A project owner or admin changed what stops a freeze of the project and what only warns.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', pendingSuggestions: 'stop', openPoints: 'warn', unapprovedPhases: 'stop' },
  },
  // TST-3: test runs and their results (ids, counts, results and field names; never a name, a step or a comment's text).
  'specs.test_run.created': {
    targetType: 'test_run',
    details: z.strictObject({ projectId: Uuid, runId: Uuid, cases: Count, skipped: Count }),
    description: 'Someone made a test run of a project: how many cases it runs and how many inactive ones were left out.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', cases: 5, skipped: 1 },
  },
  'specs.test_run.updated': {
    targetType: 'test_run',
    details: z.strictObject({ projectId: Uuid, runId: Uuid, fields: z.array(z.enum(['name', 'environment', 'system', 'owner', 'cases'])).max(5), added: Count.optional() }),
    description: "A test run's details changed (`fields`), or cases were added to it (`added`).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', fields: ['cases'], added: 3 },
  },
  'specs.test_run.started': {
    targetType: 'test_run',
    details: z.strictObject({ projectId: Uuid, runId: Uuid, by: z.enum(['start', 'first_result']) }),
    description: 'A test run started: with Start run, or when its first result was recorded.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', by: 'start' },
  },
  'specs.test_run.completed': {
    targetType: 'test_run',
    details: z.strictObject({ projectId: Uuid, runId: Uuid, untested: Count, pass: Count, fail: Count, blocked: Count, skipped: Count, invalid: Count }),
    description: "Its owner or a project admin ended a test run: its results are locked; how many executions had each result.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', untested: 0, pass: 4, fail: 1, blocked: 0, skipped: 0, invalid: 0 },
  },
  'specs.test_run.exported': {
    targetType: 'test_run',
    details: z.strictObject({ projectId: Uuid, runId: Uuid, rows: Count }),
    description: "Someone downloaded a test run's executions as CSV (how many rows; never their text).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', rows: 5 },
  },
  'specs.test_run.deleted': {
    targetType: 'test_run',
    details: z.strictObject({ projectId: Uuid, runId: Uuid, executions: Count }),
    description: 'A project admin deleted a test run (it leaves the lists; its evidence goes with the retention sweep).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', executions: 5 },
  },
  'specs.test_execution.recorded': {
    targetType: 'test_execution',
    details: z.strictObject({
      projectId: Uuid,
      runId: Uuid,
      executionId: Uuid,
      caseId: Uuid,
      case: z.string().max(12).regex(/^TC-[1-9][0-9]{0,8}$/),
      resultFrom: z.enum(TEST_RESULTS),
      resultTo: z.enum(TEST_RESULTS),
      source: z.enum(TEST_RESULT_SOURCES),
      comment_chars: Count,
      evidence_deleted: Count.optional(),
    }),
    description: "A result was recorded on a test run's execution (the results before and after, the comment's length; a reset to Untested also counts the evidence it deleted).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', executionId: '01a2273d-97a2-7000-9e62-918f72541cb1', caseId: '01a2273d-97a2-7000-9e62-918f72541ca0', case: 'TC-12', resultFrom: 'untested', resultTo: 'fail', source: 'person', comment_chars: 64 },
  },
  'specs.test_executions.assigned': {
    targetType: 'test_run',
    details: z.strictObject({ projectId: Uuid, runId: Uuid, count: Count, changed: Count, testerId: Uuid.nullable() }),
    description: "Someone gave executions of a test run to a tester, or to nobody (how many were named and how many changed).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', count: 5, changed: 4, testerId: '01a2273d-97a2-7000-9e62-918f72541c99' },
  },
  // TST-4.2: Run with agent (ids, counts, codes and cost; never the setup notes, the environment's address or a comment).
  'specs.test_agent_run.started': {
    targetType: 'test_run',
    details: z.strictObject({ projectId: Uuid, runId: Uuid, agentRunId: Uuid, executions: Count, maxCostUsd: z.number().min(0).max(1_000_000), testAccounts: z.boolean() }),
    description: "Someone started Run with agent on a test run (how many executions it takes, its cost cap, whether test accounts were chosen).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', agentRunId: '01a2273d-97a2-7000-9e62-918f72541cb5', executions: 3, maxCostUsd: 20, testAccounts: false },
  },
  'specs.test_agent_run.stopped': {
    targetType: 'test_run',
    details: z.strictObject({ projectId: Uuid, runId: Uuid, agentRunId: Uuid, done: Count, executions: Count }),
    description: "Someone pressed Stop on a test run's agent run: the running turn is stopped and the executions it had not reached stay Untested.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', agentRunId: '01a2273d-97a2-7000-9e62-918f72541cb5', done: 1, executions: 3 },
  },
  'specs.test_agent_run.finished': {
    targetType: 'test_run',
    details: z.strictObject({
      projectId: Uuid,
      runId: Uuid,
      agentRunId: Uuid,
      status: z.enum(['finished', 'stopped', 'failed']),
      errorCode: z.enum(TEST_AGENT_RUN_ERRORS).nullable(),
      done: Count,
      executions: Count,
      costUsd: z.number().min(0).max(1_000_000),
    }),
    description: "A test run's agent run ended: every execution had its turn, or it stopped (Stop, the kill switch, the run left In progress, its cost cap) or failed (the runner, the AI connection), with what it cost.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', agentRunId: '01a2273d-97a2-7000-9e62-918f72541cb5', status: 'finished', errorCode: null, done: 3, executions: 3, costUsd: 0.42 },
  },
  // #793: the test agent's test accounts in the project's settings (digests and key names; never a value or the file's content).
  'specs.test_accounts.approved': {
    targetType: 'spec_project',
    details: z.strictObject({
      projectId: Uuid,
      digest: z.string().max(64).regex(/^[0-9a-f]{64}$/),
      previousDigest: z.string().max(64).regex(/^[0-9a-f]{64}$/).nullable(),
      repository: z.string().max(200).nullable(),
      /** The file's path in its repository; null when longer than 200 characters. */
      path: z.string().max(200).nullable(),
    }),
    description: "A project admin approved the content of the .nexgile/browser.json the project's agent workspace reads (its SHA-256, the one approved before, and where the file is): its test accounts may be typed in Run with agent.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', digest: 'a'.repeat(64), previousDigest: null, repository: 'acme/shop', path: '.nexgile/browser.json' },
  },
  'specs.test_accounts.revoked': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, digest: z.string().max(64).regex(/^[0-9a-f]{64}$/) }),
    description: "A project admin took back the approval of the project's .nexgile/browser.json (the SHA-256 it was bound to): only accounts whose values are not secret are typed again.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', digest: 'a'.repeat(64) },
  },
  'specs.test_accounts.secret_set': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, testAccount: z.string().max(100).regex(/^[A-Za-z0-9._-]{1,100}$/), replaced: z.boolean() }),
    description: "A project admin set the value of a test account's secret:<key> for the project's agent workspace (the key as testAccount, since audit details hide any field named key, and whether it replaced a value; never the value).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', testAccount: 'staging-admin', replaced: false },
  },
  'specs.test_accounts.secret_deleted': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, testAccount: z.string().max(100).regex(/^[A-Za-z0-9._-]{1,100}$/) }),
    description: "A project admin deleted the value of a test account's secret:<key> for the project's agent workspace.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', testAccount: 'staging-admin' },
  },
  // IMP-10: security findings named people see: who reported, saw and changed which one, by its id; never its words.
  'specs.standards.settings_changed': {
    targetType: 'organization',
    details: z.strictObject({ enabled: z.boolean(), dailyCostUsd: z.number(), kinds: z.number().int() }),
    description: "An Owner or Admin changed how the organisation checks its designs against its standards: on or off, what a day's checks may cost, and how many kinds of project it names.",
    sample: { enabled: true, dailyCostUsd: 5, kinds: 2 },
  },
  'specs.standards.file_added': {
    targetType: 'design_standard',
    details: z.strictObject({ standardId: Uuid, fileId: Uuid, ownerId: Uuid }),
    description: 'An Owner or Admin made a knowledge file of the organisation one of its standards (its numbered rules are what designs are checked against), and said who owns its rules.',
    sample: { standardId: '01a2273d-97a2-7000-9e62-918f72541d10', fileId: '01a2273d-97a2-7000-9e62-918f72541d11', ownerId: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.standards.file_removed': {
    targetType: 'design_standard',
    details: z.strictObject({ standardId: Uuid, fileId: Uuid }),
    description: 'An Owner or Admin took a file off the standards: its rules, their results and their exceptions are gone; the file itself stays.',
    sample: { standardId: '01a2273d-97a2-7000-9e62-918f72541d10', fileId: '01a2273d-97a2-7000-9e62-918f72541d11' },
  },
  'specs.standards.owner_changed': {
    targetType: 'design_standard',
    details: z.strictObject({ standardId: Uuid, fileId: Uuid, ownerId: Uuid }),
    description: "An Owner or Admin gave a standards file's rules another owner, who decides about their exceptions.",
    sample: { standardId: '01a2273d-97a2-7000-9e62-918f72541d10', fileId: '01a2273d-97a2-7000-9e62-918f72541d11', ownerId: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.standards.rule_changed': {
    targetType: 'design_standard',
    details: z.strictObject({ standardId: Uuid, fileId: Uuid.optional(), ruleId: Uuid, level: z.enum(['must', 'should']).optional(), kinds: z.number().int().optional(), ownerId: Uuid.nullable().optional() }),
    description: "An Owner or Admin changed one rule: must or should, how many kinds of project it is for (0: every project), or its owner (null: the file's). A rule's words change with its file only.",
    sample: { standardId: '01a2273d-97a2-7000-9e62-918f72541d10', ruleId: '01a2273d-97a2-7000-9e62-918f72541d12', level: 'should' },
  },
  'specs.standards.project_kinds_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, kinds: z.number().int() }),
    description: "An Admin or Owner of a project changed which of the organisation's kinds of project it is (how many now), and so which standards its designs are checked against.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', kinds: 1 },
  },
  'specs.standards.exception_requested': {
    targetType: 'design_standard_exception',
    details: z.strictObject({ projectId: Uuid, exceptionId: Uuid, ruleId: Uuid, documentId: Uuid.optional(), until: z.string().max(10) }),
    description: 'Someone asked for an exception from a rule of the standards, for one design (documentId) or the whole project, until a day.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', exceptionId: '01a2273d-97a2-7000-9e62-918f72541d13', ruleId: '01a2273d-97a2-7000-9e62-918f72541d12', until: '2027-03-31' },
  },
  'specs.standards.exception_decided': {
    targetType: 'design_standard_exception',
    details: z.strictObject({ projectId: Uuid, exceptionId: Uuid, ruleId: Uuid, decision: z.enum(['approved', 'rejected']), until: z.string().max(10) }),
    description: "The rule's owner approved or rejected an exception (for a rule without an owner in the organisation, an Owner or Admin of it).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', exceptionId: '01a2273d-97a2-7000-9e62-918f72541d13', ruleId: '01a2273d-97a2-7000-9e62-918f72541d12', decision: 'approved', until: '2027-03-31' },
  },
  'specs.standards.exception_ended': {
    targetType: 'design_standard_exception',
    details: z.strictObject({ projectId: Uuid, exceptionId: Uuid, ruleId: Uuid, was: z.enum(['requested', 'approved']) }),
    description: 'Someone took a request for an exception back, or ended an approved one before its last day. (One whose last day passes ends by itself, without a row.)',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', exceptionId: '01a2273d-97a2-7000-9e62-918f72541d13', ruleId: '01a2273d-97a2-7000-9e62-918f72541d12', was: 'approved' },
  },
  'specs.security_contacts.changed': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, added: z.array(Uuid).max(100), removed: z.array(Uuid).max(100) }),
    description: "A project Owner changed the project's security contacts (who was named and who no longer is; none named: the project's Owners are the contacts).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', added: ['01a2273d-97a2-7000-9e62-918f72541c91'], removed: [] },
  },
  // SCN-1: no row holds what a finding says or the reason of a person
  'security.findings_taken': {
    targetType: 'repository',
    details: z.strictObject({ source: z.string().max(140), branch: z.string().max(200), whole: z.boolean(), found: Count, added: Count, back: Count, gone: Count }),
    description: 'A source brought what it found in a repository into the list of security findings: how many findings, how many of them are new or back after a repair, and how many are gone.',
    sample: { source: 'scanner:SonarQube', branch: 'main', whole: true, found: 40, added: 3, back: 1, gone: 2 },
  },
  'security.finding_state_changed': {
    targetType: 'security_finding',
    details: z.strictObject({ repositoryId: Uuid, from: z.enum(CODE_FINDING_STATES), to: z.enum(CODE_FINDING_SAID_STATES), until: z.iso.date().optional(), source: z.string().max(100).optional() }),
    description: 'Someone said where a security finding stands: that it is confirmed, repaired, no problem, or accepted until a day; or it was said in the scanner that `source` names. The reason that they gave stands at the finding and not here.',
    sample: { repositoryId: '01a2273d-97a2-7000-9e62-918f72541c95', from: 'new', to: 'accepted', until: '2027-01-31' },
  },
  'security.finding_assigned': {
    targetType: 'security_finding',
    details: z.strictObject({ repositoryId: Uuid, assigneeId: Uuid.nullable() }),
    description: 'Someone said who looks after a security finding, or that nobody does (null).',
    sample: { repositoryId: '01a2273d-97a2-7000-9e62-918f72541c95', assigneeId: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'security.finding_severity_changed': {
    targetType: 'security_finding',
    details: z.strictObject({ repositoryId: Uuid, from: z.enum(CODE_FINDING_SEVERITIES), to: z.enum(CODE_FINDING_SEVERITIES) }),
    description: 'Someone said how bad a security finding is. From then on no scanner changes it.',
    sample: { repositoryId: '01a2273d-97a2-7000-9e62-918f72541c95', from: 'high', to: 'medium' },
  },
  'security.repair_started': {
    targetType: 'repository',
    details: z.strictObject({ repairId: Uuid, threadId: Uuid, findings: Count }),
    description: 'Someone let an agent repair security findings of a repository: which thread does it, and how many findings it is about. What the thread does has its own rows.',
    sample: { repairId: '01a2273d-97a2-7000-9e62-918f72541d21', threadId: '01a2273d-97a2-7000-9e62-918f72541d22', findings: 3 },
  },
  'security.findings_exported': {
    targetType: 'organization',
    details: z.strictObject({ format: z.enum(['sarif', 'csv']), findings: Count, repositories: Count }),
    description: 'Someone downloaded the list of security findings as a file: its kind, and how many findings of how many repositories it holds.',
    sample: { format: 'sarif', findings: 128, repositories: 6 },
  },
  'security.settings_changed': {
    targetType: 'organization',
    details: z.strictObject({ ...SecuritySettings, before: z.strictObject(SecuritySettings) }),
    description: 'An owner or an admin changed who may accept a security finding, from which severity on owners and admins are told of a new one, or how many pull requests of repairs in groups may be open at once.',
    sample: { acceptNeedsAdmin: true, tellFrom: 'high', repairsAtOnce: 5, before: { acceptNeedsAdmin: false, tellFrom: 'high', repairsAtOnce: 5 } },
  },
  // SCN-3: other scanners. No row holds an address or a key, or what an entry says
  'security.source_added': {
    targetType: 'security_source',
    details: z.strictObject({ kind: z.enum(FINDING_SOURCE_KINDS), calledAs: z.string().max(60), writesBack: z.boolean() }),
    description: 'An owner or an admin connected another scanner whose findings are taken into the list: its kind, how the list calls it, and whether what is said here is written there.',
    sample: { kind: 'sonarqube', calledAs: 'SonarQube', writesBack: true },
  },
  'security.source_changed': {
    targetType: 'security_source',
    details: z.strictObject({ kind: z.enum(FINDING_SOURCE_KINDS), calledAs: z.string().max(60), takesNew: z.boolean(), writesBack: z.boolean(), isPaused: z.boolean(), accessRenewed: z.boolean() }),
    description: 'An owner or an admin changed how another scanner is read: whether its new projects are taken too, whether states are written there, whether it rests, and whether it got a new key (never the key).',
    sample: { kind: 'snyk', calledAs: 'Snyk', takesNew: true, writesBack: false, isPaused: true, accessRenewed: false },
  },
  'security.source_removed': {
    targetType: 'security_source',
    details: z.strictObject({ kind: z.enum(FINDING_SOURCE_KINDS), calledAs: z.string().max(60) }),
    description: 'An owner or an admin took another scanner away. Its key is deleted; what it found stays in the list.',
    sample: { kind: 'github', calledAs: 'GitHub' },
  },
  'security.source_project_changed': {
    targetType: 'security_source',
    details: z.strictObject({ projectId: Uuid, repositoryId: Uuid.nullable(), isOn: z.boolean() }),
    description: 'An owner or an admin said which repository a project of another scanner is, or whether it is read.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541d23', repositoryId: '01a2273d-97a2-7000-9e62-918f72541c95', isOn: true },
  },
  'security.state_written': {
    targetType: 'security_finding',
    details: z.strictObject({ repositoryId: Uuid, source: z.string().max(100), state: z.enum(['open', 'not_a_problem', 'accepted']), refused: Code.optional() }),
    description: 'Nexgile wrote to another scanner what a person said about a finding, or the scanner did not take it (`refused` says why).',
    sample: { repositoryId: '01a2273d-97a2-7000-9e62-918f72541c95', source: 'SonarQube', state: 'accepted' },
  },
  'security.batch_started': {
    targetType: 'organization',
    details: z.strictObject({ batchId: Uuid, group: z.string().max(200), pullRequests: Count, findings: Count }),
    description: 'Someone let agents repair a group of security findings: which group, with how many pull requests, and how many findings it is about. Each of its repairs has a row of its own.',
    sample: { batchId: '01a2273d-97a2-7000-9e62-918f72541d24', group: 'packages', pullRequests: 3, findings: 27 },
  },
  'security.batch_stopped': {
    targetType: 'organization',
    details: z.strictObject({ batchId: Uuid, leftOut: Count }),
    description: 'Someone stopped the repair of a group: how many of its pull requests will not begin any more.',
    sample: { batchId: '01a2273d-97a2-7000-9e62-918f72541d24', leftOut: 2 },
  },
  // SCN-4: no row holds the name of a package or of a version
  'security.packages_exported': {
    targetType: 'organization',
    details: z.strictObject({ repositories: Count }),
    description: 'Someone downloaded the lists of packages of repositories as a file in the CycloneDX format, or as a ZIP of them: of how many repositories and versions.',
    sample: { repositories: 312 },
  },
  'security.version_marked': {
    targetType: 'repository',
    details: z.strictObject({ placeId: Uuid, type: z.enum(PACKAGE_PLACE_TYPES) }),
    description: 'Someone marked a version of a repository, whose packages are read from now on like those of the default branch: whether it is a branch, a tag or a commit.',
    sample: { placeId: '01a2273d-97a2-7000-9e62-918f72541d25', type: 'tag' },
  },
  'security.version_unmarked': {
    targetType: 'repository',
    details: z.strictObject({ placeId: Uuid, type: z.enum(PACKAGE_PLACE_TYPES) }),
    description: 'Someone took the mark from a version of a repository: its packages are not read any more, and what was known of them is deleted.',
    sample: { placeId: '01a2273d-97a2-7000-9e62-918f72541d25', type: 'tag' },
  },
  // AUT-6: no row holds what an alarm or a report says, or the address of a webhook
  'incident.agent_added': {
    targetType: 'incident_agent',
    details: IncidentAgentDetails,
    description: 'An owner or an admin set up an agent that looks into alarms: which projects it hears, what its threads may read, the names of the secrets that they get, whether it may prepare a repair, and what an incident may cost. Its threads work with their rights.',
    sample: INCIDENT_AGENT_SAMPLE,
  },
  'incident.agent_changed': {
    targetType: 'incident_agent',
    details: IncidentAgentDetails.partial().extend({ calledAs: z.string().max(80), isOn: z.boolean() }),
    description: 'An owner or an admin changed an agent that looks into alarms, or switched it on or off. From then on its threads work with their rights, unless it was only switched off.',
    sample: { calledAs: 'Look into alerts', isOn: false },
  },
  'incident.agent_removed': {
    targetType: 'incident_agent',
    details: z.strictObject({ calledAs: z.string().max(80) }),
    description: 'An owner or an admin removed an agent that looks into alarms. Its incidents stay.',
    sample: { calledAs: 'Look into alerts' },
  },
  'incident.agent_tested': {
    targetType: 'incident_agent',
    details: z.strictObject({ ok: z.boolean(), problem: Code.nullable() }),
    description: 'An owner or an admin sent a test message to where an agent for alarms reports, and whether it arrived.',
    sample: { ok: true, problem: null },
  },
  'incident.looked_into': {
    targetType: 'incident',
    details: z.strictObject({ agentId: Uuid, threadId: Uuid, actsFor: Uuid, round: Count }),
    description: 'An agent began to look into an incident, by itself (actor system): in which thread, and with whose rights.',
    sample: { agentId: '01a2273d-97a2-7000-9e62-918f72541d25', threadId: '01a2273d-97a2-7000-9e62-918f72541d26', actsFor: '01a2273d-97a2-7000-9e62-918f72541d27', round: 1 },
  },
  'incident.look_asked': {
    targetType: 'incident',
    details: z.strictObject({ round: Count }),
    description: 'Someone let an incident be looked into again.',
    sample: { round: 2 },
  },
  'incident.reported': {
    targetType: 'incident',
    details: z.strictObject({ found: z.boolean(), causes: Count, reports: Count }),
    description: 'The agent said what it found out about an incident (actor system): whether it knows the cause, how many it names, and how often it reported.',
    sample: { found: true, causes: 2, reports: 1 },
  },
  'incident.repair_asked': {
    targetType: 'incident',
    details: z.strictObject({ round: Count }),
    description: 'Someone let an agent prepare the repair of an incident as a pull request.',
    sample: { round: 1 },
  },
  'incident.repair_started': {
    targetType: 'incident',
    details: z.strictObject({ threadId: Uuid, repositoryId: Uuid, actsFor: Uuid }),
    description: 'The thread that prepares the repair of an incident began: asked for by a person, or by itself where that was allowed (actor system).',
    sample: { threadId: '01a2273d-97a2-7000-9e62-918f72541d28', repositoryId: '01a2273d-97a2-7000-9e62-918f72541c95', actsFor: '01a2273d-97a2-7000-9e62-918f72541d27' },
  },
  'incident.draft_made': {
    targetType: 'incident',
    details: z.strictObject({ version: Count }),
    description: 'Someone let the draft of the report on an incident be written from what was found.',
    sample: { version: 1 },
  },
  'incident.draft_saved': {
    targetType: 'incident',
    details: z.strictObject({ version: Count }),
    description: 'Someone changed the draft of the report on an incident.',
    sample: { version: 2 },
  },
  // SCN-2: no row holds what was found, or what the team wrote for a search
  'code_search.started': {
    targetType: 'code_search',
    details: z.strictObject({ repository_id: Uuid, search: Code, scope: z.enum(CODE_SEARCH_SCOPES), trigger: z.enum(CODE_SEARCH_TRIGGERS), branch: z.string().max(200), limit_usd: z.number().min(0) }),
    description: 'A search of a repository was asked for: by a person, or by the settings of the repository (actor system), what of it is read, and the most that it may cost.',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c95', search: 'weaknesses', scope: 'all', trigger: 'person', branch: 'main', limit_usd: 20 },
  },
  'code_search.stopped': {
    targetType: 'code_search',
    details: z.strictObject({ repository_id: Uuid, search: Code }),
    description: 'Someone stopped a search of a repository. What was read so far stays, and it can go on.',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c95', search: 'weaknesses' },
  },
  'code_search.continued': {
    targetType: 'code_search',
    details: z.strictObject({ repository_id: Uuid, search: Code, limit_usd: z.number().min(0), before_limit_usd: z.number().min(0) }),
    description: 'Someone let a search of a repository go on, perhaps with another limit.',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c95', search: 'weaknesses', limit_usd: 40, before_limit_usd: 20 },
  },
  'code_search.ended': {
    targetType: 'code_search',
    details: z.strictObject({
      repository_id: Uuid, search: Code, scope: z.enum(CODE_SEARCH_SCOPES), status: z.enum(['completed', 'stopped', 'failed']), reason: Code.optional(), holds: Count.optional(), added: Count.optional(), gone: Count.optional(), not_read: Count.optional(), cost_usd: z.number().min(0),
    }),
    description: 'The work of a search is over or stands still (actor system): how it ended, how many findings hold, how many of them are new, how many are gone, how many parts nobody read, and what it cost.',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c95', search: 'weaknesses', scope: 'all', status: 'completed', holds: 12, added: 9, gone: 2, not_read: 1, cost_usd: 13.4 },
  },
  'code_search.settings_changed': {
    targetType: 'repository',
    details: z.strictObject({ search: Code, at_night: z.boolean(), each_month: z.boolean(), before_version: z.boolean(), limit_usd: z.number().min(0), night_limit_usd: z.number().min(0), notes_changed: z.boolean() }),
    description: 'An owner or an admin changed when a repository is searched by itself, what a search may cost, or what it is told.',
    sample: { search: 'weaknesses', at_night: true, each_month: true, before_version: false, limit_usd: 20, night_limit_usd: 5, notes_changed: false },
  },
  // SCN-6: attack tests on a running app
  'attack_test.target_added': {
    targetType: 'attack_test_target',
    details: z.strictObject({ proof: z.enum(['file', 'dns']), repository_id: Uuid.optional() }),
    description: 'A target for an attack test was added: an address in a test environment, whether ownership is proven by a file or a DNS entry, and the repository that its app is built from.',
    sample: { proof: 'dns' },
  },
  'attack_test.target_placed': {
    targetType: 'attack_test_target',
    details: z.strictObject({ from: Uuid.nullable(), to: Uuid.nullable() }),
    description: 'Another repository was chosen for a target, or none: what an attack test shows becomes a finding of it.',
    sample: { from: null, to: '01a2cd2d-7436-7123-93dd-347db070fbb9' },
  },
  'attack_test.target_removed': {
    targetType: 'attack_test_target',
    details: z.strictObject({}),
    description: 'A target for an attack test was removed, with its agreement, runs and the record of their requests.',
    sample: {},
  },
  'attack_test.verified': {
    targetType: 'attack_test_target',
    details: z.strictObject({ ownership: Code, refusal: Code.optional() }),
    description: 'The proof of ownership of a target was looked at again: whether it holds now, and why it was refused if it was.',
    sample: { ownership: 'proven' },
  },
  'attack_test.agreed': {
    targetType: 'attack_test_target',
    details: z.strictObject({ addresses: Count, rate_per_second: Count }),
    description: 'An owner accepted the agreement for a target with a fresh sign-in: how many addresses the run may reach, and the pace it may keep.',
    sample: { addresses: 2, rate_per_second: 5 },
  },
  'attack_test.started': {
    targetType: 'attack_test',
    details: z.strictObject({ target_id: Uuid, checks: Count, recheck: Count.optional() }),
    description: 'A person started an attack test against a target that proved ownership and whose agreement is open now, how many kinds of check it runs, and how many findings it re-checks after a repair (if any).',
    sample: { target_id: '01a2273d-97a2-7000-9e62-918f72541c95', checks: 7 },
  },
  'attack_test.stopped': {
    targetType: 'attack_test',
    details: z.strictObject({}),
    description: 'Someone pressed Stop now on an attack test. Its gateway closes within a second and the findings so far stay.',
    sample: {},
  },
  'public_code.settings_changed': {
    targetType: 'organization',
    details: z.strictObject({ is_on: z.boolean(), permissive: Code, weak: Code, strong: Code, unknown: Code, waits_for_check: z.boolean(), allowed: z.number().int().min(0) }),
    description: 'An owner or an admin said whether new code is compared with public code before a pull request, what happens with which kind of licence, and how many open-source projects may be used.',
    sample: { is_on: true, permissive: 'note', weak: 'note', strong: 'rewrite', unknown: 'note', waits_for_check: false, allowed: 1 },
  },
  // `signs_in`: a key goes with each question. Not named "key", which the audit writer would replace with [REDACTED].
  'public_code.service_set': {
    targetType: 'organization',
    details: z.strictObject({ host: z.string().max(253), signs_in: z.boolean() }),
    description: 'An owner or an admin agreed that fingerprints of new code go to an outside service, which compares them with public code.',
    sample: { host: 'codes.example.com', signs_in: true },
  },
  'public_code.service_removed': {
    targetType: 'organization',
    details: z.strictObject({ host: z.string().max(253) }),
    description: 'An owner or an admin removed the outside service that compared new code with public code. Nothing goes there any more.',
    sample: { host: 'codes.example.com' },
  },
  'public_code.exported': {
    targetType: 'organization',
    details: z.strictObject({ checks: z.number().int().min(0) }),
    description: 'Somebody downloaded the checks of new code against public code as a table.',
    sample: { checks: 41 },
  },
  'specs.finding.reported': {
    targetType: 'spec_security_finding',
    details: z.strictObject({ projectId: Uuid, findingId: Uuid, outcome: z.enum(['created', 'repeated', 'reopened']) }),
    description: 'The Specs agent reported a security finding for the person it worked for: a new one, one that was there already, or a fixed one that is open again.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', findingId: '01a2273d-97a2-7000-9e62-918f72541cf0', outcome: 'created' },
  },
  'specs.findings.listed': {
    targetType: 'spec_project',
    details: z.strictObject({ projectId: Uuid, findingIds: z.array(Uuid).max(100) }),
    description: "Someone opened a project's list of security findings and saw the titles of these (only findings they are on the list of).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', findingIds: ['01a2273d-97a2-7000-9e62-918f72541cf0'] },
  },
  'specs.finding.viewed': {
    targetType: 'spec_security_finding',
    details: z.strictObject({ projectId: Uuid, findingId: Uuid }),
    description: 'Someone on the list of a security finding opened it.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', findingId: '01a2273d-97a2-7000-9e62-918f72541cf0' },
  },
  'specs.finding.updated': {
    targetType: 'spec_security_finding',
    details: z.strictObject({
      projectId: Uuid,
      findingId: Uuid,
      stateFrom: z.enum(['open', 'fixed', 'dismissed']).optional(),
      stateTo: z.enum(['open', 'fixed', 'dismissed']).optional(),
      severityFrom: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      severityTo: z.enum(['critical', 'high', 'medium', 'low']).optional(),
    }),
    description: 'Someone changed where a security finding stands, or how bad it is.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', findingId: '01a2273d-97a2-7000-9e62-918f72541cf0', stateFrom: 'open', stateTo: 'fixed' },
  },
  'specs.finding.person_added': {
    targetType: 'spec_security_finding',
    details: z.strictObject({ projectId: Uuid, findingId: Uuid, userId: Uuid }),
    description: 'Someone on the list of a security finding let another person of the project see it.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', findingId: '01a2273d-97a2-7000-9e62-918f72541cf0', userId: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.finding.person_removed': {
    targetType: 'spec_security_finding',
    details: z.strictObject({ projectId: Uuid, findingId: Uuid, userId: Uuid }),
    description: 'Someone took a person off the list of a security finding: they no longer see it.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', findingId: '01a2273d-97a2-7000-9e62-918f72541cf0', userId: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.finding.work_item_made': {
    targetType: 'spec_security_finding',
    details: z.strictObject({ projectId: Uuid, findingId: Uuid, workItemId: Uuid }),
    description: 'Someone made a work item from a security finding (its title does not say what the finding is).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', findingId: '01a2273d-97a2-7000-9e62-918f72541cf0', workItemId: '01a2273d-97a2-7000-9e62-918f72541cd0' },
  },
  // TST-5: bugs (ids, keys, statuses and field names; never a title, a description, a reason or a comment's text).
  'specs.test_bug.created': {
    targetType: 'test_bug',
    details: TestBugDetails,
    description: 'Someone filed a bug in a project, on its own or from a run or an execution (which it names); `fields` names those set.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', bugId: '01a2273d-97a2-7000-9e62-918f72541cc0', bug: 'BUG-3', fields: ['description', 'status', 'title'], statusTo: 'unresolved', runId: '01a2273d-97a2-7000-9e62-918f72541cb0', executionId: '01a2273d-97a2-7000-9e62-918f72541cb1', caseId: '01a2273d-97a2-7000-9e62-918f72541ca0' },
  },
  'specs.test_bug.updated': {
    targetType: 'test_bug',
    details: TestBugDetails,
    description: "A bug's fields changed (`fields`), or a work item was linked to it, made from it or removed from it (`workItemId`); a status change names the status before and after.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', bugId: '01a2273d-97a2-7000-9e62-918f72541cc0', bug: 'BUG-3', fields: ['workItems', 'status'], statusFrom: 'unresolved', statusTo: 'planned', workItemId: '01a2273d-97a2-7000-9e62-918f72541c95', workItemOrigin: 'created' },
  },
  'specs.test_bug.resolved': {
    targetType: 'test_bug',
    details: TestBugDetails,
    description: 'A bug became Resolved: set by a person, or by itself (source automation) when every linked work item was done.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', bugId: '01a2273d-97a2-7000-9e62-918f72541cc0', bug: 'BUG-3', fields: ['status'], statusFrom: 'planned', statusTo: 'resolved' },
  },
  'specs.test_bug.deleted': {
    targetType: 'test_bug',
    details: TestBugDetails,
    description: 'A project admin deleted a bug (it leaves the lists; its number is not used again; its history stays).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', bugId: '01a2273d-97a2-7000-9e62-918f72541cc0', bug: 'BUG-3', fields: ['deleted'] },
  },
  'specs.test_bug.commented': {
    targetType: 'test_bug',
    details: z.strictObject({
      projectId: Uuid,
      bugId: Uuid,
      bug: TestBugDetails.shape.bug,
      commentId: Uuid,
      source: z.enum(['person', 'agent', 'automation', 'mcp', 'api']),
      body_chars: Count,
      mentions: Count,
    }),
    description: "Someone wrote in a bug's discussion (the comment's id, source, length and how many people it mentions; never its text).",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', bugId: '01a2273d-97a2-7000-9e62-918f72541cc0', bug: 'BUG-3', commentId: '01a2273d-97a2-7000-9e62-918f72541ca2', source: 'person', body_chars: 42, mentions: 0 },
  },
  // SPC-17: attachments of spec documents, comments and work items (ids, type and size; never a file name or bytes).
  'specs.attachment.added': {
    targetType: 'spec_attachment',
    details: AttachmentDetails,
    description: 'An image or a file was attached to a spec document, a comment or a work item, and passed its checks (ids, type and size).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', attachment_id: '01a2273d-97a2-7000-9e62-918f72541c94', target_type: 'document', target_id: '01a2273d-97a2-7000-9e62-918f72541c91', content_type: 'image/png', size_bytes: 48213 },
  },
  'specs.attachment.deleted': {
    targetType: 'spec_attachment',
    details: AttachmentDetails,
    description: 'An attachment was deleted; a document image a version still uses stays readable until no version uses it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', attachment_id: '01a2273d-97a2-7000-9e62-918f72541c94', target_type: 'work_item', target_id: '01a2273d-97a2-7000-9e62-918f72541c95', content_type: 'text/plain', size_bytes: 1204 },
  },
  // SPC-11: the views of work items (bulk edits, saved views, phases; ids, kinds, field names and counts, never a
  // view's name or query, a phase's name or an item's title).
  'specs.work_items.bulk_updated': {
    targetType: 'spec_project',
    details: z.strictObject({
      count: Count,
      changed: Count,
      fields: z.array(z.enum(['status', 'blockedReason', 'assignee', 'priority', 'phase', 'labelsAdd', 'labelsRemove', 'dueDate'])).max(8),
    }),
    description: 'Someone changed many work items at once from a view (how many were named, how many changed, which fields); each item also has its own `specs.work_item.updated` row.',
    sample: { count: 150, changed: 148, fields: ['assignee', 'priority'] },
  },
  // #1865: what a program changed without a press goes back in one step (counts, the kind of program and whom it worked for).
  'specs.work_items.taken_back': {
    targetType: 'spec_project',
    details: z.strictObject({ count: Count, stayed: Count, from_source: z.enum(['agent', 'automation', 'mcp', 'api']), from_user_id: Uuid.optional(), work_from: IsoTime, work_until: IsoTime, more: z.literal(true).optional() }),
    description:
      'Someone took back what a coding agent, an automation, a script or an agent had changed on work items without a pause: how many have again what they had or are gone, how many stayed because somebody changed or used them since, whom the program worked for and from when until when (`more`: it had changed still other items); each item also has its own row.',
    sample: { count: 38, stayed: 2, from_source: 'mcp', from_user_id: '01a2273d-97a2-7000-9e62-918f72541c95', work_from: '2026-12-29T10:02:11.000Z', work_until: '2026-12-29T10:14:40.000Z' },
  },
  // WI-6: a view's rows leave the product as a file (counts, column ids and filter keys; never the filters' values).
  'specs.work_items.exported': {
    targetType: 'spec_project',
    details: z.strictObject({
      rows: Count,
      columns: z.array(z.enum(WORK_ITEM_TABLE_COLUMNS)).max(WORK_ITEM_TABLE_COLUMNS.length),
      filters: z.array(z.string().max(32)).max(32),
    }),
    description: "Someone downloaded a view of a project's work items as CSV: how many rows, which columns, and which filters were set (their names, never their values).",
    sample: { rows: 148, columns: ['key', 'title', 'status', 'priority', 'assignee', 'phase', 'due', 'updated'], filters: ['phase', 'sort', 'status'] },
  },
  'specs.view.created': {
    targetType: 'saved_view',
    details: SavedViewDetails,
    description: 'Someone saved a view of work items (table, board or roadmap), for themselves or shared with the project.',
    sample: { viewId: '01a2273d-97a2-7000-9e62-918f72541cb0', kind: 'board', shared: false },
  },
  'specs.view.shared': {
    targetType: 'saved_view',
    details: SavedViewDetails,
    description: 'A saved view was shared with the project (`shared: true`) or made personal again (`shared: false`).',
    sample: { viewId: '01a2273d-97a2-7000-9e62-918f72541cb0', kind: 'table', shared: true },
  },
  'specs.view.deleted': {
    targetType: 'saved_view',
    details: SavedViewDetails,
    description: 'A saved view was deleted (by its owner, or a shared one by an admin).',
    sample: { viewId: '01a2273d-97a2-7000-9e62-918f72541cb0', kind: 'roadmap', shared: true },
  },
  'specs.phase.created': {
    targetType: 'phase',
    details: PhaseDetails,
    description: "Someone added a phase to a project's work items (which fields were set; never its name).",
    sample: { phaseId: '01a2273d-97a2-7000-9e62-918f72541cb1', fields: ['name', 'position', 'startDate', 'targetDate'] },
  },
  'specs.phase.updated': {
    targetType: 'phase',
    details: PhaseDetails,
    description: 'A phase was renamed, moved among the others or given other dates or another note (which fields).',
    sample: { phaseId: '01a2273d-97a2-7000-9e62-918f72541cb1', fields: ['targetDate'] },
  },
  'specs.phase.deleted': {
    targetType: 'phase',
    details: z.strictObject({ phaseId: Uuid, items: Count }),
    description: 'A phase was deleted; `items` work items moved to "No phase".',
    sample: { phaseId: '01a2273d-97a2-7000-9e62-918f72541cb1', items: 12 },
  },
  // WI-4: a project's own work item statuses (never their names)
  'specs.work_item_statuses.updated': {
    targetType: 'work_item_statuses',
    details: z.strictObject({
      project_id: Uuid,
      statuses: z.number().int().min(7).max(20),
      added: Count,
      renamed: Count,
      reordered: Count,
      removed: Count,
      itemsMoved: Count,
      defaultCategory: z.enum(['backlog', 'ready']),
      first: z.boolean(),
    }),
    description:
      "A project's work item statuses were replaced: how many it has now, how many were added, renamed, moved or removed, how many items moved to another status of their category with a removed one, the default's category, and whether the project customised them for the first time.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', statuses: 8, added: 1, renamed: 1, reordered: 0, removed: 0, itemsMoved: 0, defaultCategory: 'backlog', first: true },
  },
  'specs.work_item_statuses.reset': {
    targetType: 'work_item_statuses',
    details: z.strictObject({ project_id: Uuid, removed: Count, items: Count }),
    description: "A project's work item statuses went back to the seven built-in ones: how many of its own were removed, and how many items had one (each keeps its category).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', removed: 9, items: 140 },
  },
  // SPC-12: pull requests that follow work items (links and status moves are SPC-10's verbs, with source github).
  'specs.pr_sync.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, changed: z.array(z.enum(['moveItems', 'doneOnMerge', 'commentOnPr'])).min(1).max(3), moveItems: z.boolean(), doneOnMerge: z.boolean(), commentOnPr: z.boolean() }),
    description: "A project's pull request settings changed: which switches, and all three as they are now.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', changed: ['commentOnPr'], moveItems: true, doneOnMerge: true, commentOnPr: true },
  },
  // CWK-5: the videos of cloud runs.
  'specs.run_videos.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, changed: z.array(z.enum(['days', 'pictureInPullRequest'])).min(1).max(2), days: z.number().int(), pictureInPullRequest: z.boolean() }),
    description: "A project's settings of the videos of its cloud runs changed: which of them, and both as they are now: for how many days a video is kept, and whether the pull request shows its first picture.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', changed: ['days'], days: 30, pictureInPullRequest: true },
  },
  'specs.company_map.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, guests: z.boolean() }),
    description: 'Somebody said whether the guests of a project read what a word of the company map means, where it stands in a document that they may read.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', guests: true },
  },
  'specs.pr_sync.rescanned': {
    targetType: 'spec_project_repository',
    details: z.strictObject({ project_id: Uuid, git_repository_id: Uuid }),
    description: "Someone asked for a connected repository's open and recently merged pull requests to be read again (Re-scan).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', git_repository_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  // HND-02: Run in cloud (ids, the item's key, status, codes and amounts; never the brief, task, prompt or thread text).
  'work_item.cloud_run_requested': {
    targetType: 'work_item',
    details: CloudRunDetails,
    description: 'Someone asked for a cloud run of a work item (Run in cloud, or an automation), or an automation started a cloud task (no item, so no target): its workspace, repository, budget and mode.',
    sample: {
      runId: '01a2273d-97a2-7000-9e62-918f72541cb1',
      item: 'NEX-12',
      status: 'queued',
      source: 'person',
      workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2',
      repositoryId: '01a2273d-97a2-7000-9e62-918f72541cb3',
      budgetUsd: 5,
      mode: 'code',
    },
  },
  'work_item.cloud_run_started': {
    targetType: 'work_item',
    details: CloudRunDetails,
    description: "A cloud run's thread started on the workspace's runner (durationMs: from the request).",
    sample: { runId: '01a2273d-97a2-7000-9e62-918f72541cb1', item: 'NEX-12', status: 'running', source: 'person', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', durationMs: 4200 },
  },
  'work_item.cloud_run_finished': {
    targetType: 'work_item',
    details: CloudRunDetails,
    description: 'A cloud run ended: finished, failed, stopped, or refused (by the runner, the kill switch or the plan), with its error code and what it spent.',
    sample: { runId: '01a2273d-97a2-7000-9e62-918f72541cb1', item: 'NEX-12', status: 'finished', source: 'person', spentUsd: 1.2345, durationMs: 1260000 },
  },
  'work_item.cloud_run_stopped': {
    targetType: 'work_item',
    details: CloudRunDetails,
    description: 'Someone stopped a cloud run (the person who asked, the workspace owner or a project Admin); its thread is told to stop.',
    sample: { runId: '01a2273d-97a2-7000-9e62-918f72541cb1', item: 'NEX-12', status: 'stopped', source: 'person', errorCode: 'stopped_by_person', spentUsd: 0.42 },
  },
  'work_item.cloud_run_change_requested': {
    targetType: 'work_item',
    details: CloudRunDetails,
    description: 'Someone asked for a change of what a cloud run made: the same run goes on with another round (never the words).',
    sample: { runId: '01a2273d-97a2-7000-9e62-918f72541cb1', item: 'NEX-12', status: 'queued', source: 'person', spentUsd: 1.2345, round: 2 },
  },
  'work_item.cloud_run_taken_over': {
    targetType: 'work_item',
    details: z.strictObject({ runId: Uuid, item: WorkItemDetails.shape.item, previousAssigneeId: Uuid }),
    description: 'A cloud run took over a work item assigned to someone else, who was told.',
    sample: { runId: '01a2273d-97a2-7000-9e62-918f72541cb1', item: 'NEX-4', previousAssigneeId: '01a2273d-97a2-7000-9e62-918f72541cb4' },
  },
  // DOR-2: the hosts whose addresses may hear of the changes of threads. Neither the address nor the secret is ever in a row.
  'callback_host.added': {
    targetType: 'callback_host',
    details: z.strictObject({ host: z.string().max(253) }),
    description: 'An administrator allowed a host to hear of the changes of threads that are started with an address there. Its secret was shown once.',
    sample: { host: 'ci.example.com' },
  },
  'callback_host.renewed': {
    targetType: 'callback_host',
    details: z.strictObject({ host: z.string().max(253) }),
    description: 'An administrator made the secret of such a host anew. The old one signs too for a day.',
    sample: { host: 'ci.example.com' },
  },
  'callback_host.removed': {
    targetType: 'callback_host',
    details: z.strictObject({ host: z.string().max(253) }),
    description: 'An administrator took such a host away: nothing is sent there any more, also not for threads that work already.',
    sample: { host: 'ci.example.com' },
  },
  // the epic DOR: the ways in that an administrator closes for the whole organisation
  'thread_door.closed': {
    targetType: 'organization',
    details: z.strictObject({ door: z.enum(CLOSABLE_THREAD_DOORS) }),
    description: 'An administrator closed a way in for threads from outside: the API (`api`), other AI tools (`mcp`) or the terminal program (`cli`). Nothing new comes through it; threads that work go on.',
    sample: { door: 'mcp' },
  },
  'thread_door.opened': {
    targetType: 'organization',
    details: z.strictObject({ door: z.enum(CLOSABLE_THREAD_DOORS) }),
    description: 'An administrator opened such a way in again.',
    sample: { door: 'mcp' },
  },
  // DOR-1: threads of Cowork that start outside the app.
  'cowork_thread.requested': {
    targetType: 'cowork_thread',
    details: CoworkThreadDetails,
    description: 'Someone started a thread in a workspace from outside the app: through the API, another AI tool, a chat program, a comment on a pull request or the terminal (door), with its workspace and how that was found, its budget and what it may do without asking.',
    sample: {
      door: 'api',
      workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2',
      repositoryId: '01a2273d-97a2-7000-9e62-918f72541cb3',
      workspaceChoice: 'holds_repository',
      state: 'queued',
      permissionMode: 'guarded',
      budgetUsd: 5,
    },
  },
  // LST-3: whoever was refused there stands beside whoever was not.
  'cowork_thread.refused': {
    targetType: 'cowork_thread',
    details: z.strictObject({
      door: z.enum(COWORK_THREAD_DOORS),
      asked: z.enum(['start', 'message', 'answer', 'stop']),
      reason: z.enum(['rights', 'workspace', 'budget', 'room', 'not_member', 'not_known', 'door_closed']),
      workspaceId: Uuid.optional(),
      repositoryId: Uuid.optional(),
      service: z.literal(true).optional(),
      inTheNameOf: Uuid.optional(),
    }),
    description:
      'Someone asked for a thread from outside the app, or wrote to one, answered one or stopped one there, and was refused; at a door where work begins by itself (`alert`), that person is the one it would have worked for. `reason`: a right is missing (`rights`), they may not work in the workspace or see it (`workspace`), a budget is used up, the chat channel does not listen to them (`room`), they left the organisation, nobody knows whose account it is (`not_known`), or an administrator closed this way in (`door_closed`). What the API refuses before that is `authz.denied`.',
    sample: { door: 'slack', asked: 'start', reason: 'budget', repositoryId: '01a2273d-97a2-7000-9e62-918f72541cb3' },
  },
  'cowork_thread.message_sent': {
    targetType: 'cowork_thread',
    details: CoworkThreadDetails,
    description: 'Someone sent a message to such a thread from outside the app (never the words).',
    sample: { door: 'slack', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', state: 'queued', spentUsd: 0.42 },
  },
  // CLI-2: the terminal, by a person who is signed in there.
  'cowork_thread.approval_answered': {
    targetType: 'cowork_thread',
    details: CoworkThreadDetails,
    description: 'Someone answered from the terminal what such a thread asked to be allowed (never what it wants to do).',
    sample: { door: 'cli', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', state: 'needs_you', answer: 'approve' },
  },
  'cowork_thread.stop_requested': {
    targetType: 'cowork_thread',
    details: CoworkThreadDetails,
    description: 'Someone stopped such a thread from outside the app.',
    sample: { door: 'api', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', state: 'stopped', errorCode: 'stopped_by_person', spentUsd: 0.42 },
  },
  'cowork_thread.started': {
    targetType: 'cowork_thread',
    details: CoworkThreadDetails,
    description: "Such a thread works on its workspace's runner.",
    sample: { door: 'api', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', state: 'working' },
  },
  'cowork_thread.ended': {
    targetType: 'cowork_thread',
    details: CoworkThreadDetails,
    description: 'Such a thread ended: finished, failed or stopped, with its error code and what it spent. A message lets it go on, and then it ends once more.',
    sample: { door: 'api', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', state: 'finished', spentUsd: 1.2345 },
  },
  // DOR-4: chat programs (ids, kinds and settings; never a name, a login or what somebody wrote).
  'cowork_chat.program_connected': {
    targetType: 'cowork_chat_program',
    details: z.strictObject({ kind: ChatKind, isNew: z.boolean() }),
    description: 'Someone connected a chat program, or gave its bot a new login, so that people can start threads of Cowork there.',
    sample: { kind: 'slack', isNew: true },
  },
  'cowork_chat.program_changed': {
    targetType: 'cowork_chat_program',
    details: z.strictObject({ kind: ChatKind, paused: z.boolean() }),
    description: 'Someone paused the bot of a chat program, or let it go on.',
    sample: { kind: 'slack', paused: true },
  },
  'cowork_chat.program_removed': {
    targetType: 'cowork_chat_program',
    details: z.strictObject({ kind: ChatKind }),
    description: 'Someone removed a chat program, with the links of its people and the settings of its channels.',
    sample: { kind: 'slack' },
  },
  'cowork_chat.room_changed': {
    targetType: 'cowork_chat_room',
    details: z.strictObject({ programId: Uuid, kind: ChatKind, repositoryId: Uuid.nullable(), who: z.enum(CHAT_ROOM_WHO), showsReports: z.boolean(), showsCode: z.boolean(), showsCost: z.boolean(), showsData: z.boolean().optional() }),
    description: "Someone changed a channel of a chat program: the repository that threads work in, who may start one, or what its messages show.",
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', repositoryId: '01a2273d-97a2-7000-9e62-918f72541cb3', who: 'linked', showsReports: true, showsCode: false, showsCost: false },
  },
  'cowork_chat.number_shown': {
    targetType: 'cowork_chat_room',
    details: z.strictObject({ programId: Uuid, kind: ChatKind, question: Uuid, result: z.enum(['card', 'none', 'no']), connection: z.string().max(200).nullable(), readers: z.number().int().min(1), isPart: z.boolean() }),
    description: 'An answer about a source was shown in a channel of a chat program, to this many people, with what each of them may see. The answer itself is not kept.',
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', question: '01a2273d-97a2-7000-9e62-918f72541cd7', result: 'card', connection: 'ERP', readers: 6, isPart: true },
  },
  'cowork_chat.account_linked': {
    targetType: 'cowork_chat_account',
    details: ChatAccountDetails,
    description: 'Someone linked their account in a chat program: what they write to the bot there is done with their rights.',
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', userId: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'cowork_chat.account_refused': {
    targetType: 'cowork_chat_account',
    details: ChatAccountDetails,
    description: 'A wrong number was given for the link of an account in a chat program; after a few of them the link ends.',
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', userId: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'cowork_chat.account_unlinked': {
    targetType: 'cowork_chat_account',
    details: ChatAccountDetails,
    description: 'An account in a chat program is linked with nobody any more, by its person or by somebody who looks after the connections.',
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', userId: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  // AUT-8: a workstream that lives in a channel (ids and settings; never a name or what somebody wrote).
  'cowork_chat.workstream_connected': {
    targetType: 'cowork_chat_home',
    details: z.strictObject({ ...ChatHomeWhere, every: z.enum(CHAT_HOME_EVERY) }),
    description: 'Someone let a workstream live in a channel of a chat program: its questions, its results and its summary come there, and what people write there goes to it.',
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', roomId: '01a2273d-97a2-7000-9e62-918f72541c93', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', every: 'week' },
  },
  'cowork_chat.workstream_changed': {
    targetType: 'cowork_chat_home',
    details: z.strictObject({ ...ChatHomeWhere, every: z.enum(CHAT_HOME_EVERY), takenOver: z.boolean() }),
    description: 'Someone changed when the summary of a workstream comes to its channel, or looks after it from now on.',
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', roomId: '01a2273d-97a2-7000-9e62-918f72541c93', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', every: 'day', takenOver: false },
  },
  'cowork_chat.workstream_removed': {
    targetType: 'cowork_chat_home',
    details: z.strictObject(ChatHomeWhere),
    description: 'Someone ended that a workstream lives in a channel. The workstream itself goes on.',
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', roomId: '01a2273d-97a2-7000-9e62-918f72541c93', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2' },
  },
  'cowork_chat.workstream_asked': {
    targetType: 'cowork_chat_home',
    details: z.strictObject({ programId: Uuid, kind: ChatKind, workspaceId: Uuid, what: z.enum(['say', 'tell', 'card', 'pause', 'resume', 'approve', 'allow_thread', 'deny']) }),
    description: 'Someone steered a workstream from its channel: they wrote to its coordinator or to one of its threads, pressed a button of a card, paused it or let it go on, or answered an approval.',
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', what: 'say' },
  },
  'cowork_chat.approval_answered': {
    targetType: 'cowork_thread',
    details: z.strictObject({ programId: Uuid, kind: ChatKind, workspaceId: Uuid, answer: z.enum(['approve', 'allow_thread', 'deny']) }),
    description: 'Someone answered from a chat program what a thread asked to be allowed (never what it wants to do).',
    sample: { programId: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'slack', workspaceId: '01a2273d-97a2-7000-9e62-918f72541cb2', answer: 'approve' },
  },
  // SAG-07: Rebuild index (ids only).
  'code_index.rebuild_requested': {
    targetType: 'workspace',
    details: z.strictObject({ workspace_id: Uuid, repository_id: Uuid }),
    description: "Someone asked a workspace's runner to read every file of a repository's code index again (Rebuild index).",
    sample: { workspace_id: '01a2273d-97a2-7000-9e62-918f72541c95', repository_id: '01a2273d-97a2-7000-9e62-918f72541c96' },
  },
  // SAG-01: agent jobs (ids, kind, target, status, codes, counts and cost; never the instruction, the document or the answer).
  'specs.agent_job.requested': {
    targetType: 'spec_agent_job',
    details: AgentJobDetails,
    description: "Someone asked the project's agent to draft or refine a spec document (its answer becomes suggestions).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c92', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'draft', target: 'requirements', source: 'person', status: 'queued', has_instruction: false, has_selection: false, max_cost_usd: 1 },
  },
  'specs.agent_job.canceled': {
    targetType: 'spec_agent_job',
    details: AgentJobDetails,
    description: 'Someone cancelled an agent job before it ended; it made no suggestion.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'refine', target: 'design', source: 'person', status: 'canceled', error_code: 'canceled', max_cost_usd: 1 },
  },
  'specs.agent_job.finished': {
    targetType: 'spec_agent_job',
    details: AgentJobDetails,
    description: 'An agent job ended: succeeded with its suggestions, failed, cancelled, or refused by the kill switch.',
    sample: {
      project_id: '01a2273d-97a2-7000-9e62-918f72541c90',
      spec_id: '01a2273d-97a2-7000-9e62-918f72541c92',
      document_id: '01a2273d-97a2-7000-9e62-918f72541c91',
      kind: 'draft',
      target: 'requirements',
      source: 'person',
      status: 'succeeded',
      max_cost_usd: 1,
      cost_usd: 0.0123,
      input_units: 5400,
      output_units: 1200,
      suggestion_count: 3,
      skipped_count: 0,
      duration_ms: 42000,
    },
  },
  // SAG-09: Ask the agent (ids, codes, counts and cost; never a question, an answer, a citation or a token).
  'specs.agent_chat.turn_finished': {
    targetType: 'spec_agent_chat',
    details: AgentChatDetails,
    description: "An Ask the agent answer ended: done, failed (error_code) or cancelled, with what it cost and how many sources, proposals and questions it carried.",
    sample: {
      project_id: '01a2273d-97a2-7000-9e62-918f72541c90',
      chat_id: '01a2273d-97a2-7000-9e62-918f72541c97',
      message_id: '01a2273d-97a2-7000-9e62-918f72541c98',
      status: 'done',
      cost_usd: 0.0312,
      tool_calls: 4,
      tools_unreachable: false,
      citation_count: 3,
      proposal_count: 1,
      question_count: 2,
      duration_ms: 21000,
    },
  },
  'specs.agent_chat.proposal_applied': {
    targetType: 'spec_agent_chat',
    details: AgentChatDetails,
    description:
      'Someone applied a proposal of an Ask the agent answer: suggestions (Suggest this change), work items or a new document (Create; count is how many suggestions or items were made), a rename, move or deletion (target_type and target_id name the item), or Draft test cases (Create drafts, TST-2; count is how many cases were made, target_id their spec), or a change to the project\'s feedback (Apply, FB-3: kind feedback; the theme, item, quote and link changes have their own feedback.* rows).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '01a2273d-97a2-7000-9e62-918f72541c97', message_id: '01a2273d-97a2-7000-9e62-918f72541c98', proposal_id: 'p1', kind: 'suggestion', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', count: 2, skipped_count: 0 },
  },
  'specs.agent_chat.proposal_taken_back': {
    targetType: 'spec_agent_chat',
    details: AgentChatDetails,
    description:
      'Someone took back what a card of an Ask the agent answer did, within a day (Take back): work items, changes to work items or Draft test cases. count is how many went or have again what they had, skipped_count how many stayed because somebody worked on them since. Each item and test case has its own row, too.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '01a2273d-97a2-7000-9e62-918f72541c97', message_id: '01a2273d-97a2-7000-9e62-918f72541c98', proposal_id: 'p1', kind: 'work_items', count: 12, skipped_count: 2 },
  },
  'specs.agent_chat.pages_sent': {
    targetType: 'spec_agent_chat',
    details: AgentChatDetails,
    description: 'Someone sent pages of an Ask the agent answer to another person of the project, who reads them and may take them over (Send to somebody), or took them back (to_user_id is null). count is how many; never a title or a word of a page.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '01a2273d-97a2-7000-9e62-918f72541c97', to_user_id: '01a2273d-97a2-7000-9e62-918f72541c99', count: 4 },
  },
  'specs.agent_chat.deleted': {
    targetType: 'spec_agent_chat',
    details: AgentChatDetails,
    description: 'Someone deleted one of their Ask the agent chats (its messages are removed within 24 hours).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '01a2273d-97a2-7000-9e62-918f72541c97', message_count: 6 },
  },
  // AGT-6: chats shared on work items (ids and counts; never a message).
  'specs.agent_chat.shared': {
    targetType: 'spec_agent_chat',
    details: AgentChatDetails,
    description: 'Someone shared one of their Ask the agent chats on a work item of its project (again: a new copy replaced the old one); everyone who may open the item reads the copy.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '01a2273d-97a2-7000-9e62-918f72541c97', share_id: '01a2273d-97a2-7000-9e62-918f72541c99', work_item_id: '01a2273d-97a2-7000-9e62-918f72541c95', message_count: 6 },
  },
  'specs.agent_chat.unshared': {
    targetType: 'spec_agent_chat',
    details: AgentChatDetails,
    description: 'A chat shared on a work item was removed from it, by the person who shared it or a project Admin or Owner; the copy is deleted.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '01a2273d-97a2-7000-9e62-918f72541c97', share_id: '01a2273d-97a2-7000-9e62-918f72541c99', work_item_id: '01a2273d-97a2-7000-9e62-918f72541c95', message_count: 6 },
  },
  // SAG-08: status proposals of a check against code (ids, the state and the commit; never the evidence).
  'specs.status_proposal.accepted': {
    targetType: 'work_item_status_proposal',
    details: StatusProposalDetails,
    description: 'Someone accepted a status proposal of an agent check: its work item moved to Done.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', job_id: '01a2273d-97a2-7000-9e62-918f72541c93', proposal_id: '01a2273d-97a2-7000-9e62-918f72541c94', work_item_id: '01a2273d-97a2-7000-9e62-918f72541c95', state: 'accepted', base_commit: '0123456789abcdef0123456789abcdef01234567' },
  },
  'specs.status_proposal.rejected': {
    targetType: 'work_item_status_proposal',
    details: StatusProposalDetails,
    description: 'Someone rejected a status proposal of an agent check; its work item did not change.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', job_id: '01a2273d-97a2-7000-9e62-918f72541c93', proposal_id: '01a2273d-97a2-7000-9e62-918f72541c94', work_item_id: '01a2273d-97a2-7000-9e62-918f72541c95', state: 'rejected', base_commit: '0123456789abcdef0123456789abcdef01234567' },
  },
  'specs.status_proposals.accepted_all': {
    targetType: 'spec_agent_job',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid.optional(), job_id: Uuid, count: Count, base_commit: z.string().max(64).regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/).optional() }),
    description: "Someone accepted every open done proposal of an agent check at once (Accept all done); count is how many moved to Done.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', job_id: '01a2273d-97a2-7000-9e62-918f72541c93', count: 2, base_commit: '0123456789abcdef0123456789abcdef01234567' },
  },
  // SAG-06: drift checks on pull requests (ids, settings, numbers and codes; never pull request text, paths or evidence).
  // DFT-1: differences between code and documents, or between two documents. Never what a side says, its path or a reason.
  'specs.difference.found': {
    targetType: 'drift_difference',
    details: z.strictObject({ ...DIFFERENCE, found_by: z.enum(DIFFERENCE_FINDERS), before_merge: z.boolean() }),
    description: 'A check of a pull request, an automation or a person found a difference between code and documents (DFT-1); `before_merge`: in a pull request that is not merged yet. Never what the sides say.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', difference_id: '01a2273d-97a2-7000-9e62-918f72541c91', number: 214, found_by: 'pull_request', before_merge: true },
  },
  'specs.difference.merged': {
    targetType: 'drift_difference',
    details: z.strictObject({ ...DIFFERENCE, found_by: z.enum(DIFFERENCE_FINDERS) }),
    description: 'A difference that was found in a pull request before its merge is on the default branch now, so somebody has to answer it (DFT-1).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', difference_id: '01a2273d-97a2-7000-9e62-918f72541c91', number: 214, found_by: 'pull_request' },
  },
  'specs.difference.decided': {
    targetType: 'drift_difference',
    details: z.strictObject({ ...DIFFERENCE, was: z.enum(DIFFERENCE_STATES), answer: z.enum(DECIDED_DIFFERENCE_STATES), right: z.number().int().min(1).max(5).optional(), must_stay: z.literal(true).optional() }),
    description: 'A person said which side of a difference is wrong, or that it is none (DFT-1); `right` is the place that is right, when they named one (DFT-3), and `must_stay` that the code must stay as it is, which is written down as a "do not touch" (MAP-5). Never the reason.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', difference_id: '01a2273d-97a2-7000-9e62-918f72541c91', number: 214, was: 'open', answer: 'code_wrong' },
  },
  'specs.difference.asked': {
    targetType: 'drift_difference',
    details: z.strictObject({ ...DIFFERENCE, asked_user_id: Uuid }),
    description: 'A person asked somebody else which side of a difference is right (DFT-1). Never the words.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', difference_id: '01a2273d-97a2-7000-9e62-918f72541c91', number: 214, asked_user_id: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.difference.handed_over': {
    targetType: 'drift_difference',
    details: z.strictObject({ ...DIFFERENCE, from: Uuid.nullable(), to: Uuid.nullable() }),
    description: 'A difference has another person who looks after it, or none (DFT-1): somebody gave it to them, or the one before may not answer any more and the rule found the next (DFT-5). Never the line that came with it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', difference_id: '01a2273d-97a2-7000-9e62-918f72541c91', number: 214, from: null, to: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.difference.asked_too': {
    targetType: 'drift_difference',
    details: z.strictObject({ ...DIFFERENCE, people: z.array(Uuid).min(1).max(60), why: z.enum(DIFFERENCE_ASKED_TOO_WHY), after_days: z.number().int().min(1).max(60) }),
    description: 'Nobody answered a difference for some working days, so others are asked too (DFT-5): the deputy of whom it waits for, the next person who fits, or the Owners and Admins of the project.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', difference_id: '01a2273d-97a2-7000-9e62-918f72541c91', number: 214, people: ['01a2273d-97a2-7000-9e62-918f72541c92'], why: 'next', after_days: 3 },
  },
  'specs.difference.gone': {
    targetType: 'drift_difference',
    details: z.strictObject({ ...DIFFERENCE, was: z.enum(DIFFERENCE_STATES), why: z.enum(DIFFERENCE_ENDS), repository_id: Uuid.optional(), commit: z.string().max(64).regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/).optional(), document_id: Uuid.optional(), revision: z.number().int().min(0).optional(), same_as: z.number().int().min(1).optional() }),
    description: 'A difference ended by itself (DFT-1): its sides agree again, with the commit or the change of a document that did it; its pull request was closed without a merge; or it turned out to be another one.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', difference_id: '01a2273d-97a2-7000-9e62-918f72541c91', number: 214, was: 'code_wrong', why: 'agree', repository_id: '01a2273d-97a2-7000-9e62-918f72541c92', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9001122334' },
  },
  'specs.difference.reopened': {
    targetType: 'drift_difference',
    details: z.strictObject({ ...DIFFERENCE, was: z.enum(DIFFERENCE_STATES), by: z.enum([...DIFFERENCE_REOPENERS, 'undo']) }),
    description: 'A difference is open again (DFT-1): a person took an answer back, a check found it again, a push or a change of a document put its sides out of step again, its bug was closed without a fix, or all suggestions that followed from its answer were rejected. `undo`: somebody undid what they decided about those, so the answer that it had counts again.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', difference_id: '01a2273d-97a2-7000-9e62-918f72541c91', number: 214, was: 'gone', by: 'code' },
  },
  'specs.alert.hidden': {
    targetType: 'spec_document',
    details: z.strictObject({ ...PAGE_ALERT }),
    description: 'An editor said that an alert beside a page is no problem (PGE-6): nobody sees it any more, until something new comes to it. Its kind, and how many things it was about.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'untested', count: 3 },
  },
  'specs.alert.shown': {
    targetType: 'spec_document',
    details: z.strictObject({ ...PAGE_ALERT }),
    description: 'An editor had an alert beside a page shown again that was hidden for everybody (PGE-6).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'untested', count: 3 },
  },
  // PGE-7: the one-page summary for people who decide. Never a title or a word of it.
  'specs.summary.confirmed': {
    targetType: 'spec_document',
    details: z.strictObject({ ...ONE_PAGE_SUMMARY }),
    description: 'An editor said that a one-page summary is right as it stands (PGE-7), and what it rests on. It is a draft again once its text changes.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', sources: 9 },
  },
  'specs.summary.taken_back': {
    targetType: 'spec_document',
    details: z.strictObject({ ...ONE_PAGE_SUMMARY }),
    description: 'An editor made a one-page summary a draft again that somebody had called right (PGE-7).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', sources: 9 },
  },
  'specs.looked_after.changed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, of: z.enum(['spec', 'feature', 'design']), from: Uuid.nullable(), to: Uuid.nullable() }),
    description: 'Somebody chose who looks after a spec, a feature or a design page, or took the choice back (`to` is null then) (DFT-5): their differences between code and documents go to that person first.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', of: 'spec', from: null, to: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'specs.drift.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({
      project_id: Uuid,
      changes: z
        .strictObject({
          checks: z.strictObject({ from: z.enum(['off', 'linked_prs']), to: z.enum(['off', 'linked_prs']) }).optional(),
          conclusionOnDifference: z.strictObject({ from: z.enum(['neutral', 'failure']), to: z.enum(['neutral', 'failure']) }).optional(),
          comment: z.strictObject({ from: z.boolean(), to: z.boolean() }).optional(),
          forkPullRequests: z.strictObject({ from: z.boolean(), to: z.boolean() }).optional(),
          secondAfterDays: z.strictObject({ from: z.number().int().nullable(), to: z.number().int().nullable() }).optional(),
          adminsAfterDays: z.strictObject({ from: z.number().int().nullable(), to: z.number().int().nullable() }).optional(),
          timeZone: z.strictObject({ from: z.string().max(64), to: z.string().max(64) }).optional(),
          responsible: z.strictObject({ from: Uuid.nullable(), to: Uuid }).optional(),
        })
        .refine((c) => Object.keys(c).length > 0, 'at least one change'),
    }),
    description: "A project's drift check settings changed: each changed setting from and to, including the person drift checks are attributed to (who saved them).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', changes: { conclusionOnDifference: { from: 'neutral', to: 'failure' }, responsible: { from: null, to: '01a2273d-97a2-7000-9e62-918f72541c96' } } },
  },
  'specs.drift.retry_requested': {
    targetType: 'drift_check',
    details: z.strictObject({ project_id: Uuid, drift_check_id: Uuid, repository_id: Uuid, pr_number: z.number().int().min(1) }),
    description: "Someone asked for a stale drift check's GitHub writes again (Retry).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', drift_check_id: '01a2273d-97a2-7000-9e62-918f72541c97', repository_id: '01a2273d-97a2-7000-9e62-918f72541c91', pr_number: 12 },
  },
  'specs.drift.check_completed': {
    targetType: 'drift_check',
    details: z.strictObject({
      driftCheckId: Uuid,
      repositoryId: Uuid,
      prNumber: z.number().int().min(1),
      conclusion: z.enum(['success', 'neutral', 'failure', 'cancelled', 'skipped']),
      itemCount: Count,
    }),
    description: 'A drift check of a pull request completed on GitHub (actor system): its conclusion and how many work items it read.',
    sample: { driftCheckId: '01a2273d-97a2-7000-9e62-918f72541c97', repositoryId: '01a2273d-97a2-7000-9e62-918f72541c91', prNumber: 12, conclusion: 'neutral', itemCount: 3 },
  },
  // SAG-05: feedback and themes (ids, numbers, sources, statuses and field names; never a title, a body, a submitter's
  // name or email, or an address). Keys avoid "key" and "token", which the audit writer would replace with [REDACTED].
  'specs.feedback.created': {
    targetType: 'feedback_item',
    details: z.strictObject({ itemId: Uuid, projectId: Uuid, source: z.enum(FEEDBACK_SOURCES), number: Count.optional() }),
    description:
      "A feedback item arrived in a project's inbox (the trigger `feedback_created` of an automation reads it): its id, source and number (`FB-<number>`: the run of an automation names the item by its key).",
    sample: { itemId: '01a2273d-97a2-7000-9e62-918f72541c97', projectId: '01a2273d-97a2-7000-9e62-918f72541c90', source: 'web_form', number: 12 },
  },
  'specs.feedback.verdict_changed': {
    targetType: 'feedback_theme',
    details: z.strictObject({ projectId: Uuid, themeId: Uuid, number: Count, verdict: z.enum(THEME_VERDICTS), before: z.enum(THEME_VERDICTS).nullable(), by: z.enum(THEME_VERDICT_SOURCES) }),
    description:
      'What a feedback theme is was worked out and is another answer than before (FDB-1): known, new, a bug, back again or not clear, by the agent or by the dates and links alone (`rule`). Never the sentence or the question. The same answer found again writes no row.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', themeId: '01a2273d-97a2-7000-9e62-918f72541c91', number: 3, verdict: 'back_again', before: 'known_gap', by: 'rule' },
  },
  'specs.feedback.theme_answered': {
    targetType: 'feedback_theme',
    details: z.strictObject({ projectId: Uuid, themeId: Uuid, number: Count, answer: z.enum(THEME_VERDICT_ANSWERS), before: z.enum(THEME_VERDICT_ANSWERS).nullable(), itemId: Uuid.nullable(), specId: Uuid.nullable(), asked: z.boolean() }),
    description:
      'Somebody decided what should happen with a feedback theme (FDB-2): raise the work item, fix it now, write a requirement or not now, the answer it takes the place of, and the work item or spec it is about. `asked`: the person may not start Cowork, and somebody who may was asked. Never the reason, which stays in the theme\'s history.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', themeId: '01a2273d-97a2-7000-9e62-918f72541c91', number: 3, answer: 'raise', before: null, itemId: '01a2273d-97a2-7000-9e62-918f72541c92', specId: null, asked: false },
  },
  'specs.feedback.theme_answer_returned': {
    targetType: 'feedback_theme',
    details: z.strictObject({ projectId: Uuid, themeId: Uuid, number: Count }),
    description: "The day of a theme's Not now came (FDB-2; actor system): the question what should happen is open again.",
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', themeId: '01a2273d-97a2-7000-9e62-918f72541c91', number: 3 },
  },
  'specs.feedback.theme_live': {
    targetType: 'feedback_theme',
    details: z.strictObject({ projectId: Uuid, themeId: Uuid, number: Count, by: z.enum(THEME_LIVE_SOURCES) }),
    description: 'What a feedback theme is about is live (FDB-3): a release has all of its work (`release`; actor system), or a person says so (`person`).',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', themeId: '01a2273d-97a2-7000-9e62-918f72541c91', number: 3, by: 'release' },
  },
  'specs.feedback.theme_not_live': {
    targetType: 'feedback_theme',
    details: z.strictObject({ projectId: Uuid, themeId: Uuid, number: Count, how: z.enum(['taken_back', 'undone']) }),
    description: 'A feedback theme is not live after all (FDB-3): a person took it back (`taken_back`), or its work was opened again or its release deleted (`undone`; actor system). Emails that had not gone out do not go out.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', themeId: '01a2273d-97a2-7000-9e62-918f72541c91', number: 3, how: 'taken_back' },
  },
  'specs.feedback.theme_back': {
    targetType: 'feedback_theme',
    details: z.strictObject({ projectId: Uuid, themeId: Uuid, number: Count, itemId: Uuid, reports: Count }),
    description: 'A feedback theme that was live is reported again on a version that has the fix (FDB-3; actor system): the first report that says so, and how many do.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', themeId: '01a2273d-97a2-7000-9e62-918f72541c91', number: 3, itemId: '01a2273d-97a2-7000-9e62-918f72541c92', reports: 1 },
  },
  'specs.feedback.people_told': {
    targetType: 'feedback_theme',
    details: z.strictObject({ projectId: Uuid, themeId: Uuid, number: Count, emails: Count, members: Count, byItself: z.boolean() }),
    description:
      'The people who wrote about a feedback theme are told that it is live (FDB-3): how many by email and how many in Nexgile, and whether it went out by itself (actor system) or a person sent it. Never who they are, their address or the words.',
    sample: { projectId: '01a2273d-97a2-7000-9e62-918f72541c90', themeId: '01a2273d-97a2-7000-9e62-918f72541c91', number: 3, emails: 4, members: 2, byItself: false },
  },
  'feedback.item_created': {
    targetType: 'feedback_item',
    details: z.strictObject({ project_id: Uuid, number: Count, source: z.enum(FEEDBACK_SOURCES) }),
    description: 'A feedback item was stored (`FB-<number>`): actor `anonymous` for the public form and for a customer\'s own application (BTN-1), `webhook` for an alarm of a monitoring tool (BTN-4), `api_token` for a token, `user` for a member or an MCP client acting for one.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 12, source: 'api' },
  },
  'feedback.item_updated': {
    targetType: 'feedback_item',
    details: z.strictObject({ project_id: Uuid, number: Count, fields: z.array(z.enum(['status', 'theme', 'duplicateOf'])).min(1).max(3), status: z.enum(FEEDBACK_STATUSES) }),
    description: "A feedback item was triaged: the names of the fields that changed and the item's status after the change. Actor `webhook`: an alarm was over and nobody worked on it, or it came again (BTN-4).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 12, fields: ['status', 'theme'], status: 'triaged' },
  },
  'feedback.theme_created': {
    targetType: 'feedback_theme',
    details: z.strictObject({ project_id: Uuid, number: Count }),
    description: 'A feedback theme was created (`THM-<number>`).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 3 },
  },
  'feedback.theme_updated': {
    targetType: 'feedback_theme',
    details: z.strictObject({
      project_id: Uuid,
      number: Count,
      fields: z.array(z.enum(['title', 'description', 'status', 'type', 'priority', 'feature', 'assignee', 'labels', 'brief'])).min(1).max(9),
      status: z.enum(THEME_STATUSES),
    }),
    description: "A feedback theme changed: the names of the fields that changed (also type, priority, feature, assignee, labels and brief), never their text, and the theme's status after the change.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 3, fields: ['status'], status: 'planned' },
  },
  'feedback.case_saved': {
    targetType: 'feedback_theme',
    details: z.strictObject({ project_id: Uuid, number: Count, fields: z.array(z.enum(['state', ...Object.keys(EMPTY_THEME_CASE)])).max(10), state: z.enum(THEME_CASE_OPEN_STATES) }),
    description: "A feedback theme's business case was started or changed (SCP-8): the names of the fields that changed and how far the case is, never a text or an amount.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 3, fields: ['problem', 'cost'], state: 'working' },
  },
  'feedback.case_removed': {
    targetType: 'feedback_theme',
    details: z.strictObject({ project_id: Uuid, number: Count }),
    description: "A feedback theme's business case was removed (SCP-8; only one that nobody decided about).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 3 },
  },
  'feedback.case_decided': {
    targetType: 'feedback_theme',
    details: z.strictObject({ project_id: Uuid, number: Count, decision: z.enum([...THEME_CASE_OUTCOMES, 'reopened']), from: z.enum(THEME_CASE_STATES) }),
    description: "A decision about a feedback theme's business case (SCP-8): yes, no, later or reopened, and the state before it. Never the reason, which stays in the case's history.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 3, decision: 'yes', from: 'to_decide' },
  },
  'feedback.case_returned': {
    targetType: 'feedback_theme',
    details: z.strictObject({ project_id: Uuid, number: Count }),
    description: "The date of a decision Later came, so the feedback theme's business case waits for a decision again (SCP-8; by the system).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 3 },
  },
  'feedback.case_result': {
    targetType: 'feedback_theme',
    details: z.strictObject({ project_id: Uuid, number: Count, result: z.enum(THEME_CASE_RESULTS) }),
    description: 'Someone said whether the promised value of a business case came true, after its theme shipped (SCP-8): yes, partly or no, never the note.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 3, result: 'partly' },
  },
  'feedback.theme_merged': {
    targetType: 'feedback_theme',
    details: z.strictObject({ project_id: Uuid, number: Count, into_id: Uuid, into_number: Count, items: Count, quotes: Count }),
    description:
      'A feedback theme was merged into another (FB-3, the project agent\'s Groom themes, applied or approved by a person): how many of its feedback items and quotes moved to `into`. The theme itself is archived (its own `feedback.theme_updated` row).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', number: 4, into_id: '01a2273d-97a2-7000-9e62-918f72541c91', into_number: 1, items: 5, quotes: 3 },
  },
  'feedback.proposals_accepted': {
    targetType: 'spec_agent_job',
    details: z.strictObject({ project_id: Uuid, jobId: Uuid, count: Count }),
    description:
      'Someone accepted theme proposals of a Suggest themes agent job (`group_feedback`): once for one Accept and once per Accept all, count is how many items got their theme. The themes it made and the items it triaged have their own rows.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', jobId: '01a2273d-97a2-7000-9e62-918f72541c93', count: 12 },
  },
  'feedback.proposal_rejected': {
    targetType: 'feedback_theme_proposal',
    details: z.strictObject({ project_id: Uuid, jobId: Uuid, item_id: Uuid }),
    description: 'Someone rejected a theme proposal of a Suggest themes agent job; its item did not change.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', jobId: '01a2273d-97a2-7000-9e62-918f72541c93', item_id: '01a2273d-97a2-7000-9e62-918f72541c97' },
  },
  'feedback.attachment_added': {
    targetType: 'feedback_attachment',
    details: z.strictObject({ project_id: Uuid, item_id: Uuid, content_type: AttachmentDetails.shape.content_type, size_bytes: Bytes }),
    description:
      'A file attached to a feedback item passed its checks and shows on the item: the item, its type and size (never its name or bytes). Actor `user` for a person, `api_token` for an upload through the API.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', item_id: '01a2273d-97a2-7000-9e62-918f72541c97', content_type: 'image/png', size_bytes: 48_213 },
  },
  'feedback.link_added': {
    targetType: 'feedback_link',
    // WI-7: an `external` link has no to_id; its address is the project's content and stays out of the audit log
    details: z.strictObject({ project_id: Uuid, from_kind: z.enum(FEEDBACK_LINK_FROM_KINDS), from_id: Uuid, to_kind: z.enum(FEEDBACK_LINK_TO_KINDS), to_id: Uuid.nullable() }),
    description: 'A feedback item or theme was linked to a spec, a work item or an external address (also when Create work item or Create spec made the target); an external address is not recorded.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', from_kind: 'theme', from_id: '01a2273d-97a2-7000-9e62-918f72541c97', to_kind: 'work_item', to_id: '01a2273d-97a2-7000-9e62-918f72541c98' },
  },
  'feedback.link_removed': {
    targetType: 'feedback_link',
    details: z.strictObject({ project_id: Uuid, from_kind: z.enum(FEEDBACK_LINK_FROM_KINDS), from_id: Uuid, to_kind: z.enum(FEEDBACK_LINK_TO_KINDS), to_id: Uuid.nullable() }),
    description: 'A link of a feedback item or theme to a spec, a work item or an external address was removed.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', from_kind: 'item', from_id: '01a2273d-97a2-7000-9e62-918f72541c97', to_kind: 'spec', to_id: '01a2273d-97a2-7000-9e62-918f72541c98' },
  },
  'feedback.quote_added': {
    targetType: 'feedback_quote',
    details: z.strictObject({ project_id: Uuid, theme_id: Uuid, item_id: Uuid, start: Count, end: Count }),
    description: "Words of a feedback item were quoted in a theme (FB-1): the theme, the item and where the words are in the item's text (never the words).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', theme_id: '01a2273d-97a2-7000-9e62-918f72541c97', item_id: '01a2273d-97a2-7000-9e62-918f72541c98', start: 12, end: 64 },
  },
  'feedback.quote_removed': {
    targetType: 'feedback_quote',
    details: z.strictObject({ project_id: Uuid, theme_id: Uuid, item_id: Uuid, start: Count, end: Count }),
    description: 'A quote of a feedback item was removed from its theme (FB-1).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', theme_id: '01a2273d-97a2-7000-9e62-918f72541c97', item_id: '01a2273d-97a2-7000-9e62-918f72541c98', start: 12, end: 64 },
  },
  'feedback.form_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, enabled: z.boolean(), allowAnonymous: z.boolean(), introChanged: z.boolean(), tellByItself: z.boolean().optional() }),
    description: "A project's public feedback form was changed: whether it is on and takes anonymous posts after the change, whether its intro text changed (never the text), and whether messages that something is live go out by themselves (`tellByItself`, FDB-3).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', enabled: true, allowAnonymous: true, introChanged: false, tellByItself: false },
  },
  'feedback.form_rotated': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid }),
    description: "A project's public feedback form got a new link (Rotate link): the old link answers 404 at once.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'feedback.alarm_address_made': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, replaced: z.boolean() }),
    description: 'A project got an address that its monitoring posts alarms to (BTN-4); `replaced`: another one ended with it. Never the address, which holds a secret.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', replaced: false },
  },
  'feedback.alarm_address_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, enabled: z.boolean() }),
    description: "A project's address for alarms was switched on or off (BTN-4): while off, what is posted there is refused and nothing is stored.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', enabled: false },
  },
  'feedback.alarm_address_removed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid }),
    description: "A project's address for alarms was removed (BTN-4): it ended at once, the feedback that came through it stays.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'feedback.sender_added': {
    targetType: 'feedback_sender',
    details: z.strictObject({ project_id: Uuid, addresses: Count }),
    description: 'A sender was added to a project (BTN-1): a place its feedback button stands in, with a public key that can only send, and how many addresses may send with it (never the key or the addresses).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', addresses: 2 },
  },
  'feedback.sender_changed': {
    targetType: 'feedback_sender',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(['name', 'addresses', 'look', 'work_item', 'enabled'])), enabled: z.boolean() }),
    description: 'A feedback sender got another name, other allowed addresses or another look of its button, was switched on or off (BTN-1), or a work item was made of it for an agent (BTN-3): which of them, never their values.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['enabled'], enabled: false },
  },
  // BTN-3: the address of a project for emails that become feedback (never the address).
  'feedback.mail_address_made': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, replaced: z.boolean() }),
    description: 'BTN-3: a project got an address for emails that become feedback; `replaced`: it had one before, which takes no emails any more.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', replaced: false },
  },
  'feedback.mail_address_removed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid }),
    description: 'BTN-3: the address of a project for emails that become feedback was taken away. The messages that came stay.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'feedback.sender_key_changed': {
    targetType: 'feedback_sender',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A feedback sender got a new public key (BTN-1): the old one ended at once.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'feedback.sender_secret_made': {
    targetType: 'feedback_sender',
    details: z.strictObject({ project_id: Uuid, replaced: z.boolean() }),
    description: "A secret key was made for a feedback sender, with which the organisation's own server signs messages (BTN-1); `replaced`: another one ended with it. Never the key.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', replaced: false },
  },
  'feedback.sender_secret_removed': {
    targetType: 'feedback_sender',
    details: z.strictObject({ project_id: Uuid }),
    description: 'The secret key of a feedback sender was removed (BTN-1): signed messages are refused.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'feedback.sender_removed': {
    targetType: 'feedback_sender',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A feedback sender was deleted (BTN-1): its key ended, its messages stay.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'feedback.sender_forgotten': {
    targetType: null,
    details: z.strictObject({ project_id: Uuid.nullable(), items: Count, by: z.enum(['person', 'link']) }),
    description:
      'The name and email address of somebody who wrote feedback were deleted at once because they asked for it (FDB-3): by a person of the team, for one project (`person`), or by themselves with the link in our email, for the whole organisation (`link`; actor anonymous). `items`: how many they stood on; never whose.',
    sample: { project_id: null, items: 3, by: 'link' },
  },
  'feedback.submitter_erased': {
    targetType: null,
    details: z.strictObject({ items: Count, reason: z.string().max(200) }),
    description: "Support removed an outsider's name and email from the organisation's feedback items for a deletion request (`bun run admin feedback-find --erase`; actor the operator, reason the ticket); never the address.",
    sample: { items: 2, reason: 'PRIV-1234' },
  },
  // JSY-1.1: tickets read from the organisation's tracker (ids, kinds and counts; never a key, a name or an address).
  'specs.tracker.added': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, connection_id: Uuid, kind: ConnectionKind, again: z.boolean() }),
    description: 'JSY-1: a project of the tracker was chosen to be copied into a Specs project, through `connection_id`. `again`: its copy was here from before, without a connection.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', connection_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'jira_cloud', again: false },
  },
  'specs.tracker.updated': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, changed: z.array(z.enum(['paused', 'resumed', 'fields', 'comments', 'bots'])).max(4), fields: Count, comments: z.enum(TRACKER_COMMENT_READING) }),
    description: 'JSY-1: the reading of a project of the tracker was paused or resumed, other own `fields` are copied, by number, or (JSY-3) other `comments`, or the list of programs whose comments are left out was changed.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', changed: ['fields', 'comments'], fields: 2, comments: 'all' },
  },
  'specs.tracker.read_asked': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid }),
    description: 'JSY-1: a person had a project of the tracker read now.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.tracker.removed': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, copy: z.enum(['keep', 'delete']), tickets: Count }),
    description: 'JSY-1: a project of the tracker is not read any more. `keep`: its copied `tickets` stay as they are; `delete`: they are deleted.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', copy: 'delete', tickets: 38412 },
  },
  'specs.tracker.mapped': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, types: Count, statuses: Count, changed: Count, by_age: z.boolean(), group_by: z.enum(TRACKER_GROUPINGS) }),
    description: "JSY-1: a person kept what the tickets of a project of the tracker become: how many `types` and `statuses` it names, how many of them are `changed` from Nexgile's proposal, whether old tickets are left out (`by_age`), and how an import groups them.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', types: 6, statuses: 14, changed: 2, by_age: true, group_by: 'epic' },
  },
  'specs.tracker.mapping_set_saved': {
    targetType: 'tracker_mapping_set',
    details: z.strictObject({ again: z.boolean() }),
    description: 'JSY-1: a mapping was kept as a set that every project of the organisation can start from; `again`: it replaced the one of the same name.',
    sample: { again: false },
  },
  'specs.tracker.mapping_set_removed': {
    targetType: 'tracker_mapping_set',
    details: z.strictObject({}),
    description: 'JSY-1: such a set was removed. The projects that started from it keep their mapping.',
    sample: {},
  },
  // JSY-2.1: keeping work items and tickets in step (fields, ids and counts; never the name of a person or a priority).
  'specs.tracker.sync_changed': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, on: z.boolean(), set_by_jira: TicketFields, set_here: TicketFields.optional(), priorities: Count, people: Count, statuses: Count.optional(), new_tickets: z.boolean().optional() }),
    description:
      'JSY-2: a person changed how work items and the tickets of a project of the tracker are kept in step: whether they are (`on`), the fields that the tracker sets and those that are set here and sent, how many names of priorities and how many statuses got a meaning, for how many accounts of Jira it was said who they are, and whether new tickets become work items by themselves.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', on: true, set_by_jira: ['assignee'], set_here: ['status'], priorities: 1, people: 12, statuses: 2, new_tickets: false },
  },
  'specs.tracker.agent_starts_changed': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, assigned: z.boolean(), mentioned: z.boolean(), roles: z.array(z.enum(AUTOMATION_LABEL_STARTER_ROLES)), people: Count, repository_id: Uuid.nullable() }),
    description:
      'DOR-7: an owner or admin changed which tickets of a project of the tracker give an agent work: those that are assigned to it, comments that mention it, for which roles of the project and how many people by name, and the repository in which it works (null: the usual one).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', assigned: true, mentioned: true, roles: ['owner', 'admin', 'editor'], people: 0, repository_id: null },
  },
  'specs.tracker.sending_started': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, set_here: TicketFields, new_access: z.boolean(), expires_at: z.iso.datetime().nullable() }),
    description: 'JSY-2: a person started that changes of work items are sent to their tickets: the fields that are set here, and whether they gave a token that may write (never the token itself) with its end.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', set_here: ['status'], new_access: true, expires_at: null },
  },
  'specs.tracker.sending_refused': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, reason: z.string().max(60) }),
    description: 'JSY-2: the sending was not started because the tracker refused the sign-in, or it lacks a right. Nothing was stored.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', reason: 'rights_missing' },
  },
  'specs.tracker.sending_stopped': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, access_deleted: z.boolean(), other_projects: Count }),
    description: 'JSY-2: a person stopped the sending of a project. `access_deleted`: they deleted the token that may write too, which stopped `other_projects` of the same connection.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', access_deleted: false, other_projects: 0 },
  },
  'specs.tracker.sending_retried': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid }),
    description: 'JSY-2: a person asked that every change is tried again that a ticket did not take.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.tracker.ticket_made': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, item: z.string().max(40) }),
    description: 'JSY-2: a person made a ticket of a work item (`item`: its key).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', item: 'NEX-12' },
  },
  'specs.tracker.spec_tickets_asked': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, levels: z.array(z.enum(TICKET_LEVELS)).max(3) }),
    description: 'A person had the tickets of a whole spec made that are missing: for the spec (`epic`), its requirements (`story`) and its work items (`task`), as `levels` says.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', levels: ['epic', 'story', 'task'] },
  },
  'specs.tracker.spec_tickets_made': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, spec_id: Uuid, made: Count, refused: Count, stopped: z.boolean() }),
    description: 'The making that `specs.tracker.spec_tickets_asked` started is over, for the person who asked: how many tickets were `made` and how many the tracker `refused`. `stopped`: some are missing still, because it could not go on.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', spec_id: '01a2273d-97a2-7000-9e62-918f72541c91', made: 49, refused: 0, stopped: false },
  },
  'specs.tracker.webhook_made': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, by: z.enum(['person', 'nexgile']), again: z.boolean() }),
    description: 'JSY-2: a webhook was made by which the tracker tells of changed tickets: by a `person` there, with the address and secret of the answer, or by `nexgile` through the connection. `again`: it replaced one.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', by: 'person', again: false },
  },
  'specs.tracker.webhook_removed': {
    targetType: 'tracker_project',
    details: z.strictObject({ project_id: Uuid, by: z.enum(['person', 'nexgile']) }),
    description: 'JSY-2: the webhook was taken away; its messages are refused from then on. `by`: who had made it there.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', by: 'nexgile' },
  },
  'specs.tracker.webhook_refused': {
    targetType: 'tracker_project',
    details: z.strictObject({ reason: z.enum(['missing', 'malformed', 'invalid', 'old']) }),
    description: "JSY-2: a message of a project's webhook was refused with 401, because its signature or secret is missing or wrong, or because it was signed more than a minute ago (`old`, Linear; at most one row per webhook a minute).",
    sample: { reason: 'invalid' },
  },
  // DSI-5: files in Figma whose frames requirements show (ids and counts; never a name or an address).
  'specs.figma.file_added': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, connection_id: Uuid, file_id: Uuid, again: z.boolean() }),
    description: 'DSI-5: a file in Figma was chosen for a project, through `connection_id`: its frames can become sources of requirements. `again`: it was there before, with frames that sources name.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', connection_id: '01a2273d-97a2-7000-9e62-918f72541c91', file_id: '01a2273d-97a2-7000-9e62-918f72541c92', again: false },
  },
  'specs.figma.file_removed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, file_id: Uuid, frames: Count }),
    description: 'DSI-5: a file in Figma was taken off a project: it is not read any more. The `frames` that sources name stay as they were read last.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', file_id: '01a2273d-97a2-7000-9e62-918f72541c92', frames: 3 },
  },
  'specs.figma.settings_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, ready_only: z.boolean() }),
    description: 'DSI-5: whether only frames that are marked ready for development in Figma can become sources in a project.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', ready_only: true },
  },
  // Any other system with an MCP server (docs/specs/other-systems.md): ids only, never a name, a question or an answer.
  'specs.systems.changed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, connection_id: Uuid, on: z.boolean() }),
    description: "A connected system that has an MCP server was switched on or off for a project: whether the project's agent may look there. What the agent asks is recorded as `mcp.tool_called`.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', connection_id: '01a2273d-97a2-7000-9e62-918f72541c92', on: true },
  },
  'specs.systems.signed_in': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ renews: z.boolean() }),
    description: 'A person signed in at a connected system with their own account, so that the agent sees there what they may see. `renews`: the system lets Nexgile renew the sign-in without them.',
    sample: { renews: true },
  },
  'specs.systems.signed_out': {
    targetType: 'knowledge_connection',
    details: z.strictObject({}),
    description: 'A person ended their own sign-in at a connected system: their tokens are deleted here, and given back there where the system takes that.',
    sample: {},
  },
  // SRC-17: approved specs published in Confluence or SharePoint (ids, kinds and counts; never an address, a title or a credential).
  'specs.publishing.target_added': {
    targetType: 'publish_target',
    details: z.strictObject({ kind: PublishKind, sign_in: z.enum(['secret', 'certificate', 'token', 'relay']), expires_at: z.iso.datetime({ offset: true }).nullable() }),
    description: 'SRC-17: a space of Confluence or a folder of SharePoint was added as a place to publish approved specs to, with a credential that may write there and in no other place that it sees. `sign_in` `relay`: a relay in the customer\'s network has the credential. `expires_at`: when the credential ends, where that is known.',
    sample: { kind: 'confluence_cloud', sign_in: 'token', expires_at: '2027-12-20T00:00:00.000Z' },
  },
  'specs.publishing.target_refused': {
    targetType: 'publish_target',
    details: z.strictObject({ kind: PublishKind, operation: z.enum(['add', 'credential']), reason: z.string().max(60), places: Count }),
    description: 'SRC-17: a place to publish to, or a new credential of one, was refused, and nothing of it is stored. `reason`: a word such as `credential_refused`, `place_read_only` or `writes_elsewhere`; `places`: in how many other places the credential could write.',
    sample: { kind: 'confluence_cloud', operation: 'add', reason: 'writes_elsewhere', places: 3 },
  },
  'specs.publishing.target_checked': {
    targetType: 'publish_target',
    details: z.strictObject({ kind: PublishKind, result: z.string().max(60) }),
    description: 'SRC-17: somebody had a place to publish to checked. `result`: `ok`, or why it does not work.',
    sample: { kind: 'sharepoint', result: 'ok' },
  },
  'specs.publishing.target_credential_changed': {
    targetType: 'publish_target',
    details: z.strictObject({ kind: PublishKind, sign_in: z.enum(['secret', 'certificate', 'token']), expires_at: z.iso.datetime({ offset: true }).nullable() }),
    description: 'SRC-17: a place to publish to got a new credential, which was checked first. The earlier one is gone.',
    sample: { kind: 'sharepoint', sign_in: 'certificate', expires_at: '2027-06-30T00:00:00.000Z' },
  },
  'specs.publishing.target_removed': {
    targetType: 'publish_target',
    details: z.strictObject({ kind: PublishKind, projects: Count }),
    description: 'SRC-17: a place to publish to was removed with its credential. The `projects` that published there publish nowhere now; the pages stay there.',
    sample: { kind: 'confluence_datacenter', projects: 2 },
  },
  'specs.publishing.project_changed': {
    targetType: 'spec_project',
    details: z.strictObject({ target_id: Uuid.nullable(), specs: z.enum(['all', 'chosen']), marked: Count }),
    description: 'SRC-17: where a project publishes its approved specs. `target_id`: null when it publishes nowhere any more; `specs`: every one, or those that somebody publishes by hand; `marked`: how many that were approved already are published at once.',
    sample: { target_id: '01a2273d-97a2-7000-9e62-918f72541c91', specs: 'all', marked: 4 },
  },
  'specs.publishing.asked': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, limited_sources: Count }),
    description: 'SRC-17: somebody published a spec by hand, or tried again. `limited_sources`: how many of its sources only some people can read, to which they said yes.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', limited_sources: 0 },
  },
  'specs.publishing.stopped': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid }),
    description: 'SRC-17: approvals do not publish a spec any more. Its pages stay there.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.publishing.published': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, kind: PublishKind, documents: Count, made: Count, changed: Count }),
    description: 'SRC-17: the approved versions of a spec were written to the place its project publishes to: `made` new pages or files, `changed` ones that were there. Actor: the system.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'confluence_cloud', documents: 3, made: 4, changed: 4 },
  },
  'specs.publishing.edits_found': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, kind: PublishKind, suggestions: Count, comments: Count }),
    description: 'SRC-18: somebody changed the text of a published page, which became `suggestions` and `comments` in the documents of the spec. Nothing of it is published until they are decided, for 14 days at most. Actor: the system.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'confluence_cloud', suggestions: 1, comments: 0 },
  },
  // DBR-2: configuration tables (ids and counts; never a table's name, a column or a value).
  'specs.config_table.imported': {
    targetType: 'config_table',
    details: z.strictObject({ project_id: Uuid, table_id: Uuid, version: Count, rows: Count, columns_left_out: Count, columns_kept_with_reason: Count, sources_changed: Count }),
    description: 'DBR-2: an export of a configuration table was imported (`version` counts the imports of the table). `columns_kept_with_reason`: columns that hold personal data and stay, for which the person gave a reason. `sources_changed`: sources of requirements whose cell has another value now, or is gone.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', table_id: '01a2273d-97a2-7000-9e62-918f72541c91', version: 2, rows: 24, columns_left_out: 1, columns_kept_with_reason: 0, sources_changed: 1 },
  },
  'specs.config_table.removed': {
    targetType: 'config_table',
    details: z.strictObject({ project_id: Uuid, table_id: Uuid, sources: Count }),
    description: 'DBR-2: a configuration table was taken off a project, with its rows. The `sources` that name a cell of it keep the value they rest on.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', table_id: '01a2273d-97a2-7000-9e62-918f72541c91', sources: 3 },
  },
  // DBR-8: code that is probably never used (ids and counts; never the name of a list, a program or a file).
  'specs.usage_list.imported': {
    targetType: 'usage_list',
    details: z.strictObject({ project_id: Uuid, list_id: Uuid, kind: z.enum(USAGE_LIST_KINDS), names: Count, called: Count, dropped: Count, days: Count }),
    description: 'DBR-8: a list of what production called was imported: its `names`, how many of them were `called`, and how many `days` it counts. `dropped`: names that were not taken over, since they look like personal data or a secret.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'programs', names: 812, called: 640, dropped: 0, days: 396 },
  },
  'specs.usage_list.removed': {
    targetType: 'usage_list',
    details: z.strictObject({ project_id: Uuid, list_id: Uuid }),
    description: 'DBR-8: such a list was removed. What only it said of the code is no longer known.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', list_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.unused_code.marked': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, connection_id: Uuid, kept: z.boolean() }),
    description: 'DBR-8: a person put a piece of code that is probably never used back into the runs that write documents from code (`kept`), or took that back.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', connection_id: '01a2273d-97a2-7000-9e62-918f72541c91', kept: true },
  },
  'specs.config_table.map_written': {
    targetType: 'config_table',
    details: z.strictObject({ project_id: Uuid, table_id: Uuid, document_id: Uuid, created: z.boolean(), suggestions: Count, with_code: z.boolean() }),
    description: 'DBR-6: the map of a plan of batch jobs was written: a new system design document (`created`), or `suggestions` in the one that was there. `with_code`: it says what the code of a repository says too.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', table_id: '01a2273d-97a2-7000-9e62-918f72541c91', document_id: '01a2273d-97a2-7000-9e62-918f72541c92', created: true, suggestions: 0, with_code: true },
  },
  // DBR-10: programs whose source is lost (ids, counts and codes; never a name, an address, a value or a message).
  'specs.lost_program.created': {
    targetType: 'lost_program',
    details: z.strictObject({ project_id: Uuid, program_id: Uuid, kind: z.enum(LOST_PROGRAM_KINDS), test_system: z.boolean(), production_addresses: Count }),
    description: 'DBR-10: a program whose source is lost was added to a project. `test_system`: the person said that its address is a test system, where values may be tried. `production_addresses`: how many addresses of the real system are marked.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', program_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'web', test_system: true, production_addresses: 1 },
  },
  'specs.lost_program.updated': {
    targetType: 'lost_program',
    details: z.strictObject({ project_id: Uuid, program_id: Uuid, test_address_changed: z.boolean(), test_system: z.boolean(), production_addresses: Count }),
    description: 'DBR-10: the name, the description or the addresses of such a program were changed.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', program_id: '01a2273d-97a2-7000-9e62-918f72541c91', test_address_changed: false, test_system: true, production_addresses: 2 },
  },
  'specs.lost_program.deleted': {
    targetType: 'lost_program',
    details: z.strictObject({ project_id: Uuid, program_id: Uuid, screens: Count }),
    description: 'DBR-10: such a program was deleted, with what was recorded of its `screens`. The document made of it stays.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', program_id: '01a2273d-97a2-7000-9e62-918f72541c91', screens: 6 },
  },
  'specs.lost_program.screen_changed': {
    targetType: 'lost_program',
    details: z.strictObject({ project_id: Uuid, program_id: Uuid, screen_id: Uuid, change: z.enum(['added', 'changed', 'accepted', 'deleted', 'value_added', 'value_deleted']), fields: Count, buttons: Count, messages: Count }),
    description: 'DBR-10: a screen was recorded, changed, accepted by a person or deleted, or a person added or deleted a value that was tried on it. The counts are what it has afterwards (of a deleted one: what it had).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', program_id: '01a2273d-97a2-7000-9e62-918f72541c91', screen_id: '01a2273d-97a2-7000-9e62-918f72541c92', change: 'accepted', fields: 4, buttons: 2, messages: 1 },
  },
  'specs.lost_program.note_changed': {
    targetType: 'lost_program',
    details: z.strictObject({ project_id: Uuid, program_id: Uuid, note_id: Uuid, kind: z.enum(PROGRAM_NOTE_KINDS), change: z.enum(['added', 'settled', 'reopened', 'deleted']) }),
    description: 'DBR-10: a person changed what is still to be looked at (`wish`, `aside`: an entry that is not looked at) or a question about such a program. `settled`: it was looked at, or answered.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', program_id: '01a2273d-97a2-7000-9e62-918f72541c91', note_id: '01a2273d-97a2-7000-9e62-918f72541c92', kind: 'question', change: 'settled' },
  },
  'specs.lost_program.document_written': {
    targetType: 'lost_program',
    details: z.strictObject({ project_id: Uuid, program_id: Uuid, document_id: Uuid, created: z.boolean(), rules: Count }),
    description: 'DBR-10: the observed rules of such a program were written into its document: a new one (`created`), or as suggestions in the one that was there.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', program_id: '01a2273d-97a2-7000-9e62-918f72541c91', document_id: '01a2273d-97a2-7000-9e62-918f72541c92', created: true, rules: 14 },
  },
  'specs.lost_program.session_started': {
    targetType: 'lost_program',
    details: z.strictObject({ project_id: Uuid, program_id: Uuid, session_id: Uuid, max_cost_usd: z.number().min(0) }),
    description: 'DBR-10: somebody let the test agent go through such a program.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', program_id: '01a2273d-97a2-7000-9e62-918f72541c91', session_id: '01a2273d-97a2-7000-9e62-918f72541c92', max_cost_usd: 5 },
  },
  'specs.lost_program.session_ended': {
    targetType: 'lost_program',
    details: z.strictObject({ project_id: Uuid, program_id: Uuid, session_id: Uuid, status: z.enum(PROGRAM_SESSION_STATUSES), error: z.enum(PROGRAM_SESSION_ERRORS).nullable(), screens: Count, tries: Count, cost_usd: z.number().min(0) }),
    description: 'DBR-10: such a session ended. `error`: why it ended before the agent was done (`production_address`: it came to an address that is marked as the real system). Actor: who stopped it, else the system.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', program_id: '01a2273d-97a2-7000-9e62-918f72541c91', session_id: '01a2273d-97a2-7000-9e62-918f72541c92', status: 'done', error: null, screens: 6, tries: 21, cost_usd: 1.42 },
  },
  // JSY-5: a document's history from before Nexgile (ids and counts; never a name, a day or a quote).
  'specs.past_version.taken_over': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, origin: z.enum(PAST_VERSION_ORIGINS), entries: Count, names_left_out: z.boolean() }),
    description: "A person took earlier versions or approvals of a document over from before Nexgile: from a file the agent read (`file`), a connected source, a table, or written by hand (`person`). They are no approval made in Nexgile.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', origin: 'file', entries: 3, names_left_out: false },
  },
  'specs.past_version.removed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, taken_over: Count, proposed: Count }),
    description: 'A person removed entries from what was taken over as the history of a document, or discarded proposed ones.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', taken_over: 1, proposed: 0 },
  },
  // SPC-06: document versions (ids, kinds, revisions, counts and bytes; never a name or the text).
  'specs.version.named': {
    targetType: 'spec_document_version',
    details: VersionNameDetails,
    description: "A version of a document was given a name: the document's current state named, or an existing version named.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'named', revision: 12, name_chars: 22 },
  },
  'specs.version.renamed': {
    targetType: 'spec_document_version',
    details: VersionNameDetails,
    description: "A version's name was changed.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'auto', revision: 9, name_chars: 14 },
  },
  'specs.version.unnamed': {
    targetType: 'spec_document_version',
    details: VersionNameDetails,
    description: "A version's name was removed (an unnamed automatic version may then be pruned).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c91', kind: 'auto', revision: 9, name_chars: 0 },
  },
  'specs.version.restored': {
    targetType: 'spec_document_version',
    details: z.strictObject({
      project_id: Uuid,
      document_id: Uuid,
      revision: z.number().int().min(0),
      before_version_id: Uuid,
      restore_version_id: Uuid,
      size_bytes: Bytes,
      spec_restore: z.boolean(),
    }),
    description: 'A document was restored to this version for everyone: a "Before restore" version of the text before it, then a `restore` version of the result.',
    sample: {
      project_id: '01a2273d-97a2-7000-9e62-918f72541c90',
      document_id: '01a2273d-97a2-7000-9e62-918f72541c91',
      revision: 14,
      before_version_id: '01a2273d-97a2-7000-9e62-918f72541c92',
      restore_version_id: '01a2273d-97a2-7000-9e62-918f72541c93',
      size_bytes: 18_204,
      spec_restore: false,
    },
  },
  'specs.version.restore_failed': {
    targetType: 'spec_document_version',
    details: z.strictObject({
      project_id: Uuid,
      document_id: Uuid,
      before_version_id: Uuid,
      expected_sha256: z.string().regex(/^[0-9a-f]{64}$/).max(64),
      actual_sha256: z.string().regex(/^[0-9a-f]{64}$/).max(64),
    }),
    description: "A restore did not give the version's text byte for byte and was undone (the text before it was applied back): a defect of the document codec.",
    sample: {
      project_id: '01a2273d-97a2-7000-9e62-918f72541c90',
      document_id: '01a2273d-97a2-7000-9e62-918f72541c91',
      before_version_id: '01a2273d-97a2-7000-9e62-918f72541c92',
      expected_sha256: 'a'.repeat(64),
      actual_sha256: 'b'.repeat(64),
    },
  },
  'specs.spec.restored_to': {
    targetType: 'spec',
    details: z.strictObject({ project_id: Uuid, at: IsoTime, documents: Count, unchanged: Count }),
    description: 'Every document of a spec that differed was restored to its version at a point in time (each also has its own `specs.version.restored`); the workflow is unchanged.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', at: '2026-11-30T09:00:00.000Z', documents: 2, unchanged: 1 },
  },
  'specs.versions.pruned': {
    targetType: 'organization',
    details: z.strictObject({ deleted: Count, states_dropped: Count, bytes_freed: Bytes, versions: Count, version_bytes: Bytes }),
    description: "The hourly retention job deleted unnamed automatic versions of the organisation's documents and dropped the editing state of old ones; what the versions hold after it.",
    sample: { deleted: 120, states_dropped: 40, bytes_freed: 1_048_576, versions: 5_000, version_bytes: 52_428_800 },
  },

  // SPC-14: the search index rebuilt by an operator (counts only, never a word).
  'specs.search.reindexed': {
    targetType: 'organization',
    details: z.strictObject({ project_id: Uuid.nullable(), documents: Count, threads: Count, work_items: Count, test_cases: Count.optional(), open_points: Count.optional(), feedback: Count.optional(), chunks: Count, chunks_inserted: Count, chunks_updated: Count, chunks_deleted: Count }),
    description: "The search index of the organisation (or of one project) was rebuilt from its documents, comments, work items, test cases, open points and messages of Feedback (specs:search:reindex); the chunks it holds after it and what was written.",
    sample: { project_id: null, documents: 120, threads: 40, work_items: 300, test_cases: 25, open_points: 12, feedback: 60, chunks: 2_400, chunks_inserted: 2_400, chunks_updated: 0, chunks_deleted: 0 },
  },

  // SPC-13: exports to a repository, imports from it and downloads in its layout (ids, statuses, codes, counts and bytes;
  // never a path's text).
  'specs.repo.exported': {
    targetType: 'spec_export',
    details: z.strictObject({
      repository_id: Uuid,
      status: z.enum(['opened', 'updated']),
      files: Count,
      specs: Count,
      pr_number: z.number().int().min(1).max(1_000_000_000),
      findings: Count,
    }),
    description: "Specs were exported to a connected repository: a pull request was opened, or the commit was added to the project's open export pull request (`updated`).",
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c90', status: 'opened', files: 8, specs: 2, pr_number: 42, findings: 1 },
  },
  'specs.repo.export_failed': {
    targetType: 'spec_export',
    details: z.strictObject({
      repository_id: Uuid,
      step: z.enum(SPEC_EXPORT_STEPS),
      error: Code,
      github_status: z.number().int().min(100).max(599).nullable(),
      paths: Count,
    }),
    description: "An export stopped before its pull request: the step it reached, the error code (`repository_changed`, `secret_in_export`, `feature_disabled`, …), GitHub's status, and how many paths the error names.",
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c90', step: 'checked', error: 'repository_changed', github_status: null, paths: 1 },
  },
  'specs.repo.import_previewed': {
    targetType: 'spec_import',
    details: z.strictObject({ repository_id: Uuid, files: Count, conflicts: Count, refused: Count }),
    description: 'A branch or commit of a connected repository was read and an import planned: how many files, how many conflict and how many were refused. Nothing changed yet.',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c90', files: 6, conflicts: 1, refused: 0 },
  },
  'specs.repo.imported': {
    targetType: 'spec_import',
    details: z.strictObject({ repository_id: Uuid, files: Count, specs_created: Count, approvals: Count }),
    description: "An import was applied: the files applied, the specs it made and the phases approved from the repository's workflow.json (as the importing person, source import).",
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c90', files: 6, specs_created: 1, approvals: 2 },
  },
  'specs.repo.import_failed': {
    targetType: 'spec_import',
    details: z.strictObject({ repository_id: Uuid, error: Code, applied: Count }),
    description: 'Applying an import stopped at a file: the error code (`stale_revision`, `document_locked`, `unresolved_conflicts`, a GitHub refusal, …) and how many files were applied before it (they stay; applying again continues).',
    sample: { repository_id: '01a2273d-97a2-7000-9e62-918f72541c90', error: 'stale_revision', applied: 3 },
  },
  'specs.repo.downloaded': {
    targetType: null,
    details: z.strictObject({ what: z.enum(['spec', 'project']), files: Count, bytes: Bytes }),
    description: "A spec's or a whole project's files were downloaded as a zip in the repository layout (the target is the spec or the project).",
    sample: { what: 'spec', files: 4, bytes: 12_288 },
  },
  // EDT-6
  'specs.repo.combined_downloaded': {
    targetType: 'spec_project',
    details: z.strictObject({ module: z.enum(COMBINED_DOWNLOAD_MODULES), documents: Count, bytes: Bytes }),
    description: "A page's documents were downloaded as one Markdown file with a table of contents (requirements, specs, product or design documents, or the complete specification): how many and the file's size, never their text.",
    sample: { module: 'design', documents: 6, bytes: 48_213 },
  },

  // SAG-02: knowledge files of a project or of the organisation (ids, versions, sizes, types and reason codes; never a
  // file name, a note's text or a chunk's text, which can hold personal data).
  'specs.knowledge.file_added': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), version: Count, kind: z.enum(['file', 'note']), size_bytes: Bytes, content_type: z.enum(KNOWLEDGE_FILE_CONTENT_TYPES), attached_to: Uuid.optional(), via: z.literal('email').optional() }),
    description: 'A knowledge file or note was added to a project (or to the organisation when `project_id` is null), or a new version of one: its version, size and type. `attached_to` is the saved email it was attached to. `via: email`: the person sent it to the address of the project (SRC-13).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 1, kind: 'file', size_bytes: 3_145_728, content_type: 'application/pdf' },
  },
  'specs.knowledge.file_changed': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), version: Count, kind: z.enum(['file', 'note']), content_type: z.enum(KNOWLEDGE_CONTENT_TYPES) }),
    description: "The text of a new version of a project's knowledge file was read and takes the place of the one before (TRC-2): once for each version, uploaded, pushed or copied from a source. Automations that wait for a changed file start with it.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 2, kind: 'file', content_type: 'application/pdf' },
  },
  // DRD-14: recorded meetings
  'specs.knowledge.recording_agreed': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, content_type: z.enum(KNOWLEDGE_RECORDING_CONTENT_TYPES), size_bytes: Bytes }),
    description: 'A person who uploads a recorded meeting said that everyone in it agreed to be recorded and that it is written down (DRD-14). The upload is refused without it.',
    sample: { version: 1, content_type: 'video/mp4', size_bytes: 104_857_600 },
  },
  'specs.knowledge.recording_transcribed': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, seconds: Count, speakers: Count, kept: z.boolean() }),
    description: "A recorded meeting was written down and its transcript took its place: its length, how many speakers were heard, and whether the recording is kept (`kept`) or was deleted right then. No name and no word is recorded.",
    sample: { version: 1, seconds: 3_120, speakers: 4, kept: false },
  },
  'specs.knowledge.recording_deleted': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, waited: z.boolean() }),
    description: 'A person deleted a recording that was kept beside its transcript, or (`waited`) one that was not written down within 7 days was deleted. A recording that goes with its file, or because values of its text are hidden, has no row of its own.',
    sample: { version: 1, waited: false },
  },
  'specs.knowledge.speakers_named': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, named: Count }),
    description: 'A person named speakers of a transcript, which made this version of it: how many. The names are not recorded.',
    sample: { version: 2, named: 3 },
  },
  'specs.knowledge.file_renamed': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable() }),
    description: 'A knowledge file was renamed (neither name is recorded).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.knowledge.file_described': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), described: z.boolean() }),
    description: "An image's description was set (`described`: true) or removed (KB-1); the text is not recorded. The image is converted again with it.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', described: true },
  },
  'specs.knowledge.picture_described': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), by_agent: z.boolean(), corrected: z.boolean() }),
    description: "A person confirmed what the agent wrote about a picture in a knowledge file (`by_agent`; `corrected`: with other words), or wrote it (DRD-8). The words are not recorded.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', by_agent: true, corrected: false },
  },
  'specs.knowledge.picture_description_removed': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), by_agent: z.boolean(), confirmed: z.boolean() }),
    description: "A person took away the description of a picture in a knowledge file (`confirmed`), or refused what the agent proposed (DRD-8).",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', by_agent: true, confirmed: false },
  },
  'specs.knowledge.page_corrected': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), version: Count, page: Count, taken_back: z.boolean() }),
    description: 'A person corrected the text that was read on a scanned page of a knowledge file, or took the correction back (`taken_back`; DRD-5). The text is not recorded.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 1, page: 4, taken_back: false },
  },
  'specs.knowledge.copies_decided': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), decision: z.enum(['only_this', 'undo', 'counts', 'this_too', 'all', 'ask_again']), files: Count }),
    description:
      'A person decided about near-copies of a knowledge file (REG-2): the file counts and others are replaced by it (`only_this`), that was taken back (`undo`), it counts again although another one replaced it (`counts`), it is no copy of the others (`this_too`) or none of them is one (`all`), or that was taken back (`ask_again`). `files`: how many files it is about.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', decision: 'only_this', files: 2 },
  },
  'specs.knowledge.state_set': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), state: z.enum(['unknown', 'draft', 'valid', 'replaced']).nullable(), version: Count }),
    description:
      'A person said of this version of a knowledge file that it is a draft, valid, replaced or none of them (`unknown`), or took back what was said (null; REG-3). The words of the file that were shown are not recorded. When a person names the file that counts instead, the row is `specs.knowledge.copies_decided`.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', state: 'draft', version: 2 },
  },
  // SRC-13: threads of a chat (never what was written, a channel or a link).
  'specs.knowledge.thread_saved': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid, kind: Code, again: z.boolean() }),
    description: 'SRC-13: somebody sent a thread of a chat (`kind`) to a project with **Save to Specs**; `again`: it was there, and is read once more. The sync that reads it writes what came of it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'slack', again: false },
  },
  'specs.knowledge.thread_refused': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: Code, reason: z.enum(['invalid']) }),
    description: 'SRC-13: a message that named the workspace or tenant of a connection was refused with 401, because it was not signed with the signing secret of the Slack app, or its token was not one of Microsoft (at most one row per connection a minute).',
    sample: { kind: 'slack', reason: 'invalid' },
  },
  // KNW-6: meetings that arrive by themselves (never a name of a meeting, a series or a person, nor the words somebody looks for).
  'specs.knowledge.meetings_chosen': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ project_id: Uuid, kind: Code, what: z.enum(['chosen', 'changed', 'stopped']), by: z.enum(['series', 'words', 'ask']), private: z.boolean(), everyone_knows: z.boolean(), outside_know: z.boolean() }),
    description:
      'KNW-6: a person chose which of their own meetings at a place (`kind`) come to a project, changed that or stopped it. `by`: a series, words in the name, or a question after each. `private`: for themselves alone. `everyone_knows`: they said that everybody in these meetings knows it; `outside_know`: people from outside the organisation too.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'teams_meetings', what: 'chosen', by: 'series', private: false, everyone_knows: true, outside_know: false },
  },
  'specs.knowledge.meeting_arrived': {
    targetType: null,
    details: z.strictObject({ project_id: Uuid, kind: Code, agreed_at: z.iso.datetime(), outside: Count.nullable(), private: z.boolean() }),
    description:
      'KNW-6: a meeting of the person came by itself. `agreed_at`: when they said that everybody in it knows. `outside`: how many people from outside the organisation were in it or invited; null: the place does not say. The target is the source of the project for that place, or with `private` the file that only they have.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'zoom_meetings', agreed_at: '2027-01-02T10:00:00.000Z', outside: 0, private: false },
  },
  // SRC-13: the address of a project for forwarded emails (never the address).
  'specs.knowledge.mail_address_made': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid, replaced: z.boolean() }),
    description: 'SRC-13: a project got an address for forwarded emails; `replaced`: it had one before, which takes no emails any more.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', replaced: false },
  },
  'specs.knowledge.mail_address_removed': {
    targetType: 'spec_project',
    details: z.strictObject({ project_id: Uuid }),
    description: 'SRC-13: the address of a project for forwarded emails was taken away. The files that came by it stay.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.knowledge.trust_set': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), level: z.enum(['approved', 'working', 'conversation']).nullable(), before: z.enum(['approved', 'working', 'conversation']), version: Count }),
    description:
      "SRC-16: a person said how much a knowledge file counts when another one says something else, or took that back (null), so that its source's level counts again. `before` is the level it had. Only an Owner or Admin of the organisation gives `approved`, and it ends when the file's text changes, without a record of its own.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', level: 'approved', before: 'working', version: 2 },
  },
  'specs.knowledge.label_set': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), label_id: Uuid.nullable(), before: Uuid.nullable(), rule: LabelRule.nullable() }),
    description:
      'A person gave a knowledge file a confidentiality label, or took the one away that a person had given (null) (SRC-15). `rule` is what holds for files with it. The labels that its source or the file itself names are not in it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', label_id: '01a2273d-97a2-7000-9e62-918f72541c91', before: null, rule: 'search_only' },
  },
  'specs.knowledge.label_contents_removed': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), versions: Count, quotes_cleared: Count, deleted: z.boolean() }),
    description:
      'SRC-15: a label says that nothing of this file is kept here, so its text, its stored versions and the words that others quote from it were removed. `deleted`: a file attached to an email went as a whole; any other stays in the list, without its contents.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', versions: 2, quotes_cleared: 1, deleted: false },
  },
  'specs.knowledge.label_added': {
    targetType: 'knowledge_label',
    details: z.strictObject({ origin: LabelOrigin, rule: LabelRule, connections: Count }),
    description: "SRC-15: an Owner or Admin added a confidentiality label: one of the organisation's own, or a label of Confluence pages that counts from now on. `connections`: how many AI connections may get its files.",
    sample: { origin: 'own', rule: 'connections', connections: 1 },
  },
  'specs.knowledge.label_changed': {
    targetType: 'knowledge_label',
    details: z.strictObject({ origin: LabelOrigin, rule: LabelRule.nullable(), before: LabelRule.nullable(), connections: Count, contents_removed: Count }),
    description:
      'SRC-15: an Owner or Admin changed what may happen to files with this confidentiality label (null: the rule for labels nobody decided on). `contents_removed`: how many files lost their text and stored copies because of it.',
    sample: { origin: 'microsoft', rule: 'search_only', before: null, connections: 0, contents_removed: 0 },
  },
  'specs.knowledge.label_asks_set': {
    targetType: 'knowledge_label',
    details: z.strictObject({ origin: LabelOrigin, asks: z.boolean() }),
    description: 'TRC-9: an Owner or Admin chose whether people are asked before text that rests on a file with this confidentiality label is shown to a project, and whether the document says so.',
    sample: { origin: 'microsoft', asks: false },
  },
  'specs.restricted.text_decided': {
    targetType: 'spec_project',
    details: z.strictObject({
      project_id: Uuid,
      choice: z.enum(['send', 'leave_out', 'cancel']),
      origin: z.enum(['chat', 'automation', 'job', 'program']),
      sources: z.number().int().min(1),
      limited: z.boolean(),
      labelled: z.boolean(),
      text_id: Uuid.optional(),
      tool: z.string().max(64).optional(),
      card: z.string().max(64).optional(),
      document_id: Uuid.optional(),
      chat_id: Uuid.optional(),
      job_id: Uuid.optional(),
    }),
    description: 'TRC-9: a person decided on a text that rests on restricted files, before the project saw it: sent anyway, written again without the files, or dropped. Which files, by number only.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', choice: 'send', origin: 'chat', sources: 2, limited: true, labelled: false, tool: 'suggest_spec_change', document_id: '01a2273d-97a2-7000-9e62-918f72541c90', chat_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.restricted.mark_removed': {
    targetType: 'spec_document',
    details: z.strictObject({ project_id: Uuid, document_id: Uuid, sources: z.number().int().min(1), label: z.boolean() }),
    description: 'TRC-9: an Admin took the mark "Rests on restricted sources" off a document. The reason is with the document, not here.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', document_id: '01a2273d-97a2-7000-9e62-918f72541c90', sources: 1, label: true },
  },
  'specs.restricted.accepted': {
    // a project; the organisation for a list of controls that all of it reads
    targetType: null,
    details: z.strictObject({ way: RestrictedWay, documents: z.number().int().min(1), sources: z.number().int().min(1), limited: z.boolean(), labelled: z.boolean() }),
    description: 'TRC-9: a person was asked before a text that rests on restricted files left its project (or reached people who may not read them), and went on.',
    sample: { way: 'share', documents: 1, sources: 1, limited: true, labelled: true },
  },
  'specs.knowledge.label_deleted': {
    targetType: 'knowledge_label',
    details: z.strictObject({ origin: LabelOrigin, rule: LabelRule.nullable() }),
    description: 'SRC-15: an Owner or Admin deleted a confidentiality label that no file had.',
    sample: { origin: 'own', rule: 'search_only' },
  },
  'specs.knowledge.label_settings_set': {
    targetType: 'organization',
    details: z.strictObject({ default_rule: LabelRule, before: LabelRule, every_confluence_label: z.boolean(), contents_removed: Count }),
    description:
      'SRC-15: an Owner or Admin changed what holds for confidentiality labels nobody decided on, or whether every label of a Confluence page counts as one. `contents_removed`: how many files lost their text and stored copies because of it.',
    sample: { default_rule: 'search_only', before: 'allow', every_confluence_label: false, contents_removed: 0 },
  },
  'specs.knowledge.owner_set': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), by_person: z.boolean(), owner_user_id: Uuid.nullable(), has_label: z.boolean() }),
    description:
      "A person said who keeps a knowledge file: a member (`owner_user_id`) or a role or team (`has_label`), or took that back, so that its source's owner counts again (`by_person` false) (TRC-5). The words of a role or team are not recorded, nor whom a source names.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', by_person: true, owner_user_id: '01a2273d-97a2-7000-9e62-918f72541c92', has_label: false },
  },
  'specs.knowledge.validity_set': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), by_person: z.boolean(), valid_from: z.iso.date().nullable(), valid_to: z.iso.date().nullable(), version: Count }),
    description:
      "A person said from which and until which day a knowledge file holds, or that it has no such days (`by_person`), or took that back, so that its source's days count again (TRC-4). The file's words are not recorded, nor what a source says.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', by_person: true, valid_from: '2027-07-01', valid_to: null, version: 2 },
  },
  'specs.knowledge.withdrawal_set': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), withdrawn: z.boolean(), reason: z.enum(KNOWLEDGE_REASONS_BY_HAND).nullable(), version: Count }),
    description:
      'A person said that a knowledge file without a source does not count any more and why, or that it counts again (TRC-3). What they wrote about it is not recorded. What a source withdraws is in `specs.knowledge.source_synced` and `specs.knowledge.source_checked`, as counts.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', withdrawn: true, reason: 'no_longer_applies', version: 2 },
  },
  'specs.knowledge.file_moved': {
    targetType: 'knowledge_file',
    details: z.strictObject({ from_project_id: Uuid.nullable(), to_project_id: Uuid.nullable() }),
    description: "A knowledge file was moved between a project and the organisation's own files (null: the organisation).",
    sample: { from_project_id: '01a2273d-97a2-7000-9e62-918f72541c90', to_project_id: null },
  },
  'specs.knowledge.file_published': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid, as: z.enum(['knowledge', 'requirement']), document_id: Uuid.nullable() }),
    description:
      "A person made a file or a page that they had kept for themselves a normal one of the project (`as: knowledge`), or a requirement of it (`as: requirement`: the private page is deleted) (KNW-3). `document_id`: the document that has its words now. Its older versions went with it. Neither its name nor its words are recorded.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', as: 'knowledge', document_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.knowledge.file_kept_private': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A person took a knowledge file that they had just added out of the project (`project_id`), for themselves alone, before anybody else opened it (KNW-3).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.knowledge.private_copy_made': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid, from_file_id: Uuid }),
    description: 'A person made a copy of a knowledge file (`from_file_id`) that they alone read (KNW-3). The target is the copy.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', from_file_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.knowledge.file_deleted': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), versions: Count }),
    description: 'A knowledge file left search and its links at once; the `knowledge.purge` job deletes its stored versions within minutes.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', versions: 2 },
  },
  'specs.knowledge.file_removed': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), reason: z.enum(['source', 'legal']), removal_id: Uuid, versions: Count, quotes_cleared: Count, never_copied: z.boolean() }),
    description:
      'SRC-19: a knowledge file was removed because its original had to go: by the rule of its source for files that are gone there (`source`, by the system), or by an Owner or Admin for legal reasons (`legal`; `never_copied`: no sync and no script brings its original back). One row for each file, also for the files attached to it and the other copies of its original. `quotes_cleared`: the quotes in links to it that went with it. The report (`removal_id`) says where its words still stand.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', reason: 'legal', removal_id: '01a2273d-97a2-7000-9e62-918f72541c91', versions: 3, quotes_cleared: 2, never_copied: true },
  },
  'specs.knowledge.ingest_retried': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count }),
    description: 'A person asked to convert a knowledge file again that had failed or was refused for a secret.',
    sample: { version: 2 },
  },
  'specs.knowledge.password_entered': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count }),
    description: 'A person entered a password for a locked knowledge file, which is then converted with it. The password is kept nowhere; a wrong one is followed by `specs.knowledge.file_failed` with the reason `wrong_password`.',
    sample: { version: 1 },
  },
  'specs.knowledge.file_downloaded': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, size_bytes: Bytes }),
    description: 'A download link of one version of a knowledge file was handed out (5 minutes, as an attachment).',
    sample: { version: 1, size_bytes: 3_145_728 },
  },
  'specs.knowledge.recording_downloaded': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, size_bytes: Bytes }),
    description: 'A download link of the recording that is kept beside its transcript was handed out (5 minutes, as an attachment; DRD-14).',
    sample: { version: 1, size_bytes: 104_857_600 },
  },
  'specs.knowledge.file_refused': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, rule: Code, line: Count, page: Count.optional() }),
    description: 'The ingest job refused a version because the secret check found a rule at a line (the rule and line only, never the value); it is not searchable. `page` is the scanned page whose recognised text has that line (DRD-5).',
    sample: { version: 1, rule: 'secret.aws-access-key', line: 12 },
  },
  'specs.knowledge.lines_hidden': {
    targetType: 'knowledge_file',
    details: z.strictObject({
      version: Count,
      hidden: z.array(z.strictObject({ rules: z.array(Code).min(1).max(20), line: Count, to: Count.optional(), page: Count.optional() })).max(20),
    }),
    description:
      'Lines of a version that look like a secret were hidden and the rest of the file was read (DRD-9): what the secret check found in each and where (`line`, up to `to` for a private key, on `page` of a PDF), never the value.',
    sample: { version: 1, hidden: [{ rules: ['secret.aws-access-key'], line: 88 }] },
  },
  // DSI-6: personal data in knowledge files: kinds and counts, never a value.
  'specs.knowledge.personal_data_found': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, state: z.enum(['held', 'listed', 'refused']), found: PersonalDataCounts }),
    description:
      'Personal data was found in a version, by kind and count: the file waits for a decision and nobody reads it (`held`), it was stored before and is listed for a decision (`listed`), or the policy refused it and its bytes are deleted (`refused`).',
    sample: { version: 1, state: 'held', found: [{ kind: 'email', count: 2998 }] },
  },
  'specs.knowledge.personal_data_decided': {
    targetType: 'knowledge_file',
    details: z.strictObject({
      version: Count,
      found: PersonalDataCounts,
      decision: z.enum(['discard', 'hide', 'keep']),
      hidden: z.array(z.enum(PERSONAL_DATA_KINDS)).max(PERSONAL_DATA_KINDS.length),
      kept: z.array(z.enum(PERSONAL_DATA_KINDS)).max(PERSONAL_DATA_KINDS.length),
      columns_left_out: Count,
      reason: z.string().max(PERSONAL_DATA_REASON_MAX_CHARS).nullable(),
    }),
    description:
      'A person decided about the personal data in a version: it is not stored (`discard`), values are hidden or left out (`hide`), or all of it stays (`keep`). `reason` is why the `kept` kinds stay, in the words of the person; one that holds personal data itself is refused.',
    sample: { version: 1, found: [{ kind: 'email', count: 2998 }], decision: 'keep', hidden: [], kept: ['email'], columns_left_out: 0, reason: 'Made-up addresses of our test system' },
  },
  'specs.knowledge.personal_data_expired': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, days: Count }),
    description: 'A version that waited for a decision about its personal data was deleted, because nobody decided in time.',
    sample: { version: 1, days: 7 },
  },
  'specs.knowledge.file_failed': {
    targetType: 'knowledge_file',
    details: z.strictObject({ version: Count, reason: z.enum(['timeout', 'too_large', 'convert_error', 'source_unavailable', ...KNOWLEDGE_LOCKED_REASONS, ...KNOWLEDGE_RECORDING_REASONS]) }),
    description: 'A version could not be converted: it took too long, its text or memory was over the limit, the converter could not read it, or it is locked (it needs a password, the one entered is wrong, or it is under rights management). The file stays downloadable. A recorded meeting (DRD-14) also has no transcript when nobody speaks in it, when it is too long, or when it was deleted before it was written down.',
    sample: { version: 1, reason: 'timeout' },
  },
  'specs.knowledge.note_document_created': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), document_id: Uuid, migrated: z.boolean(), size_bytes: Bytes }),
    description: "KB-3: a note's text became a document of the Specs editor (`document_id`), at New note, or (`migrated`) the first time a note from before notes were documents was opened, its text unchanged. Never its name or text.",
    sample: { project_id: null, document_id: '01a2273d-97a2-7000-9e62-918f72541c91', migrated: true, size_bytes: 2_048 },
  },
  // KB-2: folders of a project's knowledge or of the organisation's own (ids only, never a folder's or a file's name).
  'specs.knowledge.folder_created': {
    targetType: 'knowledge_folder',
    details: z.strictObject({ project_id: Uuid.nullable(), parent_id: Uuid.nullable() }),
    description: "KB-2: a knowledge folder was made in a project (or in the organisation's own knowledge when `project_id` is null), under `parent_id` or at the top, by itself or for a page that got its first page below (KNW-2). Its name is not recorded.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', parent_id: null },
  },
  'specs.knowledge.folder_renamed': {
    targetType: 'knowledge_folder',
    details: z.strictObject({ project_id: Uuid.nullable() }),
    description: 'KB-2: a knowledge folder was renamed (neither name is recorded).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.knowledge.folder_moved': {
    targetType: 'knowledge_folder',
    details: z.strictObject({ project_id: Uuid.nullable(), from_parent_id: Uuid.nullable(), to_parent_id: Uuid.nullable() }),
    description: 'KB-2: a knowledge folder, or a page with others below it (KNW-2), was moved under another folder of the same place, or to the top (null), with what it holds. The same folder twice: it was put elsewhere in the order there.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', from_parent_id: null, to_parent_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.knowledge.folder_deleted': {
    targetType: 'knowledge_folder',
    details: z.strictObject({ project_id: Uuid.nullable() }),
    description: 'KB-2: an empty knowledge folder was deleted (a folder that holds files or folders is refused).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  // KNW-2: what was deleted together with everything below it. Numbers, never a name.
  'specs.knowledge.tree_deleted': {
    targetType: 'knowledge_deletion',
    details: z.strictObject({ project_id: Uuid.nullable(), pages: Count, files: Count, folders: Count }),
    description: "KNW-2: a page, a folder or a file was deleted with everything below it: so many pages, files and folders without text, in a project or in the organisation's own knowledge (`project_id` null). All of it can be brought back together for 30 days.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', pages: 13, files: 2, folders: 1 },
  },
  'specs.knowledge.tree_restored': {
    targetType: 'knowledge_deletion',
    details: z.strictObject({ project_id: Uuid.nullable(), pages: Count, files: Count, folders: Count, to_top: z.boolean() }),
    description: 'KNW-2: what was deleted together was brought back, to the folder it was in, or to the top (`to_top`), because that folder is gone or cannot hold it any more.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', pages: 13, files: 2, folders: 1, to_top: false },
  },
  'specs.knowledge.tree_copied': {
    targetType: null,
    details: z.strictObject({ project_id: Uuid.nullable(), pages: Count, files: Count, folders: Count, left_out: Count }),
    description: 'KNW-2: a page, a folder or a file was copied with everything below it: so many pages, files and folders without text; `left_out` is what stayed behind, because only some people may open it, a source brought it, or it was not read yet. The target is the copy: its folder (`knowledge_folder`), or the page or file (`knowledge_file`) when nothing is below it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', pages: 13, files: 2, folders: 1, left_out: 0 },
  },
  'specs.knowledge.tree_purged': {
    targetType: 'knowledge_deletion',
    details: z.strictObject({ project_id: Uuid.nullable(), pages: Count, files: Count, folders: Count }),
    description: 'KNW-2: somebody deleted for good what was deleted together before its 30 days were over: its text and stored versions go within minutes. What goes when its time is over is not recorded.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', pages: 13, files: 2, folders: 1 },
  },
  'specs.knowledge.file_filed': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), from_folder_id: Uuid.nullable(), to_folder_id: Uuid.nullable() }),
    description: 'KB-2: a knowledge file or note was moved into a folder of its place, or out of every folder (null). The same folder twice: it was put elsewhere in the order there (KNW-2).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', from_folder_id: null, to_folder_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  // SRC-1: sources of knowledge files (ids, kinds and counts, never a source's name, an original's id or its address).
  'specs.knowledge.source_created': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), kind: Code, originals: z.enum(['at_source']).optional() }),
    description: "SRC-1: a source of knowledge files was made in a project (or for the organisation's own files when `project_id` is null). `api`: a script pushes the files; another kind: a connection copies them (SRC-4), or reads them for their text only (`originals`, SRC-11). Its name is not recorded.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'api' },
  },
  'specs.knowledge.source_counted': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), kind: Code, of: Code }),
    description: 'SRC-4: somebody chose what a new source of a connection shall read, and had it counted: a `space`, a `page` with everything below it, a `label`, a `library`, a `folder`, a `list` or the `pages` of a site; or `filters`, other filters of a source that is copied already. Nothing is copied before the source is made (`source_created`) or its filters are changed (`source_filters_changed`). No name, title or key is recorded.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'confluence_cloud', of: 'space' },
  },
  'specs.knowledge.source_renamed': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable() }),
    description: 'SRC-1: a source of knowledge files was renamed (neither name is recorded).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.knowledge.source_checked': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), withdrawn: Count, returned: Count }),
    description: 'SRC-1: a full run of a source did not find `withdrawn` of its files any more (they stay here) and found `returned` again. A run that changes nothing is not recorded.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', withdrawn: 2, returned: 0 },
  },
  'specs.knowledge.source_deleted': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), kind: Code, files: Count }),
    description: 'SRC-1: a source of knowledge files was deleted; its `files` stayed, as files without a source.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'api', files: 48 },
  },
  // SRC-2: connections to document systems. Never a name, an address, a tenant or a credential
  // (nor a key named so, which the audit writer would replace with [REDACTED]).
  'specs.knowledge.connection_created': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, sign_in: z.enum(['secret', 'certificate', 'token', 'key', 'relay', 'open', 'people']), expires_at: z.iso.datetime({ offset: true }).nullable(), places: Count, closed: Count, excess_rights: RightNames, writable: Count }),
    description: "SRC-2: a connection to a document system was made, after a first sign-in. `sign_in` is the kind of its credential, `expires_at` the end of it; `places` were chosen, `closed` of them could not be read yet. `excess_rights` (the document system's own names) and `writable` places say what the credential could do besides reading, which the person accepted.",
    sample: { kind: 'sharepoint', sign_in: 'certificate', expires_at: '2027-12-01T00:00:00Z', places: 3, closed: 1, excess_rights: ['Sites.ReadWrite.All'], writable: 2 },
  },
  'specs.knowledge.connection_updated': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, changed: z.array(z.enum(['name', 'places', 'tools'])).max(3), places: Count }),
    description: 'SRC-2: the name, the chosen places or, of an MCP server, the tools that are on of a connection were changed (none is recorded); it has `places` now.',
    sample: { kind: 'sharepoint', changed: ['places'], places: 4 },
  },
  'specs.knowledge.connection_states_mapped': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, words: Count, files: Count }),
    description: "REG-3: what the words of a connection's documents for their state mean here was changed: how many `words` are mapped now, and how many `files` are read differently by it. The words are not recorded.",
    sample: { kind: 'sharepoint', words: 3, files: 12 },
  },
  'specs.knowledge.connection_owner_set': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, column: z.boolean() }),
    description: "TRC-5: which column of a connection's libraries names who keeps a file was changed: whether there is one now. Its name is not recorded.",
    sample: { kind: 'sharepoint', column: true },
  },
  'specs.knowledge.connection_responsible_set': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, from_user_id: Uuid.nullable() }),
    description: 'SRC-9: the actor looks after a connection from now on, and is told before its access ends. `from_user_id` did before; null: nobody did.',
    sample: { kind: 'sharepoint', from_user_id: null },
  },
  'specs.knowledge.connection_validity_set': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, from: z.boolean(), to: z.boolean() }),
    description: "TRC-4: which columns of a connection's libraries say `from` which and until (`to`) which day a file holds was changed: whether each has one now. The names of the columns are not recorded.",
    sample: { kind: 'sharepoint', from: true, to: true },
  },
  'specs.knowledge.connection_checked': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, result: Code, places: Count, closed: Count, excess_rights: RightNames.optional(), writable: Count.optional() }),
    description: 'SRC-2: a person had a connection checked. `result` is `ok` or why it does not work; `closed` of its `places` could not be read. `excess_rights` and `writable` places say what its credential could do besides reading; absent when the check did not get that far.',
    sample: { kind: 'confluence_cloud', result: 'ok', places: 2, closed: 0, excess_rights: [], writable: 0 },
  },
  'specs.knowledge.connection_credential_changed': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, sign_in: z.enum(['secret', 'certificate', 'token', 'key', 'relay', 'open', 'people']), expires_at: z.iso.datetime({ offset: true }).nullable(), excess_rights: RightNames, writable: Count }),
    description: 'SRC-2: the credential of a connection was replaced with one that was tried first. The old one is gone. `excess_rights` and `writable` as in `connection_created`.',
    sample: { kind: 'sharepoint', sign_in: 'secret', expires_at: null, excess_rights: [], writable: 0 },
  },
  'specs.knowledge.connection_paused': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, sources: Count }),
    description: 'SRC-2: a connection was paused: its `sources` are not synced and nothing is called.',
    sample: { kind: 'sharepoint', sources: 2 },
  },
  'specs.knowledge.connection_resumed': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, sources: Count }),
    description: 'SRC-2: a paused connection was resumed; its `sources` go on.',
    sample: { kind: 'sharepoint', sources: 2 },
  },
  'specs.knowledge.connection_removed': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, copies: z.enum(['keep', 'delete']), sources: Count, files: Count }),
    description: 'SRC-2: a connection was removed with its credential. `keep`: the `files` of its `sources` stay, without a connection; `delete`: they are deleted with their versions and bytes. For a tracker (JSY-1, JSY-4), the projects and their tickets.',
    sample: { kind: 'sharepoint', copies: 'keep', sources: 2, files: 340 },
  },
  'specs.knowledge.relay_code_made': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ again: z.boolean() }),
    description: 'SRC-10: somebody asked for the one-time code that pairs a relay with the connection. The code is not recorded. `again`: a relay is paired already, and the one that uses the code takes its place.',
    sample: { again: false },
  },
  'specs.knowledge.relay_paired': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ version: z.string().max(20), again: z.boolean() }),
    description: "SRC-10: a relay in the customer's network used the code, and reads for this connection from now on. `again`: it took the place of another one, whose requests are refused since.",
    sample: { version: '1.0.0', again: false },
  },
  'specs.knowledge.relay_refused': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ reason: z.enum(RELAY_REFUSALS), order: z.enum(['list', 'read', 'readers', 'git', 'git_repositories', 'tracker']), system: z.enum([...RELAY_SOURCE_KINDS, ...RELAY_GIT_KINDS, ...RELAY_TRACKER_KINDS]).nullable() }),
    description: "SRC-10: a relay did not do what it was asked for, because its own file does not have the source (`source_not_listed`), or does not list the host that the source, or something in it, is on (`host_not_listed`). RPO-9: of a request to a Git server also, because the file does not list the repository (`repository_not_listed`) or lets nobody push to it (`push_not_allowed`), or because a relay passes on no such request (`request_not_allowed`). Of a request to a Jira also, because the file does not list the project (`project_not_listed`) or allows no change in it (`write_not_allowed`), and of one to a Confluence that is published to, because it is about another space than the file names (`space_not_listed`). Neither the source's name, the repository, the project nor the host is recorded. The same within an hour is one row.",
    sample: { reason: 'host_not_listed', order: 'list', system: 'confluence' },
  },
  'specs.knowledge.connection_refused': {
    targetType: 'knowledge_connection',
    details: z.strictObject({ kind: ConnectionKind, reason: Code, operation: z.enum(['create', 'places', 'credential']) }),
    description: 'SRC-2: a connection, a place or a credential was refused, by the document system or because the address may not be called. Nothing was stored.',
    sample: { kind: 'confluence_datacenter', reason: 'address_private', operation: 'create' },
  },
  'specs.knowledge.source_disconnected': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), kind: Code, files: Count }),
    description: "SRC-2: the connection of a source was removed and its `files` stayed; the source is not synced any more.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'sharepoint', files: 48 },
  },
  'specs.knowledge.source_removed': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), kind: Code, files: Count }),
    description: 'SRC-2: the connection of a source was removed with the copies: its `files` and then the source are deleted by a job.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'sharepoint', files: 48 },
  },
  // SRC-5: the sync of a connected source.
  'specs.knowledge.source_sync_asked': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable() }),
    description: 'SRC-5: a person started a sync of a connected source (Sync now).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'specs.knowledge.source_filters_changed': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), kind: Code, files: Count, bytes: Bytes, left_out: Count, gone: Count, filters: z.array(Code).max(10) }),
    description:
      'SRC-3: an Owner or Admin changed what a source of a connection leaves out, after they saw the numbers: `files` files with `bytes` bytes are copied, `left_out` are not, and `gone` were here and are marked as gone. `filters`: which ones are set, never their values.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'sharepoint', files: 3880, bytes: 1503238553, left_out: 120, gone: 0, filters: ['max_bytes'] },
  },
  'specs.knowledge.source_sync_set': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), every_minutes: Count }),
    description: 'SRC-5: how often a connected source is synced was changed, to every `every_minutes`.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', every_minutes: 60 },
  },
  'specs.knowledge.source_deletion_set': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), delete_after_days: Count.nullable() }),
    description: 'SRC-19: an Owner or Admin set after how many days the copy of a file is deleted that is gone at the source, or that the copies stay (null).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', delete_after_days: 30 },
  },
  'specs.knowledge.source_trust_set': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), level: z.enum(['approved', 'working', 'conversation']), before: z.enum(['approved', 'working', 'conversation']) }),
    description: 'SRC-16: an Owner or Admin of the organisation changed how much the files of a source count when another file says something else.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', level: 'approved', before: 'working' },
  },
  'specs.knowledge.source_synced': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), kind: Code, run: z.enum(['full', 'changes']), added: Count, changed: Count, updated: Count, withdrawn: Count, left_out: Count, failed: Count }),
    description:
      'SRC-5: a sync of a connected source ended: files it added, gave a new version (`changed`), renamed, moved or found again (`updated`), found gone (`withdrawn`, the copies stay), did not take (`left_out`) and could not read (`failed`). One row for the run, by the system; its files have none of their own. A run that changes nothing is not recorded.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'sharepoint', run: 'changes', added: 3, changed: 1, updated: 0, withdrawn: 2, left_out: 0, failed: 0 },
  },
  'specs.knowledge.source_withdrawal_asked': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), files: Count, of: Count }),
    description:
      'SRC-5: a sync found so many files of a connected source gone (more than 20 % and at least 50) that it stopped before marking them as withdrawn and asks an Admin: `files` of the source\'s `of` files wait for the answer.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', files: 412, of: 1204 },
  },
  'specs.knowledge.source_withdrawal_answered': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), answer: z.enum(['withdraw', 'keep']), files: Count }),
    description: 'SRC-5: an Admin answered a sync that asked before a mass withdrawal: `files` files were marked as withdrawn, or kept as they are.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', answer: 'keep', files: 412 },
  },
  'specs.knowledge.source_readers_set': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), rule: z.enum(['source', 'people', 'everyone']), from: z.enum(['source', 'people', 'everyone']), people: Count }),
    description:
      'SRC-6: an Admin said who may read the files that a connected source copies: `source`, the people who may open the file there; `people`, `people` persons they chose; `everyone`, who may read the project or the organisation\'s files, which they confirmed. `from` is the rule before. No person is named.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', rule: 'everyone', from: 'source', people: 0 },
  },
  'specs.knowledge.source_shared': {
    targetType: 'knowledge_source',
    details: z.strictObject({ only: z.boolean(), was: z.boolean(), added: z.array(Uuid).max(200), removed: z.array(Uuid).max(200), projects: Count }),
    description:
      'SRC-8: an Owner or Admin said for which projects a source of the organisation\'s own files is: `only` for the ones it is shared with, or (false) for everyone in the organisation; `was` is the same before. `added` and `removed` are the ids of the projects that changed, and `projects` is how many it is shared with now.',
    sample: { only: true, was: false, added: ['01a2273d-97a2-7000-9e62-918f72541c90'], removed: [], projects: 1 },
  },
  'specs.knowledge.source_originals_set': {
    targetType: 'knowledge_source',
    details: z.strictObject({ project_id: Uuid.nullable(), kind: Code, originals: z.enum(['copied', 'at_source']), files: Count, bytes: Bytes }),
    description:
      'SRC-11: an Admin changed what is kept of the files of a connected source: `at_source`, only their text and address, so that the stored copies of `files` files with `bytes` bytes are deleted; `copied`, their copies too, so that the next sync reads `files` files with `bytes` bytes again.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'sharepoint', originals: 'at_source', files: 412, bytes: 73400320 },
  },
  'specs.knowledge.file_language_set': {
    targetType: 'knowledge_file',
    details: z.strictObject({ project_id: Uuid.nullable(), language: z.string().max(2).nullable() }),
    description: 'LNG-2: a person chose the language the search reads a knowledge file in (its code), or went back to the languages found (null).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', language: 'de' },
  },
  'specs.knowledge.link_added': {
    targetType: 'knowledge_link',
    details: z.strictObject({ file_id: Uuid, target_type: z.enum(['work_item', 'document']), target_id: Uuid }),
    description: "A knowledge file was linked to a work item or a spec document: its text comes first in that target's agent snippets.",
    sample: { file_id: '01a2273d-97a2-7000-9e62-918f72541c90', target_type: 'work_item', target_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'specs.knowledge.link_removed': {
    targetType: 'knowledge_link',
    details: z.strictObject({ file_id: Uuid, target_type: z.enum(['work_item', 'document']), target_id: Uuid }),
    description: 'A link between a knowledge file and a work item or a spec document was removed.',
    sample: { file_id: '01a2273d-97a2-7000-9e62-918f72541c90', target_type: 'document', target_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },

  // PLT-10: the audit log itself.
  'audit.exported': {
    targetType: ORG,
    details: z.strictObject({
      format: z.enum(['jsonl', 'csv']),
      from: IsoTime,
      to: IsoTime,
      filters: AuditExportFilters,
      rows: Count,
    }),
    description: "The audit log was exported (format, range, filters, rows); outcome failure when the download stopped early.",
    sample: { format: 'jsonl', from: '2026-11-01T00:00:00.000Z', to: '2026-11-29T00:00:00.000Z', filters: { action: ['member.*'] }, rows: 2500 },
  },

  // SEE-6: the overview of the audit log. Never a note: somebody wrote it in their own words.
  'audit.overview_saved': {
    targetType: ORG,
    details: z.strictObject({ from: IsoTime, to: IsoTime, filters: AuditExportFilters, events: Count }),
    description: 'Somebody saved the overview of the audit log as a PDF: the time, the filters, and how many events it counts.',
    sample: { from: '2026-12-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z', filters: { kind: 'changed' }, events: 4212 },
  },
  'audit.look_seen': {
    targetType: ORG,
    details: z.strictObject({ kind: z.enum(AUDIT_LOOK_KINDS), subject: z.string().max(200) }),
    description: 'Somebody said that they have seen something unusual in the audit log, with a note, which stands beside it. `subject`: the person, the token or the event that it is about.',
    sample: { kind: 'refusals', subject: '01a2273d-97a2-7000-9e62-918f72541c7c' },
  },
  'audit.look_unseen': {
    targetType: ORG,
    details: z.strictObject({ kind: z.enum(AUDIT_LOOK_KINDS), subject: z.string().max(200) }),
    description: 'Somebody took back that something unusual in the audit log was seen: it waits again for somebody to look at it, and its note is gone.',
    sample: { kind: 'token', subject: '01a2273d-97a2-7000-9e62-918f72541c7d' },
  },
  'audit.proof_asked': {
    targetType: ORG,
    details: z.strictObject({}),
    description: 'Somebody asked for a check of the hash chain of the audit log. The page shows how it ended.',
    sample: {},
  },

  // PLT-17: stored objects (never a file name, a key or a bucket).
  'object.uploaded': {
    targetType: 'object',
    details: z.strictObject({ class: ObjectClassCode, size_bytes: Bytes }),
    description: 'An object was stored: an upload passed storage.verify, or the service stored a file it made (class and size).',
    sample: { class: 'knowledge', size_bytes: 52431 },
  },
  'object.rejected': {
    targetType: 'object',
    details: z.strictObject({ class: ObjectClassCode, reason: z.enum(['size_mismatch', 'type_mismatch', 'checksum_mismatch', 'missing', 'verify_timeout', 'infected']) }),
    description: 'An upload was refused and deleted: storage.verify found it missing, larger, of another type or with another hash, a scanner found it infected, or it was not verified within 2 hours.',
    sample: { class: 'knowledge', reason: 'checksum_mismatch' },
  },
  'object.deleted': {
    targetType: 'object',
    details: z.strictObject({ class: ObjectClassCode }),
    description: 'An object was deleted with every stored version.',
    sample: { class: 'knowledge' },
  },
  'object.download_url_issued': {
    targetType: 'object',
    details: z.strictObject({ class: ObjectClassCode }),
    description: 'A download link of an export was signed (other classes are not recorded, so ordinary downloads do not flood the log).',
    sample: { class: 'export' },
  },
  // PLT-12: a person's notification switches (types and channels; the person is the target).
  'notification.preferences_changed': {
    targetType: 'user',
    details: z.strictObject({
      changes: z.array(z.strictObject({ type: z.string().max(100).regex(/^[a-z_]+(\.[a-z_]+)+$/), channel: z.enum(['in_app', 'email', 'push']), enabled: z.boolean() })).min(1).max(200),
    }),
    description: 'A person turned notifications of some types on or off, in-app, by email or on their devices, for one organisation (or, on the platform chain, for every organisation).',
    sample: { changes: [{ type: 'thread.finished', channel: 'email', enabled: true }] },
  },
  'email.suppressed': {
    targetType: 'email_address',
    details: z.strictObject({ reason: z.enum(['bounce', 'complaint', 'unsubscribed_all']), source: z.enum(['provider', 'send', 'operator', 'unsubscribe']) }),
    description:
      'An address stopped getting email: a bounce or complaint the provider reported, a send that bounced, an operator (`scripts/emails.ts suppress`) or an unsubscribe from every email. The target id is the SHA-256 of the lower-cased address, never the address.',
    sample: { reason: 'bounce', source: 'send' },
  },
  'email.unsubscribed': {
    targetType: 'user',
    details: z.strictObject({
      scope: z.enum(['type', 'digest', 'all']),
      type: z.string().max(100).regex(/^[a-z_]+(\.[a-z_]+)+$/).nullable(),
      via: z.enum(['one_click', 'page']),
    }),
    description:
      "A person turned email off through an unsubscribe link: a mail client's RFC 8058 one-click request or the unsubscribe page. One type, the digests' types, or every email (then the address is on the suppression list). The actor is the person the link was made for.",
    sample: { scope: 'type', type: 'thread.finished', via: 'one_click' },
  },
  'email.unsuppressed': {
    targetType: 'email_address',
    details: z.strictObject({ reason: z.enum(['bounce', 'complaint', 'unsubscribed_all']), source: z.enum(['operator', 'preferences']) }),
    description: 'An address gets email again: an operator removed it from the suppression list (`scripts/emails.ts unsuppress`), or the person turned email back on. The target id is the SHA-256 of the address.',
    sample: { reason: 'bounce', source: 'operator' },
  },
  'quota.exceeded': {
    targetType: ORG,
    details: z.strictObject({
      limit_name: z.string().max(100).regex(/^[a-z_]+(\.[a-z_]+)+$/),
      limit: z.number().int().min(0).nullable(),
      used: z.number().int().min(0),
    }),
    description: "A request was refused by a limit of the organisation's plan (PLT-11); at most one row per organisation and limit an hour.",
    sample: { limit_name: 'workspaces.max', limit: 20, used: 20 },
  },
  'plan.assigned': {
    targetType: ORG,
    details: z.strictObject({ plan_id: z.string().max(40).regex(/^[a-z0-9-]{1,40}$/), previous_plan_id: z.string().max(40).nullable(), operator: z.string().max(200), overrides: z.array(z.string().max(100)).max(20) }),
    description: "An operator put the organisation on a plan (`scripts/plans.ts assign`), with the keys it overrides, or the billing of a subscription did.",
    sample: { plan_id: 'team-test', previous_plan_id: 'default', operator: 'manual', overrides: ['workspaces.max'] },
  },
  'plan.overrides_changed': {
    targetType: ORG,
    details: z.strictObject({ plan_id: z.string().max(40).regex(/^[a-z0-9-]{1,40}$/), operator: z.string().max(200), overrides: z.array(z.string().max(100)).max(20) }),
    description: "An operator changed the organisation's limit overrides on the same plan (`scripts/plans.ts assign`); the keys it overrides now.",
    sample: { plan_id: 'default', operator: 'manual', overrides: [] },
  },
  // PLT-16: billing. The provider's events are applied by the billing.apply job (system actor).
  'billing.subscription_changed': {
    targetType: ORG,
    details: z.strictObject({
      subscription_id: z.uuid(),
      provider: z.string().max(40).regex(/^[a-z][a-z0-9_]{1,39}$/),
      from_status: z.enum(BILLING_STATUSES).nullable(),
      to_status: z.enum(BILLING_STATUSES),
      from_plan_id: PlanId,
      to_plan_id: PlanId,
    }),
    description: "A billing event changed the status of the organisation's subscription or its plan (PLT-16): from and to.",
    sample: { subscription_id: '01934f5e-7a1b-7c3d-8e9f-0000000000b1', provider: 'fake', from_status: null, to_status: 'active', from_plan_id: 'default', to_plan_id: 'team-test' },
  },
  'billing.plan_downgraded': {
    targetType: ORG,
    details: z.strictObject({ reason: z.enum(['canceled', 'past_due']), from_plan_id: PlanId, subscription_id: z.uuid() }),
    description: 'The organisation went back to the default plan: its subscription ended, or its payment failed and the grace period passed (PLT-16). Nothing is deleted.',
    sample: { reason: 'past_due', from_plan_id: 'team-test', subscription_id: '01934f5e-7a1b-7c3d-8e9f-0000000000b1' },
  },
  'billing.checkout_started': {
    targetType: ORG,
    details: z.strictObject({ plan_id: PlanId }),
    description: 'An owner opened the billing provider\'s checkout for a plan (PLT-16); the plan changes when the provider says the payment succeeded.',
    sample: { plan_id: 'team-test' },
  },
  'billing.portal_opened': {
    targetType: ORG,
    details: z.strictObject({}),
    description: "An owner opened the billing provider's customer portal (plan changes, cards, invoices; PLT-16).",
    sample: {},
  },
  'billing.email_changed': {
    targetType: ORG,
    details: z.strictObject({ created_customer: z.boolean() }),
    description: "An owner changed the organisation's billing address (sent to the provider; the address itself is not in the log; PLT-16).",
    sample: { created_customer: false },
  },
  'billing.webhook_rejected': {
    targetType: null,
    details: z.strictObject({
      provider: z.string().max(40).regex(/^[a-z][a-z0-9_]{1,39}$/),
      reason: z.enum(['signature_missing', 'signature_invalid', 'timestamp_out_of_window', 'invalid_body']),
    }),
    description: 'A billing webhook was refused for its signature, its timestamp or its body (PLT-16); at most one row a minute per provider, the rest in the log.',
    sample: { provider: 'fake', reason: 'signature_invalid' },
  },
  'usage.exported': {
    targetType: ORG,
    details: z.strictObject({ from: z.iso.date(), to: z.iso.date() }),
    description: "A member downloaded the organisation's usage as CSV (PLT-11).",
    sample: { from: '2026-11-01', to: '2026-11-30' },
  },
  'storage.org_purged': {
    targetType: ORG,
    details: z.strictObject({ objects: Count, versions: Count, replica_versions: Count, rows: Count }),
    description: "The deletion for good removed the organisation's stored objects with every version, here and in the replica (this run's counts).",
    sample: { objects: 3, versions: 6, replica_versions: 6, rows: 3 },
  },
  // PLT-18: verified domains of single sign-on (the domain is the organisation's, never a person's address).
  'sso.domain.added': {
    targetType: 'org_domain',
    details: z.strictObject({ domain: Host }),
    description: 'An owner added an email domain to verify for single sign-on (PLT-18); it is pending until its TXT record is found.',
    sample: { domain: 'acme.com' },
  },
  'sso.domain.verified': {
    targetType: 'org_domain',
    details: z.strictObject({ domain: Host, previous_state: z.enum(['pending', 'lapsed']) }),
    description: "An owner's Verify found the domain's TXT record: the organisation owns the domain (PLT-18).",
    sample: { domain: 'acme.com', previous_state: 'pending' },
  },
  'sso.domain.lapsed': {
    targetType: 'org_domain',
    details: z.strictObject({ domain: Host, missing_days: Count, missing_since: z.iso.datetime({ offset: true }) }),
    description: "The daily re-check missed a verified domain's TXT record 7 days in a row; the domain is no longer verified and its owners were told (PLT-18).",
    sample: { domain: 'acme.com', missing_days: 7, missing_since: '2026-11-24T03:00:00.000Z' },
  },
  'sso.domain.removed': {
    targetType: 'org_domain',
    details: z.strictObject({ domain: Host, state: z.enum(['pending', 'verified', 'lapsed']), reason: z.enum(['removed', 'org_deleted']) }),
    description: 'An email domain left single sign-on, in the state it was in: an owner removed it (`removed`) or its organisation was deleted (`org_deleted`, actor `system`) (PLT-18).',
    sample: { domain: 'acme.com', state: 'verified', reason: 'removed' },
  },
  // PLT-18 M2: an organisation's identity providers (never the client secret, a token or a claim's value).
  'sso.provider.created': {
    targetType: 'org_identity_provider',
    details: z.strictObject({ kind: z.enum(['oidc', 'saml']), host: Host }),
    description: "An owner added an identity provider for single sign-on, as a draft, with the host of its issuer (OIDC) or SSO URL (SAML) (PLT-18).",
    sample: { kind: 'oidc', host: 'acme.okta.com' },
  },
  'sso.provider.updated': {
    targetType: 'org_identity_provider',
    details: z.strictObject({ fields: z.array(Code).max(12), reset: z.boolean() }),
    description:
      'An owner changed an identity provider: the names of the fields; `reset` when a new issuer, client id or secret, or SAML entity id, SSO URL or certificates, made it a draft again (PLT-18).',
    sample: { fields: ['oidc_client_secret'], reset: true },
  },
  'sso.provider.secret_changed': {
    targetType: 'org_identity_provider',
    details: z.strictObject({}),
    description: 'The first sign-in worked with the new client secret that an owner had given to the identity provider that is on. It took the place of the one before, which was deleted (END-5).',
    sample: {},
  },
  'sso.provider.tested': {
    targetType: 'org_identity_provider',
    details: z.strictObject({ reason: Code.nullable() }),
    description: "An owner's test sign-in through an identity provider; on success a draft becomes tested, otherwise the sign-in error code (PLT-18).",
    sample: { reason: null },
  },
  'sso.provider.activated': {
    targetType: 'org_identity_provider',
    details: z.strictObject({}),
    description: "An owner activated a tested identity provider; sign-ins of the organisation's verified domains go to it (PLT-18).",
    sample: {},
  },
  'sso.provider.disabled': {
    targetType: 'org_identity_provider',
    details: z.strictObject({ previous_state: z.enum(['draft', 'tested', 'active']) }),
    description: 'An owner disabled an identity provider; the sessions it made are revoked (PLT-18).',
    sample: { previous_state: 'active' },
  },
  'sso.provider.removed': {
    targetType: 'org_identity_provider',
    details: z.strictObject({ kind: z.enum(['oidc', 'saml']), state: z.enum(['draft', 'tested', 'active', 'disabled']), reason: z.enum(['removed', 'org_deleted']) }),
    description: 'An owner removed an identity provider, or its organisation was deleted (`reason`); the sessions it made are revoked (PLT-18).',
    sample: { kind: 'oidc', state: 'disabled', reason: 'removed' },
  },
  'auth.sso.sign_in.succeeded': {
    targetType: 'session',
    details: z.strictObject({
      provider_id: Uuid,
      user_id: Uuid,
      created: z.boolean(),
      linked: z.boolean(),
      jit: z.enum(['added', 'member', 'off', 'skipped']),
      jit_skipped: z.enum(['removed']).optional(),
      address_from: Uuid.optional(),
    }),
    description:
      "A person signed in through the organisation's identity provider: whether the account was made or linked by its verified email, and what just-in-time membership did (PLT-18). `address_from`: the account that had this email until now, whose person is somebody else.",
    sample: { provider_id: '01a2273d-97a2-7000-9e62-918f72541c7d', user_id: '01a2273d-97a2-7000-9e62-918f72541c7c', created: true, linked: false, jit: 'added' },
  },
  'auth.sso.sign_in.failed': {
    targetType: 'user',
    details: z.strictObject({ provider_id: Uuid, reason: Code }),
    description:
      "A sign-in through the organisation's identity provider was refused, with the sign-in error code, or for SAML the check that refused it (signature_invalid, audience_mismatch, expired, replayed, not_in_response_to, attribute_missing); the person is named when known (PLT-18).",
    sample: { provider_id: '01a2273d-97a2-7000-9e62-918f72541c7d', reason: 'token_invalid' },
  },
  'sso.member.jit_added': {
    targetType: 'user',
    details: z.strictObject({ role: z.enum(SSO_GROUP_ROLES), group: z.string().max(200).optional(), provider_id: Uuid }),
    activity: { verb: 'member.joined', visibility: 'org' },
    description: "Just-in-time membership added a person who signed in through the organisation's identity provider, with the role of their `group` there, or the default role (PLT-18).",
    sample: { role: 'viewer', provider_id: '01a2273d-97a2-7000-9e62-918f72541c7d' },
  },
  'sso.member.role_changed': {
    targetType: 'user',
    details: z.strictObject({ from: z.enum(SSO_GROUP_ROLES), to: z.enum(SSO_GROUP_ROLES), group: z.string().max(200).nullable(), provider_id: Uuid }),
    activity: { verb: 'member.role_changed', visibility: 'org' },
    description:
      "At a sign-in through the organisation's identity provider a member got the role that their `group` there has here, or, with no group that gives one any more (null), the default role.",
    sample: { from: 'viewer', to: 'admin', group: 'nexgile-admins', provider_id: '01a2273d-97a2-7000-9e62-918f72541c7d' },
  },
  // The company's directory over SCIM (src/modules/directory/). No address and no name of a person: the target is their entry or their account.
  'directory.member_added': {
    targetType: 'user',
    details: z.strictObject({ role: z.enum(SSO_GROUP_ROLES), group: z.string().max(200).optional() }),
    activity: { verb: 'member.joined', visibility: 'org' },
    description: "The company's directory switched on somebody who has an account here, and they became a member, with the role of their `group`, the one they had before, or the default role.",
    sample: { role: 'viewer' },
  },
  'directory.person_changed': {
    targetType: 'directory_person',
    details: z.strictObject({ change: z.enum(['added', 'changed', 'switched_on', 'switched_off', 'removed']), fields: z.array(Code).max(10), user_id: Uuid.nullable() }),
    description: "The company's directory added, changed, switched on or off, or removed a person: the names of the fields, and their account here when it is known. What it did to their membership has a row of its own.",
    sample: { change: 'switched_off', fields: ['active'], user_id: '01a2273d-97a2-7000-9e62-918f72541c7c' },
  },
  'directory.group_changed': {
    targetType: 'directory_group',
    details: z.strictObject({ change: z.enum(['added', 'changed', 'removed']), group: z.string().max(200), joined: z.number().int(), left: z.number().int() }),
    description: "The company's directory added, changed or removed a group: its name, and how many people were put into it and taken out.",
    sample: { change: 'changed', group: 'nexgile-admins', joined: 1, left: 0 },
  },
  'directory.refused': {
    targetType: 'directory_person',
    details: z.strictObject({ reason: z.enum(['last_owner']), user_id: Uuid.nullable() }),
    description: "The company's directory wanted to switch off the only owner of the organisation. Nothing changed: somebody else has to become an owner first.",
    sample: { reason: 'last_owner', user_id: '01a2273d-97a2-7000-9e62-918f72541c7c' },
  },
  'directory.forgotten': {
    targetType: 'organization',
    details: z.strictObject({ people: z.number().int(), groups: z.number().int(), connections: z.number().int() }),
    description: 'An owner disconnected the directory: what it had sent was deleted and its tokens (`connections`) were revoked. Memberships stayed as they were.',
    sample: { people: 240, groups: 6, connections: 1 },
  },
  // PLT-18 M4: enforcement.
  'sso.settings.changed': {
    targetType: 'org_identity_provider',
    details: z.strictObject({ fields: z.array(Code).max(6), enforced: z.boolean() }),
    description:
      "An owner changed the single sign-on settings of the active identity provider: the names of the fields, and whether enforcement is on afterwards (PLT-18).",
    sample: { fields: ['enforced'], enforced: true },
  },
  'sso.break_glass_used': {
    targetType: 'org_identity_provider',
    details: z.strictObject({ via: z.enum(['session', 'api_token', 'oauth']) }),
    description:
      "An owner reached the organisation without its enforced identity provider (the default sign-in, a personal API token or an OAuth token): recorded once per session, token or grant, and the other owners are told (PLT-18, HND-06).",
    sample: { via: 'session' },
  },

  // HND-06: the OAuth authorization server. These rows belong to a person or to no one, never to an organisation
  // (`orgId` null); the details name the client and what it was given, never a token, a code or a redirect URI.
  'oauth.client_registered': {
    targetType: 'oauth_client',
    details: OAuthDetails,
    description: 'An app registered itself as an OAuth client (RFC 7591), anonymously from the address in the row; it may ask for the MCP endpoint only (HND-06).',
    sample: { client_id: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA', client_kind: 'registered', resources: ['/mcp'] },
  },
  'oauth.grant_created': {
    targetType: 'oauth_grant',
    details: OAuthDetails,
    description: 'A person allowed an OAuth client to act for them on the consent page: the scopes and resources it got (HND-06).',
    sample: { client_id: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA', client_kind: 'registered', scopes: ['specs:read'], resources: ['/mcp'] },
  },
  'oauth.grant_extended': {
    targetType: 'oauth_grant',
    details: OAuthDetails,
    description: "A person allowed an OAuth client more than its grant had: the grant's scopes and resources after the change (HND-06).",
    sample: { client_id: 'nexgile-desktop-cloud', client_kind: 'first_party', scopes: ['specs:read', 'specs:write'], resources: ['/mcp', '/api'] },
  },
  'oauth.grant_revoked': {
    targetType: 'oauth_grant',
    details: OAuthDetails,
    description:
      'An OAuth grant and every token of it stopped working: `reason` person (Connected apps), refresh_reuse, grant_limit (the 51st grant of a person ended the one used longest ago), admin (an operator revoked the client) or account_deleted (HND-06).',
    sample: { client_id: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA', client_kind: 'registered', reason: 'refresh_reuse' },
  },
  'oauth.refresh_reuse': {
    targetType: 'oauth_grant',
    details: OAuthDetails,
    description: 'A refresh token that had already been used came back more than 10 seconds later, so it may have been stolen: the grant was revoked (HND-06).',
    sample: { client_id: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA', client_kind: 'registered' },
  },
  'oauth.client_changed': {
    targetType: 'oauth_client',
    details: z.strictObject({
      client_id: z.string().min(1).max(200),
      client_kind: z.enum(OAUTH_CLIENT_KINDS),
      /** Whether the client is turned off after the change. */
      disabled: z.boolean(),
      /** Live grants revoked by the change (each also has its `oauth.grant_revoked`). */
      grants_revoked: Count,
      /** The operator's reason (`--reason`, a ticket or incident). */
      reason: z.string().max(200),
    }),
    description:
      'An operator revoked every grant of an OAuth client, and may have turned it off or back on (`bun run admin oauth revoke-client` or `enable-client`, docs/runbooks/oauth.md) (HND-06).',
    sample: { client_id: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA', client_kind: 'registered', disabled: true, grants_revoked: 12, reason: 'INC-42: client leaks tokens' },
  },
  'mcp.tool_called': {
    targetType: null,
    details: z.strictObject({
      /** The tool (`SPECS_MCP_TOOLS`). */
      tool: z.string().max(64).regex(/^[a-z_]{1,64}$/),
      /** `ok`, or the tool error's code (`not_found`, `forbidden`, `insufficient_scope`, `needs_person`, …, `internal`). */
      code: Code,
      durationMs: Count,
      /** The OAuth client's id, or `api_token` for a personal API token (HND-04; the actor is then the token). */
      clientId: z.string().min(1).max(200),
      /** The client's name and version as its `initialize` gave them (the OAuth client's or the token's name before one did). */
      clientName: z.string().max(200),
      clientVersion: z.string().max(200).nullable(),
      /** The OAuth grant; null for a personal API token. */
      grantId: Uuid.nullable(),
      /** The project the call acted in, when it found one. */
      projectId: Uuid.optional(),
    }),
    description:
      'An MCP client called a tool of the Specs MCP endpoint for the person (HND-01), through an OAuth grant or a personal API token (HND-04, actor api_token): the tool, its outcome and code, the client and the grant; the target is the item key, document or project named, never the arguments.',
    sample: {
      tool: 'update_work_item_status',
      code: 'ok',
      durationMs: 42,
      clientId: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA',
      clientName: 'Claude Code',
      clientVersion: '2.1.0',
      grantId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
      projectId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
    },
  },
  'oauth.consent_denied': {
    targetType: 'oauth_client',
    details: OAuthDetails,
    description: 'A person chose Cancel on the consent page of an OAuth client (HND-06).',
    sample: { client_id: 'ngc_3q2Xc8bKpZ0aR1sT5uV7wA', client_kind: 'registered', scopes: ['specs:read', 'specs:write'], resources: ['/mcp'] },
  },

  // WEB-17: the organisation's AI connections and policies for its cloud workspaces (docs/cloud/organisation-ai.md).
  // Never the key, its last characters, a base URL or a connection's name; field names avoid "key", which the audit
  // writer would replace with [REDACTED].
  'ai_connection.created': {
    targetType: 'org_ai_connection',
    details: z.strictObject({
      slug: AiSlug,
      preset_id: Code,
      provider_type: z.enum(AI_PROVIDER_TYPES),
      workspace_scope: z.enum(AI_WORKSPACE_SCOPES),
      workspaces: Count,
      models: Count,
    }),
    description: 'An admin added a shared AI connection for the organisation\'s cloud workspaces (its slug, preset and scope; never the API key).',
    sample: { slug: 'acme-openai', preset_id: 'openai', provider_type: 'pi', workspace_scope: 'all', workspaces: 0, models: 2 },
  },
  'ai_connection.updated': {
    targetType: 'org_ai_connection',
    details: z.strictObject({ slug: AiSlug, changed: z.array(z.enum(AI_CONNECTION_FIELDS)).max(AI_CONNECTION_FIELDS.length), workspace_scope: z.enum(AI_WORKSPACE_SCOPES), workspaces: Count }),
    description: 'An admin changed a shared AI connection (which fields, and its scope after the change; never the API key).',
    sample: { slug: 'acme-openai', changed: ['models', 'workspace_scope', 'workspaces'], workspace_scope: 'selected', workspaces: 2 },
  },
  'ai_connection.key_rotated': {
    targetType: 'org_ai_connection',
    details: z.strictObject({ slug: AiSlug }),
    description: "An admin replaced a shared AI connection's API key (never the key).",
    sample: { slug: 'acme-openai' },
  },
  'ai_connection.deleted': {
    targetType: 'org_ai_connection',
    details: z.strictObject({ slug: AiSlug }),
    description: 'An admin deleted a shared AI connection; runners remove it from their workspaces at their next heartbeat.',
    sample: { slug: 'acme-openai' },
  },
  'ai_connection.delivered': {
    targetType: 'workspace',
    details: z.strictObject({ runner_instance_id: Uuid, version: Count, connection_ids: z.array(Uuid).max(50), count: Count, hosted_model: z.boolean().optional() }),
    description:
      "A workspace's runner received the organisation's AI settings with the keys of these connections (once per runner instance and version); `hosted_model`: also Nexgile's own model with the platform's key (ACC-5), never the key itself.",
    sample: { runner_instance_id: '01a2273d-97a2-7000-9e62-918f72541c81', version: 4, connection_ids: ['01a2273d-97a2-7000-9e62-918f72541c82'], count: 1 },
  },
  'ai_policy.updated': {
    targetType: ORG,
    details: z.strictObject({
      changed: z.array(z.enum(AI_POLICY_FIELDS)).max(AI_POLICY_FIELDS.length),
      allowed_models: AiGlobs.optional(),
      allowed_mcp_servers: AiGlobs.optional(),
      default_permission_mode: z.enum(AI_PERMISSION_MODES).nullable().optional(),
      allow_bypass_permissions: z.boolean().optional(),
      allow_workspace_connections: z.boolean().optional(),
      allow_look_back: z.boolean().optional(),
      default_connection_slug: AiSlug.nullable().optional(),
    }),
    description: "An admin changed the organisation's AI policies for cloud workspaces: the keys that changed and their new values.",
    sample: { changed: ['allowed_models', 'allow_workspace_connections'], allowed_models: ['gpt-4.1*'], allow_workspace_connections: false },
  },
  // CWK-7: which model stands behind Recommended, Strong and Quick (docs/cloud/organisation-ai.md)
  'ai_model_words.updated': {
    targetType: ORG,
    details: z.strictObject({
      changed: z.array(z.enum(MODEL_WORDS)).max(MODEL_WORDS.length),
      recommended: z.string().max(200).optional(),
      strong: z.string().max(200).optional(),
      quick: z.string().max(200).optional(),
      cleared: z.literal(true).optional(),
    }),
    description: 'An admin chose which model does hard, simple and other work: the words that changed, and what stands behind each now (connection/model); `cleared`: the choice was taken back.',
    sample: { changed: ['strong'], recommended: 'acme-openai/gpt-5.5', strong: 'acme-openai/gpt-5.5-pro', quick: 'acme-openai/gpt-5.5-mini' },
  },
  // EVR-3: where speech is turned into text (docs/cloud/dictation.md)
  'ai_dictation.updated': {
    targetType: ORG,
    details: z.strictObject({ place: z.enum(['any', 'connection', 'browser']), connection: AiSlug.optional() }),
    description: 'An admin chose where speech is turned into text: at any AI connection that can listen, at one connection (`connection`), or only in the browser of who speaks.',
    sample: { place: 'connection', connection: 'acme-openai' },
  },
  // EVR-4: who speaks in a talk with the agent, and for how long (docs/cloud/talk-with-the-agent.md)
  'ai_talk.updated': {
    targetType: ORG,
    details: z.strictObject({ place: z.enum(['any', 'connection', 'browser']), connection: AiSlug.optional(), minutesPerDay: z.int().min(1).max(1440).nullable() }),
    description: 'An admin chose who speaks the answers in a talk with the agent (any AI connection that has a voice, one connection, or only the browser), and how many minutes each person may talk in a day (null: no limit).',
    sample: { place: 'connection', connection: 'acme-openai', minutesPerDay: 60 },
  },
  'agent_limits.updated': {
    targetType: ORG,
    details: z.strictObject({ changes: z.array(z.strictObject({ limit: z.enum(AGENT_LIMIT_NAMES), from: z.number().min(0), to: z.number().min(0) })).max(AGENT_LIMIT_NAMES.length) }),
    description: 'An admin changed what the agents of the organisation may spend or do at once: each limit that changed, with the number before and after (US dollars, or a count).',
    sample: { changes: [{ limit: 'runsDayUsd', from: 200, to: 500 }, { limit: 'jobsAtOnce', from: 3, to: 5 }] },
  },
  // CTL-1: budgets in money (docs/cloud/budgets.md). Amounts in US dollars; no names
  'budgets.created': {
    targetType: ORG,
    details: z.strictObject({ scope: z.enum(BUDGET_SCOPES), work: z.enum(BUDGET_WORKS), period: z.enum(BUDGET_PERIODS), amount_usd: z.number().min(0).nullable(), warn_percent: z.number().int(), user_id: z.uuid().optional() }),
    description: 'An admin set a budget in money: for the organisation, for each person, or for one person (`user_id`) in place of that; without an amount: no limit for this person.',
    sample: { scope: 'each_person', work: 'all', period: 'day', amount_usd: 25, warn_percent: 80 },
  },
  'budgets.updated': {
    targetType: ORG,
    details: z.strictObject({ scope: z.enum(BUDGET_SCOPES), work: z.enum(BUDGET_WORKS), user_id: z.uuid().optional(), from: BUDGET_NUMBERS, to: BUDGET_NUMBERS }),
    description: 'An admin changed a budget in money, with its period, amount and warning before and after.',
    sample: { scope: 'organization', work: 'all', from: { period: 'month', amount_usd: 2000, warn_percent: 80 }, to: { period: 'month', amount_usd: 2500, warn_percent: 80 } },
  },
  'budgets.deleted': {
    targetType: ORG,
    details: z.strictObject({ scope: z.enum(BUDGET_SCOPES), work: z.enum(BUDGET_WORKS), period: z.enum(BUDGET_PERIODS), amount_usd: z.number().min(0).nullable(), user_id: z.uuid().optional() }),
    description: 'An admin took a budget in money away.',
    sample: { scope: 'organization', work: 'automation', period: 'month', amount_usd: 300 },
  },
  'budgets.use_not_reported': {
    targetType: ORG,
    details: z.strictObject({ amount_usd: z.number().min(0), work: z.enum(SPEND_WORKS), workspace_id: z.uuid().optional(), user_id: z.uuid().optional() }),
    description: 'A workspace used money that it never reported (it was killed in the middle of a call, or its report was changed). The amount counts as spent for the person (`user_id`) and the organisation.',
    sample: { amount_usd: 0.42, work: 'chat', workspace_id: '01890a5d-ac96-774b-bcce-b302099a8057' },
  },
  // CTL-2: budgets of groups, and asking for more. Amounts in US dollars; no names, and nothing of the reason that somebody wrote
  'budgets.group_created': {
    targetType: ORG,
    details: z.strictObject({ ...GROUP_BUDGET, ...GROUP_BUDGET_NUMBERS }),
    description: 'An admin set a budget in money for a group (`group_id`): one amount for its people together (`shared`), or one for each of them (`each`). `owner_id` decides when somebody asks for more.',
    sample: { group_id: '01890a5d-ac96-774b-bcce-b302099a8057', share: 'shared', work: 'all', period: 'month', amount_usd: 600, warn_percent: 80, owner_id: null },
  },
  'budgets.group_updated': {
    targetType: ORG,
    details: z.strictObject({ ...GROUP_BUDGET, from: z.strictObject(GROUP_BUDGET_NUMBERS), to: z.strictObject(GROUP_BUDGET_NUMBERS) }),
    description: 'An admin changed the budget of a group, with its period, amount, warning and who decides before and after.',
    sample: {
      group_id: '01890a5d-ac96-774b-bcce-b302099a8057',
      share: 'shared',
      work: 'all',
      from: { period: 'month', amount_usd: 600, warn_percent: 80, owner_id: null },
      to: { period: 'month', amount_usd: 800, warn_percent: 80, owner_id: null },
    },
  },
  'budgets.group_deleted': {
    targetType: ORG,
    details: z.strictObject({ ...GROUP_BUDGET, period: z.enum(BUDGET_PERIODS), amount_usd: z.number().min(0), with_group: z.boolean().optional() }),
    description: 'An admin took the budget of a group away. `with_group`: it went with its group, which somebody deleted here.',
    sample: { group_id: '01890a5d-ac96-774b-bcce-b302099a8057', share: 'each', work: 'all', period: 'month', amount_usd: 40 },
  },
  'budgets.group_chosen': {
    targetType: ORG,
    details: z.strictObject({ user_id: z.uuid(), from: z.uuid().nullable(), to: z.uuid().nullable() }),
    description: 'An admin said in which of their groups the use of a person counts. Null: nobody chose, it follows from the budgets.',
    sample: { user_id: '01890a5d-ac96-774b-bcce-b302099a8057', from: null, to: '01890a5d-ac96-774b-bcce-b302099a8058' },
  },
  'budgets.raise_asked': {
    targetType: ORG,
    details: z.strictObject({ ...RAISE, amount_usd: z.number().min(0) }),
    description: 'A person asked for more of a budget: their own, what their group shares, or that of the organisation, until the end of a day.',
    sample: { request_id: '01890a5d-ac96-774b-bcce-b302099a8057', scope: 'person', work: 'all', period: 'day', until: '2026-12-31T23:00:00.000Z', amount_usd: 20 },
  },
  'budgets.raise_granted': {
    targetType: ORG,
    details: z.strictObject({ ...RAISE, user_id: z.uuid(), asked_usd: z.number().min(0), amount_usd: z.number().min(0), by_rule: z.boolean() }),
    description: 'Somebody gave a person (`user_id`) more of a budget, all that was asked for or less. `by_rule`: at once, because the organisation lets everybody have an amount once a week.',
    sample: { request_id: '01890a5d-ac96-774b-bcce-b302099a8057', scope: 'person', work: 'all', period: 'day', until: '2026-12-31T23:00:00.000Z', user_id: '01890a5d-ac96-774b-bcce-b302099a8058', asked_usd: 20, amount_usd: 10, by_rule: false },
  },
  'budgets.raise_refused': {
    targetType: ORG,
    details: z.strictObject({ ...RAISE, user_id: z.uuid(), asked_usd: z.number().min(0) }),
    description: 'Somebody said no to a person (`user_id`) who asked for more of a budget.',
    sample: { request_id: '01890a5d-ac96-774b-bcce-b302099a8057', scope: 'person', work: 'all', period: 'day', until: '2026-12-31T23:00:00.000Z', user_id: '01890a5d-ac96-774b-bcce-b302099a8058', asked_usd: 20 },
  },
  'budgets.raise_taken_back': {
    targetType: ORG,
    details: z.strictObject({ request_id: z.uuid(), scope: z.enum(BUDGET_ASK_SCOPES), group_id: z.uuid().optional(), work: z.enum(BUDGET_WORKS), period: z.enum(BUDGET_PERIODS), amount_usd: z.number().min(0) }),
    description: 'A person took back that they asked for more of a budget, before anybody answered.',
    sample: { request_id: '01890a5d-ac96-774b-bcce-b302099a8057', scope: 'person', work: 'all', period: 'day', amount_usd: 20 },
  },
  'budgets.rule_changed': {
    targetType: ORG,
    details: z.strictObject({ from: RAISE_RULE, to: RAISE_RULE }),
    description: 'An admin changed whether everybody gets an amount of their own budget once a week without asking, or how much it is.',
    sample: { from: { on: false, amount_usd: 20 }, to: { on: true, amount_usd: 20 } },
  },
  'budgets.report_exported': {
    targetType: ORG,
    details: z.strictObject({ by: z.enum(BUDGET_REPORT_BY), month: z.string().max(7), lines: Count }),
    description: 'A member downloaded what the organisation spent in a month and in the one before it, by group, person, repository, model or kind of work.',
    sample: { by: 'group', month: '2026-12', lines: 4 },
  },
  // CTL-11: the numbers that show whether it helps (docs/cloud/benefit.md)
  'benefit.settings_changed': {
    targetType: ORG,
    details: z.strictObject({ from: BENEFIT_ENTERED, to: BENEFIT_ENTERED }),
    description: 'An admin changed what the page Benefit takes for the hours of one pull request and of looking at one, or whether it lists single people. When the list goes on, every member is told.',
    sample: { from: { request_minutes: null, look_minutes: null, people_shown: false }, to: { request_minutes: 120, look_minutes: 10, people_shown: false } },
  },
  'benefit.count_asked': {
    targetType: ORG,
    details: z.strictObject({ from: z.string().max(7) }),
    description: 'An admin asked for the numbers of the page Benefit to be worked out again, from a month on.',
    sample: { from: '2026-10' },
  },
  'benefit.exported': {
    targetType: ORG,
    details: z.strictObject({ by: z.enum(BENEFIT_BY), from: z.string().max(7), to: z.string().max(7), lines: Count }),
    description: 'A member downloaded the numbers of the page Benefit: what agents did beside the work of people, by group, month, repository, kind of work or person.',
    sample: { by: 'group', from: '2026-10', to: '2026-12', lines: 4 },
  },
  // CTL-3: the organisation's own roles (docs/cloud/roles.md): the name that the role had then, and names of rights
  'role.created': {
    targetType: 'role',
    details: z.strictObject({ role: RoleName, made_from: RoleName.nullable(), rights: RoleRights }),
    description: 'Somebody put together a role of the organisation: its name, the role that it was taken from, and its rights.',
    sample: { role: 'Reviewer', made_from: 'editor', rights: ['cowork.comment', 'cowork.approve'] },
  },
  'role.changed': {
    targetType: 'role',
    details: z.strictObject({ role: RoleName, role_before: RoleName.optional(), added: RoleRights, removed: RoleRights, people: z.number().int().min(0) }),
    description: 'Somebody changed a role of the organisation: its name, what it is for, or its rights (`added`, `removed`), and how many people have it. It holds at once.',
    sample: { role: 'Reviewer', added: [], removed: ['cowork.terminal'], people: 6 },
  },
  'role.deleted': {
    targetType: 'role',
    details: z.strictObject({ role: RoleName, people: z.number().int().min(0), groups: z.number().int().min(0), programs: z.number().int().min(0), instead: Uuid.nullable() }),
    description: 'Somebody deleted a role of the organisation: how many people, groups and service tokens (`programs`) had it themselves, and the role that they got instead (null: none).',
    sample: { role: 'Reviewer', people: 4, groups: 1, programs: 0, instead: null },
  },
  'role.given': {
    targetType: 'role',
    details: z.strictObject({ role: RoleName, kind: z.enum(ROLE_HOLDER_KINDS), to: Uuid }),
    description: 'Somebody gave a role of the organisation to a person, a group, a group of the directory or a service token (`to`).',
    sample: { role: 'Reviewer', kind: 'person', to: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'role.taken': {
    targetType: 'role',
    details: z.strictObject({ role: RoleName, kind: z.enum(ROLE_HOLDER_KINDS), from: Uuid }),
    description: 'Somebody took a role of the organisation away from a person, a group, a group of the directory or a service token (`from`).',
    sample: { role: 'Reviewer', kind: 'group', from: '01a2273d-97a2-7000-9e62-918f72541c95' },
  },
  // WIS-4: the databases that a chat can ask (docs/cloud/data-connections.md). The name that people gave the connection, ids and numbers; never an address, an account, a statement or a value.
  // CTL-6: the named sets of rules (docs/cloud/rule-sets.md): the name that the set had then, and kinds of rules, never what a rule says
  'rule_set.created': {
    targetType: 'rule_set',
    details: z.strictObject({ set: RuleSetName, kinds: RuleKinds }),
    description: 'Somebody made a [set of rules](rule-sets.md): its name, and which kinds of rules it has (`kinds`).',
    sample: { set: 'Strict', kinds: ['mode', 'network'] },
  },
  'rule_set.changed': {
    targetType: 'rule_set',
    details: z.strictObject({ set: RuleSetName, set_before: RuleSetName.optional(), kinds: RuleKinds }),
    description: 'Somebody changed a set of rules: its name, what it is for, or its rules (`kinds`: those that are other ones now). It holds within a minute.',
    sample: { set: 'Strict', kinds: ['threadsAtOnce'] },
  },
  'rule_set.deleted': {
    targetType: 'rule_set',
    details: z.strictObject({ set: RuleSetName, places: z.number().int().min(0) }),
    description: 'Somebody deleted a set of rules, which held in this many places (`places`).',
    sample: { set: 'Trying things out', places: 2 },
  },
  'settings.marked': {
    targetType: 'setting',
    details: z.strictObject({ kind: z.enum(SETTINGS_KIND_NAMES), managed_by_code: z.boolean() }),
    description: 'A token said that it keeps a setting in code (`managed_by_code`), so that the page says so too; or that was taken away. The target is the kind of setting and its id. What the setting became has a row of its own.',
    sample: { kind: 'network', managed_by_code: true },
  },
  'rule_set.given': {
    targetType: 'rule_set',
    details: z.strictObject({ set: RuleSetName, kind: z.enum(RULE_PLACES), to: z.string().max(200) }),
    description: 'Somebody gave a set of rules to a repository, a group, a group of the directory, a workspace, a scheduled task (`to`: its workspace and its id), an automation or a door for threads from outside.',
    sample: { set: 'Strict', kind: 'repository', to: '01a2273d-97a2-7000-9e62-918f72541c92' },
  },
  'rule_set.taken': {
    targetType: 'rule_set',
    details: z.strictObject({ set: RuleSetName, kind: z.enum(RULE_PLACES), from: z.string().max(200) }),
    description: 'Somebody took a set of rules away from one of these places (`from`).',
    sample: { set: 'Strict', kind: 'group', from: '01a2273d-97a2-7000-9e62-918f72541c95' },
  },
  // MCH-13: the sign-in to a cloud account (docs/cloud/cloud-sign-in.md): names, for which cloud and whom, never a token, and nothing that the cloud answered
  // CTL-8: a person's own secrets (docs/cloud/personal-secrets.md): the name of one, never a value or a part of it
  'personal_secret.created': {
    targetType: 'personal_secret',
    details: z.strictObject(OwnSecretDetails),
    description: 'A person made a [secret of their own](personal-secrets.md): its name, whether it is for `everywhere` they work or for how many workspaces and repositories, and whether it ends.',
    sample: { label: 'STAGING_API_TOKEN', everywhere: false, workspaces: 1, repositories: 0, ends: true, new_value: true },
  },
  'personal_secret.changed': {
    targetType: 'personal_secret',
    details: z.strictObject(OwnSecretDetails),
    description: 'A person changed a secret of their own. `new_value`: they replaced its value too.',
    sample: { label: 'STAGING_API_TOKEN', everywhere: true, workspaces: 0, repositories: 0, ends: false, new_value: false },
  },
  'personal_secret.deleted': {
    targetType: 'user',
    details: z.strictObject({ label: z.string().max(128).optional(), reason: z.enum(['person', 'administrator', 'left']), count: Count }),
    description: "The own secret of the person who is the target was deleted: by themselves, by an `administrator`, or all of theirs (`count`: how many) because they `left` the organisation.",
    sample: { label: 'STAGING_API_TOKEN', reason: 'administrator', count: 1 },
  },
  'personal_secret.rules_changed': {
    targetType: 'organization',
    details: z.strictObject({
      allowed: z.boolean(), patterns: z.array(z.string().max(128)).max(50), wins: z.enum(PERSONAL_SECRET_WINNERS),
      allowed_was: z.boolean(), patterns_were: z.array(z.string().max(128)).max(50), wins_was: z.enum(PERSONAL_SECRET_WINNERS),
    }),
    description: 'Somebody chose whether people may have secrets of their own, for which names (`patterns`; none: every name), and whose value counts when the organisation has the name too.',
    sample: { allowed: true, patterns: ['MY_*'], wins: 'person', allowed_was: true, patterns_were: [], wins_was: 'person' },
  },
  'personal_secret.delivered': {
    targetType: 'workspace',
    details: z.strictObject({ user_id: Uuid, count: Count, names: z.array(z.string().max(128)).max(100) }),
    description: 'A workspace got the own secrets of a person who works in it, for their commands alone; once for each runner and each change of them. The names, never the values.',
    sample: { user_id: '0197f3a2-7c1e-7b3a-9d2f-1a2b3c4d5e6f', count: 1, names: ['STAGING_API_TOKEN'] },
  },
  'cloud_sign_in.created': {
    targetType: 'cloud_sign_in',
    details: z.strictObject(SignInDetails),
    description: 'Somebody allowed a [sign-in to a cloud account](cloud-sign-in.md): its name, for which cloud, for how many repositories and sets of rules, for how many minutes a token is good, and whether also for work that something outside started (`outside`).',
    sample: { sign_in: 'aws-readonly', cloud: 'aws', minutes: 15, outside: false, repositories: 1, rule_sets: 0 },
  },
  'cloud_sign_in.changed': {
    targetType: 'cloud_sign_in',
    details: z.strictObject({ ...SignInDetails, sign_in_before: SignInName.optional(), changed: z.array(z.enum(['name', 'settings', 'audience', 'minutes', 'outside', 'places'])).min(1) }),
    description: 'Somebody changed a sign-in to a cloud account (`changed`: what). It holds from the next token on; one that was given stays good until its end, an hour at most.',
    sample: { sign_in: 'aws-readonly', cloud: 'aws', minutes: 60, outside: false, repositories: 2, rule_sets: 0, changed: ['minutes', 'places'] },
  },
  'cloud_sign_in.deleted': {
    targetType: 'cloud_sign_in',
    details: z.strictObject({ sign_in: SignInName, cloud: z.enum(CLOUDS) }),
    description: 'Somebody removed a sign-in to a cloud account. No thread gets a token of it any more.',
    sample: { sign_in: 'aws-readonly', cloud: 'aws' },
  },
  'cloud_sign_in.checked': {
    targetType: 'cloud_sign_in',
    details: z.strictObject({ sign_in: SignInName, cloud: z.enum(CLOUDS), result: z.enum(CLOUD_CHECKS), subject: z.string().max(127), audience: z.string().max(200) }),
    description: 'Somebody pressed **Check**: a token was made for them, the cloud was asked where that is possible, and what it gave was thrown away. `result`: `works`, `made` (nobody asked the cloud), `refused` or `away`.',
    sample: { sign_in: 'aws-readonly', cloud: 'aws', result: 'works', subject: 'org:acme-dev:repo:acme/shop-demo:branch:main', audience: 'sts.amazonaws.com' },
  },
  'cloud_sign_in.used': {
    targetType: 'cloud_sign_in',
    details: z.strictObject({ sign_in: SignInName, cloud: z.enum(CLOUDS), workspace_id: z.uuid(), thread: z.string().max(200).optional(), subject: z.string().max(127), audience: z.string().max(200), started_by: z.enum(STARTED_BY), people: z.array(z.uuid()).max(200), minutes: z.number().int() }),
    description: 'A chat or thread got its first token of a sign-in to a cloud account, or one with another subject; not each time that it is renewed. Which one, as whom the cloud knows it (`subject`), who or what asked for the work (`started_by`, `people`). The token is nowhere.',
    sample: { sign_in: 'aws-readonly', cloud: 'aws', workspace_id: '01a2273d-97a2-7000-9e62-918f72541c92', thread: 'th_1', subject: 'org:acme-dev:repo:acme/shop-demo:branch:main', audience: 'sts.amazonaws.com', started_by: 'person', people: ['01a2273d-97a2-7000-9e62-918f72541c95'], minutes: 15 },
  },
  // CTL-9: the organisation's own key for its data (docs/cloud/customer-keys.md)
  'customer_key.named': {
    targetType: 'organization',
    details: z.strictObject({ cloud: z.enum(KEY_CLOUDS), resource: KeyName }),
    description: 'An owner named a [key in the own cloud account](customer-keys.md) of the organisation, or another one while none was in use. Nothing lies under it yet.',
    sample: { cloud: 'aws', resource: 'arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab' },
  },
  'customer_key.changed': {
    targetType: 'organization',
    details: z.strictObject({ cloud: z.enum(KEY_CLOUDS), resource: KeyName, resource_before: KeyName }),
    description: "An owner named another key while the organisation's data lay under its own: the new one was checked, and the data keys went from the old one to it.",
    sample: { cloud: 'aws', resource: 'arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab', resource_before: 'arn:aws:kms:eu-central-1:123456789012:key/0987dcba-12ab-34cd-56ef-1234567890ab' },
  },
  'customer_key.removed': {
    targetType: 'organization',
    details: z.strictObject({ cloud: z.enum(KEY_CLOUDS), resource: KeyName }),
    description: 'An owner removed the name of the own key. Nothing lay under it.',
    sample: { cloud: 'aws', resource: 'arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab' },
  },
  'customer_key.checked': {
    targetType: 'organization',
    details: z.strictObject({ cloud: z.enum(KEY_CLOUDS), result: z.enum(['works', ...KEY_CHECK_FAULTS]), step: z.enum(KEY_CHECK_STEPS).nullable() }),
    description: 'Somebody pressed **Check**: the platform signed in to the cloud, wrapped a key that was made for this and unwrapped it. `result`: `works`, or what was wrong, at which step.',
    sample: { cloud: 'aws', result: 'works', step: null },
  },
  'customer_key.used': {
    targetType: 'organization',
    details: z.strictObject({ cloud: z.enum(KEY_CLOUDS), resource: KeyName }),
    description: "An owner put the organisation's data under its own key. From here on everything new lies under it, and the change-over of what is there began.",
    sample: { cloud: 'aws', resource: 'arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab' },
  },
  'customer_key.returned': {
    targetType: 'organization',
    details: z.strictObject({ cloud: z.enum(KEY_CLOUDS), resource: KeyName }),
    description: "An owner began to take the organisation's data away from its own key, back to the key of the platform.",
    sample: { cloud: 'aws', resource: 'arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab' },
  },
  'customer_key.moved': {
    targetType: 'organization',
    details: z.strictObject({ way: z.enum(['in', 'out']), values: Count, files: Count }),
    description: 'The change-over is through: how many values of the database and how many files were encrypted again, under the own key (`in`) or away from it (`out`).',
    sample: { way: 'in', values: 1204, files: 318 },
  },
  'customer_key.locked': {
    targetType: 'organization',
    details: z.strictObject({ reason: z.enum(['refused', 'no_answer']), machines: Count }),
    description: 'The own key did not open the data any more (`refused`), or its cloud did not answer for ten minutes (`no_answer`). Nobody is let into the organisation, and so many workspaces were stopped.',
    sample: { reason: 'refused', machines: 3 },
  },
  'customer_key.unlocked': {
    targetType: 'organization',
    details: z.strictObject({ machines: Count }),
    description: 'The own key works again: everybody is let in as before, and so many workspaces start again.',
    sample: { machines: 3 },
  },
  // CTL-13: the rules for messages (docs/cloud/message-rules.md): the name and the kind of a rule, never a word, a pattern, a subject, a file or an address that it says
  'message_rule.created': {
    targetType: 'message_rule',
    details: z.strictObject({ rule: MessageRuleName, ...MessageRuleSays }),
    description: 'Somebody made a [rule for messages](message-rules.md): its name, what kind of thing it looks for (`kind`), what happens then (`then`; null: a service of the organisation decides), and the set of rules with which it holds (`set`; null: everywhere). Never what exactly it looks for.',
    sample: { rule: 'Bank accounts', kind: 'personal', then: 'hide', on: true, set: null },
  },
  'message_rule.changed': {
    targetType: 'message_rule',
    details: z.strictObject({ rule: MessageRuleName, rule_before: MessageRuleName.optional(), ...MessageRuleSays, changed: z.array(z.enum(['name', 'what', 'then', 'on', 'set'])).min(1).max(5) }),
    description: 'Somebody changed a rule for messages: `changed` says what is another one now, the other fields how the rule stands after it.',
    sample: { rule: 'Bank accounts', kind: 'personal', then: 'refuse', on: true, set: null, changed: ['then'] },
  },
  'message_rule.deleted': {
    targetType: 'message_rule',
    details: z.strictObject({ rule: MessageRuleName }),
    description: 'Somebody deleted a rule for messages.',
    sample: { rule: 'Bank accounts' },
  },
  'message_rule.secret_renewed': {
    targetType: 'message_rule',
    details: z.strictObject({ rule: MessageRuleName }),
    description: 'Somebody made a new secret for a checking service of the organisation. The one of before signs too for a day.',
    sample: { rule: 'Our checking service' },
  },
  'message_rules.changed_for_all': {
    targetType: ORG,
    details: z.strictObject({ changed: z.array(z.enum(['contact', 'exceptions', 'excerpts'])).min(1).max(3), exceptions: z.number().int().min(0).max(MESSAGE_RULE_LIMITS.exceptions), excerpts: z.boolean() }),
    description: 'Somebody changed what holds for all rules for messages: whom people ask, what everybody may read (`exceptions`: how many), or whether the record keeps an excerpt (`excerpts`).',
    sample: { changed: ['excerpts'], exceptions: 2, excerpts: true },
  },
  'org_plugins.rules_changed': {
    targetType: ORG,
    details: z.strictObject({ allowed: z.enum(PLUGINS_ALLOWED), allowed_before: z.enum(PLUGINS_ALLOWED) }),
    description: 'Somebody said which [plugins](plugin-rules.md) may be used in the work of the organisation: `all`, only those of its `list`, or `none`.',
    sample: { allowed: 'list', allowed_before: 'all' },
  },
  'org_plugin.added': {
    targetType: 'plugin',
    details: z.strictObject({ plugin: PluginNameSaid, from: z.enum(['file', 'repository', 'nowhere']), version: PluginVersionSaid, number: PluginNumber, standing: z.literal('forbidden').optional() }),
    description: 'Somebody put a plugin on the list of the organisation: from a file, from a repository, or only its name to forbid it (`nowhere`). Nobody gets it until somebody says what holds for it.',
    sample: { plugin: 'ticket-helper', from: 'repository', version: '1.1.2', number: 1 },
  },
  'org_plugin.version_added': {
    targetType: 'plugin',
    details: z.strictObject({ plugin: PluginNameSaid, version: PluginVersionSaid, number: PluginNumber }),
    description: 'Somebody handed over a newer version of a plugin. It waits until somebody takes it over.',
    sample: { plugin: 'ticket-helper', version: '1.2.0', number: 2 },
  },
  'org_plugin.changed': {
    targetType: 'plugin',
    details: z.strictObject({ plugin: PluginNameSaid, standing: PluginStandingSaid, standing_before: PluginStandingSaid, number: PluginNumber, number_before: PluginNumber }),
    description: 'Somebody said what holds for a plugin (`everybody`, `recommended`, `allowed`, `forbidden`; null: it waits again), or took over another version of it (`number`).',
    sample: { plugin: 'ticket-helper', standing: 'recommended', standing_before: 'recommended', number: 2, number_before: 1 },
  },
  'org_plugin.removed': {
    targetType: 'plugin',
    details: z.strictObject({ plugin: PluginNameSaid }),
    description: 'Somebody took a plugin from the list of the organisation. One of a marketplace waits again for somebody to say what holds for it.',
    sample: { plugin: 'ticket-helper' },
  },
  'org_plugin_marketplace.added': {
    targetType: 'plugin_marketplace',
    details: z.strictObject({ marketplace: z.string().max(200), standing: z.literal('forbidden').nullable() }),
    description: 'Somebody added a marketplace of plugins, or forbade one.',
    sample: { marketplace: 'acme-plugins', standing: null },
  },
  'org_plugin_marketplace.changed': {
    targetType: 'plugin_marketplace',
    details: z.strictObject({ marketplace: z.string().max(200), standing: z.enum(['allowed', 'forbidden']).nullable(), standing_before: z.enum(['allowed', 'forbidden']).nullable(), plugins: z.number().int().min(0) }),
    description: 'Somebody allowed or forbade a marketplace, or took that back (`standing` is null then). `plugins`: how many of its plugins nobody had said anything about before, and are allowed with it, each in the version that was read.',
    sample: { marketplace: 'acme-plugins', standing: 'allowed', standing_before: null, plugins: 12 },
  },
  'org_plugin_marketplace.removed': {
    targetType: 'plugin_marketplace',
    details: z.strictObject({ marketplace: z.string().max(200), removed: z.number().int().min(0), kept: z.number().int().min(0) }),
    description: 'Somebody removed a marketplace, and with it its plugins (`removed`) except those about which somebody had said something on their own (`kept`).',
    sample: { marketplace: 'acme-plugins', removed: 11, kept: 1 },
  },
  'data.connection_created': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, system: z.enum(DATA_SYSTEMS), way: z.enum(DATA_WAYS), relay: z.boolean() }),
    description: 'A person connected a [database that a chat can ask](data-connections.md): which kind, how it signs in, and whether a relay calls it. Never its address, its account or its secret.',
    sample: { connection: 'sales', system: 'snowflake', way: 'key_pair', relay: false },
  },
  'data.connection_updated': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, fields: z.array(z.enum(DATA_FIELDS)).max(DATA_FIELDS.length), rows_by: z.enum(DATA_ROWS_BY).optional() }),
    description: 'A person changed such a connection: which of its parts, for example where it is (`place`), its secret, what may be seen, what is hidden, the limits, how often a system that is no database may be called (`calls`), how much everybody together may ask of it and at which hours (`budget`), who may ask, that the person has looked at the role of the account there and says that it can only read (`only_reads`), or whose rows each of them gets (`rows`) and by what from now on (`rows_by`).',
    sample: { connection: 'sales', fields: ['hidden', 'people'] },
  },
  'data.connection_deleted': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, system: z.enum(DATA_SYSTEMS) }),
    description: 'A person deleted such a connection, with its secret. The record of its questions stays until its days are over.',
    sample: { connection: 'sales', system: 'snowflake' },
  },
  'data.connection_checked': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, only_reads: z.boolean(), problem: z.string().max(60).nullable() }),
    description: 'A check of it found something else than the one before (actor `system`): whether its account can only read, and the code of what is wrong.',
    sample: { connection: 'sales', only_reads: true, problem: null },
  },
  'data.asked': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, question: Uuid, state: z.enum(DATA_QUESTION_STATES), reason: z.enum(DATA_REASONS).nullable(), workspace: Uuid.nullable(), rows: z.number().int().min(0).nullable(), bytes: z.number().min(0).nullable() }),
    description: 'A person asked such a database, in a chat or on a page: what became of it, how many rows it gave and how much it read. The statement is in the record of the connection under the same id, never here; the rows are nowhere.',
    sample: { connection: 'sales', question: '01a2273d-97a2-7000-9e62-918f72541c96', state: 'ok', reason: null, workspace: '01a2273d-97a2-7000-9e62-918f72541c97', rows: 12, bytes: 81_000_000 },
  },
  'data.asked_across': {
    targetType: 'data_question_across',
    details: z.strictObject({ state: z.enum(DATA_QUESTION_STATES), reason: z.enum(DATA_ACROSS_REASONS).nullable(), connections: z.array(DataName).max(DATA_ACROSS_LIMITS.parts), questions: z.number().int().min(0), workspace: Uuid.nullable(), rows: z.number().int().min(0).nullable() }),
    description: 'A person asked one question over several sources, with the names of the company map: which databases it was about, how many questions went to them, each with a `data.asked` of its own, and what became of it. What was asked is in the record under the same id, never here; the rows are nowhere.',
    sample: { state: 'ok', reason: null, connections: ['crm', 'erp'], questions: 2, workspace: '01a2273d-97a2-7000-9e62-918f72541c97', rows: 12 },
  },
  'data.person_fields_changed': {
    targetType: 'user',
    details: z.strictObject({ fields: z.array(z.string().max(40)).max(40) }),
    description: 'Somebody changed what is kept of a person (the target) so that a column of a database can say whose a row is, such as their region: the names of the fields, never a value. From the next question on they get other rows.',
    sample: { fields: ['region'] },
  },
  'data.rows_tried': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, person: Uuid, state: z.enum(['counted', 'same', 'may_not', 'not_ready', 'own_account']), tables: z.number().int().min(0) }),
    description: 'Somebody who looks after such a database tried it as another person: of how many tables they saw how many rows that person gets. Never a row, and never a number here.',
    sample: { connection: 'sales', person: '01a2273d-97a2-7000-9e62-918f72541c9b', state: 'counted', tables: 2 },
  },
  'data.person_account_set': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName }),
    description: 'A person entered the account that they have in such a database themselves, which each person asks with their own. Neither its name nor its secret is here.',
    sample: { connection: 'sales' },
  },
  'data.person_account_removed': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName }),
    description: 'A person took their own account of such a database away again.',
    sample: { connection: 'sales' },
  },
  'data.note_added': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, note: Uuid, about: z.enum(['table', 'term']), from_agent: z.boolean() }),
    description: 'A person wrote down what a table or a word of such a database means, or an agent that worked for them proposed it (`from_agent`). The text of the note is never here.',
    sample: { connection: 'sales', note: '01a2273d-97a2-7000-9e62-918f72541c98', about: 'term', from_agent: false },
  },
  'data.note_changed': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, note: Uuid, fields: z.array(z.enum(['about', 'note', 'kept'])).max(3) }),
    description: 'A person changed such a note, or took over what an agent had proposed (`kept`): only from then on do agents get it.',
    sample: { connection: 'sales', note: '01a2273d-97a2-7000-9e62-918f72541c98', fields: ['kept'] },
  },
  'data.note_deleted': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, note: Uuid, about: z.enum(['table', 'term']), was: z.enum(['kept', 'proposed']) }),
    description: 'A person deleted such a note, or said no to one that an agent had proposed.',
    sample: { connection: 'sales', note: '01a2273d-97a2-7000-9e62-918f72541c98', about: 'table', was: 'proposed' },
  },
  'data.page_kept': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, sources: OfSources, page: Uuid, opens_with: z.enum(['again', 'kept']) }),
    description: 'A person kept an answer of such a database as a page: everybody who may ask the database can open it, and it asks again with their rights, or shows the numbers of then. Neither its title nor a number is here. `sources`, here and in the next ones: it is a question over the company map that asks so many of them, and `connection` is the first one (USE-3).',
    sample: { connection: 'sales', page: '01a2273d-97a2-7000-9e62-918f72541c98', opens_with: 'again' },
  },
  'data.page_changed': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, sources: OfSources, page: Uuid, fields: z.array(z.enum(['title', 'opens_with', 'numbers', 'number'])).max(3), number: z.string().max(64).optional() }),
    description: 'A person changed such a page, or put the numbers of now in the place of the kept ones (`numbers`). `number`: instead of its own SQL it asks for this number of the company map from now on.',
    sample: { connection: 'sales', page: '01a2273d-97a2-7000-9e62-918f72541c98', fields: ['title'] },
  },
  'data.page_deleted': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, sources: OfSources, page: Uuid, schedules: z.number().int().min(0) }),
    description: 'A person deleted such a page, and with it so many orders to ask it by the clock, their own and those of others.',
    sample: { connection: 'sales', page: '01a2273d-97a2-7000-9e62-918f72541c98', schedules: 1 },
  },
  'data.schedule_added': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, sources: OfSources, page: Uuid, schedule: Uuid, to: DataPlace, place: Uuid.nullable() }),
    description: 'A person ordered that such a page is asked by the clock, with their rights, and where the answer goes: to them in the app and by email (`me`), to their own chat with the bot (`chat`) or to a channel. `place`: the number of the chat program or of the channel.',
    sample: { connection: 'sales', page: '01a2273d-97a2-7000-9e62-918f72541c98', schedule: '01a2273d-97a2-7000-9e62-918f72541c99', to: 'channel', place: '01a2273d-97a2-7000-9e62-918f72541c9a' },
  },
  'data.schedule_changed': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, sources: OfSources, page: Uuid, schedule: Uuid, fields: z.array(z.enum(['time', 'to', 'when_away', 'paused'])).max(4), to: DataPlace, place: Uuid.nullable() }),
    description: 'A person changed such an order, paused it or let it go on.',
    sample: { connection: 'sales', page: '01a2273d-97a2-7000-9e62-918f72541c98', schedule: '01a2273d-97a2-7000-9e62-918f72541c99', fields: ['paused'], to: 'me', place: null },
  },
  'data.schedule_deleted': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, sources: OfSources, page: Uuid, schedule: Uuid }),
    description: 'A person deleted such an order.',
    sample: { connection: 'sales', page: '01a2273d-97a2-7000-9e62-918f72541c98', schedule: '01a2273d-97a2-7000-9e62-918f72541c99' },
  },
  'data.answer_sent': {
    targetType: 'data_connection',
    details: z.strictObject({ connection: DataName, sources: OfSources, page: Uuid, schedule: Uuid, person: Uuid, to: DataPlace, place: Uuid.nullable() }),
    description: 'An answer that was asked by the clock went to where the order says. `person`: with whose rights it was asked. Its questions are `data.asked`. No number is here.',
    sample: { connection: 'sales', page: '01a2273d-97a2-7000-9e62-918f72541c98', schedule: '01a2273d-97a2-7000-9e62-918f72541c99', person: '01a2273d-97a2-7000-9e62-918f72541c9b', to: 'me', place: null },
  },
  // CMP-3: the sources of the company map
  'company_source.created': {
    targetType: 'company_source',
    details: z.strictObject({ source: SourceKey, ways: z.array(SourceWayKind).max(COMPANY_SOURCE_LIMITS.ways) }),
    description: 'A [source of the company map](company-map-sources.md) came into the list: a person took it in, or connected a database of Cowork, which is one by itself (actor `system` for those that were connected before). `source`: the key by which entries name it. `ways`: who reaches it. Never an address or an account.',
    sample: { source: 'erp', ways: ['cowork', 'runtime'] },
  },
  'company_source.changed': {
    targetType: 'company_source',
    details: z.strictObject({ source: SourceKey, fields: z.array(z.enum(['name', 'about', 'owner', 'people'])).max(4) }),
    description: 'A person changed such a source: its name, what it says about itself, who is responsible, or who sees it.',
    sample: { source: 'erp', fields: ['owner'] },
  },
  'company_source.joined': {
    targetType: 'company_source',
    details: z.strictObject({ source: SourceKey, with: SourceKey.nullable(), ways: z.array(SourceWayKind).max(COMPANY_SOURCE_LIMITS.ways) }),
    description: 'A person said that two are the same system: another source (`with`), whose entries mean this one from then on, or a way that was in none.',
    sample: { source: 'erp', with: 'erp-production', ways: ['runtime'] },
  },
  'company_source.separated': {
    targetType: 'company_source',
    details: z.strictObject({ source: SourceKey, back: SourceKey.nullable(), ways: z.array(SourceWayKind).max(COMPANY_SOURCE_LIMITS.ways) }),
    description: 'A person took ways away from such a source. `back`: the source that is there again, with the entries that had come with it.',
    sample: { source: 'erp', back: 'erp-production', ways: ['runtime'] },
  },
  'company_source.kept_apart': {
    targetType: ORG,
    details: z.strictObject({ one: SourceKey, other: SourceKey }),
    description: 'A person said that two that look like the same system are not. A side is the key of a source, or `cowork` or `runtime` for a connection that is in none.',
    sample: { one: 'erp', other: 'runtime' },
  },
  'company_source.deleted': {
    targetType: 'company_source',
    details: z.strictObject({ source: SourceKey, ways: z.array(SourceWayKind).max(COMPANY_SOURCE_LIMITS.ways) }),
    description: 'A person took such a source out of the list. Its key is never given to another one.',
    sample: { source: 'erp-old', ways: ['cowork'] },
  },
  // ONE-3: matches of the company map (docs/agents/matching.md)
  'company_map.match_started': {
    targetType: 'company_map_entry',
    details: z.strictObject({ run: Uuid }),
    description: 'A person started a match: the records of two sources are read with their rights and compared, to find which ones mean the same thing. What was read is `data.asked`, once for each question. Neither a record nor how many were found is here.',
    sample: { run: '01a2273d-97a2-7000-9e62-918f72541c9c' },
  },
  'company_map.match_kept': {
    targetType: 'company_map_entry',
    details: z.strictObject({ from: Uuid, to: Uuid }),
    description: 'A person wants the pairs of a match to be kept, which are the two keys of each pair, encrypted, and made again each night with their rights. `from` and `to`: the connections of the two sources.',
    sample: { from: '01a2273d-97a2-7000-9e62-918f72541c9d', to: '01a2273d-97a2-7000-9e62-918f72541c9e' },
  },
  'company_map.match_forgotten': {
    targetType: 'company_map_entry',
    details: z.strictObject({ person: Uuid.nullable(), why: z.enum(['person', 'no_right', 'entry']), answers: z.number().int().min(0).optional() }),
    description: 'The kept pairs of a match were deleted: a person switched it off, or (actor `system`) the one with whose rights they were found may not ask both sources any more (`no_right`), or the match does not count in the map any more (`entry`). `person`: that one. `answers`: so many answers of people about its pairs were deleted with them.',
    sample: { person: '01a2273d-97a2-7000-9e62-918f72541c9b', why: 'no_right' },
  },
  // ONE-4: doubtful pairs, decided by people
  'company_map.match_answered': {
    targetType: 'company_map_entry',
    details: z.strictObject({ answer: z.enum(['same', 'other']), id: Uuid, instead: Uuid.optional(), taught: z.number().min(0).max(1).optional() }),
    description: 'A person looked at two records of a match and said that they are one thing (`same`) or two (`other`). That holds in every later match. `instead`: the answer that it replaces. `taught`: with this answer it was worked out again from where on a pair is sure, and this is where. The keys of the two records are not here.',
    sample: { answer: 'same', id: '01a2273d-97a2-7000-9e62-918f72541ca1', taught: 0.94 },
  },
  'company_map.match_answer_back': {
    targetType: 'company_map_entry',
    details: z.strictObject({ answer: z.enum(['same', 'other']), id: Uuid, person: Uuid.nullable() }),
    description: 'A person took back what somebody had said about a pair: `answer` is what it said, `person` who had said it. From then on the program decides again, or asks.',
    sample: { answer: 'other', id: '01a2273d-97a2-7000-9e62-918f72541ca1', person: '01a2273d-97a2-7000-9e62-918f72541c9b' },
  },
  // PRV-2: how right the company map is (docs/cloud/company-map-quality.md)
  // USE-6: numbers that somebody watches. No value and no limit is ever here
  'company_map.watch_added': {
    targetType: 'company_map_entry',
    details: z.strictObject({ watch: Uuid, rule: z.enum(NUMBER_WATCH_IS), people: z.array(Uuid).max(20), rooms: z.array(Uuid).max(5) }),
    description: 'A person watches a number of the company map: it is asked by the clock with their rights, and they, other people, channels or tasks are told when it is not as it should be. `rule`: what that means, without the limit. `people`, `rooms`: who hears it besides them.',
    sample: { watch: '01a2273d-97a2-7000-9e62-918f72541c98', rule: 'under', people: ['01a2273d-97a2-7000-9e62-918f72541c99'], rooms: [] },
  },
  'company_map.watch_changed': {
    targetType: 'company_map_entry',
    details: z.strictObject({ watch: Uuid, fields: z.array(z.enum(['rule', 'days', 'leastRows', 'twice', 'quietDays', 'when', 'time', 'timeZone', 'me', 'people', 'rooms', 'paused', 'meaning'])).max(13), rule: z.enum(NUMBER_WATCH_IS), people: z.array(Uuid).max(20), rooms: z.array(Uuid).max(5) }),
    description: 'A person changed what they watch of a number, paused it or let it go on. `meaning`: the number means something else by now, and they looked at the limit. `people`, `rooms`: who hears it now.',
    sample: { watch: '01a2273d-97a2-7000-9e62-918f72541c98', fields: ['rule'], rule: 'under', people: [], rooms: [] },
  },
  'company_map.watch_removed': {
    targetType: 'company_map_entry',
    details: z.strictObject({ watch: Uuid, tasks: z.number().int().min(0) }),
    description: 'A person does not watch this number any more. `tasks`: how many starts of tasks had waited for it. Each of them is `workspace.task_trigger_removed`.',
    sample: { watch: '01a2273d-97a2-7000-9e62-918f72541c98', tasks: 1 },
  },
  'company_map.watch_told': {
    targetType: 'company_map_entry',
    details: z.strictObject({ watch: Uuid, person: Uuid, people: z.number().int().min(0), closed: z.number().int().min(0), rooms: z.number().int().min(0), tasks: z.number().int().min(0) }),
    description: 'A watched number was not as it should be, and that was told. `person`: with whose rights it was asked. `people`: how many heard its value, `closed`: how many heard only that it is so, because they may not ask for it. `rooms`: channels, `tasks`: tasks that wait for it. The questions are `data.asked`. No value is here.',
    sample: { watch: '01a2273d-97a2-7000-9e62-918f72541c98', person: '01a2273d-97a2-7000-9e62-918f72541c9b', people: 2, closed: 1, rooms: 0, tasks: 1 },
  },
  'company_map.watch_stopped': {
    targetType: 'company_map_entry',
    details: z.strictObject({ watch: Uuid, person: Uuid, why: z.enum(['no_right', 'not_there', 'meaning', 'own_rows']) }),
    description: 'A number is not watched until somebody lets it go on: whoever watches it may not ask for it now (`no_right`), it does not count in the map (`not_there`), it means something else than when its limit was set (`meaning`), or its value is another one for each person and others would hear it (`own_rows`). `person`: whose watch it is.',
    sample: { watch: '01a2273d-97a2-7000-9e62-918f72541c98', person: '01a2273d-97a2-7000-9e62-918f72541c9b', why: 'meaning' },
  },
  'company_map.question_added': {
    targetType: 'company_map_question',
    details: z.strictObject({ known: z.enum(['number', 'rows', 'none', 'page']), sources: z.array(z.string().max(64)).max(21) }),
    description: 'A person wrote down a question whose answer they know. `known`: of which kind the answer is, never the answer itself. `sources`: what an answer needs, and who sees the question follows from it.',
    sample: { known: 'number', sources: ['crm', 'erp'] },
  },
  'company_map.question_changed': {
    targetType: 'company_map_question',
    details: z.strictObject({ known: z.enum(['number', 'rows', 'none', 'page']), sources: z.array(z.string().max(64)).max(21) }),
    description: 'A person changed a question, its known answer or its sources. What it says now, as in `company_map.question_added`.',
    sample: { known: 'page', sources: ['erp'] },
  },
  'company_map.question_removed': {
    targetType: 'company_map_question',
    details: z.strictObject({}),
    description: 'A person took a question with its known answer away, and what was found with it.',
    sample: {},
  },
  'company_map.measure_started': {
    targetType: 'company_map_measure',
    details: z.strictObject({ model: z.string().max(200).nullable(), questions: z.number().int().min(0) }),
    description: 'A person had the questions with known answers asked again, with their rights and out of their money for AI, or the program did it for whoever approved something new (actor `system`). `model`: null when none is connected, and then what was counted before is counted again. Each question to a source is `data.asked`.',
    sample: { model: 'deepseek-flash', questions: 40 },
  },
  // DRF-5: "This is wrong" becomes a better map (docs/cloud/company-map-wrong-answers.md)
  'company_map.wrong_said': {
    targetType: 'company_map_wrong_answer',
    details: z.strictObject({ about: z.enum(MAP_WRONG_ABOUT), hasRight: z.boolean(), sources: z.array(z.string().max(64)).max(50) }),
    description: 'A person said that an answer about data is wrong. `about`: which kind of answer. `hasRight`: they wrote down the right number. Never what they wrote, the question or a number.',
    sample: { about: 'asked', hasRight: true, sources: ['crm'] },
  },
  'company_map.wrong_taken_back': {
    targetType: 'company_map_wrong_answer',
    details: z.strictObject({}),
    description: 'A person took back what they had said of an answer. What they wrote is deleted.',
    sample: {},
  },
  'company_map.wrong_proposed': {
    targetType: 'company_map_wrong_answer',
    details: z.strictObject({ entries: z.array(CompanyEntryName).min(1).max(3) }),
    description: 'A person put the change that the agent found beside its entries as a proposal (`company_map.drafts_put` with `wrong-answer` stands beside it). It counts when somebody approves it there.',
    sample: { entries: ['number/open-claims'] },
  },
  'company_map.wrong_refused': {
    targetType: 'company_map_wrong_answer',
    details: z.strictObject({ had: z.boolean() }),
    description: 'A person who may approve said no to an answer that somebody called wrong: the map stays as it is. `had`: the agent had found a change.',
    sample: { had: true },
  },
  // DRF-1: the agent that drafts the company map (docs/cloud/company-map-drafts.md)
  'company_map.draft_started': {
    targetType: 'company_map_draft',
    details: z.strictObject({ sources: z.array(SourceKey).max(8), documents: z.number().int().min(0).max(200), model: z.string().max(200).nullable(), most_usd: z.number().min(0) }),
    description: 'A person let the agent draft the company map over these sources, in their name: what it asks there is `data.asked`, once for each question, and what it writes is `company_map.drafts_put`. `documents`: files of Knowledge that it reads for them. `model` is null when only the programs draft. `most_usd`: where it stops.',
    sample: { sources: ['crm', 'erp'], documents: 2, model: 'deepseek-chat', most_usd: 10 },
  },
  'company_map.draft_stopped': {
    targetType: 'company_map_draft',
    details: z.strictObject({}),
    description: 'A person stopped the agent that drafts the company map. What it wrote before stays, as drafts.',
    sample: {},
  },
  'company_map.draft_answered': {
    targetType: 'company_map_draft',
    details: z.strictObject({ question: Uuid, answer: z.string().max(40) }),
    description: 'A person answered a question of the agent that drafts the company map. `answer`: the number of the answer that they chose, or `unknown`. The words of the question are with the draft.',
    sample: { question: '01a2273d-97a2-7000-9e62-918f72541c9c', answer: '1' },
  },
  'company_map.version_waits': {
    targetType: 'company_map_measure',
    details: z.strictObject({ version: Count, model: z.string().max(200).nullable(), worse: Count }),
    description: 'A new version of the company map, or the company map with a new model, was measured, and `worse` questions came out wrong that were right before. Answers go on coming out of what counted before, until somebody says yes.',
    sample: { version: 33, model: 'deepseek-flash', worse: 2 },
  },
  'company_map.version_let_count': {
    targetType: 'organization',
    details: z.strictObject({ version: Count, model: z.string().max(200).nullable(), worse: Count }),
    description: 'A person who may approve let a version of the company map count that was not measured to its end, or in which `worse` questions came out wrong that were right before. `model`: the one that was new, or null.',
    sample: { version: 33, model: null, worse: 2 },
  },
  // WIS-1: the code index of the platform (docs/cloud/code-index-on-the-platform.md). Builds after a push are no action of a person and are not here
  'code_index.scope_updated': {
    targetType: ORG,
    details: z.strictObject({ scope: z.enum(['all', 'picked']), begun: z.number().int().min(0), ended: z.number().int().min(0) }),
    description: 'An owner or admin said which repositories have a code index on the platform: every connected one (`all`), or only those that somebody adds (`picked`). `begun` and `ended`: how many get one by it, and how many lose theirs.',
    sample: { scope: 'picked', begun: 0, ended: 41 },
  },
  'code_index.build_requested': {
    targetType: 'repository',
    details: z.strictObject({ added: z.boolean() }),
    description: 'An owner or admin asked for the code index of a repository to be built now. `added`: it had none before.',
    sample: { added: false },
  },
  'code_index.removed': {
    targetType: 'repository',
    details: z.strictObject({ files: z.number().int().min(0) }),
    description: 'An owner or admin removed the code index of a repository from the platform: how many files of it were deleted. None is made again until somebody builds one.',
    sample: { files: 2 },
  },
  // WIS-3: the wiki of a repository (docs/cloud/repository-wiki.md). Ids, addresses of pages, numbers and names of fields; never the text of a page.
  'wiki.write_requested': {
    targetType: 'repository',
    details: z.strictObject({ run: Uuid, all: z.boolean(), automatic: z.boolean() }),
    description: 'The wiki of a repository is written: a person asked for it (`all`: every page anew), or it begins by itself because the repository was just connected (`automatic`, actor `system`).',
    sample: { run: '01a2273d-97a2-7000-9e62-918f72541c90', all: false, automatic: false },
  },
  'wiki.write_stopped': {
    targetType: 'repository',
    details: z.strictObject({ run: Uuid }),
    description: 'A person stopped the writing of the wiki of a repository. The pages that are there stay.',
    sample: { run: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'wiki.settings_updated': {
    targetType: 'repository',
    details: z.strictObject({ fields: z.array(z.enum(['isOn', 'pace', 'monthlyUsd', 'audience', 'language', 'leftOut', 'model'])).min(1).max(7) }),
    description: 'A person changed the settings of the wiki of a repository: which ones.',
    sample: { fields: ['pace', 'monthlyUsd'] },
  },
  'wiki.deleted': {
    targetType: 'repository',
    details: z.strictObject({}),
    description: 'A person deleted the wiki of a repository with all its pages, those that people wrote too.',
    sample: {},
  },
  'wiki.page_changed': {
    targetType: 'repository',
    details: z.strictObject({ page: z.string().max(120), parts: z.number().int().min(0) }),
    description: 'A person changed a page of the wiki of a repository: the address of the page, and how many of its parts are theirs now or are gone. Never the text.',
    sample: { page: 'start-and-test-it', parts: 1 },
  },
  'wiki.part_decided': {
    targetType: 'repository',
    details: z.strictObject({ page: z.string().max(120), part: Uuid, decision: z.enum(['right', 'take']) }),
    description: 'The code beside a part that a person wrote had changed, and somebody answered: it is still right (`right`), or the text of the agent takes its place (`take`).',
    sample: { page: 'start-and-test-it', part: '01a2273d-97a2-7000-9e62-918f72541c91', decision: 'right' },
  },
  'wiki.brought_into_repository': {
    targetType: 'repository',
    details: z.strictObject({ number: z.number().int().min(1), new: z.boolean(), files: z.number().int().min(0) }),
    description: 'A person asked for the wiki as Markdown files in the repository: the number of the pull request, whether it is a new one, and how many files changed in it.',
    sample: { number: 412, new: true, files: 25 },
  },
  'wiki.org_settings_updated': {
    targetType: ORG,
    details: z.strictObject({ automatic: z.boolean(), monthly_usd: z.number().min(0) }),
    description: 'An owner or admin said whether a repository that is connected gets its wiki by itself, and what all wikis of the organisation may cost in a month, in US dollars.',
    sample: { automatic: true, monthly_usd: 100 },
  },
  // Whether the organisation uses AI at all (docs/cloud/organisation-ai.md, "An organisation that uses no AI")
  'ai_use.updated': {
    targetType: ORG,
    details: z.strictObject({ uses_ai: z.boolean() }),
    description: 'An owner or admin said that the organisation uses no AI, or that it uses AI again (Settings > AI).',
    sample: { uses_ai: false },
  },
  // ACC-5: an owner turned Nexgile's own model on or off for the organisation (docs/adr/0018-hosted-default-model.md)
  'ai_hosted_model.updated': {
    targetType: ORG,
    details: z.strictObject({ enabled: z.boolean() }),
    description: "An owner turned Nexgile's own model for the Specs agent on or off for the organisation (Settings > AI).",
    sample: { enabled: false },
  },
  // SAG-04: cloud automations (docs/specs/automations.md). Ids, types, field names, states and codes; never the prompt,
  // instruction, body template, header values or the webhook URL.
  'automations.created': {
    targetType: 'automation',
    details: z.strictObject({
      project_id: Uuid,
      trigger: z.enum(AUTOMATION_TRIGGER_TYPES),
      triggers: z.array(z.enum(AUTOMATION_TRIGGER_TYPES)).min(2).max(AUTOMATION_LIMITS.triggers).optional(),
      action: z.enum(AUTOMATION_ACTION_TYPES),
      run_as_user_id: Uuid,
      enabled: z.boolean(),
      recommended_id: RecommendedEntryId.optional(),
      recommended_version: z.number().int().positive().optional(),
    }),
    description:
      'A person created an automation in a spec project: its trigger and action types and the person it runs as; with several triggers (AUTO-3), the type of each in order (`trigger` is the first); added from the Recommended catalogue (AUTO-2), the entry and its version.',
    sample: {
      project_id: '01a2273d-97a2-7000-9e62-918f72541c90',
      trigger: 'document_edited',
      triggers: ['document_edited', 'document_created'],
      action: 'agent_prompt',
      run_as_user_id: '01a2273d-97a2-7000-9e62-918f72541c91',
      enabled: false,
      recommended_id: 'requirements-and-design-in-step',
      recommended_version: 1,
    },
  },
  'automations.recommended_updated': {
    targetType: 'automation',
    details: z.strictObject({ project_id: Uuid, entry_id: RecommendedEntryId, from_version: z.number().int().positive(), to_version: z.number().int().positive() }),
    description:
      "A person updated an automation added from the Recommended catalogue (AUTO-2) to its entry's newer version: the action's instructions, skill and tools were replaced; the trigger, restrictions and run-as person stayed.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', entry_id: 'requirements-and-design-in-step', from_version: 1, to_version: 2 },
  },
  'automations.notes_changed': {
    targetType: 'automation',
    details: z.strictObject({
      project_id: Uuid,
      version: z.number().int().min(0),
      added: z.number().int().min(0),
      removed: z.number().int().min(0),
      no_room: z.number().int().positive().optional(),
      keeps: z.boolean().optional(),
      run_id: Uuid.optional(),
      restored_version: z.number().int().min(0).optional(),
    }),
    description:
      "An automation's notes changed (LRN-3): a run that ended well left some for the next one (actor `system`, `run_id`), or a person changed them, took a version back or turned them on or off (`keeps`). How many notes came and went and how many found no room, never their words.",
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', version: 4, added: 1, removed: 0, run_id: '01a2273d-97a2-7000-9e62-918f72541c94' },
  },
  'specs.skill_proposal.made': {
    targetType: 'skill_proposal',
    details: z.strictObject({
      project_id: Uuid,
      kind: z.enum(SKILL_PROPOSAL_KINDS),
      places: z.number().int().min(1),
      people: z.number().int().min(0),
      days: z.number().int().min(1),
      automation_id: Uuid,
      run_id: Uuid,
    }),
    description: 'A nightly run of **Improve our skills** proposed a change for a person to decide (LRN-4; actor `system`): its kind and how many places, people and days speak for it, never its words. No skill changed.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'change_skill', places: 8, people: 4, days: 6, automation_id: '01a2273d-97a2-7000-9e62-918f72541c92', run_id: '01a2273d-97a2-7000-9e62-918f72541c94' },
  },
  'specs.skill_proposal.rejected': {
    targetType: 'skill_proposal',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(SKILL_PROPOSAL_KINDS), with_reason: z.boolean() }),
    description: 'A person rejected a proposal of **Improve our skills** (LRN-4), and whether they gave a reason, never its words.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'change_skill', with_reason: true },
  },
  'specs.skill_proposal.accepted': {
    targetType: 'skill_proposal',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(SKILL_PROPOSAL_KINDS), made_id: Uuid.nullable() }),
    description: 'A person accepted a proposal of **Improve our skills** (LRN-5), and the skill or automation that this made. The change itself has rows of its own.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'change_skill', made_id: null },
  },
  'specs.skill_proposal.taken_back': {
    targetType: 'skill_proposal',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(SKILL_PROPOSAL_KINDS) }),
    description: 'A person took back in one press what an accepted proposal of **Improve our skills** had changed (LRN-5).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'change_skill' },
  },
  'specs.skill_proposal.recommended': {
    targetType: 'skill_proposal',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(SKILL_PROPOSAL_KINDS), recommend: z.boolean() }),
    description: 'A person who may not accept a proposal of **Improve our skills** recommended it, or took that back (LRN-5).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'change_skill', recommend: true },
  },
  'specs.skill_proposal.sent': {
    targetType: 'skill_proposal',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(SKILL_PROPOSAL_KINDS) }),
    description: 'A person told the one whom a proposed automation is for about it (LRN-5): only they can set it up.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'new_automation' },
  },
  'specs.skill_proposal.tried': {
    targetType: 'skill_proposal',
    details: z.strictObject({ project_id: Uuid, kind: z.enum(SKILL_PROPOSAL_KINDS), questions: z.number().int().min(1).max(SKILL_TRY_LIMITS.questions), max_cost_usd: z.number().min(0) }),
    description: 'A person tried a proposal of **Improve our skills** on questions that people asked before (LRN-5): how many, and what it may cost. Never a question or an answer.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', kind: 'change_skill', questions: 5, max_cost_usd: 2 },
  },
  'automations.updated': {
    targetType: 'automation',
    details: z.strictObject({ project_id: Uuid, fields: z.array(z.enum(AUTOMATION_EDIT_FIELDS)).min(1).max(AUTOMATION_EDIT_FIELDS.length), awaiting_take_over: z.boolean() }),
    description:
      'A person changed an automation: the names of the fields that changed, and whether a new run-as person or wider restrictions now wait for Take over (never the prompt, body template, headers or URL).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', fields: ['name', 'restrictions'], awaiting_take_over: true },
  },
  'automations.deleted': {
    targetType: 'automation',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A person deleted an automation; its run history went with it.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'automations.enabled': {
    targetType: 'automation',
    details: z.strictObject({ project_id: Uuid, was_paused: z.enum(AUTOMATION_PAUSED_REASONS).nullable() }),
    description: 'A person turned an automation on (which also ends an automatic pause, named here).',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', was_paused: null },
  },
  'automations.disabled': {
    targetType: 'automation',
    details: z.strictObject({ project_id: Uuid }),
    description: 'A person turned an automation off: its triggers start no runs until it is turned on.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'automations.paused_itself': {
    targetType: 'automation',
    details: z.strictObject({ project_id: Uuid, reason: z.enum(AUTOMATION_PAUSED_REASONS) }),
    description: 'An automation was paused without a person (actor `system`): the person it runs as lost access or left, or five runs in a row failed or were refused.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', reason: 'failing' },
  },
  'automations.run_requested': {
    targetType: 'automation_run',
    details: z.strictObject({
      project_id: Uuid,
      automation_id: Uuid,
      status: z.enum(AUTOMATION_RUN_STATUSES),
      skipped_reason: z.enum(AUTOMATION_SKIP_REASONS).nullable(),
      test: z.literal(true).optional(),
      trigger: z.enum(AUTOMATION_TRIGGER_TYPES).optional(),
      trigger_index: z.number().int().min(0).max(AUTOMATION_LIMITS.triggers - 1).optional(),
      first_run: z.literal(true).optional(),
    }),
    description:
      'A person pressed Run now on an automation: the run it made, queued or skipped with its reason. A Test (AUTO-3) adds `test`, and the type and position of the trigger it ran as (the record it ran on is not named). The first run a person started when they added a Recommended automation (SYNC-1.2) adds `first_run`.',
    sample: {
      project_id: '01a2273d-97a2-7000-9e62-918f72541c90',
      automation_id: '01a2273d-97a2-7000-9e62-918f72541c92',
      status: 'queued',
      skipped_reason: null,
      test: true,
      trigger: 'document_edited',
      trigger_index: 0,
    },
  },
  'automations.run_as_requested': {
    targetType: 'automation',
    details: z.strictObject({ project_id: Uuid, requested_user_id: Uuid, reason: z.enum(['new_person', 'wider_restrictions']) }),
    description:
      'A person asked a member to run an automation as themselves, or the run-as person to agree to wider restrictions; nothing changes until that member presses Take over.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', requested_user_id: '01a2273d-97a2-7000-9e62-918f72541c93', reason: 'new_person' },
  },
  'automations.run_as_accepted': {
    targetType: 'automation',
    details: z.strictObject({ project_id: Uuid, previous_user_id: Uuid.nullable() }),
    description: 'A member pressed Take over: the automation now runs as them, with the restrictions they agreed to.',
    sample: { project_id: '01a2273d-97a2-7000-9e62-918f72541c90', previous_user_id: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'automations.paused': {
    targetType: ORG,
    details: z.strictObject({ canceled_runs: Count }),
    description: "An owner or admin pressed Pause all automations: new runs are skipped and the runs still going were canceled.",
    sample: { canceled_runs: 2 },
  },
  'automations.resumed': {
    targetType: ORG,
    details: z.strictObject({}),
    description: "An owner or admin pressed Resume: the organisation's automations run again on their next trigger.",
    sample: {},
  },
  'automations.ticket_writing_changed': {
    targetType: ORG,
    details: z.strictObject({ status: z.boolean(), questions: z.boolean(), report: z.boolean() }),
    description: 'DOR-7: an owner or admin changed what an agent writes into the ticket that it works on: the comment that changes while it works, its questions, and its report at the end.',
    sample: { status: true, questions: true, report: true },
  },
  'automations.run_finished': {
    targetType: 'automation_run',
    details: z.strictObject({
      automationId: Uuid,
      runId: Uuid,
      status: z.enum(AUTOMATION_FINAL_RUN_STATUSES),
      skippedReason: z.enum(AUTOMATION_SKIP_REASONS).nullable(),
      errorCode: Code.nullable(),
      costUsd: z.number().min(0).max(1_000_000).nullable(),
    }),
    description: 'An automation run ended (actor `system`): succeeded, failed with its error code, skipped with its reason, or canceled; and what it cost.',
    sample: { automationId: '01a2273d-97a2-7000-9e62-918f72541c92', runId: '01a2273d-97a2-7000-9e62-918f72541c94', status: 'skipped', skippedReason: 'daily_limit', errorCode: null, costUsd: null },
  },
  'automations.call_approved': {
    targetType: 'automation_run',
    details: z.strictObject({ automationId: Uuid, callId: Uuid, tool: Code, code: Code }),
    description:
      "AUTO-1.2: a person approved a tool call an automation's agent run kept for approval; it ran as the run-as person and answered `code` (`ok`, or the tool's refusal). Never the call's arguments.",
    sample: { automationId: '01a2273d-97a2-7000-9e62-918f72541c92', callId: '01a2273d-97a2-7000-9e62-918f72541c95', tool: 'suggest_spec_change', code: 'ok' },
  },
  'automations.call_rejected': {
    targetType: 'automation_run',
    details: z.strictObject({ automationId: Uuid, callId: Uuid, tool: Code }),
    description: "AUTO-1.2: a person rejected a tool call an automation's agent run kept for approval; it was not made. Never the call's arguments or the person's note.",
    sample: { automationId: '01a2273d-97a2-7000-9e62-918f72541c92', callId: '01a2273d-97a2-7000-9e62-918f72541c95', tool: 'comment_on_document' },
  },

  // SAG-03: the organisation Skills Library (ids, versions, hashes, counts and settings; never a file, its text or a
  // skill's description). The target is the skill; the settings' target is the organisation.
  'skills.version_published': {
    targetType: 'library_skill',
    details: z.strictObject({
      version: Count,
      sha256: LibrarySha256,
      fileCount: Count,
      sizeBytes: Bytes,
      review: z.enum(['pending', 'approved']),
      source: z.enum(LIBRARY_PUBLISH_SOURCES),
      from: z.enum(LIBRARY_PUBLISHED_FROM_KINDS),
      workspaceId: Uuid.nullable(),
      highFindings: Count,
      target: z.enum(LIBRARY_SKILL_TARGETS).optional(),
    }),
    description: "A new version of a Skills Library skill was published from the desktop or a cloud workspace: pending review, or approved at once when the organisation does not require review. `from: nexgile` is a skill Nexgile ships, published by the system (`skills.seed_builtin`) into a new organisation, approved and For everyone (CAG-2). `from: specs_project` with `target: specs_agent` is a spec project's skill shared for the Specs agent (SSK-4); older rows have no `target` (coding agents).",
    sample: { version: 2, sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', fileCount: 3, sizeBytes: 6_144, review: 'pending', source: 'project', from: 'cloud_workspace', workspaceId: '01a2273d-97a2-7000-9e62-918f72541c90', highFindings: 0 },
  },
  'skills.version_approved': {
    targetType: 'library_skill',
    details: z.strictObject({ version: Count, sha256: LibrarySha256, selfReview: z.boolean(), reactivated: z.boolean() }),
    description: 'An Admin approved a pending version, which desktop apps and runners then load; `selfReview` when the only Admin or Owner approved their own version, `reactivated` when it made a deprecated skill active again.',
    sample: { version: 2, sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', selfReview: false, reactivated: false },
  },
  'skills.version_rejected': {
    targetType: 'library_skill',
    details: z.strictObject({ version: Count, sha256: LibrarySha256 }),
    description: 'An Admin rejected a pending version (the `skills.retention` job deletes it 30 days later).',
    sample: { version: 2, sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08' },
  },
  'skills.deprecated': {
    targetType: 'library_skill',
    details: z.strictObject({ approvedVersion: Count.nullable() }),
    description: 'An Admin deprecated a skill: desktop apps and runners stop loading it at their next sync (running workspaces are told at once); its versions stay.',
    sample: { approvedVersion: 1 },
  },
  'skills.for_everyone_changed': {
    targetType: 'library_skill',
    details: z.strictObject({ from: z.boolean(), to: z.boolean() }),
    description: 'An Admin turned For everyone on or off for a skill (on: every desktop app and cloud workspace of the organisation loads it).',
    sample: { from: false, to: true },
  },
  'skills.settings_changed': {
    targetType: 'organization',
    details: z.strictObject({ from: LibrarySettingsDetails, to: LibrarySettingsDetails }),
    description: 'The Skills Library settings changed: whether Admins approve new skills and versions, and the scan level (loosening either needs an Owner who signed in within 10 minutes).',
    sample: { from: { reviewRequired: true, scanLevel: 'block-high' }, to: { reviewRequired: false, scanLevel: 'block-high' } },
  },
  'skills.installed': {
    targetType: 'library_skill',
    details: z.strictObject({ scope: z.enum(['workspace', 'person']), workspaceId: Uuid.nullable() }),
    description: "A skill was installed in a cloud workspace, or for the actor's own desktop apps (`person`).",
    sample: { scope: 'workspace', workspaceId: '01a2273d-97a2-7000-9e62-918f72541c90' },
  },
  'skills.uninstalled': {
    targetType: 'library_skill',
    details: z.strictObject({ scope: z.enum(['workspace', 'person']), workspaceId: Uuid.nullable() }),
    description: "A skill was uninstalled from a cloud workspace, or from the actor's own desktop apps (`person`).",
    sample: { scope: 'person', workspaceId: null },
  },

  // STU-2: Studio's projects (ids, numbers of versions and counts; never a title, a path or a text of the package).
  'studio.project.created': {
    targetType: 'studio_project',
    details: z.strictObject({ files: Count, sizeBytes: Bytes, copiedFrom: z.strictObject({ projectId: Uuid, version: Count }).optional(), access: z.literal('people').optional(), unitId: Uuid.optional() }),
    description: 'A person made a project in Studio, empty, with the files of its first version, or as a copy of a version of another project (`copiedFrom`). `access`: only its maker sees it at first. `unitId`: the unit of the organisation that it belongs to.',
    sample: { files: 12, sizeBytes: 48_211, copiedFrom: { projectId: '0192f0c1-1111-7000-8000-000000000001', version: 7 } },
  },
  'studio.project.described': {
    targetType: 'studio_project',
    details: z.strictObject({ changed: z.array(z.enum(['title', 'description'])).max(2) }),
    description: "A person changed a project's title or its description.",
    sample: { changed: ['title'] },
  },
  'studio.project.deleted': {
    targetType: 'studio_project',
    details: z.strictObject({ version: Count }),
    description: 'A person deleted a project. It can be brought back for 30 days, then `studio.projects.purge` deletes it with all its versions.',
    sample: { version: 7 },
  },
  'studio.project.brought_back': {
    targetType: 'studio_project',
    details: z.strictObject({ version: Count }),
    description: 'A person brought a deleted project back.',
    sample: { version: 7 },
  },
  'studio.version.saved': {
    targetType: 'studio_project',
    details: z.strictObject({ version: Count, basedOn: Count, joined: z.boolean(), madeBy: z.enum(STUDIO_MADE_BY), changedFiles: Count, writtenBy: z.array(Uuid).max(STUDIO_WRITERS_MAX).optional(), moreWriters: Count.optional() }),
    description: "A new version of a project's package was saved: on which version it was based, whether it was joined with what others had saved since, and who wrote it (a person, the assistant for them, the customer's Git, or nobody: `review` when a person only approved an entry of the map). `writtenBy`: everybody else whose words came in with it, such as whoever wrote an entry of the map before it was approved; `moreWriters`: how many of them the row does not name.",
    sample: { version: 8, basedOn: 6, joined: true, madeBy: 'review', changedFiles: 1, writtenBy: ['01934f5e-7a1b-7c3d-8e9f-00000000000c'] },
  },
  'studio.version.restored': {
    targetType: 'studio_project',
    details: z.strictObject({ version: Count, restoredFrom: Count, changedFiles: Count }),
    description: 'A person took the files of an old version again, as a new version.',
    sample: { version: 9, restoredFrom: 5, changedFiles: 3 },
  },
  'studio.version.downloaded': {
    targetType: 'studio_project',
    details: z.strictObject({ version: Count, as: z.enum(STUDIO_FILE_KINDS), files: Count, sizeBytes: Count }),
    description: 'A person saved a version of a project as one file on their own machine: which version, in which form, how many files are in it and how large it is. From there nobody knows where it goes.',
    sample: { version: 9, as: 'zip', files: 14, sizeBytes: 21845 },
  },
  'studio.versions.put_together': {
    targetType: 'studio_project',
    details: z.strictObject({ versions: Count, left: Count, freedBytes: Count }),
    description: 'A project was full, so before the next change was saved, versions from the middle of old sittings were put into the next version that stays: how many, how many versions are left, and how many bytes that freed. One row for all of them.',
    sample: { versions: 500, left: 4500, freedBytes: 1048576 },
  },

  // ORG-1: who sees a project and what they may do in it (ids and rights; never a title or a name).
  'studio.access.set': {
    targetType: 'studio_project',
    details: z.strictObject({ access: z.enum(STUDIO_PROJECT_ACCESS), was: z.enum(STUDIO_PROJECT_ACCESS), reason: WhyRight }),
    description: 'A person who manages a project said who sees it: everybody in the organisation (`everyone`), or only the people and groups that it names (`people`). `reason` is there when somebody wrote one.',
    sample: { access: 'people', was: 'everyone' },
  },
  'studio.access.given': {
    targetType: 'studio_project',
    details: z.strictObject({ kind: z.enum(STUDIO_ACCESS_KINDS), whoId: Uuid, may: z.enum(STUDIO_PROJECT_RIGHTS), was: z.enum(STUDIO_PROJECT_RIGHTS).nullable(), reason: WhyRight }),
    description: "A person, a group of the organisation or a group of the company's directory got a right on a project, or another one than before (`was`). It never gives more than the role in the organisation does. `reason` is there when somebody wrote one.",
    sample: { kind: 'group', whoId: '0192f0c1-1111-7000-8000-000000000003', may: 'change', was: null },
  },
  'studio.access.taken_away': {
    targetType: 'studio_project',
    details: z.strictObject({ kind: z.enum(STUDIO_ACCESS_KINDS), whoId: Uuid, was: z.enum(STUDIO_PROJECT_RIGHTS), reason: WhyRight }),
    description: 'A person took the right on a project away from a person or a group. `reason` is there when somebody wrote one.',
    sample: { kind: 'person', whoId: '0192f0c1-1111-7000-8000-000000000004', was: 'look' },
  },
  'studio.access.let_in': {
    targetType: 'studio_project',
    details: z.strictObject({ may: z.enum(STUDIO_PROJECT_RIGHTS), was: z.enum(STUDIO_PROJECT_RIGHTS).nullable(), reason: z.string().max(STUDIO_ACCESS_LIMITS.reason) }),
    description: 'An owner or admin gave themselves a right on a project that only some people see, and said why. The project shows it, and whoever manages it was told.',
    sample: { may: 'look', was: null, reason: 'Whoever managed it has left the company.' },
  },
  'studio.access.new_projects': {
    targetType: 'organization',
    details: z.strictObject({ access: z.enum(STUDIO_PROJECT_ACCESS), was: z.enum(STUDIO_PROJECT_ACCESS) }),
    description: 'An owner or admin said whether everybody sees a new project, or its maker alone at first (`people`). The projects that are there stay as they are.',
    sample: { access: 'people', was: 'everyone' },
  },
  // ORG-4: what is locked in a project. The path of a file, and the reason; never what is in it, nor the words of whoever asks.
  'studio.lock.set': {
    targetType: 'studio_project',
    details: z.strictObject({ lockId: Uuid, part: z.enum(STUDIO_LOCK_PARTS), path: z.string().max(200).optional(), version: Count, until: IsoTime.nullable(), reason: z.string().max(STUDIO_LOCK_LIMITS.reason) }),
    description: 'A person locked a project of Studio, a folder or a file in it (`path`), and said why. From then on nobody changes it, whichever way: `version` was the newest one. `until`: when it ends by itself.',
    sample: { lockId: '0192f0c1-1111-7000-8000-000000000005', part: 'file', path: 'rules/limits.yaml', version: 12, until: '2027-01-08T17:00:00.000Z', reason: 'The audit of December looks at this version.' },
  },
  'studio.lock.asked': {
    targetType: 'studio_project',
    details: z.strictObject({ lockId: Uuid }),
    description: 'A person who may change the project asked that it is unlocked. Whoever locked it was told.',
    sample: { lockId: '0192f0c1-1111-7000-8000-000000000005' },
  },
  'studio.lock.ended': {
    targetType: 'studio_project',
    details: z.strictObject({ lockId: Uuid, part: z.enum(STUDIO_LOCK_PARTS), path: z.string().max(200).optional(), asked: Count }),
    description: 'A person unlocked a project of Studio, or a part of it. `asked`: how many had asked for that. A lock that ends by itself has no row: the row that set it says when.',
    sample: { lockId: '0192f0c1-1111-7000-8000-000000000005', part: 'file', path: 'rules/limits.yaml', asked: 1 },
  },
  // BLD-8: the branches of a project (ids and numbers of versions; never the name of one). The target is always the project of the main branch.
  'studio.branch.made': {
    targetType: 'studio_project',
    details: z.strictObject({ branchId: Uuid, from: Uuid, version: Count }),
    description: 'A person made a branch of a project of Studio from a version of another one (`from`, `version`). It has the id of a project of its own (`branchId`), and what happens in it is recorded with that id.',
    sample: { branchId: '0192f0c1-1111-7000-8000-000000000007', from: '0192f0c1-1111-7000-8000-000000000001', version: 12 },
  },
  'studio.branch.renamed': {
    targetType: 'studio_project',
    details: z.strictObject({ branchId: Uuid }),
    description: 'A person gave a branch of a project another name.',
    sample: { branchId: '0192f0c1-1111-7000-8000-000000000007' },
  },
  'studio.branch.rules_changed': {
    targetType: 'studio_project',
    details: z.strictObject({ branchId: Uuid, protected: z.boolean(), mayRelease: z.boolean() }),
    description: 'A person who manages a project said whether only those who may release it change a branch (`protected`), and whether a release for the real work can come from that branch (`mayRelease`).',
    sample: { branchId: '0192f0c1-1111-7000-8000-000000000007', protected: true, mayRelease: false },
  },
  'studio.branch.deleted': {
    targetType: 'studio_project',
    details: z.strictObject({ branchId: Uuid, version: Count, ahead: Count }),
    description: 'A person deleted a branch of a project. `ahead`: how many of its versions the main one did not have. It can be brought back for 30 days, then `studio.projects.purge` deletes it with all its versions.',
    sample: { branchId: '0192f0c1-1111-7000-8000-000000000007', version: 9, ahead: 3 },
  },
  'studio.branch.brought_back': {
    targetType: 'studio_project',
    details: z.strictObject({ branchId: Uuid, version: Count }),
    description: 'A person brought a deleted branch of a project back.',
    sample: { branchId: '0192f0c1-1111-7000-8000-000000000007', version: 9 },
  },
  // BLD-9: the ways of an organisation from development to live, which one a project goes, and which places of a project are values of a step (ids and numbers, never a name or a value).
  'studio.way.made': {
    targetType: 'org',
    details: z.strictObject({ wayId: Uuid, steps: Count, isDefault: z.boolean() }),
    description: 'An Owner or Admin made a way: which steps an agent goes from development to live, and what each step asks for. `isDefault`: every project goes it that has chosen no other.',
    sample: { wayId: '0192f0c1-1111-7000-8000-000000000011', steps: 3, isDefault: true },
  },
  'studio.way.changed': {
    targetType: 'org',
    details: z.strictObject({ wayId: Uuid, steps: Count, isDefault: z.boolean(), projects: Count }),
    description: 'An Owner or Admin changed a way. `projects`: how many projects went it then.',
    sample: { wayId: '0192f0c1-1111-7000-8000-000000000011', steps: 3, isDefault: true, projects: 12 },
  },
  'studio.way.deleted': {
    targetType: 'org',
    details: z.strictObject({ wayId: Uuid, projects: Count }),
    description: 'An Owner or Admin deleted a way. Its projects (`projects`) go the default way again, or none.',
    sample: { wayId: '0192f0c1-1111-7000-8000-000000000011', projects: 12 },
  },
  'studio.way.chosen': {
    targetType: 'studio_project',
    details: z.strictObject({ choice: z.enum(['default', 'own', 'none']), wayId: Uuid.nullable() }),
    description: 'An Owner or Admin said which way a project goes: the default one of the organisation, another one (`wayId`), or none.',
    sample: { choice: 'own', wayId: '0192f0c1-1111-7000-8000-000000000011' },
  },
  'studio.step_value.added': {
    targetType: 'studio_project',
    details: z.strictObject({ valueId: Uuid, isFile: z.boolean() }),
    description: 'A person said that a place in the files of a project is a value of the step: it stays as it is there when something is brought in. `isFile`: the whole file.',
    sample: { valueId: '0192f0c1-1111-7000-8000-000000000012', isFile: false },
  },
  'studio.step_value.removed': {
    targetType: 'studio_project',
    details: z.strictObject({ valueId: Uuid }),
    description: 'A person said that a place is no value of the step any more: what is brought in changes it as every other place.',
    sample: { valueId: '0192f0c1-1111-7000-8000-000000000012' },
  },
  // BLD-9: what was brought from one branch of a project into another (ids and numbers; never a name of a branch or what somebody wrote). The target is the project of the main branch.
  'studio.promotion.asked': {
    targetType: 'studio_project',
    details: z.strictObject({ promotionId: Uuid, from: Uuid, version: Count, into: Uuid, decided: Count }),
    description: 'A person asked for a branch of a project (`from`, up to `version`) to be brought into another one (`into`), which only those change who may release the project. `decided`: about how many places that both branches changed they decided.',
    sample: { promotionId: '0192f0c1-1111-7000-8000-000000000009', from: '0192f0c1-1111-7000-8000-000000000007', version: 14, into: '0192f0c1-1111-7000-8000-000000000001', decided: 1 },
  },
  'studio.promotion.answered': {
    targetType: 'studio_project',
    details: z.strictObject({ promotionId: Uuid, said: z.enum(['yes', 'no']) }),
    description: 'A person who may release a project said yes or no to what waits for one of its branches.',
    sample: { promotionId: '0192f0c1-1111-7000-8000-000000000009', said: 'yes' },
  },
  'studio.promotion.renewed': {
    targetType: 'studio_project',
    details: z.strictObject({ promotionId: Uuid, version: Count, decided: Count }),
    description: 'What waits for a branch is about a newer version now, or about other decisions. Every answer that it had is gone.',
    sample: { promotionId: '0192f0c1-1111-7000-8000-000000000009', version: 15, decided: 2 },
  },
  'studio.promotion.done': {
    targetType: 'studio_project',
    details: z.strictObject({ promotionId: Uuid, from: Uuid, version: Count, into: Uuid, newVersion: Count, changedFiles: Count, approvals: Count, cases: Count }),
    description: 'A branch of a project (`from`, up to `version`) was brought into another one (`into`), which has it since its version `newVersion`. `approvals`: entries of the business map that people had approved with the same words; `cases`: cases of test sets that came along.',
    sample: { promotionId: '0192f0c1-1111-7000-8000-000000000009', from: '0192f0c1-1111-7000-8000-000000000007', version: 14, into: '0192f0c1-1111-7000-8000-000000000001', newVersion: 23, changedFiles: 4, approvals: 1, cases: 46 },
  },
  'studio.promotion.merged': {
    targetType: 'studio_project',
    details: z.strictObject({ promotionId: Uuid, into: Uuid, number: Count, way: z.enum(['merge', 'squash', 'rebase', 'rebase_merge', 'fast_forward', 'queue']), state: z.enum(['merged', 'asked']) }),
    description: 'A person merged the pull request with which one branch of a project comes into another one (`into`), from Studio and with their own account at the Git host. `asked`: the host still worked on it.',
    sample: { promotionId: '0192f0c1-1111-7000-8000-000000000009', into: '0192f0c1-1111-7000-8000-000000000001', number: 14, way: 'merge', state: 'merged' },
  },
  'studio.promotion.ended': {
    targetType: 'studio_project',
    details: z.strictObject({ promotionId: Uuid, state: z.enum(['withdrawn', 'closed']) }),
    description: 'What waited for a branch does not come: a person took it back (`withdrawn`), or its pull request was closed at the host without merging it (`closed`).',
    sample: { promotionId: '0192f0c1-1111-7000-8000-000000000009', state: 'withdrawn' },
  },
  'studio.promotion.undone': {
    targetType: 'studio_project',
    details: z.strictObject({ promotionId: Uuid, into: Uuid, newVersion: Count, changedFiles: Count, decided: Count, approvals: Count }),
    description: 'A person brought back what had come into a branch of a project (`into`), as its new version `newVersion`. What others changed since then stayed.',
    sample: { promotionId: '0192f0c1-1111-7000-8000-000000000009', into: '0192f0c1-1111-7000-8000-000000000001', newVersion: 24, changedFiles: 4, decided: 0, approvals: 1 },
  },
  'studio.project.placed': {
    targetType: 'studio_project',
    details: z.strictObject({ from: Uuid.nullable(), to: Uuid.nullable() }),
    description: 'A person put a project of Studio into a unit of the organisation, or gave it to the whole organisation (null).',
    sample: { from: null, to: '0192f0c1-1111-7000-8000-000000000006' },
  },
  'studio.runtime.placed': {
    targetType: 'studio_runtime',
    details: z.strictObject({ from: Uuid.nullable(), to: Uuid.nullable() }),
    description: 'A person put a connected Runtime into a unit of the organisation, or gave it to the whole organisation (null).',
    sample: { from: null, to: '0192f0c1-1111-7000-8000-000000000006' },
  },
  'studio.text.placed': {
    targetType: 'studio_text',
    details: z.strictObject({ from: Uuid.nullable(), to: Uuid.nullable() }),
    description: 'A person put a shared text into a unit of the organisation, or gave it to the whole organisation (null).',
    sample: { from: null, to: '0192f0c1-1111-7000-8000-000000000006' },
  },
  'studio.store.placed': {
    targetType: 'studio_store_entry',
    details: z.strictObject({ from: Uuid.nullable(), to: Uuid.nullable() }),
    description: 'A person put an entry of the app store into a unit of the organisation, or gave it to the whole organisation (null).',
    sample: { from: null, to: '0192f0c1-1111-7000-8000-000000000006' },
  },
  'studio.unit.created': {
    targetType: 'org_unit',
    details: z.strictObject({ parentId: Uuid.nullable() }),
    description: 'A person made a unit in the organisation, at the top or under another one (`parentId`).',
    sample: { parentId: null },
  },
  'studio.unit.renamed': {
    targetType: 'org_unit',
    details: z.strictObject({}),
    description: 'A person gave a unit another name.',
    sample: {},
  },
  'studio.unit.moved': {
    targetType: 'org_unit',
    details: z.strictObject({ from: Uuid.nullable(), to: Uuid.nullable() }),
    description: 'A person put a unit with everything in it and below it under another one. Null: the top.',
    sample: { from: null, to: '0192f0c1-1111-7000-8000-000000000006' },
  },
  'studio.unit.closed': {
    targetType: 'org_unit',
    details: z.strictObject({ to: Uuid.nullable(), projects: Count, runtimes: Count, texts: Count, storeEntries: Count, deleted: Count }),
    description: 'A person closed a unit. What belonged to it belongs to the unit above from then on (`to`), or to the whole organisation (null): so many projects, Runtimes, shared texts and entries of the app store. `deleted`: so many of its projects they deleted with it.',
    sample: { to: null, projects: 12, runtimes: 2, texts: 4, storeEntries: 1, deleted: 0 },
  },
  'studio.unit.given': {
    targetType: 'org_unit',
    details: z.strictObject({ kind: z.enum(STUDIO_ACCESS_KINDS), whoId: Uuid, may: z.enum(STUDIO_UNIT_RIGHTS), was: z.enum(STUDIO_UNIT_RIGHTS).nullable(), reason: WhyRight }),
    description: 'A person or a group got a right in a unit and in all units below it, or another one than before (`was`). `reason` is there when somebody wrote one.',
    sample: { kind: 'person', whoId: '0192f0c1-1111-7000-8000-000000000007', may: 'people', was: null },
  },
  'studio.unit.taken_away': {
    targetType: 'org_unit',
    details: z.strictObject({ kind: z.enum(STUDIO_ACCESS_KINDS), whoId: Uuid, was: z.enum(STUDIO_UNIT_RIGHTS), reason: WhyRight }),
    description: 'A person or a group was taken out of a unit. `reason` is there when somebody wrote one.',
    sample: { kind: 'group', whoId: '0192f0c1-1111-7000-8000-000000000008', was: 'change' },
  },
  'studio.unit.rules_written': {
    targetType: 'org_unit',
    details: z.strictObject({ layer: z.enum(STUDIO_UNIT_RULE_LAYERS), number: Count, ...WrittenRules }),
    description: 'A person wrote what holds in a unit and below it. `given`: as somebody who looks after the unit above it, `own`: as somebody who looks after the unit itself. `changed` names the rules, and the set of rules with this number has them. `budgetWas` and `budget`: US dollars for a month before and after, `null` for none, when that was changed. `limits`: the limits over several Runtimes that were changed, each with its amount before and after, and what was given on top until when. `reason`: why, when the person said it.',
    sample: { layer: 'given', number: 3, changed: ['monthUsd', 'connections'], budgetWas: '50', budget: '80', reason: 'The help desk works on Saturdays from January.' },
  },
  'studio.company.rules_written': {
    targetType: 'organization',
    details: z.strictObject({ number: Count, ...WrittenRules }),
    description: 'An owner or admin wrote what holds for the agents of the whole organisation and in all of its units. `changed` names the rules, and the set of rules with this number has them. `budgetWas`, `budget`, `limits` and `reason` as for a unit.',
    sample: { number: 2, changed: ['limits'], limits: [{ per: 'any_24_hours', what: 'tokens', was: '2000000', now: '1000000', atEnd: 'wait' }] },
  },
  'studio.group.created': {
    targetType: 'org_group',
    details: z.strictObject({}),
    description: 'An owner or admin made a group of people in the organisation.',
    sample: {},
  },
  'studio.group.changed': {
    targetType: 'org_group',
    details: z.strictObject({ changed: z.array(z.enum(['name', 'description'])).max(2) }),
    description: 'An owner or admin changed the name or the description of a group.',
    sample: { changed: ['name'] },
  },
  'studio.group.deleted': {
    targetType: 'org_group',
    details: z.strictObject({ people: Count, projects: Count, units: Count.optional(), roles: Count.optional(), ruleSets: Count.optional(), chats: Count.optional(), reason: WhyRight }),
    description: 'An owner or admin deleted a group. Its people lost what they had through it: the right on `projects` projects, and, where there was any, the one in `units` units, `roles` own roles, the stricter rules of `ruleSets` sets of rules and `chats` shared chats. Each budget that went with it has an entry of its own (`budgets.group_deleted`). `reason` is there when somebody wrote one.',
    sample: { people: 14, projects: 2, roles: 1, ruleSets: 1 },
  },
  'studio.group.person_added': {
    targetType: 'org_group',
    details: z.strictObject({ userId: Uuid, reason: WhyRight }),
    description: 'An owner or admin put a person into a group. `reason` is there when somebody wrote one.',
    sample: { userId: '0192f0c1-1111-7000-8000-000000000004' },
  },
  'studio.group.person_removed': {
    targetType: 'org_group',
    details: z.strictObject({ userId: Uuid, reason: WhyRight }),
    description: 'An owner or admin took a person out of a group. `reason` is there when somebody wrote one.',
    sample: { userId: '0192f0c1-1111-7000-8000-000000000004' },
  },

  // STU-11: a project's folder in a repository (never its name, the folder's or a file's).
  'studio.git.connected': {
    targetType: 'studio_project',
    details: z.strictObject({ repositoryId: Uuid, mode: z.enum(STUDIO_GIT_MODES), history: z.boolean(), again: z.boolean() }),
    description: "A person connected a project with a folder of the organisation's repository, or changed the place or the way (`again`): from then on each version is a commit there, at once (`branch`) or with a pull request, and a push that changes the folder is a new version.",
    sample: { repositoryId: '01934f5e-7a1b-7c3d-8e9f-00000000000b', mode: 'branch', history: false, again: false },
  },
  'studio.git.repository_made': {
    targetType: 'studio_project',
    details: z.strictObject({ repositoryId: Uuid, provider: z.enum(STUDIO_GIT_MAKERS), private: z.boolean(), wasThere: z.boolean() }),
    description: "A person had a repository made for a project at a Git host, with the right of the organisation's connection. `wasThere`: an empty one with this name was there already, and was taken.",
    sample: { repositoryId: '01934f5e-7a1b-7c3d-8e9f-00000000000b', provider: 'github', private: true, wasThere: false },
  },
  'studio.git.disconnected': {
    targetType: 'studio_project',
    details: z.strictObject({ repositoryId: Uuid }),
    description: 'A person disconnected a project from its repository. The files stay in both.',
    sample: { repositoryId: '01934f5e-7a1b-7c3d-8e9f-00000000000b' },
  },
  'studio.git.decided': {
    targetType: 'studio_project',
    details: z.strictObject({ problem: z.enum(STUDIO_GIT_PROBLEMS), take: z.enum(['studio', 'git']), version: Count, files: Count }),
    description: "A person decided whose files a project and its folder have from now on, where the two did not go together (`problem`): Studio's or Git's; `files` counts those for which it is the other way round.",
    sample: { problem: 'both_changed', take: 'studio', version: 12, files: 0 },
  },

  // ONT-6: decisions about the business map of a project. The entry is its kind and its id, and the digest is that of the content the person saw.
  'studio.entry.approved': {
    targetType: 'studio_project',
    details: z.strictObject({ entry: MapEntryName, digest: MapDigest, version: Count.nullable(), people: Count, needed: Count, together: Count }),
    description: 'A person approved an entry of the business map, exactly in the words that they saw. `people` of `needed` have approved it now; `version` is the version of the project that holds the approval, or null while somebody else still has to approve it. `together`: how many entries this person approved with the same click.',
    sample: { entry: 'rule/refund-limit', digest: SAMPLE_MAP_DIGEST, version: 12, people: 1, needed: 1, together: 1 },
  },
  'studio.entry.rejected': {
    targetType: 'studio_project',
    details: z.strictObject({ entry: MapEntryName, digest: MapDigest.nullable(), version: Count.nullable(), back: z.boolean() }),
    description: 'A person rejected an entry of the business map: it is out, or (`back`) it says again what was approved before.',
    sample: { entry: 'link/order-buyer', digest: SAMPLE_MAP_DIGEST, version: null, back: false },
  },
  'studio.entry.changed': {
    targetType: 'studio_project',
    details: MapEntryChanged,
    description: 'A person changed an entry of the business map during its review, or took what a machine had found for it.',
    sample: { entry: 'rule/refund-limit', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST.replace('9f', '1b'), version: 13 },
  },
  'studio.entry.given': {
    targetType: 'studio_project',
    details: MapEntryChanged,
    description: 'A person gave an entry of the business map to another owner, who has to approve it again.',
    sample: { entry: 'rule/refund-limit', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST.replace('9f', '1b'), version: 13 },
  },
  'studio.entry.proposal_turned_down': {
    targetType: 'studio_project',
    details: MapEntryChanged,
    description: 'A person turned down what a machine had found for an entry that a person changed or approved.',
    sample: { entry: 'object/invoice', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST, version: null },
  },
  'studio.entry.brought_back': {
    targetType: 'studio_project',
    details: MapEntryChanged,
    description: 'A person brought an entry back that was out. It is a draft again.',
    sample: { entry: 'object/invoice', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST, version: null },
  },
  'studio.entry.stopped': {
    targetType: 'studio_project',
    details: MapEntryChanged,
    description: 'A person took an approval back because the entry is not right any more.',
    sample: { entry: 'rule/refund-limit', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST, version: 14 },
  },
  'studio.map.approved_fast': {
    targetType: 'studio_project',
    details: z.strictObject({ count: Count, seconds: Count }),
    description: 'A person approved very many entries of the business map in a very short time. The map shows it to whoever may approve.',
    sample: { count: 50, seconds: 120 },
  },
  'studio.map.drafts_put': {
    targetType: 'studio_project',
    details: z.strictObject({ from: z.string().max(64).regex(/^[a-z0-9][a-z0-9-]*$/), added: Count, updated: Count, proposed: Count, unchanged: Count, stayRemoved: Count }),
    description: 'A person put drafts of a program into the business map: how many are new, changed, waiting beside what a person wrote, as before, or still out because somebody took them out.',
    sample: { from: 'from-sql', added: 31, updated: 2, proposed: 1, unchanged: 204, stayRemoved: 3 },
  },
  // TOL-3: ids and counts, and never a text
  'studio.tool_texts.started': {
    targetType: 'studio_project',
    details: z.strictObject({ round: Uuid, chatId: Uuid, does: z.enum(['propose', 'measure']), calls: Count }),
    description: 'A person asked a model for better texts for the tools out of a service, or had it measured whether an agent chooses better with them. The answer has a row of its own, with its cost.',
    sample: { round: '01934f5e-7a1b-7c3d-8e9f-000000001101', chatId: '01934f5e-7a1b-7c3d-8e9f-000000001001', does: 'propose', calls: 19 },
  },
  'studio.tool_texts.left': {
    targetType: 'studio_project',
    details: z.strictObject({ round: Uuid, calls: Count }),
    description: 'A person left proposed texts, so that they are not taken over with the others.',
    sample: { round: '01934f5e-7a1b-7c3d-8e9f-000000001101', calls: 1 },
  },
  'studio.tool_texts.opened': {
    targetType: 'studio_project',
    details: z.strictObject({ round: Uuid, calls: Count }),
    description: 'A person opened proposed texts again that somebody had left.',
    sample: { round: '01934f5e-7a1b-7c3d-8e9f-000000001101', calls: 1 },
  },
  'studio.map.service_file_read': {
    targetType: 'studio_project',
    details: z.strictObject({ host: z.string().max(253), bytes: Count }),
    description: 'A person had the file of a service read at an address of the internet, to choose operations for the business map. The row names the host and never the address.',
    sample: { host: 'api.ledgerly.test', bytes: 48_213 },
  },
  'studio.map.checks_put': {
    targetType: 'studio_project',
    details: z.strictObject({ from: z.string().max(64).regex(/^[a-z0-9][a-z0-9-]*$/), passed: Count, failed: Count, notKnown: Count, leftOut: Count }),
    description: 'A person put the results of automatic checks beside the entries of the business map: how many entries passed, failed or could not be checked, and for how many the result was not taken.',
    sample: { from: 'map-check', passed: 212, failed: 6, notKnown: 11, leftOut: 2 },
  },
  'studio.map.settings_changed': {
    targetType: 'studio_project',
    details: z.strictObject({ peopleForFinal: z.strictObject({ from: Count, to: Count }) }),
    description: 'A person changed how many people have to approve an action that cannot be taken back.',
    sample: { peopleForFinal: { from: 2, to: 1 } },
  },

  // EVL-4: sets of settled cases that a project tests with. A case is its id alone: no row holds a word of one, and least of all of a locked one.
  'studio.tests.set_created': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, tests: TestedName, ownerId: Uuid }),
    description: 'A person made a set of settled cases for a rule, an agent or a workflow of the project, or a set of whole runs out of a saved file.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', tests: 'rule/refund-limit', ownerId: '01a2273d-97a2-7000-9e62-918f72541c98' },
  },
  'studio.tests.set_changed': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, changed: z.array(z.enum(['title', 'ownerId', 'allWithRelease'])).min(1), ownerId: Uuid.nullable(), allWithRelease: z.boolean().optional() }),
    description: 'A person gave a set of settled cases another title or another owner, or said whether all its cases run with a release. `ownerId`: who owns it now. `allWithRelease`: true when the open cases run too, and not only the locked ones.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', changed: ['ownerId'], ownerId: '01a2273d-97a2-7000-9e62-918f72541c98' },
  },
  'studio.tests.set_deleted': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, cases: Count }),
    description: 'A person deleted a set of settled cases with all its cases.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', cases: 212 },
  },
  'studio.tests.cases_kept': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, added: Count, known: Count, open: Count, unusable: Count, leftOut: Count }),
    description: 'A person put settled cases from a file into a set, after they saw a sample without personal data. `open`: somebody has to say who was right. `unusable`: rows of the file that give no case. `leftOut`: cases that the person did not want.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', added: 212, known: 3, open: 9, unusable: 4, leftOut: 1 },
  },
  'studio.tests.case_decided': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, caseId: z.string().max(16).regex(/^[0-9a-f]{16}$/), who: z.enum([...STUDIO_WHO_WAS_RIGHT, 'wrong', 'nobody']), because: z.enum(STUDIO_CASE_BECAUSE).nullable(), locked: z.boolean() }),
    description: 'A person said who was right in a settled case: a person of then, the rule, nobody of the two (`other`), that the end of a real run was not right and somebody says later what would have been (`wrong`), or that the case is left out (`nobody`). `because`: why it was a question, or null when the person changed an answer.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', caseId: '3f9a1c0be2d47a65', who: 'rule', because: 'rule_differs', locked: false },
  },
  'studio.tests.locked': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, cases: Count, locked: z.boolean(), all: Count }),
    description: 'A person locked settled cases, so that whoever improves the agent sees only how many pass, or opened locked ones. `all`: how many of the set are locked now.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', cases: 60, locked: true, all: 60 },
  },
  'studio.tests.locked_read': {
    targetType: 'studio_project',
    details: z.strictObject({ cases: Count }),
    description: 'A person took all locked cases of a project as tests, alone or with the real runs that go with the tests of a release.',
    sample: { cases: 60 },
  },
  // EVA-6: sets out of many real runs, and sets as files. No row holds a word of a case
  'studio.tests.set_came': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, runtimeId: Uuid, cases: Count, toLookAt: Count }),
    description: 'A Runtime sent a set of tests out of real runs, to which two of its people agreed. `toLookAt`: cases of which nobody has said yet whether their end was right, or what would have been.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', runtimeId: '01a2273d-97a2-7000-9e62-918f72541c98', cases: 240, toLookAt: 38 },
  },
  'studio.tests.set_asked': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, as: z.enum(STUDIO_SET_PARTS), cases: Count }),
    description: 'A person proposed to take the decided cases of a set out of real runs into the project: as rows of the set, or as files of the package.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', as: 'rows', cases: 202 },
  },
  'studio.tests.set_ask_taken_back': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid }),
    description: 'A person took such a proposal back before somebody accepted or declined it.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97' },
  },
  'studio.tests.set_accepted': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, as: z.enum(STUDIO_SET_PARTS), cases: Count, version: Count.nullable(), askedBy: Uuid.nullable() }),
    description: 'A person accepted such a proposal: its cases are tests of the project now. `version`: the version of the project with the files, or null when they are rows. `askedBy`: who proposed it.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', as: 'files', cases: 202, version: 13, askedBy: '01a2273d-97a2-7000-9e62-918f72541c99' },
  },
  'studio.tests.set_declined': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, askedBy: Uuid.nullable() }),
    description: 'A person declined such a proposal. The cases stay in their set.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', askedBy: '01a2273d-97a2-7000-9e62-918f72541c99' },
  },
  'studio.tests.set_saved': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, as: z.enum(['csv', 'lines']), cases: Count, locked: Count }),
    description: 'A person saved a test set as a file. `locked`: how many of its cases are locked; only whoever may read them gets them.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', as: 'csv', cases: 240, locked: 60 },
  },
  'studio.tests.set_taken_in': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, added: Count, changed: Count, marks: Count, notUsed: Count }),
    description: 'A person took a saved test set in. `marks`: cases in which the file said what is right, and which count as decided by this person. `notUsed`: rows of the file that could not be used.',
    sample: { setId: '01a2273d-97a2-7000-9e62-918f72541c97', added: 0, changed: 38, marks: 38, notUsed: 2 },
  },
  // QUA-3: tests out of real cases. No row holds a word of one, its title included
  'studio.case_test.came': {
    targetType: 'studio_project',
    details: z.strictObject({ proposalId: Uuid, runtimeId: Uuid, version: z.string().max(200) }),
    description: 'A Runtime proposed a test out of a real case, to which two of its people agreed. `version`: the release with which the case ran.',
    sample: { proposalId: '01a2273d-97a2-7000-9e62-918f72541c97', runtimeId: '01a2273d-97a2-7000-9e62-918f72541c98', version: '1.4.0' },
  },
  'studio.case_test.taken': {
    targetType: 'studio_project',
    details: z.strictObject({ proposalId: Uuid, version: Count }),
    description: 'A person took a test out of a real case over into the project. `version`: the version of the project that has it.',
    sample: { proposalId: '01a2273d-97a2-7000-9e62-918f72541c97', version: 13 },
  },
  'studio.case_test.declined': {
    targetType: 'studio_project',
    details: z.strictObject({ proposalId: Uuid }),
    description: 'A person declined a test out of a real case. It can still be taken over.',
    sample: { proposalId: '01a2273d-97a2-7000-9e62-918f72541c97' },
  },
  // QUA-5: changes out of real work. No row holds a word of one
  'studio.improvement.taken': {
    targetType: 'studio_project',
    details: z.strictObject({ changeId: Uuid, version: Count, verdict: z.enum(['better', 'worse', 'same', 'unknown']), branchId: Uuid.optional() }),
    description: 'A person took a change over that a Runtime had written or tried after real work. `version`: the version of the project that has it, or of its branch `branchId` when it went into another one. `verdict`: what the tries said (`worse`: a test that passed did not any more).',
    sample: { changeId: '01a2273d-97a2-7000-9e62-918f72541c97', version: 13, verdict: 'better' },
  },
  'studio.improvement.refused': {
    targetType: 'studio_project',
    details: z.strictObject({ changeId: Uuid }),
    description: 'A person said no to a change after real work, and why. It is not proposed again.',
    sample: { changeId: '01a2273d-97a2-7000-9e62-918f72541c97' },
  },
  'studio.improvement.allowed': {
    targetType: 'studio_project',
    details: z.strictObject({ decisionId: Uuid }),
    description: 'A person took a no to a change after real work back, so the same may be proposed again.',
    sample: { decisionId: '01a2273d-97a2-7000-9e62-918f72541c97' },
  },
  // EVA-7: no row holds what a finding is called or why somebody says that it does not matter
  'studio.finding.state_set': {
    targetType: 'studio_project',
    details: z.strictObject({ findingId: Uuid, state: z.enum(['seen', 'working', 'repaired', 'dismissed']), was: z.enum(['new', 'back', 'seen', 'working', 'repaired', 'dismissed']) }),
    description: 'Somebody said how it stands with a mistake that an agent makes again and again: they have seen it, they are at it, it is repaired, or it does not matter.',
    sample: { findingId: '01a2273d-97a2-7000-9e62-918f72541c97', state: 'dismissed', was: 'seen' },
  },
  'studio.watch.set': {
    targetType: 'studio_project',
    details: z.strictObject({
      runtimeId: Uuid, area: z.string().max(100), agent: z.string().max(100), isOn: z.boolean(), every: z.enum(['hour', 'day', 'week']).nullable(), afterLow: Count.nullable(), monthUsd: z.string().max(20).optional(),
      limitId: Uuid.optional(), proposeFrom: z.enum(['critical', 'high', 'medium', 'low']).nullable(),
    }),
    description: 'Somebody set how often the real work of an agent is looked at by itself, how much that may cost in a month in US dollars, and from which severity on a change is made and tried for what is found. `limitId` instead of `monthUsd`: it is paid out of a limit that several agents share.',
    sample: { runtimeId: '01a2273d-97a2-7000-9e62-918f72541c97', area: 'finance', agent: 'refunds', isOn: true, every: 'day', afterLow: 20, monthUsd: '20', proposeFrom: 'high' },
  },
  // EVA-8: no row holds a note, an address or a secret
  'studio.finding.given': {
    targetType: 'studio_project',
    details: z.strictObject({ findingId: Uuid, to: Uuid.nullable(), until: z.string().max(10).regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), hasNote: z.boolean() }),
    description: 'Somebody said who looks after a mistake that an agent makes again and again and by which day it should be done, or wrote a note about it. `to`: null for nobody.',
    sample: { findingId: '01a2273d-97a2-7000-9e62-918f72541c97', to: '01a2273d-97a2-7000-9e62-918f72541c98', until: '2027-01-29', hasNote: true },
  },
  'studio.findings.looks_set': {
    targetType: 'organization',
    details: z.strictObject({
      limitId: Uuid, agents: Count, left: Count, isOn: z.boolean(), every: z.enum(['hour', 'day', 'week']).nullable(), afterLow: Count.nullable(), proposeFrom: z.enum(['critical', 'high', 'medium', 'low']).nullable(), monthUsd: z.string().max(20),
    }),
    description: 'Somebody set for many agents at once how often their real work is looked at, with one limit of money for all of them. `agents`: for how many it holds, `left`: how many of the chosen ones could not be set. Each agent for which something changed has its own row `studio.watch.set`.',
    sample: { limitId: '01a2273d-97a2-7000-9e62-918f72541c97', agents: 14, left: 1, isOn: true, every: 'day', afterLow: 20, proposeFrom: 'high', monthUsd: '200' },
  },
  'studio.findings.told_fixed': {
    targetType: 'organization',
    details: z.strictObject({ fixed: z.array(z.string().max(20).regex(/^(?:critical|back|given|digest):(?:in_app|email)$/)).max(8) }),
    description: 'Somebody fixed which messages about findings go to whom they are for, whatever each of them has chosen. `fixed`: all that hold now.',
    sample: { fixed: ['critical:in_app', 'critical:email'] },
  },
  'studio.findings.exported': {
    targetType: 'organization',
    details: z.strictObject({ what: z.enum(['report', 'audit']), lines: Count }),
    description: 'Somebody took a file with the report about findings, or with the findings of all projects without a word of any of them.',
    sample: { what: 'audit', lines: 214 },
  },
  'studio.finding_chat.added': {
    targetType: 'studio_finding_chat',
    details: z.strictObject(FINDING_CHAT),
    description: 'Somebody added a chat, or an address of the organisation, that hears of findings. `host`: the host of its address; the address itself is a secret.',
    sample: { kind: 'teams', title: 'Finance agents', host: 'example.webhook.office.com', tells: ['critical', 'digest'], isOn: true },
  },
  'studio.finding_chat.changed': {
    targetType: 'studio_finding_chat',
    details: z.strictObject(FINDING_CHAT),
    description: 'Somebody changed a chat that hears of findings: its name, its address, of what it hears, or turned it on or off. The details say what holds now.',
    sample: { kind: 'teams', title: 'Finance agents', host: 'example.webhook.office.com', tells: ['critical'], isOn: false },
  },
  'studio.finding_chat.deleted': {
    targetType: 'studio_finding_chat',
    details: z.strictObject(FINDING_CHAT),
    description: 'Somebody deleted a chat that heard of findings.',
    sample: { kind: 'webhook', title: 'Service desk', host: 'desk.example.com', tells: ['critical', 'back', 'digest'], isOn: true },
  },
  // STU-8: releases. No row holds what somebody wrote, a file or a key: a key is its public id alone.
  'studio.release.asked': {
    targetType: 'studio_project',
    details: z.strictObject({ releaseId: Uuid, version: ReleaseNumber, projectVersion: Count, digest: ReleaseDigest, forTests: z.boolean(), againOf: Uuid.optional() }),
    description: 'A person asked for a release of the newest version of a project, or for one more signature of a published one (`againOf`) with the report of newer tests. `digest`: the digest of its files. `forTests`: without a second person and without a test report, for areas that a Runtime marks as test.',
    sample: { releaseId: '01a2273d-97a2-7000-9e62-918f72541c97', version: '1.4.0', projectVersion: 12, digest: SAMPLE_RELEASE_DIGEST, forTests: false },
  },
  'studio.release.approved': {
    targetType: 'studio_project',
    details: z.strictObject({ releaseId: Uuid, version: ReleaseNumber, digest: ReleaseDigest, reportId: Uuid, unknownWriters: Count }),
    description: 'A second person, who changed nothing since the last release, approved a release. `reportId`: the test report that they saw. `unknownWriters`: versions whose author nobody knows, and of which the person said that they wrote none.',
    sample: { releaseId: '01a2273d-97a2-7000-9e62-918f72541c97', version: '1.4.0', digest: SAMPLE_RELEASE_DIGEST, reportId: '01a2273d-97a2-7000-9e62-918f72541c98', unknownWriters: 0 },
  },
  'studio.release.refused': {
    targetType: 'studio_project',
    details: z.strictObject({ releaseId: Uuid, version: ReleaseNumber, digest: ReleaseDigest, wasApproved: z.boolean() }),
    description: 'A person with the right to release refused one. `wasApproved`: somebody had approved it, and it was not signed yet.',
    sample: { releaseId: '01a2273d-97a2-7000-9e62-918f72541c97', version: '1.4.0', digest: SAMPLE_RELEASE_DIGEST, wasApproved: false },
  },
  'studio.release.withdrawn': {
    targetType: 'studio_project',
    details: z.strictObject({ releaseId: Uuid, version: ReleaseNumber, because: z.enum(['person', 'newer_request', 'taken_back']) }),
    description: 'A request for a release ended: a person withdrew it, somebody asked for a newer version, or the release that it would sign again was taken back.',
    sample: { releaseId: '01a2273d-97a2-7000-9e62-918f72541c97', version: '1.4.0', because: 'person' },
  },
  'studio.release.published': {
    targetType: 'studio_project',
    details: z.strictObject({ releaseId: Uuid, version: ReleaseNumber, digest: ReleaseDigest, fileDigest: ReleaseDigest, fingerprint: ReleaseDigest, forTests: z.boolean(), againOf: Uuid.optional(), companyMap: IsoTime.optional() }),
    description: 'A person signed a release and published it: the connected Runtimes hear of it, and its file can be taken. `companyMap`: the version of the company map with which it was made, by its moment, when it has entries of it. `againOf`: the published release with the same files whose place this signature takes. `fingerprint`: the SHA-256 of the public key, which stands beside the signature.',
    sample: { releaseId: '01a2273d-97a2-7000-9e62-918f72541c97', version: '1.4.0', digest: SAMPLE_RELEASE_DIGEST, fileDigest: SAMPLE_RELEASE_DIGEST, fingerprint: SAMPLE_RELEASE_DIGEST, forTests: false },
  },
  'studio.release.taken_back': {
    targetType: 'studio_project',
    details: z.strictObject({ releaseId: Uuid, version: ReleaseNumber, digest: ReleaseDigest }),
    description: 'A person took back a published release: connected Runtimes start nothing new with it.',
    sample: { releaseId: '01a2273d-97a2-7000-9e62-918f72541c97', version: '1.4.0', digest: SAMPLE_RELEASE_DIGEST },
  },
  'studio.test_report.added': {
    targetType: 'studio_project',
    details: z.strictObject({ reportId: Uuid, projectVersion: Count, digest: ReleaseDigest, source: z.enum(STUDIO_REPORT_SOURCES), result: z.enum(['passed', 'failed', 'passed_with_exception']) }),
    description: 'A test report about the newest version of a project was added: a file by a person (`file`), or the answer of a connected Runtime that ran the tests (`runtime`).',
    sample: { reportId: '01a2273d-97a2-7000-9e62-918f72541c98', projectVersion: 12, digest: SAMPLE_RELEASE_DIGEST, source: 'file', result: 'passed' },
  },
  'studio.test_reports.exported': {
    targetType: 'studio_project',
    details: z.strictObject({ reports: Count, format: z.enum(STUDIO_TREND_FORMATS) }),
    description: 'A person, or a program with their API token, saved the numbers of all test reports of a project as a file. `reports`: how many are in it.',
    sample: { reports: 12, format: 'csv' },
  },
  'studio.test_report.exception_given': {
    targetType: 'studio_project',
    details: z.strictObject({ reportId: Uuid, insteadOf: Uuid, rule: z.enum(STUDIO_TEST_RULES), until: z.iso.date() }),
    description: 'A person with the right to release allowed that the tests broke a rule, until a day. `insteadOf`: the report without the exception. The reason stands in the report.',
    sample: { reportId: '01a2273d-97a2-7000-9e62-918f72541c99', insteadOf: '01a2273d-97a2-7000-9e62-918f72541c98', rule: 'cost', until: '2027-03-31' },
  },
  'studio.rules.saved': {
    targetType: 'organization',
    details: z.strictObject({ number: Count, revision: Count, backTo: Count.nullable() }),
    description: 'A person began a version of the content rules of the organisation, or changed it. It holds nowhere before somebody else approves it. `revision`: which change of it. `backTo`: the older version with whose content it began.',
    sample: { number: 9, revision: 2, backTo: null },
  },
  'studio.rules.discarded': {
    targetType: 'organization',
    details: z.strictObject({ number: Count, revision: Count }),
    description: 'A person threw a version of the content rules away that was not finished. Its number is free again.',
    sample: { number: 9, revision: 2 },
  },
  'studio.rules.asked': {
    targetType: 'organization',
    details: z.strictObject({ number: Count, revision: Count }),
    description: 'A person asked for the approval of a version of the content rules.',
    sample: { number: 9, revision: 2 },
  },
  'studio.rules.withdrawn': {
    targetType: 'organization',
    details: z.strictObject({ number: Count, revision: Count, wasApproved: z.boolean() }),
    description: 'A person took the request for an approval of content rules back, to change them. `wasApproved`: somebody had approved the version, and it was not signed yet.',
    sample: { number: 9, revision: 2, wasApproved: false },
  },
  'studio.rules.approved': {
    targetType: 'organization',
    details: z.strictObject({ number: Count, revision: Count, ofOneUnknown: z.boolean(), examples: Count.optional(), examplesBroken: Count.optional(), examplesNotRun: Count.optional() }),
    description: 'A second person, who wrote nothing in it, approved a version of the content rules. `ofOneUnknown`: somebody whose account is deleted wrote in it. `examples`: so many examples had to stay right, of which so many were broken or could not be tried. Why it was approved all the same stands with the version. Absent before examples were there.',
    sample: { number: 9, revision: 2, ofOneUnknown: false, examples: 42, examplesBroken: 1, examplesNotRun: 0 },
  },
  'studio.rules.examples_changed': {
    targetType: 'organization',
    details: z.strictObject({ added: Count, changed: Count, deleted: Count, of: Count, beginning: z.string().max(40).nullable() }),
    description: 'A person changed the examples that must stay right when somebody changes the content rules. `of`: so many there are now. `beginning`: the ready beginning with which they came. Their texts stand in no row.',
    sample: { added: 20, changed: 0, deleted: 0, of: 62, beginning: 'bank' },
  },
  'studio.rules.refused': {
    targetType: 'organization',
    details: z.strictObject({ number: Count, revision: Count, wasApproved: z.boolean() }),
    description: 'A person with the right to approve refused a version of the content rules. `wasApproved`: somebody had approved it, and it was not signed yet.',
    sample: { number: 9, revision: 2, wasApproved: false },
  },
  'studio.rules.signed': {
    targetType: 'organization',
    details: z.strictObject({ number: Count, digest: ReleaseDigest, fingerprint: ReleaseDigest }),
    description: 'A version of the content rules was signed: every connected Runtime hears of it, and its file can be taken. `digest`: the SHA-256 of what was signed. `fingerprint`: the SHA-256 of the public key.',
    sample: { number: 9, digest: SAMPLE_RELEASE_DIGEST, fingerprint: SAMPLE_RELEASE_DIGEST },
  },
  'studio.rules.report_saved': {
    targetType: 'organization',
    details: z.strictObject({ sets: z.array(z.string().max(40)).max(20), from: z.iso.date(), to: z.iso.date(), format: z.enum(['pdf', 'csv', 'zip', 'json']), number: Count }),
    description: 'A person, or a program with their token, saved the report about the ready sets of rules for a time, for an auditor. `number`: the version of the content rules that held at its end. `zip`: with the numbers of every day.',
    sample: { sets: ['soc2', 'pci-dss'], from: '2026-11-01', to: '2026-11-30', format: 'zip', number: 9 },
  },
  // GRD-3: the papers that an assessor asks for. The reason for a state stands in no row.
  'studio.rules.state_given': {
    targetType: 'organization',
    details: z.strictObject({ set: z.string().max(40), point: z.string().max(40), state: z.enum(RULE_CONTROL_STATES), evidence: z.enum(RULE_EVIDENCE_GRADES).nullable(), before: z.enum(RULE_CONTROL_STATES).nullable() }),
    description: 'A person said how it stands with a control of a standard, for an assessor. `evidence`: how good the proof is. `before`: the state until then, null when nobody had said one.',
    sample: { set: 'ism', point: 'ISM-0393', state: 'effective', evidence: 'good', before: null },
  },
  'studio.try_file.added': {
    targetType: 'studio_project',
    details: z.strictObject({ fileId: Uuid, sizeBytes: Count }),
    description: 'A person added a file with which the drafts of a project are tried. It goes by itself after 30 days. Its name stands in no row.',
    sample: { fileId: '01934f5e-7a1b-7c3d-8e9f-000000000f01', sizeBytes: 48_213 },
  },
  'studio.try_file.deleted': {
    targetType: 'studio_project',
    details: z.strictObject({ fileId: Uuid }),
    description: 'A person deleted a file with which the drafts of a project are tried. One that goes by itself after its 30 days has no entry of this kind.',
    sample: { fileId: '01934f5e-7a1b-7c3d-8e9f-000000000f01' },
  },
  'studio.rules.paper_added': {
    targetType: 'organization',
    details: z.strictObject({ set: z.string().max(40), file: Uuid, bytes: Count, digest: z.string().max(64).regex(/^[0-9a-f]{64}$/), points: Count }),
    description: 'A person added a file for an assessor. `digest`: the SHA-256 of its bytes, as it stands in the archive. Its name stands in no row.',
    sample: { set: 'irap', file: '01934f5e-7a1b-7c3d-8e9f-000000000f01', bytes: 48_213, digest: 'a'.repeat(64), points: 1 },
  },
  'studio.rules.paper_changed': {
    targetType: 'organization',
    details: z.strictObject({ set: z.string().max(40), file: Uuid, points: Count, before: Count }),
    description: 'A person said which points a file for an assessor shows: so many now, and so many before.',
    sample: { set: 'irap', file: '01934f5e-7a1b-7c3d-8e9f-000000000f01', points: 12, before: 1 },
  },
  'studio.rules.paper_deleted': {
    targetType: 'organization',
    details: z.strictObject({ set: z.string().max(40), file: Uuid, digest: z.string().max(64).regex(/^[0-9a-f]{64}$/) }),
    description: 'A person deleted a file for an assessor.',
    sample: { set: 'irap', file: '01934f5e-7a1b-7c3d-8e9f-000000000f01', digest: 'a'.repeat(64) },
  },
  'studio.rules.papers_saved': {
    targetType: 'organization',
    details: z.strictObject({ set: z.string().max(40), file: Uuid.nullable(), files: Count, states: Count }),
    description: 'A person, or a program with their token, saved the papers for an assessor: one file, or everything as an archive (`file` is null) with so many files and so many states of controls.',
    sample: { set: 'irap', file: null, files: 41, states: 96 },
  },
  'studio.signing.key_set': {
    targetType: 'organization',
    details: z.strictObject({ fingerprint: ReleaseDigest, heldBy: z.enum(STUDIO_KEY_HOLDERS), instead: ReleaseDigest.nullable() }),
    description: 'A person gave the organisation a key that signs its releases: one that Studio made and keeps (`studio`), or the public part of one that stays with the customer (`customer`). `instead`: the key that it replaced. Both are the SHA-256 of the public key.',
    sample: { fingerprint: SAMPLE_RELEASE_DIGEST, heldBy: 'studio', instead: null },
  },
  'studio.signing.changed': {
    targetType: 'organization',
    details: z.strictObject({ reportDays: z.strictObject({ from: Count.nullable(), to: Count.nullable() }) }),
    description: 'A person changed for how many days a test report counts for a release in this organisation. Null: what the report itself says decides.',
    sample: { reportDays: { from: null, to: 30 } },
  },
  // RDY-1: the new parts of Studio in the organisation. The reason is a line for this log, as whoever turned the part wrote it.
  'studio.part.turned': {
    targetType: 'organization',
    details: z.strictObject({ part: z.enum(STUDIO_GAPS_GROUPS), isOn: z.boolean(), reason: z.string().max(STUDIO_PART_LIMITS.reason) }),
    description: 'An owner or admin turned a new part of Studio on or off for the organisation, and why. Nothing that was made with it is deleted when it goes off.',
    sample: { part: 'cnx', isOn: true, reason: 'The service desk connects its ticket system.' },
  },
  'studio.part.asked': {
    targetType: 'organization',
    details: z.strictObject({ part: z.enum(STUDIO_GAPS_GROUPS) }),
    description: 'An owner or admin asked Nexgile to open a new part of Studio for the organisation. What they want to do with it stands with the request.',
    sample: { part: 'hst' },
  },
  'studio.part.opened': {
    targetType: 'organization',
    details: z.strictObject({ part: z.enum(STUDIO_GAPS_GROUPS), isOpen: z.boolean(), reason: z.string().max(200) }),
    description: 'Nexgile opened a new part of Studio for this organisation, so that its owners and admins can turn it on, or closed it again. What is opened for everybody at once has no row here.',
    sample: { part: 'hst', isOpen: true, reason: 'Asked for on 30 December.' },
  },
  // STU-12: the Runtimes in the customers' networks that are connected with Studio (never a name, a code or a key).
  'studio.runtime.created': {
    targetType: 'studio_runtime',
    details: z.strictObject({}),
    description: 'A person made a place for a Runtime in Studio, and got the one-time code that pairs the program in their network with it.',
    sample: {},
  },
  'studio.runtime.renamed': {
    targetType: 'studio_runtime',
    details: z.strictObject({}),
    description: 'A person gave a connected Runtime another name.',
    sample: {},
  },
  'studio.runtime.code_made': {
    targetType: 'studio_runtime',
    details: z.strictObject({ again: z.boolean() }),
    description: 'A person made another one-time code for a Runtime (`again`: one is connected already, and the program that uses the code takes its place).',
    sample: { again: true },
  },
  'studio.runtime.paired': {
    targetType: 'studio_runtime',
    details: z.strictObject({ version: z.string().max(60), again: z.boolean() }),
    description: 'The Runtime in the customer\'s network used the code and gave its public key. From then on its signed requests are heard (`again`: it took the place of another one).',
    sample: { version: '1.0.0', again: false },
  },
  'studio.runtime.key_taken_back': {
    targetType: 'studio_runtime',
    details: z.strictObject({ paired: z.boolean() }),
    description: 'A person took the key of a Runtime back: nothing that it signs is heard any more. It goes on working in its network (`paired`: a Runtime was connected; otherwise only its unused code went).',
    sample: { paired: true },
  },
  'studio.runtime.deleted': {
    targetType: 'studio_runtime',
    details: z.strictObject({ paired: z.boolean() }),
    description: 'A person removed a Runtime from Studio, with the numbers that it had told and its orders.',
    sample: { paired: false },
  },
  'studio.trial.asked': {
    targetType: 'studio_trial',
    details: z.strictObject({ runtimeId: Uuid, days: Count }),
    description: 'A person asked for a trial: a Runtime that Nexgile runs for made-up data, for so many days (HST-1).',
    sample: { runtimeId: '01a2273d-97a2-7000-9e62-918f72541c90', days: 14 },
  },
  'studio.trial.woken': {
    targetType: 'studio_trial',
    details: z.strictObject({}),
    description: 'A person woke the trial of the organisation, which slept because nobody used it.',
    sample: {},
  },
  'studio.trial.entered': {
    targetType: 'studio_trial',
    details: z.strictObject({}),
    description: 'A person opened the trial in their browser. What they do in it is in the record of the trial itself.',
    sample: {},
  },
  'studio.trial.release_sent': {
    targetType: 'studio_trial',
    details: z.strictObject({ projectId: Uuid, releaseId: Uuid, version: ReleaseNumber, digest: ReleaseDigest }),
    description: 'A person sent a release that was signed to the trial of the organisation, where it is installed and activated (HST-2).',
    sample: { projectId: '01934f5e-7a1b-7c3d-8e9f-000000000f02', releaseId: '01934f5e-7a1b-7c3d-8e9f-000000000f03', version: '1.0.0', digest: SAMPLE_RELEASE_DIGEST },
  },
  'studio.trial.release_active': {
    targetType: 'studio_trial',
    details: z.strictObject({ releaseId: Uuid, version: ReleaseNumber, digest: ReleaseDigest }),
    description: 'A release that a person sent to the trial is active there, and the made-up systems that it needs answer.',
    sample: { releaseId: '01934f5e-7a1b-7c3d-8e9f-000000000f03', version: '1.0.0', digest: SAMPLE_RELEASE_DIGEST },
  },
  'studio.trial.end_asked': {
    targetType: 'studio_trial',
    details: z.strictObject({}),
    description: 'A person ended the trial of the organisation before its last day: everything of it is deleted.',
    sample: {},
  },
  'studio.trial.ended': {
    targetType: 'studio_trial',
    details: z.strictObject({ why: z.enum(STUDIO_TRIAL_ENDS), deleted: Count }),
    description: 'A trial ended, and the place where it ran said of each thing that it is not there any more: the machine, its space, the copies of it, its keys and the connection with Studio (`deleted`: how many of these five).',
    sample: { why: 'over', deleted: 5 },
  },
  // RDY-6: a Runtime for real work that Nexgile runs. Never a key, a secret or a setting
  'studio.hosted.ordered': {
    targetType: 'studio_hosted',
    details: z.strictObject({ region: z.string().max(16), size: z.enum(STUDIO_HOSTED_SIZES), encryptedBy: z.enum(['ours', 'own']), runtimeId: Uuid }),
    description: 'An Owner ordered a Runtime for real work that Nexgile runs: its region, its size, and whether its keys are also encrypted with a key of the organisation (RDY-6).',
    sample: { region: 'eu', size: 'medium', encryptedBy: 'own', runtimeId: '01a2273d-97a2-7000-9e62-918f72541c91' },
  },
  'studio.hosted.resized': {
    targetType: 'studio_hosted',
    details: z.strictObject({ size: z.enum(STUDIO_HOSTED_SIZES), before: z.enum(STUDIO_HOSTED_SIZES) }),
    description: 'An Owner gave the hosted Runtime another size. It gets another machine with the same data.',
    sample: { size: 'medium', before: 'small' },
  },
  'studio.hosted.key_changed': {
    targetType: 'studio_hosted',
    details: z.strictObject({ encryptedBy: z.enum(['ours', 'own']), provider: z.enum(STUDIO_HOSTED_KEY_PROVIDERS).optional() }),
    description: 'An Owner said whose key encrypts the keys of the hosted Runtime: that of Nexgile, or one in the cloud of the organisation.',
    sample: { encryptedBy: 'own', provider: 'aws-kms' },
  },
  'studio.hosted.key_renewed': {
    targetType: 'studio_hosted',
    details: z.strictObject({ count: Count }),
    description: 'An Owner renewed the key of the hosted Runtime: what is new is encrypted with it, and the ones of before still open what they encrypted (`count`: how many there are now).',
    sample: { count: 2 },
  },
  'studio.hosted.sign_in_changed': {
    targetType: 'studio_hosted',
    details: z.strictObject({ host: Host, people: z.enum(['same', 'others']).optional() }),
    description: 'A person said with which sign-in service people come into the hosted Runtime (`people`: whether those of the service before are found again by their address, or are other people).',
    sample: { host: 'login.example.com', people: 'same' },
  },
  'studio.hosted.address_allowed': {
    targetType: 'studio_hosted',
    details: z.strictObject({ host: Host, port: Count }),
    description: 'A person allowed the hosted Runtime to reach one more address. Everything else stays closed.',
    sample: { host: 'erp.example.com', port: 443 },
  },
  'studio.hosted.address_closed': {
    targetType: 'studio_hosted',
    details: z.strictObject({ host: Host, port: Count }),
    description: 'A person closed an address that the hosted Runtime could reach.',
    sample: { host: 'erp.example.com', port: 443 },
  },
  'studio.hosted.domain_changed': {
    targetType: 'studio_hosted',
    details: z.strictObject({ domain: Host.nullable(), before: z.string().max(200).nullable() }),
    description: 'A person gave the hosted Runtime an own name of the organisation, or took it away.',
    sample: { domain: 'agents.example.com', before: null },
  },
  'studio.hosted.domain_used': {
    targetType: 'studio_hosted',
    details: z.strictObject({ domain: Host, use: z.boolean() }),
    description: 'A person said that people come to the hosted Runtime by its own name from now on, or by the address of Nexgile again.',
    sample: { domain: 'agents.example.com', use: true },
  },
  'studio.hosted.settings_changed': {
    targetType: 'studio_hosted',
    details: z.strictObject({ count: Count }),
    description: 'A person changed the settings of the hosted Runtime (`count`: how many secrets they name; never one of them).',
    sample: { count: 3 },
  },
  'studio.hosted.leave_asked': {
    targetType: 'studio_hosted',
    details: z.strictObject({ days: Count }),
    description: 'An Owner ended the work of the hosted Runtime. An export of everything is made, and so many days later everything is deleted.',
    sample: { days: 30 },
  },
  'studio.hosted.stays': {
    targetType: 'studio_hosted',
    details: z.strictObject({}),
    description: 'An Owner took the end back: the hosted Runtime works again, and the export is deleted.',
    sample: {},
  },
  'studio.hosted.exported': {
    targetType: 'studio_hosted',
    details: z.strictObject({ bytes: Count, files: Count }),
    description: 'The export of the hosted Runtime was made: its database, its files and its settings in one file.',
    sample: { bytes: 734003200, files: 1240 },
  },
  'studio.hosted.export_taken': {
    targetType: 'studio_hosted',
    details: z.strictObject({ bytes: Count }),
    description: 'An Owner downloaded the export of the hosted Runtime.',
    sample: { bytes: 734003200 },
  },
  'studio.hosted.keys_taken': {
    targetType: 'studio_hosted',
    details: z.strictObject({ count: Count }),
    description: 'An Owner took the keys that open what is encrypted in the export of the hosted Runtime.',
    sample: { count: 2 },
  },
  'studio.hosted.end_asked': {
    targetType: 'studio_hosted',
    details: z.strictObject({ hasExport: z.boolean() }),
    description: 'An Owner had everything of the hosted Runtime deleted at once (`hasExport`: an export of it had been made before).',
    sample: { hasExport: true },
  },
  'studio.hosted.restore_asked': {
    targetType: 'studio_hosted',
    details: z.strictObject({ restoreId: Uuid, moment: z.iso.datetime(), reason: z.string().max(200) }),
    description: 'An owner wants the state that the hosted Runtime had at a moment (`moment`) back, and wrote why (`reason`, its first 200 characters). Nothing begins before a second person says yes.',
    sample: { restoreId: '01934f5e-7a1b-7c3d-8e9f-000000000e43', moment: '2027-01-12T08:15:00.000Z', reason: 'The flow of the support deleted the wrong orders' },
  },

  'studio.hosted.restore_answered': {
    targetType: 'studio_hosted',
    details: z.strictObject({ restoreId: Uuid, yes: z.boolean() }),
    description: 'A second owner or admin said yes or no (`yes`) to a restore of the hosted Runtime. With yes, the copy is brought back beside the Runtime, which goes on.',
    sample: { restoreId: '01934f5e-7a1b-7c3d-8e9f-000000000e43', yes: true },
  },

  'studio.hosted.restore_used': {
    targetType: 'studio_hosted',
    details: z.strictObject({ restoreId: Uuid, moment: z.iso.datetime() }),
    description: 'An owner put a copy that was brought back in the place of the hosted Runtime. The volume of before is kept for some days.',
    sample: { restoreId: '01934f5e-7a1b-7c3d-8e9f-000000000e43', moment: '2027-01-12T08:15:00.000Z' },
  },

  'studio.hosted.restore_dropped': {
    targetType: 'studio_hosted',
    details: z.strictObject({ restoreId: Uuid, was: z.enum(['asked', 'making', 'ready']) }),
    description: 'An owner withdrew a restore, or threw the copy beside the hosted Runtime away. `was`: how far it was.',
    sample: { restoreId: '01934f5e-7a1b-7c3d-8e9f-000000000e43', was: 'ready' },
  },

  'studio.hosted.restored': {
    targetType: 'studio_hosted',
    details: z.strictObject({ restoreId: Uuid, why: z.enum(STUDIO_HOSTED_RESTORES), moment: z.iso.datetime().nullable() }),
    description: 'The hosted Runtime works again with a copy, because people wanted it (`asked`) or because its volume was lost (`lost`). `moment`: to which it went back; without one as far as everything had been copied.',
    sample: { restoreId: '01934f5e-7a1b-7c3d-8e9f-000000000e43', why: 'lost', moment: '2027-01-12T08:15:00.000Z' },
  },

  'studio.hosted.tried': {
    targetType: 'studio_hosted',
    details: z.strictObject({ rows: Count.nullable(), runs: Count.nullable() }),
    description: 'The platform brought a copy of the hosted Runtime back on a machine beside it, and it was whole: the same counts, the proof of the record, and a small run. `rows` and `runs`: what the copy holds.',
    sample: { rows: 48210, runs: 1204 },
  },

  'studio.hosted.window_set': {
    targetType: 'studio_hosted',
    details: z.strictObject({ day: z.number().int().min(0).max(6), hour: z.number().int().min(0).max(23), timeZone: z.string().max(64) }),
    description: 'The hours in which the hosted Runtime gets a new version were changed. `day`: 0 is Sunday.',
    sample: { day: 0, hour: 2, timeZone: 'Europe/Berlin' },
  },

  'studio.hosted.update_asked': {
    targetType: 'studio_hosted',
    details: z.strictObject({ updateId: Uuid, version: z.string().max(60) }),
    description: 'An owner had the announced version of the hosted Runtime come now, and not in its window.',
    sample: { updateId: '01934f5e-7a1b-7c3d-8e9f-000000000e44', version: '1.8.3' },
  },

  'studio.hosted.updated': {
    targetType: 'studio_hosted',
    details: z.strictObject({ version: z.string().max(60), problem: z.enum(['copy', 'check', 'start']).optional() }),
    description: 'The hosted Runtime got another version (`version`). A failure says why it kept the one of before: there was no copy (`copy`), the check on a copy beside it did not end well (`check`), or the new one did not begin (`start`).',
    sample: { version: '1.8.3' },
  },

  'studio.hosted.takeaway_asked': {
    targetType: 'studio_hosted',
    details: z.strictObject({ exportId: Uuid }),
    description: 'An owner had a file made with everything of the hosted Runtime, which goes on.',
    sample: { exportId: '01934f5e-7a1b-7c3d-8e9f-000000000e45' },
  },

  'studio.hosted.told_changed': {
    targetType: 'studio_hosted',
    details: z.strictObject({ byMail: z.boolean(), byAddress: z.boolean(), signsAnew: z.boolean() }),
    description: 'An Owner or Admin said which address of the customer hears of a break of the hosted Runtime: an email address, an https address, both or none (`signsAnew`: the calls to it are signed with a new secret). The addresses themselves are not in the record.',
    sample: { byMail: true, byAddress: true, signsAnew: true },
  },
  'studio.hosted.help_asked': {
    targetType: 'studio_hosted',
    details: z.strictObject({ doorId: Uuid, person: z.string().max(200), hours: Count, withTexts: z.boolean(), areas: Count, reason: z.string().max(200) }),
    description: 'An Owner let somebody of the support of Nexgile look into the hosted Runtime, for so many hours. It is open only after an administrator of the Runtime says yes there (`withTexts`: they may read texts of cases, in so many areas).',
    sample: { doorId: '01934f5e-7a1b-7c3d-8e9f-000000000e42', person: 'Kim Example', hours: 4, withTexts: false, areas: 0, reason: 'Runs of the area Finance wait and nobody knows why' },
  },
  'studio.hosted.help_opened': {
    targetType: 'studio_hosted',
    details: z.strictObject({ doorId: Uuid, until: z.iso.datetime() }),
    description: 'An administrator of the hosted Runtime said yes there: the person of the support can look inside until this moment. Who said yes stands in the record of the Runtime.',
    sample: { doorId: '01934f5e-7a1b-7c3d-8e9f-000000000e42', until: '2027-01-12T17:00:00.000Z' },
  },
  'studio.hosted.help_looked': {
    targetType: 'studio_hosted',
    details: z.strictObject({ doorId: Uuid, what: z.enum(STUDIO_HOSTED_LOOKS), area: z.string().max(63).nullable(), id: z.string().max(100).nullable() }),
    description: 'The person of the support looked at this, inside the hosted Runtime: the numbers, the log, or a run or a conversation with its texts. The record of the Runtime has the same.',
    sample: { doorId: '01934f5e-7a1b-7c3d-8e9f-000000000e42', what: 'log', area: null, id: null },
  },
  'studio.hosted.help_ended': {
    targetType: 'studio_hosted',
    details: z.strictObject({ doorId: Uuid, why: z.enum(STUDIO_HOSTED_DOOR_ENDS), looks: Count }),
    description: 'Nobody of the support looks into the hosted Runtime with this key any more, and why.',
    sample: { doorId: '01934f5e-7a1b-7c3d-8e9f-000000000e42', why: 'time', looks: 3 },
  },
  'studio.hosted.ended': {
    targetType: 'studio_hosted',
    details: z.strictObject({ why: z.enum(STUDIO_HOSTED_ENDS), deleted: Count }),
    description: 'A hosted Runtime ended, and the place where it ran said of each thing that it is not there any more: the machine, its space, the copies of it, its database, its files, its keys, its names and the connection with Studio (`deleted`: how many of these eight).',
    sample: { why: 'asked', deleted: 8 },
  },
  'studio.runtime.ordered': {
    targetType: 'studio_runtime',
    details: z.strictObject({ kind: z.enum(['try', 'tests', 'judge', 'tables', 'fields', 'text', 'simulate', 'classify', 'groups', 'improve']), orderId: Uuid, projectId: Uuid, version: Count }),
    description: 'A person let a Runtime run a version of a project in a test area: one try of it, its tests (also when somebody at the Runtime asked for them, and then the actor is the system `studio-link`), a judge that looks at marked answers, a model that says how sure it is of marked cases (`classify`), a look into a test database (`tables`), the question which fields the company has in a system (`fields`), a round of simulated users (`simulate`), a look at what goes wrong in real work (`groups`), or a change that is tried for it (`improve`).',
    sample: { kind: 'try', orderId: '01934f5e-7a1b-7c3d-8e9f-000000000f01', projectId: '01934f5e-7a1b-7c3d-8e9f-000000000f02', version: 7 },
  },
  'studio.runtime.order_stopped': {
    targetType: 'studio_runtime',
    details: z.strictObject({ kind: z.enum(['try', 'tests', 'judge', 'tables', 'fields', 'text', 'simulate', 'classify', 'groups', 'improve']), orderId: Uuid }),
    description: 'A person stopped a try, a test run, the measuring of a judge or of the scores of a step, a look into a test database, a round of simulated users, a look at what goes wrong or a change that a Runtime had not ended.',
    sample: { kind: 'tests', orderId: '01934f5e-7a1b-7c3d-8e9f-000000000f01' },
  },

  // #1775: the app store (ids and numbers; never a title, a reason or a text of the package).
  'studio.store.put_in': {
    targetType: 'studio_store_entry',
    details: z.strictObject({ number: Count, projectId: Uuid, version: Count, files: Count, sizeBytes: Bytes }),
    description: 'A person put a version of a project in the app store of the organisation, where it waits for its approval.',
    sample: { number: 2, projectId: '0192f0c1-1111-7000-8000-000000000001', version: 7, files: 12, sizeBytes: 48_211 },
  },
  'studio.store.decided': {
    targetType: 'studio_store_entry',
    details: z.strictObject({ number: Count, decision: z.enum(['approve', 'refuse']) }),
    description: 'An owner or admin approved a version in the app store, so that everybody in the organisation sees it, or refused it.',
    sample: { number: 2, decision: 'approve' },
  },
  'studio.store.taken_back': {
    targetType: 'studio_store_entry',
    details: z.strictObject({ number: Count }),
    description: 'A person took a version that was not approved out of the app store again.',
    sample: { number: 2 },
  },
  'studio.store.withdrawn': {
    targetType: 'studio_store_entry',
    details: z.strictObject({}),
    description: 'An owner or admin took a project out of the app store. The projects that were made from it stay.',
    sample: {},
  },
  'studio.store.brought_back': {
    targetType: 'studio_store_entry',
    details: z.strictObject({}),
    description: 'An owner or admin brought a project back into the app store.',
    sample: {},
  },
  'studio.store.deleted': {
    targetType: 'studio_store_entry',
    details: z.strictObject({ uses: Count }),
    description: 'An owner or admin deleted a withdrawn project of the app store for good. `uses`: projects that were made from it, which stay.',
    sample: { uses: 3 },
  },
  'studio.store.used': {
    targetType: 'studio_store_entry',
    details: z.strictObject({ number: Count, projectId: Uuid }),
    description: 'A person made a project (`projectId`) from a version of a project in the app store of the organisation.',
    sample: { number: 2, projectId: '0192f0c1-1111-7000-8000-000000000002' },
  },
  'studio.store.newer_taken': {
    targetType: 'studio_store_entry',
    details: z.strictObject({ projectId: Uuid, from: Count, number: Count, version: Count }),
    description: 'A person took the changes of a newer version from the app store into a project that was made from an older one (`from`). `version`: that of the project.',
    sample: { projectId: '0192f0c1-1111-7000-8000-000000000002', from: 1, number: 2, version: 9 },
  },

  // LIB-4: projects that go to other organisations, and those that came from one (ids and numbers; never a title, a reason, a report or a text of the package)
  'studio.giving.allowed': {
    targetType: 'org',
    details: z.strictObject({}),
    description: 'An owner allowed that projects of the organisation go to other organisations, after a check at Nexgile.',
    sample: {},
  },
  'studio.giving.stopped': {
    targetType: 'org',
    details: z.strictObject({ takenBack: Count }),
    description: 'An owner said that no more projects go to other organisations. `takenBack`: versions that waited for the check at Nexgile, and were taken back with it. What others see already stays until somebody takes it back.',
    sample: { takenBack: 1 },
  },
  'studio.given.sent': {
    targetType: 'studio_given_project',
    details: z.strictObject({ number: Count, entryId: Uuid, storeNumber: Count, licence: z.enum(STUDIO_GIVEN_LICENCES), files: Count, sizeBytes: Bytes, notes: Count }),
    description: 'A person sent a version of a project in the app store (`entryId`, `storeNumber`) to Nexgile, to be checked for other organisations. `notes`: what the program tells the person who checks.',
    sample: { number: 2, entryId: '0192f0c1-1111-7000-8000-000000000003', storeNumber: 4, licence: 'MIT', files: 14, sizeBytes: 51_902, notes: 1 },
  },
  'studio.given.taken_back': {
    targetType: 'studio_given_project',
    details: z.strictObject({ number: Count }),
    description: 'A person took back a version that nobody outside had seen: it waited for the check at Nexgile, or was refused.',
    sample: { number: 2 },
  },
  'studio.given.ended': {
    targetType: 'studio_given_project',
    details: z.strictObject({ number: Count, uses: Count }),
    description: 'A person took back a project that other organisations saw. `uses`: projects of others that were made from it, which stay.',
    sample: { number: 2, uses: 5 },
  },
  'studio.given.reported': {
    targetType: 'studio_given_project',
    details: z.strictObject({ number: Count, kind: z.enum(STUDIO_GIVEN_REPORTS) }),
    description: 'A person reported a project of another organisation to Nexgile, and what kind of thing is wrong with it.',
    sample: { number: 2, kind: 'secret' },
  },
  'studio.given.used': {
    targetType: 'studio_given_project',
    details: z.strictObject({ number: Count, projectId: Uuid }),
    description: 'A person made a project (`projectId`) from one that another organisation gave.',
    sample: { number: 2, projectId: '0192f0c1-1111-7000-8000-000000000002' },
  },
  'studio.given.newer_taken': {
    targetType: 'studio_given_project',
    details: z.strictObject({ projectId: Uuid, from: Count, number: Count, version: Count }),
    description: 'A person took the changes of a newer version of a project that another organisation gave into one that was made from an older version (`from`). `version`: that of the project.',
    sample: { projectId: '0192f0c1-1111-7000-8000-000000000002', from: 1, number: 2, version: 9 },
  },

  // QUA-1: the library of judges (ids, numbers and which kind it is; never a word of a judge, an answer or a reason, and never a mark)
  'studio.judge.written': {
    targetType: 'studio_judge',
    details: z.strictObject({ version: Count, kind: z.enum(['yes_no', 'percent', 'points', 'levels', 'program']), projectId: Uuid.optional(), language: z.enum(['python', 'javascript']).optional() }),
    description: 'A person wrote a judge of the organisation, or a new version of it. No project has it before somebody takes it there. `kind`: how it counts, or that a ready program looks at the answer. `language`: the judge is a program of its own, which came out of the project `projectId`, and it waits until a second person has read it.',
    sample: { version: 2, kind: 'points' },
  },
  // EVA-5: a judge that is a program (never a word of the program, and never what it said)
  'studio.judge.decided': {
    targetType: 'studio_judge',
    details: z.strictObject({ number: Count, decision: z.enum(['approve', 'refuse']), own: z.boolean() }),
    description: 'A person approved the program of a version of a judge in the library, so that projects can take it, or refused it. `own`: they wrote it themselves, which only somebody who is alone in the organisation can approve.',
    sample: { number: 2, decision: 'approve', own: false },
  },
  'studio.judge.tried': {
    targetType: 'studio_project',
    details: z.strictObject({ orderId: Uuid, from: z.enum(['tests', 'tries']), answers: Count, language: z.enum(['python', 'javascript']), version: Count }),
    description: 'A person let a judge that is a program look at the last runs of a project, in the sealed box of an area for tests. `from`: the last tests, or the last tries of its drafts. `answers`: how many it looked at. `orderId`: the order for the connected Runtime.',
    sample: { orderId: '0192f0c1-1111-7000-8000-000000000004', from: 'tests', answers: 20, language: 'python', version: 12 },
  },
  'studio.judge.deleted': {
    targetType: 'studio_judge',
    details: z.strictObject({ projects: Count }),
    description: 'A person deleted a judge of the organisation for good, with the answers that people had marked for it. `projects`: those that have the judge, which keep it.',
    sample: { projects: 3 },
  },
  'studio.judge.taken': {
    targetType: 'studio_judge',
    details: z.strictObject({ projectId: Uuid, from: Count.nullable(), number: Count, version: Count, on: z.boolean() }),
    description: 'A person took a judge into a project, or its newer version (`number`) in place of an older one (`from`). `version`: that of the project. `on`: it judges every test of the project from now on.',
    sample: { projectId: '0192f0c1-1111-7000-8000-000000000002', from: 1, number: 2, version: 9, on: true },
  },
  'studio.judge.answers_added': {
    targetType: 'studio_judge',
    details: z.strictObject({ answers: Count }),
    description: 'A person added answers that people mark, to see whether the judge finds the same. `answers`: how many.',
    sample: { answers: 20 },
  },
  'studio.judge.answer_marked': {
    targetType: 'studio_judge',
    details: z.strictObject({ answerId: Uuid, marked: z.boolean() }),
    description: 'A person gave an answer another mark, or took the mark away (`marked` is false).',
    sample: { answerId: '0192f0c1-1111-7000-8000-000000000003', marked: true },
  },
  'studio.judge.answer_deleted': {
    targetType: 'studio_judge',
    details: z.strictObject({ answerId: Uuid }),
    description: 'A person deleted an answer that people mark for a judge.',
    sample: { answerId: '0192f0c1-1111-7000-8000-000000000003' },
  },
  'studio.judge.measured': {
    targetType: 'studio_judge',
    details: z.strictObject({ measurementId: Uuid, projectId: Uuid, version: Count, answers: Count, times: Count }),
    description: 'A person let a connected Runtime ask a judge about the answers that people have marked, to see whether it finds the same. `times`: how often it looks at each of them.',
    sample: { measurementId: '0192f0c1-1111-7000-8000-000000000004', projectId: '0192f0c1-1111-7000-8000-000000000002', version: 2, answers: 20, times: 1 },
  },
  // EVA-2: how bad a finding of a judge is (numbers on the scale of the judge)
  'studio.judge.severity_changed': {
    targetType: 'studio_judge',
    details: z.strictObject({ critical: Count.nullable(), high: Count.nullable(), medium: Count.nullable(), low: Count.nullable(), isOwn: z.boolean() }),
    description: 'A person with the right to write the rules of the organisation said how bad a finding of a judge of the program is: up to which result it is critical, high, medium or low. No project may be looser. `isOwn` is false when the values of the program hold again.',
    sample: { critical: 0, high: null, medium: null, low: null, isOwn: true },
  },
  'studio.judge.severity_set': {
    targetType: 'studio_judge',
    details: z.strictObject({ projectId: Uuid, version: Count, judges: Count, lowered: Count, seesPeople: z.boolean() }),
    description: 'A person said how bad the findings of judges are in a project. `version`: that of the project. `lowered`: judges of which a finding is less bad than before, which takes the right to write the rules where an agent sees people (`seesPeople`). The target is the first judge.',
    sample: { projectId: '0192f0c1-1111-7000-8000-000000000002', version: 9, judges: 2, lowered: 1, seesPeople: true },
  },
  // BLD-2: the model of an agent of a draft (names of roles and numbers; no name of a model, and no word of the agent)
  'studio.model.asked': {
    targetType: 'studio_project',
    details: z.strictObject({ orderId: Uuid, agent: z.string().max(100), role: z.string().max(100), version: Count }),
    description: 'A person let a model of an area for tests say how hard the work of an agent is. `role`: of the model that was asked. `orderId`: the order for the connected Runtime.',
    sample: { orderId: '0192f0c1-1111-7000-8000-000000000004', agent: 'help-desk', role: 'main', version: 12 },
  },
  'studio.model.tried': {
    targetType: 'studio_project',
    details: z.strictObject({ setId: Uuid, agent: z.string().max(100), roles: z.array(z.string().max(100)).max(10), tests: Count, times: Count, version: Count }),
    description: 'A person let the tests in which an agent works run with several models, to compare them. `roles`: of these models. `tests`: how many tests, and `times`: how often each of them runs.',
    sample: { setId: '0192f0c1-1111-7000-8000-000000000004', agent: 'help-desk', roles: ['main', 'small', 'large'], tests: 20, times: 3, version: 12 },
  },
  'studio.model.taken': {
    targetType: 'studio_project',
    details: z.strictObject({ agent: z.string().max(100), before: z.string().max(100), role: z.string().max(100), reserve: z.string().max(100).nullable(), version: Count }),
    description: 'A person took the model for an agent that Studio had proposed, or one of the others beside it. `before`, `role`: the role of its model before and now. `reserve`: the role that steps in. `version`: the one of the project that has it.',
    sample: { agent: 'help-desk', before: 'main', role: 'small', reserve: 'main', version: 13 },
  },
  // FLW-4: the library of decision tables (ids and numbers; never a word of a table)
  'studio.decision_table.written': {
    targetType: 'studio_decision_table',
    details: z.strictObject({ version: Count, projectId: Uuid, rows: Count, fits: z.enum(STUDIO_DECISION_TABLE_FITS) }),
    description: 'A person put a decision table of a project into the library of the organisation, or a new version of it. It waits until a second person has approved it, and no project has it before somebody takes it there. `fits`: what the table does when several of its rows fit.',
    sample: { version: 2, projectId: '0192f0c1-1111-7000-8000-000000000002', rows: 4, fits: 'sum' },
  },
  'studio.decision_table.decided': {
    targetType: 'studio_decision_table',
    details: z.strictObject({ number: Count, decision: z.enum(['approve', 'refuse']), own: z.boolean() }),
    description: 'A person approved a version of a decision table in the library, so that projects can take it, or refused it. `own`: they wrote it themselves, which only somebody who is alone in the organisation can approve.',
    sample: { number: 2, decision: 'approve', own: false },
  },
  'studio.decision_table.changed': {
    targetType: 'studio_decision_table',
    details: z.strictObject({ owner: z.enum(['person', 'role', 'nobody']) }),
    description: 'A person said who answers for a decision table of the library.',
    sample: { owner: 'role' },
  },
  'studio.decision_table.taken': {
    targetType: 'studio_decision_table',
    details: z.strictObject({ projectId: Uuid, from: Count.nullable(), number: Count, version: Count, conflicts: z.enum(['none', 'joined', 'replaced']) }),
    description: 'A person took a decision table of the library into a project, or its newer version (`number`) in place of an older one (`from`). `version`: that of the project. `conflicts`: what became of the changes that the project had made in its copy.',
    sample: { projectId: '0192f0c1-1111-7000-8000-000000000002', from: 1, number: 2, version: 9, conflicts: 'none' },
  },
  'studio.company_map.taken': {
    targetType: 'studio_project',
    details: z.strictObject({ version: Count, map: IsoTime, entries: z.array(CompanyEntryName).max(100), new: Count, newer: Count, joined: Count, same: Count, connections: z.array(z.string().max(64)).max(100) }),
    description: 'A person took entries of the company map into a project, or their newer texts (`entries`, at most 100 of them). `version`: that of the project. `map`: the moment of the version of the map. How many are new there, have the newer text, were joined with changes of the project, or stay as they are. `connections`: those that were written into connections.yaml.',
    sample: { version: 9, map: '2027-01-02T09:30:00.000Z', entries: ['number/turnover', 'object/order'], new: 1, newer: 1, joined: 0, same: 0, connections: ['erp'] },
  },
  'studio.decision_table.deleted': {
    targetType: 'studio_decision_table',
    details: z.strictObject({ projects: Count }),
    description: 'A person took a decision table out of the library for good, with its versions. `projects`: those that have a copy, which keep it.',
    sample: { projects: 3 },
  },
  // STP-3: the designs of emails to people outside (their names, numbers and digests; never the HTML and never a picture)
  'studio.mail_design.created': {
    targetType: 'studio_mail_design',
    details: z.strictObject({ design: DesignName, from: z.uuid().nullable() }),
    description: 'A person began a design for the emails that people outside get. `from`: the design with whose content it began.',
    sample: { design: 'suppliers', from: null },
  },
  'studio.mail_design.saved': {
    targetType: 'studio_mail_design',
    details: z.strictObject({ design: DesignName, revision: Count, backTo: Count.nullable() }),
    description: 'A person changed the draft of a design for emails. No email goes out in it before somebody takes it into use. `backTo`: the older version with whose content the draft began.',
    sample: { design: 'suppliers', revision: 4, backTo: null },
  },
  'studio.mail_design.discarded': {
    targetType: 'studio_mail_design',
    details: z.strictObject({ design: DesignName, revision: Count }),
    description: 'A person threw the draft of a design for emails away. The version in use stays.',
    sample: { design: 'suppliers', revision: 5 },
  },
  'studio.mail_design.tested': {
    targetType: 'studio_mail_design',
    details: z.strictObject({ design: DesignName, revision: Count, language: z.enum(['en', 'de']) }),
    description: 'A person sent an email with made-up words in a design to themselves.',
    sample: { design: 'suppliers', revision: 5, language: 'en' },
  },
  'studio.mail_design.taken': {
    targetType: 'studio_mail_design',
    details: z.strictObject({ design: DesignName, number: Count, isSigned: z.boolean() }),
    description: 'A person took a version of a design for emails into use, after they signed in again. `isSigned`: false when it waits for the signature of a key that is not in Studio.',
    sample: { design: 'suppliers', number: 3, isSigned: true },
  },
  'studio.mail_design.signed': {
    targetType: 'studio_mail_design',
    details: z.strictObject({ design: DesignName, number: Count, digest: ReleaseDigest, fingerprint: ReleaseDigest }),
    description: 'A version of a design for emails was signed: every connected Runtime hears of it, and its file can be taken. `digest`: the SHA-256 of what was signed. `fingerprint`: the SHA-256 of the public key.',
    sample: { design: 'suppliers', number: 3, digest: SAMPLE_RELEASE_DIGEST, fingerprint: SAMPLE_RELEASE_DIGEST },
  },
  'studio.mail_design.withdrawn': {
    targetType: 'studio_mail_design',
    details: z.strictObject({ design: DesignName, number: Count }),
    description: 'A person took a version of a design for emails back that waited for its signature. It is a draft again, and its number is free.',
    sample: { design: 'suppliers', number: 3 },
  },
  'studio.mail_design.deleted': {
    targetType: 'studio_mail_design',
    details: z.strictObject({ design: DesignName, number: Count.nullable() }),
    description: 'A person deleted a design for emails with all its versions. Connected Runtimes stop using it. `number`: the version that was in use.',
    sample: { design: 'suppliers', number: 3 },
  },
  'studio.mail_front.allowed': {
    targetType: 'organization',
    details: z.strictObject({ address: z.url().max(500), reason: z.string().max(200) }),
    description: 'A person allowed a page of the organisation to stand in front of the page on which people outside answer, after they signed in again, and said why.',
    sample: { address: 'https://ask.acme.test/', reason: 'Our own page for suppliers.' },
  },
  'studio.mail_front.removed': {
    targetType: 'organization',
    details: z.strictObject({ address: z.url().max(500) }),
    description: 'A person took a page off the list of those that may stand in front of the page on which people outside answer.',
    sample: { address: 'https://ask.acme.test/' },
  },
  // FLW-6: the marked cases of a step (names of the package, ids and numbers; never a word of a case, and never which class is right)
  'studio.classes.cases_added': {
    targetType: 'studio_project',
    details: z.strictObject({ workflow: IdInPackage, step: IdInPackage, cases: Count, marked: Count }),
    description: 'A person added cases to a step that decides between classes, to see whether its scores are right. `marked`: those that came with the class that is right.',
    sample: { workflow: 'mailbox', step: 'sort', cases: 60, marked: 60 },
  },
  'studio.classes.case_marked': {
    targetType: 'studio_project',
    details: z.strictObject({ workflow: IdInPackage, step: IdInPackage, caseId: Uuid, marked: z.boolean() }),
    description: 'A person said which class is right for a case, or took that back (`marked` is false).',
    sample: { workflow: 'mailbox', step: 'sort', caseId: '0192f0c1-1111-7000-8000-000000000003', marked: true },
  },
  'studio.classes.cases_deleted': {
    targetType: 'studio_project',
    details: z.strictObject({ workflow: IdInPackage, step: IdInPackage, cases: Count }),
    description: 'A person deleted marked cases of a step.',
    sample: { workflow: 'mailbox', step: 'sort', cases: 3 },
  },
  'studio.classes.cases_moved': {
    targetType: 'studio_project',
    details: z.strictObject({ workflow: IdInPackage, step: IdInPackage, fromWorkflow: IdInPackage, fromStep: IdInPackage, cases: Count }),
    description: 'A person let a step have the marked cases of another one (`fromWorkflow`, `fromStep`), because the step was renamed.',
    sample: { workflow: 'mailbox', step: 'sort', fromWorkflow: 'mailbox', fromStep: 'kind', cases: 60 },
  },
  'studio.classes.measured': {
    targetType: 'studio_project',
    details: z.strictObject({ workflow: IdInPackage, step: IdInPackage, measurementId: Uuid, version: Count, cases: Count }),
    description: 'A person let a connected Runtime say how sure its model is of the marked cases of a step. `version`: that of the project.',
    sample: { workflow: 'mailbox', step: 'sort', measurementId: '0192f0c1-1111-7000-8000-000000000004', version: 7, cases: 60 },
  },
  // #1771: the shared texts (ids and numbers; never a title or a text).
  'studio.text.written': {
    targetType: 'studio_text',
    // LIB-2: with the library of skills also how many files and programs it has, how it came, and that it waits for its approval
    details: z.strictObject({ version: Count, characters: Count, files: Count.optional(), programs: Count.optional(), from: z.enum(['hand', 'zip', 'git', 'address', 'ready']).optional(), ready: ReadyCopy.optional(), waits: z.boolean().optional() }),
    description: 'A person wrote a shared text of the organisation or a skill with files, or a new version of it, or took one in from a zip, a connected repository, the address of an open one or the ready skills that come with the service (`from`; `ready`: which one, its version and its language). No project has it before somebody takes it there, and while it `waits` for its approval none can.',
    sample: { version: 2, characters: 1_840, files: 4, programs: 1, from: 'zip', waits: true },
  },
  'studio.ready_skill.taken': {
    targetType: 'studio_project',
    details: z.strictObject({ skill: ReadyCopy, from: z.string().max(10).nullable(), version: Count, agents: Count, always: Count.optional() }),
    description: 'A person took one of the ready skills that come with the service into a project (BLD-6), or its newer version in place of an older one (`from`). `skill`: which one, its version and its language. `version`: that of the project. `agents`: how many of its agents read it from now on, and `always`: how many of them at every call.',
    sample: { skill: 'meeting-minutes 1.1 en', from: '1.0', version: 9, agents: 0 },
  },
  'studio.skill.decided': {
    targetType: 'studio_text',
    details: z.strictObject({ number: Count, decision: z.enum(['approve', 'refuse']), own: z.boolean(), marked: Count }),
    description: 'A person approved a version of a skill (LIB-2), so that projects can take it, or refused it. `own`: they wrote it themselves, which only somebody who is alone in the organisation can approve. `marked`: how many kinds of things the look had marked, such as a key or a hidden order; the person said to have seen each.',
    sample: { number: 2, decision: 'approve', own: false, marked: 1 },
  },
  'studio.skill.shared': {
    targetType: 'studio_text',
    details: z.strictObject({ owner: z.enum(['person', 'role', 'nobody']).optional(), audience: z.enum(['everybody', 'projects']).optional(), projects: Count.optional(), proposed: z.enum(['always', 'when_needed', 'no']).optional(), source: z.enum(['leave', 'stop', 'move']).optional() }),
    description: 'A person said who answers for a skill (`owner`), which projects may take it: everybody, or the named ones (`projects`: how many), or whether it is proposed for new projects (`proposed`: how their agents read it, or `no`). `source` is about the repository from which it came: its newer version is not wanted (`leave`), nobody looks there any more (`stop`), or its new address is the right one (`move`).',
    sample: { owner: 'person', audience: 'projects', projects: 2 },
  },
  'studio.skill.addresses': {
    targetType: 'organization',
    details: z.strictObject({ rule: z.enum(STUDIO_ADDRESS_RULES), before: z.enum(STUDIO_ADDRESS_RULES), lines: Count, reason: z.string().max(STUDIO_SKILL_SOURCE_LIMITS.reason) }),
    description: 'An owner or admin said from which addresses skills may come in without a connection (BLD-7): none, those of a list (`lines`: how many stand on it), or all of the internet, and why.',
    sample: { rule: 'list', before: 'none', lines: 2, reason: 'Our own organisation at the Git host.' },
  },
  'studio.text.deleted': {
    targetType: 'studio_text',
    details: z.strictObject({ projects: Count }),
    description: 'A person deleted a shared text for good. `projects`: those that have it, which keep it as a skill of their own.',
    sample: { projects: 3 },
  },
  'studio.text.taken': {
    targetType: 'studio_text',
    details: z.strictObject({ projectId: Uuid, from: Count.nullable(), number: Count, version: Count, agents: Count, always: Count.optional() }),
    description: 'A person took a shared text into a project, or its newer version (`number`) in place of an older one (`from`). `version`: that of the project. `agents`: how many of its agents read the text from now on and did not before. `always`: how many of them read it at every call now.',
    sample: { projectId: '0192f0c1-1111-7000-8000-000000000002', from: 1, number: 2, version: 9, agents: 1 },
  },
  // LIB-1: what people note about agents (ids and numbers; never a name of a folder, a tag, a role or an address)
  'studio.registry.noted': {
    targetType: 'studio_registry',
    details: z.strictObject({ agents: Count, projects: z.array(Uuid).max(20), what: z.array(z.enum(['folder', 'owner', 'tags', 'notes'])).max(4), owner: z.enum(['nobody', 'person', 'role']).optional(), ownerId: Uuid.optional(), notes: Count.optional(), byFile: z.literal(true).optional() }),
    description: 'A person put agents into a folder, changed their tags or their own notes, or said who answers for them. `agents`: how many are different now. `projects`: those that they belong to, at most 20. `ownerId`: the member who answers for them now. `notes`: how many notes of their own are different now. `byFile`: they came in with a file.',
    sample: { agents: 3, projects: ['01934f5e-7a1b-7c3d-8e9f-000000000f02'], what: ['owner'], owner: 'person', ownerId: '01934f5e-7a1b-7c3d-8e9f-000000000f03' },
  },
  'studio.registry.folder_changed': {
    targetType: 'studio_registry',
    details: z.strictObject({ folderId: Uuid, change: z.enum(['made', 'renamed', 'deleted']), agents: Count }),
    description: 'A person made a folder for agents, gave it another name, or deleted it. `agents`: how many lay in a deleted one, and are in no folder now.',
    sample: { folderId: '01934f5e-7a1b-7c3d-8e9f-000000000f04', change: 'deleted', agents: 12 },
  },
  'studio.registry.field_changed': {
    targetType: 'studio_registry',
    details: z.strictObject({ fieldId: Uuid, change: z.enum(['made', 'changed', 'deleted']), kind: z.enum(STUDIO_FIELD_KINDS), isRequired: z.boolean(), changedBy: z.enum(STUDIO_FIELD_CHANGERS) }),
    description: 'An Owner or Admin fixed a note that every agent has, changed it, or does not fix it any more. `kind`: what its values are. `isRequired`: it must be there. `changedBy`: who changes its values: everybody who may change the project, the person who answers for the agent, or Owners and Admins. After `deleted`, what agents have there stays with them.',
    sample: { fieldId: '01934f5e-7a1b-7c3d-8e9f-000000000f06', change: 'made', kind: 'day', isRequired: true, changedBy: 'manages' },
  },
  'studio.registry.outside_changed': {
    targetType: 'studio_registry',
    details: z.strictObject({ outsideId: Uuid, change: z.enum(['added', 'changed', 'deleted']), hasCard: z.boolean() }),
    description: 'A person added an agent of another platform to the list of agents, changed what is written about it, or took it out. `hasCard`: Studio asks for its card each hour.',
    sample: { outsideId: '01934f5e-7a1b-7c3d-8e9f-000000000f05', change: 'added', hasCard: true },
  },
  'studio.registry.owner_left': {
    targetType: 'studio_registry',
    details: z.strictObject({ userId: Uuid, agents: Count, skills: Count.optional(), tables: Count.optional() }),
    description: 'A person who answered for agents, or for skills and decision tables of the library, is no member any more, so nobody answers for these now.',
    sample: { userId: '01934f5e-7a1b-7c3d-8e9f-000000000f03', agents: 4, skills: 2, tables: 1 },
  },
  'studio.registry.settings_changed': {
    targetType: 'studio_registry',
    details: z.strictObject({ ownersNeeded: z.boolean() }),
    description: 'An Owner or Admin decided whether a release for the real work needs somebody who answers for each of its agents.',
    sample: { ownersNeeded: true },
  },
  'studio.registry.exported': {
    targetType: 'studio_registry',
    details: z.strictObject({ agents: Count }),
    description: 'A person saved the list of agents as a file. `agents`: how many are in it.',
    sample: { agents: 214 },
  },
  // OBS-5: how much the Runtimes did, by area. Never a name of one
  'studio.all_runtimes.exported': {
    targetType: 'studio_all_runtimes',
    details: z.strictObject({ days: Count, lines: Count }),
    description: 'A person saved the numbers of all Runtimes that they may see as a file. `days`: of how many days, `lines`: of how many areas.',
    sample: { days: 7, lines: 14 },
  },
  // SEE-4: which days and what the lines are about, and never a name or a number of the file
  'studio.use.exported': {
    targetType: 'studio_all_runtimes',
    details: z.strictObject({ from: z.iso.date(), to: z.iso.date(), by: z.enum(STUDIO_USE_BY), then: z.enum(STUDIO_USE_BY).nullable(), as: z.enum(['csv', 'xlsx']), lines: Count }),
    description: 'A person or a program saved a report of the use over all Runtimes as a file. `by` and `then`: what its lines are about, such as `agent`, or `person` for what single people have used. `lines`: how many there are.',
    sample: { from: '2026-11-01', to: '2026-11-30', by: 'cost_centre', then: 'agent', as: 'csv', lines: 214 },
  },
  // SEE-4: as the one above, about who builds in Studio
  'studio.builders.exported': {
    targetType: 'organization',
    details: z.strictObject({ from: z.iso.date(), to: z.iso.date(), by: z.enum(STUDIO_BUILDERS_BY), then: z.enum(STUDIO_BUILDERS_BY).nullable(), as: z.enum(['csv', 'xlsx']), lines: Count }),
    description: 'A person or a program saved the report of who builds in Studio as a file. `by` and `then`: what its lines are about, such as `person` for what single people did. `lines`: how many there are.',
    sample: { from: '2026-11-01', to: '2026-11-30', by: 'person', then: null, as: 'xlsx', lines: 12 },
  },
  'studio.builders.people_set': {
    targetType: 'organization',
    details: z.strictObject({ shown: z.boolean() }),
    description: 'An owner or admin said whether owners and admins see what single people do in Studio. Everybody keeps seeing their own.',
    sample: { shown: false },
  },
  // STU-3: ids, counts and cost, and never a word of the chat or of a file
  'studio.assistant.answered': {
    targetType: 'studio_project',
    details: z.strictObject({
      chatId: Uuid,
      messageId: Uuid,
      status: z.enum(['done', 'failed', 'canceled']),
      errorCode: z.string().max(60).optional(),
      costUsd: z.number().min(0).optional(),
      rounds: z.number().int().min(0),
      questions: z.number().int().min(0),
      durationMs: z.number().int().min(0),
    }),
    description: "An answer of Studio's assistant ended: done, failed or stopped, with what it cost, how often it proposed files and how many questions it asked. Nothing of the project changes by it: what the person accepts is a version of its own (`studio.version.saved`).",
    sample: { chatId: '01934f5e-7a1b-7c3d-8e9f-000000001001', messageId: '01934f5e-7a1b-7c3d-8e9f-000000001002', status: 'done', costUsd: 0.4321, rounds: 2, questions: 0, durationMs: 48000 },
  },
  'studio.assistant.chat_deleted': {
    targetType: 'studio_project',
    details: z.strictObject({ chatId: Uuid, messages: z.number().int().min(0) }),
    description: "A person deleted a chat of theirs with Studio's assistant, together with the draft in it. It is gone for good a day later.",
    sample: { chatId: '01934f5e-7a1b-7c3d-8e9f-000000001001', messages: 6 },
  },
  // CMP-1: the company map. An entry is its kind and its id, and the digest that of the text which the person saw. Never a text, a note or an area.
  'company_map.entry_written': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person added an entry to the company map by hand. It is a draft until somebody else approves it.',
    sample: { entry: 'thing/customer', digest: null, digestAfter: SAMPLE_MAP_DIGEST, version: null },
  },
  'company_map.entry_changed': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person changed an entry of the company map, or took what a program had found for it. What was approved counts until somebody else approves the new text.',
    sample: { entry: 'thing/customer', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST.replace('9f', '1b'), version: null },
  },
  'company_map.entry_given': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person made somebody else, or a role, responsible for an entry of the company map. It has to be approved again.',
    sample: { entry: 'number/net-sales', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST.replace('9f', '1b'), version: null },
  },
  'company_map.entry_area_changed': {
    targetType: 'organization',
    details: z.strictObject({ entry: CompanyEntryName }),
    description: 'A person said to which part of the company an entry of the company map belongs. What it says is the same.',
    sample: { entry: 'number/net-sales' },
  },
  'company_map.proposal_turned_down': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person turned down what a program had found for an entry of the company map that a person wrote or approved.',
    sample: { entry: 'object/invoice', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST, version: null },
  },
  'company_map.entry_approved': {
    targetType: 'organization',
    details: z.strictObject({ entry: CompanyEntryName, digest: MapDigest, version: Count.nullable(), people: Count, needed: Count, together: Count }),
    description: 'A person approved an entry of the company map, exactly in the words that they saw. `people` of `needed` have approved it now; `version` is the version of the map in which it counts, or null while somebody else still has to approve it. `together`: how many entries this person approved with the same click.',
    sample: { entry: 'number/net-sales', digest: SAMPLE_MAP_DIGEST, version: 42, people: 1, needed: 1, together: 1 },
  },
  'company_map.entry_rejected': {
    targetType: 'organization',
    details: z.strictObject({ entry: CompanyEntryName, digest: MapDigest, version: Count.nullable(), back: z.boolean() }),
    description: 'A person rejected an entry of the company map: it is out, or (`back`) it says again what was approved before.',
    sample: { entry: 'link/order-buyer', digest: SAMPLE_MAP_DIGEST, version: null, back: false },
  },
  'company_map.entry_stopped': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person took the approval of an entry of the company map back. Nobody gets an answer out of it until it is approved again.',
    sample: { entry: 'number/net-sales', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST, version: 43 },
  },
  'company_map.entry_outdated': {
    targetType: 'organization',
    details: z.strictObject({ entry: CompanyEntryName, digest: MapDigest, version: Count.nullable(), from: ProgramOfMap }),
    description: 'A program (`from`) found that a source is not as an entry of the company map says any more. Nobody gets an answer out of the entry until it is approved again.',
    sample: { entry: 'number/net-sales', digest: SAMPLE_MAP_DIGEST, version: 44, from: 'watch' },
  },
  'company_map.entry_again': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person let an entry of the company map count again that was stopped because its source changed: as it was, or with the new name of a table or a column that they confirmed (`digestAfter` is another one then). `version` is null while somebody else still has to approve it.',
    sample: { entry: 'number/net-sales', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST, version: 45 },
  },
  'company_map.entry_taken_out': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person took an entry out of the company map. It does not count any more and can be brought back.',
    sample: { entry: 'object/invoice', digest: SAMPLE_MAP_DIGEST, digestAfter: null, version: 45 },
  },
  'company_map.entry_wanted_out': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person wants an entry out of the company map that counts, and somebody who may approve has to decide. Until then it counts as before.',
    sample: { entry: 'thing/client', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST, version: null },
  },
  'company_map.entry_kept': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person decided that an entry of the company map stays, although somebody wanted it out.',
    sample: { entry: 'thing/client', digest: SAMPLE_MAP_DIGEST, digestAfter: SAMPLE_MAP_DIGEST, version: null },
  },
  'company_map.entry_brought_back': {
    targetType: 'organization',
    details: CompanyEntryChanged,
    description: 'A person brought an entry back that was out of the company map. It is a draft again.',
    sample: { entry: 'object/invoice', digest: null, digestAfter: SAMPLE_MAP_DIGEST, version: null },
  },
  'company_map.changes_answered': {
    targetType: 'organization',
    details: z.strictObject({ source: SourceKey, same: Count, right: Count, again: Count, entries: Count, version: Count.nullable() }),
    description: 'A person said what changes of a source mean for the company map: so many things are the `same` under another name, for so many the entries are `right` as they are, and so many were taken back in the source (`again`). `entries` give an answer because of it; each of them that had been stopped has a row `company_map.entry_again` of its own.',
    sample: { source: 'erp', same: 1, right: 0, again: 0, entries: 3, version: 45 },
  },
  'company_map.paper_changes_answered': {
    targetType: 'organization',
    details: z.strictObject({ file: Uuid, right: Count, again: Count, entries: Count, version: Count.nullable() }),
    description: 'A person said what a changed document of Knowledge means for the entries of the company map that rest on it: so many changes leave the entries `right` as they are, and so many were taken back in the document (`again`). `entries` give an answer because of it; each of them that had stopped has a record of its own. `file` is the document. No word of it is kept.',
    sample: { file: '0199a1b2-0000-7000-8000-000000000001', right: 1, again: 0, entries: 2, version: 45 },
  },
  'company_map.source_looked_at': {
    targetType: 'organization',
    details: z.strictObject({ source: SourceKey }),
    description: 'A person had the tables of a source read again before their turn, to see whether the entries of the company map are still right.',
    sample: { source: 'erp' },
  },
  'company_map.repair_asked': {
    targetType: 'organization',
    details: z.strictObject({ source: SourceKey, asked: Count, found: Count }),
    description: 'A person asked the agent for the new names of columns and tables that are gone in a source: about how many it was asked, and for how many it found one. Nothing in the company map changed by it: a person says afterwards that it is the same.',
    sample: { source: 'erp', asked: 2, found: 1 },
  },
  'company_map.entry_tried': {
    targetType: 'organization',
    details: z.strictObject({ entry: CompanyEntryName, from: ProgramOfMap, passed: Count, failed: Count, notKnown: Count }),
    description: 'An entry of the company map was checked by a person who pressed Try it (`from` is `try`) or by a program: how many checks passed, failed, and could not be made. No value of a source is kept.',
    sample: { entry: 'number/net-sales', from: 'try', passed: 3, failed: 0, notKnown: 1 },
  },
  'company_map.number_asked': {
    targetType: 'api_token',
    details: z.strictObject({ entry: CompanyEntryName, from: z.iso.date().nullable(), to: z.iso.date().nullable(), by: z.array(z.string().max(140)).max(API_TOKEN_NUMBER_LIMITS.by), reason: z.enum([...COMPANY_MAP_VALUE_REASONS, 'not_possible']).nullable(), version: z.iso.datetime({ offset: true }).nullable() }),
    description: 'A program asked for the value of a number of the company map with an API token: for which days, split by what, and with which version of the map. `reason`: why it got none, such as `not_chosen` for a number that nobody chose for this token. The value is nowhere.',
    sample: { entry: 'number/turnover', from: '2026-12-01', to: '2026-12-31', by: ['customer.region'], reason: null, version: '2026-12-30T09:12:44.120Z' },
  },
  'company_map.files_given': {
    targetType: 'organization',
    details: z.strictObject({ entries: Count }),
    description: 'A person or a program got the company map as files: how many entries stand in them. They hold what was approved and what this person may see.',
    sample: { entries: 348 },
  },
  'company_map.home_chosen': {
    targetType: 'organization',
    details: z.strictObject({ repositoryId: z.uuid(), again: z.boolean() }),
    description: 'A person who may approve, and who may ask every source, chose a repository as the home of the company map: everybody who may read that repository reads the whole map from now on. `again`: it had another one before.',
    sample: { repositoryId: '00000000-0000-4000-8000-000000000001', again: false },
  },
  'company_map.home_left': {
    targetType: 'organization',
    details: z.strictObject({ repositoryId: z.uuid() }),
    description: 'A person took the home of the company map away. The files stay in the repository, and nothing of the map comes there any more.',
    sample: { repositoryId: '00000000-0000-4000-8000-000000000001' },
  },
  'company_map.home_read': {
    targetType: 'organization',
    details: z.strictObject({ commit: CommitSha, files: Count, gone: Count }),
    description: 'A commit in the home of the company map came in: so many files were read, and so many entries have none any more. What they say waits as a draft (`company_map.drafts_put`) until a person decides.',
    sample: { commit: '3f2a9c1e5b7d4c8a9e0f1b2c3d4e5f6a7b8c9d0e', files: 3, gone: 0 },
  },
  'company_map.home_pull_request': {
    targetType: 'organization',
    details: z.strictObject({ number: z.number().int().min(1), entries: Count, isNew: z.boolean() }),
    description: 'What people approved went into the home of the company map as a pull request (`isNew`), or as a further commit of the one that is open. It is about so many entries, and a person merges it.',
    sample: { number: 41, entries: 2, isNew: true },
  },
  'company_map.drafts_put': {
    targetType: 'organization',
    details: z.strictObject({ from: ProgramOfMap, added: Count, updated: Count, proposed: Count, unchanged: Count, stayRemoved: Count }),
    description: 'A person or a program put drafts into the company map: how many are new, changed, waiting beside what a person wrote, as before, or still out because somebody took them out. None of them counts before a person approves it.',
    sample: { from: 'dbt', added: 31, updated: 2, proposed: 1, unchanged: 204, stayRemoved: 3 },
  },
  'company_map.given': {
    targetType: 'organization',
    details: z.strictObject({ projectId: Uuid, entries: z.array(CompanyEntryName).max(100), added: Count, proposed: Count, unchanged: Count }),
    description: 'A person gave entries of a Studio project to the company map (`entries`, at most 100 of them): how many are new drafts there, wait beside what the map says already, or say the same. None of them counts before another person approves it.',
    sample: { projectId: '0192f0c1-1111-7000-8000-000000000002', entries: ['number/discount', 'object/order'], added: 1, proposed: 1, unchanged: 0 },
  },
  'company_map.note_decided': {
    targetType: 'organization',
    details: z.strictObject({ entry: CompanyEntryName, from: z.enum(['note', 'term']), right: z.enum(COMPANY_NOTE_CHOICES) }),
    description: 'A person said which is right of an entry of the company map and a note on a database, or a term of Specs, that says something else: the `entry`, `this` one (its words are a draft of the entry now), or `both`. No words of either are kept here.',
    sample: { entry: 'word/active-customer', from: 'term', right: 'entry' },
  },
  'company_map.note_asked': {
    targetType: 'organization',
    details: z.strictObject({ entry: CompanyEntryName, from: z.enum(['note', 'term']) }),
    description: 'A person asked whoever wrote a note on a database, or a term of Specs, whether it is still right, because an entry of the company map says something else.',
    sample: { entry: 'word/active-customer', from: 'note' },
  },
  'company_map.went_back': {
    targetType: 'organization',
    details: z.strictObject({ to: Count, version: Count, chosen: z.boolean(), entries: Count, new: Count, changed: Count, outdated: Count, gone: Count }),
    description: 'A person went back to an earlier version of the company map (`to`), which made a new one: how many entries count again, say something else, are outdated again, or count no more. `chosen`: only these, and not all.',
    sample: { to: 31, version: 33, chosen: false, entries: 4, new: 1, changed: 2, outdated: 0, gone: 1 },
  },
  'company_map.settings_changed': {
    targetType: 'organization',
    details: z.strictObject({ peopleForFinal: z.strictObject({ from: Count, to: Count }).optional(), otherTools: z.strictObject({ from: z.boolean(), to: z.boolean() }).optional() }),
    description: 'A person changed how many people have to approve an entry of the company map about an action that cannot be taken back (`peopleForFinal`), or whether other AI tools may read the map and ask the sources with it (`otherTools`).',
    sample: { peopleForFinal: { from: 2, to: 3 } },
  },
  'company_map.approved_fast': {
    targetType: 'organization',
    details: z.strictObject({ count: Count, seconds: Count }),
    description: 'A person approved very many entries of the company map in a very short time.',
    sample: { count: 50, seconds: 120 },
  },
} as const satisfies Record<string, AuditActionSpec>

export type AuditAction = keyof typeof AUDIT_ACTIONS

/** The `details` type of an action. */
export type AuditDetailsOf<A extends AuditAction> = z.infer<(typeof AUDIT_ACTIONS)[A]['details']>

export const AUDIT_ACTION_NAME = /^[a-z_]+(\.[a-z_]+)+$/

export function isAuditAction(value: unknown): value is AuditAction {
  return typeof value === 'string' && Object.hasOwn(AUDIT_ACTIONS, value)
}

export function auditActionSpec(action: AuditAction): AuditActionSpec {
  return AUDIT_ACTIONS[action]
}

/** The catalogue as a Markdown table (docs/cloud/audit-log.md, `bun scripts/audit.ts catalogue --markdown`). */
export function catalogueMarkdown(): string {
  const rows = (Object.entries(AUDIT_ACTIONS) as Array<[string, AuditActionSpec]>).map(([action, spec]) => {
    const keys = Object.keys((spec.details as z.ZodObject).shape ?? {})
    const details = keys.length > 0 ? keys.map((k) => `\`${k}\``).join(', ') : '(none)'
    const activity = spec.activity ? `\`${spec.activity.verb}\` (${spec.activity.visibility})` : ''
    return `| \`${action}\` | ${spec.targetType ? `\`${spec.targetType}\`` : 'varies'} | ${details} | ${activity} | ${spec.description} |`
  })
  return ['| Action | Target | Details | Activity | What it records |', '|---|---|---|---|---|', ...rows].join('\n')
}
