/**
 * Cloud automations (SAG-04): the shapes of an automation's trigger, action and restrictions, shared by platform-api
 * (which checks every create and edit with them) and the web app's editor. The routes are in
 * schemas/specs-automations.ts.
 *
 * An automation belongs to one spec project. It has one to five triggers (AUTO-3: any mix of the types; an event that
 * matches several starts one run), one action, a run-as person (a member who agreed to it, whose rights are checked at
 * every run) and restrictions that only narrow what that person may do. What an
 * automation may never do, whatever its settings: merge a pull request, approve a phase, accept its own suggestions,
 * or act beyond its run-as person's rights.
 *
 * Checked here (structure and limits): every field below. Checked by platform-api, which has what it takes: the cron
 * expression (5 fields, through croner), the timezone (an IANA name), the agent job kind (a kind SAG-01's registry marks
 * automatable), the repository, spec and document ids (of the automation's project), who may set the risky
 * restrictions (`RISKY_RESTRICTIONS`), and an `agent_prompt` action's tools (the project agent's, a write set to Allow
 * only for a run-as person whose role allows it).
 */
import { z } from 'zod'
import { isGitBranchName } from './git-branch.ts'
import { ModelWordChoice } from './schemas/model-words.ts'
import { WORK_ITEM_TYPES } from './schemas/specs-work-items.ts'

export const AUTOMATION_TRIGGER_TYPES = [
  'schedule',
  'once',
  'code_push',
  'document_created',
  'document_edited',
  'work_item_created',
  'work_item_labeled',
  'work_item_status',
  'knowledge_file_added',
  'knowledge_file_changed',
  'feedback_created',
  'test_case_created',
  'test_case_edited',
  'test_run_completed',
  'bug_reported',
  'review_requested',
  'phase_approved',
  'phase_reopened',
  'release_frozen',
] as const
export type AutomationTriggerType = (typeof AUTOMATION_TRIGGER_TYPES)[number]

/**
 * TST-6: the triggers of a project's Tests (TST-1's cases, TST-3's runs, TST-5's bugs), which the editor lists in a
 * group of their own: a case made, a case edited (after a quiet period, as a document edit), a run ended, a bug filed.
 */
export const AUTOMATION_TESTS_TRIGGER_TYPES = ['test_case_created', 'test_case_edited', 'test_run_completed', 'bug_reported'] as const satisfies readonly AutomationTriggerType[]

/**
 * The triggers of a project's approvals and releases, in a group of their own: somebody is asked to review a phase of a
 * spec, a phase is approved, an approved phase is opened again, and a release is frozen. A message to a team's channel
 * and a change request in another system start here.
 */
export const AUTOMATION_APPROVAL_TRIGGER_TYPES = ['review_requested', 'phase_approved', 'phase_reopened', 'release_frozen'] as const satisfies readonly AutomationTriggerType[]
/** Those of them that are about a phase of a spec, and so may name the phases (`phases`; none for any). */
export const AUTOMATION_PHASE_TRIGGER_TYPES = ['review_requested', 'phase_approved', 'phase_reopened'] as const satisfies readonly AutomationTriggerType[]
export type AutomationPhaseTriggerType = (typeof AUTOMATION_PHASE_TRIGGER_TYPES)[number]
export const isPhaseTriggerType = (type: AutomationTriggerType): type is AutomationPhaseTriggerType => (AUTOMATION_PHASE_TRIGGER_TYPES as readonly string[]).includes(type)

export const AUTOMATION_ACTION_TYPES = ['agent_job', 'cloud_task', 'webhook', 'agent_prompt'] as const
export type AutomationActionType = (typeof AUTOMATION_ACTION_TYPES)[number]

/** AUTO-1.2: `waiting` is an `agent_prompt` run whose answer ended with tool calls that wait for a person's approval. */
export const AUTOMATION_RUN_STATUSES = ['queued', 'running', 'waiting', 'succeeded', 'failed', 'skipped', 'canceled'] as const
export type AutomationRunStatus = (typeof AUTOMATION_RUN_STATUSES)[number]
export const AUTOMATION_FINAL_RUN_STATUSES = ['succeeded', 'failed', 'skipped', 'canceled'] as const satisfies readonly AutomationRunStatus[]

/**
 * AUTO-1.2: a tool call of an `agent_prompt` run that waits for a person (its tool set to Confirm): `pending` until the
 * run-as person or a project Admin approves (`approving` while the call runs, then `approved`, or `failed` when the
 * tool refused it) or rejects it (`rejected`); `expired` after `AUTOMATION_LIMITS.pendingCallDays` days, `canceled` when
 * its run ended first.
 */
export const AUTOMATION_PENDING_CALL_STATUSES = ['pending', 'approving', 'approved', 'failed', 'rejected', 'expired', 'canceled'] as const
export type AutomationPendingCallStatus = (typeof AUTOMATION_PENDING_CALL_STATUSES)[number]

/**
 * Why a run did not start (`skipped`): the run-as person lost access, a limit, the loop guard, a pause or the kill
 * switch, the organisation's cost limit, an action the effective permissions do not cover, or (SYNC-1.1) a push to a
 * code push trigger with `linkedFilesOnly` that changed no file a document's code links point at, or a cloud task whose
 * run-as person can work in no cloud workspace that holds a repository of the project (`no_workspace`), or (LRN-1) the
 * limit its people set for a month's cost (`maxCostUsdPerMonth`) is used up until the first day of the next (`month_limit`).
 */
