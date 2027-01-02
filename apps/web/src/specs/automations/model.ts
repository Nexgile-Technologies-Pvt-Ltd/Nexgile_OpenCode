/**
 * The words and the form of a project's automations (SAG-04 step 8), without React so the tests read them directly:
 *
 * - a trigger, an action, a state and a run in words (`{ key, values }` for `t`), a schedule through the desktop's
 *   `describeSchedule`, so both apps say "Every weekday at 09:00" the same way;
 * - the editor's draft (`draftOf`) and the body it sends (`bodyOf`), checked with the shapes platform-api checks
 *   (`@nexgile/platform-client`); a field that fails is named, and the server still decides every save;
 * - the sentence of a failed call (`automationProblem`): a risky setting, a field, an action that cannot be
 *   automated, a stale edit; anything else as `specsProblem` words it.
 * - AUTO-1.3: an `agent_prompt` action's tools (the project agent's Specs tools, reads then writes, each Allow, Confirm
 *   or Deny; the body names only those that differ from their default), the calls of a run that waited for a person
 *   (`pendingCallProblem`, `callArgumentLines`) and whose conversation a run is (`agentChatOf`).
 * - AUTO-2.2: a Recommended entry's trigger in words, which repositories it may still be added for, what an update to
 *   its newer version changes (`updateChanges`) and the sentences of a failed Add or update.
 * - AUTO-3: an automation's one to five triggers (the draft's first trigger and `moreTriggers`; a field of another
 *   trigger is named `triggers.<n>.<field>`), all of them in words (`triggersText`), and a Test: the records it may
 *   pick, which trigger a run came from, and the sentence of a failed Test (`testProblem`).
 *
 * Nothing here shows a webhook header value, a secret, a prompt of another person or a URL path: a webhook is named by
 * its host.
 */
import {
  AGENT_PROMPT_CONFIRM_ONLY_TOOL_NAMES,
  AGENT_PROMPT_NAMED_ONLY_TOOL_NAMES,
  AGENT_PROMPT_PROGRAMME_TOOL_NAMES,
  AGENT_PROMPT_READ_TOOL_NAMES,
  AGENT_PROMPT_WRITE_TOOL_NAMES,
  AgentPromptSkill,
  AUTOMATION_DOCUMENT_KINDS,
  AUTOMATION_LIMITS,
  BranchGlob,
  AUTOMATION_PERMISSION_MODES,
  AUTOMATION_RUN_ERROR_CODES,
  AGENT_WORKS_LABEL,
  AUTOMATION_LABEL_STARTER_ROLES,
  AUTOMATION_PHASES,
  AUTOMATION_TRIGGER_TYPES,
  AUTOMATION_WORK_ITEM_STATUSES,
  AutomationAction,
  AutomationName,
  AutomationRestrictions,
  AutomationTrigger,
  AutomationTriggers,
  DEFAULT_AUTOMATION_RESTRICTIONS,
  RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS,
  AGENT_JOB_ERRORS,
  type AgentJobErrorCode,
  CLOUD_RUN_ERRORS,
  type CloudRunErrorCode,
  SecretRef,
  jobFieldsMissing,
  webhookHostNotAllowed,
  webhookHostUnnamed,
  WebhookUrl,
  buildsLabeledItems,
  labelWords,
  testRecordTypeOf,
  type AgentPromptToolPolicy,
  type ModelWord,
  type Automation,
  type AutomationActionType,
  type AutomationEffectivePermissions,
  type AutomationPendingCall,
  type AutomationPendingCallStatus,
  type AutomationPermissionMode,
  type AutomationRun,
  type AutomationRunStatus,
  type AutomationSkipReason,
  type AutomationTestRecord,
  type AutomationTestRecordType,
  type AutomationTriggerType,
  type AutomationsPause,
  type GitProvider,
  type RecommendedAutomation,
  type SpecsRole,
  type PlatformClient,
  type WorkItemType,
} from '@nexgile/platform-client'
import { describeSchedule } from '@nexgile/shared/automations/schedule-describe'
import { amountText, readAmount, readWhole } from '../typed-numbers'
import { dateTimeFormat, formatDollars, listFormat } from '../../format'
import { serverNow } from '../../server-clock'
import { DOCUMENT_KIND_KEYS, TRIGGER_NAMES } from '../../shell/trigger-names'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'
import { everyPage, pageAt } from '../every-page'
import { ITEM_TYPE_KEYS, STATUS_KEYS as WORK_ITEM_STATUS_KEYS } from '../items/model'
import { BUG_STATUS_KEYS } from '../tests/bugs-model'
import { STATUS_KEYS as TEST_CASE_STATUS_KEYS } from '../tests/model'
import { feedbackItemPath, isDocumentKind, ownDocPath, releasePath, specPath, testBugPath, testCasePath, testRunPath } from '../paths'
import { byName } from '../by-name'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

type DocumentKind = (typeof AUTOMATION_DOCUMENT_KINDS)[number]
type WorkItemStatus = (typeof AUTOMATION_WORK_ITEM_STATUSES)[number]
export type LabelStarterRole = (typeof AUTOMATION_LABEL_STARTER_ROLES)[number]

/** Runs read per page of an automation's history. */
export const RUNS_PAGE_SIZE = 25
/** The automation, its runs and a run are read again this often while a run is going. */
export const AUTOMATIONS_POLL_MS = 5_000
/** While none is going: a run that a trigger or a colleague started shows after this long, or when the person comes back to the tab. */
export const AUTOMATIONS_REFRESH_MS = 30_000

export interface RunsShown {
  items: AutomationRun[]
  nextCursor: string | null
}

/** The history after its first page was read again: the older pages a person opened stay under it. */
export function runsReadAgain(shown: RunsShown, first: RunsShown): RunsShown {
  const oldest = first.items.at(-1)
  if (!oldest || first.nextCursor === null || shown.items.length <= RUNS_PAGE_SIZE) return first
  const from = shown.items.findIndex((run) => run.id === oldest.id)
  // so many new runs that the two pages no longer meet: only what was read is sure
  return from < 0 ? first : { items: [...first.items, ...shown.items.slice(from + 1)], nextCursor: shown.nextCursor }
}

/** The kinds of agent job an automation may start (SAG-01's registry marks them automatable). */
export const AUTOMATABLE_JOB_KINDS = ['refine', 'analyze_requirements', 'check_against_code'] as const

/** The documents an agent job may work on (SAG-01's targets). */
export const JOB_TARGETS = ['requirements', 'bugfix', 'design', 'tasks', 'steering-product', 'steering-tech', 'steering-structure'] as const

/** The hosts that only tell of every push through a webhook. */
const HOST_HINTS: Readonly<Partial<Record<GitProvider, { branches: string; releaseBranches: string }>>> = {
  gitlab: { branches: 'specs.automations.editor.branchesHintGitLab', releaseBranches: 'specs.automations.editor.releaseBranchesHintGitLab' },
  azure_devops: { branches: 'specs.automations.editor.branchesHintAzureDevOps', releaseBranches: 'specs.automations.editor.releaseBranchesHintAzureDevOps' },
  bitbucket: { branches: 'specs.automations.editor.branchesHintBitbucket', releaseBranches: 'specs.automations.editor.releaseBranchesHintBitbucket' },
}

/** What stands under the release branches of Code is pushed, for a host that only tells of every push through a webhook. */
export const releaseBranchesHostHintKey = (provider: GitProvider | undefined): string | null =>
  (provider && HOST_HINTS[provider]?.releaseBranches) ?? null

/** What stands under the branches of Code is pushed: only GitHub always tells of every push. */
export const branchesHintKey = (provider: GitProvider | undefined): string =>
  (provider && HOST_HINTS[provider]?.branches) ?? 'specs.automations.editor.branchesHint'

/** The names of the triggers that Specs has, out of the one list for both products (AUT-2). */
export const TRIGGER_TYPE_KEYS: Readonly<Record<AutomationTriggerType, string>> = TRIGGER_NAMES

/** The phases an approval trigger's draft names (`kinds` may hold a kind that another trigger was given before it). */
export const phasesOf = (kinds: readonly DocumentKind[]) => AUTOMATION_PHASES.filter((p) => kinds.includes(p))

export const ACTION_TYPE_KEYS: Readonly<Record<AutomationActionType, string>> = {
  agent_job: 'specs.automations.actionType.agentJob',
  cloud_task: 'specs.automations.actionType.cloudTask',
  webhook: 'specs.automations.actionType.webhook',
  agent_prompt: 'specs.automations.actionType.agentPrompt',
}

// ── AUTO-1.3: the tools of an agent prompt ──────────────────────────────────

/** The project agent's Specs tools an `agent_prompt` policy names, in the editor's order: its reads, then its writes. */
export const AGENT_TOOLS: readonly string[] = [...AGENT_PROMPT_READ_TOOL_NAMES, ...AGENT_PROMPT_WRITE_TOOL_NAMES]

export const isAgentWriteTool = (tool: string): boolean => (AGENT_PROMPT_WRITE_TOOL_NAMES as readonly string[]).includes(tool)

/** RPO-8: a tool of which a person approves each call: it cannot be set to Allow, and is Deny until somebody sets it to Confirm. */
export const toolAlwaysAsks = (tool: string): boolean => (AGENT_PROMPT_CONFIRM_ONLY_TOOL_NAMES as readonly string[]).includes(tool)

/** SGN-4.2: a tool only a programme has a use for: another project's editor does not show it. */
export const isProgrammeTool = (tool: string): boolean => (AGENT_PROMPT_PROGRAMME_TOOL_NAMES as readonly string[]).includes(tool)

/**
 * A tool's policy when the action leaves it out: reads Allow, writes Confirm, one that always asks or that only a programme has Deny (as platform-api
 * decides). DFT-2: a difference is what a comment said before, so it has the policy of comments (`tools`: the action's).
 */
export function defaultToolPolicy(tool: string, tools: Readonly<Record<string, AgentPromptToolPolicy>> | null = null): AgentPromptToolPolicy {
  if (tool === 'report_difference') return tools && Object.hasOwn(tools, 'comment_on_document') ? tools.comment_on_document! : defaultToolPolicy('comment_on_document')
  return (AGENT_PROMPT_NAMED_ONLY_TOOL_NAMES as readonly string[]).includes(tool) ? 'deny' : isAgentWriteTool(tool) ? 'confirm' : 'allow'
}

export const TOOL_POLICY_KEYS: Readonly<Record<AgentPromptToolPolicy, string>> = {
  allow: 'specs.automations.toolPolicy.allow',
  confirm: 'specs.automations.toolPolicy.confirm',
  deny: 'specs.automations.toolPolicy.deny',
}

/** What each tool does, in words. */
const TOOL_KEYS: Readonly<Record<string, string>> = {
  whoami: 'specs.automations.tool.whoami',
  list_projects: 'specs.automations.tool.listProjects',
  list_work_items: 'specs.automations.tool.listWorkItems',
  list_done_work_items: 'specs.automations.tool.listDoneWorkItems',
  get_next_work_item: 'specs.automations.tool.getNextWorkItem',
  get_work_item: 'specs.automations.tool.getWorkItem',
  list_spec_documents: 'specs.automations.tool.listSpecDocuments',
  read_spec_document: 'specs.automations.tool.readSpecDocument',
  search_specs: 'specs.automations.tool.searchSpecs',
  search_knowledge: 'specs.automations.tool.searchKnowledge',
  read_knowledge_outline: 'specs.automations.tool.knowledgeOutline',
  read_knowledge_file: 'specs.automations.tool.readKnowledgeFile',
  list_knowledge_folders: 'specs.automations.tool.listKnowledgeFolders',
  view_knowledge_image: 'specs.automations.tool.viewKnowledgeImage',
  read_wireframe: 'specs.automations.tool.readWireframe',
  read_frames: 'specs.automations.tool.readFrames',
  read_chat_attachment: 'specs.automations.tool.readChatAttachment',
  list_skills: 'specs.automations.tool.listSkills',
  read_skill: 'specs.automations.tool.readSkill',
  list_terms: 'specs.automations.tool.listTerms',
  list_quality_questions: 'specs.automations.tool.listQualityQuestions',
  list_measurements: 'specs.automations.tool.listMeasurements',
  list_parity: 'specs.automations.tool.listParity',
  list_live_features: 'specs.automations.tool.listLiveFeatures',
  list_tracker_items: 'specs.automations.tool.listTrackerItems',
  read_tracker_item: 'specs.automations.tool.readTrackerItem',
  list_repository_templates: 'specs.automations.tool.listRepositoryTemplates',
  get_spec_impact: 'specs.automations.tool.getSpecImpact',
  read_spec_index: 'specs.automations.tool.readSpecIndex',
  list_open_points: 'specs.automations.tool.listOpenPoints',
  list_change_requests: 'specs.automations.tool.listChangeRequests',
  read_programme_state: 'specs.automations.tool.readProgrammeState',
  read_shared_chats: 'specs.automations.tool.readSharedChats',
  list_feedback_themes: 'specs.automations.tool.listFeedbackThemes',
  get_feedback_item: 'specs.automations.tool.getFeedbackItem',
  get_feedback_theme: 'specs.automations.tool.getFeedbackTheme',
  list_document_comments: 'specs.automations.tool.listDocumentComments',
  list_test_cases: 'specs.automations.tool.listTestCases',
  get_test_case: 'specs.automations.tool.getTestCase',
  get_code_coverage: 'specs.automations.tool.getCodeCoverage',
  get_code_index_status: 'specs.automations.tool.getCodeIndexStatus',
  read_code_file_as_rules: 'specs.automations.tool.readCodeFileAsRules',
  read_config_tables: 'specs.automations.tool.readConfigTables',
  open_repository: 'specs.automations.tool.openRepository',
  search_code_all: 'specs.automations.tool.searchCodeAll',
  open_code_release: 'specs.automations.tool.openCodeRelease',
  compare_code_releases: 'specs.automations.tool.compareCodeReleases',
  get_push_changes: 'specs.automations.tool.getPushChanges',
  list_linked_documents: 'specs.automations.tool.listLinkedDocuments',
  get_document_changes: 'specs.automations.tool.getDocumentChanges',
  list_backlinks: 'specs.automations.tool.listBacklinks',
  get_connections: 'specs.automations.tool.getConnections',
  suggest_spec_change: 'specs.automations.tool.suggestSpecChange',
  comment_on_document: 'specs.automations.tool.commentOnDocument',
  report_difference: 'specs.automations.tool.reportDifference',
  add_comment: 'specs.automations.tool.addComment',
  propose_document: 'specs.automations.tool.proposeDocument',
  write_programme_week: 'specs.automations.tool.writeProgrammeWeek',
  triage_feedback: 'specs.automations.tool.triageFeedback',
  update_feedback_theme: 'specs.automations.tool.updateFeedbackTheme',
  merge_feedback_themes: 'specs.automations.tool.mergeFeedbackThemes',
  // no automation may use these; an answer of the project agent, or a connected program, may wait with them (TRC-9)
  start_next_work_item: 'specs.automations.tool.startNextWorkItem',
  look_what_follows: 'specs.automations.tool.lookWhatFollows',
  update_work_item_status: 'specs.automations.tool.updateWorkItemStatus',
  create_work_item: 'specs.automations.tool.createWorkItem',
  update_work_item: 'specs.automations.tool.updateWorkItem',
  create_knowledge_note: 'specs.automations.tool.createKnowledgeNote',
  suggest_knowledge_change: 'specs.automations.tool.suggestKnowledgeChange',
  submit_feedback: 'specs.automations.tool.submitFeedback',
  create_feedback_theme: 'specs.automations.tool.createFeedbackTheme',
  record_topics: 'specs.automations.tool.recordTopics',
  record_requirement_cases: 'specs.automations.tool.recordRequirementCases',
  record_test_result: 'specs.automations.tool.recordTestResult',
  file_bug: 'specs.automations.tool.fileBug',
  check_platform_upgrade: 'specs.automations.tool.checkPlatformUpgrade',
  suggest_quality_targets: 'specs.automations.tool.suggestQualityTargets',
  suggest_measured_targets: 'specs.automations.tool.suggestMeasuredTargets',
  suggest_from_copy: 'specs.automations.tool.suggestFromCopy',
  propose_wireframe: 'specs.automations.tool.proposeWireframe',
  propose_test_links: 'specs.automations.tool.proposeTestLinks',
  propose_test_data: 'specs.automations.tool.proposeTestData',
  propose_drawing: 'specs.automations.tool.proposeDrawing',
  propose_summary: 'specs.automations.tool.proposeSummary',
  propose_parity: 'specs.automations.tool.proposeParity',
  propose_goal_links: 'specs.automations.tool.proposeGoalLinks',
  propose_difference_reasons: 'specs.automations.tool.proposeDifferenceReasons',
  propose_cutover: 'specs.automations.tool.proposeCutover',
  propose_closing: 'specs.automations.tool.proposeClosing',
  propose_merge: 'specs.automations.tool.proposeMerge',
  propose_question_sets: 'specs.automations.tool.proposeQuestionSets',
  propose_open_point: 'specs.automations.tool.proposeOpenPoint',
  propose_terms: 'specs.automations.tool.proposeTerms',
  propose_work_items: 'specs.automations.tool.proposeWorkItems',
  propose_work_item_changes: 'specs.automations.tool.proposeWorkItemChanges',
  propose_rename: 'specs.automations.tool.proposeRename',
  propose_move: 'specs.automations.tool.proposeMove',
  propose_structure: 'specs.automations.tool.proposeStructure',
  propose_delete: 'specs.automations.tool.proposeDelete',
  propose_contract: 'specs.automations.tool.proposeContract',
  propose_test_cases: 'specs.automations.tool.proposeTestCases',
  note_for_next_run: 'specs.automations.tool.noteForNextRun',
  note_only_on_paper: 'specs.automations.tool.noteOnlyOnPaper',
  read_run_page: 'specs.automations.tool.readRunPage',
  note_learning_patterns: 'specs.automations.tool.noteLearningPatterns',
  propose_improvement: 'specs.automations.tool.proposeImprovement',
}

