/**
 * Ask the agent on the project's agent runner (SAG-09 steps 2 and 4): the platform-api instance that stored a turn
 * (`sendMessage` → `env.startTurn`) holds it until it ends.
 *
 * - The prompt is made here (`agent-chat-prompt.ts`): the project, the chat's document with its text, the project's
 *   other documents the person can read (ids and titles, and their text for `promptWithoutTools`), the repositories,
 *   and the conversation so far; AGT-3: the project's skills, and the instructions of the skill the question chose
 *   (skills.ts); SSK-2.2: the skills tied to each kind of writing, and the whole text of those tied to the kind of the
 *   document the question is about, which the answer then holds as read (skill-rules.ts). The runner only runs it.
 * - With OPS-16's `specs.mcp` on, the person gets a `specs:read` token of the first-party client `nexgile-specs-agent`
 *   (HND-06's `issueInternalAgentToken`), living the turn's timeout plus a minute and at most 15 minutes, revoked
 *   when the turn ends however it ends. It goes to the runner only, never to a log. With AGT-2's `specs.agent_writes`
 *   on, it also carries `specs:write` and is bound to the turn: the agent suggests, comments and proposes through its
 *   tools, as the person, with source `agent` (apps/platform-api `mcp/agent-turn.ts`).
 * - PLT-15's `subscribeRunner` on `specs:agentChatEvent` is opened before `callRunner('specs:agentChatSend')`. The
 *   deltas of this chat's answer are appended to its `text` at most every 250 ms; each write bumps `seq` and sends
 *   `pg_notify('agent_chat', '<chatId>:<messageId>:<seq>')` in its transaction, for the event streams (events.ts).
 * - LIV-1: the runner also says when a step of the agent starts and ends, and when its to-do list changed. These are written
 *   at once, with the text that waits (steps.ts); those that come while a write is under way go with the next one.
 * - LIV-3: with `specs.agent_helpers` on and what the organisation set (helpers.ts), the request also carries what the answer's
 *   helpers need: how many work at the same time, a token of their own with which the MCP server lets them read alone, and what
 *   each is told before its part. The runner tells what becomes of them, which is written like the steps. An older runner that
 *   refuses the request for them gets it without. Not for an automation's run, nor for an answer of a long recovery run.
 * - Every 2 s the answer's status is read (cancel and delete end it in the database; the runner is then told to
 *   stop), every 10 s the kill switch `specs.agent_chat` (off: the answer ends `canceled` with `feature_disabled`).
 *   With the same read it sees the skills that the agent took by itself, and the first helper it asked: when a skill runs a
 *   workflow, or there are helpers, the turn gets a workflow's time and cost from then on (`extendTurn`, `specs:agentChatLimits`, #1346).
 *   The instance's own deadline is the turn's timeout plus 30 s (`timeout`); a lost runner connection ends the answer
 *   `runner_unavailable`, or `running_limit` / `runner_time_limit` / `plan_limit` when a limit of the organisation's plan
 *   refused its start.
 * - AGT-7: a chat that names a model (models.ts) gets that connection (`org-<slug>`) and model for its session, when
 *   the model is still offered; otherwise the default, and the answer is marked `model_fallback`.
 * - The PLT-02 job `agent_chat.watchdog`, enqueued with the answer (service.ts), ends an answer still streaming two
 *   minutes after the turn's timeout `failed` / `lost`: the instance that held it went away. An instance that shuts
 *   down ends the turns it holds `lost` itself (`stopAgentChatTurns`), so a deploy does not leave answers waiting; the
 *   messages that waited for them (AGT-9) are started by another instance (queue.ts `agent_chat.start_queued`).
 * - AGT-9: `steer` gives a message the person sent while the answer streams to the running turn
 *   (`specs:agentChatSteer`; any instance may, as `stop` does), and `specs:agentChatCancel` names the answer it stops,
 *   so that a stop sent late never ends the turn of the message that waited. A send the runner refuses because the
 *   chat's turn before is still ending (stopped a moment ago) is sent again for a few seconds.
 * - AGT-9: in the conversation a new session gets, a message that waits or could not start is left out, and a steer
 *   comes right before the answer that read it (conversation.ts).
 * - LIV-6: the first answer of a chat that goes on from another one writes the summary of that one, on the project's quick model
 *   (`prepareSummary`); the answers after it get the summary before the conversation, in a session of their own.
 */
import { asPlatform, asReader, forModel, isDbUnavailable, throughOutage, withoutFiles, withoutPrivateArea, withPrivateArea, type ModelReader, type OrgTx } from '@nexgile/db'
import { checkoutSubmodules } from '../../code-index/submodules.ts'
import { AGENT_CHAT_LIMITS, type AgentChatCodeRead, type AgentChatTask, type ModelWord, type RepositoryNotRead } from '@nexgile/platform-client'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import {
  AGENT_CHAT_PROMPT_DOCUMENT_CHARS,
  AGENT_CHAT_PROMPT_SOURCE_CHARS,
  agentChatCarryOutPlanLines,
  agentChatAsksCost,
  agentChatCodeNotWholeNote,
  agentChatCostLine,
  agentChatTaskLines,
  buildAgentChatHelperInstructions,
  agentChatFeatureTemplateLines,
  agentChatOnePageLines,
  agentChatHeldTextLines,
  agentChatProposalStateLines,
  agentChatContextLines,
  agentChatHeadingSlugs,
  agentChatPlanFirstLines,
  agentChatNotReadLines,
  agentChatReferenceLines,
  type AgentChatPromptContext,
  type AgentChatPromptDocument,
  type AgentChatPromptDocumentsLeft,
  type AgentChatPromptReference,
  type AgentChatTurnMessage,
  agentChatLanguageLines,
  agentChatGuestLines,
  agentChatPartLines,
  agentChatStandardLines,
} from '@nexgile/shared/specs/agent-chat-prompt'
import { agentChatCourseLines } from '@nexgile/shared/specs/one-question'
import { featureTemplateLines } from '@nexgile/spec-model/feature-template'
import { skillRuleActionOfKind } from '@nexgile/spec-model/skills'
import { termsPromptLines } from '@nexgile/spec-model/terms'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { asksToWrite, plansToWrite } from '@nexgile/spec-model/writing-request'
import { isOlderThanHelperModels } from '@nexgile/shared/specs/agent-helpers'
import { SPEC_AGENT_BUDGET_ENDED, SPEC_AGENT_CHAT_CODE_COMING, SPEC_AGENT_CHAT_CODE_MISSING, SPEC_AGENT_CHAT_NO_ROOM, SPEC_AGENT_CHAT_PROMPT_MAX_CHARS, SPEC_AGENT_MISTAKES, SPEC_AGENT_MODEL_AWAY, isOlderThanHelpers, isOlderThanParts, specAgentChatEventOf, type SpecAgentChatEvent, type SpecAgentChatLimits, type SpecAgentChatLimitsSet, type SpecAgentChatRequest, type SpecAgentChatStart, type SpecAgentChatSteered, type SpecAgentChatStopped } from '@nexgile/shared/specs/agent-chat-runner'
import { agentChatAskedToWriteLines, agentChatWorkGoesOnLines } from '@nexgile/shared/specs/agent-chat-work'
import { SPEC_AGENT_HELPER_PROMPT_MAX_CHARS, type SpecAgentChatHelpers, type SpecAgentChatHelperStopped } from '@nexgile/shared/specs/agent-helpers'
import type { JobRegistry } from '../../jobs/registry.ts'
import { hasReadableKnowledge } from '../../knowledge/authz.ts'
import { noteFiles } from '../../knowledge/labels/kept.ts'
import { modelOfConnection } from '../../knowledge/labels/model.ts'
import { askableSystems, systemsForPrompt, systemsOn } from '../../knowledge/systems/service.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import { KNOWLEDGE_OUTLINE_FLAG } from '../../knowledge/outline/switch.ts'
import { todayOf } from '../../knowledge/validity/store.ts'
import { trustOn } from '../../knowledge/trust/switch.ts'
import { validityOn } from '../../knowledge/validity/switch.ts'
import { readingNoteTexts } from '../../knowledge/reading-report.ts'
import { ticketExportField } from '../../trackers/exports.ts'
import { ApiError } from '../../http/errors.ts'
import { INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS, issueInternalAgentToken, revokeInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { isClosed } from '../../modules/installation/gate.ts'
import { MAX_STARTING_MS, RunnerCallError, type RunnerCallDeps, type RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { WorkspaceUnavailableError } from '../../modules/runners/errors.ts'
import type { RunnerServices } from '../../modules/runners/index.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { chatSubject, type Place } from '../../modules/runners/line/work.ts'
import { followProjectRepositories, projectRunnerFacts } from '../agent-jobs/dispatcher.ts'
import { narrowFacts, withoutCode, type PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { opensOnDemand, searchesAllCode } from '../agent-jobs/project-repositories.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId, unreachableCode } from '../agent-jobs/runner-workspace.ts'
import { DIFFERENCES_FLAG } from '../../drift/differences/env.ts'
import { TEST_DATA_FLAG } from '../../testing/test-data/service.ts'
import { DRAWINGS_FLAG } from '../drawings/service.ts'
import { SUMMARIES_FLAG } from '../summaries/service.ts'
import { areasOf } from '../areas/store.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { inTreeOrder } from '../feature-tree.ts'
import { openRuleSpecs, type OpenSpecState } from '../feature-rules-agent.ts'
import { agentIndex, indexForPrompt } from '../folders/for-agent.ts'
import { promptContextOf, sameContext, type ContextReader, type LoadedContext, type MessageContext } from './context.ts'
import { conversationOf, conversationSwitches, keptInChat, notRead, summaryOf } from './conversation.ts'
import { questionAttachments } from './attachments.ts'
import { codeNotWhole } from '../code-repositories.ts'
import { noteNotWhole, noteWait } from './code-read.ts'
import { promptReferencesOf } from './references.ts'
import { ruleForPrompt, rulesWithText } from './rules-with-text.ts'
import { isSkillRead, recordSkillReads, ruleSkillsOf, turnSkillReads, type SkillRead } from './skill-rules.ts'
import { recordAnswerUses } from '../skill-uses/record.ts'
import { promptChosenSkill, promptSkillsOf, readablePlanSkill, readableSkill, recordChosenSkill, skillFactsOf, skillWords } from './skills.ts'
import { configuredAgentChatEnv } from './env.ts'
import { helpersAtOnce } from './helpers.ts'
import { chatWordsOn, choiceOfChat, connectionOfTurn, isOnHosted, modelByWord, modelOfChat, namedModel, quickModelOf, turnModelOf, wordOfSkill, workOfTurn, type ModelOfChat, type NamedModel, type TurnConnection } from './models.ts'
import { isWritingTool, readsOfStreaming } from './workflow-caps.ts'
import { AGENT_CHAT_WATCHDOG_JOB, finishTurn, finishTurnIn, firstTurnPart, lowerTurnCaps, mayRaiseTurnCaps, raiseTurnCaps, roundUsd, startNext, watchdogOf, type AgentChatEnv, type AgentChatTurnStart, type FinishTurnInput, type Misquoted, type TurnUsage } from './service.ts'
import { TurnSteps, writeProgress } from './steps.ts'
import { lookAfterWork, whyNotGoOn } from './go-on.ts'
import { beat, beginAfterWait, costMore, isAtWork, ofPart, WORK_BEAT_MS } from './work.ts'
import { titlesLeft } from './written-pages.ts'
import { lockMessageAndChat, notifyAnswer, readChat, readMessage, readMessages, type AgentChatMessageRow } from './store.ts'
import { afterRunLines } from '../recovery/prompt.ts'
import { isStillOffered, MODEL_AWAY } from '../recovery/step-models.ts'
import { LEASE_RENEW_MS, modelOfAnswer, recoveryTurnOf, renewLease, runDocumentsOfChat } from '../recovery/work-store.ts'
import { readPlans as readCutoverPlans } from '../cutover/store.ts'
import { hasGoals } from '../goals/store.ts'
import { hasPlaces } from '../places/store.ts'
import { runKeepsNotes } from '../../automations/notes.ts'
import { isProgramme } from '../programmes/store.ts'
import { hasOpenClosing } from '../parity/closing/store.ts'
import { hasComparedUpgrade } from '../platform-upgrades/store.ts'
import { hasOpenMerge } from '../product-merges/store.ts'
import { hasCasesToLink } from '../../testing/rules.ts'
import { hasOpenDifferences } from '../parity/runs/store.ts'
import { countImports } from '../measurements/store.ts'
import { VARIANTS_FLAG } from '../variants/flag.ts'
import { projectVariants } from '../variants/store.ts'
import { readPlans } from '../parity/sync.ts'
import { CODE_RELEASES_FLAG, releasesWithCode } from '../releases/code.ts'
import { hasRepositoryTemplates } from '../repository-templates.ts'
import { fitText } from '../fit-text.ts'
import { decidedSince, leftOutOf } from '../restricted/held.ts'
import { AGENT_CHAT_TAKEN_INSTRUCTIONS } from '@nexgile/shared/specs/taken-prompt'
import { FULL_DEPTH_FLAG, fullDepthOf } from '../full-depth.ts'
import { TWO_WAYS_FLAG } from '../two-ways.ts'
import { onePageFacts } from '../one-page/agent.ts'
import { featureTemplateOf, projectWritingStandard } from '../templates.ts'
import { promptTerms, textsIn } from '../terms.ts'
import { isAboutNewChange, newChangeLines } from './new-change.ts'
import { proposalStates } from './proposals.ts'
import { recoveryPrompt } from './recovery-turn.ts'
import { codeTodayNotes } from '../code-today/agent.ts'
import { promptDocumentsChosen } from './prompt-documents.ts'
import { summaryTurn } from './summary-turn.ts'
import { agentChatTurnPrompts, agentChatTurnSkillLines, chatWritingRules } from './turn-prompt.ts'
import { orgWebSearchOn } from './web-reads.ts'
import { placeForTurn, registerAgentChatLineJob, timeOfAnswer } from './in-line.ts'
import { registerAgentChatQueueJob } from './queue.ts'
import { askedInARow, picksPlan } from './questions.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export const AGENT_CHAT_EVENT = 'specs:agentChatEvent'
/** The holding instance's deadline is the turn's timeout plus this. */
export const TURN_GRACE_MS = 30_000
/** An answer that waits longer than this for the project's code says so. */
export const WAIT_SHOWN_AFTER_MS = 6_000
/** How long `specs:agentChatSend` may take: the runner checks `/mcp` (5 s) and makes the session first. */
const SEND_CALL_TIMEOUT_MS = 60_000
/** Where the prompt says that the turn has the tool a button asks for. */
const TASK_TOLD = {
  propose_closing: 'closingAvailable',
  propose_cutover: 'cutoverAvailable',
  propose_difference_reasons: 'runDifferencesAvailable',
  check_platform_upgrade: 'platformUpgradeAvailable',
  propose_merge: 'mergeAvailable',
} as const satisfies Record<Exclude<AgentChatTask, 'new_change' | 'go_on'>, string>
/** AGT-9: a send refused because the chat's turn before is still ending is sent again this often, this many times. */
const SEND_BUSY_RETRY_MS = 1_000
const SEND_BUSY_TRIES = 8
const SEND_BUSY = /turn of this chat is still running/i
/** AGT-9: how long `specs:agentChatSteer` may take (the engine answers once it took the message). */
const STEER_CALL_TIMEOUT_MS = 15_000
/** How long `specs:agentChatLimits` may take: the runner only sets its timers. */
const LIMITS_CALL_TIMEOUT_MS = 5_000
/** LIV-3: how long `specs:agentChatHelperStop` may take. */
const HELPER_STOP_CALL_TIMEOUT_MS = 10_000
const SERVICE = 'specs-agent'
/** DPH-8: a link to a file in Figma. */
const FIGMA_LINK = /\bfigma\.com\//i
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/

export interface AgentChatTurnsDeps {
  runnerCalls: RunnerCallDeps
  /** `line`: TIM-4's line for a workspace; without it a start past the limit fails the answer. */
  runners: Pick<RunnerServices, 'createAgentWorkspace' | 'setAgentWorkspaceRepositories'> & Partial<Pick<RunnerServices, 'line'>>
  /**
   * OPS-16's `specs.mcp` (the tools), `specs.knowledge` (SAG-02's tools in the prompt), AGT-2's `specs.agent_writes`
   * (the turn's token may suggest, comment and propose), GRN-2's `specs.agent_questions` (the Questions card),
   * TST-2's `specs.agent_test_cases` with TST-1's `specs.tests` (Draft test cases), and FB-3's `specs.feedback_agent`
   * (the feedback writes in the prompt), IMP-10's `specs.security_findings` (where a weakness goes), and LIV-3's
   * `specs.agent_helpers` (the answer's helpers).
   */
  toolFlag: (key: typeof COMPANY_MAP_FLAG | 'specs.mcp' | 'specs.agent_tracker_items' | 'specs.tracker_comments' | 'specs.full_depth' | 'specs.knowledge' | 'specs.agent_helpers' | 'specs.agent_writes' | 'specs.agent_questions' | 'specs.agent_test_cases' | 'specs.agent_work_item_changes' | 'specs.agent_wireframes' | 'specs.drawings' | 'specs.one_page_summaries' | 'specs.folders' | 'specs.contracts' | 'specs.tests' | 'specs.test_case_rules' | 'specs.agent_web_search' | 'specs.feedback_agent' | 'specs.requirement_sources' | 'specs.security_findings' | 'specs.terms' | 'cloud.company_map' | 'specs.quality_targets' | 'specs.variants' | 'specs.measurements' | 'specs.demands' | 'specs.missing_topics' | 'specs.question_sets' | 'specs.goals' | 'specs.open_points' | 'specs.change_requests' | 'specs.rule_files' | 'specs.impact' | 'specs.rule_states' | 'specs.repository_templates' | 'specs.parity' | 'specs.cutover' | 'specs.parity_runs' | 'specs.closing' | 'specs.product_merge' | 'specs.platform_upgrades' | 'specs.places' | 'specs.programmes' | 'specs.connected_systems' | 'specs.knowledge_connections' | 'specs.drift_differences' | 'specs.test_data' | 'specs.outside_actions', ctx: { orgId: string; userId?: string }) => boolean
  /** The Specs MCP address the runner calls (SPECS_AGENT_MCP_URL). */
  mcpUrl: string
  /** Text is written at most this often (default 250 ms). */
  flushMs?: number
  /** The answer's status is read this often (default 2 s), the kill switch this often (default 10 s). */
  statusPollMs?: number
  flagPollMs?: number
  /** The holding instance's deadline after the turn's timeout (default TURN_GRACE_MS). */
  graceMs?: number
  /** When an answer says that it waits for the project's code (default WAIT_SHOWN_AFTER_MS). */
  waitShownAfterMs?: number
  /** Characters of each message the runner takes (default SPEC_AGENT_CHAT_PROMPT_MAX_CHARS, which the runner checks; tests lower it). */
  promptMaxChars?: number
  /** How long the runner keeps the chat's session after a turn (default its own, 30 minutes). */
  idleMs?: number
  /** The model the runner's session uses (default the workspace's). */
  llmConnection?: string
  model?: string
  /** AGT-9: how long before a send the runner refused as busy is sent again (default 1 s; tests lower it). */
  busyRetryMs?: number
  /**
   * BRN-4: the repositories the person may have the agent read, when their organisation limits the agent to them
   * (person-scope.ts). Absent: every connected repository, as before.
   */
  personScope?: PersonScopeCheck
}

interface HeldTurn {
  turn: AgentChatTurnStart
  stopped: boolean
  /** This instance shuts down: the answer ends `failed` / `lost` once the runner was told to stop. */
  lost: boolean
  /** Ends the hold (the answer was ended elsewhere); the caller tells the runner. */
  stop(): void
  /** RPO-7.2: the agent took the turn, so it may have cost something. */
  began: boolean
  /** The turn went out to its runner: a stop has to be told to it. */
  sent: boolean
  /** What the turn used, once its runner was told to stop it. */
  usage: TurnUsage | null
}

const held = new Map<string, HeldTurn>()
const tracked = new Set<Promise<void>>()
/** This instance shuts down (`stopAgentChatTurns`): it starts no more turns. */
let shuttingDown = false

/** Whether this instance shuts down (queue.ts's job leaves the work to another one). */
export function agentChatTurnsShuttingDown(): boolean {
  return shuttingDown
}

/** Turns this instance holds now (tests, shutdown). */
export function heldAgentChatTurns(): number {
  return held.size
}

/** Resolves once every turn this instance holds has ended (tests, shutdown). */
export async function agentChatTurnsIdle(): Promise<void> {
  while (tracked.size > 0) await Promise.allSettled([...tracked])
}

/**
 * Shutdown: every turn this instance holds is told to stop on its runner and ends `failed` / `lost` (best effort; the
 * watchdog ends what is left). Resolves once they ended.
 */
export async function stopAgentChatTurns(): Promise<void> {
  shuttingDown = true
  for (const h of held.values()) {
    h.lost = true
    h.stop()
  }
  await agentChatTurnsIdle()
}

/** `env` with the runner side of this module as its `startTurn`, `stopTurn`, `steerTurn` and `stopHelper` (main.ts; tests). */
export function withAgentChatTurns(env: AgentChatEnv, deps: AgentChatTurnsDeps): AgentChatEnv {
  const turns = agentChatTurns(deps)
  const out: AgentChatEnv = { ...env, startTurn: (turn) => turns.start(out, turn), stopTurn: (turn) => turns.stop(out, turn), steerTurn: (turn) => turns.steer(out, turn), stopHelper: (turn) => turns.stopHelper(out, turn) }
  return out
}

/** Tests: an instance that starts turns again after `stopAgentChatTurns`. */
export function resetAgentChatTurnsForTests(): void {
  shuttingDown = false
}

function track(p: Promise<void>): void {
  tracked.add(p)
  void p.finally(() => tracked.delete(p))
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)))
const actingForOf = (turn: Pick<AgentChatTurnStart, 'userId'>): PlatformCallActingFor => ({ userId: turn.userId })
const detailOf = (err: unknown): string => {
  if (err instanceof RunnerCallError) return `${err.reason}${err.detail ? `:${err.detail}` : ''}`.slice(0, 200)
  if (err instanceof WorkspaceUnavailableError) return `workspace_unavailable:${err.reason}`
  if (err instanceof ApiError) return err.code
  return err instanceof Error ? err.name : 'error'
}

// ── the prompt ──────────────────────────────────────────────────────────────

interface DocumentRow {
  id: string
  kind: string
  title: string
  specId: string | null
  specName: string | null
  /** QAL: when something last changed in its spec. */
  specUpdatedAt: Date | null
  /** GRN-5.1: a feature document's name, parent (`parent_id`) and order key among its siblings (`position`). */
  name: string
  parentId: string | null
  position: string | null
  updatedAt: Date
  retiredAt: Date | null
}

/**
 * The project's documents for the prompt (the context document first), with text for those within the budget. The
 * project's skills come last: their text matters least without the tools, and the built-in copies alone fill the budget.
 * DSI-1: its API contracts come before those: one alone may be longer than the budget.
 * GRN-5.1: feature documents come in the feature tree's order, each with its name and parent, so the agent reads the
 * tree from the list (`AGENT_CHAT_FEATURE_TREE_NOTE`).
 * IMP-11: a retired feature is no part of today's product, so it is not in the list; the one the person has open is, with
 * the day it was retired.
 * QAL-2: a document whose text is there says where the code does something else today (`codeToday`).
 * QAL: a project with more documents than the prompt names gets some of each kind, and the prompt says what is not there
 * (prompt-documents.ts).
 */
async function promptDocuments(
  tx: OrgTx,
  projectId: string,
  contextId: string | null,
  ruleStates: boolean,
  reader: { userId: string; at: Date },
): Promise<{ context: AgentChatPromptDocument | null; others: AgentChatPromptDocument[]; left: AgentChatPromptDocumentsLeft | null }> {
  const all = await tx.named('specs.agent_chat.prompt_documents')<DocumentRow>`
    select d.id, d.kind, d.title, d.spec_id as "specId", s.title as "specName", s.updated_at as "specUpdatedAt",
           d.name, d.parent_id as "parentId", d.position, d.updated_at as "updatedAt", d.retired_at as "retiredAt"
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
      and d.kind <> 'knowledge' and (d.retired_at is null or d.id = ${contextId}::uuid)
    order by (d.id = ${contextId ?? '00000000-0000-0000-0000-000000000000'}::uuid) desc, (d.kind = 'skill'), (d.kind = 'contract'), (d.spec_id is not null), ${nameOrder(tx, tx.fragment`s.title`)} nulls first, d.kind, ${nameOrder(tx, tx.fragment`d.title`)}, d.id`
  const { chosen: listed, left, more } = promptDocumentsChosen(all, contextId)
  // the context document stays first (its text first within the budget), with its place in the tree
  const arranged = inTreeOrder(listed)
  const rows = [...arranged.filter((r) => r.id === contextId), ...arranged.filter((r) => r.id !== contextId)]
  // text only for what the prompt can carry: the context document first, then the others in order
  // ids of documents only (uuids), so the array literal needs no quoting
  const lengths = await tx.named('specs.agent_chat.prompt_lengths')<{ id: string; chars: number }>`
    select id, char_length(markdown) as chars from spec_documents where org_id = ${tx.orgId} and id = any(${`{${rows.map((r) => r.id).join(',')}}`}::uuid[])`
  const charsOf = new Map(lengths.map((l) => [l.id, l.chars]))
  const withText: string[] = []
  let budget = AGENT_CHAT_PROMPT_DOCUMENT_CHARS
  for (const r of rows) {
    if (budget <= 0) break
    withText.push(r.id)
    budget -= charsOf.get(r.id) ?? 0
  }
  const texts = new Map<string, string>()
  if (withText.length > 0) {
    const found = await tx.named('specs.agent_chat.prompt_texts')<{ id: string; markdown: string }>`
      select id, left(markdown, ${AGENT_CHAT_PROMPT_DOCUMENT_CHARS}) as markdown from spec_documents where org_id = ${tx.orgId} and id = any(${`{${withText.join(',')}}`}::uuid[])`
    for (const f of found) texts.set(f.id, f.markdown)
  }
  // IMP-3: the specs that change rules and are not finished: what their documents say is not in the code yet
  const open = ruleStates ? await openRuleSpecs(tx, rows.flatMap((r) => (r.specId ? [r.specId] : []))) : new Map<string, OpenSpecState>()
  // QAL-2: a question about today is not answered from a text that the code does not follow
  const today = await codeTodayNotes(tx, reader.userId, projectId, rows.flatMap((r) => (texts.has(r.id) ? [{ id: r.id, kind: r.kind, markdown: texts.get(r.id)! }] : [])), reader.at)
  const docOf = (r: DocumentRow & { treeParentId: string | null }): AgentChatPromptDocument => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    specName: r.specName,
    ...(r.kind === 'feature' ? { name: r.name, parent: r.treeParentId, more: more.get(r.id) ?? 0 } : {}),
    ...(open.has(r.specId ?? '') ? { specState: open.get(r.specId!)! } : {}),
    ...(r.retiredAt ? { retiredOn: r.retiredAt.toISOString().slice(0, 10) } : {}),
    ...(today.has(r.id) ? { codeToday: today.get(r.id)! } : {}),
    markdown: texts.get(r.id) ?? null,
  })
  const context = contextId ? rows.find((r) => r.id === contextId) : undefined
  return { context: context ? docOf(context) : null, others: rows.filter((r) => r !== context).map(docOf), left }
}