export const AUTOMATION_SKIP_REASONS = [
  'run_as_no_access',
  'run_as_left',
  'daily_limit',
  'org_hourly_limit',
  'loop_guard',
  'org_paused',
  'feature_disabled',
  'automation_paused',
  'automation_disabled',
  'quota_exceeded',
  'not_permitted',
  'awaiting_take_over',
  'no_linked_documents',
  'no_workspace',
  'month_limit',
  'nothing_to_learn',
  'proposals_waiting',
] as const
export type AutomationSkipReason = (typeof AUTOMATION_SKIP_REASONS)[number]

/**
 * The codes of a run that ended `failed` or `canceled`, besides the agent job's or the cloud run's own code (SAG-01's
 * and HND-02's, kept as they are): the webhook guard refused the address (nothing was sent), the receiver answered
 * 4xx, it answered 5xx, timed out or could not be reached after every retry, a header or the address names a secret the
 * organisation does not have, the action could not be started as it is, the run's work could not be found, the run could not be
 * started after its attempts; and why a run was canceled (Pause all, the kill switch). AUTO-1.2: an `agent_prompt` run
 * whose calls waited 7 days for a person (`approval_expired`), or whose chat was deleted before it could go on
 * (`chat_deleted`). `project_archived`, `project_read_only`: its project was archived, or its
 * system switched off (RPL-9), while the run waited or went on.
 */
export const AUTOMATION_RUN_ERROR_CODES = [
  'webhook_refused',
  'webhook_rejected',
  'webhook_unreachable',
  'webhook_secret_missing',
  'invalid_action',
  'lost',
  'run_error',
  'org_paused',
  'project_archived',
  'project_read_only',
  'feature_disabled',
  'approval_expired',
  'chat_deleted',
] as const
export type AutomationRunErrorCode = (typeof AUTOMATION_RUN_ERROR_CODES)[number]

/** The fields an edit can change (the `automations.updated` audit row names them, never their values). */
export const AUTOMATION_EDIT_FIELDS = ['name', 'trigger', 'action', 'restrictions', 'runAs'] as const
export type AutomationEditField = (typeof AUTOMATION_EDIT_FIELDS)[number]

/** A cloud task's permission mode: `safe` reads only (the thread's `chat` mode), `ask` waits on a person, `allow-all` acts. */
export const AUTOMATION_PERMISSION_MODES = ['safe', 'ask', 'allow-all'] as const
export type AutomationPermissionMode = (typeof AUTOMATION_PERMISSION_MODES)[number]

/** The document kinds a document trigger can name (SPC-01's kinds; SYNC-2.2: and DOC-1's feature documents). */
export const AUTOMATION_DOCUMENT_KINDS = ['requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'system_design', 'feature'] as const

/** Work item statuses (SPC-10's names). */
export const AUTOMATION_WORK_ITEM_STATUSES = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'] as const

/** CWK-6: who of a project may start an automation with a label, by their role; anybody else only when they are named. */
export const AUTOMATION_LABEL_STARTER_ROLES = ['owner', 'admin', 'editor'] as const
export type AutomationLabelStarterRole = (typeof AUTOMATION_LABEL_STARTER_ROLES)[number]

/** SAG-04 step 13's input limits (Proposed). */
export const AUTOMATION_LIMITS = {
  nameChars: 120,
  /** A cloud task's prompt and an agent job's instruction. */
  promptChars: 4000,
  /** AUTO-1: the instructions of an `agent_prompt` action. */
  agentInstructionsChars: 8000,
  /** AUTO-1: the tools an `agent_prompt` action's policy may name. */
  agentTools: 50,
  /** AUTO-1.2: the calls one `agent_prompt` run may leave waiting for approval, and how long each waits. */
  pendingCallsPerRun: 20,
  pendingCallDays: 7,
  /** AUTO-1.2: a rejection's note to the agent. */
  pendingCallNoteChars: 1000,
  /**
   * AUTO-2: the characters of a project skill's text a run's first message carries at most, so that the message
   * (instructions, skill and the rest) stays within a chat message's 20,000 characters.
   */
  agentSkillChars: 8000,
  bodyTemplateBytes: 16 * 1024,
  webhookHosts: 20,
  webhookHeaders: 20,
  headerValueChars: 1024,
  branches: 20,
  branchChars: 100,
  labels: 20,
  /** CWK-6: the people a label trigger may name, and the most items one automation builds at the same time. */
  labelStarters: 50,
  maxAtOnce: 20,
  sourceSlugs: 20,
  maxRunsPerDay: 288,
  defaultMaxRunsPerDay: 24,
  defaultMaxCostUsdPerRun: 1,
  maxCostUsdPerRun: 1000,
  /** LRN-1: the most a month's cost limit can be set to. */
  maxCostUsdPerMonth: 100_000,
  /** CWK-6: the most a day's cost limit can be set to. */
  maxCostUsdPerDay: 100_000,
  quietMinutesMin: 5,
  quietMinutesMax: 240,
  defaultQuietMinutes: 10,
  /** Automations in one project (`AUTOMATION_PROJECT_MAX`; 422 `limit_reached` past it). */
  perProject: 100,
  /** AUTO-3: the triggers one automation may have (any mix of the types). */
  triggers: 5,
  /** The deepest chain of automation-made work that still starts a run (the desktop's MAX_AUTOMATION_CHAIN_DEPTH). */
  maxChainDepth: 3,
  /** Refusals in a row that pause an automation (`failing`). */
  failuresToPause: 5,
  /** LRN-3: the page of notes an automation's runs read first: the words of all notes together, how many notes, the words of one, and how many one run may change. */
  notesChars: 4000,
  notes: 100,
  noteChars: 500,
  noteChangesPerRun: 20,
  /** LRN-3: how many versions of the notes stay to be taken back. */
  noteVersions: 200,
} as const

/** LRN-3: the four parts of an automation's notes, in the order of the page. */
export const AUTOMATION_NOTE_PARTS = ['decided', 'leave_out', 'names', 'open'] as const
export type AutomationNotePart = (typeof AUTOMATION_NOTE_PARTS)[number]

const Uuid = z.uuid()
const NoControl = /^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]*$/
const OneLine = /^[^\r\n\u0000-\u001F\u007F]*$/