/** A tool in words ("Comment on documents"); a tool the app does not know by its name. */
export function toolWords(tool: string, t: (key: string) => string): string {
  return Object.hasOwn(TOOL_KEYS, tool) ? t(TOOL_KEYS[tool]!) : tool
}

/** The editor's table: every tool of the project agent with its policy (the action's, else its default). */
export function toolsDraftOf(tools: Readonly<Record<string, AgentPromptToolPolicy>> | null | undefined): Record<string, AgentPromptToolPolicy> {
  const out: Record<string, AgentPromptToolPolicy> = {}
  for (const tool of AGENT_TOOLS) out[tool] = tools && Object.hasOwn(tools, tool) ? tools[tool]! : defaultToolPolicy(tool, tools)
  return out
}

/** What the body names: the tools set otherwise than their default, in the table's order (a tool the app does not know is left out). */
export function toolsBodyOf(tools: Readonly<Record<string, AgentPromptToolPolicy>>): Record<string, AgentPromptToolPolicy> {
  const out: Record<string, AgentPromptToolPolicy> = {}
  for (const tool of AGENT_TOOLS) if (Object.hasOwn(tools, tool) && tools[tool] !== defaultToolPolicy(tool, tools)) out[tool] = tools[tool]!
  return out
}

/** Characters as platform-api counts them (code points). */
export const charCount = (text: string): number => [...text].length

export const JOB_KIND_KEYS: Readonly<Record<(typeof AUTOMATABLE_JOB_KINDS)[number], string>> = {
  refine: 'specs.automations.jobKind.refine',
  analyze_requirements: 'specs.automations.jobKind.analyzeRequirements',
  check_against_code: 'specs.automations.jobKind.checkAgainstCode',
}

export const JOB_TARGET_KEYS: Readonly<Record<(typeof JOB_TARGETS)[number], string>> = {
  requirements: 'specs.automations.documentKind.requirements',
  bugfix: 'specs.automations.documentKind.bugfix',
  design: 'specs.automations.documentKind.design',
  tasks: 'specs.automations.documentKind.tasks',
  'steering-product': 'specs.automations.documentKind.steeringProduct',
  'steering-tech': 'specs.automations.documentKind.steeringTech',
  'steering-structure': 'specs.automations.documentKind.steeringStructure',
}

export { DOCUMENT_KIND_KEYS }

export const MODE_KEYS: Readonly<Record<AutomationPermissionMode, string>> = {
  safe: 'specs.automations.mode.safe',
  ask: 'specs.automations.mode.ask',
  'allow-all': 'specs.automations.mode.allowAll',
}

export const RUN_STATUS_KEYS: Readonly<Record<AutomationRunStatus, string>> = {
  queued: 'specs.automations.runStatus.queued',
  running: 'specs.automations.runStatus.running',
  waiting: 'specs.automations.runStatus.waiting',
  succeeded: 'specs.automations.runStatus.succeeded',
  failed: 'specs.automations.runStatus.failed',
  skipped: 'specs.automations.runStatus.skipped',
  canceled: 'specs.automations.runStatus.canceled',
}

/** Why a run was skipped, in a sentence. */
export const SKIP_REASON_KEYS: Readonly<Record<AutomationSkipReason, string>> = {
  run_as_no_access: 'specs.automations.errors.runAsNoAccess',
  run_as_left: 'specs.automations.errors.runAsLeft',
  daily_limit: 'specs.automations.errors.dailyLimit',
  org_hourly_limit: 'specs.automations.errors.orgHourlyLimit',
  loop_guard: 'specs.automations.errors.loopGuard',
  org_paused: 'specs.automations.errors.orgPaused',
  feature_disabled: 'specs.automations.errors.featureDisabled',
  automation_paused: 'specs.automations.errors.automationPaused',
  automation_disabled: 'specs.automations.errors.automationDisabled',
  quota_exceeded: 'specs.automations.errors.quotaExceeded',
  not_permitted: 'specs.automations.errors.notPermitted',
  awaiting_take_over: 'specs.automations.errors.awaitingTakeOver',
  no_linked_documents: 'specs.automations.errors.noLinkedDocuments',
  no_workspace: 'specs.automations.errors.noWorkspace',
  month_limit: 'specs.automations.errors.monthLimit',
  nothing_to_learn: 'specs.automations.errors.nothingToLearn',
  proposals_waiting: 'specs.automations.errors.proposalsWaiting',
}

/** Why a run failed or was canceled, for the codes SAG-04 writes itself (SAG-01's and HND-02's own read "the code"). */
export const RUN_ERROR_KEYS: Readonly<Record<(typeof AUTOMATION_RUN_ERROR_CODES)[number], string>> = {
  webhook_refused: 'specs.automations.errors.webhookRefused',
  webhook_rejected: 'specs.automations.runErrors.webhookRejected',
  webhook_unreachable: 'specs.automations.runErrors.webhookUnreachable',
  webhook_secret_missing: 'specs.automations.runErrors.webhookSecretMissing',
  invalid_action: 'specs.automations.runErrors.invalidAction',
  lost: 'specs.automations.runErrors.lost',
  run_error: 'specs.automations.runErrors.runError',
  org_paused: 'specs.automations.runErrors.orgPaused',
  project_archived: 'specs.automations.runErrors.projectArchived',
  project_read_only: 'specs.automations.runErrors.projectReadOnly',
  feature_disabled: 'specs.automations.runErrors.featureDisabled',
  approval_expired: 'specs.automations.runErrors.approvalExpired',
  chat_deleted: 'specs.automations.runErrors.chatDeleted',
}

/** The limits that keep a run's job or cloud task from starting, by the key the refusal names. */
const LIMIT_KEYS: Readonly<Record<string, string>> = {
  'specs.agent.daily_cost': 'specs.agent.errors.dailyCost',
  'specs.agent.daily_cost.held': 'specs.automations.runErrors.dayCostHeld',
  'specs.agent_jobs.daily': 'specs.agent.errors.jobsDaily',
  'runners.running.max': 'specs.agent.errors.runningLimit',
  'runner.seconds.monthly': 'specs.agent.errors.runnerTimeLimit',
}

/** A few codes of SAG-01 and HND-02 people meet often, in a sentence. */
const WORK_ERROR_KEYS: Readonly<Record<string, string>> = {
  budget_reached: 'specs.automations.runErrors.budgetReached',
  thread_stopped: 'specs.automations.runErrors.threadStopped',
  turn_failed: 'specs.automations.runErrors.turnFailed',
  runner_unavailable: 'specs.automations.runErrors.runnerUnavailable',
  running_limit: 'specs.agent.errors.runningLimit',
  runner_time_limit: 'specs.agent.errors.runnerTimeLimit',
  plan_limit: 'specs.agent.errors.planLimit',
  budget_ended: 'specs.agent.errors.budgetEnded',
  mistakes: 'specs.agent.errors.mistakes',
  invalid_target: 'specs.automations.runErrors.invalidTarget',
  refused: 'specs.automations.runErrors.refused',
  // the project's agent has no AI connection it can use (ACC-2's readiness)
  agent_not_ready: 'specs.agent.errors.agentNotReady',
  // the job was refused, as a person's own request would be
  job_running: 'specs.agent.errors.jobRunning',
  phase_gate: 'specs.agent.errors.phaseGate',
  phase_approved: 'specs.agent.errors.phaseApproved',
  document_too_large: 'specs.agent.errors.documentTooLarge',
  no_repository: 'specs.agent.errors.noRepository',
  ...LIMIT_KEYS,
}

const STATE_KEYS = {
  active: 'specs.automations.state.active',
  disabled: 'specs.automations.state.disabled',
  org_paused: 'specs.automations.state.orgPaused',
  project_read_only: 'specs.automations.state.projectReadOnly',
  run_as_no_access: 'specs.automations.state.pausedRunAsNoAccess',
  run_as_left: 'specs.automations.state.pausedRunAsLeft',
  failing: 'specs.automations.state.pausedFailing',
} as const

const SCHEDULE_KEYS = {
  everyMinute: 'specs.automations.trigger.schedule.everyMinute',
  everyMinutes: 'specs.automations.trigger.schedule.everyMinutes',
  hourly: 'specs.automations.trigger.schedule.hourly',
  daily: 'specs.automations.trigger.schedule.daily',
  weekdays: 'specs.automations.trigger.schedule.weekdays',
  weekly: 'specs.automations.trigger.schedule.weekly',
  monthly: 'specs.automations.trigger.schedule.monthly',
  custom: 'specs.automations.trigger.schedule.custom',
} as const

export type StateTone = 'good' | 'muted' | 'attention'

/** "Mon, Wed" in the locale (0 = Sunday). */
function dayNames(days: readonly number[], locale: string): string {
  const fmt = dateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
  // 2023-01-01 was a Sunday
  return days.map((d) => fmt.format(new Date(Date.UTC(2023, 0, 1 + d)))).join(', ')
}

function dateTime(iso: string | number, locale: string, timeZone?: string): string {
  const at = typeof iso === 'number' ? iso : Date.parse(iso)
  if (!Number.isFinite(at)) return String(iso)
  try {
    return dateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) }).format(new Date(at))
  } catch {
    return new Date(at).toISOString()
  }
}

/** Names joined for a sentence ("Requirements, Design"); `t` gives each name's words. */
function joined(keys: readonly string[], t: (key: string) => string): string {
  return keys.map((k) => t(k)).join(', ')
}

const phaseNames = (phases: ReadonlyArray<(typeof AUTOMATION_PHASES)[number]>, t: (key: string) => string): string => joined(phases.map((p) => DOCUMENT_KIND_KEYS[p]), t)

/**
 * A trigger in words. `t` translates the names inside (document kinds, statuses, a push beside its release branches);
 * `repositoryName` names a push's repository (its id when unknown).
 */
export function triggerWords(trigger: AutomationTrigger, locale: string, t: (key: string, values?: Record<string, string | number>) => string, repositoryName?: (id: string) => string | null): Words {
  switch (trigger.type) {
    case 'schedule': {
      const d = describeSchedule(trigger.cron)
      const timezone = trigger.timezone
      switch (d.kind) {
        case 'everyMinute':
          return { key: SCHEDULE_KEYS.everyMinute, values: { timezone } }
        case 'everyMinutes':
          return { key: SCHEDULE_KEYS.everyMinutes, values: { minutes: d.minutes, timezone } }
        case 'hourly':
          return { key: SCHEDULE_KEYS.hourly, values: { minute: d.minute, timezone } }
        case 'daily':
          return { key: SCHEDULE_KEYS.daily, values: { time: d.time, timezone } }
        case 'weekdays':
          return { key: SCHEDULE_KEYS.weekdays, values: { time: d.time, timezone } }
        case 'weekly':
          return { key: SCHEDULE_KEYS.weekly, values: { days: dayNames(d.days, locale), time: d.time, timezone } }
        case 'monthly':
          return { key: SCHEDULE_KEYS.monthly, values: { day: d.day, time: d.time, timezone } }
        default:
          return { key: SCHEDULE_KEYS.custom, values: { cron: trigger.cron, timezone } }
      }
    }
    case 'once':
      return { key: 'specs.automations.trigger.once', values: { when: dateTime(trigger.runAt, locale) } }
    case 'code_push': {
      // not read yet, or no longer connected to the project: its id says nothing to anybody
      const repository = repositoryName?.(trigger.repositoryId) ?? t('specs.automations.trigger.someRepository')
      // SYNC-1.1: a trigger that runs only for pushes that change a linked file says so
      const linked = trigger.linkedFilesOnly === true
      const push = ((): Words => {
        if (trigger.branches.length > 0) {
          const values = { repository, branches: trigger.branches.join(', ') }
          return linked ? { key: 'specs.automations.trigger.codePushLinked', values } : { key: 'specs.automations.trigger.codePush', values }
        }
        return linked ? { key: 'specs.automations.trigger.codePushDefaultLinked', values: { repository } } : { key: 'specs.automations.trigger.codePushDefault', values: { repository } }
      })()
      // RPO-14: release branches as well
      const releases = trigger.releaseBranches
      if (!releases) return push
      const branches = [...(releases.ofReleases ? [t('specs.automations.trigger.branchesOfReleases')] : []), ...releases.patterns].join(', ')
      return { key: 'specs.automations.trigger.codePushReleases', values: { push: t(push.key, push.values), branches } }
    }
    case 'document_created':
      return trigger.kinds?.length
        ? { key: 'specs.automations.trigger.documentCreatedKinds', values: { kinds: joined(trigger.kinds.map((k) => DOCUMENT_KIND_KEYS[k]), t) } }
        : { key: TRIGGER_TYPE_KEYS.document_created }
    case 'document_edited':
      return trigger.kinds?.length
        ? { key: 'specs.automations.trigger.documentEditedKinds', values: { kinds: joined(trigger.kinds.map((k) => DOCUMENT_KIND_KEYS[k]), t), minutes: trigger.quietMinutes } }
        : { key: 'specs.automations.trigger.documentEdited', values: { minutes: trigger.quietMinutes } }
    case 'work_item_created':
      return trigger.labels?.length ? { key: 'specs.automations.trigger.workItemCreatedLabels', values: { labels: trigger.labels.join(', ') } } : { key: TRIGGER_TYPE_KEYS.work_item_created }
    case 'work_item_labeled': {
      const labels = trigger.labels.map((name) => `“${name}”`).join(', ')
      const added: Words = trigger.labels.length > 1 ? { key: 'specs.automations.trigger.workItemLabeledAny', values: { labels } } : { key: 'specs.automations.trigger.workItemLabeled', values: { labels } }
      if (!trigger.itemTypes?.length) return added
      return { key: 'specs.automations.trigger.workItemLabeledTypes', values: { added: t(added.key, added.values), types: joined(trigger.itemTypes.map((x) => ITEM_TYPE_KEYS[x]), t) } }
    }
    case 'work_item_status': {
      const to = joined(trigger.to.map((s) => WORK_ITEM_STATUS_KEYS[s]), t)
      return trigger.from?.length
        ? { key: 'specs.automations.trigger.workItemStatusFrom', values: { from: joined(trigger.from.map((s) => WORK_ITEM_STATUS_KEYS[s]), t), to } }
        : { key: 'specs.automations.trigger.workItemStatus', values: { to } }
    }
    case 'knowledge_file_added':
    case 'knowledge_file_changed':
      return { key: TRIGGER_TYPE_KEYS[trigger.type] }
    case 'feedback_created':
      return { key: TRIGGER_TYPE_KEYS.feedback_created }
    case 'test_case_created':
      return { key: TRIGGER_TYPE_KEYS.test_case_created }
    case 'test_case_edited':
      return { key: 'specs.automations.trigger.testCaseEdited', values: { minutes: trigger.quietMinutes } }
    case 'test_run_completed':
      return { key: trigger.failedOnly ? 'specs.automations.trigger.testRunFailed' : TRIGGER_TYPE_KEYS.test_run_completed }
    case 'bug_reported':
      return { key: TRIGGER_TYPE_KEYS.bug_reported }
    case 'review_requested':
      return trigger.phases?.length ? { key: 'specs.automations.trigger.reviewRequestedOf', values: { phases: phaseNames(trigger.phases, t) } } : { key: TRIGGER_TYPE_KEYS.review_requested }
    case 'phase_approved':
      return trigger.phases?.length ? { key: 'specs.automations.trigger.phaseApprovedOf', values: { phases: phaseNames(trigger.phases, t) } } : { key: TRIGGER_TYPE_KEYS.phase_approved }
    case 'phase_reopened':
      return trigger.phases?.length ? { key: 'specs.automations.trigger.phaseReopenedOf', values: { phases: phaseNames(trigger.phases, t) } } : { key: TRIGGER_TYPE_KEYS.phase_reopened }
    case 'release_frozen':
      return { key: TRIGGER_TYPE_KEYS.release_frozen }
  }
}