/** The prompt's context from what `promptContextOf` read: a document with the text `promptDocuments` read for it. */
function promptContext(loaded: LoadedContext | null, document: AgentChatPromptDocument | null): AgentChatPromptContext | null {
  if (!loaded) return null
  if (loaded.kind !== 'document') return loaded
  // the document may have gone, or the person may not read documents any more
  if (!document || document.id !== loaded.documentId) return null
  // a heading the document no longer has is left out (a document without its text keeps it: the agent reads it)
  const heading = loaded.headingId && (document.markdown === null || agentChatHeadingSlugs(document.markdown).includes(loaded.headingId)) ? loaded.headingId : null
  return { kind: 'document', document, headingId: heading, selection: loaded.selection }
}

/**
 * For a follow-up in a session that holds the chat: what the person looks at now, as the prompt says it, when it is not
 * what they looked at for their last question. A document the session read already comes without its text again; a
 * question without a context, or with one the person may no longer read, is about nothing in particular (so the session
 * does not answer about what it was shown before).
 */
function contextChange(context: AgentChatPromptContext | null, before: MessageContext | null): string[] {
  if (!context) return ['## Where the person is', '', 'This question is not about a particular page, document or item.', '']
  const sameDocument = context.kind === 'document' && before?.kind === 'document' && before.documentId === context.document.id
  return agentChatContextLines(context, { documentText: (d) => (sameDocument ? '' : (d.markdown ?? '').slice(0, AGENT_CHAT_PROMPT_DOCUMENT_CHARS)) })
}

type Prepared =
  | { kind: 'final' }
  | { kind: 'gone'; detail: string }
  | {
      kind: 'go'
      request: Omit<SpecAgentChatRequest, 'mcp' | 'helpers'>
      tools: boolean
      /** LIV-3: what the answer's helpers get, but their token; null: the answer has none. */
      helpers: Omit<SpecAgentChatHelpers, 'token'> | null
      /** AGT-2: the token gets `specs:write`, bound to the turn. */
      writes: boolean
      workspaceId: string | null
      ownerUserId: string | null
      repositoryIds: string[]
      workspaceRepositoryIds: string[]
      /** RPO-5.1: the repositories the agent opens on demand, and those its workspace has as such now. */
      readingIds: string[]
      workspaceReadingIds: string[]
      /** BRN-4: the agent workspace of the repositories the person may read (null: the project's own). */
      accessKey: string | null
      notRead: RepositoryNotRead[]
      /** AGT-3: the chosen skill whose instructions are in the prompt; the answer records it once the runner took the turn. */
      chosenSkillId: string | null
      /** LRN-2: a skill of the project that the prompt tells the agent to work by, without the person having chosen it: counted as used. */
      workSkillId: string | null
      /** SSK-2.2: the skills whose whole text the prompt carries, at the revision read: the answer holds them as read. */
      skillReads: SkillRead[]
      /** SRC-15: what the token's tools read, they read for this model. */
      model: ModelReader
    }

/** In a transaction of its own, so that all that is read for the prompt is read for that model (SRC-15). */
async function connectionOf(env: AgentChatEnv, deps: AgentChatTurnsDeps, turn: AgentChatTurnStart): Promise<TurnConnection & { byWord?: ModelOfChat }> {
  const who = { orgId: turn.orgId, userId: turn.userId }
  const words = chatWordsOn(env.flagEnabled, who)
  return env.db.withOrg(
    turn.orgId,
    async (tx) => {
      // LIV-6: a summary is short work that a small model does; without one the default writes it
      const quick = turn.summary ? await quickModelOf(tx, turn.projectId, env.flagEnabled('specs.model_words', who), { suggests: words }) : null
      // TIM-3: the answer of a long run has the model of its step
      const given = turn.recovery ? await modelOfAnswer(tx, turn.messageId) : null
      const one = given ? namedModel(given) : quick
      if (one) return { named: one, fallback: false, model: await modelOfConnection(tx, one.llmConnection) }
      const chat = turn.recovery || turn.summary ? null : await readChat(tx, turn.chatId)
      const choice = choiceOfChat(chat)
      if (chat && words) {
        // TIM-2: a chat without a named model, or whose named one is gone, takes the one behind its word
        const { llmConnection, fallback } = await turnModelOf(tx, turn.projectId, choice, true)
        const byWord = llmConnection || (await isOnHosted(tx, turn.projectId, env.hostedModel ?? null)) ? null : await modelOfChatNow(env, tx, turn, fallback ? null : chat.modelWord)
        if (byWord) return { named: byWord.named, fallback, model: await modelOfConnection(tx, byWord.named.llmConnection), byWord }
      }
      const bySkill = choice || turn.recovery || turn.summary ? null : await modelOfSkill(env, tx, turn)
      return connectionOfTurn(tx, turn.projectId, choice, {
        modelsOn: env.flagEnabled('specs.agent_chat_models', { orgId: turn.orgId, userId: turn.userId }),
        hosted: env.hostedModel ?? null,
        otherwise: bySkill ?? { ...(deps.llmConnection ? { llmConnection: deps.llmConnection } : {}), ...(deps.model ? { model: deps.model } : {}) },
      })
    },
    { userId: turn.userId, name: 'specs.agent_chat.connection' },
  )
}

/** CWK-7: the model for the skill that the question was sent with, when the skill says how hard its work is. A chat whose person chose a model keeps that one. */
async function modelOfSkill(env: AgentChatEnv, tx: OrgTx, turn: AgentChatTurnStart): Promise<NamedModel | null> {
  const word = await wordOfTurnSkill(env, tx, turn)
  return word ? modelByWord(tx, turn.projectId, { word, work: 'other' }) : null
}