const codePoints = (s: string): number => {
  let n = 0
  for (const _ of s) n++
  return n
}
const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length

/** A cron expression of 5 fields; whether croner reads it is checked by platform-api. */
export const CronText = z
  .string()
  .trim()
  .min(9)
  .max(120)
  .regex(OneLine, 'must be one line')
  .refine((s) => s.split(/\s+/).length === 5, { message: 'must have 5 fields (minute hour day-of-month month day-of-week)' })

/** An IANA timezone name such as `Asia/Kolkata` or `UTC`; that it exists is checked by platform-api. */
export const TimezoneText = z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_+\-/]*$/, 'is not a timezone name')

/** A branch name or glob (`main`, `release/*`). */
export const BranchGlob = z
  .string()
  .min(1)
  .max(AUTOMATION_LIMITS.branchChars)
  .refine((s) => isGitBranchName(s.replace(/[*?]/g, 'x')), { message: 'is not a branch name or glob' })
  .refine((s) => !s.startsWith('refs/'), { message: 'names a branch without refs/heads/' })

/**
 * RPO-14: the release branches a code push trigger watches beside its own ones, never the repository's default branch.
 * A run for one names the branch, and the project's list of fixes says whether the default branch has the change too.
 */
export const ReleaseBranchesWatched = z
  .strictObject({
    /** The branches that the project's releases name in the repository, whichever these are at the time of the push. */
    ofReleases: z.boolean(),
    /** Globs matched against the pushed branch (`release/*`). */
    patterns: z.array(BranchGlob).max(AUTOMATION_LIMITS.branches),
  })
  .refine((v) => v.ofReleases || v.patterns.length > 0, { message: 'names the branches of the releases, a pattern, or both' })
export type ReleaseBranchesWatched = z.infer<typeof ReleaseBranchesWatched>

/** The phases a spec's approvals are about: the kinds of its documents (`SPEC_PHASES` of schemas/specs-approvals.ts). */
export const AUTOMATION_PHASES = ['requirements', 'bugfix', 'design', 'tasks'] as const satisfies ReadonlyArray<(typeof AUTOMATION_DOCUMENT_KINDS)[number]>
const Phases = z.array(z.enum(AUTOMATION_PHASES)).min(1).max(AUTOMATION_PHASES.length)

const DocumentKinds = z.array(z.enum(AUTOMATION_DOCUMENT_KINDS)).min(1).max(AUTOMATION_DOCUMENT_KINDS.length)

/** The labels of a work item trigger: any of them, compared without regard to case. */
const ItemLabels = z.array(z.string().min(1).max(64).regex(OneLine)).max(AUTOMATION_LIMITS.labels)

/**
 * CWK-6: a label's name as a label trigger compares it: `Build It`, `build-it` and `build_it` are the same, because Jira has no
 * label with a space in it.
 */
export const labelWords = (name: string): string => name.toLowerCase().replace(/[\s_-]+/g, ' ').trim()

/**
 * CWK-6: who may start an automation by putting its label on an item: the people with one of `roles` in the project, and the
 * members named in `people`. A guest of the organisation only when they are named.
 */
export const AutomationStartedBy = z
  .strictObject({
    roles: z
      .array(z.enum(AUTOMATION_LABEL_STARTER_ROLES))
      .max(AUTOMATION_LABEL_STARTER_ROLES.length)
      .refine((r) => new Set(r).size === r.length, { message: 'names a role twice' }),
    people: z
      .array(Uuid)
      .max(AUTOMATION_LIMITS.labelStarters)
      .default([])
      .refine((p) => new Set(p).size === p.length, { message: 'names a person twice' }),
  })
  .refine((v) => v.roles.length > 0 || v.people.length > 0, { message: 'names a role or a person' })
export type AutomationStartedBy = z.output<typeof AutomationStartedBy>
/** Who may start it when the trigger says nothing: everybody who may put a label on an item. */
export const LABEL_STARTED_BY_DEFAULT: AutomationStartedBy = { roles: [...AUTOMATION_LABEL_STARTER_ROLES], people: [] }

/** How long after the last edit an edit trigger runs (a document's, a test case's). */
const QuietMinutes = z.number().int().min(AUTOMATION_LIMITS.quietMinutesMin).max(AUTOMATION_LIMITS.quietMinutesMax).default(AUTOMATION_LIMITS.defaultQuietMinutes)