/** AUTO-3: an automation's triggers (one before AUTO-3's API answered `triggers`). */
export function triggersOf(a: Pick<Automation, 'trigger'> & { triggers?: Automation['triggers'] }): AutomationTrigger[] {
  return a.triggers && a.triggers.length > 0 ? a.triggers : [a.trigger]
}

/** AUTO-3: every trigger of an automation in words, as one sentence of alternatives ("A, B, or C"). */
export function triggersText(
  triggers: readonly AutomationTrigger[],
  locale: string,
  t: (key: string, values?: Record<string, string | number>) => string,
  repositoryName?: (id: string) => string | null,
): string {
  const each = triggers.map((trigger) => {
    const w = triggerWords(trigger, locale, t, repositoryName)
    return t(w.key, w.values)
  })
  if (each.length < 2) return each[0] ?? ''
  return listFormat(locale, { style: 'long', type: 'disjunction' }).format(each)
}

/** A webhook's host (never its path or query, which may carry a token). */
export function webhookHost(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** An action in words: the agent job's kind, a cloud task, or the webhook's host. */
export function actionWords(action: AutomationAction, t: (key: string) => string): Words {
  switch (action.type) {
    case 'agent_job':
      return { key: 'specs.automations.action.agentJob', values: { kind: t(Object.hasOwn(JOB_KIND_KEYS, action.kind) ? JOB_KIND_KEYS[action.kind as keyof typeof JOB_KIND_KEYS] : 'specs.agent.panel.kindOther') } }
    case 'cloud_task':
      return { key: action.useTriggerWorkItem ? 'specs.automations.action.cloudTaskItem' : 'specs.automations.action.cloudTask' }
    case 'webhook':
      return typeof action.url === 'string'
        ? { key: 'specs.automations.action.webhook', values: { host: webhookHost(action.url) } }
        : { key: 'specs.automations.action.webhookSecret', values: { name: action.url.secretRef } }
    case 'agent_prompt':
      return { key: 'specs.automations.action.agentPrompt' }
  }
}

/** Whether an automation runs now, and if not, why: its words and tone. */
export function stateWords(a: Pick<Automation, 'state' | 'pausedReason'>): Words & { tone: StateTone } {
  if (a.state === 'active') return { key: STATE_KEYS.active, tone: 'good' }
  if (a.state === 'disabled') return { key: STATE_KEYS.disabled, tone: 'muted' }
  if (a.state === 'org_paused') return { key: STATE_KEYS.org_paused, tone: 'attention' }
  if (a.state === 'project_read_only') return { key: STATE_KEYS.project_read_only, tone: 'muted' }
  return { key: STATE_KEYS[a.pausedReason ?? 'failing'], tone: 'attention' }
}

/** AUTO-1: the codes of an `agent_prompt` run's answer (SAG-09's), in a sentence about the agent. */
const AGENT_ANSWER_ERROR_KEYS: Readonly<Record<string, string>> = {
  cost_limit: 'specs.automations.runErrors.budgetReached',
  timeout: 'specs.automations.runErrors.agentTimeout',
  turn_failed: 'specs.automations.runErrors.agentFailed',
  runner_unavailable: 'specs.automations.runErrors.runnerUnavailable',
  running_limit: 'specs.agent.errors.runningLimit',
  runner_time_limit: 'specs.agent.errors.runnerTimeLimit',
  plan_limit: 'specs.agent.errors.planLimit',
  budget_ended: 'specs.agent.errors.budgetEnded',
  mistakes: 'specs.agent.errors.mistakes',
  limit_reached: 'specs.automations.runErrors.agentFailed',
  model_away: 'specs.automations.runErrors.modelAway',
  code_unavailable: 'specs.agent.errors.codeUnavailable',
  context_full: 'specs.agent.chat.errors.contextFull',
}

/**
 * QAL-1: what a run was refused in the middle of its work, or before its job or cloud task had an id: the codes of `refusalEnd` and
 * `continuationRefusalEnd` (automations/actions/run.ts), which say of a run that began what `SKIP_REASON_KEYS` says of one that did not.
 */
const REFUSED_KEYS: Readonly<Record<string, string>> = {
  not_permitted: 'specs.automations.runErrors.notPermitted',
  no_workspace: 'specs.automations.runErrors.noWorkspace',
  quota_exceeded: 'specs.automations.runErrors.quotaExceeded',
  chat_full: 'specs.automations.runErrors.chatFull',
  item_closed: 'specs.cloudRun.errors.itemClosed',
  assigned_to_other: 'specs.automations.runErrors.assignedToOther',
  waits_for_open: 'specs.automations.runErrors.waitsForOpen',
  run_active: 'specs.automations.runErrors.runActive',
  unavailable: 'cloud.errors.unavailable',
}

/** Whether a run is an `agent_prompt` run's chat (its `threadRef` names the answer). */
const isAgentChatRun = (run: { threadRef?: AutomationRun['threadRef'] }): boolean => typeof run.threadRef?.agentChatMessageId === 'string'

/** Whether a run started an agent job, whose codes are SAG-01's. */
const isAgentJobRun = (run: { agentJobId?: AutomationRun['agentJobId'] }): boolean => typeof run.agentJobId === 'string'

/** Why a run ended as it did (null for one that succeeded or is going). */
export function runReasonWords(run: Pick<AutomationRun, 'status' | 'skippedReason' | 'errorCode' | 'webhookStatus'> & { threadRef?: AutomationRun['threadRef']; agentJobId?: AutomationRun['agentJobId'] }): Words | null {
  if (run.status === 'skipped') {
    // The code of a refused quota is the limit's key: what was used up, and when there is room again
    if (run.skippedReason === 'quota_exceeded' && run.errorCode && Object.hasOwn(LIMIT_KEYS, run.errorCode)) return { key: LIMIT_KEYS[run.errorCode]! }
    return run.skippedReason ? { key: SKIP_REASON_KEYS[run.skippedReason] } : null
  }
  if (run.status !== 'failed' && run.status !== 'canceled') return null
  const code = run.errorCode
  if (!code) return null
  if (code === 'webhook_rejected' && run.webhookStatus !== null) return { key: 'specs.automations.runErrors.webhookRejectedStatus', values: { status: run.webhookStatus } }
  if (isAgentChatRun(run) && Object.hasOwn(AGENT_ANSWER_ERROR_KEYS, code)) return { key: AGENT_ANSWER_ERROR_KEYS[code]! }
  if (isAgentJobRun(run) && code !== 'feature_disabled' && Object.hasOwn(AGENT_JOB_ERRORS, code)) return { key: AGENT_JOB_ERRORS[code as AgentJobErrorCode] }
  if (Object.hasOwn(RUN_ERROR_KEYS, code)) return { key: RUN_ERROR_KEYS[code as keyof typeof RUN_ERROR_KEYS] }
  if (Object.hasOwn(WORK_ERROR_KEYS, code)) return { key: WORK_ERROR_KEYS[code]! }
  // the sentence of a cloud task names the largest budget, which a run does not know
  if (code === 'budget_invalid') return { key: 'specs.automations.runErrors.budgetInvalid' }
  // a cloud task's own codes (HND-02's), in the words its panel on a work item uses
  if (typeof run.threadRef?.cloudRunId === 'string' && Object.hasOwn(CLOUD_RUN_ERRORS, code)) return { key: CLOUD_RUN_ERRORS[code as CloudRunErrorCode] }
  if (Object.hasOwn(REFUSED_KEYS, code)) return { key: REFUSED_KEYS[code]! }
  // what was refused before it began has no id that says what it was: the three say the same of the same code
  if (Object.hasOwn(CLOUD_RUN_ERRORS, code)) return { key: CLOUD_RUN_ERRORS[code as CloudRunErrorCode] }
  if (Object.hasOwn(AGENT_ANSWER_ERROR_KEYS, code)) return { key: AGENT_ANSWER_ERROR_KEYS[code]! }
  if (Object.hasOwn(AGENT_JOB_ERRORS, code)) return { key: AGENT_JOB_ERRORS[code as AgentJobErrorCode] }
  // a cost or quota refusal keeps its limit key as the code (`specs.agent.daily_cost`)
  if (code.includes('.')) return { key: 'specs.automations.runErrors.quotaExceeded' }
  return { key: 'specs.automations.runErrors.other', values: { code } }
}

export function runStatusTone(status: AutomationRunStatus): StateTone {
  if (status === 'succeeded') return 'good'
  // AUTO-1.2: a run waiting for a person needs one
  if (status === 'failed' || status === 'waiting') return 'attention'
  return 'muted'
}

/** Whether a run is still going (its page reads it again), also while it waits for a person (AUTO-1.2). */
export function runIsGoing(run: Pick<AutomationRun, 'status'>): boolean {
  return run.status === 'queued' || run.status === 'running' || run.status === 'waiting'
}

/** The banner of the organisation's Pause all: since when and who, or null. */
export function pauseWords(pause: AutomationsPause, locale: string, deletedName: string): Words | null {
  if (!pause) return null
  return { key: 'specs.automations.banner.paused', values: { when: dateTime(pause.pausedAt, locale), person: pause.pausedBy?.name ?? deletedName } }
}

// ── a run's page ────────────────────────────────────────────────────────────

function isWorkItemStatus(value: unknown): value is (typeof AUTOMATION_WORK_ITEM_STATUSES)[number] {
  return typeof value === 'string' && (AUTOMATION_WORK_ITEM_STATUSES as readonly string[]).includes(value)
}

/**
 * What started a run, from its summary (ids and short codes only): Run now by a person, a schedule's due time, a
 * push's commit, the end of a document's edits, a status change, another event of the project, or (SYNC-1.2) the first
 * check a person asked for when they added a Recommended automation.
 */
export function firedWords(run: Pick<AutomationRun, 'triggerSummary' | 'requestedBy'>, locale: string, t: (key: string) => string, deletedName: string): Words {
  const s = run.triggerSummary
  const type = typeof s.type === 'string' ? s.type : ''
  if (type === 'manual') return { key: 'specs.automations.run.firedManual', values: { person: run.requestedBy?.name ?? deletedName } }
  // SYNC-1.2: the first check of an automation added from a Recommended entry, asked for by the person who added it
  if (type === 'first_run') {
    const person = run.requestedBy?.name ?? deletedName
    return isCount(s.documents) && s.documents > 0
      ? { key: 'specs.automations.run.firedFirstRun', values: { person, count: s.documents } }
      : { key: 'specs.automations.run.firedFirstRunNoCount', values: { person } }
  }
  // AUTO-3: a person's Test on a record of the trigger's type
  if (s.test === true) {
    const recordType = Object.hasOwn(TRIGGER_TYPE_KEYS, type) ? testRecordTypeOf({ type: type as AutomationTriggerType }) : null
    return recordType
      ? { key: 'specs.automations.run.firedTest', values: { person: run.requestedBy?.name ?? deletedName, record: t(TEST_RECORD_TYPE_KEYS[recordType]) } }
      : { key: 'specs.automations.run.firedTestNoRecord', values: { person: run.requestedBy?.name ?? deletedName } }
  }
  if ((type === 'schedule' || type === 'once') && typeof s.dueAt === 'string') return { key: 'specs.automations.run.firedDue', values: { when: dateTime(s.dueAt, locale) } }
  // RPO-14: a push to a release branch names the branch
  if (type === 'code_push' && typeof s.commit === 'string' && typeof s.branch === 'string') return { key: 'specs.automations.run.firedPushOn', values: { branch: s.branch, commit: s.commit.slice(0, 12) } }
  if (type === 'code_push' && typeof s.commit === 'string') return { key: 'specs.automations.run.firedPush', values: { commit: s.commit.slice(0, 12) } }
  if (type === 'document_edited' && typeof s.lastEditAt === 'string') return { key: 'specs.automations.run.firedEdited', values: { when: dateTime(s.lastEditAt, locale) } }
  // FB-3: the message of Feedback by its key
  const feedbackKey = keyOf(s.feedback, 'FB')
  if (type === 'feedback_created' && feedbackKey) return { key: 'specs.automations.run.firedFeedback', values: { feedback: feedbackKey } }
  // TST-6: the case, run or bug by its key (a run has none)
  const caseKey = keyOf(s.case, 'TC')
  const bugKey = keyOf(s.bug, 'BUG')
  if (type === 'test_case_created' && caseKey) return { key: 'specs.automations.run.firedCaseCreated', values: { case: caseKey } }
  if (type === 'test_case_edited' && caseKey && typeof s.lastEditAt === 'string') return { key: 'specs.automations.run.firedCaseEdited', values: { case: caseKey, when: dateTime(s.lastEditAt, locale) } }
  if (type === 'test_run_completed' && isCount(s.pass) && isCount(s.fail)) {
    return { key: 'specs.automations.run.firedRunCompleted', values: { pass: s.pass, fail: s.fail, other: [s.blocked, s.skipped, s.invalid, s.untested].reduce<number>((n, v) => n + (isCount(v) ? v : 0), 0) } }
  }
  if (type === 'bug_reported' && bugKey) return { key: 'specs.automations.run.firedBugReported', values: { bug: bugKey } }
  // an approval names its phase
  const phase = AUTOMATION_PHASES.find((p) => p === s.phase)
  if (phase && Object.hasOwn(FIRED_PHASE_KEYS, type)) return { key: FIRED_PHASE_KEYS[type]!, values: { document: t(DOCUMENT_KIND_KEYS[phase]) } }
  if (type === 'work_item_status' && isWorkItemStatus(s.statusTo)) {
    const to = t(WORK_ITEM_STATUS_KEYS[s.statusTo])
    return isWorkItemStatus(s.statusFrom)
      ? { key: 'specs.automations.run.firedStatusFrom', values: { from: t(WORK_ITEM_STATUS_KEYS[s.statusFrom]), to } }
      : { key: 'specs.automations.run.firedStatus', values: { to } }
  }
  if (Object.hasOwn(TRIGGER_TYPE_KEYS, type)) return { key: 'specs.automations.run.firedEvent', values: { trigger: t(TRIGGER_TYPE_KEYS[type as AutomationTriggerType]) } }
  return { key: 'specs.automations.run.firedOther' }
}

const FIRED_PHASE_KEYS: Readonly<Record<string, string>> = {
  review_requested: 'specs.automations.run.firedReviewRequested',
  phase_approved: 'specs.automations.run.firedPhaseApproved',
  phase_reopened: 'specs.automations.run.firedPhaseReopened',
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** A key of a run's summary (`TC-12`, `BUG-3`, `FB-2`), or null for anything else. */
function keyOf(v: unknown, prefix: 'TC' | 'BUG' | 'FB'): string | null {
  return typeof v === 'string' && new RegExp(`^${prefix}-[1-9][0-9]{0,8}$`).test(v) ? v : null
}

/**
 * The page of the record a run's trigger names, with its words: the test case, the test run or the bug (TST-6), the message of
 * Feedback, or the frozen release (null for any other trigger, or a summary without them).
 */
export function firedRecordLink(run: Pick<AutomationRun, 'triggerSummary'>, orgSlug: string, projectKey: string): { href: string; key: string; values?: Record<string, string> } | null {
  const s = run.triggerSummary
  const type = typeof s.type === 'string' ? s.type : ''
  const caseKey = keyOf(s.case, 'TC')
  const bugKey = keyOf(s.bug, 'BUG')
  if ((type === 'test_case_created' || type === 'test_case_edited') && caseKey) return { href: testCasePath(orgSlug, projectKey, Number(caseKey.slice(3))), key: 'specs.automations.run.openCase', values: { case: caseKey } }
  if (type === 'bug_reported' && bugKey) return { href: testBugPath(orgSlug, projectKey, Number(bugKey.slice(4))), key: 'specs.automations.run.openBug', values: { bug: bugKey } }
  const feedbackKey = keyOf(s.feedback, 'FB')
  if (type === 'feedback_created' && feedbackKey) return { href: feedbackItemPath(orgSlug, projectKey, feedbackKey), key: 'specs.automations.run.openFeedback', values: { feedback: feedbackKey } }
  if (type === 'test_run_completed' && typeof s.testRunId === 'string' && /^[0-9a-f-]{36}$/i.test(s.testRunId)) return { href: testRunPath(orgSlug, projectKey, s.testRunId), key: 'specs.automations.run.openTestRun' }
  if (type === 'release_frozen' && typeof s.releaseId === 'string' && /^[0-9a-f-]{36}$/i.test(s.releaseId)) return { href: releasePath(orgSlug, projectKey, s.releaseId), key: 'specs.automations.run.openRelease' }
  return null
}

/**
 * AUTO-3: which of the automation's triggers started a run (1 for the first), when it has several and the run names
 * one that is still there with the run's type; null otherwise (Run now, one trigger, or the triggers changed since).
 */
export function firedTriggerNumber(run: Pick<AutomationRun, 'triggerSummary'>, triggers: readonly AutomationTrigger[]): number | null {
  const index = run.triggerSummary.triggerIndex
  if (triggers.length < 2 || typeof index !== 'number' || !Number.isInteger(index)) return null
  return triggers[index]?.type === run.triggerSummary.type ? index + 1 : null
}

/** A time of a run's page in the locale ("—" for none). */
export function runTime(iso: string | null, locale: string): string {
  return iso ? dateTime(iso, locale) : '—'
}

/** How long a run took ("1m 05s"), or null while it has not both started and finished. */
export function runDuration(run: Pick<AutomationRun, 'startedAt' | 'finishedAt'>): string | null {
  if (!run.startedAt || !run.finishedAt) return null
  const ms = Date.parse(run.finishedAt) - Date.parse(run.startedAt)
  if (!Number.isFinite(ms) || ms < 0) return null
  const seconds = Math.round(ms / 1000)
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
}

/** An amount in US dollars: two decimals, four below a cent. */
export const usdWords = (amount: number): string => formatDollars(amount)

/** What a run cost; null while that is open. One that ended well and cost nothing used a model that nobody entered a price for. */
export function runCostWords(run: Pick<AutomationRun, 'status' | 'costUsd'>, notKnown: string): string | null {
  if (run.costUsd === null) return null
  return run.costUsd === 0 && run.status === 'succeeded' ? notKnown : usdWords(run.costUsd)
}

/** One line of what a run was allowed: a label key and its value (already in words). */
export interface PermissionLine {
  key: string
  value: string
}

/** A tool's policy in a run. One that must be named to be there (creating system design documents) is left out of the run's tools when it was not: it was Deny. */
const runToolPolicy = (tools: AutomationEffectivePermissions['agentTools'], tool: string): string | undefined =>
  tools && !Object.hasOwn(tools, tool) && (AGENT_PROMPT_NAMED_ONLY_TOOL_NAMES as readonly string[]).includes(tool) ? 'deny' : tools?.[tool]

/**
 * What a run was allowed, line by line: the run-as person's role then, each action yes or no, the cloud task's mode,
 * the cost limit, the webhook hosts and the knowledge sources ("None" for none named: a run reaches no host and uses no
 * source).
 */
export function permissionLines(p: AutomationEffectivePermissions, t: (key: string) => string, roleKey: (role: string) => string | null, programme = false): PermissionLine[] {
  const yesNo = (v: boolean) => t(v ? 'specs.automations.run.yes' : 'specs.automations.run.no')
  const role = p.projectRole ? roleKey(p.projectRole) : null
  const mode = Object.hasOwn(MODE_KEYS, p.cloudTaskPermissionMode) ? t(MODE_KEYS[p.cloudTaskPermissionMode as AutomationPermissionMode]) : p.cloudTaskPermissionMode
  return [
    { key: 'specs.automations.run.permRole', value: role ? t(role) : (p.projectRole ?? t('specs.automations.run.noRole')) },
    { key: 'specs.automations.run.permAgentJob', value: yesNo(p.mayRunAgentJob) },
    { key: 'specs.automations.run.permCloudTask', value: yesNo(p.mayStartCloudTask) },
    { key: 'specs.automations.run.permWebhook', value: yesNo(p.maySendWebhook) },
    { key: 'specs.automations.run.permStatus', value: yesNo(p.mayChangeWorkItemStatus) },
    { key: 'specs.automations.run.permPullRequests', value: yesNo(p.mayOpenPullRequests) },
    { key: 'specs.automations.run.permMode', value: mode },
    { key: 'specs.automations.run.permMaxCost', value: usdWords(p.maxCostUsd) },
    { key: 'specs.automations.run.permHosts', value: p.webhookAllowedHosts.length ? p.webhookAllowedHosts.join(', ') : t('specs.automations.run.anyHost') },
    { key: 'specs.automations.run.permSources', value: p.allowedSourceSlugs.length ? p.allowedSourceSlugs.join(', ') : t('specs.automations.run.noSources') },
    // AUTO-1.3: an agent prompt run's tools as it ran them (the reads it may call are most of them: only the others are named)
    ...(p.mayRunAgentPrompt === undefined ? [] : [{ key: 'specs.automations.run.permAgentPrompt', value: yesNo(p.mayRunAgentPrompt) }]),
    ...(p.agentTools
      ? (['confirm', 'deny'] as const).map((policy) => {
          const tools = AGENT_TOOLS.filter((tool) => runToolPolicy(p.agentTools, tool) === policy && (programme || !isProgrammeTool(tool)))
          return { key: policy === 'confirm' ? 'specs.automations.run.permToolsConfirm' : 'specs.automations.run.permToolsDeny', value: tools.length ? tools.map((tool) => toolWords(tool, t)).join(', ') : t('specs.automations.run.noTools') }
        })
      : []),
  ]
}

/** The cloud run of a cloud task run (`threadRef.cloudRunId`), or null. */
export function cloudRunIdOf(run: Pick<AutomationRun, 'threadRef'>): string | null {
  const id = run.threadRef?.cloudRunId
  return typeof id === 'string' && id ? id : null
}

/** Who may do what here, from the person's role on the project (the server still decides every call). */
export function rightsOf(role: SpecsRole | null | undefined): { canManage: boolean; canSetRisky: boolean } {
  return { canManage: role === 'owner' || role === 'admin' || role === 'editor', canSetRisky: role === 'owner' || role === 'admin' }
}

/** Whether the automation is on and not paused (Turn off shows); a paused one is still enabled, and Turn on ends the pause. */
export function isTurnedOn(a: Pick<Automation, 'enabled' | 'state'>): boolean {
  return a.enabled && a.state !== 'paused'
}

/** Whether `userId` is the member asked to press Take over. */
export function mayTakeOver(a: Pick<Automation, 'pendingRunAs'>, userId: string | null | undefined): boolean {
  return Boolean(userId && a.pendingRunAs && a.pendingRunAs.userId === userId)
}

/** An automation that is on although nothing starts it any more: its one set time, or each of them, is past. */
export function timeIsPast(a: Pick<Automation, 'state' | 'trigger' | 'nextRunAt'> & { triggers?: Automation['triggers'] }): boolean {
  return a.state === 'active' && a.nextRunAt === null && triggersOf(a).every((x) => x.type === 'once')
}

/**
 * What a request to press Take over changes (rules.ts `nextRunAs`): `person`, the runs keep the person before until then;
 * `limits`, they keep the narrower limits that this person agreed to; `paused`, nobody runs it until then. Null: nobody
 * is asked.
 */
export function pendingTakeOver(a: Pick<Automation, 'pendingRunAs' | 'runAs' | 'state'>): 'person' | 'limits' | 'paused' | null {
  if (!a.pendingRunAs) return null
  if (!a.runAs || a.state === 'paused') return 'paused'
  return a.pendingRunAs.userId === a.runAs.userId ? 'limits' : 'person'
}

const PENDING_WORDS = {
  person: { you: 'specs.automations.detail.askedYou', other: 'specs.automations.detail.pending' },
  limits: { you: 'specs.automations.detail.askedYouLimits', other: 'specs.automations.detail.pendingLimits' },
  paused: { you: 'specs.automations.detail.askedYouPaused', other: 'specs.automations.detail.pendingPaused' },
} as const

/** Who is asked to press Take over, and what the runs do until then; other words for that person. Null: nobody is asked. */
export function pendingWords(a: Pick<Automation, 'pendingRunAs' | 'runAs' | 'state'>, isMe: boolean, deleted: string): Words | null {
  const kind = pendingTakeOver(a)
  return kind && { key: PENDING_WORDS[kind][isMe ? 'you' : 'other'], values: { person: a.pendingRunAs?.name ?? deleted, current: a.runAs?.name ?? deleted } }
}

/** The triggers that come with a work item (a cloud task may work on it). */
export function hasTriggerWorkItem(type: AutomationTriggerType): boolean {
  return type === 'work_item_created' || type === 'work_item_labeled' || type === 'work_item_status'
}

/**
 * What the draft's agent job must be given, whether or not it is by now: its spec, when what fires one of the triggers
 * has none (TST-6), and the document of a Refine, when nothing that fires them, or a spec of its own, says which.
 */
export function draftJobNeeds(d: AutomationDraft): { spec: boolean; document: boolean } {
  const triggers = [d, ...d.moreTriggers].map((x) => ({ type: x.triggerType, kinds: x.kinds }))
  const missing = (action: { target?: string; specId?: string }) => jobFieldsMissing(triggers, { type: 'agent_job', kind: d.jobKind, ...action } as AutomationAction)
  return {
    spec: missing(d.target ? { target: d.target } : {}).includes('specId'),
    document: missing(d.jobSpecId ? { specId: d.jobSpecId } : {}).includes('target'),
  }
}

/** AUTO-3: whether one of the draft's triggers comes with a work item. */
export function draftHasTriggerWorkItem(d: Pick<AutomationDraft, 'triggerType' | 'moreTriggers'>): boolean {
  return [d.triggerType, ...d.moreTriggers.map((m) => m.triggerType)].some(hasTriggerWorkItem)
}

// ── the editor ──────────────────────────────────────────────────────────────

export interface HeaderDraft {
  name: string
  value: string
  /** The value names an organisation secret (PLT-09); its value is read when the run sends. */
  secret: boolean
}

/** One trigger's fields as the form holds them (text for numbers and lists). */
export interface TriggerDraft {
  triggerType: AutomationTriggerType
  cron: string
  timezone: string
  /** `YYYY-MM-DDTHH:mm` in the browser's timezone (a `datetime-local` input). */
  runAt: string
  repositoryId: string
  /** One name or glob per line. */
  branches: string
  /** SYNC-1.1: a code push trigger runs only for pushes that change a file a document links. */
  linkedFilesOnly: boolean
  /** AUT-2: a run of tests starts it only when a case failed or was blocked. */
  failedOnly: boolean
  /** RPO-14: release branches are checked as well: those the project's releases name, and those a pattern matches (one per line). */
  releaseBranches: boolean
  ofReleases: boolean
  releasePatterns: string
  kinds: DocumentKind[]
  quietMinutes: string
  /** A work item trigger's spec ('' any). */
  specId: string
  /** One per line. */
  labels: string
  /** CWK-6: a label trigger's phase ('' any) and the items' types (none: any). */
  phaseId: string
  itemTypes: WorkItemType[]
  /** CWK-6: who may start the agent with the label: the project's roles, and members by id. */
  starterRoles: LabelStarterRole[]
  starterPeople: string[]
  statusFrom: WorkItemStatus[]
  statusTo: WorkItemStatus[]
  /** A feedback trigger's theme, kept as it was ('' any). */
  themeId: string
}

/** The editor's fields as the form holds them: the first trigger's fields, and AUTO-3's other triggers. */
export interface AutomationDraft extends TriggerDraft {
  name: string
  /** AUTO-3: the triggers after the first (up to `AUTOMATION_LIMITS.triggers - 1`). */
  moreTriggers: TriggerDraft[]
  actionType: AutomationActionType
  jobKind: string
  /** '' the trigger's document. */
  target: string
  /** '' the trigger's spec. */
  jobSpecId: string
  /** An agent job's document, kept as it was. */
  documentId: string
  instruction: string
  prompt: string
  useTriggerWorkItem: boolean
  /** The webhook's address, or with `urlSecret` the name of the organisation's secret that holds it. */
  url: string
  urlSecret: boolean
  method: 'POST' | 'PUT'
  headers: HeaderDraft[]
  bodyTemplate: string
  /** AUTO-1.3: an `agent_prompt` action's instructions, its project skill by name ('' none) and every tool's policy. */
  agentInstructions: string
  agentSkill: string
  /** SYNC-5: the knowledge file the instructions check against, by id ('' none). */
  agentKnowledgeFile: string
  agentTools: Record<string, AgentPromptToolPolicy>
  /** CWK-7: how hard its work is; '' nobody chose one here: Recommended, or what its skill or its item says (`modelIsSaidBy`). */
  modelWord: ModelWord | ''
  maxCostUsdPerRun: string
  maxRunsPerDay: string
  /** LRN-1: what all its runs of a month may cost ('' no limit). */
  maxCostUsdPerMonth: string
  /** CWK-6: of an automation that builds the items its label is put on: what a day may cost, and how many items at once ('' no limit). */
  maxCostUsdPerDay: string
  maxAtOnce: string
  /** CWK-6: items start only between two times of the day (`HH:mm`) in a time zone. */
  hoursOn: boolean
  hoursFrom: string
  hoursTo: string
  hoursTimezone: string
  cloudTaskPermissionMode: AutomationPermissionMode
  mayChangeWorkItemStatus: boolean
  mayOpenPullRequests: boolean
  /** One per line. */
  webhookAllowedHosts: string
  /** One per line. */
  allowedSourceSlugs: string
  runAsUserId: string
}

/** The editor's fields a problem can be shown under. */
export const DRAFT_FIELDS = [
  'name',
  'triggerType',
  'cron',
  'timezone',
  'runAt',
  'repositoryId',
  'branches',
  'releasePatterns',
  'kinds',
  'quietMinutes',
  'labels',
  'starterRoles',
  'statusTo',
  'jobKind',
  'jobSpecId',
  'target',
  'instruction',
  'prompt',
  'url',
  'headers',
  'bodyTemplate',
  'agentInstructions',
  'agentSkill',
  'agentKnowledgeFile',
  'agentTools',
  'maxCostUsdPerRun',
  'maxRunsPerDay',
  'maxCostUsdPerDay',
  'maxCostUsdPerMonth',
  'maxAtOnce',
  'hoursFrom',
  'hoursTo',
  'hoursTimezone',
  'webhookAllowedHosts',
  'allowedSourceSlugs',
  'runAsUserId',
] as const
export type DraftField = (typeof DRAFT_FIELDS)[number]

/** The fields of a trigger, in the form's order. */
export const TRIGGER_FIELDS = ['triggerType', 'cron', 'timezone', 'runAt', 'repositoryId', 'branches', 'releasePatterns', 'kinds', 'quietMinutes', 'labels', 'starterRoles', 'statusTo'] as const satisfies readonly DraftField[]
export type TriggerField = (typeof TRIGGER_FIELDS)[number]

/** AUTO-3: a field of the trigger at `n` (1 to 4: the first trigger's fields are named alone). */
export type MoreTriggerField = `triggers.${number}.${TriggerField}`
/** A field a problem is shown under: one of the form's, or one of another trigger's. */
export type FieldKey = DraftField | MoreTriggerField

/** The field `field` of the trigger at `index` (0: the first trigger's own name). */
export const triggerFieldKey = (index: number, field: TriggerField): FieldKey => (index === 0 ? field : `triggers.${index}.${field}`)

/** Which trigger and field a key names (index 0 for the first trigger's and every other field). */
export function fieldKeyParts(key: FieldKey): { index: number; field: DraftField } {
  const m = /^triggers\.(\d+)\.(\w+)$/.exec(key)
  return m ? { index: Number(m[1]), field: m[2] as DraftField } : { index: 0, field: key as DraftField }
}

/** The label of each field, for "Check <field>". */
export const FIELD_LABEL_KEYS: Readonly<Record<DraftField, string>> = {
  name: 'specs.automations.editor.name',
  triggerType: 'specs.automations.editor.triggerType',
  cron: 'specs.automations.editor.cron',
  timezone: 'specs.automations.editor.timezone',
  runAt: 'specs.automations.editor.runAt',
  repositoryId: 'specs.automations.editor.repository',
  branches: 'specs.automations.editor.branches',
  releasePatterns: 'specs.automations.editor.releasePatterns',
  kinds: 'specs.automations.editor.kinds',
  quietMinutes: 'specs.automations.editor.quietMinutes',
  labels: 'specs.automations.editor.labels',
  starterRoles: 'specs.automations.editor.startedBy',
  statusTo: 'specs.automations.editor.statusTo',
  jobKind: 'specs.automations.editor.jobKind',
  jobSpecId: 'specs.automations.editor.jobSpec',
  target: 'specs.automations.editor.target',
  instruction: 'specs.automations.editor.instruction',
  prompt: 'specs.automations.editor.prompt',
  url: 'specs.automations.editor.url',
  headers: 'specs.automations.editor.headers',
  bodyTemplate: 'specs.automations.editor.bodyTemplate',
  agentInstructions: 'specs.automations.editor.agentInstructions',
  agentSkill: 'specs.automations.editor.agentSkill',
  agentKnowledgeFile: 'specs.automations.editor.agentKnowledgeFile',
  agentTools: 'specs.automations.editor.agentTools',
  maxCostUsdPerRun: 'specs.automations.editor.maxCost',
  maxRunsPerDay: 'specs.automations.editor.maxRuns',
  maxCostUsdPerDay: 'specs.automations.editor.maxDay',
  maxCostUsdPerMonth: 'specs.automations.editor.maxMonth',
  maxAtOnce: 'specs.automations.editor.maxAtOnce',
  hoursFrom: 'specs.automations.editor.hoursFrom',
  hoursTo: 'specs.automations.editor.hoursTo',
  hoursTimezone: 'specs.automations.editor.timezone',
  webhookAllowedHosts: 'specs.automations.editor.hosts',
  allowedSourceSlugs: 'specs.automations.editor.sources',
  runAsUserId: 'specs.automations.editor.runAs',
}

const lines = (text: string): string[] =>
  text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)

/** `YYYY-MM-DDTHH:mm` of an instant in the browser's timezone. */
export function localInput(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Whether the browser knows `name` as an IANA timezone. */
export function knownTimezone(name: string): boolean {
  if (!name) return false
  try {
    dateTimeFormat('en-US', { timeZone: name })
    return true
  } catch {
    return false
  }
}

/** The browser's IANA timezone, or UTC. */
export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** One trigger's fields (a new automation's: every weekday at 09:00 in `timezone`). */
export function triggerDraftOf(t: AutomationTrigger | undefined, timezone: string): TriggerDraft {
  return {
    triggerType: t?.type ?? 'schedule',
    cron: t?.type === 'schedule' ? t.cron : '0 9 * * 1-5',
    timezone: t?.type === 'schedule' ? t.timezone : timezone,
    runAt: t?.type === 'once' ? localInput(t.runAt) : '',
    repositoryId: t?.type === 'code_push' ? t.repositoryId : '',
    branches: t?.type === 'code_push' ? t.branches.join('\n') : '',
    linkedFilesOnly: t?.type === 'code_push' ? t.linkedFilesOnly === true : false,
    failedOnly: t?.type === 'test_run_completed' && t.failedOnly === true,
    releaseBranches: t?.type === 'code_push' && t.releaseBranches !== undefined,
    ofReleases: t?.type === 'code_push' ? (t.releaseBranches?.ofReleases ?? true) : true,
    releasePatterns: t?.type === 'code_push' ? (t.releaseBranches?.patterns ?? []).join('\n') : '',
    kinds: t?.type === 'document_created' || t?.type === 'document_edited' ? [...(t.kinds ?? [])] : t && 'phases' in t ? [...(t.phases ?? [])] : [],
    quietMinutes: String(t?.type === 'document_edited' || t?.type === 'test_case_edited' ? t.quietMinutes : AUTOMATION_LIMITS.defaultQuietMinutes),
    specId: t?.type === 'work_item_created' || t?.type === 'work_item_labeled' ? (t.specId ?? '') : '',
    labels: t?.type === 'work_item_created' || t?.type === 'work_item_labeled' ? (t.labels ?? []).join('\n') : '',
    phaseId: t?.type === 'work_item_labeled' ? (t.phaseId ?? '') : '',
    itemTypes: t?.type === 'work_item_labeled' ? [...(t.itemTypes ?? [])] : [],
    starterRoles: t?.type === 'work_item_labeled' && t.startedBy ? [...t.startedBy.roles] : [...AUTOMATION_LABEL_STARTER_ROLES],
    starterPeople: t?.type === 'work_item_labeled' ? [...(t.startedBy?.people ?? [])] : [],
    statusFrom: t?.type === 'work_item_status' ? [...(t.from ?? [])] : [],
    statusTo: t?.type === 'work_item_status' ? [...t.to] : ['in_progress'],
    themeId: t?.type === 'feedback_created' ? (t.themeId ?? '') : '',
  }
}

/** AUTO-3: the fields of a trigger the person adds: the first type the automation has none of yet. */
export function newTriggerDraft(d: Pick<AutomationDraft, 'triggerType' | 'moreTriggers'>, timezone: string): TriggerDraft {
  const used = new Set([d.triggerType, ...d.moreTriggers.map((m) => m.triggerType)])
  const type = AUTOMATION_TRIGGER_TYPES.find((x) => !used.has(x)) ?? 'document_edited'
  return { ...triggerDraftOf(undefined, timezone), triggerType: type }
}

/** The form of an automation, or of a new one (run by `me`, every weekday at 09:00 in `timezone`). */
export function draftOf(a: Automation | null, me: string, timezone: string): AutomationDraft {
  const r = a?.restrictions ?? DEFAULT_AUTOMATION_RESTRICTIONS
  const triggers = a ? triggersOf(a) : []
  const act = a?.action
  return {
    name: a?.name ?? '',
    ...triggerDraftOf(triggers[0], timezone),
    moreTriggers: triggers.slice(1).map((t) => triggerDraftOf(t, timezone)),
    actionType: act?.type ?? 'agent_job',
    jobKind: act?.type === 'agent_job' ? act.kind : 'refine',
    target: act?.type === 'agent_job' ? (act.target ?? '') : '',
    jobSpecId: act?.type === 'agent_job' ? (act.specId ?? '') : '',
    documentId: act?.type === 'agent_job' ? (act.documentId ?? '') : '',
    instruction: act?.type === 'agent_job' ? (act.instruction ?? '') : '',
    prompt: act?.type === 'cloud_task' ? act.prompt : '',
    useTriggerWorkItem: act?.type === 'cloud_task' ? act.useTriggerWorkItem : false,
    url: act?.type !== 'webhook' ? '' : typeof act.url === 'string' ? act.url : act.url.secretRef,
    urlSecret: act?.type === 'webhook' && typeof act.url !== 'string',
    method: act?.type === 'webhook' ? act.method : 'POST',
    headers:
      act?.type === 'webhook'
        ? Object.entries(act.headers).map(([name, v]) => (typeof v === 'string' ? { name, value: v, secret: false } : { name, value: v.secretRef, secret: true }))
        : [],
    bodyTemplate: act?.type === 'webhook' ? act.bodyTemplate : '',
    agentInstructions: act?.type === 'agent_prompt' ? act.instructions : '',
    agentSkill: act?.type === 'agent_prompt' ? (act.skill ?? '') : '',
    agentKnowledgeFile: act?.type === 'agent_prompt' ? (act.knowledgeFileId ?? '') : '',
    agentTools: toolsDraftOf(act?.type === 'agent_prompt' ? act.tools : null),
    modelWord: (act && act.type !== 'webhook' ? act.model : undefined) ?? '',
    maxCostUsdPerRun: amountText(r.maxCostUsdPerRun),
    maxRunsPerDay: String(r.maxRunsPerDay),
    maxCostUsdPerMonth: r.maxCostUsdPerMonth === undefined ? '' : amountText(r.maxCostUsdPerMonth),
    maxCostUsdPerDay: r.maxCostUsdPerDay === undefined ? '' : amountText(r.maxCostUsdPerDay),
    maxAtOnce: r.maxAtOnce === undefined ? '' : String(r.maxAtOnce),
    hoursOn: r.hours !== undefined,
    hoursFrom: r.hours?.from ?? '08:00',
    hoursTo: r.hours?.to ?? '18:00',
    hoursTimezone: r.hours?.timezone ?? timezone,
    cloudTaskPermissionMode: r.cloudTaskPermissionMode,
    mayChangeWorkItemStatus: r.mayChangeWorkItemStatus,
    mayOpenPullRequests: r.mayOpenPullRequests,
    webhookAllowedHosts: r.webhookAllowedHosts.join('\n'),
    allowedSourceSlugs: r.allowedSourceSlugs.join('\n'),
    runAsUserId: a?.pendingRunAs?.userId ?? a?.runAs?.userId ?? me,
  }
}

/** What the form shows, and the automation it was filled from (null for a new one). */
export interface AutomationFormState {
  from: Automation | null
  draft: AutomationDraft
}

/** The form filled from an automation as it was read. */
export function filledForm(from: Automation | null, me: string, timezone: string): AutomationFormState {
  return { from, draft: draftOf(from, me, timezone) }
}

/**
 * The form after its automation was read again: every few seconds while one of its runs is going, and after Turn off
 * or Take over. What a person typed and did not save stays. When somebody else changed something the form shows, the
 * form also stays filled from the version before, so that a save is refused instead of replacing their change.
 */
export function formAfterRead(form: AutomationFormState | null, read: Automation | null, me: string, timezone: string): AutomationFormState {
  const fresh = filledForm(read, me, timezone)
  if (!form?.from || form.from.id !== read?.id) return fresh
  const before = JSON.stringify(draftOf(form.from, me, timezone))
  if (JSON.stringify(form.draft) === before) return fresh
  return { from: JSON.stringify(fresh.draft) === before ? read : form.from, draft: form.draft }
}

/** CWK-6: whether the draft builds the items its label is put on (`buildsLabeledItems`): then it says who may start it, and has the limits of a day. */
export const draftBuildsLabeledItems = (d: AutomationDraft): boolean =>
  buildsLabeledItems({ triggers: [d, ...d.moreTriggers].map((x) => ({ type: x.triggerType })), action: { type: d.actionType, useTriggerWorkItem: d.useTriggerWorkItem } })

/** The trigger a trigger's fields describe (not yet checked). `builds`: the automation builds the items its label is put on. */
function triggerInput(d: TriggerDraft, builds: boolean): unknown {
  switch (d.triggerType) {
    case 'schedule':
      return { type: 'schedule', cron: d.cron.trim(), timezone: d.timezone.trim() }
    case 'once': {
      const at = new Date(d.runAt)
      return { type: 'once', runAt: d.runAt && !Number.isNaN(at.getTime()) ? at.toISOString() : '' }
    }
    case 'code_push':
      return {
        type: 'code_push',
        repositoryId: d.repositoryId,
        branches: lines(d.branches),
        ...(d.linkedFilesOnly ? { linkedFilesOnly: true } : {}),
        ...(d.releaseBranches ? { releaseBranches: { ofReleases: d.ofReleases, patterns: lines(d.releasePatterns) } } : {}),
      }
    case 'document_created':
      return { type: 'document_created', ...(d.kinds.length > 0 ? { kinds: d.kinds } : {}) }
    case 'document_edited':
      return { type: 'document_edited', ...(d.kinds.length > 0 ? { kinds: d.kinds } : {}), quietMinutes: wholeOf(d.quietMinutes) }
    case 'work_item_created': {
      const labels = lines(d.labels)
      return { type: 'work_item_created', ...(d.specId ? { specId: d.specId } : {}), ...(labels.length > 0 ? { labels } : {}) }
    }
    case 'work_item_labeled': {
      // everybody who may put a label on an item is what the service does without `startedBy`
      const everybody = d.starterPeople.length === 0 && AUTOMATION_LABEL_STARTER_ROLES.every((r) => d.starterRoles.includes(r))
      return {
        type: 'work_item_labeled',
        labels: lines(d.labels),
        ...(d.specId ? { specId: d.specId } : {}),
        ...(d.phaseId ? { phaseId: d.phaseId } : {}),
        ...(d.itemTypes.length > 0 ? { itemTypes: d.itemTypes } : {}),
        ...(builds && !everybody ? { startedBy: { roles: AUTOMATION_LABEL_STARTER_ROLES.filter((r) => d.starterRoles.includes(r)), people: d.starterPeople } } : {}),
      }
    }
    case 'work_item_status':
      return { type: 'work_item_status', ...(d.statusFrom.length > 0 ? { from: d.statusFrom } : {}), to: d.statusTo }
    case 'knowledge_file_added':
    case 'knowledge_file_changed':
      return { type: d.triggerType }
    case 'feedback_created':
      return { type: 'feedback_created', ...(d.themeId ? { themeId: d.themeId } : {}) }
    case 'test_run_completed':
      return { type: 'test_run_completed', ...(d.failedOnly ? { failedOnly: true } : {}) }
    case 'test_case_created':
    case 'bug_reported':
      return { type: d.triggerType }
    case 'test_case_edited':
      return { type: 'test_case_edited', quietMinutes: wholeOf(d.quietMinutes) }
    case 'review_requested':
    case 'phase_approved':
    case 'phase_reopened': {
      const phases = phasesOf(d.kinds)
      return { type: d.triggerType, ...(phases.length > 0 ? { phases } : {}) }
    }
    case 'release_frozen':
      return { type: 'release_frozen' }
  }
}

/** CWK-7: what else says how hard the work of the draft is, while nobody chose it at the automation: the skill that it follows, or the item that it builds. */
export function modelIsSaidBy(d: AutomationDraft): 'skill' | 'item' | null {
  if (d.actionType === 'agent_prompt' && d.agentSkill) return 'skill'
  return d.actionType === 'cloud_task' && d.useTriggerWorkItem && draftHasTriggerWorkItem(d) ? 'item' : null
}

function actionInput(d: AutomationDraft): unknown {
  // Recommended needs no word where nothing else says one
  const model = d.modelWord && (d.modelWord !== 'recommended' || modelIsSaidBy(d)) ? { model: d.modelWord } : {}
  switch (d.actionType) {
    case 'agent_job':
      return {
        type: 'agent_job',
        kind: d.jobKind,
        ...(d.jobSpecId ? { specId: d.jobSpecId } : {}),
        // only Refine works on one document and takes an instruction: the other kinds refuse them
        ...(d.jobKind === 'refine' && d.target ? { target: d.target } : {}),
        ...(d.jobKind === 'refine' && d.documentId && d.jobSpecId ? { documentId: d.documentId } : {}),
        ...(d.jobKind === 'refine' && d.instruction.trim() ? { instruction: d.instruction.trim() } : {}),
        ...model,
      }
    case 'cloud_task':
      return { type: 'cloud_task', prompt: d.prompt.trim(), useTriggerWorkItem: d.useTriggerWorkItem && draftHasTriggerWorkItem(d), ...model }
    case 'webhook':
      return {
        type: 'webhook',
        url: d.urlSecret ? { secretRef: d.url.trim() } : d.url.trim(),
        method: d.method,
        headers: Object.fromEntries(d.headers.filter((h) => h.name.trim()).map((h) => [h.name.trim(), h.secret ? { secretRef: h.value.trim() } : h.value])),
        bodyTemplate: d.bodyTemplate,
      }
    case 'agent_prompt':
      return {
        type: 'agent_prompt',
        instructions: d.agentInstructions.trim(),
        tools: toolsBodyOf(d.agentTools),
        ...(d.agentSkill ? { skill: d.agentSkill } : {}),
        ...(d.agentKnowledgeFile ? { knowledgeFileId: d.agentKnowledgeFile } : {}),
        ...model,
      }
  }
}

const TRIGGER_PATH_FIELDS: Readonly<Record<string, TriggerField>> = { cron: 'cron', timezone: 'timezone', runAt: 'runAt', repositoryId: 'repositoryId', branches: 'branches', releaseBranches: 'releasePatterns', kinds: 'kinds', phases: 'kinds', quietMinutes: 'quietMinutes', labels: 'labels', startedBy: 'starterRoles', to: 'statusTo', from: 'statusTo' }

/** Which form field a path of the shapes (or of a server's 400) belongs to; AUTO-3: `triggers.<n>.<field>`. */
export function fieldOfPath(path: readonly (string | number)[]): FieldKey | null {
  const [head, second, third] = path.map(String).filter((p) => p !== 'body')
  if (head === 'name') return 'name'
  if (head === 'runAsUserId') return 'runAsUserId'
  if (head === 'trigger') return (second && TRIGGER_PATH_FIELDS[second]) || null
  if (head === 'triggers') {
    const index = Number(second)
    if (!Number.isInteger(index) || index < 0 || index >= AUTOMATION_LIMITS.triggers) return 'triggerType'
    // a trigger as a whole (the same as another): its type
    return triggerFieldKey(index, (third && TRIGGER_PATH_FIELDS[third]) || 'triggerType')
  }
  if (head === 'action') {
    const map: Record<string, DraftField> = {
      kind: 'jobKind',
      instruction: 'instruction',
      prompt: 'prompt',
      url: 'url',
      headers: 'headers',
      bodyTemplate: 'bodyTemplate',
      specId: 'jobSpecId',
      documentId: 'jobSpecId',
      target: 'target',
      instructions: 'agentInstructions',
      skill: 'agentSkill',
      knowledgeFileId: 'agentKnowledgeFile',
      tools: 'agentTools',
    }
    return (second && map[second]) || null
  }
  if (head === 'restrictions') {
    if (second === 'hours') return third === 'from' ? 'hoursFrom' : third === 'timezone' ? 'hoursTimezone' : 'hoursTo'
    const map: Record<string, DraftField> = { maxCostUsdPerRun: 'maxCostUsdPerRun', maxRunsPerDay: 'maxRunsPerDay', maxCostUsdPerDay: 'maxCostUsdPerDay', maxCostUsdPerMonth: 'maxCostUsdPerMonth', maxAtOnce: 'maxAtOnce', webhookAllowedHosts: 'webhookAllowedHosts', allowedSourceSlugs: 'allowedSourceSlugs' }
    return (second && map[second]) || null
  }
  return null
}

/** One trigger as the body sends it, or `trigger` alone for one (AUTO-3: `triggers` for several). */
export type DraftBody = {
  name: string
  action: AutomationAction
  restrictions: AutomationRestrictions
} & ({ trigger: AutomationTrigger; triggers?: undefined } | { triggers: AutomationTrigger[]; trigger?: undefined })

export type DraftCheck = { ok: true; body: DraftBody } | { ok: false; fields: FieldKey[] }

/** Whether the label that an item has while the agent works on it is among `labels`. */
const namesAgentWorks = (labels: string): boolean => lines(labels).some((name) => labelWords(name) === labelWords(AGENT_WORKS_LABEL))

/** The trigger fields of one trigger's shape problems (AUTO-3: at `index`). */
function triggerProblems(td: TriggerDraft, index: number, builds: boolean, bad: Set<FieldKey>): AutomationTrigger | null {
  const parsed = AutomationTrigger.safeParse(triggerInput(td, builds))
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = (issue.path[0] !== undefined && TRIGGER_PATH_FIELDS[String(issue.path[0])]) || (td.triggerType === 'schedule' ? 'cron' : 'runAt')
      bad.add(triggerFieldKey(index, field))
    }
  }
  // platform-api checks that the name exists (`scheduleProblem`); the browser knows the same IANA names
  if (td.triggerType === 'schedule' && !knownTimezone(td.timezone.trim())) bad.add(triggerFieldKey(index, 'timezone'))
  // CWK-6: the label of an item that is being built cannot be the one that starts it (platform-api's `checkLabelSettings`)
  if (builds && td.triggerType === 'work_item_labeled' && namesAgentWorks(td.labels)) bad.add(triggerFieldKey(index, 'labels'))
  return parsed.success ? parsed.data : null
}