async function wordOfTurnSkill(env: AgentChatEnv, tx: OrgTx, turn: AgentChatTurnStart): Promise<ModelWord | null> {
  const who = { orgId: turn.orgId, userId: turn.userId }
  if (!env.flagEnabled('specs.model_words', who) || !env.flagEnabled('specs.agent_chat_skills', who)) return null
  const skillId = (await readMessage(tx, turn.questionId))?.skillIds[0]
  return skillId ? wordOfSkill(tx, turn, skillId) : null
}

/**
 * TIM-2: the model behind the chat's word, by what this turn does. A skill that says how hard its work is says it where the person left it open,
 * which Recommended does.
 */
async function modelOfChatNow(env: AgentChatEnv, tx: OrgTx, turn: AgentChatTurnStart, chosen: ModelWord | null): Promise<ModelOfChat | null> {
  const [question, answer] = [await readMessage(tx, turn.questionId), await readMessage(tx, turn.messageId)]
  const word = chosen && chosen !== 'recommended' ? chosen : ((await wordOfTurnSkill(env, tx, turn)) ?? 'recommended')
  return modelOfChat(tx, turn, { word, work: workOfTurn(answer?.work?.kind ?? null, question?.text ?? '') })
}

/** Reads what the turn needs as the person who asks, and makes its prompts. */
async function prepare(env: AgentChatEnv, deps: AgentChatTurnsDeps, turn: AgentChatTurnStart): Promise<Prepared> {
  if (turn.recovery) return prepareRecovery(env, deps, turn)
  if (turn.summary) return prepareSummary(env, deps, turn)
  const tools = deps.toolFlag('specs.mcp', { orgId: turn.orgId, userId: turn.userId })
  const knowledge = tools && deps.toolFlag('specs.knowledge', { orgId: turn.orgId, userId: turn.userId })
  // GRN-7: a Plan first question's turn writes nothing, whatever these switches say (read with the question below)
  const writesOn = tools && deps.toolFlag('specs.agent_writes', { orgId: turn.orgId, userId: turn.userId })
  const questionsOn = tools && deps.toolFlag('specs.agent_questions', { orgId: turn.orgId, userId: turn.userId })
  // TST-2: Draft test cases while their kill switch and TST-1's are on
  const testCasesOn = writesOn && deps.toolFlag('specs.agent_test_cases', { orgId: turn.orgId, userId: turn.userId }) && deps.toolFlag('specs.tests', { orgId: turn.orgId, userId: turn.userId })
  // WI-2: work item changes while their kill switch is on (the tool is not listed otherwise)
  const itemChangesOn = writesOn && deps.toolFlag('specs.agent_work_item_changes', { orgId: turn.orgId, userId: turn.userId })
  // UX-1: wireframes while their kill switch is on (the tool is not listed otherwise)
  const wireframesOn = writesOn && deps.toolFlag('specs.agent_wireframes', { orgId: turn.orgId, userId: turn.userId })
  // DSI-1: API contracts while theirs is
  const contractsOn = writesOn && deps.toolFlag('specs.contracts', { orgId: turn.orgId, userId: turn.userId })
  // DPH-2: what a new feature page starts with
  const fullDepthOn = writesOn && deps.toolFlag(FULL_DEPTH_FLAG, { orgId: turn.orgId, userId: turn.userId })
  // DSI-4: the project's list of terms while its kill switch is on (the tools are not listed otherwise)
  const termsOn = tools && deps.toolFlag('specs.terms', { orgId: turn.orgId, userId: turn.userId })
  // SCP-5: the quality questions, the same way
  const qualityOn = tools && deps.toolFlag('specs.quality_targets', { orgId: turn.orgId, userId: turn.userId })
  // SCP-1: the lists of demands, the same way
  const demandsOn = tools && deps.toolFlag('specs.demands', { orgId: turn.orgId, userId: turn.userId })
  const topicsOn = tools && deps.toolFlag('specs.missing_topics', { orgId: turn.orgId, userId: turn.userId })
  const questionSetsOn = tools && deps.toolFlag('specs.question_sets', { orgId: turn.orgId, userId: turn.userId })
  // REG-1: the project's open points, the same way
  const openPointsOn = tools && deps.toolFlag('specs.open_points', { orgId: turn.orgId, userId: turn.userId })
  // NXT-1: what follows in the organisation's other systems, for a turn that may write
  const outsideActionsOn = writesOn && deps.toolFlag('specs.outside_actions', { orgId: turn.orgId, userId: turn.userId })
  // SCP-3: the project's change requests, the same way
  const changeRequestsOn = tools && deps.toolFlag('specs.change_requests', { orgId: turn.orgId, userId: turn.userId })
  // DOC-7: the folders of the specification, and how to write in them
  const foldersOn = tools && deps.toolFlag('specs.folders', { orgId: turn.orgId, userId: turn.userId })
  // IMP-1: what a spec touches, the same way
  const impactOn = tools && deps.toolFlag('specs.impact', { orgId: turn.orgId, userId: turn.userId })
  // CIX-8: processes and decision tables in words, the same way
  const ruleFilesOn = tools && deps.toolFlag('specs.rule_files', { orgId: turn.orgId, userId: turn.userId })
  // FB-3: the feedback writes while their kill switch is on
  const feedbackOn = writesOn && deps.toolFlag('specs.feedback_agent', { orgId: turn.orgId, userId: turn.userId })
  // IMP-10: reporting a security weakness while its kill switch is on (a turn that only reads reports too)
  const securityFindings = tools && deps.toolFlag('specs.security_findings', { orgId: turn.orgId, userId: turn.userId })
  // AGT-8: the web while its kill switch is on (and the organisation's setting, read below)
  const webFlag = tools && !isClosed('web_search') && deps.toolFlag('specs.agent_web_search', { orgId: turn.orgId, userId: turn.userId })
  // LIV-3: helpers while their kill switch is on (and as many as the organisation set, read below)
  const helpersOn = tools && deps.toolFlag('specs.agent_helpers', { orgId: turn.orgId, userId: turn.userId })
  // the organisation's other systems, while their kill switch is on
  const systemsOnHere = tools && systemsOn(deps.toolFlag, turn.orgId, turn.userId)
  // BRN-4: before the transaction (it may ask GitHub, at most once per repository and 10 minutes)
  const scope = deps.personScope ? await deps.personScope({ orgId: turn.orgId, projectId: turn.projectId, userId: turn.userId }) : null
  const connection = await connectionOf(env, deps, turn)
  const read = () => env.db.withOrg(
    turn.orgId,
    async (tx): Promise<Prepared> => {
      const answer = await readMessage(tx, turn.messageId)
      if (!answer || answer.status !== 'streaming') return { kind: 'final' }
      const chat = await readChat(tx, turn.chatId)
      const project = await findLiveProject(tx, turn.projectId)
      if (!chat || chat.deletedAt || !project) return { kind: 'gone', detail: 'project_or_chat_gone' }
      const { allowed, areas, guest } = await allowedSpecsActions(tx, { userId: turn.userId }, project)
      if (!allowed.includes('project.view')) return { kind: 'gone', detail: 'no_access' }
      // SGN-7: the parts of somebody who has a role on nothing else of the project
      const parts = areas ? await areasOf(tx, project.id, turn.userId) : null
      // SGN-10: nor does a guest of the organisation see the project's code, which is in its repositories
      const narrow = areas === true || guest === true
      const [names] = await tx.named('specs.agent_chat.project')<{ name: string; key: string; description: string | null; orgSlug: string }>`
        select p.name, p.key, p.description, o.slug as "orgSlug" from spec_projects p join organizations o on o.id = p.org_id
        where p.id = ${project.id} and p.org_id = ${tx.orgId}`
      const projectFacts = await projectRunnerFacts(tx, project.id, opensOnDemand(env.flagEnabled, turn.orgId))
      const facts = narrow ? withoutCode(projectFacts, turn.userId) : narrowFacts(projectFacts, scope)
      // AGT-7: a model that is no longer offered gave way to the default, and the answer says so
      if (connection.fallback) {
        await tx.named('specs.agent_chat.model_fallback')`
          update spec_agent_chat_messages set model_fallback = true where id = ${turn.messageId} and org_id = ${tx.orgId}`
      }
      // LIV-3: they read for the person who asks; an automation's run works alone
      const atOnce = chat.automationMessageId === turn.messageId ? 0 : await helpersAtOnce(tx, helpersOn)
      // TIM-2: what the chat's word stood for; a later part of a longer answer has the model of its own time
      if (connection.byWord) {
        const { helpers, ...stored } = connection.byWord.stored
        await tx.named('specs.agent_chat.answer_model')`
          update spec_agent_chat_messages set answer_model = ${JSON.stringify(helpers !== undefined && atOnce > 0 ? { ...stored, helpers } : stored)}::text::jsonb where id = ${turn.messageId} and org_id = ${tx.orgId}`
      }
      // AGT-9: a message that waits or could not start is not part of the conversation (yet)
      const everything = (await readMessages(tx, chat.id)).filter((m) => m.role === 'agent' || m.status === 'done')
      // LIV-6: the summary with which the chat began is told apart from the conversation (conversation.ts)
      const all = everything.filter((m) => !m.isSummary)
      const question = all.find((m) => m.id === turn.questionId)
      if (!question) return { kind: 'gone', detail: 'question_gone' }
      // SRC-15: the files that people pointed at, or that earlier answers read, and that their label keeps from this model
      const labels = await keptInChat(tx, everything, chat.context)
      // GRN-7: a Plan first question's turn reads only (its token too: `specs:read`), whatever the skill
      const planOnly = question.planOnly
      const writes = writesOn && !planOnly
      const testCases = testCasesOn && !planOnly && !narrow
      const itemChanges = itemChangesOn && !planOnly
      const wireframes = wireframesOn && !planOnly && !narrow
      const contracts = contractsOn && !planOnly && !narrow
      const feedbackAvailable = feedbackOn && !planOnly && !narrow
      // AGT-1: what the question is about (a question from before AGT-1 has the chat's), read again as the person now
      const reader: ContextReader = { userId: turn.userId, projectId: project.id, knowledgeOn: deps.toolFlag('specs.knowledge', { orgId: turn.orgId, userId: turn.userId }), testsOn: deps.toolFlag('specs.tests', { orgId: turn.orgId, userId: turn.userId }), ownArea: true }
      const asked = question.context === undefined ? chat.context : question.context
      const loaded = asked ? await promptContextOf(tx, reader, asked) : null
      const docs = allowed.includes('document.read') ? await promptDocuments(tx, project.id, loaded?.kind === 'document' ? loaded.documentId : null, deps.toolFlag('specs.rule_states', { orgId: turn.orgId, userId: turn.userId }), { userId: turn.userId, at: new Date(env.now()) }) : { context: null, others: [], left: null }
      const context = promptContext(loaded, docs.context)
      // a session that holds the chat gets what the person looks at now when it changed since their last question, or
      // when they may no longer read it
      // (AGT-9: a steer is not a question: it has no context of its own)
      const before = [...all].reverse().find((m) => m.role === 'person' && !m.steeredInto && m.createdAt < question.createdAt && m.id !== question.id)
      const askedBefore = before ? (before.context === undefined ? chat.context : before.context) : null
      const changed = !sameContext(askedBefore, asked) || (asked !== null && context === null)
      const contextNow = before && changed ? contextChange(context, askedBefore) : null
      // AGT-4: what the question points the agent at, read again as the person (unless the kill switch is off); an
      // earlier question's references go by name into the conversation a new session gets
      const referencesOn = env.flagEnabled('specs.agent_chat_references', { orgId: turn.orgId, userId: turn.userId })
      const pointedAt = question.references.filter((r) => !labels.isKeptReference(r))
      const refs = referencesOn && pointedAt.length > 0 ? await promptReferencesOf(tx, reader, pointedAt) : { references: [], unavailable: 0 }
      const keptByLabel = new Set(labels.ofQuestion(question, asked).kept).size
      // AGT-4.2: the question's files (ready ones of the chat, text within the same budget), unless the kill switch is
      // off; an earlier question's files go by name into the conversation a new session gets
      const attachmentsOn = env.flagEnabled('specs.agent_chat_attachments', { orgId: turn.orgId, userId: turn.userId })
      const files = attachmentsOn
        ? await questionAttachments(tx, { id: question.id, attachmentIds: question.attachments.map((a) => a.id) }, AGENT_CHAT_PROMPT_SOURCE_CHARS)
        : { attachments: [], unavailable: 0 }
      const added: AgentChatPromptReference[] = [
        ...refs.references,
        ...files.attachments.map((a): AgentChatPromptReference => ({
          kind: 'attachment',
          attachment: {
            id: a.id,
            name: a.name,
            contentType: a.contentType,
            sizeBytes: a.sizeBytes,
            width: a.width,
            height: a.height,
            text: a.text,
            ...(a.readingReport.length > 0 ? { readingNotes: readingNoteTexts(a.readingReport) } : {}),
            ...ticketExportField(a.text),
          },
        })),
      ]
      const attachmentsAvailable = attachmentsOn && all.some((m) => m.attachments.length > 0)
      // AGT-3: the skill the question chose, read again as the person (one gone or no longer theirs is said to be), and
      // the project's skills for the agent to load, unless the kill switch is off
      const skillsOn = env.flagEnabled('specs.agent_chat_skills', { orgId: turn.orgId, userId: turn.userId })
      const chosenId = skillsOn ? (question.skillIds[0] ?? null) : null
      const chosen = chosenId ? await readableSkill(tx, reader, chosenId) : null
      // GRN-7: a Plan first turn without a skill of its own follows the project's Plan skill (its copy, as the person reads it)
      const planSkill = planOnly && skillsOn && chosenId === null && allowed.includes('document.read') ? await readablePlanSkill(tx, reader) : null
      const skills = skillsOn && allowed.includes('document.read') ? promptSkillsOf(await skillFactsOf(tx, project.id)) : []
      // SSK-2.2: the skills tied to each kind of writing, and the whole text of those tied to the kind of the document
      // the question is about (read again as the person), unless a kill switch is off
      const rulesOn = skillsOn && env.flagEnabled('specs.skill_rules', { orgId: turn.orgId, userId: turn.userId }) && allowed.includes('document.read')
      const deep = deps.toolFlag(FULL_DEPTH_FLAG, { orgId: turn.orgId, userId: turn.userId })
      const ruleSkills = rulesOn ? await ruleSkillsOf(tx, project.id, deep) : []
      const writingRules = chatWritingRules(ruleSkills, deep)
      const contextAction = context?.kind === 'document' ? skillRuleActionOfKind(context.document.kind, deep) : null
      const contextRules = await rulesWithText(tx, reader, ruleSkills, contextAction, deep)
      const skillInput = {
        rules: contextRules.map(ruleForPrompt),
        documentKind: context?.kind === 'document' ? context.document.kind : '',
        chosen: chosen ? promptChosenSkill(chosen, deep) : null,
        chosenUnavailable: chosenId !== null && chosen === null,
      }
      const included = new Set(agentChatTurnSkillLines(skillInput, true).includedRules)
      const skillReads = contextRules.filter((k) => included.has(k.id)).map((k): SkillRead => ({ id: k.id, revision: k.revision, cases: k.cases }))
      // a session that holds the chat had the chat's last answer: as AGT-1 does with the document, it gets the rules
      // again only when that answer did not hold them as read at their current revision (edited since, or never read)
      const lastAnswer = [...all].reverse().find((m) => m.role === 'agent' && m.id !== answer.id && m.createdAt <= answer.createdAt)
      const held = contextRules.length > 0 && lastAnswer?.status === 'done' ? await turnSkillReads(tx, { chatId: chat.id, messageId: lastAnswer.id }) : {}
      const followRules = contextRules.filter((k) => !isSkillRead(held, k))
      const followUpLines = agentChatTurnSkillLines(skillInput, true, followRules.map(ruleForPrompt)).lines
      const referenceLines = (withTools: boolean, budget: number) =>
        agentChatReferenceLines(added, { toolsAvailable: withTools, knowledgeAvailable: withTools && knowledge, unavailable: refs.unavailable + files.unavailable, keptByLabel, budget })
      const earlier = all.filter((m) => m.id !== question.id && m.id !== answer.id && m.createdAt <= answer.createdAt)
      const said = conversationOf(earlier, labels, { references: referencesOn, attachments: attachmentsOn, skills: skillsOn })
      const messages: AgentChatTurnMessage[] = [...said]
      messages.push({ role: 'person', text: question.text })
      const submodules = await checkoutSubmodules(tx, facts.workspaceId, facts.repositoryIds)
      const codeReleases = env.flagEnabled(CODE_RELEASES_FLAG, { orgId: turn.orgId }) ? await releasesWithCode(tx, project.id, new Set([...facts.repositoryIds, ...facts.readingIds])) : []
      const today = await todayOf(tx, new Date(env.now()))
      const base = {
        // SGN-7: with a role on parts of the project, not what it says about all of it (`projectDetailJson` neither)
        project: { name: names?.name ?? '', key: names?.key ?? '', orgId: tx.orgId, orgSlug: names?.orgSlug ?? '', projectId: project.id, description: areas ? null : (names?.description ?? null) },
        // KB-4: the agent dates a decision log's entries and meeting notes with it; TRC-4: the day that decides which files hold
        today: today.day,
        timeZone: today.timeZone,
        context,
        documents: docs.others,
        ...(docs.left ? { documentsLeft: docs.left } : {}),
        repositories: facts.repositoryNames,
        ...(facts.notRead.length > 0 ? { repositoriesNotRead: facts.notRead.map((n) => n.fullName) } : {}),
        // RPO-5.1: opened with a tool of the turn, so without the tools they cannot be read
        ...(facts.readingNames.length > 0 ? { repositoriesOnDemand: facts.readingNames } : {}),
        ...(facts.readingNames.length > 0 && searchesAllCode(env.flagEnabled, turn.orgId) ? { searchesAllCode: true } : {}),
        ...(facts.unreadNames.length > 0 ? { repositoriesUnread: facts.unreadNames } : {}),
        // RPO-10: of the repositories read here, for this person
        ...(codeReleases.length > 0 ? { codeReleases: codeReleases.map((r) => ({ name: r.name, repositories: r.code.map((c) => c.fullName) })) } : {}),
        // RPO-11: what the runner said of the submodules in these checkouts
        ...(submodules.length > 0 ? { submodules } : {}),
        knowledgeAvailable: knowledge,
        outlineAvailable: env.flagEnabled(KNOWLEDGE_OUTLINE_FLAG, { orgId: turn.orgId, userId: turn.userId }),
        validityAvailable: validityOn(turn.orgId),
        trustAvailable: trustOn(turn.orgId),
        sourceOrderAvailable: env.flagEnabled(FULL_DEPTH_FLAG, { orgId: turn.orgId, userId: turn.userId }),
        twoWaysAvailable: env.flagEnabled(TWO_WAYS_FLAG, { orgId: turn.orgId, userId: turn.userId }),
        // TRC-1: the files its suggestions rest on are named with them, where there is a file to name
        ...(knowledge && deps.toolFlag('specs.requirement_sources', { orgId: turn.orgId, userId: turn.userId }) && (await hasReadableKnowledge(tx, turn.userId, project.id)) ? { namedSourcesAvailable: true } : {}),
        attachmentsAvailable,
        skills,
        writingRules,
        // SCP-9: the tool is named where there is something to propose
        ...(tools && deps.toolFlag('specs.repository_templates', { orgId: turn.orgId, userId: turn.userId }) && (await hasRepositoryTemplates(tx)) ? { repositoryTemplatesAvailable: true } : {}),
        // SCP-10: the same with variants, whose marks it keeps
        ...(tools && deps.toolFlag(VARIANTS_FLAG, { orgId: turn.orgId, userId: turn.userId }) && (await projectVariants(tx, project.id)).dimensions.length > 0 ? { variantsAvailable: true } : {}),
        // IMP-8: the same with what was measured of the system that runs today
        ...(tools && deps.toolFlag('specs.measurements', { orgId: turn.orgId, userId: turn.userId }) && (await countImports(tx, project.id)) > 0 ? { measurementsAvailable: true } : {}),
        // RPL-1: the same with a parity plan
        ...(tools && deps.toolFlag('specs.parity', { orgId: turn.orgId, userId: turn.userId }) && (await readPlans(tx, project.id)).length > 0 ? { parityAvailable: true } : {}),
        // RPL-6: the same with differences that wait for a decision
        ...(tools && deps.toolFlag('specs.parity_runs', { orgId: turn.orgId, userId: turn.userId }) && (await hasOpenDifferences(tx, project.id)) ? { runDifferencesAvailable: true } : {}),
        // RPL-5: the same with a plan for a switch-over
        ...(tools && deps.toolFlag('specs.cutover', { orgId: turn.orgId, userId: turn.userId }) && (await readCutoverPlans(tx, project.id)).length > 0 ? { cutoverAvailable: true } : {}),
        // SCP-14: the same with goals that have an ID
        ...(tools && deps.toolFlag('specs.goals', { orgId: turn.orgId, userId: turn.userId }) && (await hasGoals(tx, project.id)) ? { goalsAvailable: true } : {}),
        // RPL-9: the same with a list for closing the old system
        ...(tools && deps.toolFlag('specs.closing', { orgId: turn.orgId, userId: turn.userId }) && (await hasOpenClosing(tx, project.id)) ? { closingAvailable: true } : {}),
        // IMP-9: the same with an upgrade of SAP or Salesforce that was compared
        ...(tools && deps.toolFlag('specs.platform_upgrades', { orgId: turn.orgId, userId: turn.userId }) && (await hasComparedUpgrade(tx, project.id)) ? { platformUpgradeAvailable: true } : {}),
        // RPL-8: the same with products that become one, while rows have no choice
        ...(tools && deps.toolFlag('specs.product_merge', { orgId: turn.orgId, userId: turn.userId }) && (await hasOpenMerge(tx, project.id)) ? { mergeAvailable: true } : {}),
        // DFT-2: a difference is one of the whole project, so not for a person who sees a part of it
        ...(tools && !narrow && deps.toolFlag(DIFFERENCES_FLAG, { orgId: turn.orgId, userId: turn.userId }) ? { differencesAvailable: true } : {}),
        // DBR-7: the same with test cases that no rule is linked to
        ...(tools && deps.toolFlag('specs.tests', { orgId: turn.orgId, userId: turn.userId }) && deps.toolFlag('specs.test_case_rules', { orgId: turn.orgId, userId: turn.userId }) && (await hasCasesToLink(tx, project.id)) ? { testLinksAvailable: true } : {}),
        // OLD-8: made-up rows for the rules that a person wants to test
        ...(tools && !narrow && deps.toolFlag('specs.tests', { orgId: turn.orgId, userId: turn.userId }) && deps.toolFlag(TEST_DATA_FLAG, { orgId: turn.orgId, userId: turn.userId }) ? { testDataAvailable: true } : {}),
        // KNW-5: clickable designs and slides, each a page of its own
        ...(tools && !narrow && deps.toolFlag(DRAWINGS_FLAG, { orgId: turn.orgId, userId: turn.userId }) ? { drawingsAvailable: true } : {}),
        // PGE-7: one page for people who decide
        ...(tools && !narrow && deps.toolFlag(SUMMARIES_FLAG, { orgId: turn.orgId, userId: turn.userId }) ? { summariesAvailable: true } : {}),
        // RPL-7: the project says where its features are live
        ...(tools && deps.toolFlag('specs.places', { orgId: turn.orgId, userId: turn.userId }) && (await hasPlaces(tx, project.id)) ? { placesAvailable: true } : {}),
        // SGN-4.2: a programme's numbers and its weekly page, in a chat of a programme
        ...(tools && deps.toolFlag('specs.programmes', { orgId: turn.orgId, userId: turn.userId }) && (await isProgramme(tx, project.id)) ? { programmeAvailable: true } : {}),
        // LRN-3: a person goes on with the chat of a run: what they decide is kept for the next one
        ...(tools && chat.automationId && chat.automationRunId && chat.automationMessageId !== turn.messageId && (await runKeepsNotes(tx, chat.automationId, chat.automationRunId)) ? { runNotesAvailable: true } : {}),
      }
      // AGT-2.3: the limits the MCP server holds the turn to, as the prompt states them
      const writeLimits = {
        suggestions: env.config.chatSuggestionsPerTurn,
        documents: env.config.chatDocumentsPerTurn,
        comments: env.config.chatCommentsPerTurn,
        proposals: AGENT_CHAT_LIMITS.proposalsPerMessage,
        mentions: AGENT_CHAT_LIMITS.mentionsPerComment,
      }
      // GRN-2: a person's turn may ask; an automation's run is read by nobody (its first message says to comment instead)
      const questions = questionsOn && chat.automationMessageId !== turn.messageId
      // EAS-2: one question at a time, and how many the person answered in a row
      const oneByOne = questions && deps.toolFlag(FULL_DEPTH_FLAG, { orgId: turn.orgId, userId: turn.userId })
      const courseLines = oneByOne ? agentChatCourseLines({ asked: await askedInARow(tx, chat.id, all.filter((m) => m.id !== answer.id && m.createdAt <= question.createdAt)), enough: question.answers?.enough === true }) : []
      // GRN-7: a Plan first turn ends with options and a card; the answers to that card carry the pick out (or, skipped,
      // change nothing)
      const planLines = (withTools: boolean) =>
        planOnly ? agentChatPlanFirstLines({ toolsAvailable: withTools, questionsAvailable: questions, plan: planSkill ? { name: planSkill.name, title: planSkill.title, instructions: skillWords(planSkill, deep) } : null }) : []
      const planned = question.answers ? all.find((m) => m.id === question.answers?.messageId && m.role === 'agent') : undefined
      const carryOutLines = (withTools: boolean) =>
        question.answers && planned?.planOnly ? agentChatCarryOutPlanLines({ toolsAvailable: withTools, writesAvailable: writes, skipped: !picksPlan(question.answers) }) : []
      // a button's request names its tool, where the turn has it: the agent calls it before it reads the project's documents
      const toolLines = question.task !== null && question.task !== 'new_change' && question.task !== 'go_on' && base[TASK_TOLD[question.task]] === true && writes ? agentChatTaskLines(question.task) : []
      // HLP-2: the one card of a new change, and its first draft once the person agreed (also after the answers to the agent's questions)
      const change = writes && isAboutNewChange(all, question)
        ? await newChangeLines(tx, project.id, { agreed: all.some((m) => m.proposals.some((p) => p.kind === 'document' && p.change !== undefined && p.applied !== null)), canAsk: questions, onePage: fullDepthOn && !narrow, oneByOne: fullDepthOn })
        : null
      const taskLines = change?.lines ?? toolLines
      // TRC-9: what became of the texts that waited for the person when they wrote this question
      const texts = before ? await decidedSince(tx, chat.id, before.createdAt) : null
      const heldLines = texts ? agentChatHeldTextLines(texts.decided, texts.waiting) : []
      // AGT-2.2: which of its proposals the person applied since then, with the ids of what they made
      const states = before ? proposalStates(all.filter((m) => m.role === 'agent' && m.id !== answer.id), before.createdAt) : null
      const proposalLines = states ? agentChatProposalStateLines(states.applied, states.waiting, states.takenBack) : []
      // RPO-7.2: a person writes in a chat that worked on a long recovery run: what that work was told holds no more
      const ofRun = await runDocumentsOfChat(tx, chat.id)
      const runLines = (withTools: boolean) => (ofRun ? afterRunLines(ofRun, { writes: writes && withTools }) : [])
      // AGT-8: a person's turn searches the web while the kill switch and the organisation's setting are on (an
      // automation's run does not: its run is read by nobody, and nobody asked it to reach out)
      const webSearch = webFlag && chat.automationMessageId !== turn.messageId && (await orgWebSearchOn(tx)) ? 'on' : 'off'
      // other systems of the organisation, for a person whose role is on the whole project (knowledge/systems/service.ts)
      const systems = systemsOnHere && !narrow && chat.automationMessageId !== turn.messageId ? systemsForPrompt(await askableSystems(tx, project.id, turn.userId, Date.now())) : []
      // DSI-4: the agreed terms that occur in what the turn is about (a session that holds the chat: in what is new)
      const termLines = async (texts: string[], documentId: string | null) =>
        termsPromptLines(await promptTerms(tx, { flagEnabled: (key, who) => deps.toolFlag(key, who) }, { projectId: project.id, userId: turn.userId, documentId, texts }))
      const documentId = loaded?.kind === 'document' ? loaded.documentId : null
      const mayRead = allowed.includes('document.read')
      const allTerms = mayRead ? await termLines([question.text, ...textsIn(context), ...textsIn(refs.references), ...files.attachments.map((a) => a.text ?? ''), ...messages.slice(-10).map((m) => m.text)], documentId) : []
      const newTerms = mayRead && before ? await termLines([question.text, ...(contextNow ?? []), ...textsIn(refs.references), ...files.attachments.map((a) => a.text ?? '')], contextNow ? documentId : null) : allTerms
      // LNG-3: the language of the project's documents, and of the one the question is about, when one is not English
      const standard = await projectWritingStandard(tx, project.id)
      const { language } = standard
      // DPH-2: said again before each question, as somebody may have changed the template since the last one
      const featureLines = writes && fullDepthOn ? agentChatFeatureTemplateLines(featureTemplateLines((await featureTemplateOf(tx, project.id)).markdown)) : []
      // DPH-7: where what a feature does is written; a role on a part, and a guest, make no documents
      const onePage = writes && fullDepthOn && !narrow ? agentChatOnePageLines({ ...(await onePageFacts(tx, project.id)), testCases }) : []
      const standardLines = writes ? [...agentChatStandardLines(standard), ...onePage, ...featureLines] : []
      const inLanguage = (withTools: boolean) => ({ project: language, document: about, featureTemplate: withTools && featureLines.length > 0 })
      const about = context?.kind === 'document' && context.document.markdown ? writingLanguageOf({ kind: context.document.kind, markdown: context.document.markdown }, [], language) : null
      const index = foldersOn && mayRead ? await agentIndex(tx, project.id, areas === true) : null
      const partLines = parts ? agentChatPartLines(parts.map((a) => a.title)) : guest ? agentChatGuestLines() : []
      // TIM-1: how to write what takes long; and in a later part of an answer what is there already and what is left
      const longer = isAtWork(answer.work) && turn.work ? answer.work : null
      const mayTakeTime = writes && env.flagEnabled('specs.full_depth', { orgId: turn.orgId, userId: turn.userId })
      const minutesOf = (ms: number) => Math.max(1, Math.round(ms / 60_000))
      const soFar =
        longer && turn.work && turn.work.part > 1
          ? {
              part: turn.work.part,
              minutes: minutesOf(Date.parse(longer.until) - env.now()),
              cutOff: turn.work.takesOver !== undefined || longer.failures > 0,
              pages: answer.pages.map((page) => ({ ...page, left: titlesLeft(page) })),
              open: (answer.todo?.lines ?? []).filter((l) => l.state === 'open' || l.state === 'doing').map((l) => l.words),
              text: turn.work.text,
            }
          : null
      const paid = all.reduce((sum, m) => sum + (m.role === 'agent' && m.id !== answer.id ? (m.costUsd ?? 0) : 0), 0)
      const costLines = paid > 0 && agentChatAsksCost(question.text) ? [agentChatCostLine(paid)] : []
      // TIM-1: the words ask to write, and nothing else says how: no skill or plan that the person chose, no button, no run
      const writeLines = longer?.kind === 'writing' && !soFar && chosenId === null && !planOnly && !question.answers && taskLines.length === 0 && !ofRun && asksToWrite(question.text) ? agentChatAskedToWriteLines() : []
      // DPH-8: a picture, notes or a frame that the person gave: what was taken from them is shown before anything is written
      const gave = (m: AgentChatMessageRow) => m.attachments.length > 0 || m.taken !== null || m.references.some((r) => r.kind === 'knowledgeFile') || FIGMA_LINK.test(m.text)
      const takenLines = writes && questions && !planOnly && !ofRun && fullDepthOn && all.some(gave) ? AGENT_CHAT_TAKEN_INSTRUCTIONS : []
      // each prompt within what the runner takes: the references' text gives way first (turn-prompt.ts)
      const prompts = agentChatTurnPrompts({
        base: { ...base, ...(mayTakeTime ? { workMinutes: minutesOf(env.config.chatRequestTimeoutMs) } : {}), webSearch, systems, feedbackAvailable, securityFindingsAvailable: securityFindings && !narrow, goalsAvailable: base.goalsAvailable === true && !narrow, ...(index ? { specIndex: { ...indexForPrompt(index), organises: writes && !narrow && allowed.includes('document.edit') } } : {}) },
        writes,
        writeLimits,
        questions,
        oneQuestion: oneByOne,
        testCases,
        itemChanges,
        wireframes,
        contracts,
        // SGN-7: the tools of a part (mcp/area-tools.ts) have none of these
        terms: termsOn && !narrow,
        companyMap: termsOn && !narrow && deps.toolFlag(COMPANY_MAP_FLAG, { orgId: turn.orgId, userId: turn.userId }),
        quality: qualityOn && !narrow,
        demands: demandsOn && !narrow,
        topics: topicsOn && !narrow,
        cases: fullDepthOn && !narrow,
        questionSets: questionSetsOn && !narrow,
        openPoints: openPointsOn && !narrow,
        outsideActions: outsideActionsOn && !narrow,
        changeRequests: changeRequestsOn && !narrow,
        impact: impactOn && !narrow,
        ruleFiles: ruleFilesOn && !narrow,
        messages,
        summary: summaryOf(everything, labels),
        skill: (withTools) => [...partLines, ...costLines, ...agentChatLanguageLines(inLanguage(withTools)), ...(withTools ? standardLines : []), ...allTerms, ...agentChatTurnSkillLines(skillInput, withTools).lines, ...(withTools ? takenLines : []), ...planLines(withTools), ...runLines(withTools), ...heldLines, ...proposalLines, ...carryOutLines(withTools), ...(withTools ? courseLines : []), ...(withTools ? taskLines : []), ...writeLines],
        followUpSkill: [...partLines, ...costLines, ...agentChatLanguageLines(inLanguage(true), contextNow === null), ...standardLines, ...newTerms, ...followUpLines, ...takenLines, ...planLines(true), ...runLines(true), ...heldLines, ...proposalLines, ...carryOutLines(true), ...courseLines, ...taskLines, ...writeLines],
        references: referenceLines,
        goesOn: soFar ? (continued) => agentChatWorkGoesOnLines(soFar, continued) : null,
        contextNow,
        notRead: agentChatNotReadLines(notRead(earlier, said, question.text)),
        maxChars: Math.min(deps.promptMaxChars ?? SPEC_AGENT_CHAT_PROMPT_MAX_CHARS, SPEC_AGENT_CHAT_PROMPT_MAX_CHARS),
      })
      // SRC-15: on another connection, or once a file that an earlier answer read is kept from this one, the runner's session goes:
      // it holds what was read
      const last = [...all].reverse().find((m) => m.role === 'agent' && m.id !== answer.id && m.agentModel !== null)
      // LIV-6: and so does the one that wrote the summary, which was told to do nothing else
      const isAfterSummary = everything.length > all.length && !all.some((m) => m.role === 'agent' && m.id !== answer.id && m.status === 'done')
      // a later part goes on in the session of the part before it
      const isFresh = !(turn.work && turn.work.part > 1) && ((last !== undefined && last.agentModel !== connection.model) || isAfterSummary || everything.some(labels.isKeptAnswer))
      await tx.named('specs.agent_chat.agent_model')`update spec_agent_chat_messages set agent_model = ${connection.model} where id = ${answer.id} and org_id = ${tx.orgId}`
      await noteFiles(tx, { messageId: answer.id }, labels.ofQuestion(question, asked))
      const helpers = atOnce > 0 ? { atOnce, prompt: buildAgentChatHelperInstructions({ ...base, toolsAvailable: true }, partLines).slice(0, SPEC_AGENT_HELPER_PROMPT_MAX_CHARS), ...connection.byWord?.helpers } : null
      const request: Omit<SpecAgentChatRequest, 'mcp' | 'helpers'> = {
        chatId: turn.chatId,
        messageId: turn.messageId,
        ...prompts,
        maxCostUsd: turn.maxCostUsd,
        timeoutMs: turnTimeoutMs(env, turn),
        // RUN-03 checks each repository out at `<REPOSITORY_MOUNT_ROOT>/<owner>/<name>`; the agent reads them there
        ...(facts.repositoryNames.length + facts.readingNames.length > 0 ? { workingDirectory: REPOSITORY_MOUNT_ROOT, repositories: facts.repositoryNames } : {}),
        ...connection.named,
        ...(isFresh ? { fresh: true } : {}),
        ...(deps.idleMs !== undefined ? { idleMs: deps.idleMs } : {}),
        ...(turn.work ? { part: turn.work.part } : {}),
      }
      return {
        kind: 'go',
        request,
        tools,
        helpers,
        writes,
        workspaceId: facts.workspaceId,
        ownerUserId: facts.ownerUserId,
        repositoryIds: facts.repositoryIds,
        workspaceRepositoryIds: facts.workspaceRepositoryIds,
        readingIds: facts.readingIds,
        workspaceReadingIds: facts.workspaceReadingIds,
        accessKey: facts.accessKey,
        notRead: facts.notRead,
        chosenSkillId: chosen?.id ?? planSkill?.id ?? null,
        workSkillId: change?.skillId ?? null,
        skillReads,
        model: connection.model,
      }
    },
    { userId: turn.userId, name: 'specs.agent_chat.prepare' },
  )
  // TRC-9: the person of the chat may have left files out: neither the prompt nor the conversation holds what they say
  const before = await env.db.withOrg(
    turn.orgId,
    async (tx) => ({ leftOut: (await leftOutOf(tx, turn.chatId)).files, isRun: (await readChat(tx, turn.chatId))?.automationMessageId === turn.messageId }),
    { userId: turn.userId, name: 'specs.agent_chat.left_out' },
  )
  const forTheModel = () => withoutFiles(before.leftOut, () => forModel(connection.model, read))
  // KNW-3: the answer goes to the person of the chat alone, so it may rest on what they keep for themselves; an automation's run never does
  return before.isRun ? withoutPrivateArea(forTheModel) : withPrivateArea(forTheModel)
}