export const AutomationTrigger = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('schedule'), cron: CronText, timezone: TimezoneText }),
  z.strictObject({ type: z.literal('once'), runAt: z.iso.datetime({ offset: true }) }),
  z.strictObject({
    type: z.literal('code_push'),
    repositoryId: Uuid,
    /** Globs matched against the pushed branch; empty means the repository's default branch. */
    branches: z.array(BranchGlob).max(AUTOMATION_LIMITS.branches).default([]),
    /**
     * SYNC-1.1: only pushes that change a file a document's code links point at (or a file in a folder one points at)
     * run the action; any other push ends skipped `no_linked_documents` before the action starts (no model turn, no
     * cost). A push whose changed files GitHub does not list in full runs the action. Absent means false.
     */
    linkedFilesOnly: z.boolean().optional(),
    /** RPO-14: release branches that are checked as well. */
    releaseBranches: ReleaseBranchesWatched.optional(),
  }),
  z.strictObject({ type: z.literal('document_created'), kinds: DocumentKinds.optional() }),
  z.strictObject({
    type: z.literal('document_edited'),
    kinds: DocumentKinds.optional(),
    quietMinutes: QuietMinutes,
  }),
  z.strictObject({
    type: z.literal('work_item_created'),
    specId: Uuid.optional(),
    labels: ItemLabels.optional(),
  }),
  /**
   * CWK-6: one of these labels was put on an item: by a person or the API, on an item that is there or with a new one, or in the
   * tracker its labels come from. Once for each time the label is put on. Compared as `labelWords` says.
   */
  z.strictObject({
    type: z.literal('work_item_labeled'),
    labels: ItemLabels.min(1),
    specId: Uuid.optional(),
    phaseId: Uuid.optional(),
    /** The items' types (`bug`); none named: any. */
    itemTypes: z.array(z.enum(WORK_ITEM_TYPES)).min(1).max(WORK_ITEM_TYPES.length).optional(),
    /** Only for an automation that builds the item (`buildsLabeledItems`). Left out: everybody who may put a label on an item. */
    startedBy: AutomationStartedBy.optional(),
  }),
  z.strictObject({
    type: z.literal('work_item_status'),
    from: z.array(z.enum(AUTOMATION_WORK_ITEM_STATUSES)).min(1).max(7).optional(),
    to: z.array(z.enum(AUTOMATION_WORK_ITEM_STATUSES)).min(1).max(7),
  }),
  z.strictObject({ type: z.literal('knowledge_file_added') }),
  // TRC-2: once for each later version, when its text was read
  z.strictObject({ type: z.literal('knowledge_file_changed') }),
  z.strictObject({ type: z.literal('feedback_created'), themeId: Uuid.optional() }),
  // TST-6: no filters; a case's edits wait for a quiet period, as a document's do
  z.strictObject({ type: z.literal('test_case_created') }),
  z.strictObject({
    type: z.literal('test_case_edited'),
    quietMinutes: QuietMinutes,
  }),
  // AUT-2: `failedOnly`: only a run in which a case failed or was blocked; absent means false
  z.strictObject({ type: z.literal('test_run_completed'), failedOnly: z.boolean().optional() }),
  z.strictObject({ type: z.literal('bug_reported') }),
  // approvals and releases: once for each request, approval, reopening or freeze; none named means every phase
  z.strictObject({ type: z.literal('review_requested'), phases: Phases.optional() }),
  z.strictObject({ type: z.literal('phase_approved'), phases: Phases.optional() }),
  z.strictObject({ type: z.literal('phase_reopened'), phases: Phases.optional() }),
  z.strictObject({ type: z.literal('release_frozen') }),
])
export type AutomationTrigger = z.output<typeof AutomationTrigger>
export type AutomationTriggerInput = z.input<typeof AutomationTrigger>

/** The JSON of a trigger with its keys sorted, to tell two triggers apart whatever their keys' order. */
function triggerKey(t: AutomationTrigger): string {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v
  return JSON.stringify(sorted(t))
}

/**
 * AUTO-3: an automation's triggers, one to `AUTOMATION_LIMITS.triggers`, in the order the person set them; the same
 * trigger twice is refused. An event that matches several of them starts one run, which records the first
 * (`triggerSummary.triggerIndex`).
 */
export const AutomationTriggers = z
  .array(AutomationTrigger)
  .min(1)
  .max(AUTOMATION_LIMITS.triggers)
  .superRefine((triggers, ctx) => {
    const seen = new Set<string>()
    triggers.forEach((t, i) => {
      const key = triggerKey(t)
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [i], message: 'is the same as another trigger of this automation' })
      seen.add(key)
    })
  })

/** An HTTP header name (RFC 9110 token, short); the ones the platform sets itself are refused. */
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/
export const RESERVED_WEBHOOK_HEADERS = ['host', 'content-length', 'transfer-encoding', 'connection', 'cookie', 'user-agent', 'x-nexgile-automation', 'x-nexgile-run', 'x-nexgile-test-run'] as const

/** A secret header names an organisation secret of PLT-09 (its name); the value is read when the run sends it. */
export const SecretRef = z.strictObject({ secretRef: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/, 'is not a secret name') })

const HeaderValue = z.string().max(AUTOMATION_LIMITS.headerValueChars).regex(OneLine, 'must be one line without control characters')

/** The placeholders a body template may hold: `{{event.<name>}}` only. */
export const BODY_TEMPLATE_PLACEHOLDER = /\{\{\s*(?!\s)((?:[^{}]*[^{}\s])?)\s*\}\}/g
const EVENT_PLACEHOLDER = /^event\.[a-zA-Z][a-zA-Z0-9_]{0,63}$/

/** The placeholders of a body template that are not `{{event.<name>}}`, in order (empty when it is fine). */
export function badBodyPlaceholders(template: string): string[] {
  const bad: string[] = []
  for (const m of template.matchAll(BODY_TEMPLATE_PLACEHOLDER)) if (!EVENT_PLACEHOLDER.test(m[1]!)) bad.push(m[0])
  return bad
}

export const WebhookUrl = z
  .string()
  .max(2048)
  .refine(
    (s) => {
      try {
        const u = new URL(s)
        return u.protocol === 'https:' && !u.username && !u.password && u.hostname.length > 0
      } catch {
        return false
      }
    },
    { message: 'must be an https:// address without a user name or password' },
  )

/**
 * AUTO-1: what an `agent_prompt` run may do with one of the project agent's Specs tools. `allow` calls it, `confirm`
 * waits for a person's approval (AUTO-1.2), `deny` never calls it. A tool the policy leaves out gets its default: read
 * tools `allow`, write tools `confirm`. platform-api checks that every name is a tool of the project agent.
 */