/** The keys with problems in the form's order: the name, each trigger's fields in turn, then the rest. */
function orderedFields(bad: ReadonlySet<FieldKey>, triggerCount: number): FieldKey[] {
  const triggerKeys = Array.from({ length: triggerCount }, (_, i) => TRIGGER_FIELDS.map((f) => triggerFieldKey(i, f))).flat()
  const rest = DRAFT_FIELDS.filter((f) => f !== 'name' && !(TRIGGER_FIELDS as readonly string[]).includes(f))
  return (['name', ...triggerKeys, ...rest] as FieldKey[]).filter((k) => bad.has(k))
}

/** Whether a date and time of the editor (`2026-12-24T21:41`, in the browser's time zone) is over; what is no time is not. */
export const isPast = (local: string | undefined, now: number = serverNow()): boolean => !!local && new Date(local).getTime() <= now

/** The host of a webhook draft's address when its list of allowed hosts leaves it out, or null. */
export function hostToAllow(d: AutomationDraft): string | null {
  const url = WebhookUrl.safeParse(d.url.trim())
  if (d.actionType !== 'webhook' || d.urlSecret || !url.success) return null
  const host = new URL(url.data).hostname.toLowerCase()
  return lines(d.webhookAllowedHosts).some((h) => h.toLowerCase() === host) ? null : host
}