/** RPO-7.2: the same for an answer that works on a long recovery run: only its area, and nothing else of the project (recovery-turn.ts). */
async function prepareRecovery(env: AgentChatEnv, deps: AgentChatTurnsDeps, turn: AgentChatTurnStart): Promise<Prepared> {
  const who = { orgId: turn.orgId, userId: turn.userId }
  const tools = deps.toolFlag('specs.mcp', who)
  const scope = deps.personScope ? await deps.personScope({ orgId: turn.orgId, projectId: turn.projectId, userId: turn.userId }) : null
  const connection = await connectionOf(env, deps, turn)
  const read = () => env.db.withOrg(
    turn.orgId,
    async (tx): Promise<Prepared> => {
      const answer = await readMessage(tx, turn.messageId)
      if (answer?.status !== 'streaming') return { kind: 'final' }
      const chat = await readChat(tx, turn.chatId)
      const project = await findLiveProject(tx, turn.projectId)
      const work = await recoveryTurnOf(tx, turn.messageId)
      if (!chat || chat.deletedAt || !project || !work) return { kind: 'gone', detail: 'project_or_chat_gone' }
      const { allowed } = await allowedSpecsActions(tx, { userId: turn.userId }, project)
      if (!allowed.includes('document.edit')) return { kind: 'gone', detail: 'no_access' }
      const given = await modelOfAnswer(tx, turn.messageId)
      // it waited in line, and an admin took the model away meanwhile
      if (given && !(await isStillOffered(tx, project.id, given))) return { kind: 'gone', detail: MODEL_AWAY }
      const [names] = await tx.named('specs.agent_chat.project')<{ name: string; key: string; orgSlug: string }>`
        select p.name, p.key, o.slug as "orgSlug" from spec_projects p join organizations o on o.id = p.org_id
        where p.id = ${project.id} and p.org_id = ${tx.orgId}`
      const facts = narrowFacts(await projectRunnerFacts(tx, project.id, opensOnDemand(env.flagEnabled, turn.orgId)), scope)
      // what failed or waits is not part of the conversation; the common list says what an answer that failed proposed
      const messages = (await readMessages(tx, chat.id)).filter((m) => m.id !== answer.id && m.createdAt <= answer.createdAt && (m.status === 'done' || (m.role === 'agent' && m.status === 'canceled')))
      const writes = tools && deps.toolFlag('specs.agent_writes', who)
      const today = await todayOf(tx, new Date(env.now()))
      const made = await recoveryPrompt(env, tx, {
        work,
        userId: turn.userId,
        messageId: turn.messageId,
        base: { project: { name: names?.name ?? '', key: names?.key ?? '', orgId: tx.orgId, orgSlug: names?.orgSlug ?? '', projectId: project.id }, today: today.day, timeZone: today.timeZone },
        messages,
        repositoryNames: facts.repositoryNames,
        readingNames: facts.readingNames,
        several: facts.repositoryNames.length + facts.readingNames.length + facts.unreadNames.length + facts.notRead.length > 1,
        writes,
        questions: tools && deps.toolFlag('specs.agent_questions', who),
        securityFindings: tools && deps.toolFlag('specs.security_findings', who),
        fullDepth: writes && deps.toolFlag(FULL_DEPTH_FLAG, who),
        rules: env.flagEnabled('specs.skill_rules', who) && env.flagEnabled('specs.agent_chat_skills', who),
        sources: {
          knowledge: tools && deps.toolFlag('specs.knowledge', who),
          tickets: tools && deps.toolFlag('specs.agent_tracker_items', who) && deps.toolFlag('specs.tracker_comments', who),
          outline: env.flagEnabled(KNOWLEDGE_OUTLINE_FLAG, who),
          trust: trustOn(turn.orgId),
          validity: validityOn(turn.orgId),
          twoWays: env.flagEnabled(TWO_WAYS_FLAG, who),
        },
        maxChars: deps.promptMaxChars ?? SPEC_AGENT_CHAT_PROMPT_MAX_CHARS,
      })
      if (!made) return { kind: 'gone', detail: 'repository_not_read' }
      const { skillId, skillReads = [], ...prompt } = made
      return {
        kind: 'go',
        request: {
          chatId: turn.chatId,
          messageId: turn.messageId,
          ...prompt,
          maxCostUsd: turn.maxCostUsd,
          timeoutMs: turnTimeoutMs(env, turn),
          ...connection.named,
          ...(deps.idleMs !== undefined ? { idleMs: deps.idleMs } : {}),
        },
        helpers: null,
        tools,
        writes,
        workspaceId: facts.workspaceId,
        ownerUserId: facts.ownerUserId,
        repositoryIds: facts.repositoryIds,
        workspaceRepositoryIds: facts.workspaceRepositoryIds,
        readingIds: facts.readingIds,
        workspaceReadingIds: facts.workspaceReadingIds,
        accessKey: facts.accessKey,
        notRead: [],
        chosenSkillId: null,
        workSkillId: skillId ?? null,
        skillReads,
        model: connection.model,
      }
    },
    { userId: turn.userId, name: 'specs.recovery.prepare' },
  )
  // WHL-6: what the person left out at the start stands in the chat (recovery/left-out.ts); its prompt neither names it nor holds a word of it
  const leftOut = await env.db.withOrg(turn.orgId, async (tx) => (await leftOutOf(tx, turn.chatId)).files, { userId: turn.userId, name: 'specs.agent_chat.left_out' })
  return withoutFiles(leftOut, () => withoutPrivateArea(() => forModel(connection.model, read)))
}