export const AGENT_PROMPT_TOOL_POLICIES = ['allow', 'confirm', 'deny'] as const
export type AgentPromptToolPolicy = (typeof AGENT_PROMPT_TOOL_POLICIES)[number]

/**
 * AUTO-1.3: the project agent's Specs tools an `agent_prompt` policy may name, in the editor's order: its reads (Allow by
 * default), then its writes (Confirm by default). They are platform-api's `AGENT_PROMPT_READ_TOOLS` and
 * `AGENT_PROMPT_WRITE_TOOLS` (a unit test there keeps the two equal); the web app shows them without the MCP server.
 */
export const AGENT_PROMPT_READ_TOOL_NAMES = [
  'whoami',
  'list_projects',
  'list_work_items',
  'list_done_work_items',
  'get_next_work_item',
  'get_work_item',
  'list_spec_documents',
  'read_spec_index',
  'read_spec_document',
  'search_specs',
  'search_knowledge',
  'read_knowledge_outline',
  'read_knowledge_file',
  'list_knowledge_folders',
  'view_knowledge_image',
  'read_wireframe',
  'read_frames',
  'read_config_tables',
  'read_chat_attachment',
  'list_skills',
  'read_skill',
  'list_terms',
  'list_quality_questions',
  'list_measurements',
  'list_parity',
  'list_live_features',
  'list_tracker_items',
  'read_tracker_item',
  'list_repository_templates',
  'get_spec_impact',
  'list_open_points',
  'list_change_requests',
  'read_programme_state',
  'read_shared_chats',
  'list_feedback_themes',
  'get_feedback_item',
  'get_feedback_theme',
  'list_document_comments',
  'list_test_cases',
  'get_test_case',
  'get_code_coverage',
  'get_code_index_status',
  'read_code_file_as_rules',
  'open_repository',
  'search_code_all',
  'open_code_release',
  'compare_code_releases',
  'get_push_changes',
  'list_linked_documents',
  'get_document_changes',
  'list_backlinks',
  'get_connections',
] as const
export const AGENT_PROMPT_WRITE_TOOL_NAMES = ['suggest_spec_change', 'comment_on_document', 'report_difference', 'add_comment', 'propose_document', 'write_programme_week', 'triage_feedback', 'update_feedback_theme', 'merge_feedback_themes'] as const
/** RPO-8: writes that make something at once instead of suggesting it: a person approves each call (Confirm), or none is made (Deny, the default). */
export const AGENT_PROMPT_CONFIRM_ONLY_TOOL_NAMES = ['propose_document'] as const satisfies ReadonlyArray<(typeof AGENT_PROMPT_WRITE_TOOL_NAMES)[number]>
/** Writes that are Deny until a policy names them, so that a run of any other automation is told nothing of them: those above, and SGN-4.2's page of a programme's week, which only a programme has. */
export const AGENT_PROMPT_NAMED_ONLY_TOOL_NAMES = [...AGENT_PROMPT_CONFIRM_ONLY_TOOL_NAMES, 'write_programme_week'] as const satisfies ReadonlyArray<(typeof AGENT_PROMPT_WRITE_TOOL_NAMES)[number]>
/** SGN-4.2: the tools only a programme has a use for: the editor shows them in a programme's automations. */
export const AGENT_PROMPT_PROGRAMME_TOOL_NAMES = ['read_programme_state', 'write_programme_week'] as const

/** The name of a Specs MCP tool (`suggest_spec_change`). */
export const AgentToolName = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'is not a tool name')

export const AgentPromptTools = z
  .record(AgentToolName, z.enum(AGENT_PROMPT_TOOL_POLICIES))
  .default({})
  .refine((t) => Object.keys(t).length <= AUTOMATION_LIMITS.agentTools, { message: `names at most ${AUTOMATION_LIMITS.agentTools} tools` })
export type AgentPromptTools = z.output<typeof AgentPromptTools>

/** AUTO-2: a project skill's name, as SSK-1 names them (`write-api-errors`): its folder in the repository. */
export const AgentPromptSkill = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not a skill name')

/** AUTO-1.2: what a person tells the agent when they reject a call that waited for them (optional). */
export const PendingCallNote = z
  .string()
  .max(AUTOMATION_LIMITS.pendingCallNoteChars * 2)
  .refine((s) => codePoints(s) <= AUTOMATION_LIMITS.pendingCallNoteChars, { message: `must be at most ${AUTOMATION_LIMITS.pendingCallNoteChars} characters` })
  .regex(NoControl, 'holds control characters')

/** CWK-7: how hard the work of an automation is; left out: Recommended (of a skill that it names, or of the item that it builds, what that one says). */
const AutomationModel = ModelWordChoice.optional()