/** The IP address a webhook draft goes to, or null for a host with a name: the service refuses only an address of a private network. */
export function webhookIpAddress(d: AutomationDraft): string | null {
  const url = WebhookUrl.safeParse(d.url.trim())
  if (d.actionType !== 'webhook' || d.urlSecret || !url.success) return null
  const host = new URL(url.data).hostname.toLowerCase()
  return /^\d+(\.\d+){3}$/.test(host) ? host : null
}

/** The name of a webhook draft's host when it has no dot, such as `localhost`: it is one of a private network. */
export function webhookLocalName(d: AutomationDraft): string | null {
  const url = WebhookUrl.safeParse(d.url.trim())
  if (d.actionType !== 'webhook' || d.urlSecret || !url.success) return null
  const host = new URL(url.data).hostname.toLowerCase()
  return host.includes('.') || host.startsWith('[') ? null : host
}

/** The systems whose channels take a webhook as a message, with the name each gives itself. */
export const MESSAGE_SYSTEMS = { slack: 'Slack', teams: 'Microsoft Teams' } as const
export type MessageSystem = keyof typeof MESSAGE_SYSTEMS
/** The host of Slack's incoming webhooks, the same for everybody. A flow of Microsoft Teams has a host of its own. */
export const SLACK_WEBHOOK_HOST = 'hooks.slack.com'