/** LIV-6: the same for the answer that writes the summary with which a chat begins: only the chat before it (summary-turn.ts). */
async function prepareSummary(env: AgentChatEnv, deps: AgentChatTurnsDeps, turn: AgentChatTurnStart): Promise<Prepared> {
  const who = { orgId: turn.orgId, userId: turn.userId }
  const scope = deps.personScope ? await deps.personScope({ orgId: turn.orgId, projectId: turn.projectId, userId: turn.userId }) : null
  const connection = await connectionOf(env, deps, turn)
  const read = () => env.db.withOrg(
    turn.orgId,
    async (tx): Promise<Prepared> => {
      const answer = await readMessage(tx, turn.messageId)
      if (answer?.status !== 'streaming') return { kind: 'final' }
      const chat = await readChat(tx, turn.chatId)
      const project = await findLiveProject(tx, turn.projectId)
      if (!chat || chat.deletedAt || !project) return { kind: 'gone', detail: 'project_or_chat_gone' }
      const { allowed, areas, guest } = await allowedSpecsActions(tx, { userId: turn.userId }, project)
      if (!allowed.includes('project.view')) return { kind: 'gone', detail: 'no_access' }
      const maxChars = Math.min(deps.promptMaxChars ?? SPEC_AGENT_CHAT_PROMPT_MAX_CHARS, SPEC_AGENT_CHAT_PROMPT_MAX_CHARS)
      const made = await summaryTurn(tx, chat, { on: conversationSwitches(env.flagEnabled, who), now: new Date(env.now()), maxChars })
      if (!made) return { kind: 'gone', detail: 'chat_before_gone' }
      await tx.named('specs.agent_chat.agent_model')`update spec_agent_chat_messages set agent_model = ${connection.model} where id = ${answer.id} and org_id = ${tx.orgId}`
      await noteFiles(tx, { messageId: answer.id }, made.files)
      // it runs where an answer of this person does
      const projectFacts = await projectRunnerFacts(tx, project.id, opensOnDemand(env.flagEnabled, turn.orgId))
      const facts = areas === true || guest === true ? withoutCode(projectFacts, turn.userId) : narrowFacts(projectFacts, scope)
      return {
        kind: 'go',
        request: {
          chatId: turn.chatId,
          messageId: turn.messageId,
          ...made.request,
          maxCostUsd: turn.maxCostUsd,
          timeoutMs: turnTimeoutMs(env, turn),
          ...connection.named,
          // written again after it failed: never by a session that was told so before
          fresh: true,
          ...(deps.idleMs !== undefined ? { idleMs: deps.idleMs } : {}),
        },
        helpers: null,
        tools: false,
        writes: false,
        workspaceId: facts.workspaceId,
        ownerUserId: facts.ownerUserId,
        repositoryIds: facts.repositoryIds,
        workspaceRepositoryIds: facts.workspaceRepositoryIds,
        readingIds: facts.readingIds,
        workspaceReadingIds: facts.workspaceReadingIds,
        accessKey: facts.accessKey,
        notRead: [],
        chosenSkillId: null,
        workSkillId: null,
        skillReads: [],
        model: connection.model,
      }
    },
    { userId: turn.userId, name: 'specs.agent_chat.prepare_summary' },
  )
  const leftOut = await env.db.withOrg(turn.orgId, async (tx) => (await leftOutOf(tx, turn.chatId)).files, { userId: turn.userId, name: 'specs.agent_chat.left_out' })
  // KNW-3: it goes to the person of the chat alone, like every answer of it
  return withoutFiles(leftOut, () => forModel(connection.model, () => withPrivateArea(read)))
}

// ── the turn ────────────────────────────────────────────────────────────────

/**
 * What `AgentChatEnv.startTurn` and `stopTurn` are with a runner: `start` holds the turn in the background (it never
 * throws; the answer ends with a code when something fails), `stop` tells the runner to stop the chat's turn.
 */
type TurnRef = Pick<AgentChatTurnStart, 'orgId' | 'chatId' | 'messageId' | 'userId'>

/** The chat's agent workspace on its runner (any instance may reach it), or null when the project has none. */
async function runnerOf(env: AgentChatEnv, deps: AgentChatTurnsDeps, turn: TurnRef, timeoutMs: number): Promise<{ target: RunnerCallTarget; runnerWsId: string } | null> {
  const workspaceId = await env.db.withOrg(
    turn.orgId,
    async (tx) => {
      // BRN-4: the workspace the answer ran on, else (an answer that has not reached one yet) the project's
      const [row] = await tx.named('specs.agent_chat.workspace')<{ workspaceId: string | null }>`
        select coalesce(
          (select m.workspace_id from spec_agent_chat_messages m where m.id = ${turn.messageId} and m.org_id = c.org_id and m.chat_id = c.id),
          p.agent_workspace_id) as "workspaceId"
        from spec_agent_chats c join spec_projects p on p.id = c.project_id and p.org_id = c.org_id
        where c.id = ${turn.chatId} and c.org_id = ${tx.orgId}`
      return row?.workspaceId ?? null
    },
    { name: 'specs.agent_chat.workspace' },
  )
  if (!workspaceId) return null
  const target: RunnerCallTarget = { orgId: turn.orgId, workspaceId }
  const ws = await runnerWorkspaceId(deps.runnerCalls, target, { service: SERVICE, actingFor: actingForOf(turn), wake: false, timeoutMs })
  return { target, runnerWsId: ws.id }
}