export const AutomationAction = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('agent_job'),
    /** `refine`, or another kind SAG-01's registry marks automatable (`analyze_requirements`, `check_against_code`). */
    kind: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'is not an agent job kind'),
    target: z.enum(['requirements', 'bugfix', 'design', 'tasks', 'steering-product', 'steering-tech', 'steering-structure']).optional(),
    specId: Uuid.optional(),
    documentId: Uuid.optional(),
    instruction: z
      .string()
      .max(AUTOMATION_LIMITS.promptChars * 2)
      .refine((s) => codePoints(s) <= AUTOMATION_LIMITS.promptChars, { message: `must be at most ${AUTOMATION_LIMITS.promptChars} characters` })
      .regex(NoControl, 'holds control characters')
      .optional(),
    model: AutomationModel,
  }),
  z.strictObject({
    type: z.literal('cloud_task'),
    prompt: z
      .string()
      .min(1)
      .max(AUTOMATION_LIMITS.promptChars * 2)
      .refine((s) => codePoints(s) <= AUTOMATION_LIMITS.promptChars, { message: `must be at most ${AUTOMATION_LIMITS.promptChars} characters` })
      .regex(NoControl, 'holds control characters'),
    /** Run on the work item that fired the trigger (work item triggers only). */
    useTriggerWorkItem: z.boolean().default(false),
    model: AutomationModel,
  }),
  z.strictObject({
    /**
     * AUTO-1: a turn of the project agent, as its run-as person, with `instructions` as its first message and the
     * trigger's record named in it; `tools` sets each Specs tool to Allow, Confirm or Deny.
     */
    type: z.literal('agent_prompt'),
    instructions: z
      .string()
      .max(AUTOMATION_LIMITS.agentInstructionsChars * 2)
      .refine((s) => s.trim().length > 0, { message: 'must not be empty' })
      .refine((s) => codePoints(s) <= AUTOMATION_LIMITS.agentInstructionsChars, { message: `must be at most ${AUTOMATION_LIMITS.agentInstructionsChars} characters` })
      .regex(NoControl, 'holds control characters'),
    tools: AgentPromptTools,
    /**
     * AUTO-2: the project skill (SSK-1) these instructions follow, by its name: the run's first message carries the
     * skill's text. Left out or null: none. A skill the project no longer has is named as missing.
     */
    skill: AgentPromptSkill.nullable().optional(),
    /**
     * SYNC-5: a knowledge file (of the project, or of its organisation) that the instructions check against, such as the
     * team's architecture standards: the run's first message names it, for the agent to read with
     * `read_knowledge_file`. Saved only when the person saving may read it; a file the run-as person can no longer read
     * is named as missing. Left out or null: none.
     */
    knowledgeFileId: Uuid.nullable().optional(),
    model: AutomationModel,
  }),
  z.strictObject({
    type: z.literal('webhook'),
    /**
     * Where it is sent: an address, or the organisation's secret that holds one. The address of a channel in Slack or
     * Microsoft Teams lets whoever has it post there, and every member of the project reads an automation's settings.
     */
    url: z.union([WebhookUrl, SecretRef]),
    method: z.enum(['POST', 'PUT']).default('POST'),
    headers: z
      .record(z.string().regex(HEADER_NAME, 'is not a header name'), z.union([HeaderValue, SecretRef]))
      .default({})
      .refine((h) => Object.keys(h).length <= AUTOMATION_LIMITS.webhookHeaders, { message: `at most ${AUTOMATION_LIMITS.webhookHeaders} headers` })
      .refine((h) => Object.keys(h).every((name) => !(RESERVED_WEBHOOK_HEADERS as readonly string[]).includes(name.toLowerCase())), {
        message: `may not set ${RESERVED_WEBHOOK_HEADERS.join(', ')}`,
      })
      .refine((h) => new Set(Object.keys(h).map((n) => n.toLowerCase())).size === Object.keys(h).length, { message: 'names a header twice' }),
    bodyTemplate: z
      .string()
      .max(AUTOMATION_LIMITS.bodyTemplateBytes)
      .refine((s) => utf8Bytes(s) <= AUTOMATION_LIMITS.bodyTemplateBytes, { message: `must be at most ${AUTOMATION_LIMITS.bodyTemplateBytes} bytes` })
      .refine((s) => badBodyPlaceholders(s).length === 0, { message: 'may hold {{event.<name>}} placeholders only' })
      .default(''),
  }),
])
export type AutomationAction = z.output<typeof AutomationAction>
export type AutomationActionInput = z.input<typeof AutomationAction>

/** An exact host name (no scheme, port or path), lower case. */
export const HostName = z
  .string()
  .min(1)
  .max(253)
  .regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/, 'must be an exact host name in lower case, such as hooks.example.com')

/** `08:00`, on a clock of 24 hours. */
const ClockTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'is not a time of the day such as 08:00')

/** CWK-6: the hours of the day in which an item may start, in a timezone; `to` before `from` is over midnight. */
export const AutomationHours = z
  .strictObject({ from: ClockTime, to: ClockTime, timezone: TimezoneText })
  .refine((h) => h.from !== h.to, { message: 'begins and ends at the same time', path: ['to'] })
export type AutomationHours = z.output<typeof AutomationHours>

export const AutomationRestrictions = z.strictObject({
  /** At most SAG-01's per-job cap (checked by platform-api). */
  maxCostUsdPerRun: z.number().gt(0).max(AUTOMATION_LIMITS.maxCostUsdPerRun).default(AUTOMATION_LIMITS.defaultMaxCostUsdPerRun),
  maxRunsPerDay: z.number().int().min(1).max(AUTOMATION_LIMITS.maxRunsPerDay).default(AUTOMATION_LIMITS.defaultMaxRunsPerDay),
  /**
   * LRN-1: what all its runs of a calendar month (UTC) may cost together; at least `maxCostUsdPerRun` (checked by
   * platform-api). Once it is used up, its runs are skipped `month_limit` until the next month. Left out: no such limit.
   */
  maxCostUsdPerMonth: z.number().gt(0).max(AUTOMATION_LIMITS.maxCostUsdPerMonth).optional(),
  /**
   * CWK-6, for an automation that builds the items a label is put on (`buildsLabeledItems`): what its runs of one day (UTC) may
   * cost together, at least `maxCostUsdPerRun` (checked by platform-api); how many items are built at the same time; and the
   * hours of the day in which one may start. An item that comes over a limit waits. Left out: no such limit.
   */
  maxCostUsdPerDay: z.number().gt(0).max(AUTOMATION_LIMITS.maxCostUsdPerDay).optional(),
  maxAtOnce: z.number().int().min(1).max(AUTOMATION_LIMITS.maxAtOnce).optional(),
  hours: AutomationHours.optional(),
  cloudTaskPermissionMode: z.enum(AUTOMATION_PERMISSION_MODES).default('safe'),
  mayChangeWorkItemStatus: z.boolean().default(false),
  mayOpenPullRequests: z.boolean().default(false),
  webhookAllowedHosts: z
    .array(HostName)
    .max(AUTOMATION_LIMITS.webhookHosts)
    .default([])
    .refine((h) => new Set(h).size === h.length, { message: 'names a host twice' }),
  allowedSourceSlugs: z
    .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not a source slug'))
    .max(AUTOMATION_LIMITS.sourceSlugs)
    .default([])
    .refine((s) => new Set(s).size === s.length, { message: 'names a source twice' }),
})
export type AutomationRestrictions = z.output<typeof AutomationRestrictions>
export type AutomationRestrictionsInput = z.input<typeof AutomationRestrictions>