/**
 * The body that shows an event as a message with a link: Slack takes a text; a flow of Microsoft Teams (Workflows, "Send
 * webhook alerts to a channel") an Adaptive Card. `open` is the words of the card's button.
 */
export function messageBody(system: MessageSystem, open: string): string {
  if (system === 'slack') return JSON.stringify({ text: '{{event.text}}\n{{event.link}}' }, null, 2)
  const card = {
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    type: 'AdaptiveCard',
    version: '1.2',
    body: [{ type: 'TextBlock', text: '{{event.text}}', wrap: true }],
    actions: [{ type: 'Action.OpenUrl', title: open, url: '{{event.link}}' }],
  }
  return JSON.stringify({ type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: card }] }, null, 2)
}

/** Whether a message may take the place of the body as it stands: nothing is written in it, or one of these messages. */
export const bodyIsMessage = (body: string, open: string): boolean =>
  body.trim() === '' || (Object.keys(MESSAGE_SYSTEMS) as MessageSystem[]).some((system) => messageBody(system, open) === body)

/** What **Slack** or **Microsoft Teams** under Body fills in: the message, and Slack's host in the allowed ones. */
export function messagePatch(d: AutomationDraft, system: MessageSystem, open: string): Partial<AutomationDraft> {
  const hosts = lines(d.webhookAllowedHosts)
  return {
    bodyTemplate: messageBody(system, open),
    ...(system === 'slack' && !hosts.some((h) => h.toLowerCase() === SLACK_WEBHOOK_HOST) ? { webhookAllowedHosts: [...hosts, SLACK_WEBHOOK_HOST].join('\n') } : {}),
  }
}

/** What is wrong with a field, in words: `null` where only its name can be said. */
export function fieldReason(d: AutomationDraft, key: FieldKey): { key: string; values?: Record<string, string | number> } | null {
  const { index, field } = fieldKeyParts(key)
  const td: TriggerDraft | undefined = index === 0 ? d : d.moreTriggers[index - 1]
  if (!td) return null
  switch (field) {
    case 'branches':
    case 'releasePatterns': {
      const names = lines(td[field])
      if (field === 'releasePatterns' && names.length === 0) return { key: 'specs.automations.editor.releaseNone' }
      const bad = names.find((name) => !BranchGlob.safeParse(name).success)
      if (bad !== undefined) return { key: 'specs.automations.editor.branchBad', values: { name: bad } }
      return names.length > AUTOMATION_LIMITS.branches ? { key: 'specs.automations.editor.linesMax', values: { max: AUTOMATION_LIMITS.branches } } : null
    }
    case 'cron':
      return { key: 'specs.automations.editor.cronBad', values: { value: td.cron.trim() } }
    case 'timezone':
      return { key: 'specs.automations.editor.timezoneBad', values: { value: td.timezone.trim() } }
    case 'labels':
      return namesAgentWorks(td.labels) ? { key: 'specs.automations.editor.labelIsAgents', values: { label: AGENT_WORKS_LABEL } } : null
    case 'starterRoles':
      return { key: 'specs.automations.editor.startedByNobody' }
    case 'hoursTo':
      return d.hoursTo !== '' && d.hoursFrom === d.hoursTo ? { key: 'specs.automations.editor.hoursSame' } : null
    case 'hoursTimezone':
      return { key: 'specs.automations.editor.timezoneBad', values: { value: d.hoursTimezone.trim() } }
    case 'url':
      if (d.urlSecret) return SecretRef.safeParse({ secretRef: d.url.trim() }).success ? null : { key: 'specs.automations.editor.urlSecretBad' }
      return WebhookUrl.safeParse(d.url.trim()).success ? null : { key: 'specs.automations.editor.urlBad' }
    default:
      return null
  }
}

/** Whether nothing is written or chosen in a field that is needed: what is wrong with it is that it is empty. */
export function isEmptyField(d: AutomationDraft, key: FieldKey): boolean {
  const { index, field } = fieldKeyParts(key)
  // empty while the branches that the releases name are ticked, too: then no pattern is needed
  if (field === 'releasePatterns') return false
  // CWK-6: nobody may start it: said in its own words
  if (field === 'starterRoles') return false
  const value = { ...d, ...(index > 0 ? d.moreTriggers[index - 1] : {}) }[field as keyof AutomationDraft]
  return typeof value === 'string' ? value.trim() === '' : Array.isArray(value) && value.length === 0
}

/**
 * The marked fields after a change of the draft: one that the check found, and finds no more, loses its mark at once.
 * One that only the server found keeps it until the next save: nothing here can tell whether it is right now.
 * What a run may cost at most is known once the server has said it (`most`).
 */
export function stillWrong(marked: readonly FieldKey[], before: AutomationDraft, after: AutomationDraft, most: MostOfARun | null = null): FieldKey[] {
  if (marked.length === 0) return []
  const wrong = (d: AutomationDraft): ReadonlySet<FieldKey> => {
    const checked = bodyOf(d, most)
    return new Set(checked.ok ? [] : checked.fields)
  }
  const [was, is] = [wrong(before), wrong(after)]
  return marked.filter((field) => is.has(field) || !was.has(field))
}

/** What is typed in a field for a number; not a number where it is none or could be two, so that it is never taken for an empty field. */
const amountOf = (typed: string): number => readAmount(typed) ?? Number.NaN
const wholeOf = (typed: string): number => readWhole(typed) ?? Number.NaN

/** What a run may cost at most here, as the server said when it refused more: an agent's job, or a run in the cloud, whose limit the organisation sets. */
export interface MostOfARun { usd: number; of: 'agent_job' | 'cloud_run' }

/**
 * The body the draft sends, checked with platform-client's shapes, or the fields that fail (in the form's order).
 * `most` is for what is marked only: a save asks the server again, whose limit may be another one by then.
 */