export function agentChatTurns(deps: AgentChatTurnsDeps): {
  start: (env: AgentChatEnv, turn: AgentChatTurnStart) => void
  stop: (env: AgentChatEnv, turn: TurnRef) => Promise<TurnUsage | null>
  steer: (env: AgentChatEnv, turn: TurnRef & { text: string }) => Promise<boolean>
  stopHelper: (env: AgentChatEnv, turn: TurnRef & { helperId: string }) => Promise<boolean>
} {
  return {
    start(env, turn) {
      // an instance that shuts down holds no new turn: the answer ends `lost` and another instance starts what waits
      if (shuttingDown) {
        env.logger.warn('Ask the agent turn not started: this instance shuts down', { event: 'specs.agent_chat.lost', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId })
        track(finishTurn(env, { orgId: turn.orgId, messageId: turn.messageId, part: turn.work?.part, status: 'failed', errorCode: 'lost', queue: 'later' }).then(() => undefined, () => undefined))
        return
      }
      // SGN-7, SGN-10: as the person who asks, so that nothing the turn reads is outside the parts they see, or the project they are a guest of
      const areas = (['specs.areas', 'specs.project_guests'] as const).some((flag) => env.flagEnabled(flag, { orgId: turn.orgId, userId: turn.userId }))
      track(asReader({ userId: turn.userId, areas }, () => runTurn(env, deps, turn)))
    },
    async stop(env, turn) {
      const here = held.get(turn.messageId)
      here?.stop()
      // still on its way to the runner (its code is cloned, say): there is nothing to stop there, and it will not be sent
      if (here && !here.sent) return null
      // the runner is told here too: the instance that holds the turn may be another one (it also sees the answer
      // end at its next status read, within 2 s), or gone
      const runner = await runnerOf(env, deps, turn, 10_000)
      return runner ? cancelOnRunner(env, deps, runner.target, runner.runnerWsId, turn) : null
    },
    async steer(env, turn) {
      // AGT-9: any instance may give the turn a message, wherever the turn is held; a runner asleep has no turn
      const runner = await runnerOf(env, deps, turn, 10_000)
      if (!runner) return false
      const out = await deps.runnerCalls.callRunner<SpecAgentChatSteered>(runner.target, 'specs:agentChatSteer', [runner.runnerWsId, { chatId: turn.chatId, messageId: turn.messageId, text: turn.text }], {
        service: SERVICE,
        actingFor: actingForOf(turn),
        wake: false,
        timeoutMs: STEER_CALL_TIMEOUT_MS,
      })
      return out?.steered === true
    },
    async stopHelper(env, turn) {
      const runner = await runnerOf(env, deps, turn, HELPER_STOP_CALL_TIMEOUT_MS)
      if (!runner) return false
      const out = await deps.runnerCalls.callRunner<SpecAgentChatHelperStopped>(runner.target, 'specs:agentChatHelperStop', [runner.runnerWsId, { chatId: turn.chatId, messageId: turn.messageId, helperId: turn.helperId }], {
        service: SERVICE,
        actingFor: actingForOf(turn),
        wake: false,
        timeoutMs: HELPER_STOP_CALL_TIMEOUT_MS,
      })
      return out?.stopped === true
    },
  }
}

/** Stops the turn on its runner, which says what the turn used (RPO-7.2; null: an older runner, one that is gone, or a turn it does not know). */
async function cancelOnRunner(env: AgentChatEnv, deps: AgentChatTurnsDeps, target: RunnerCallTarget, runnerWsId: string, turn: TurnRef, part?: number): Promise<TurnUsage | null> {
  try {
    // AGT-9: the answer is named, so a stop that comes late never ends the chat's next turn
    const out = await deps.runnerCalls.callRunner<SpecAgentChatStopped>(target, 'specs:agentChatCancel', [runnerWsId, turn.chatId, turn.messageId], { service: SERVICE, actingFor: actingForOf(turn), wake: false, timeoutMs: 10_000 })
    // TIM-1: a runner that knows nothing of the part tells of the one before it
    return part !== undefined && out?.part !== part ? null : (usageOf(out ?? {}) ?? null)
  } catch (err) {
    env.logger.info('Ask the agent: the runner was not told to stop', { event: 'specs.agent_chat.cancel_unsent', org_id: turn.orgId, chat_id: turn.chatId, reason: detailOf(err) })
    return null
  }
}

/** BRN-1.1: the turn's wall time: a workflow skill's turn has its own (workflow-caps.ts), any other the chat's. */
const turnTimeoutMs = (env: AgentChatEnv, turn: Pick<AgentChatTurnStart, 'timeoutMs'>): number => turn.timeoutMs ?? env.config.chatTimeoutMs

/** The longest the turn may get while it runs (#1346): its token lives as long, and is revoked when the turn ends. */
const longestTimeoutMs = (env: AgentChatEnv, turn: AgentChatTurnStart): number => (mayRaiseTurnCaps(turn) ? Math.max(turnTimeoutMs(env, turn), env.config.chatWorkflowTimeoutMs) : turnTimeoutMs(env, turn))

/**
 * #1346: the agent took skills by itself, or called a tool that takes long: when one runs a workflow, the turn gets its
 * time and cost, on its answer and on its runner. TIM-1: and when it begins to write (`writes`), the answer goes on over
 * several parts, of which this turn is the first. The time the turn has now; null when it stays as it is.
 */
async function extendTurn(env: AgentChatEnv, deps: AgentChatTurnsDeps, target: RunnerCallTarget, runnerWsId: string, turn: AgentChatTurnStart, writes: boolean): Promise<number | null> {
  const caps = await raiseTurnCaps(env, turn, { writes })
  if (!caps) return null
  const ids = { org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, workflow_caps: caps.workflow }
  const call = (limits: SpecAgentChatLimits) => deps.runnerCalls.callRunner<SpecAgentChatLimitsSet>(target, 'specs:agentChatLimits', [runnerWsId, limits], { service: SERVICE, actingFor: actingForOf(turn), wake: false, timeoutMs: LIMITS_CALL_TIMEOUT_MS })
  const limits: SpecAgentChatLimits = { chatId: turn.chatId, messageId: turn.messageId, maxCostUsd: caps.maxCostUsd, timeoutMs: caps.timeoutMs }
  let reason = 'ending'
  try {
    const out = caps.work
      ? await call({ ...limits, part: 1 }).catch((err: unknown) => {
          if (err instanceof RunnerCallError && isOlderThanParts(err.message)) return call(limits)
          throw err
        })
      : await call(limits)
    if (out?.set === true) {
      if (caps.work) turn.work = firstTurnPart(caps.work)
      env.logger.info('Ask the agent turn has the time and cost of the skill it took', { event: 'specs.agent_chat.caps_raised', ...ids, max_cost_usd: caps.maxCostUsd })
      return caps.timeoutMs
    }
  } catch (err) {
    // an older runner does not know the channel
    reason = detailOf(err)
  }
  env.logger.info('Ask the agent: the runner did not take more time for a turn', { event: 'specs.agent_chat.caps_not_raised', ...ids, reason })
  await lowerTurnCaps(env, turn)
  return null
}

async function runTurn(env: AgentChatEnv, deps: AgentChatTurnsDeps, turn: AgentChatTurnStart): Promise<void> {
  let deadline = Date.now() + turnTimeoutMs(env, turn) + (deps.graceMs ?? TURN_GRACE_MS)
  const abort = new AbortController()
  const self: HeldTurn = {
    turn,
    stopped: false,
    lost: false,
    began: false,
    sent: false,
    usage: null,
    stop: () => {
      self.stopped = true
      abort.abort()
    },
  }
  held.set(turn.messageId, self)
  const end = async (input: Omit<FinishTurnInput, 'orgId' | 'messageId' | 'part'>) => {
    await finishTurn(env, { orgId: turn.orgId, messageId: turn.messageId, part: turn.work?.part, ...input })
  }
  const unavailable = async (detail: string, err?: unknown, usage: TurnUsage | null = null) => {
    env.logger.warn('Ask the agent: the runner could not be reached', { event: 'specs.agent_chat.runner_unavailable', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, detail })
    await end({ status: 'failed', errorCode: unreachableCode(err), usage })
  }
  /** TIM-1: the wait for the project's code takes nothing of the request's hour. */
  const workBegins = async () => {
    const part = turn.work?.part
    if (part !== undefined) await env.db.withOrg(turn.orgId, (tx) => beginAfterWait(tx, turn.messageId, part, env.now()), { name: 'specs.agent_chat.work_began' })
  }
  let token: string | null = null
  /** LIV-3: the token of the answer's helpers: it reads, and nothing else. */
  let helperToken: string | null = null
  let runner: { target: RunnerCallTarget; runnerWsId: string } | null = null
  /** TIM-4: its place in the line, until the agent took it. */
  let place: Place | null = null
  let waits = false
  const lease = turn.recovery ? keepLease(env, turn, self) : null
  const beats = keepBeating(env, turn)
  try {
    // TIM-1: a later part begins only while the person may still write there
    if (turn.work && turn.work.part > 1) {
      const why = await whyNotGoOn(env, turn, new Date(turn.work.since))
      if (why) return void (await end({ status: 'failed', errorCode: 'turn_failed', workEnds: why }))
      if (turn.work.takesOver) await stopPartBefore(env, turn, await runnerOf(env, deps, turn, 10_000).catch(() => null), deps)
    }
    const p = await prepare(env, deps, turn)
    if (p.kind === 'final') return
    if (p.kind === 'gone') {
      env.logger.info('Ask the agent turn ended before it started', { event: 'specs.agent_chat.turn_gone', org_id: turn.orgId, chat_id: turn.chatId, detail: p.detail })
      return void (await end({ status: 'failed', errorCode: p.detail === MODEL_AWAY ? MODEL_AWAY : 'turn_failed' }))
    }
    // the project's agent workspace, made on its first job or chat (owned by the project's owner, with its repositories);
    // BRN-4: or the one of the repositories the person may read
    let workspaceId = p.workspaceId
    if (p.accessKey) {
      if (!p.ownerUserId) return void (await unavailable('no_project_owner'))
      try {
        workspaceId = (await deps.runners.createAgentWorkspace({ orgId: turn.orgId, ownerUserId: p.ownerUserId, specProjectId: turn.projectId, repositoryIds: p.repositoryIds, readingRepositoryIds: p.readingIds, accessKey: p.accessKey })).id
      } catch (err) {
        return void (await unavailable(`workspace:${detailOf(err)}`, err))
      }
    } else if (!workspaceId || !(workspaceId = await followProjectRepositories(deps.runners, env.logger, turn.orgId, workspaceId, p, { chat_id: turn.chatId, message_id: turn.messageId }))) {
      if (!p.ownerUserId) return void (await unavailable('no_project_owner'))
      try {
        const ws = await deps.runners.createAgentWorkspace({ orgId: turn.orgId, ownerUserId: p.ownerUserId, specProjectId: turn.projectId, repositoryIds: p.repositoryIds, readingRepositoryIds: p.readingIds })
        workspaceId = ws.id
        await env.db.withOrg(
          turn.orgId,
          (tx) => tx.named('specs.agent_chat.keep_workspace')`update spec_projects set agent_workspace_id = ${ws.id} where org_id = ${tx.orgId} and id = ${turn.projectId} and agent_workspace_id is null`,
          { name: 'specs.agent_chat.keep_workspace' },
        )
      } catch (err) {
        return void (await unavailable(`workspace:${detailOf(err)}`, err))
      }
    }
    // BRN-4: the answer names its runner (a stop, a steer and the web tools reach it) and what it did not read (its note)
    const ranOn = workspaceId
    const notRead = p.notRead.length > 0 ? JSON.stringify(p.notRead) : null
    // RPO-5.1: and how much of the code it can open on demand
    const nothingRead = { main: p.repositoryIds.length, onDemand: p.readingIds.length, opened: [] } satisfies AgentChatCodeRead
    const codeRead = p.readingIds.length > 0 && !turn.summary ? JSON.stringify(nothingRead) : null
    // TIM-1: a later part goes on with what the ones before it opened; TIM-4: and an answer that waited in line still says until when
    await env.db.withOrg(
      turn.orgId,
      (tx) => tx.named('specs.agent_chat.turn_workspace')`
        update spec_agent_chat_messages set workspace_id = ${ranOn}, repositories_not_read = ${notRead}::text::jsonb,
          code_read = case when ${(turn.work?.part ?? 1) > 1} then coalesce(code_read, ${codeRead}::text::jsonb)
            when code_read #>> '{wait,for}' = 'line' then ${JSON.stringify(nothingRead)}::text::jsonb || jsonb_build_object('wait', code_read -> 'wait')
            else ${codeRead}::text::jsonb end
        where id = ${turn.messageId} and org_id = ${tx.orgId}`,
      { name: 'specs.agent_chat.turn_workspace' },
    )
    if (p.notRead.length > 0) {
      env.logger.info('Ask the agent: some repositories are not read for this person', { event: 'specs.agent_chat.repositories_not_read', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, repositories: p.notRead.length, reasons: [...new Set(p.notRead.map((n) => n.reason))].join(',') })
    }
    // TIM-4: every workspace is busy: the answer waits, and the job of in-line.ts goes on with it
    try {
      const taken = await placeForTurn(env, deps.runners.line, turn, workspaceId, p.repositoryIds.length)
      if (taken.state === 'waiting') {
        waits = true
        return
      }
      place = taken.place
      if (turn.work?.waited) await workBegins()
    } catch (err) {
      return void (await unavailable(detailOf(err), err))
    }
    if (self.stopped) return
    const target: RunnerCallTarget = { orgId: turn.orgId, workspaceId }
    let runnerWsId: string
    // the first clone of a very large repository takes minutes: the answer says that it waits, and its time counts after it
    const wait = tellWait(env, turn, p.repositoryIds.length, deps.waitShownAfterMs ?? WAIT_SHOWN_AFTER_MS)
    try {
      runnerWsId = (await runnerWorkspaceId(deps.runnerCalls, target, { service: SERVICE, actingFor: actingForOf(turn), startingMs: MAX_STARTING_MS, signal: abort.signal })).id
    } catch (err) {
      if (self.stopped || self.lost) return
      return void (await unavailable(detailOf(err), err))
    } finally {
      if (await wait.over()) {
        deadline = Date.now() + turnTimeoutMs(env, turn) + (deps.graceMs ?? TURN_GRACE_MS)
        await workBegins()
      }
    }
    if (self.stopped) return
    // SSK-2.2: the writing rules the prompt carries whole are read for this answer, before the agent can write
    if (p.skillReads.length > 0) {
      const reads = p.skillReads
      await env.db.withOrg(turn.orgId, (tx) => recordSkillReads(tx, turn, reads), { name: 'specs.agent_chat.skill_reads' })
    }
    /**
     * HLP-4: `request` with what the agent has not read whole at this moment, for its own words, and the same for the line
     * under the answer. Asked again after a wait: the code may be there then. A turn of a recovery run reads its area only.
     * `helperPrompt` with the same: an answer's helpers read the same code (LIV-3).
     */
    let toldNotWhole = false
    const withCodeNote = async (request: SpecAgentChatRequest, helperPrompt = ''): Promise<{ request: SpecAgentChatRequest; helperPrompt: string }> => {
      if (request.reads || !env.flagEnabled('specs.code_index', { orgId: turn.orgId })) return { request, helperPrompt }
      const notWhole = await codeNotWhole({ db: env.db, runnerCalls: deps.runnerCalls, now: env.now, logger: env.logger }, { orgId: turn.orgId, workspaceId: ranOn, userId: turn.userId }, p.repositoryIds)
      if (notWhole.length > 0 || toldNotWhole) await env.db.withOrg(turn.orgId, (tx) => noteNotWhole(tx, turn, p.repositoryIds.length, notWhole), { name: 'specs.agent_chat.not_whole' })
      toldNotWhole = notWhole.length > 0
      const note = agentChatCodeNotWholeNote(notWhole)
      const max = deps.promptMaxChars ?? SPEC_AGENT_CHAT_PROMPT_MAX_CHARS
      // a message that is as long as the runner takes one goes without it: the line under the answer says the same
      const noted = (text: string, most = max) => (text.length + note.length > most ? text : text + note)
      return {
        request: { ...request, prompt: noted(request.prompt), promptWithoutTools: noted(request.promptWithoutTools), followUp: noted(request.followUp) },
        helperPrompt: noted(helperPrompt, SPEC_AGENT_HELPER_PROMPT_MAX_CHARS),
      }
    }
    /** The request with a token that is new: one that waited for the code would not have its whole time any more. */
    const requestNow = async (): Promise<SpecAgentChatRequest> => {
      const { request: noted, helperPrompt } = await withCodeNote(p.request, p.helpers?.prompt)
      if (!p.tools) return noted
      const before = token
      const ttlSeconds = Math.min(INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS, Math.ceil(longestTimeoutMs(env, turn) / 1000) + 60)
      // AGT-2: with specs.agent_writes on, the token may also suggest, comment and propose, bound to this turn
      const scopes = p.writes ? ['specs:read', 'specs:write'] : ['specs:read']
      // bound to the turn in every case: the turn's own tools (AGT-2.2's proposals, GRN-2's questions) are listed only
      // for a token bound to a turn, and each checks that turn's answer
      token = (await issueInternalAgentToken(env.db, { userId: turn.userId, orgId: turn.orgId, projectId: turn.projectId, scopes, ttlSeconds, now: new Date(env.now()), turn: { chatId: turn.chatId, messageId: turn.messageId }, model: p.model })).accessToken
      if (before) await revokeInternalAgentToken(env.db, before, new Date(env.now()))
      const request = { ...noted, mcp: { url: deps.mcpUrl, token } }
      if (!p.helpers) return request
      const helpersBefore = helperToken
      helperToken = (await issueInternalAgentToken(env.db, { userId: turn.userId, orgId: turn.orgId, projectId: turn.projectId, scopes: ['specs:read'], ttlSeconds, now: new Date(env.now()), turn: { chatId: turn.chatId, messageId: turn.messageId, helper: true }, model: p.model })).accessToken
      if (helpersBefore) await revokeInternalAgentToken(env.db, helpersBefore, new Date(env.now()))
      return { ...request, helpers: { ...p.helpers, prompt: helperPrompt, token: helperToken } }
    }
    const request = await requestNow()
    if (self.stopped) return
    // The subscription is opened before the call, so no event can come before it.
    const it = deps.runnerCalls.subscribeRunner(target, AGENT_CHAT_EVENT, { service: SERVICE, actingFor: actingForOf(turn), signal: abort.signal })[Symbol.asyncIterator]()
    const first = it.next()
    first.catch(() => {})
    let start: SpecAgentChatStart
    if (self.stopped) return
    self.sent = true
    try {
      // a repository that was connected since the runner started is cloned with the first turn that reads it
      const sent = await sendToRunner(env, deps, target, runnerWsId, request, turn, self, { repositories: p.repositoryIds.length, request: requestNow })
      start = sent.start
      if (sent.waited) {
        deadline = Date.now() + turnTimeoutMs(env, turn) + (deps.graceMs ?? TURN_GRACE_MS)
        await workBegins()
      }
    } catch (err) {
      abort.abort()
      if (self.stopped) return
      if (err instanceof RunnerCallError && err.reason === 'runner_error') {
        if (/workspace not found/i.test(err.message)) forgetRunnerWorkspace(workspaceId)
        env.logger.warn('Ask the agent: the runner refused the turn', { event: 'specs.agent_chat.turn_refused', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, detail: detailOf(err) })
        return void (await end({ status: 'failed', errorCode: err.message.includes(SPEC_AGENT_CHAT_CODE_MISSING) ? 'code_unavailable' : 'turn_failed' }))
      }
      // the runner may have taken it all the same: it must not work on for nobody
      const usage = err instanceof RunnerCallError && err.reason === 'timeout' ? await cancelOnRunner(env, deps, target, runnerWsId, turn) : null
      return void (await unavailable(detailOf(err), err, usage))
    }
    env.logger.info('Ask the agent turn running', {
      event: 'specs.agent_chat.turn_running',
      org_id: turn.orgId,
      chat_id: turn.chatId,
      message_id: turn.messageId,
      session_id: typeof start?.sessionId === 'string' ? start.sessionId.slice(0, 200) : null,
      continued: start?.continued === true,
      tools_reachable: start?.toolsReachable === true,
    })
    // AGT-3: the chosen skill reached the agent with the turn: the answer names it first (a failed record costs the
    // answer its "Used skill" line, not the answer)
    if (p.chosenSkillId) {
      const skillId = p.chosenSkillId
      await env.db
        .withOrg(turn.orgId, (tx) => recordChosenSkill(tx, turn, skillId), { name: 'specs.agent_chat.skill_chosen' })
        .catch((err: unknown) => env.logger.warn('Ask the agent: the chosen skill was not recorded on the answer', { event: 'specs.agent_chat.skill_not_recorded', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, error: err instanceof Error ? err.name : 'error' }))
    }
    if (p.workSkillId) {
      const skillId = p.workSkillId
      await env.db
        .withOrg(turn.orgId, (tx) => recordAnswerUses(tx, turn, [skillId]), { name: 'specs.skill_uses.answer' })
        .catch((err: unknown) => env.logger.warn('Ask the agent: the use of a skill was not counted', { event: 'specs.skill_uses.not_counted', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, error: err instanceof Error ? err.name : 'error' }))
    }
    self.began = true
    runner = { target, runnerWsId }
    await place.began()
    await lease?.renew()
    const cancel = async () => {
      self.usage = await cancelOnRunner(env, deps, target, runnerWsId, turn)
      return self.usage
    }
    if (self.stopped) {
      abort.abort()
      return void (await cancel())
    }
    await hold(env, deps, turn, self, { it, first, abort, deadline }, workspaceId, cancel, (writes) => extendTurn(env, deps, target, runnerWsId, turn, writes))
  } catch (err) {
    env.logger.error('Ask the agent turn failed', { event: 'specs.agent_chat.turn_error', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, error: err instanceof Error ? err.name : 'error' })
    // the agent does not work on for nobody, and what it used counts
    const usage = runner && !self.usage ? await cancelOnRunner(env, deps, runner.target, runner.runnerWsId, turn) : self.usage
    await whenDbAnswers(env, () => end({ status: 'failed', errorCode: 'turn_failed', usage })).catch(() => {})
  } finally {
    place?.stop()
    // it was stopped before its request was in the line, or while it was put there: whatever ended the answer did not see it
    if (place && self.stopped && !self.lost && deps.runners.line?.isOn(turn.orgId)) {
      await env.db.withOrg(turn.orgId, async (tx) => ((await readMessage(tx, turn.messageId))?.status === 'streaming' ? false : leaveLine(tx, chatSubject(turn.messageId), new Date(env.now()))), { name: 'specs.agent_chat.line_leave' }).catch(() => {})
    }
    lease?.stop()
    beats.stop()
    abort.abort()
    // TIM-1: the next part of the answer may be held here already
    if (held.get(turn.messageId) === self) held.delete(turn.messageId)
    // one that waits in line goes on in another instance
    if (self.lost && !waits) {
      env.logger.warn('Ask the agent turn ended: this instance shuts down', { event: 'specs.agent_chat.lost', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId })
      // AGT-9: a message that waited for this answer is started by an instance that stays
      await end({ status: 'failed', errorCode: 'lost', queue: 'later', usage: self.usage }).catch(() => {})
    }
    for (const issued of [token, helperToken]) {
      if (!issued) continue
      await revokeInternalAgentToken(env.db, issued, new Date(env.now())).catch((err: unknown) => {
        env.logger.warn('Ask the agent: the turn token was not revoked (it expires by itself)', { event: 'specs.agent_chat.token_not_revoked', org_id: turn.orgId, chat_id: turn.chatId, error: err instanceof Error ? err.name : 'error' })
      })
    }
  }
}