/**
 * CWK-6: whether the automation builds the items that its label is put on: a cloud task on the item itself. Such an item is
 * checked before it starts, waits when a limit is reached, and has a label of the agent's while it is built.
 */
export const buildsLabeledItems = (a: { triggers: ReadonlyArray<{ type: string }>; action: { type: string; useTriggerWorkItem?: unknown } }): boolean =>
  a.action.type === 'cloud_task' && a.action.useTriggerWorkItem === true && a.triggers.some((t) => t.type === 'work_item_labeled')

/** The restrictions that only such an automation has. */
export const LABELED_ITEM_LIMITS = ['maxCostUsdPerDay', 'maxAtOnce', 'hours'] as const satisfies ReadonlyArray<keyof AutomationRestrictions>

/** The kinds of document an agent job works on with its spec; a steering document has none (`target` `steering-<name>` names it). */
export const AUTOMATION_SPEC_DOCUMENT_KINDS = ['requirements', 'bugfix', 'design', 'tasks'] as const satisfies ReadonlyArray<(typeof AUTOMATION_DOCUMENT_KINDS)[number]>
export type AutomationDocumentKind = (typeof AUTOMATION_DOCUMENT_KINDS)[number]

/** Whether the action names what it works on, or needs nothing of what fired it. */
const namesItsWork = (action: AutomationAction): boolean =>
  action.type !== 'agent_job' || Boolean(action.specId ?? action.documentId) || (action.kind === 'refine' && action.target?.startsWith('steering-') === true)

/**
 * The kinds of document a document trigger runs the action for: the ones it lists (all when it lists none), without
 * those that an agent job on "the document the trigger is about" cannot work on, as each of their runs could only fail:
 * a job is about a spec, and only Refine works on a steering document.
 */
export function documentKindsOf(trigger: { kinds?: readonly AutomationDocumentKind[] | undefined }, action: AutomationAction): AutomationDocumentKind[] {
  const kinds = trigger.kinds?.length ? trigger.kinds : AUTOMATION_DOCUMENT_KINDS
  if (action.type !== 'agent_job' || namesItsWork(action)) return [...kinds]
  const steering = action.kind === 'refine' && !action.target
  return kinds.filter((k) => (AUTOMATION_SPEC_DOCUMENT_KINDS as readonly string[]).includes(k) || (steering && k === 'steering'))
}

/** Whether what fires the trigger has a spec (or a document) an agent job can work on: a document or a work item does. */
export function triggerNamesSpec(trigger: { type: AutomationTriggerType; kinds?: readonly AutomationDocumentKind[] | undefined }, action: AutomationAction): boolean {
  if (trigger.type === 'work_item_created' || trigger.type === 'work_item_labeled' || trigger.type === 'work_item_status') return true
  // a phase is a document of its spec
  if (isPhaseTriggerType(trigger.type)) return true
  return (trigger.type === 'document_created' || trigger.type === 'document_edited') && documentKindsOf(trigger, action).length > 0
}

/**
 * What an agent job must be given because one of its triggers does not name it (a schedule, a push, a bug …): its spec,
 * and for Refine the kind of document (`target`). Without it every run of that trigger could only fail. Empty: nothing.
 */
export function jobFieldsMissing(triggers: ReadonlyArray<{ type: AutomationTriggerType; kinds?: readonly AutomationDocumentKind[] | undefined }>, action: AutomationAction): Array<'specId' | 'target'> {
  if (action.type !== 'agent_job') return []
  const out: Array<'specId' | 'target'> = []
  if (!namesItsWork(action) && !triggers.every((t) => triggerNamesSpec(t, action))) out.push('specId')
  // with a spec of its own, or a work item's, nothing says which of the spec's documents
  if (action.kind === 'refine' && !action.target && !action.documentId && (action.specId || !triggers.every((t) => t.type === 'document_created' || t.type === 'document_edited' || isPhaseTriggerType(t.type)))) out.push('target')
  return out
}

/** The host of a webhook's address when `restrictions` do not allow it, so that no run could send it; null: it may be sent, or the action is no webhook. */
export function webhookHostNotAllowed(action: AutomationAction, restrictions: Pick<AutomationRestrictions, 'webhookAllowedHosts'>): string | null {
  if (action.type !== 'webhook' || typeof action.url !== 'string') return null
  const host = new URL(action.url).hostname.toLowerCase()
  return restrictions.webhookAllowedHosts.includes(host) ? null : host
}

/**
 * Whether a webhook reads its address from a secret while `restrictions` allow no host: nobody can say then which host
 * it needs, but none of its runs could send it.
 */