export function bodyOf(d: AutomationDraft, most: MostOfARun | null = null): DraftCheck {
  const bad = new Set<FieldKey>()
  const name = AutomationName.safeParse(d.name.trim())
  if (!name.success) bad.add('name')
  const drafts: TriggerDraft[] = [d, ...d.moreTriggers]
  const builds = draftBuildsLabeledItems(d)
  const parsedTriggers = drafts.map((td, i) => triggerProblems(td, i, builds, bad))
  // AUTO-3: the same trigger twice is refused (the second is named)
  const triggerList = parsedTriggers.every((x): x is AutomationTrigger => x !== null) ? AutomationTriggers.safeParse(parsedTriggers) : null
  if (triggerList && !triggerList.success) {
    for (const issue of triggerList.error.issues) bad.add(triggerFieldKey(typeof issue.path[0] === 'number' ? issue.path[0] : 0, 'triggerType'))
  }
  if (d.actionType === 'webhook') for (const h of d.headers) if (h.secret && h.name.trim() && !SecretRef.safeParse({ secretRef: h.value.trim() }).success) bad.add('headers')
  const action = AutomationAction.safeParse(actionInput(d))
  if (!action.success) for (const issue of action.error.issues) bad.add(fieldOfPath(['action', ...issue.path.map(String)]) ?? (d.actionType === 'agent_prompt' ? 'agentInstructions' : 'jobKind'))
  // what fires a schedule, a push or a bug names no spec or document, so the job names its own (platform-api's
  // `checkJobFields`); AUTO-3: one such trigger among several is enough
  if (action.success) {
    const missing = jobFieldsMissing(drafts.map((x) => ({ type: x.triggerType, kinds: x.kinds })), action.data)
    if (missing.includes('specId')) bad.add('jobSpecId')
    if (missing.includes('target')) bad.add('target')
  }
  const restrictions = AutomationRestrictions.safeParse({
    maxCostUsdPerRun: amountOf(d.maxCostUsdPerRun),
    maxRunsPerDay: wholeOf(d.maxRunsPerDay),
    ...(d.actionType !== 'webhook' && d.maxCostUsdPerMonth.trim() ? { maxCostUsdPerMonth: amountOf(d.maxCostUsdPerMonth) } : {}),
    // CWK-6: limits that only an automation that builds labelled items has
    ...(builds && d.maxCostUsdPerDay.trim() ? { maxCostUsdPerDay: amountOf(d.maxCostUsdPerDay) } : {}),
    ...(builds && d.maxAtOnce.trim() ? { maxAtOnce: wholeOf(d.maxAtOnce) } : {}),
    ...(builds && d.hoursOn ? { hours: { from: d.hoursFrom, to: d.hoursTo, timezone: d.hoursTimezone.trim() } } : {}),
    cloudTaskPermissionMode: d.cloudTaskPermissionMode,
    mayChangeWorkItemStatus: d.mayChangeWorkItemStatus,
    mayOpenPullRequests: d.mayOpenPullRequests,
    webhookAllowedHosts: lines(d.webhookAllowedHosts).map((h) => h.toLowerCase()),
    allowedSourceSlugs: lines(d.allowedSourceSlugs),
  })
  if (!restrictions.success) for (const issue of restrictions.error.issues) bad.add(fieldOfPath(['restrictions', ...issue.path.map(String)]) ?? 'maxCostUsdPerRun')
  // a webhook to a host that is not in the list could only be refused in each run (platform-api's `checkWebhookHost`)
  else if (action.success && (webhookHostNotAllowed(action.data, restrictions.data) !== null || webhookHostUnnamed(action.data, restrictions.data))) bad.add('webhookAllowedHosts')
  // LRN-1: a month, and CWK-6: a day, that holds less than one run would start none (platform-api's `checkRestrictions`). Said with the
  // other mistakes, not after them
  if (d.actionType !== 'webhook' && d.maxCostUsdPerMonth.trim() && amountOf(d.maxCostUsdPerMonth) < amountOf(d.maxCostUsdPerRun)) bad.add('maxCostUsdPerMonth')
  if (builds && d.maxCostUsdPerDay.trim() && amountOf(d.maxCostUsdPerDay) < amountOf(d.maxCostUsdPerRun)) bad.add('maxCostUsdPerDay')
  if (most && amountOf(d.maxCostUsdPerRun) > most.usd) bad.add('maxCostUsdPerRun')
  if (builds && d.hoursOn && !knownTimezone(d.hoursTimezone.trim())) bad.add('hoursTimezone')
  if (bad.size > 0 || !name.success || !triggerList?.success || !action.success || !restrictions.success) {
    const fields = orderedFields(bad, drafts.length)
    return { ok: false, fields: fields.length > 0 ? fields : ['triggerType'] }
  }
  const triggers = triggerList.data
  const base = { name: name.data, action: action.data, restrictions: restrictions.data }
  return { ok: true, body: triggers.length === 1 ? { ...base, trigger: triggers[0]! } : { ...base, triggers } }
}

/** The permission modes the editor offers, in order. */
export const PERMISSION_MODES = AUTOMATION_PERMISSION_MODES

// ── a failed call ───────────────────────────────────────────────────────────

/** The words of a failed automation call, with the field it belongs under when the server named one. */
export function automationProblem(error: unknown): SpecsProblem & { draftField?: FieldKey; most?: MostOfARun } {
  const code = codeOf(error)
  if (code === 'forbidden' && reasonOf(error) === 'risky_setting') return { key: 'specs.automations.errors.riskySetting' }
  if (code === 'forbidden' && reasonOf(error) === 'admins_only') return { key: 'specs.automations.errors.adminsOnlyLearning' }
  if (code === 'forbidden' && reasonOf(error) === 'not_requested') return { key: 'specs.automations.errors.notRequested' }
  if (code === 'conflict' && reasonOf(error) === 'run_as_no_access') return { key: 'specs.automations.errors.takeOverFirst' }
  // RPO-13: Turn on while Pause all holds: the check would not run
  if (code === 'conflict' && reasonOf(error) === 'org_paused') return { key: 'specs.automations.driftOffer.errors.orgPaused' }
  // AUTO-1.3: a write set to Allow that the person it runs as may not make (the server names the tool)
  if (code === 'invalid_action' && reasonOf(error) === 'run_as_not_allowed') {
    return { key: 'specs.automations.errors.toolNotAllowed', values: { tool: detailString(error, 'tool') ?? '' }, draftField: 'agentTools' }
  }
  if (code === 'invalid_action') return { key: 'specs.automations.errors.invalidAction', draftField: 'jobKind' }
  if (code === 'webhook_refused') return { key: 'specs.automations.errors.webhookRefused', draftField: 'url' }
  if (code === 'limit_reached') return { key: 'specs.automations.errors.limitReached', values: { max: detailNumber(error, 'max') ?? AUTOMATION_LIMITS.perProject } }
  if (code === 'version_conflict') return { key: 'specs.automations.errors.versionConflict' }
  if (code === 'feature_disabled') return { key: 'specs.automations.errors.featureDisabled' }
  if (code === 'validation_failed') {
    const details = (error as { details?: unknown } | null)?.details
    const first = Array.isArray(details) ? (details as Array<{ path?: unknown; max?: unknown; of?: unknown }>).find((d) => typeof d?.path === 'string') : undefined
    const field = first ? fieldOfPath(String(first.path).split('.')) : null
    const most = typeof first?.max === 'number' && (first.of === 'agent_job' || first.of === 'cloud_run') ? { most: { usd: first.max, of: first.of } as const } : {}
    if (field) return { key: 'specs.automations.editor.fix', draftField: field, ...most }
  }
  return specsProblem(error)
}

// ── AUTO-1.3: a run's calls that waited for a person, and its conversation ───

export const PENDING_CALL_STATUS_KEYS: Readonly<Record<AutomationPendingCallStatus, string>> = {
  pending: 'specs.automations.call.status.pending',
  approving: 'specs.automations.call.status.approving',
  approved: 'specs.automations.call.status.approved',
  failed: 'specs.automations.call.status.failed',
  rejected: 'specs.automations.call.status.rejected',
  expired: 'specs.automations.call.status.expired',
  canceled: 'specs.automations.call.status.canceled',
}

export function callStatusTone(status: AutomationPendingCallStatus): StateTone {
  if (status === 'approved') return 'good'
  if (status === 'pending' || status === 'failed') return 'attention'
  return 'muted'
}

/** The longest text of one argument shown (the rest is cut, with an ellipsis). */
export const CALL_ARGUMENT_CHARS = 2000

/** Where the document of a call opens, and what it is called: its spec and kind, or its own title. */
export function calledDocument(document: AutomationPendingCall['document'], orgSlug: string, projectKey: string, t: (key: string) => string): { label: string; href: string | null } | null {
  if (!document) return null
  const { kind, name, title, specSlug, specTitle } = document
  if (specSlug !== null) {
    const words = kind !== 'contract' && Object.hasOwn(DOCUMENT_KIND_KEYS, kind) ? t(DOCUMENT_KIND_KEYS[kind as DocumentKind]) : title
    return { label: `${specTitle ?? specSlug} · ${words}`, href: specPath(orgSlug, projectKey, specSlug, isDocumentKind(kind) ? kind : null) }
  }
  return { label: title, href: name !== null && Object.hasOwn(DOCUMENT_KIND_KEYS, kind) ? ownDocPath(orgSlug, projectKey, { kind, name }) : null }
}

/** What an argument of a call is, in words. One that is not here keeps the tool's own name for it. */
const ARGUMENT_KEYS: Readonly<Record<string, string>> = {
  text: 'specs.automations.argument.text',
  document: 'specs.automations.argument.document',
  quote: 'specs.automations.argument.quote',
  body: 'specs.automations.argument.body',
  markdown: 'specs.automations.argument.markdown',
  title: 'specs.automations.argument.title',
  name: 'specs.automations.argument.name',
  description: 'specs.automations.argument.description',
  kind: 'specs.automations.argument.kind',
  at: 'specs.automations.argument.at',
  type: 'specs.automations.argument.type',
  priority: 'specs.automations.argument.priority',
  labels: 'specs.automations.argument.labels',
  purpose: 'specs.automations.argument.purpose',
  acceptance: 'specs.automations.argument.acceptance',
  outOfScope: 'specs.automations.argument.outOfScope',
  status: 'specs.automations.argument.status',
  item: 'specs.automations.argument.item',
  spec: 'specs.automations.argument.spec',
  targets: 'specs.automations.argument.targets',
  sources: 'specs.automations.argument.sources',
  evidence: 'specs.automations.argument.evidence',
  summary: 'specs.automations.argument.summary',
  answersThread: 'specs.automations.argument.answersThread',
  sets: 'specs.automations.argument.sets',
  terms: 'specs.automations.argument.terms',
  reason: 'specs.automations.argument.reason',
  note: 'specs.automations.argument.reason',
  project: 'specs.automations.argument.project',
  theme: 'specs.automations.argument.theme',
  newTheme: 'specs.automations.argument.newTheme',
  themes: 'specs.automations.argument.themes',
  into: 'specs.automations.argument.into',
  feature: 'specs.automations.argument.feature',
  coveredBy: 'specs.automations.argument.coveredBy',
  brief: 'specs.automations.argument.brief',
  case: 'specs.automations.argument.case',
  sides: 'specs.automations.argument.sides',
  side: 'specs.automations.argument.side',
  opinion: 'specs.automations.argument.opinion',
  concerns: 'specs.automations.argument.concerns',
  place: 'specs.automations.argument.place',
  assumed: 'specs.openPoints.assumption.assumed',
  howToCheck: 'specs.openPoints.assumption.howToCheck',
  ifWrong: 'specs.openPoints.assumption.ifWrong',
}
/** The same for a tool that means something else by the name: FB-3's item is a feedback item, and its quote the words of that. */
const TOOL_ARGUMENT_KEYS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  triage_feedback: { item: 'specs.automations.argument.feedbackItem', quote: 'specs.automations.argument.feedbackQuote', also: 'specs.automations.argument.feedbackAlso', newTitle: 'specs.automations.argument.newTheme' },
  suggest_from_copy: { suggest: 'specs.automations.argument.differences', id: 'specs.automations.argument.difference', names: 'specs.automations.argument.valueNames' },
}
export function argumentWords(name: string, t: (key: string) => string, tool?: string): string {
  const own = tool !== undefined && Object.hasOwn(TOOL_ARGUMENT_KEYS, tool) ? TOOL_ARGUMENT_KEYS[tool]! : {}
  if (Object.hasOwn(own, name)) return t(own[name]!)
  return Object.hasOwn(ARGUMENT_KEYS, name) ? t(ARGUMENT_KEYS[name]!) : spelledOut(name)
}
/** A name without words of its own, as people read it: "waitsFor" is "Waits for". */
function spelledOut(name: string): string {
  const words = name.replaceAll('_', ' ').replace(/([a-z\d])([A-Z])/g, (_, end: string, start: string) => `${end} ${start.toLowerCase()}`)
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Lines of code that a text rests on, as people write them: "src/late.ts:14–16 (1.3)" and the lines themselves below. */
function codeText(value: object): string | null {
  const { path, lineFrom, lineTo, rule, quote, repository, ...others } = value as Record<string, unknown>
  if (typeof path === 'string' && typeof others.line === 'number' && typeof others.extract === 'string') {
    // report_difference: the commit it was read at, and no id of the repository
    const place = `${typeof repository === 'string' && repository.includes('/') ? `${repository}: ` : ''}${path}:${others.line}${typeof others.commit === 'string' ? ` (${others.commit.slice(0, 7)})` : ''}`
    return `${place}\n${others.extract}`
  }
  if (typeof path !== 'string' || typeof lineFrom !== 'number' || Object.keys(others).length > 0) return null
  const lines = typeof lineTo === 'number' && lineTo !== lineFrom ? `${lineFrom}–${lineTo}` : String(lineFrom)
  const place = `${typeof repository === 'string' ? `${repository}: ` : ''}${path}:${lines}${typeof rule === 'string' && rule ? ` (${rule})` : ''}`
  return typeof quote === 'string' && quote ? `${place}\n${quote}` : place
}

/** A value with parts, as somebody reads it: the entries of a list each on a line of its own, and a quote as its words. */
function valueText(value: unknown, words: (name: string) => string): string {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') return String(value)
  const code = codeText(value)
  if (code !== null) return code
  if (Array.isArray(value)) return value.map((one) => `- ${valueText(one, words).replaceAll('\n', '\n  ')}`).join('\n')
  const parts = Object.entries(value)
  if (parts.some(([name]) => name === 'exact') && parts.every(([name]) => name === 'exact' || name === 'prefix' || name === 'suffix')) return String((value as { exact: unknown }).exact)
  // the id of a document says nothing to a person, the place in it does
  const named = parts.filter(([name]) => name !== 'documentId')
  return (named.length > 0 ? named : parts)
    .map(([name, part]) => {
      if (Array.isArray(part) && part.length === 0) return `${words(name)}: –`
      return part !== null && typeof part === 'object' ? `${words(name)}:\n  ${valueText(part, words).replaceAll('\n', '\n  ')}` : `${words(name)}: ${valueText(part, words)}`
    })
    .join('\n')
}

/**
 * The arguments of a call as lines (name and value as text), without the agent's note (its reason) and its request id, and without
 * lists that are empty. `whole`: with the note and uncut, where nothing else on the page says what goes out. `words` says the
 * names inside a value (`argumentWords`).
 */
export function callArgumentLines(args: Readonly<Record<string, unknown>> | null, { whole = false, words = (name) => name }: { whole?: boolean; words?: (name: string) => string } = {}): Array<{ name: string; value: string }> {
  if (!args) return []
  const cut = (text: string) => (!whole && charCount(text) > CALL_ARGUMENT_CHARS ? `${[...text].slice(0, CALL_ARGUMENT_CHARS).join('')}…` : text)
  return Object.entries(args)
    .filter(([name, value]) => (whole || name !== 'note') && name !== 'requestId' && !(Array.isArray(value) && value.length === 0))
    .map(([name, value]) => ({ name, value: cut(valueText(value, words)) }))
}

/** The words of a failed Approve or Reject: decided by someone else meanwhile, expired, the run ended, not theirs to decide. */
export function pendingCallProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'conflict') {
    const reason = reasonOf(error)
    if (reason === 'decided') return { key: 'specs.automations.call.errors.decided' }
    if (reason === 'expired') return { key: 'specs.automations.call.errors.expired' }
    if (reason === 'run_ended') return { key: 'specs.automations.call.errors.runEnded' }
  }
  if (code === 'forbidden') return { key: 'specs.automations.call.errors.forbidden' }
  if (code === 'validation_failed') return { key: 'specs.automations.call.errors.note', values: { max: AUTOMATION_LIMITS.pendingCallNoteChars } }
  return specsProblem(error)
}

/** Whether a call still waits for a decision. */
export const callIsOpen = (call: Pick<AutomationPendingCall, 'status'>): boolean => call.status === 'pending'

/**
 * An `agent_prompt` run's conversation (`threadRef.agentChatId`) and whose chat it is: the person the run ran as (chats
 * are personal: nobody else opens it), or null for another run.
 */