/**
 * RPO-7.2: says every `LEASE_RENEW_MS` that this instance still works on an answer of a long recovery run. An instance
 * that is gone says nothing, and the area is tried again once its lease is over (recovery/work.ts). `renew` says it now.
 */
function keepLease(env: AgentChatEnv, turn: AgentChatTurnStart, self: Pick<HeldTurn, 'began'>): { renew: () => Promise<void>; stop: () => void } {
  const renew = async () => {
    await env.db
      .withOrg(turn.orgId, (tx) => renewLease(tx, turn.messageId, new Date(env.now()), self.began), { name: 'specs.recovery.lease' })
      .catch((err: unknown) => env.logger.warn('Recovery run: the lease of an area was not renewed', { event: 'specs.recovery.lease_not_renewed', org_id: turn.orgId, message_id: turn.messageId, error: err instanceof Error ? err.name : 'error' }))
  }
  const timer = setInterval(() => void renew(), LEASE_RENEW_MS)
  timer.unref?.()
  return { renew, stop: () => clearInterval(timer) }
}

/**
 * TIM-1: says every `WORK_BEAT_MS` that this instance holds the part of a longer answer (work.ts): the watchdog begins the next
 * part when nobody says it any more. Also for a turn that becomes the first part while it runs.
 */
function keepBeating(env: AgentChatEnv, turn: AgentChatTurnStart): { stop: () => void } {
  const say = async () => {
    const part = turn.work?.part
    if (part === undefined) return
    await env.db
      .withOrg(turn.orgId, (tx) => beat(tx, turn.messageId, part, new Date(env.now())), { name: 'specs.agent_chat.work_beat' })
      .catch((err: unknown) => env.logger.warn('Ask the agent: nobody was told that this instance holds a longer answer', { event: 'specs.agent_chat.beat_not_said', org_id: turn.orgId, message_id: turn.messageId, error: err instanceof Error ? err.name : 'error' }))
  }
  const timer = setInterval(() => void say(), WORK_BEAT_MS)
  timer.unref?.()
  return { stop: () => clearInterval(timer) }
}

/** TIM-1: the server that held the part before is gone, and its turn may still work on the runner: it is stopped, and what it cost since it was last heard counts. */
async function stopPartBefore(env: AgentChatEnv, turn: AgentChatTurnStart, runner: { target: RunnerCallTarget; runnerWsId: string } | null, deps: AgentChatTurnsDeps): Promise<void> {
  const work = turn.work
  if (!runner || !work?.takesOver) return
  const usage = await cancelOnRunner(env, deps, runner.target, runner.runnerWsId, turn, work.part - 1)
  const more = roundUsd((usage?.costUsd ?? 0) - work.takesOver.costUsd)
  if (more <= 0) return
  await env.db.withOrg(turn.orgId, (tx) => costMore(tx, turn.messageId, work.part, more), { name: 'specs.agent_chat.part_cost' })
  work.spentUsd = roundUsd(work.spentUsd + more)
  turn.maxCostUsd = Math.max(0.01, roundUsd(turn.maxCostUsd - more))
}

/**
 * Notes on the answer that the agent's workspace still gets the project's code, or works on other answers and has no memory
 * for one more (`waitsFor`), when that takes longer than `afterMs`;
 * `over()` notes that it is there and answers whether the answer waited that long.
 */
function tellWait(env: AgentChatEnv, turn: AgentChatTurnStart, repositories: number, afterMs: number, waitsFor?: 'memory'): { over: () => Promise<boolean> } {
  const note = (state: 'getting' | 'over') =>
    env.db
      .withOrg(turn.orgId, (tx) => noteWait(tx, turn, repositories, { state, at: new Date(env.now()).toISOString(), ...(waitsFor ? { for: waitsFor } : {}) }), { name: 'specs.agent_chat.wait' })
      .then(() => undefined, (err: unknown) => env.logger.warn('Ask the agent: the wait for the code was not noted on the answer', { event: 'specs.agent_chat.wait_not_noted', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, error: err instanceof Error ? err.name : 'error' }))
  let noted: Promise<void> | null = null
  const timer = setTimeout(() => {
    env.logger.info(waitsFor === 'memory' ? 'Ask the agent: the answer waits for the memory that other answers take' : 'Ask the agent: the answer waits for the code of its project', { event: waitsFor === 'memory' ? 'specs.agent_chat.waits_for_memory' : 'specs.agent_chat.waits_for_code', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId })
    noted = note('getting')
  }, afterMs)
  return {
    async over() {
      clearTimeout(timer)
      if (!noted) return false
      await noted
      await note('over')
      return true
    },
  }
}

/**
 * `specs:agentChatSend`; AGT-9: sent again while the runner says the chat's turn before is still ending (it was stopped
 * a moment ago, and the message that waited for it starts now), at most `SEND_BUSY_TRIES` times. RPO-7.2: and while it
 * still fetches the repository that the turn reads, or has no memory for one more turn beside those that work, for as long
 * as a first clone may take: `waited` then, and the answer says so meanwhile. LIV-3: a runner older than helpers gets the
 * request without them, and the agent does all the work itself. TIM-2: one that knows helpers and no model of their own gives them the answer's.
 */
async function sendToRunner(env: AgentChatEnv, deps: AgentChatTurnsDeps, target: RunnerCallTarget, runnerWsId: string, first: SpecAgentChatRequest, turn: AgentChatTurnStart, self: HeldTurn, again: { repositories: number; request: () => Promise<SpecAgentChatRequest> }): Promise<{ start: SpecAgentChatStart; waited: boolean }> {
  const until = Date.now() + MAX_STARTING_MS
  let request = first
  let withHelpers = true
  let withTheirModel = true
  let withPart = true
  /** What an older runner does not know is left out. */
  const helpersKnown = ({ llmConnection, model, ...rest }: SpecAgentChatHelpers): SpecAgentChatHelpers => ({ ...rest, ...(withTheirModel && llmConnection && model ? { llmConnection, model } : {}) })
  const known = ({ part, helpers, ...rest }: SpecAgentChatRequest): SpecAgentChatRequest => ({ ...rest, ...(withHelpers && helpers ? { helpers: helpersKnown(helpers) } : {}), ...(withPart && part !== undefined ? { part } : {}) })
  let wait: ReturnType<typeof tellWait> | null = null
  let busy = 0
  try {
    for (;;) {
      try {
        const start = await deps.runnerCalls.callRunner<SpecAgentChatStart>(target, 'specs:agentChatSend', [runnerWsId, request], { service: SERVICE, actingFor: actingForOf(turn), timeoutMs: SEND_CALL_TIMEOUT_MS })
        return { start, waited: wait !== null }
      } catch (err) {
        if (!(err instanceof RunnerCallError) || err.reason !== 'runner_error' || self.stopped) throw err
        if (withTheirModel && request.helpers?.model && isOlderThanHelperModels(err.message)) {
          withTheirModel = false
          request = known(request)
          continue
        }
        if (withHelpers && request.helpers && isOlderThanHelpers(err.message)) {
          withHelpers = false
          request = known(request)
          env.logger.info('Ask the agent: the runner is older than helpers; the agent works alone', { event: 'specs.agent_chat.no_helpers', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId })
          continue
        }
        // TIM-1: the turn then ends with words about what it did not get to, and the answer goes on all the same
        if (withPart && request.part !== undefined && isOlderThanParts(err.message)) {
          withPart = false
          request = known(request)
          continue
        }
        if (err.message.includes(SPEC_AGENT_CHAT_CODE_COMING) && Date.now() < until) wait ??= tellWait(env, turn, again.repositories, 0)
        else if (err.message.includes(SPEC_AGENT_CHAT_NO_ROOM) && Date.now() < until) wait ??= tellWait(env, turn, again.repositories, 0, 'memory')
        else if (!SEND_BUSY.test(err.message) || ++busy >= SEND_BUSY_TRIES) throw err
        // a turn that waits for memory may wait for minutes, beside others that wait too
        await sleep((deps.busyRetryMs ?? SEND_BUSY_RETRY_MS) * (err.message.includes(SPEC_AGENT_CHAT_NO_ROOM) ? 3 : 1))
        if (self.stopped) throw err
        if (wait) {
          request = known(await again.request())
        }
      }
    }
  } finally {
    await wait?.over()
  }
}

// ── holding the turn ────────────────────────────────────────────────────────

interface Held {
  it: AsyncIterator<unknown>
  first: Promise<IteratorResult<unknown>>
  abort: AbortController
  deadline: number
}

/** What the turn cost so far: it counts when the runner, or this instance, is gone before the answer ends (#1229). */
async function keepCost(env: AgentChatEnv, turn: AgentChatTurnStart, costUsd: number): Promise<void> {
  await env.db.withOrg(
    turn.orgId,
    async (tx) => {
      // TIM-1: the card of a longer answer shows it as it grows
      const [row] = await tx.named('specs.agent_chat.cost_so_far')<{ seq: number }>`
        update spec_agent_chat_messages set cost_usd = ${roundUsd((turn.work?.spentUsd ?? 0) + Math.max(0, costUsd))}::numeric, seq = seq + ${turn.work ? 1 : 0}::int
        where id = ${turn.messageId} and org_id = ${tx.orgId} and status = 'streaming' and ${ofPart(tx, turn.work?.part)} returning seq`
      if (row && turn.work) await notifyAnswer(tx, turn.chatId, turn.messageId, row.seq)
    },
    { name: 'specs.agent_chat.cost_so_far' },
  )
}

/** How many skills the answer has recorded so far, and its part; null when it is no longer streaming. */
async function stillStreaming(env: AgentChatEnv, turn: AgentChatTurnStart): Promise<{ reads: number; part: number } | null> {
  return env.db.withOrg(turn.orgId, (tx) => readsOfStreaming(tx, turn.messageId), { name: 'specs.agent_chat.status' })
}

function usageOf(e: Pick<SpecAgentChatEvent, 'usage'>): FinishTurnInput['usage'] {
  const u = e.usage
  if (!u || typeof u !== 'object') return null
  return {
    ...(typeof u.model === 'string' && u.model ? { model: u.model } : {}),
    costUsd: Number.isFinite(u.costUsd) ? u.costUsd : 0,
    toolCalls: Number.isFinite(u.toolCalls) ? u.toolCalls : null,
  }
}