export function webhookHostUnnamed(action: AutomationAction, restrictions: Pick<AutomationRestrictions, 'webhookAllowedHosts'>): boolean {
  return action.type === 'webhook' && typeof action.url !== 'string' && restrictions.webhookAllowedHosts.length === 0
}

/** Whether a body template gives JSON once its placeholders are filled in (true for an empty one); any other text is sent as plain text. */
export function bodyTemplateIsJson(template: string): boolean {
  if (!template.trim()) return true
  try {
    JSON.parse(template.replace(BODY_TEMPLATE_PLACEHOLDER, '1'))
    return true
  } catch {
    return false
  }
}

/** The defaults, as a new automation gets them. */
export const DEFAULT_AUTOMATION_RESTRICTIONS: AutomationRestrictions = AutomationRestrictions.parse({})

/**
 * The settings that let an unattended run act beyond a draft (step 13): they need a project Admin (or an organisation
 * owner or admin), and widening one on an existing automation needs its run-as person to press Take over again.
 */
export const RISKY_RESTRICTIONS = ['cloudTaskPermissionMode', 'mayOpenPullRequests', 'mayChangeWorkItemStatus', 'allowedSourceSlugs', 'webhookAllowedHosts'] as const
export type RiskySetting = (typeof RISKY_RESTRICTIONS)[number] | 'webhook_action'

const MODE_RANK: Record<AutomationPermissionMode, number> = { safe: 0, ask: 1, 'allow-all': 2 }

/** The risky settings an automation uses (what only a project Admin may set). */
export function riskySettings(action: Pick<AutomationAction, 'type'>, r: AutomationRestrictions): RiskySetting[] {
  const out: RiskySetting[] = []
  if (r.cloudTaskPermissionMode === 'allow-all') out.push('cloudTaskPermissionMode')
  if (r.mayOpenPullRequests) out.push('mayOpenPullRequests')
  if (r.mayChangeWorkItemStatus) out.push('mayChangeWorkItemStatus')
  if (r.allowedSourceSlugs.length > 0) out.push('allowedSourceSlugs')
  if (action.type === 'webhook') out.push('webhook_action')
  return out
}

/**
 * The restrictions of `next` that allow more than `accepted` in a risky way: a more permissive mode, a permission
 * turned on, or a source or host added. Empty when `next` only narrows or keeps them. Cost and run limits are not
 * risky: they are capped by the organisation's own limits.
 */
export function riskyWidenings(accepted: AutomationRestrictions, next: AutomationRestrictions): Array<(typeof RISKY_RESTRICTIONS)[number]> {
  const out: Array<(typeof RISKY_RESTRICTIONS)[number]> = []
  if (MODE_RANK[next.cloudTaskPermissionMode] > MODE_RANK[accepted.cloudTaskPermissionMode]) out.push('cloudTaskPermissionMode')
  if (next.mayOpenPullRequests && !accepted.mayOpenPullRequests) out.push('mayOpenPullRequests')
  if (next.mayChangeWorkItemStatus && !accepted.mayChangeWorkItemStatus) out.push('mayChangeWorkItemStatus')
  if (next.allowedSourceSlugs.some((s) => !accepted.allowedSourceSlugs.includes(s))) out.push('allowedSourceSlugs')
  if (next.webhookAllowedHosts.some((h) => !accepted.webhookAllowedHosts.includes(h))) out.push('webhookAllowedHosts')
  return out
}

/**
 * What runs use while a widening waits for Take over: `next` where it narrows, `accepted` where it would widen, so a
 * change never gives a run more than its run-as person agreed to.
 */
export function narrowestRestrictions(accepted: AutomationRestrictions, next: AutomationRestrictions): AutomationRestrictions {
  const mode = MODE_RANK[next.cloudTaskPermissionMode] <= MODE_RANK[accepted.cloudTaskPermissionMode] ? next.cloudTaskPermissionMode : accepted.cloudTaskPermissionMode
  return {
    maxCostUsdPerRun: next.maxCostUsdPerRun,
    maxRunsPerDay: next.maxRunsPerDay,
    ...(next.maxCostUsdPerMonth === undefined ? {} : { maxCostUsdPerMonth: next.maxCostUsdPerMonth }),
    ...(next.maxCostUsdPerDay === undefined ? {} : { maxCostUsdPerDay: next.maxCostUsdPerDay }),
    ...(next.maxAtOnce === undefined ? {} : { maxAtOnce: next.maxAtOnce }),
    ...(next.hours === undefined ? {} : { hours: next.hours }),
    cloudTaskPermissionMode: mode,
    mayChangeWorkItemStatus: next.mayChangeWorkItemStatus && accepted.mayChangeWorkItemStatus,
    mayOpenPullRequests: next.mayOpenPullRequests && accepted.mayOpenPullRequests,
    webhookAllowedHosts: next.webhookAllowedHosts.filter((h) => accepted.webhookAllowedHosts.includes(h)),
    allowedSourceSlugs: next.allowedSourceSlugs.filter((s) => accepted.allowedSourceSlugs.includes(s)),
  }
}

/** The host of a webhook action's URL, lower case (for the allow-list). */
export function webhookHost(url: string): string {
  return new URL(url).hostname.toLowerCase()
}

/** The name of an automation: one line, 1 to 120 characters. */
export const AutomationName = z
  .string()
  .trim()
  .min(1)
  .max(AUTOMATION_LIMITS.nameChars * 2)
  .refine((s) => codePoints(s) <= AUTOMATION_LIMITS.nameChars, { message: `must be at most ${AUTOMATION_LIMITS.nameChars} characters` })
  .regex(OneLine, 'must be one line')