export function agentChatOf(run: Pick<AutomationRun, 'threadRef' | 'effectivePermissions'>, automation: Pick<Automation, 'runAs'>): { chatId: string; ownerId: string | null } | null {
  const id = run.threadRef?.agentChatId
  if (typeof id !== 'string' || !id) return null
  return { chatId: id, ownerId: run.effectivePermissions?.runAsUserId ?? automation.runAs?.userId ?? null }
}

/** Whether `name` can be an action's skill (SSK-1's names; a project's other skills are not offered). */
export const isSkillName = (name: string): boolean => AgentPromptSkill.safeParse(name).success

/** A skill of the project an agent prompt may follow. `source`: where a copy comes from (`builtin/<name>`), if it is one. */
export interface AutomationSkill {
  name: string
  /** What it was called before: an automation that names it so goes on with it. */
  formerNames?: string[]
  title: string
  source?: string | null
}

/**
 * The skill of the project a run finds for the name an action holds, or null: the one of that name, else the one that
 * was called so before, else the copy of that built-in skill under another name (`decision-log-2`), which a team gets
 * that deleted it and added it back. The same rule as the service's `projectSkillBody`.
 */
export function followedSkill(name: string, skills: readonly AutomationSkill[]): AutomationSkill | null {
  return (
    skills.find((s) => s.name === name) ??
    skills.find((s) => s.formerNames?.includes(name)) ??
    skills.find((s) => s.source === `builtin/${name}` && [s.name, ...(s.formerNames ?? [])].some((one) => one.startsWith(`${name}-`) && /^[2-9]$/.test(one.slice(name.length + 1)))) ??
    null
  )
}

// ── AUTO-2.2: the Recommended automations ───────────────────────────────────

/**
 * A Recommended entry's trigger in words. A code push names no repository yet: the person picks one of the project's
 * when they add it, so the words say "the repository you choose".
 */
export function recommendedTriggerWords(trigger: RecommendedAutomation['trigger'], locale: string, t: (key: string) => string): Words {
  if (trigger.type === 'code_push' && !('repositoryId' in trigger)) {
    // SYNC-1.2: Detect code drift runs only for pushes that change a linked file, and says so
    return triggerWords({ type: 'code_push', repositoryId: '', branches: trigger.branches, linkedFilesOnly: trigger.linkedFilesOnly === true }, locale, t, () => t('specs.automations.recommended.yourRepository'))
  }
  return triggerWords(trigger as AutomationTrigger, locale, t)
}

/** SYNC-1.2: the first check **Add** may start, for the repository chosen (null: the entry has none, or nothing to check there). */
export interface FirstRunPlan {
  /** The design documents with code links it would read (into the repository). */
  documents: number
  /** How many of them it reads: at most 30, the rest named in its summary as not checked. */
  checked: number
  estimatedCostUsd: number
  /** Where a run of the automation stops. */
  maxCostUsd: number
  /** RPO-13: once it is on: the runs of a typical month, and what they cost. */
  monthlyRuns: number
  monthlyCostUsd: number
}

export function firstRunPlan(entry: Pick<RecommendedAutomation, 'firstRun' | 'trigger'>, repositoryId: string | null): FirstRunPlan | null {
  const f = entry.firstRun
  if (!f) return null
  const scoped = entry.trigger.type === 'code_push' ? (f.repositories.find((r) => r.repositoryId === repositoryId) ?? null) : { documents: f.documents, estimatedCostUsd: f.estimatedCostUsd, monthlyCostUsd: f.monthlyCostUsd }
  if (!scoped || scoped.documents === 0) return null
  return {
    documents: scoped.documents,
    checked: Math.min(scoped.documents, RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS),
    estimatedCostUsd: scoped.estimatedCostUsd,
    maxCostUsd: f.maxCostUsd,
    monthlyRuns: f.monthlyRuns,
    monthlyCostUsd: scoped.monthlyCostUsd,
  }
}

/** Whether adding the entry asks for one of the project's repositories (its trigger is a code push). */
export const entryNeedsRepository = (entry: Pick<RecommendedAutomation, 'trigger'>): boolean => entry.trigger.type === 'code_push'

/** SYNC-5: whether Add asks for a knowledge file, which the added automation checks against. */
export const entryNeedsKnowledgeFile = (entry: Pick<RecommendedAutomation, 'knowledgeFileRequired'>): boolean => entry.knowledgeFileRequired === true

/** SYNC-5: a knowledge file an automation may check against: the project's own, or its organisation's. */
export interface KnowledgeFileOption {
  id: string
  name: string
  origin: 'project' | 'organisation'
}

/** SYNC-5: pages of the project's files, and of the organisation's, that the pickers list: as many files as a project can have. */
const KNOWLEDGE_FILE_PAGES = 20

/**
 * SYNC-5: the knowledge files an automation may check against, as its pickers list them: the project's Ready files,
 * then the organisation's, each once. A list that fails (knowledge turned off) leaves the other; null when both fail.
 * `onUnknown`: the server failed and no file was read, so whether there are any is not known. `onUnread`: why one of the two could not be read.
 * The server checks the one picked again.
 */
export async function loadKnowledgeFileOptions(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, onUnknown?: () => void, onUnread?: (error: unknown) => void): Promise<KnowledgeFileOption[] | null> {
  let isUnknown = false
  const missing = (error: unknown) => {
    if (specsProblem(error).retryable) isUnknown = true
    onUnread?.(error)
    return null
  }
  const [own, org] = await Promise.all([
    everyPage((cursor) => client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query: pageAt(cursor) }), KNOWLEDGE_FILE_PAGES).catch(missing),
    everyPage((cursor) => client.call('specs.knowledge.org.list', { params: { orgId }, query: { ...pageAt(cursor), inProject: projectId } }), KNOWLEDGE_FILE_PAGES).catch(missing),
  ])
  if (isUnknown && !own?.length && !org?.length) onUnknown?.()
  if (!own && !org) return null
  const seen = new Set<string>()
  const out: KnowledgeFileOption[] = []
  for (const f of [...(own ?? []), ...(org ?? [])]) {
    if (f.status !== 'ready' || seen.has(f.id)) continue
    seen.add(f.id)
    out.push({ id: f.id, name: f.name, origin: f.projectId === null ? 'organisation' : 'project' })
  }
  return byName(out, (file) => file.name)
}

/**
 * The project's repositories an entry may still be added for: a code push entry is added once per repository (the
 * automations made from it, read from the project's list, name theirs). Others: none asked.
 */
export function repositoriesToAdd(
  entry: Pick<RecommendedAutomation, 'trigger' | 'added'>,
  automations: ReadonlyArray<Pick<Automation, 'id' | 'trigger'> & { triggers?: Automation['triggers'] }>,
  repositories: ReadonlyArray<{ id: string; fullName: string }>,
): Array<{ id: string; fullName: string }> {
  if (!entryNeedsRepository(entry)) return []
  // AUTO-3: an automation made from the entry may have more push triggers since; each repository counts
  const used = new Set(
    entry.added.flatMap((a) => {
      const made = automations.find((x) => x.id === a.automationId)
      return made ? triggersOf(made).flatMap((t) => (t.type === 'code_push' ? [t.repositoryId] : [])) : []
    }),
  )
  return repositories.filter((r) => !used.has(r.id))
}

/** Whether Add is offered: by the people who manage automations, for an entry not added yet (code push: a repository left). */
export function mayAdd(entry: Pick<RecommendedAutomation, 'trigger' | 'added'>, canManage: boolean, repositoriesLeft: number): boolean {
  if (!canManage) return false
  return entryNeedsRepository(entry) ? repositoriesLeft > 0 : entry.added.length === 0
}

/**
 * The sentence of a failed Add; `automationId` when the project has the entry already, `repository` for the picker,
 * `knowledgeFile` (SYNC-5) for the knowledge file picker.
 */
export function addRecommendedProblem(error: unknown): SpecsProblem & { automationId?: string; repository?: boolean; knowledgeFile?: boolean; offered?: false } {
  const code = codeOf(error)
  if (code === 'conflict' && reasonOf(error) === 'already_added') {
    const automationId = detailString(error, 'automationId')
    return { key: 'specs.automations.recommended.errors.alreadyAdded', ...(automationId ? { automationId } : {}) }
  }
  if (code === 'not_found') return { key: 'specs.automations.recommended.errors.notOffered', offered: false }
  if (code === 'validation_failed') {
    const details = (error as { details?: unknown } | null)?.details
    const onRepository = Array.isArray(details) && details.some((d: { path?: unknown } | null) => d?.path === 'body.repositoryId')
    if (onRepository) return { key: 'specs.automations.recommended.errors.repository', repository: true }
    const onFile = Array.isArray(details) && details.some((d: { path?: unknown } | null) => d?.path === 'body.knowledgeFileId')
    if (onFile) return { key: 'specs.automations.recommended.errors.knowledgeFile', knowledgeFile: true }
  }
  return automationProblem(error)
}

/** One tool whose setting an update changes. */
export interface ToolChange {
  tool: string
  from: AgentPromptToolPolicy
  to: AgentPromptToolPolicy
}

/** What an action tells the agent: the instructions of a prompt, the prompt of a cloud task (null: none). */
export const instructionsOf = (action: AutomationAction): string | null => (action.type === 'agent_prompt' ? action.instructions : action.type === 'cloud_task' ? action.prompt : null)

/** What updating an automation to its entry's version changes in its action (the rest stays). Pure. */
export function updateChanges(
  current: AutomationAction,
  next: AutomationAction,
): { actionType: boolean; instructions: boolean; skill: { from: string | null; to: string | null } | null; tools: ToolChange[]; nothing: boolean } {
  const now = current.type === 'agent_prompt' ? current : null
  const then = next.type === 'agent_prompt' ? next : null
  const instructions = (instructionsOf(current) ?? '') !== (instructionsOf(next) ?? '')
  const fromSkill = now?.skill ?? null
  const toSkill = then?.skill ?? null
  const skill = fromSkill !== toSkill ? { from: fromSkill, to: toSkill } : null
  const before = toolsDraftOf(now?.tools ?? null)
  const after = toolsDraftOf(then?.tools ?? null)
  const tools = AGENT_TOOLS.filter((tool) => before[tool] !== after[tool]).map((tool) => ({ tool, from: before[tool]!, to: after[tool]! }))
  // an automation whose action someone changed to another type becomes the entry's again
  const actionType = current.type !== next.type
  return { actionType, instructions, skill, tools, nothing: !actionType && !instructions && !skill && tools.length === 0 }
}

/** The sentence of a failed update; `reload` when the page should read the automation and the catalogue again. */
export function updateRecommendedProblem(error: unknown): SpecsProblem & { reload?: true } {
  if (codeOf(error) === 'conflict') {
    const reason = reasonOf(error)
    const latest = detailNumber(error, 'latestVersion')
    if (reason === 'version_changed') return { key: 'specs.automations.recommended.errors.versionChanged', values: { version: latest ?? '' }, reload: true }
    if (reason === 'up_to_date') return { key: 'specs.automations.recommended.errors.upToDate', reload: true }
    if (reason === 'not_offered') return { key: 'specs.automations.recommended.errors.noLongerOffered', reload: true }
    if (reason === 'not_recommended') return { key: 'specs.automations.recommended.errors.notRecommended', reload: true }
  }
  const found = automationProblem(error)
  // an Allow of the new version that the person it runs as may not use: nothing changed
  if (found.key === 'specs.automations.errors.toolNotAllowed') return { key: 'specs.automations.recommended.errors.toolNotAllowed', values: found.values }
  const { draftField: _ignored, most: _most, ...rest } = found
  return rest
}

// ── AUTO-3: Test with a real record ─────────────────────────────────────────

/** A record type in words, as "a document" reads in a sentence. */
export const TEST_RECORD_TYPE_KEYS: Readonly<Record<AutomationTestRecordType, string>> = {
  document: 'specs.automations.test.recordType.document',
  work_item: 'specs.automations.test.recordType.workItem',
  feedback: 'specs.automations.test.recordType.feedback',
  knowledge_file: 'specs.automations.test.recordType.knowledgeFile',
  push: 'specs.automations.test.recordType.push',
  test_case: 'specs.automations.test.recordType.testCase',
  test_run: 'specs.automations.test.recordType.testRun',
  test_bug: 'specs.automations.test.recordType.testBug',
  release: 'specs.automations.test.recordType.release',
}

/** When nothing can be picked: no record of that type fits the trigger (a push: none has reached an automation yet). */
export const TEST_RECORDS_EMPTY_KEYS: Readonly<Record<AutomationTestRecordType, string>> = {
  document: 'specs.automations.test.empty.document',
  work_item: 'specs.automations.test.empty.workItem',
  feedback: 'specs.automations.test.empty.feedback',
  knowledge_file: 'specs.automations.test.empty.knowledgeFile',
  push: 'specs.automations.test.empty.push',
  test_case: 'specs.automations.test.empty.testCase',
  test_run: 'specs.automations.test.empty.testRun',
  test_bug: 'specs.automations.test.empty.testBug',
  release: 'specs.automations.test.empty.release',
}

/** The second line of a record: its kind or status in words, and its spec, theme or repository. */
export function testRecordDetail(record: Pick<AutomationTestRecord, 'kind' | 'context'>, type: AutomationTestRecordType, t: (key: string) => string): string {
  let kind: string | null = null
  if (record.kind && type === 'document') kind = Object.hasOwn(DOCUMENT_KIND_KEYS, record.kind) ? t(DOCUMENT_KIND_KEYS[record.kind as keyof typeof DOCUMENT_KIND_KEYS]) : record.kind
  if (record.kind && type === 'work_item') kind = isWorkItemStatus(record.kind) ? t(WORK_ITEM_STATUS_KEYS[record.kind]) : record.kind
  // TST-6: a test case's or bug's status (a test run offered is always completed: its environment is enough)
  if (record.kind && type === 'test_case') kind = Object.hasOwn(TEST_CASE_STATUS_KEYS, record.kind) ? t(TEST_CASE_STATUS_KEYS[record.kind as keyof typeof TEST_CASE_STATUS_KEYS]) : record.kind
  if (record.kind && type === 'test_bug') kind = Object.hasOwn(BUG_STATUS_KEYS, record.kind) ? t(BUG_STATUS_KEYS[record.kind as keyof typeof BUG_STATUS_KEYS]) : record.kind
  return [kind, record.context].filter((x): x is string => Boolean(x)).join(' · ')
}

/** The sentence of a failed Test (or of reading its records): the record is gone, it does not fit, a limit, a switch. */
export function testProblem(error: unknown): SpecsProblem & { recordGone?: true } {
  const code = codeOf(error)
  if (code === 'not_found') return { key: 'specs.automations.test.errors.recordGone', recordGone: true }
  if (code === 'validation_failed') {
    const details = (error as { details?: unknown } | null)?.details
    const onRecord = Array.isArray(details) ? (details as Array<{ path?: unknown; message?: unknown } | null>).find((d) => d?.path === 'body.recordId') : undefined
    // CWK-6: the item stays in the list, since nothing is wrong with the choice once what it lacks is there
    if (String(onRecord?.message ?? '').includes('cannot be built yet')) return { key: 'specs.automations.test.errors.cannotBuild' }
    if (onRecord) return { key: 'specs.automations.test.errors.recordNotFit', recordGone: true }
    return { key: 'specs.automations.test.errors.trigger' }
  }
  const { draftField: _ignored, most: _most, ...rest } = automationProblem(error)
  return rest
}

/** After this long a webhook's three quick tries are over: a run that is still going waits for a later one. */
const WEBHOOK_QUICK_TRIES_MS = 60_000

/**
 * Whether a webhook's run waits to send again: its address gave no answer or an error of its own, and the next tries
 * are 5, 30 and 60 minutes away. The run itself only says that it is running.
 */
export function webhookWaits(run: Pick<AutomationRun, 'status' | 'startedAt'>, action: Pick<Automation['action'], 'type'>, now: number): boolean {
  return action.type === 'webhook' && run.status === 'running' && run.startedAt !== null && now - Date.parse(run.startedAt) > WEBHOOK_QUICK_TRIES_MS
}