function commitsOf(e: SpecAgentChatEvent): Map<string, string> | undefined {
  if (!e.commits || typeof e.commits !== 'object') return undefined
  const out = new Map<string, string>()
  for (const [repo, commit] of Object.entries(e.commits)) if (typeof commit === 'string' && COMMIT.test(commit)) out.set(repo.toLowerCase(), commit)
  return out.size > 0 ? out : undefined
}

/** What the runner found of the answer's quoted code, as the citation keeps it. */
function quotesOf(e: SpecAgentChatEvent): FinishTurnInput['quotes'] {
  if (!Array.isArray(e.quotes)) return undefined
  const count = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 10_000
  const out = new Map<string, Misquoted>()
  for (const q of e.quotes.slice(0, AGENT_CHAT_LIMITS.citationsPerMessage)) {
    if (!q || typeof q.marker !== 'string' || !count(q.lines) || !count(q.missing) || !Array.isArray(q.examples)) continue
    out.set(q.marker, { lines: q.lines, missing: q.missing, examples: q.examples.filter((l) => typeof l === 'string').slice(0, 5).map((l) => fitText(l.replace(/\s+/g, ' ').trim(), 200)) })
  }
  return out.size > 0 ? out : undefined
}

/** The final state an `error` event gives the answer. */
function endOfError(e: SpecAgentChatEvent, turn: AgentChatTurnStart): Omit<FinishTurnInput, 'orgId' | 'messageId'> {
  const common = { usage: usageOf(e), toolsUnreachable: e.toolsUnreachable === true }
  if (e.error === 'canceled') return { status: 'canceled', ...common }
  if (e.error === 'cost_limit' || e.error === 'timeout' || e.error === 'context_full') return { status: 'failed', errorCode: e.error, ...common }
  if (e.detail === SPEC_AGENT_BUDGET_ENDED || e.detail === SPEC_AGENT_MISTAKES) return { status: 'failed', errorCode: e.detail, ...common }
  // TIM-3: a long run waits for its model; a person asks again
  if (turn.recovery && e.detail === SPEC_AGENT_MODEL_AWAY && fullDepthOf(turn.orgId)) return { status: 'failed', errorCode: MODEL_AWAY, ...common }
  return { status: 'failed', errorCode: 'turn_failed', ...common }
}

/** The end of an answer is written once: while the database does not answer, for a minute, it is tried again. */
function whenDbAnswers<T>(env: AgentChatEnv, write: () => Promise<T>): Promise<T> {
  return throughOutage(write, { onAway: (err) => env.logger.warn('Ask the agent: the end of an answer was not written; it is tried again', { event: 'specs.agent_chat.end_not_written', reason: err.reason }) })
}

/**
 * Why a runner went away in the middle of an answer. Workspaces that stop because a month's limit of the plan is passed
 * (PLT-11) do not come back in a few minutes, so the answer says which limit it was. Read by the platform: a guest sees no workspace.
 */
async function goneCode(env: AgentChatEnv, orgId: string, workspaceId: string): Promise<'runner_time_limit' | 'plan_limit' | 'runner_unavailable'> {
  const rows = await asPlatform(() => env.db.withOrg(
    orgId,
    (tx) => tx.named('specs.agent_chat.runner_gone')<{ time: boolean }>`
      select exists (select 1 from quota_notices q where q.org_id = w.org_id and q.limit_key = 'runner.seconds.monthly' and q.threshold = 100
          and q.grace_notice_at > now() - interval '31 days') as time
      from workspaces w where w.org_id = ${tx.orgId} and w.id = ${workspaceId} and w.desired_state = 'stopped' and w.desired_reason = 'quota'`,
    { name: 'specs.agent_chat.runner_gone' },
  ))
  return rows[0] === undefined ? 'runner_unavailable' : rows[0].time ? 'runner_time_limit' : 'plan_limit'
}

async function hold(env: AgentChatEnv, deps: AgentChatTurnsDeps, turn: AgentChatTurnStart, self: HeldTurn, sub: Held, workspaceId: string, cancel: () => Promise<TurnUsage | null>, extend: (writes: boolean) => Promise<number | null>): Promise<void> {
  const flushMs = deps.flushMs ?? 250
  const statusPollMs = deps.statusPollMs ?? 2_000
  const flagPollMs = deps.flagPollMs ?? 10_000
  const log = env.logger
  const ids = { org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId }
  let pending = ''
  /** What the answer held before a request to the model that was cut off: the next write goes after it. */
  let from: string | null = null
  /** LIV-1: the steps and the to-do list that wait to be written, with the text. */
  const steps = new TurnSteps(() => env.now(), turn.work)
  /** TIM-1: what the answer said before this part. */
  const saidBefore = turn.work?.text ?? ''
  let lastFlush = 0
  let lastStatus = Date.now()
  let lastFlag = Date.now()
  let lastSeq = 0
  let firstText = false
  // #1346: the skills and long tools looked at, while the turn may still get a workflow's time
  let mayExtend = mayRaiseTurnCaps(turn)
  let skillsSeen = 0
  // TIM-1: the agent writes something, or its list says that it will; and the server looks at once, not with the next status
  let writes = false
  let writesSeen = false
  /** The time the turn has. */
  let timeoutMs = turnTimeoutMs(env, turn)
  let next = sub.first
  const finish = async (input: Omit<FinishTurnInput, 'orgId' | 'messageId' | 'part'>) => {
    sub.abort.abort()
    await whenDbAnswers(env, () => finishTurn(env, { orgId: turn.orgId, messageId: turn.messageId, part: turn.work?.part, ...input }))
  }
  /** A database that does not answer for a moment ends no answer: the agent works on, and what was read or written is tried again. */
  const dbAway = (err: unknown, what: 'status' | 'text' | 'cost' | 'caps' | 'rights') => {
    if (!isDbUnavailable(err)) throw err
    log.warn('Ask the agent: the database did not answer during a turn; it is asked again', { event: 'specs.agent_chat.db_away', ...ids, what, reason: err.reason })
  }
  /** The last write failed: the next one waits its `flushMs`, also with a step. */
  let away = false
  /** The runner has nothing more for the moment. */
  let quiet = false
  /** Writes what is pending; false when the answer ended elsewhere (canceled, deleted, the watchdog). */
  const flush = async (): Promise<boolean> => {
    if (!pending && from === null && !steps.pending) return true
    const [text, after] = [pending, from]
    const taken = steps.take()
    pending = ''
    from = null
    lastFlush = Date.now()
    try {
      const seq = await env.db.withOrg(turn.orgId, (tx) => writeProgress(tx, turn, { text, from: after, ...taken }), { name: 'specs.agent_chat.append' })
      away = false
      return seq !== null
    } catch (err) {
      dbAway(err, 'text')
      pending = text + pending
      from = after
      steps.giveBack(taken)
      away = true
      return true
    }
  }
  const streams = async (): Promise<boolean> => {
    let answer: { reads: number; part: number } | null
    try {
      answer = await stillStreaming(env, turn)
    } catch (err) {
      dbAway(err, 'status')
      return true
    }
    if (answer === null) return false
    if (answer.part !== (turn.work?.part ?? 1)) {
      isTaken = true
      return false
    }
    if (mayExtend && (answer.reads > skillsSeen || (writes && !writesSeen))) {
      try {
        const has = await extend(writes)
        skillsSeen = answer.reads
        writesSeen = writes
        if (has !== null) {
          // an answer whose helpers gave it more time may still begin to write
          mayExtend = turn.work === undefined && env.flagEnabled('specs.full_depth', { orgId: turn.orgId, userId: turn.userId })
          sub.deadline += Math.max(0, has - timeoutMs)
          timeoutMs = Math.max(timeoutMs, has)
        }
      } catch (err) {
        dbAway(err, 'caps')
      }
    }
    return true
  }
  /** TIM-1: another instance took this one for gone, and holds the next part of the answer: the runner is its business now. */
  let isTaken = false
  /** TIM-1: why the person of a longer answer may not go on writing. */
  const mayWrite = async () => {
    try {
      return await whyNotGoOn(env, turn, new Date(turn.work?.since ?? turn.startedAt))
    } catch (err) {
      dbAway(err, 'rights')
      return null
    }
  }
  const endedElsewhere = async () => {
    sub.abort.abort()
    if (isTaken) return void log.warn('Ask the agent: another instance goes on with the answer', { event: 'specs.agent_chat.part_taken', ...ids, part: turn.work?.part })
    log.info('Ask the agent turn ended elsewhere; the runner is told to stop', { event: 'specs.agent_chat.ended_elsewhere', ...ids })
    await cancel()
  }
  for (;;) {
    if (self.stopped) return void (await cancel())
    const now = Date.now()
    if (now >= sub.deadline) {
      await flush().catch(() => true)
      const usage = await cancel()
      log.warn('Ask the agent turn passed its deadline', { event: 'specs.agent_chat.deadline', ...ids })
      return void (await finish({ status: 'failed', errorCode: 'timeout', usage }))
    }
    if (now - lastFlag >= flagPollMs) {
      lastFlag = now
      if (!env.flagEnabled('specs.agent_chat', { orgId: turn.orgId, userId: turn.userId })) {
        await flush().catch(() => true)
        const usage = await cancel()
        log.info('Ask the agent turn stopped by the kill switch', { event: 'specs.agent_chat.kill_switch', ...ids })
        return void (await finish({ status: 'canceled', errorCode: 'feature_disabled', usage }))
      }
      const why = turn.work ? await mayWrite() : null
      if (why) {
        await flush().catch(() => true)
        const usage = await cancel()
        log.info('Ask the agent: a longer answer ends, because its person may not write any more', { event: 'specs.agent_chat.work_not_allowed', ...ids, why })
        return void (await finish({ status: 'failed', errorCode: 'turn_failed', workEnds: why, usage }))
      }
    }
    if (now - lastStatus >= statusPollMs || (mayExtend && writes && !writesSeen)) {
      lastStatus = now
      if (!(await streams())) return void (await endedElsewhere())
    }
    // LIV-1: a step does not wait for the text's time, only for what the runner sent with it: many at once are one write
    const stepNow = () => steps.urgent && !away
    const waits = () => pending !== '' || from !== null || steps.pending
    if (((waits() && now - lastFlush >= flushMs) || (stepNow() && quiet)) && !(await flush())) return void (await endedElsewhere())
    const wait = Math.min(stepNow() ? 0 : waits() ? Math.max(0, flushMs - (Date.now() - lastFlush)) : statusPollMs, sub.deadline - Date.now(), flagPollMs)
    const step = await Promise.race([
      next.then(
        (r) => ({ type: 'value' as const, r }),
        (e: unknown) => ({ type: 'error' as const, e }),
      ),
      sleep(wait).then(() => ({ type: 'tick' as const })),
    ])
    quiet = step.type === 'tick'
    if (step.type === 'tick') continue
    if (self.stopped) return void (await cancel())
    if (step.type === 'error' || step.r.done) {
      if (sub.abort.signal.aborted) return
      // the connection to the runner was lost: its events cannot reach this instance any more
      await flush().catch(() => true)
      log.warn('Ask the agent: the runner connection was lost during the turn', { event: 'specs.agent_chat.runner_lost', ...ids, detail: step.type === 'error' ? detailOf(step.e) : 'subscription_closed' })
      const usage = await cancel()
      return void (await finish({ status: 'failed', errorCode: await goneCode(env, turn.orgId, workspaceId).catch(() => 'runner_unavailable' as const), usage }))
    }
    next = sub.it.next()
    const e = specAgentChatEventOf(step.r.value)
    if (!e || e.chatId.toLowerCase() !== turn.chatId || e.messageId.toLowerCase() !== turn.messageId || e.seq <= lastSeq) continue
    // TIM-1: what a part before this one still says
    if (e.part !== undefined && e.part !== (turn.work?.part ?? 1)) continue
    lastSeq = e.seq
    if (e.kind === 'usage') {
      const used = usageOf(e)
      if (used) await keepCost(env, turn, used.costUsd).catch((err: unknown) => dbAway(err, 'cost'))
      continue
    }
    if (e.kind === 'delta') {
      if (!e.text) continue
      if (!firstText) {
        firstText = true
        env.metrics.firstToken.observe({}, Math.max(0, env.now() - turn.startedAt) / 1000)
      }
      pending += e.text
      continue
    }
    if (e.kind === 'rewind') {
      pending = ''
      from = saidBefore + (e.text ?? '')
      continue
    }
    if (e.kind === 'step' || e.kind === 'todo') {
      if (e.step) steps.step(e.step)
      if (e.todo) steps.todo(e.todo)
      if ((e.step?.state === 'running' && isWritingTool(e.step.tool)) || (e.todo && plansToWrite(e.todo.lines.filter((l) => l.state === 'open' || l.state === 'doing').map((l) => l.words)))) writes = true
      continue
    }
    if (e.kind === 'helper') {
      if (e.helper) steps.helper(e.helper)
      continue
    }
    if (!(await flush())) return void (await endedElsewhere())
    if (e.kind === 'done') {
      const commits = commitsOf(e)
      const quotes = quotesOf(e)
      return void (await finish({ status: 'done', text: e.text ?? '', usage: usageOf(e), toolsUnreachable: e.toolsUnreachable === true, ...(e.partOver === true ? { partOver: true } : {}), ...(commits ? { commits } : {}), ...(quotes ? { quotes } : {}) }))
    }
    return void (await finish(endOfError(e, turn)))
  }
}

// ── the watchdog ────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The worker's `agent_chat.watchdog`: an answer still streaming at its time is ended `failed` / `lost` (and AGT-9's
 * message that waited for it starts); one that waited in line or for the project's code gets its time from when that ended, and one that
 * got a workflow's caps while it ran the time of those; TIM-1: a longer answer (`part`) is looked at again and again (go-on.ts); and queue.ts's
 * `agent_chat.start_queued`.
 */
export function registerAgentChatTurnJobs(registry: JobRegistry): void {
  registerAgentChatQueueJob(registry, agentChatTurnsShuttingDown)
  registerAgentChatLineJob(registry, { shuttingDown: agentChatTurnsShuttingDown, holds: (messageId) => held.has(messageId) })
  if (registry.has(AGENT_CHAT_WATCHDOG_JOB)) return
  registry.register(AGENT_CHAT_WATCHDOG_JOB, {
    samplePayload: { messageId: '01a2273d-97a2-7000-9e62-918f72541c99', timeoutMs: 180_000 },
    maxAttempts: 3,
    async handler(payload, ctx) {
      const messageId = String(payload.messageId ?? '').toLowerCase()
      if (!ctx.orgId || !UUID.test(messageId)) return
      const env = configuredAgentChatEnv()
      if (!env) throw new Error('Ask the agent is not configured in this process (configureAgentChat)')
      // TIM-1: a longer answer is looked at all the time
      const part = payload.part
      if (typeof part === 'number') {
        const looked = await ctx.db.withOrg(ctx.orgId, (tx) => lookAfterWork(env, tx, messageId, part), { name: 'specs.agent_chat.look_after_work' })
        if (!looked) return
        if ('next' in looked) return startNext(env, looked.next)
        looked.finished.observe()
        startNext(env, looked.finished.next)
        return
      }
      const ended = await ctx.db.withOrg(
        ctx.orgId,
        async (tx) => {
          const message = await lockMessageAndChat(tx, messageId)
          // TIM-1: one that became a longer answer has looks of its own
          if (message?.status !== 'streaming' || message.work) return null
          const maxCostUsd = typeof payload.maxCostUsd === 'number' ? payload.maxCostUsd : undefined
          // #1346: the turn got a workflow's caps while it ran: a job of its longer time looks after it
          const raised = maxCostUsd !== undefined && (message.maxCostUsd ?? 0) > maxCostUsd
          const from = (await timeOfAnswer(tx, message, env.now())) ?? (raised ? message.createdAt.getTime() : null)
          const timeoutMs = raised ? env.config.chatWorkflowTimeoutMs : typeof payload.timeoutMs === 'number' ? payload.timeoutMs : env.config.chatTimeoutMs
          const again = from === null ? null : watchdogOf(messageId, from, timeoutMs, `:${from}${raised ? ':raised' : ''}`, raised ? undefined : maxCostUsd)
          if (again && again.runAt.getTime() > env.now()) {
            await ctx.queue.enqueue(again, tx)
            return null
          }
          return finishTurnIn(env, tx, message, { status: 'failed', errorCode: 'lost' })
        },
        { name: 'specs.agent_chat.watchdog' },
      )
      if (!ended) return
      ended.observe()
      startNext(env, ended.next)
      ctx.log.warn('Ask the agent answer ended by the watchdog: the instance that held it went away', { event: 'specs.agent_chat.lost', org_id: ctx.orgId, chat_id: ended.chat.id, message_id: messageId })
    },
  })
}
