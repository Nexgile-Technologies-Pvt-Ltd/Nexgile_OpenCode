/**
 * Ask the agent (SAG-09): the one place a chat changes.
 *
 * - `startChat`: a person starts a chat in a project, optionally on a target they can read (AGT-1's context, context.ts:
 *   a document, a work item, a feedback item, a theme, a knowledge file or a list page; 404 for one they cannot read).
 * - `sendMessage`: stores the question and the agent's answer `streaming`, after the limits of step 7 (limits.ts),
 *   under the chat's row lock and SAG-01's organisation lock; once that committed the turn is handed to the runner
 *   (`AgentChatEnv.startTurn`, turns.ts), with the PLT-02 job `agent_chat.watchdog` for the answer's last moment.
 *   Without a runner the answer ends `failed` / `runner_unavailable` at once.
 * - `finishTurn`: gives an answer its final status in one place: the proposals block taken out of the text and checked
 *   (`p1`, `p2`, … for the buttons), the markers turned into citations the person may follow and the others removed
 *   (citations.ts), the cost, the `specs.agent_chat.turn_finished` audit row, PLT-11's `specs.agent_chat_turns` meter;
 *   then the metrics and the log line once committed. Never the question, the answer or a citation in a log or audit row.
 * - `cancelTurn`, `deleteChat`: the owner ends a streaming answer (`canceled`), or deletes the chat (`deleted_at`;
 *   `agent_chat.purge` removes the rows 24 hours later; AGT-4.2: its attached files are deleted at once).
 * - AGT-9 (queue.ts): a message sent with `delivery` while an answer streams waits for it (`queue`) or goes into it
 *   (`steer`); when an answer ends (`finishTurnIn`, except for a deleted chat), the oldest waiting message starts its
 *   own turn in the same transaction, after the same checks as a question (`turnRoom`).
 * - `applyProposal`: the owner turns one proposal into SPC-04 suggestions with source `agent` and the chat as source
 *   reference (`specs.document.suggest` checked as the person), or SPC-10 work items made by the person
 *   (`specs.workItem.write`), each proposal at most once (409 `proposal_applied`). AGT-2.2's kinds (proposals.ts): a new
 *   document with the agent's text as suggestions, a new title, a work item's new parent, a deletion; a `move` or
 *   `delete` only with `confirm: true` (409 `confirmation_required`), and each with the right its route checks.
 *   TST-2's `test_cases`: Draft test cases with source `agent`, made by a person with `tests.write` (403 otherwise; 403
 *   `feature_disabled` while `specs.tests` is off), all or none. WI-2's `work_item_changes`: phases through the bulk
 *   edit and cancels or merges of single items, as the person with `specs.workItem.write`, all or none.
 *
 * Chats are personal: every function reads the chat through `ownChat` (404 for anyone but its owner).
 */
import type { Db, OrgTx } from '@nexgile/db'
import { createJobQueue, sqlState } from '@nexgile/db'
import {
  AGENT_CHAT_CONFIRMED_KINDS,
  AGENT_CHAT_TAKE_BACK_MS,
  AGENT_CHAT_LIMITS,
  answersByCard,
  WORK_ITEM_LIMITS,
  modelKindFor,
  TAKEN_LIMITS,
  type AgentChatAnswer,
  type AgentChatAnswers,
  type AgentChatQuestions,
  type AgentChatTakenAnswer,
  type AgentChatApplied,
  type RaisedFlags,
  type AgentChatCitation,
  type AgentChatDelivered,
  type AgentChatDelivery,
  type AgentChatDocumentType,
  type AgentChatTargetType,
  type AgentChatErrorCode,
  type AgentChatProposal,
  type AgentChatMessageContext,
  type AgentChatReference,
  type AgentChatTask,
  type AgentWorkEnd,
  type ApplyAgentChatProposalBody,
  type CreateAgentChatBody,
} from '@nexgile/platform-client'
import {
  agentChatProposalLinks,
  extractAgentChatProposals,
  parseAgentChatCitations,
  removeAgentChatMarkers,
  resolveAgentChatProposalLinks,
  withoutProposalIds,
  type AgentChatRawProposal,
} from '@nexgile/shared/specs/agent-chat-prompt'
import { furtherBlocks, numberedFrom } from '@nexgile/spec-editor'
import { guidesAsLinks } from '@nexgile/shared/docs/guide-links'
import { codeReferencesAsCitations } from '@nexgile/spec-model/code-reference'
import { agentLimit } from '../../agent-limits/limits.ts'
import type { AuditSink } from '../../audit/sink.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import { applyFeedbackChange } from '../../feedback/agent-changes.ts'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { firstFoundForm, quoteForms } from '../../mcp/tools/quote-forms.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { chatSubject } from '../../modules/runners/line/work.ts'
import type { UsageRecorder } from '../../modules/usage/record.ts'
import type { QuotaService } from '../../modules/usage/quotas.ts'
import type { HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { enqueueRunEndCheck } from '../../automations/actions/queue.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import type { SpecsRequestMeta } from '../activity.ts'
import type { KnowledgeContext } from '../../knowledge/files.ts'
import { forgetReader, readsOf } from '../../knowledge/outline/reads.ts'
import { outlinesOn } from '../../knowledge/outline/switch.ts'
import type { KnowledgeRetriever } from '../../knowledge/retrieve.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { allowedSpecsActions, documentAccess, findLiveProject, type SpecsActor, type SpecsCheck } from '../authz.ts'
import { askSomebody } from '../open-points/questions.ts'
import type { OpenPointsEnv } from '../open-points/service.ts'
import { runMaterializedHandlers, type DocumentMaterialized } from '../collab/materialize.ts'
import { enqueueLinkCheck } from '../design-docs/jobs.ts'
import { documentAtPath, documentFileOf, rebuildDocumentLinks } from '../design-docs/store.ts'
import { noteReview } from '../document-review.ts'
import type { CommentsEnv } from '../comments.ts'
import { readLiveDocument } from '../collab/index.ts'
import { withLater } from '../flags/add.ts'
import { lookAtFlagsLater } from '../flags/queue.ts'
import { raiseFlags } from '../flags/raise.ts'
import { lookAtNewDesign } from '../flags/settled.ts'
import { allFlagsOf, flagsOn } from '../flags/stored.ts'
import { FOLDERS_FLAG } from '../folders/service.ts'
import { askAboutCard } from '../restricted/cards.ts'
import { carryTo, withRestricted } from '../restricted/carry.ts'
import { RESTRICTED_FLAG } from '../restricted/switch.ts'
import { SUMMARIES_FLAG } from '../summaries/service.ts'
import { SCOPE_FLAG } from '../scope/flag.ts'
import { refuseNotNow } from '../scope/not-now.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { requireProject } from '../store.ts'
import { createSuggestion, suggestNewLines, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'
import { keyOf } from '../work-items/records.ts'
import { addLink, createWorkItem, type WorkItemsContext } from '../work-items/service.ts'
import { addContext } from '../work-items/context.ts'
import type { ContractsEnv } from '../contracts/compare.ts'
import { answerWrote, askInDocument } from '../depth/check-queue.ts'
import { moveToDocument } from '../depth/check-store.ts'
import { endWithAnswer } from '../several-answers/with-answer.ts'
import { proposedText, type ContractProposal } from '../contracts/draft.ts'
import { createContract } from '../contracts/store.ts'
import { chatTitles, extractSourceOf, linkedTitles, lockExtraction, planMadeTitles, planTitleKey, titleKey } from '../work-items/extract.ts'
import { lockImport, ticketsAt } from '../../trackers/groups.ts'
import { createPhase } from '../work-items/views.ts'
import { agentDayCost, agentDayLimit, agentSpendToday, dailyCostDecision, dayCostRefusal, lockOrgAgentJobs, noteDailyCostRefusal, refusePastHostedPlanCap, type AgentLimit } from '../agent-jobs/limits.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { chatWordsOn, modelOfAutomation, refuseUnofferedModel, refuseWord, turnModelOf, wordForWork, wordOfSkill, workOfTurn, type WordedWork } from './models.ts'
import { resolveCitations } from './citations.ts'
import { fitText } from '../fit-text.ts'
import { applyStructure } from './structure.ts'
import { readableContext, requireReadableContext, storedChatContext, type ChatContext, type ContextReader } from './context.ts'
import { attachToQuestion, deleteChatFiles, messageAttachmentOf, takeableAttachments } from './attachments.ts'
import { withLinksThatOpen } from './own-links.ts'
import { checkedReferences } from './references.ts'
import { requireReadableSkill } from './skills.ts'
import { asksForWriting, capsOfWork, decideTurnCaps, longRunRead, taskReads, withStrongTime, workflowOfTurn, type LongRun, type TurnCaps } from './workflow-caps.ts'
import { answerNow, enqueueWatch, goOnIn } from './go-on.ts'
import { tellWorkEnded } from './work-notice.ts'
import { goesOverParts, isAtWork, WORK_WATCH_MS, type StoredWork } from './work.ts'
import { guestAgentUse, type GuestAgentUse } from './guest-limit.ts'
import { chatRoomDecision, dailyTurnsDecision, personTurnsToday } from './limits.ts'
import {
  becomesDesignOf,
  applyItemChanges,
  applyTargetChange,
  createProposedDocument,
  placeEarlyChildren,
  createProposedNote,
  createProposedTestCases,
  deleteProposedComment,
  documentLabel,
  isTwin,
  knowledgeNameTaken,
  mayManageKnowledge,
  nextProposalNumber,
  phaseNamed,
  refuseChangedTarget,
  relabelRenamed,
  firstDocumentKind,
  proposalSources,
  type SourceInUse,
  proposedItemKey,
  suggestSections,
  type DocumentProposal,
  type ProposalServices,
  type TargetProposal,
} from './proposals.ts'
import { criteriaNow, featureCriteriaNow, refuseGoneCriteria, rewordedSince } from './drafted-from.ts'
import { agreedChange, notChangeable } from './new-change.ts'
import { STARTER_FLAGS } from '../starter-templates.ts'
import { answersText, asksPerson } from './asked.ts'
import { checkedAnswers, picksPlan } from './questions.ts'
import { deliverSteer, enqueueQueueStart, startQueuedIn, storeWaiting, type QueuedStart } from './queue.ts'
import { mayOnTests } from '../../testing/authz.ts'
import type { TestsEnv } from '../../testing/service.ts'
import { recoveryAnswerEnded, recoveryDocumentCreated, recoveryTurnOf } from '../recovery/work-store.ts'
import { citedReleases, finalCodeRead } from './code-read.ts'
import { endHelpers } from './helpers.ts'
import { endSteps } from './steps.ts'
import { cardTakenBack, giveItemsBack, takeCasesBack, takeItemsBack, type CardUndo, type TakenBackOut, type WithUndo } from './take-back.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { namesInText, type RenamedPage } from '../name-in-text.ts'
import { chatOfSent } from '../page-sends/store.ts'
import { isWrittenPage, placeTakenSources, takenPage } from './with-text.ts'
import { lastMessage, lockMessageAndChat, notifyAnswer, ownChat, readChat, readMessage, readMessages, shownProposals, streamingMessage, type AgentChatMessageRow, type AgentChatRow } from './store.ts'
import { requireBudget } from '../../modules/usage/budget-gate.ts'

// ── the environment ─────────────────────────────────────────────────────────

export interface AgentChatMetrics {
  /** `specs_agent_chat_turns_total{outcome}`. */
  turns: Pick<Counter, 'inc'>
  turnSeconds: Pick<Histogram, 'observe'>
  firstToken: Pick<Histogram, 'observe'>
  cost: Pick<Histogram, 'observe'>
  proposalsApplied: Pick<Counter, 'inc'>
  /** `specs_agent_chat_tools_unreachable_total`: turns that ended without the Specs MCP tools. */
  toolsUnreachable: Pick<Counter, 'inc'>
  /** TIM-1: `specs_agent_chat_writing_total{outcome}`: requests to write that ended, by what came of them. */
  writing?: Pick<Counter, 'inc'>
  /** SAG-01's `specs_agent_limit_refusals_total{limit}` (`chat_turns_daily`, `chat_daily_cost`, `guest_turns_monthly`). */
  limitRefusals: Pick<Counter, 'inc'>
}

/** The PLT-02 job that ends an answer still streaming after its turn's timeout plus `WATCHDOG_GRACE_MS` (`lost`). */
export const AGENT_CHAT_WATCHDOG_JOB = 'agent_chat.watchdog'
/** The watchdog runs this long after the turn's timeout (the holding instance ends it 30 s after the timeout itself). */
export const WATCHDOG_GRACE_MS = 120_000
/**
 * Such a job for an answer whose turn started, or goes on, at `fromMs` and may take `timeoutMs`. `maxCostUsd`: the cost cap it
 * started with, of a turn that may get a workflow's caps while it runs (`raiseTurnCaps`): with a higher one the job waits on.
 */
export function watchdogOf(messageId: string, fromMs: number, timeoutMs: number, again = '', maxCostUsd?: number) {
  return { kind: AGENT_CHAT_WATCHDOG_JOB, payload: { messageId, timeoutMs, ...(maxCostUsd !== undefined ? { maxCostUsd } : {}) }, dedupeKey: `agent-chat-watchdog:${messageId}${again}`, maxAttempts: 3, runAt: new Date(fromMs + timeoutMs + WATCHDOG_GRACE_MS) }
}

/** The watchdog is enqueued only in the transaction that stores the answer, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('Ask the agent enqueues its watchdog in the transaction of the answer only')
    },
  }),
)

/** A turn stored by `sendMessage`, for the runner (turns.ts). */
export interface AgentChatTurnStart {
  orgId: string
  projectId: string
  chatId: string
  userId: string
  /** The person's question and the agent's streaming answer. */
  questionId: string
  messageId: string
  maxCostUsd: number
  /** BRN-1.1: the turn's wall time when it is not `SPECS_AGENT_CHAT_TIMEOUT_MS` (a workflow skill's turn, workflow-caps.ts; an automation's, `automationTurnTimeoutMs`). */
  timeoutMs?: number
  /** TIM-2: that time is the one of a question to the strong model: when the agent begins to write, it gets the time of longer work like any other. */
  isSlow?: true
  startedAt: number
  /** RPO-7.2: it works on a long recovery run (recovery/work.ts): its worker keeps a lease, and it reads and proposes only what its area is about. */
  recovery?: true
  /** LIV-6: it writes the summary with which the chat begins, from the chat before it (summary-turn.ts). */
  summary?: true
  /**
   * TIM-1: the part of a longer work (work.ts) that this turn is, and what the parts before it cost. `text`: what they wrote of the answer's words.
   * `takesOver`: the server that held the part before is gone, so its turn is ended on the runner first.
   */
  work?: TurnPart
}

/** TIM-1: a part of a longer answer, and what the parts before it left. */
export interface TurnPart {
  part: number
  /** When the work began: what the person did since may end it (go-on.ts `whyNotGoOn`). */
  since: number
  spentUsd: number
  text: string
  steps: number
  helpers: number
  /** The server that held the part before is gone: its turn is stopped first. What it said that it had cost. */
  takesOver?: { costUsd: number }
  /** TIM-4: it waited in line for its workspace: its time begins now. */
  waited?: true
}

/** What a turn used, as its runner says. */
export type TurnUsage = { model?: string | null; costUsd: number; toolCalls?: number | null }

export interface AgentChatEnv {
  db: Db
  config: SpecsAgentConfig
  audit: AuditSink
  now: () => number
  logger: Logger
  metrics: AgentChatMetrics
  /**
   * OPS-16's kill switch `specs.agent_chat` for the organisation and person; `specs.knowledge` for a knowledge file's
   * context and a proposed knowledge note; AGT-4's `specs.agent_chat_references` for a question's references, and
   * AGT-4.2's `specs.agent_chat_attachments` for its files; TST-1's `specs.tests` for TST-2's Create drafts; AGT-9's
   * `specs.agent_chat_queue` for a message sent while an answer streams; FB-3's `specs.feedback_agent` for applying a
   * feedback proposal; TRC-1's `specs.requirement_sources` for the sources of a proposed document, and RUL-1's
   * `specs.rule_evidence` for its evidence, and `specs.rule_certainty` for the rules it says it concluded (RUL-2);
   * TRC-9's `specs.restricted_sources` for a card whose answer read restricted files; `specs.code_index` for how much of
   * the code is read when an answer begins (HLP-4).
   */
  flagEnabled: (
    key:
      | 'specs.agent_chat'
      | 'specs.areas'
      | 'specs.project_guests'
      | 'specs.knowledge' | 'specs.knowledge_outline'
      | 'specs.agent_chat_references'
      | 'specs.agent_chat_attachments'
      | 'specs.agent_chat_skills'
      | 'specs.tests'
      | 'specs.skill_rules'
      | 'specs.agent_chat_sharing'
      | 'specs.agent_workflows'
      | 'specs.agent_chat_models'
      | 'specs.model_words'
      | 'specs.one_page_summaries'
      | 'specs.knowledge_folders'
      | 'specs.agent_chat_queue'
      | 'specs.knowledge_documents'
      | 'specs.feedback_agent'
      | 'specs.theme_cases'
      | 'specs.agent_plan_first'
      | 'specs.contracts'
      | 'specs.requirement_sources'
      | 'specs.rule_evidence'
      | 'specs.rule_certainty'
      | 'specs.open_repository'
      | 'specs.code_index'
      | 'specs.search_all_code'
      | 'specs.unused_code'
      | 'specs.full_depth'
      | 'specs.integration_sheets'
      | 'specs.code_sorts'
      | 'specs.code_releases'
      | 'specs.scope'
      | 'specs.restricted_sources'
      | 'specs.folders'
      | 'specs.data_migration'
      | 'specs.ai_features',
    ctx: { orgId: string; userId?: string },
  ) => boolean
  /** PLT-11's usage recorder (`specs.agent_chat_turns`). */
  usage?: UsageRecorder
  /** PLT-11's quotas: ACC-5's monthly cost of platform usage on Nexgile's own model. */
  quotas?: Pick<QuotaService, 'check' | 'refusal'>
  /** ACC-5: Nexgile's own model (`modules/ai-settings/hosted-model.ts`); absent: never offered. */
  hostedModel?: HostedModelGate
  /** SPC-04's suggestions (Suggest this change). */
  suggestions: SuggestionsEnv
  /** The person's permission on a document or project (`specsCheckOf(deps)`). */
  checkSpecs: SpecsCheck
  /** DSI-1: reads the file an API contract proposal takes over, and checks the text it adds. */
  contracts?: ContractsEnv & Required<Pick<ContractsEnv, 'host'>>
  /** SPC-05's comments (AGT-2.2: deleting a comment the agent made). */
  comments?: CommentsEnv
  /** EAS-2: the project's open points: a question that a person hands to somebody else waits there. */
  openPoints?: OpenPointsEnv
  /** SOU-1: the search in Knowledge, for which files are about an area of a long run. */
  retriever?: KnowledgeRetriever
  /** SAG-02's knowledge notes (AGT-2.2: a proposed note): PLT-17's objects and the knowledge context. */
  knowledge?: { objects: ObjectsService; context: KnowledgeContext }
  /**
   * Hands a stored turn to the runner, after the commit (turns.ts). Without it the answer ends `failed` /
   * `runner_unavailable`; with it the answer's watchdog job is enqueued with the answer.
   */
  startTurn?: (turn: AgentChatTurnStart) => void
  /** Tells the runner to stop a chat's turn (cancel, delete). Best effort. RPO-7.2: answers what the turn used, when the runner says it. */
  stopTurn?: (turn: { orgId: string; chatId: string; messageId: string; userId: string }) => Promise<TurnUsage | null | undefined>
  /**
   * AGT-9: gives a steer to the running turn of the answer `messageId` (turns.ts → `specs:agentChatSteer`); true once
   * the turn took it. Without it a steer waits as a queued message does.
   */
  steerTurn?: (turn: { orgId: string; chatId: string; messageId: string; userId: string; text: string }) => Promise<boolean>
  /** LIV-3: ends one helper of the running answer (turns.ts → `specs:agentChatHelperStop`); false: it does not work any more. */
  stopHelper?: (turn: { orgId: string; chatId: string; messageId: string; userId: string; helperId: string }) => Promise<boolean>
}

export interface ChatActor {
  userId: string
  meta?: SpecsRequestMeta
}

export const roundUsd = (n: number) => Math.round(n * 10_000) / 10_000
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()

export function invalid(path: string, message: string): ApiError {
  return new ApiError('validation_failed', undefined, { details: [{ path, message }] })
}

export function featureOff(env: AgentChatEnv, orgId: string, userId: string): boolean {
  return !env.flagEnabled('specs.agent_chat', { orgId, userId })
}

/**
 * ACC-5 with AGT-7: whether a turn of `chat` runs on Nexgile's own model: its project is on it (`inUse`, readiness) and
 * the chat names no model that is still offered (turns.ts decides the same when the turn starts). A chat on its own
 * model is held to the organisation's own limits, not to the hosted model's.
 */
export async function turnOnHostedModel(env: AgentChatEnv, tx: OrgTx, chat: AgentChatRow, userId: string, inUse: boolean): Promise<boolean> {
  if (!inUse) return false
  const choice = chat.modelConnection !== null && chat.modelId !== null ? { connection: chat.modelConnection, model: chat.modelId } : null
  if (choice === null) return true
  const turn = await turnModelOf(tx, chat.projectId, choice, env.flagEnabled('specs.agent_chat_models', { orgId: tx.orgId, userId }))
  return turn.llmConnection === undefined
}

export function refused(env: AgentChatEnv, orgId: string, limit: AgentLimit): void {
  env.metrics.limitRefusals.inc({ limit })
  if (limit === 'chat_daily_cost') noteDailyCostRefusal(orgId, env.now())
  env.logger.info('Ask the agent message refused at a limit', { event: 'specs.agent_chat.refused', org_id: orgId, limit })
}

// ── context ─────────────────────────────────────────────────────────────────

/** Who reads a chat's context: its owner, in its project and in their own private area there (KNW-3); an automation's run only in the project. */
function readerOf(env: AgentChatEnv, orgId: string, userId: string, projectId: string, by: 'person' | 'automation'): ContextReader {
  return { userId, projectId, knowledgeOn: env.flagEnabled('specs.knowledge', { orgId, userId }), testsOn: env.flagEnabled('specs.tests', { orgId, userId }), ...(by === 'person' ? { ownArea: true as const } : {}) }
}

/** A create body's context: a typed one, or `{ documentId }` as chats were made before AGT-1. */
function bodyContext(context: CreateAgentChatBody['context']): ChatContext | null {
  if (!context) return null
  if ('kind' in context) return context
  return context.documentId ? { kind: 'document', documentId: context.documentId } : null
}

// ── start ───────────────────────────────────────────────────────────────────

/** A new chat of `actor` in the project (`tx` is the route's; the route checked `specs.project.view`). */
export async function startChat(env: AgentChatEnv, tx: OrgTx, actor: ChatActor, projectId: string, body: CreateAgentChatBody): Promise<AgentChatRow> {
  if (featureOff(env, tx.orgId, actor.userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat' } })
  if (!(await findLiveProject(tx, projectId))) throw new ApiError('not_found')
  // AGT-1: a target the person cannot read is not found, a forged one alike
  const context = bodyContext(body.context)
  if (context) await requireReadableContext(tx, readerOf(env, tx.orgId, actor.userId, projectId, 'person'), context)
  // AGT-7: a model the project's agent may use (models.ts), while choosing one is on
  const model = body.model ?? null
  if (model !== null) {
    if (!env.flagEnabled('specs.agent_chat_models', { orgId: tx.orgId, userId: actor.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat_models' } })
    await refuseUnofferedModel(tx, projectId, model)
  }
  const word = body.modelWord ?? null
  refuseWord(chatWordsOn(env.flagEnabled, { orgId: tx.orgId, userId: actor.userId }), word)
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await tx.named('specs.agent_chat.insert')`
    insert into spec_agent_chats (id, org_id, project_id, user_id, title, context, created_at, updated_at, last_read_at, model_connection, model_id, model_word)
    values (${id}, ${tx.orgId}, ${projectId}, ${actor.userId}, '', ${JSON.stringify(storedChatContext(context))}::text::jsonb, ${at}, ${at}, ${at},
      ${model?.connection ?? null}, ${model?.model ?? null}, ${word})`
  const chat = await readChat(tx, id)
  if (!chat) throw new Error('spec_agent_chats: the insert returned no row')
  return chat
}

// ── send ────────────────────────────────────────────────────────────────────

export interface SentMessage {
  chat: AgentChatRow
  question: AgentChatMessageRow
  /** The answer the question started; AGT-9: for a message that waits or steers, the answer that streams now. */
  answer: AgentChatMessageRow
  /** AGT-9: what the send did (queue.ts). */
  delivered: AgentChatDelivered
}

export interface SendOptions {
  /** AGT-1: what a question is about: absent, the chat's own context (when the person may still read it); null, none. */
  context?: AgentChatMessageContext | null | undefined
  /** AGT-4: the items it points the agent at (references.ts). */
  references?: readonly AgentChatReference[] | undefined
  /**
   * GRN-2: the answers to the chat's Questions card, or its skip, instead of a question (`text` is not read): the card
   * must be the chat's last message (else 409 `questions_closed`), and the platform writes the message from them.
   */
  answers?: AgentChatAnswers | undefined
  /** AGT-4.2: ready attachments of the chat that no question took yet (attachments.ts). */
  attachmentIds?: readonly string[] | undefined
  /** AGT-3: a skill of the chat's project whose instructions the turn follows (skills.ts). */
  skillId?: string | undefined
  /** AGT-9: while an answer streams, wait for it (`queue`) or go into it (`steer`, text only); queue.ts. */
  delivery?: AgentChatDelivery | undefined
  /**
   * GRN-7: Plan first: the turn reads only (a `specs:read` token whatever the skill) and ends with options and a
   * Questions card (turns.ts); with a question only, behind `specs.agent_plan_first`.
   */
  planOnly?: boolean | undefined
  /** The long tool that the button's request is for (workflow-caps.ts): the turn has a workflow's caps from the start. */
  task?: AgentChatTask | undefined
  /** NXT-2: who answers in place of the chat's agent (several-answers/start.ts): called in the transaction that stored the question and its answer, which waits for them. No runner is asked for this answer. */
  answerer?: ((tx: OrgTx, stored: { questionId: string; answerId: string; at: Date }) => Promise<void>) | undefined
}

/** SGN-10: 409 `agent_not_ready` for a guest whose organisation lets none ask, before anything of how it connects its AI is said. */
async function refuseGuestWithoutAgent(tx: OrgTx, userId: string, nowMs: number): Promise<GuestAgentUse | null> {
  const guest = await guestAgentUse(tx, userId, nowMs)
  if (guest?.allowed === 0) throw new ApiError('agent_not_ready', undefined, { details: { reason: 'guests_off' } })
  return guest
}

/** SGN-10: 429 `rate_limited` once a guest used their answers of the month (`waiting`: as for the day). */
async function refuseGuestTurns(env: AgentChatEnv, tx: OrgTx, userId: string, nowMs: number, waiting: number): Promise<void> {
  const guest = await refuseGuestWithoutAgent(tx, userId, nowMs)
  if (!guest || guest.used + waiting < guest.allowed) return
  refused(env, tx.orgId, 'guest_turns_monthly')
  const retryAfterSeconds = Math.max(1, Math.ceil((guest.resetsAt.getTime() - nowMs) / 1000))
  throw new ApiError('rate_limited', undefined, {
    headers: { 'Retry-After': String(retryAfterSeconds) },
    details: { retryAfterSeconds, limit: guest.allowed, resetsAt: guest.resetsAt.toISOString(), reason: 'guest_month' },
  })
}

/** SAG-01: 429 `rate_limited` once the person asked for their answers of the day (`waiting`: AGT-9's queued ones too). */
export async function refuseDailyTurns(env: AgentChatEnv, tx: OrgTx, userId: string, nowMs: number, waiting = 0): Promise<void> {
  await refuseGuestTurns(env, tx, userId, nowMs, waiting)
  const limit = await agentLimit(tx, 'answersPerPerson', env.config.chatTurnsPerPersonPerDay)
  const turns = dailyTurnsDecision((await personTurnsToday(tx, userId, nowMs)) + waiting, limit, nowMs)
  if (turns.allowed) return
  refused(env, tx.orgId, 'chat_turns_daily')
  throw new ApiError('rate_limited', undefined, {
    headers: { 'Retry-After': String(turns.retryAfterSeconds) },
    details: { retryAfterSeconds: turns.retryAfterSeconds, limit, resetsAt: turns.resetsAt.toISOString(), reason: 'person_day' },
  })
}

/** 422 `chat_full`: the chat has no room for `more` messages. */
export function chatFull(): ApiError {
  return new ApiError('chat_full', 'This chat is full. Start a new chat.', { details: { max: AGENT_CHAT_LIMITS.messagesPerChat } })
}

/**
 * The checks of step 7 a turn passes before it starts (in the transaction that stores its answer, under the chat's
 * lock), and what it may spend: ACC-2's readiness, room in the chat for the answer (`stored`: the question is a row
 * already, AGT-9's queued one), the person's answers of the day and the organisation's cost of the day under SAG-01's
 * organisation lock, with BRN-1.1's raised caps for a workflow skill, for a plan and for the pick of one (`plans`).
 * Throws the refusal.
 */
export async function turnRoom(
  env: AgentChatEnv,
  tx: OrgTx,
  chat: AgentChatRow,
  userId: string,
  skillId: string | null,
  nowMs: number,
  { stored = 0, plans = false, planOnly = false, task = null, text = null, answers = false }: { stored?: number; plans?: boolean; planOnly?: boolean; task?: AgentChatTask | null; text?: string | null; answers?: boolean } = {},
): Promise<{ caps: TurnCaps; fellBack: boolean }> {
  await refuseGuestWithoutAgent(tx, userId, nowMs)
  // ACC-2: the chat's turn runs in the project's agent workspace on the organisation's default AI connection
  // (ACC-5: or on Nexgile's own model, with its own daily cap and the plan's monthly cap of platform usage)
  const ready = await refuseWhenNotReady(tx, chat.projectId, env.hostedModel)
  const hosted = await turnOnHostedModel(env, tx, chat, userId, ready.hostedModel)
  if (!chatRoomDecision(chat.messageCount - stored)) throw chatFull()
  await lockOrgAgentJobs(tx)
  await refuseDailyTurns(env, tx, userId, nowMs)
  await requireBudget(tx, { userId, work: 'specs' })
  // BRN-1.1: a turn that runs a workflow skill has the workflow's raised caps while the day's cost leaves room
  const workflow = workflowSkillsOn(env, tx.orgId, userId) ? await workflowOfTurn(tx, { userId, projectId: chat.projectId, chatId: chat.id }, skillId, { plans, task }) : null
  const day = await agentDayLimit(tx, env, hosted)
  const today = await agentDayCost(tx, tx.orgId, nowMs, { withRecovery: hosted })
  const { caps, spend, fellBack } = await capsFor(env, tx, { userId, projectId: chat.projectId, chatId: chat.id }, { workflow, planOnly, task, text, answers, isStrong: (text !== null || answers) && (await asksStrongModel(env, tx, chat, userId, { skillId, workflow, text })) }, { limitUsd: day.limitUsd, ...today }, nowMs)
  if (!spend.allowed) {
    refused(env, tx.orgId, 'chat_daily_cost')
    throw dayCostRefusal("The organisation's agents reached today's cost limit.", spend, day.raisable)
  }
  if (hosted) await refusePastHostedPlanCap(env, tx, caps.maxCostUsd, null)
  return { caps, fellBack }
}

/** NXT-2: what a chat checks of an answer that others give: the readiness, the money and the work at once are checked with the agent job that they work in. */
async function roomForOthers(env: AgentChatEnv, tx: OrgTx, chat: AgentChatRow, userId: string, nowMs: number): Promise<void> {
  await refuseGuestWithoutAgent(tx, userId, nowMs)
  if (!chatRoomDecision(chat.messageCount)) throw chatFull()
  await lockOrgAgentJobs(tx)
  await refuseDailyTurns(env, tx, userId, nowMs)
}

/** The caps of a turn that starts: with the switch `specs.full_depth`, those of a longer work for a request to write and for every long run that writes. */
async function capsFor(
  env: AgentChatEnv,
  tx: OrgTx,
  who: { userId: string; projectId: string; chatId: string },
  asked: { workflow: LongRun | null; planOnly: boolean; task: AgentChatTask | null; text: string | null; answers: boolean; isStrong: boolean },
  day: { limitUsd: number; spentUsd: number; heldUsd: number },
  nowMs: number,
): Promise<ReturnType<typeof decideTurnCaps>> {
  const config = { ...env.config, orgDailyCostUsd: day.limitUsd }
  if (!asked.planOnly && fullDepth(env, tx.orgId, who.userId)) {
    const workflow = asked.workflow ?? ((asked.text !== null || asked.answers || asked.task === 'go_on') && (await asksForWriting(tx, who, asked)) ? 'writing' : null)
    const caps = workflow !== null && goesOverParts(workflow) ? capsOfWork(config, workflow, { requestUsd: await requestLimit(env, tx), spentUsd: day.spentUsd, nowMs }) : null
    if (caps) return { caps, spend: { allowed: true, spentUsd: day.spentUsd }, fellBack: false }
  }
  const decided = decideTurnCaps(config, asked.workflow, day.spentUsd, nowMs, day.heldUsd)
  return asked.isStrong ? { ...decided, caps: withStrongTime(config, decided.caps) } : decided
}

/** TIM-2: whether the strong model answers: by the chat's word, the skill's when the person left it open, and what the question asks for. A named model is no word. */
async function asksStrongModel(env: AgentChatEnv, tx: OrgTx, chat: AgentChatRow, userId: string, { skillId, workflow, text }: { skillId: string | null; workflow: LongRun | null; text: string | null }): Promise<boolean> {
  const who = { orgId: tx.orgId, userId }
  if (chat.modelConnection !== null || !chatWordsOn(env.flagEnabled, who)) return false
  const chosen = chat.modelWord ?? 'recommended'
  const bySkill = chosen === 'recommended' && skillId && env.flagEnabled('specs.agent_chat_skills', who) ? await wordOfSkill(tx, { userId, projectId: chat.projectId }, skillId) : null
  return modelKindFor(bySkill ?? chosen, workOfTurn(workflow, text ?? '')) === 'strong'
}

const fullDepth = (env: AgentChatEnv, orgId: string, userId: string): boolean => env.flagEnabled('specs.full_depth', { orgId, userId })

/** What one request may cost, all its parts together: what the organisation set, else `SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD`. */
const requestLimit = (env: AgentChatEnv, tx: OrgTx): Promise<number> => agentLimit(tx, 'requestUsd', env.config.chatRequestMaxCostUsd)

const workflowSkillsOn = (env: AgentChatEnv, orgId: string, userId: string): boolean => env.flagEnabled('specs.agent_chat_skills', { orgId, userId }) && env.flagEnabled('specs.agent_workflows', { orgId, userId })

/** Whether a turn has a turn's own caps, and may get a workflow's while it runs. */
export const mayRaiseTurnCaps = (turn: AgentChatTurnStart): boolean => (turn.timeoutMs === undefined || turn.isSlow === true) && !turn.recovery && !turn.summary

/**
 * #1346: a workflow's raised caps for a running turn whose agent took such a skill by itself (`read_skill`), kept on its
 * answer from now on (the day's cost reserves them); null when it took none, the day or the plan has no room, or it ended.
 */
export async function raiseTurnCaps(env: AgentChatEnv, turn: AgentChatTurnStart, { writes = false }: { writes?: boolean } = {}): Promise<TurnCaps | null> {
  if (!mayRaiseTurnCaps(turn)) return null
  const depth = fullDepth(env, turn.orgId, turn.userId)
  const workflows = workflowSkillsOn(env, turn.orgId, turn.userId)
  try {
    return await env.db.withOrg(
      turn.orgId,
      async (tx) => {
        const message = await lockMessageAndChat(tx, turn.messageId)
        if (message?.status !== 'streaming' || message.work) return null
        const workflow = await longRunRead(tx, turn, { workflows, writes: writes && depth })
        const chat = workflow === null ? null : await readChat(tx, turn.chatId)
        if (!chat) return null
        const hosted = await turnOnHostedModel(env, tx, chat, turn.userId, (await refuseWhenNotReady(tx, chat.projectId, env.hostedModel)).hostedModel)
        const nowMs = env.now()
        await lockOrgAgentJobs(tx)
        // what this answer holds already is part of what it gets
        const spent = Math.max(0, (await agentSpendToday(tx, tx.orgId, nowMs, { withRecovery: hosted })) - (message.maxCostUsd ?? turn.maxCostUsd))
        const config = { ...env.config, orgDailyCostUsd: (await agentDayLimit(tx, env, hosted)).limitUsd }
        // TIM-1: what it writes goes on over several parts, which began with the answer
        if (workflow !== null && depth && goesOverParts(workflow) && !message.planOnly) {
          const longer = capsOfWork(config, workflow, { requestUsd: await requestLimit(env, tx), spentUsd: spent, nowMs: turn.startedAt })
          if (!longer) return null
          const maxCostUsd = Math.max(longer.maxCostUsd, message.maxCostUsd ?? 0)
          if (hosted) await refusePastHostedPlanCap(env, tx, maxCostUsd, null)
          const work = { ...longer.work, partUsd: maxCostUsd }
          await tx.named('specs.agent_chat.work_begins')`
            update spec_agent_chat_messages set work = ${JSON.stringify(work)}::text::jsonb, work_beat_at = ${new Date(nowMs)}, max_cost_usd = ${maxCostUsd}
            where id = ${turn.messageId} and org_id = ${tx.orgId} and status = 'streaming'`
          await enqueueWatch(tx, turn.messageId, 1, nowMs + WORK_WATCH_MS)
          return { ...longer, maxCostUsd, work }
        }
        const { caps } = decideTurnCaps(config, workflow, spent, nowMs)
        if (caps.workflow === null) return null
        if (hosted) await refusePastHostedPlanCap(env, tx, caps.maxCostUsd, null)
        await keepMaxCost(tx, turn.messageId, caps.maxCostUsd)
        return caps
      },
      { name: 'specs.agent_chat.raise_caps' },
    )
  } catch (err) {
    // the agent is not ready any more, or the plan has no room: the turn goes on as it is
    if (err instanceof ApiError) return null
    throw err
  }
}

/** The runner did not take a turn's raised caps: its answer reserves its own again. */
export async function lowerTurnCaps(env: AgentChatEnv, turn: AgentChatTurnStart): Promise<void> {
  await env.db.withOrg(turn.orgId, (tx) => keepMaxCost(tx, turn.messageId, turn.maxCostUsd), { name: 'specs.agent_chat.lower_caps' })
}

const keepMaxCost = (tx: OrgTx, messageId: string, maxCostUsd: number) => tx.named('specs.agent_chat.max_cost')`
  update spec_agent_chat_messages set max_cost_usd = ${maxCostUsd}, work = null, work_beat_at = null where id = ${messageId} and org_id = ${tx.orgId} and status = 'streaming'`

/** Stores a turn's answer `streaming` and, with a runner, its watchdog (in the transaction of `turnRoom`). */
export async function storeAnswer(env: AgentChatEnv, tx: OrgTx, chatId: string, answerId: string, caps: TurnCaps, nowMs: number, { planOnly = false, isSummary = false }: { planOnly?: boolean; isSummary?: boolean } = {}): Promise<void> {
  // AGT-3: the answer records skills as they reach the agent (the chosen one when the turn starts, turns.ts); GRN-7:
  // a Plan first answer says so, for its MCP calls (mcp/store.ts) and for the turn that carries out the pick; LIV-6: and a summary
  const at = new Date(nowMs)
  await tx.named('specs.agent_chat.insert_answer')`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, max_cost_usd, plan_only, is_summary, work, work_beat_at, created_at)
    values (${answerId}, ${tx.orgId}, ${chatId}, 'agent', '', 'streaming', ${caps.maxCostUsd}, ${planOnly}, ${isSummary}, ${caps.work ? JSON.stringify(caps.work) : null}::text::jsonb, ${caps.work ? at : null}, ${at})`
  // TIM-1: a longer answer is looked after all the time, not once at its end
  if (env.startTurn && caps.work) await enqueueWatch(tx, answerId, 1, nowMs + WORK_WATCH_MS)
  else if (env.startTurn) {
    // ends the answer `lost` if the instance that holds the turn goes away before it ends it
    await IN_TX.enqueue(
      watchdogOf(answerId, nowMs, caps.timeoutMs, '', caps.maxCostUsd),
      tx,
    )
  }
}

/** The turn `startTurn` gets for a stored question and answer. */
export function turnStartOf(orgId: string, chat: Pick<AgentChatRow, 'id' | 'projectId'>, userId: string, questionId: string, answerId: string, caps: TurnCaps, startedAt: number): AgentChatTurnStart {
  return { orgId, projectId: chat.projectId, chatId: chat.id, userId, questionId, messageId: answerId, maxCostUsd: caps.maxCostUsd, ...(caps.workflow || caps.isSlow ? { timeoutMs: caps.timeoutMs } : {}), ...(caps.isSlow ? { isSlow: true } : {}), startedAt, ...(caps.work ? { work: firstTurnPart(caps.work) } : {}) }
}

export const firstTurnPart = (work: StoredWork): TurnPart => ({ part: 1, since: Date.parse(work.startedAt), spentUsd: 0, text: '', steps: 0, helpers: 0 })

/** The `specs.agent_chat.turn_started` log line (BRN-1.1: the workflow whose raised caps the turn has, or why not). */
function logTurnStarted(env: AgentChatEnv, turn: AgentChatTurnStart, caps: TurnCaps, fellBack: boolean): void {
  env.logger.info('Ask the agent turn started', {
    event: 'specs.agent_chat.turn_started',
    org_id: turn.orgId,
    chat_id: turn.chatId,
    message_id: turn.messageId,
    max_cost_usd: caps.maxCostUsd,
    ...(turn.work ? { part: turn.work.part } : {}),
    // `daily_cost` when it runs one but the day had no room
    workflow_caps: caps.workflow ?? (fellBack ? 'daily_cost' : 'none'),
  })
}

type StoredSend =
  | { kind: 'started'; chat: AgentChatRow; question: AgentChatMessageRow; answer: AgentChatMessageRow; turn: AgentChatTurnStart; caps: TurnCaps; fellBack: boolean }
  | { kind: 'others'; chat: AgentChatRow; question: AgentChatMessageRow; answer: AgentChatMessageRow }
  | { kind: 'waiting'; delivery: AgentChatDelivery; chat: AgentChatRow; question: AgentChatMessageRow; answer: AgentChatMessageRow }

/**
 * GRN-2: the card that answers are for: the chat's last message. EAS-2: with `changed`, one that was answered before, and what holds of it until
 * now. 409 `questions_closed` for any other.
 */
async function cardToAnswer(tx: OrgTx, chatId: string, given: AgentChatAnswers): Promise<{ card: AgentChatMessageRow; before?: ReadonlyMap<string, AgentChatAnswer> }> {
  const all = given.changed ? await readMessages(tx, chatId) : null
  const card = all ? all.find((m) => m.id === given.messageId) : await lastMessage(tx, chatId)
  const before = all && answersByCard(all).get(given.messageId)
  if (!card || card.id !== given.messageId || card.role !== 'agent' || card.status !== 'done' || !asksPerson(card) || (all && !before)) throw new ApiError('questions_closed')
  return { card, ...(before ? { before: before.answers } : {}) }
}

/**
 * The answers as they are kept: what the organisation's policy masks in a text of the person is hidden, also in an answer (DSI-6), and a question
 * that goes to somebody else waits for them as an open point (EAS-2).
 */
async function answersToStore(env: AgentChatEnv, tx: OrgTx, by: { chat: AgentChatRow; reader: ContextReader; meta: SpecsRequestMeta | undefined }, card: AgentChatQuestions, given: AgentChatAnswers): Promise<AgentChatAnswers> {
  const answers: AgentChatAnswer[] = []
  for (const [i, a] of given.answers.entries()) {
    const text = a.text === undefined ? undefined : await enforceText(tx, a.text, AGENT_CHAT_LIMITS.answerChars)
    const kept: AgentChatAnswer = { ...a, ...(text === undefined ? {} : { text }) }
    if (a.as === 'ask' && a.personId) {
      if (!env.openPoints) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.open_points' } })
      const { userId } = by.reader
      const project = await findLiveProject(tx, by.chat.projectId)
      if (!project || !(await allowedSpecsActions(tx, { userId: a.personId }, project)).role) throw invalid(`body.answers.answers.${i}.personId`, 'must be a person who can open this project')
      kept.point = await askSomebody(tx, env.openPoints, { userId }, { userId, source: 'person', ...(by.meta ? { meta: by.meta } : {}) }, by.chat, {
        question: card.find((q) => q.id === a.questionId)!,
        personId: a.personId,
        note: text ?? '',
      })
    }
    answers.push(kept)
  }
  const note = given.note === undefined ? undefined : await enforceText(tx, given.note, AGENT_CHAT_LIMITS.noteChars)
  const added: AgentChatTakenAnswer['added'] = []
  for (const line of given.taken?.added ?? []) added.push({ ...line, text: await enforceText(tx, line.text, TAKEN_LIMITS.addedChars) })
  return { ...given, answers, ...(note === undefined ? {} : { note }), ...(given.taken ? { taken: { ...given.taken, added } } : {}) }
}

/**
 * Stores the question and a streaming answer in the chat (every check of step 7), then starts the turn. Answers the
 * question and the answer as they are once the turn started (or ended, without a runner). AGT-9: while an answer
 * streams, a message with `delivery` waits for it or goes into it instead (queue.ts).
 */
export async function sendMessage(env: AgentChatEnv, orgId: string, actor: ChatActor, chatId: string, text: string, opts: SendOptions = {}): Promise<SentMessage> {
  const written = text.replace(/\r\n?/g, '\n')
  if (!opts.answers) {
    if (!written.trim()) throw invalid('body.text', 'must not be empty')
    if ([...written].length > AGENT_CHAT_LIMITS.messageChars) throw invalid('body.text', `must be at most ${AGENT_CHAT_LIMITS.messageChars} characters`)
  }
  const stored = await env.db.withOrg(
    orgId,
    async (tx): Promise<StoredSend> => {
      const chat = await ownChat(tx, chatId, actor.userId, { lock: true })
      if (featureOff(env, orgId, actor.userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat' } })
      if (!(await findLiveProject(tx, chat.projectId))) throw new ApiError('not_found')
      // DSI-6: what the organisation's policy refuses is refused, what it masks is hidden
      const typed = await enforceText(tx, written, AGENT_CHAT_LIMITS.messageChars)
      // AGT-1: the question's context, checked as the person (404 for one they cannot read); the chat's own when none
      // is given and they may still read it
      const reader = readerOf(env, orgId, actor.userId, chat.projectId, 'person')
      let context: AgentChatMessageContext | null
      if (opts.context === undefined) context = chat.context && (await readableContext(tx, reader, chat.context)) ? chat.context : null
      else if (opts.context === null) context = null
      else {
        await requireReadableContext(tx, reader, opts.context)
        context = opts.context
      }
      // AGT-4: each reference read as the person (404 for one they cannot read), behind its own kill switch
      const asked = opts.references ?? []
      if (asked.length > 0 && !env.flagEnabled('specs.agent_chat_references', { orgId, userId: actor.userId })) {
        throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat_references' } })
      }
      const references = asked.length > 0 ? await checkedReferences(tx, reader, asked) : []
      // AGT-4.2: the chat's own ready files that no question took yet, behind their own kill switch
      const attachmentIds = opts.attachmentIds ?? []
      if (attachmentIds.length > 0 && !env.flagEnabled('specs.agent_chat_attachments', { orgId, userId: actor.userId })) {
        throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat_attachments' } })
      }
      if (attachmentIds.length > AGENT_CHAT_LIMITS.attachmentsPerMessage) throw invalid('body.attachmentIds', `must be at most ${AGENT_CHAT_LIMITS.attachmentsPerMessage} files`)
      const attachments = attachmentIds.length > 0 ? await takeableAttachments(tx, chat.id, actor.userId, attachmentIds) : []
      // AGT-3: a skill of the chat's project the person may read, behind its own kill switch
      if (opts.skillId !== undefined && opts.answers) throw invalid('body.skillId', 'choose a skill with a question, not with answers')
      if (opts.skillId !== undefined && !env.flagEnabled('specs.agent_chat_skills', { orgId, userId: actor.userId })) {
        throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat_skills' } })
      }
      const skillIds = opts.skillId !== undefined ? [(await requireReadableSkill(tx, reader, opts.skillId)).id] : []
      // GRN-7: Plan first is a question's, behind its own kill switch (the answers to its card carry the pick out)
      const planOnly = opts.planOnly === true
      if (planOnly && opts.answers) throw invalid('body.planOnly', 'plan with a question, not with answers')
      if (planOnly && !env.flagEnabled('specs.agent_plan_first', { orgId, userId: actor.userId })) {
        throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_plan_first' } })
      }
      const task = opts.task ?? null
      if (task && opts.answers) throw invalid('body.task', 'send a task with a question, not with answers')
      if (chat.streaming) {
        // AGT-9: while an answer streams, a message waits for it or goes into it; without a delivery, as before
        if (!opts.delivery || opts.answers) throw new ApiError('turn_in_progress', 'An answer of this chat is still streaming.')
        const waiting = await storeWaiting(env, tx, { userId: actor.userId, chat, delivery: opts.delivery, text: typed, context, references, attachments, skillIds, planOnly, task })
        return { kind: 'waiting', ...waiting }
      }
      // GRN-2: answers go to the card that is the chat's last message, once (the chat's lock orders the sends: the
      // first one's message is the last one after it); the platform writes them as the person's words
      let question = typed
      let answers: AgentChatAnswers | null = null
      let carriesOutPlan = false
      if (opts.answers) {
        const { card, before } = await cardToAnswer(tx, chatId, opts.answers)
        const checked = checkedAnswers(card.questions ?? [], opts.answers, { ways: fullDepth(env, orgId, actor.userId), lists: card.taken })
        answers = await answersToStore(env, tx, { chat, reader, meta: actor.meta }, card.questions ?? [], checked)
        carriesOutPlan = card.planOnly && picksPlan(answers)
        question = fitText(answersText(card, answers, before), AGENT_CHAT_LIMITS.textChars)
      }
      const nowMs = env.now()
      const { answerer } = opts
      if (answerer) await roomForOthers(env, tx, chat, actor.userId, nowMs)
      const room = answerer ? null : await turnRoom(env, tx, chat, actor.userId, skillIds[0] ?? null, nowMs, { plans: planOnly || carriesOutPlan, planOnly, task, text: opts.answers ? null : question, answers: opts.answers !== undefined && opts.answers.skipped !== true })
      const questionId = Bun.randomUUIDv7()
      const answerId = Bun.randomUUIDv7()
      const at = new Date(nowMs)
      try {
        await tx.named('specs.agent_chat.insert_question')`
          insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, context, refs, answers, attachments, skill_ids, skill_reads, plan_only, created_at, finished_at)
          values (${questionId}, ${orgId}, ${chatId}, 'person', ${question}, 'done', ${JSON.stringify(context ?? {})}::text::jsonb,
                  ${references.length > 0 ? JSON.stringify(references) : null}::text::jsonb, ${answers ? JSON.stringify(answers) : null}::text::jsonb,
                  ${attachments.length > 0 ? JSON.stringify(attachments.map(messageAttachmentOf)) : null}::text::jsonb, ${`{${skillIds.join(',')}}`}::uuid[], ${taskReads(task)}::text::jsonb, ${planOnly}, ${at}, ${at})`
        if (room) await storeAnswer(env, tx, chatId, answerId, room.caps, nowMs, { planOnly })
        // the money that it may cost is held by the job that answers, and so is the time
        else await tx.named('specs.agent_chat.insert_others_answer')`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, created_at) values (${answerId}, ${orgId}, ${chatId}, 'agent', '', 'streaming', ${at})`
      } catch (err) {
        // the partial unique index: one streaming answer per chat (the chat's lock above orders sends of this chat)
        if (sqlState(err) === '23505') throw new ApiError('turn_in_progress', 'An answer of this chat is still streaming.')
        throw err
      }
      await attachToQuestion(tx, questionId, attachments)
      const title = chat.title || fitText(oneLine(question), AGENT_CHAT_LIMITS.titleChars)
      // AGT-5: the person who asks has read the answers before this one (the new answer is still streaming, so it has
      // no finished_at yet and its end can still be unread, whatever the clock), and a question brings an archived
      // chat back to the list
      await touchAsked(tx, chatId, at, title)
      if (answerer) await answerer(tx, { questionId, answerId, at })
      const q = await readMessage(tx, questionId)
      const a = await readMessage(tx, answerId)
      const updated = await readChat(tx, chatId)
      if (!q || !a || !updated) throw new Error('spec_agent_chat_messages: the insert returned no row')
      if (!room) return { kind: 'others', chat: updated, question: q, answer: a }
      return { kind: 'started', chat: updated, question: q, answer: a, turn: turnStartOf(orgId, updated, actor.userId, questionId, answerId, room.caps, nowMs), ...room }
    },
    { userId: actor.userId, name: 'specs.agent_chat.send' },
  )
  if (stored.kind === 'waiting') {
    env.logger.info('Ask the agent message waits for the answer', { event: 'specs.agent_chat.waiting', org_id: orgId, chat_id: chatId, message_id: stored.question.id, delivery: stored.delivery })
    if (stored.delivery === 'steer') return deliverSteer(env, orgId, actor.userId, stored)
    return { chat: stored.chat, question: stored.question, answer: stored.answer, delivered: 'queued' }
  }
  if (stored.kind === 'others') return { chat: stored.chat, question: stored.question, answer: stored.answer, delivered: 'started' }
  logTurnStarted(env, stored.turn, stored.caps, stored.fellBack)
  if (env.startTurn) {
    env.startTurn(stored.turn)
    return { chat: stored.chat, question: stored.question, answer: stored.answer, delivered: 'started' }
  }
  const ended = await finishTurn(env, { orgId, messageId: stored.answer.id, status: 'failed', errorCode: 'runner_unavailable' })
  return { chat: ended?.chat ?? stored.chat, question: stored.question, answer: ended?.message ?? stored.answer, delivered: 'started' }
}

/**
 * The chat a person asked in: `updated_at`, the title when it has none, out of the archive (AGT-5), and the answers
 * before this one read (an answer that streams has no finished_at yet, so its end can still be unread).
 */
export async function touchAsked(tx: OrgTx, chatId: string, at: Date, title?: string): Promise<void> {
  await tx.named('specs.agent_chat.touch')`
    update spec_agent_chats c set updated_at = ${at}, title = coalesce(${title ?? null}::text, c.title), archived_at = null,
      last_read_at = greatest(c.last_read_at, (
        select max(m.finished_at) from spec_agent_chat_messages m
        where m.org_id = ${tx.orgId} and m.chat_id = c.id and m.role = 'agent'))
    where c.id = ${chatId} and c.org_id = ${tx.orgId}`
}

// ── an automation's turn (AUTO-1) ─────────────────────────────────────────────

/**
 * How long an automation's turn may run: as long as a workflow skill's (`SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS`). Nobody
 * waits for its answer, and it reads far more than a question does: the first check of Detect code drift reads up to
 * thirty documents and their code. What it may cost is the run's own limit.
 */
export const automationTurnTimeoutMs = (config: Pick<SpecsAgentConfig, 'chatTimeoutMs' | 'chatWorkflowTimeoutMs'>): number => Math.max(config.chatTimeoutMs, config.chatWorkflowTimeoutMs)

/** What an automation's `agent_prompt` run asks of the project agent (automations/actions/run.ts). */
export interface AutomationTurnInput {
  projectId: string
  /** The run-as person: the chat is theirs. */
  userId: string
  automationId: string
  /** The automation's name: the chat's title. */
  automationName: string
  runId: string
  /** The first message (agent-prompt.ts `agentPromptMessage`). */
  text: string
  /** What the trigger is about (AGT-1's context: a document, work item, feedback item or knowledge file); used when the person can read it, so the agent reads it first. */
  context?: ChatContext | null
  /** The run's cost limit. */
  maxCostUsd: number
  /** CWK-7: how hard it is; the chat names the model for it, and none where that is the default. Absent: the default. */
  model?: WordedWork
}

/**
 * AUTO-1: an automation's run as a chat of its run-as person (in the run's transaction): the chat, marked as the
 * automation's, with the first message as the person's and the agent's answer `streaming`, and the answer's watchdog.
 * The kill switch `specs.agent_chat`, ACC-2's readiness and SAG-01's organisation cost of the day apply as for a person's
 * message (the same refusals); the person's chat turns of the day do not count it (the automation has its runs per day).
 * Start it with `startStoredTurn` once the transaction committed.
 */
export async function storeAutomationTurn(env: AgentChatEnv, tx: OrgTx, input: AutomationTurnInput): Promise<AgentChatTurnStart> {
  if (featureOff(env, tx.orgId, input.userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat' } })
  if (!(await findLiveProject(tx, input.projectId))) throw new ApiError('not_found')
  const ready = await refuseWhenNotReady(tx, input.projectId, env.hostedModel)
  const nowMs = env.now()
  await lockOrgAgentJobs(tx)
  await requireBudget(tx, { userId: input.userId, work: 'specs' })
  const day = await agentDayLimit(tx, env, ready.hostedModel)
  const today = await agentDayCost(tx, tx.orgId, nowMs, { withRecovery: ready.hostedModel })
  const spend = dailyCostDecision(today.spentUsd, input.maxCostUsd, day.limitUsd, nowMs, today.heldUsd)
  if (!spend.allowed) {
    refused(env, tx.orgId, 'chat_daily_cost')
    throw dayCostRefusal("The organisation's agents reached today's cost limit.", spend, day.raisable)
  }
  if (ready.hostedModel) await refusePastHostedPlanCap(env, tx, input.maxCostUsd, null)
  const context = input.context && (await readableContext(tx, readerOf(env, tx.orgId, input.userId, input.projectId, 'automation'), input.context)) ? input.context : null
  const stored = JSON.stringify(storedChatContext(context))
  const chatId = Bun.randomUUIDv7()
  const questionId = Bun.randomUUIDv7()
  const answerId = Bun.randomUUIDv7()
  const at = new Date(nowMs)
  const title = fitText(oneLine(input.automationName), AGENT_CHAT_LIMITS.titleChars)
  // on Nexgile's own model there is no other
  // TIM-2: with the words in the chat it keeps the word, so that a new model behind it comes by itself
  const word = input.model && chatWordsOn(env.flagEnabled, { orgId: tx.orgId, userId: input.userId }) ? wordForWork(input.model) : null
  const model = input.model && !word && !ready.hostedModel ? await modelOfAutomation(tx, input.projectId, input.model, env.flagEnabled('specs.model_words', { orgId: tx.orgId, userId: input.userId })) : null
  await tx.named('specs.agent_chat.insert_automation')`
    insert into spec_agent_chats (id, org_id, project_id, user_id, title, context, automation_id, automation_run_id, automation_message_id, model_connection, model_id, model_word, created_at, updated_at, last_read_at)
    values (${chatId}, ${tx.orgId}, ${input.projectId}, ${input.userId}, ${title}, ${stored}::text::jsonb,
      ${input.automationId}, ${input.runId}, ${answerId}, ${model?.connection ?? null}, ${model?.model ?? null}, ${word}, ${at}, ${at}, ${at})`
  await tx.named('specs.agent_chat.insert_question')`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, context, created_at, finished_at)
    values (${questionId}, ${tx.orgId}, ${chatId}, 'person', ${fitText(input.text.replace(/\r\n?/g, '\n'), AGENT_CHAT_LIMITS.textChars)}, 'done', ${stored}::text::jsonb, ${at}, ${at})`
  await tx.named('specs.agent_chat.insert_answer')`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, max_cost_usd, created_at)
    values (${answerId}, ${tx.orgId}, ${chatId}, 'agent', '', 'streaming', ${input.maxCostUsd}, ${at})`
  if (env.startTurn) {
    await IN_TX.enqueue(
      watchdogOf(answerId, nowMs, automationTurnTimeoutMs(env.config)),
      tx,
    )
  }
  return { orgId: tx.orgId, projectId: input.projectId, chatId, userId: input.userId, questionId, messageId: answerId, maxCostUsd: input.maxCostUsd, timeoutMs: automationTurnTimeoutMs(env.config), startedAt: nowMs }
}

/** AUTO-1.2: the next turn of an automation run's chat, once the calls that waited for a person were decided. */
export interface AutomationContinuationInput {
  chatId: string
  runId: string
  /** The run-as person (the chat's owner). */
  userId: string
  projectId: string
  /** What happened to the calls (pending-calls.ts `continuationMessage`). */
  text: string
  /** What is left of the run's cost limit. */
  maxCostUsd: number
  /** LRN-4: from here on the project's own model answers, though the run began on its quick one. */
  ownModel?: true
}

/**
 * AUTO-1.2: the run's next turn in its chat (in the watchdog's transaction): the message as the person's, the agent's
 * answer `streaming` and its watchdog; the chat's turn becomes the automation's (`automation_message_id`), so the run's
 * tools apply to it again. The same refusals as `storeAutomationTurn`, and 404 for a chat that is gone or not the run's,
 * 409 `turn_in_progress` while the person's own answer streams (the caller looks first), 422 `chat_full`. Start it with
 * `startStoredTurn` once the transaction committed.
 */
export async function storeAutomationContinuation(env: AgentChatEnv, tx: OrgTx, input: AutomationContinuationInput): Promise<AgentChatTurnStart> {
  if (featureOff(env, tx.orgId, input.userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat' } })
  if (!(await findLiveProject(tx, input.projectId))) throw new ApiError('not_found')
  const chat = await readChat(tx, input.chatId, { lock: true })
  if (!chat || chat.deletedAt || chat.automationRunId !== input.runId || chat.userId !== input.userId) throw new ApiError('not_found')
  if (chat.streaming) throw new ApiError('turn_in_progress', 'An answer of this chat is still streaming.')
  if (!chatRoomDecision(chat.messageCount)) throw new ApiError('chat_full', 'This chat is full. Start a new chat.', { details: { max: AGENT_CHAT_LIMITS.messagesPerChat } })
  const ready = await refuseWhenNotReady(tx, input.projectId, env.hostedModel)
  if (input.ownModel && (chat.modelConnection !== null || chat.modelWord !== null)) {
    await tx.named('specs.agent_chat.own_model')`update spec_agent_chats set model_connection = null, model_id = null, model_word = null where id = ${chat.id} and org_id = ${tx.orgId}`
    Object.assign(chat, { modelConnection: null, modelId: null, modelWord: null })
  }
  const hosted = await turnOnHostedModel(env, tx, chat, input.userId, ready.hostedModel)
  const nowMs = env.now()
  await lockOrgAgentJobs(tx)
  await requireBudget(tx, { userId: input.userId, work: 'specs' })
  const day = await agentDayLimit(tx, env, hosted)
  const today = await agentDayCost(tx, tx.orgId, nowMs, { withRecovery: hosted })
  const spend = dailyCostDecision(today.spentUsd, input.maxCostUsd, day.limitUsd, nowMs, today.heldUsd)
  if (!spend.allowed) {
    refused(env, tx.orgId, 'chat_daily_cost')
    throw dayCostRefusal("The organisation's agents reached today's cost limit.", spend, day.raisable)
  }
  if (hosted) await refusePastHostedPlanCap(env, tx, input.maxCostUsd, null)
  const context = chat.context && (await readableContext(tx, readerOf(env, tx.orgId, input.userId, input.projectId, 'automation'), chat.context)) ? chat.context : null
  const questionId = Bun.randomUUIDv7()
  const answerId = Bun.randomUUIDv7()
  const at = new Date(nowMs)
  await tx.named('specs.agent_chat.insert_question')`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, context, created_at, finished_at)
    values (${questionId}, ${tx.orgId}, ${chat.id}, 'person', ${fitText(input.text.replace(/\r\n?/g, '\n'), AGENT_CHAT_LIMITS.textChars)}, 'done',
      ${JSON.stringify(storedChatContext(context))}::text::jsonb, ${at}, ${at})`
  await tx.named('specs.agent_chat.insert_answer')`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, max_cost_usd, created_at)
    values (${answerId}, ${tx.orgId}, ${chat.id}, 'agent', '', 'streaming', ${input.maxCostUsd}, ${at})`
  await tx.named('specs.agent_chat.automation_turn')`
    update spec_agent_chats set automation_message_id = ${answerId}, updated_at = ${at} where id = ${chat.id} and org_id = ${tx.orgId}`
  if (env.startTurn) {
    await IN_TX.enqueue(
      watchdogOf(answerId, nowMs, automationTurnTimeoutMs(env.config)),
      tx,
    )
  }
  return { orgId: tx.orgId, projectId: input.projectId, chatId: chat.id, userId: input.userId, questionId, messageId: answerId, maxCostUsd: input.maxCostUsd, timeoutMs: automationTurnTimeoutMs(env.config), startedAt: nowMs }
}

// ── the work on a long recovery run (RPO-7.2) ────────────────────────────────

/** What recovery/work.ts asks of the project agent: to work on an area, or to look for features to put together. */
export interface RecoveryTurnInput {
  projectId: string
  /** The person the agent works as: the chat is theirs. */
  userId: string
  /** The chat of the area until now, while it is this person's; null: a new one. */
  chatId: string | null
  /** A new chat's title. */
  title: string
  /** What the chat shows as asked; the area's places and the common list are in the prompt only (recovery/prompt.ts). */
  text: string
  maxCostUsd: number
  timeoutMs: number
}

/**
 * RPO-7.2: an answer that works on a long recovery run, in the transaction that keeps its job (recovery/work.ts, which
 * checked the kill switches, the AI connection, the person's rights, the run's budget and the day's limit of long runs:
 * it counts neither as a turn of the person nor towards the day's limit of the other agent work). An area's chat takes
 * its further answers too; one that was deleted, that is full or that is not this person's gives way to a new one, and
 * null says that the person's own answer streams in it now. Start it with `startStoredTurn` once the transaction committed.
 */
export async function storeRecoveryTurn(env: AgentChatEnv, tx: OrgTx, input: RecoveryTurnInput): Promise<AgentChatTurnStart | null> {
  const nowMs = env.now()
  const at = new Date(nowMs)
  const before = input.chatId === null ? null : await readChat(tx, input.chatId, { lock: true })
  if (before && !before.deletedAt && before.streaming) return null
  const kept = before && !before.deletedAt && before.userId === input.userId && before.projectId === input.projectId && chatRoomDecision(before.messageCount) ? before : null
  const chatId = kept?.id ?? Bun.randomUUIDv7()
  if (kept) await touchAsked(tx, chatId, at)
  else
    await tx.named('specs.agent_chat.insert')`
      insert into spec_agent_chats (id, org_id, project_id, user_id, title, context, created_at, updated_at, last_read_at)
      values (${chatId}, ${tx.orgId}, ${input.projectId}, ${input.userId}, ${fitText(oneLine(input.title), AGENT_CHAT_LIMITS.titleChars)}, '{}'::jsonb, ${at}, ${at}, ${at})`
  const questionId = Bun.randomUUIDv7()
  const answerId = Bun.randomUUIDv7()
  await tx.named('specs.agent_chat.insert_question')`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, context, created_at, finished_at)
    values (${questionId}, ${tx.orgId}, ${chatId}, 'person', ${fitText(input.text, AGENT_CHAT_LIMITS.textChars)}, 'done', '{}'::jsonb, ${at}, ${at})`
  await storeAnswer(env, tx, chatId, answerId, { maxCostUsd: input.maxCostUsd, timeoutMs: input.timeoutMs, workflow: null }, nowMs)
  return { orgId: tx.orgId, projectId: input.projectId, chatId, userId: input.userId, questionId, messageId: answerId, maxCostUsd: input.maxCostUsd, timeoutMs: input.timeoutMs, startedAt: nowMs, recovery: true }
}

/** RPO-7.2: stops an answer on its runner and then ends it, so that what it used until now is known. False when it had ended. */
export async function stopAnswer(env: AgentChatEnv, orgId: string, messageId: string, end: { status: 'canceled' } | { status: 'failed'; errorCode: AgentChatErrorCode }): Promise<boolean> {
  const turn = await env.db.withOrg(
    orgId,
    async (tx) => {
      const message = await readMessage(tx, messageId)
      const chat = message?.status === 'streaming' ? await readChat(tx, message.chatId) : null
      return chat ? { orgId, chatId: chat.id, messageId, userId: chat.userId } : null
    },
    { name: 'specs.agent_chat.stop_answer' },
  )
  if (!turn) return false
  const usage = await stopRunner(env, turn)
  return (await finishTurn(env, { orgId, messageId, ...end, usage })) !== null
}

/** Hands a stored turn to the runner after its commit; without a runner the answer ends `failed` / `runner_unavailable`. */
export async function startStoredTurn(env: AgentChatEnv, turn: AgentChatTurnStart): Promise<void> {
  env.logger.info('Ask the agent turn started', { event: 'specs.agent_chat.turn_started', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, max_cost_usd: turn.maxCostUsd })
  if (env.startTurn) return env.startTurn(turn)
  await finishTurn(env, { orgId: turn.orgId, messageId: turn.messageId, status: 'failed', errorCode: 'runner_unavailable' })
}

/** Ends a streaming answer `canceled` (an automation's run was canceled) and tells the runner; false when none streamed. */
export async function cancelAnswer(env: AgentChatEnv, orgId: string, messageId: string): Promise<boolean> {
  const ended = await env.db.withOrg(
    orgId,
    async (tx) => {
      const message = await lockMessageAndChat(tx, messageId)
      return message ? finishTurnIn(env, tx, message, { status: 'canceled' }) : null
    },
    { name: 'specs.agent_chat.cancel_answer' },
  )
  if (!ended) return false
  ended.observe()
  await stopRunner(env, { orgId, chatId: ended.chat.id, messageId, userId: ended.chat.userId })
  startNext(env, ended.next)
  return true
}

// ── finish ──────────────────────────────────────────────────────────────────

/** Of how many quoted lines of a file how many are not in it, and the first of them (`AgentChatCitation`). */
export type Misquoted = NonNullable<Extract<AgentChatCitation, { kind: 'code' }>['misquoted']>

export interface FinishTurnInput {
  orgId: string
  messageId: string
  status: 'done' | 'failed' | 'canceled'
  /** The whole answer as the runner ended it; the stored text when absent. */
  text?: string
  errorCode?: AgentChatErrorCode | null
  usage?: TurnUsage | null
  toolsUnreachable?: boolean
  /** The commit the turn read, per repository (`owner/name` in lower case), for code links. */
  commits?: ReadonlyMap<string, string>
  /** What the answer's code blocks have that the files beside them do not, by the marker of the file's link. */
  quotes?: ReadonlyMap<string, Misquoted>
  /**
   * AGT-9: what becomes of the messages that waited for this answer: the oldest starts its turn in this transaction
   * (`start`, the default); a PLT-02 job starts it soon on an instance that runs jobs (`later`: this one shuts down);
   * they stay (`keep`: the chat is being deleted).
   */
  queue?: 'start' | 'later' | 'keep'
  /** TIM-1: the part of a longer answer that ended: one that is over already changes nothing. */
  part?: number
  /** TIM-1: the part was asked to end because its time was over. */
  partOver?: boolean
  /** TIM-1: why a longer answer ends now, whatever is left. */
  workEnds?: AgentWorkEnd
}

export interface FinishedTurn {
  chat: AgentChatRow
  message: AgentChatMessageRow
  /**
   * AGT-9: the turn of the message that waited for this answer, stored in the same transaction; hand it to the runner
   * with `startNext` once that committed, after the runner was told to stop this answer's turn (if it was). TIM-1: or the next part of this answer.
   */
  next: QueuedStart | null
  /** TIM-1: the answer streams on: only a part of it ended. */
  goesOn?: true
  /** The metrics and the log line; call once the transaction committed. */
  observe: () => void
}

/** The outcome label of `specs_agent_chat_turns_total`. */
export function turnOutcome(status: FinishTurnInput['status'], errorCode: AgentChatErrorCode | null | undefined): 'done' | 'failed' | 'canceled' | 'cost_limit' | 'timeout' {
  if (status === 'done' || status === 'canceled') return status
  if (errorCode === 'cost_limit' || errorCode === 'timeout') return errorCode
  return 'failed'
}

/** Whether a turn reached a model (and so counts in PLT-11's `specs.agent_chat_turns`). */
const ranOnRunner = (status: FinishTurnInput['status'], errorCode: AgentChatErrorCode | null | undefined, costUsd: number | null) =>
  status === 'done' || costUsd !== null || errorCode === 'cost_limit' || errorCode === 'timeout' || errorCode === 'turn_failed' || errorCode === 'context_full' || errorCode === 'mistakes'

/**
 * The proposals of an answer's block as stored: suggestions only on documents the person can read (with its title),
 * changes whose text fits the schema, work items with their spec when it is one of the chat's project; `p1`, `p2`, …
 * in order, after the ones `before` that the turn's tools made (AGT-2.2), all of them at most `proposalsPerMessage`.
 */
export async function checkedProposals(tx: OrgTx, chat: Pick<AgentChatRow, 'userId' | 'projectId'>, raw: readonly AgentChatRawProposal[], before: readonly AgentChatProposal[] = []): Promise<AgentChatProposal[]> {
  const out: AgentChatProposal[] = []
  for (const p of raw) {
    if (before.length + out.length >= AGENT_CHAT_LIMITS.proposalsPerMessage) break
    const id = `p${nextProposalNumber([...before, ...out])}`
    const summary = fitText(p.summary, 300)
    if (p.kind === 'suggestion') {
      if ((await documentAccess(tx, { userId: chat.userId }, p.documentId)) === 'none') continue
      const rows = await tx.named('specs.agent_chat.proposal_document')<{ title: string; name: string | null; isTwin: boolean }>`
        select d.title, d.name, ${isTwin(tx)} as "isTwin" from spec_documents d where d.id = ${p.documentId} and d.org_id = ${tx.orgId} and d.deleted_at is null`
      const changes = p.changes.filter((c) => c.find.length <= 4000 && c.replace.length <= 65_536).slice(0, AGENT_CHAT_LIMITS.changesPerProposal)
      if (!rows[0] || changes.length === 0) continue
      out.push({ id, kind: 'suggestion', documentId: p.documentId, documentTitle: documentLabel(rows[0], 300), summary, changes, applied: null })
    } else {
      let specId: string | null = null
      if (p.specId) {
        const specs = await tx.named('specs.agent_chat.proposal_spec')<{ id: string }>`
          select id from specs where id = ${p.specId} and org_id = ${tx.orgId} and project_id = ${chat.projectId} and deleted_at is null`
        specId = specs[0]?.id ?? null
      }
      const items = p.items.slice(0, AGENT_CHAT_LIMITS.workItemsPerProposal).map((i) => ({
        title: fitText(i.title, WORK_ITEM_LIMITS.titleChars),
        ...(i.purpose ? { purpose: fitText(i.purpose, AGENT_CHAT_LIMITS.workItemPurposeChars) } : {}),
        ...(i.type ? { type: i.type } : {}),
      }))
      if (items.length === 0) continue
      out.push({ id, kind: 'work_items', summary, specId, items, applied: null })
    }
  }
  return out
}

/**
 * LIV-6: how the answer ends that writes a summary: what it proposes goes, without a word it failed (the chat then says that it
 * begins without one), it is no longer than a summary may be, and that it had no tools is nothing to tell.
 */
function endOfSummary(ended: Omit<FinishTurnInput, 'orgId' | 'messageId'>, soFar: string): Omit<FinishTurnInput, 'orgId' | 'messageId'> {
  const whole = extractAgentChatProposals((ended.text ?? soFar).replace(/\r\n?/g, '\n')).text.trim()
  // cut at the end of a line, so that no half of a link stays
  const text = whole.length > AGENT_CHAT_LIMITS.summaryChars ? fitText(whole, AGENT_CHAT_LIMITS.summaryChars).replace(/\n[^\n]*$/, '') : whole
  return { ...ended, text, toolsUnreachable: false, ...(ended.status === 'done' && text === '' ? { status: 'failed', errorCode: 'turn_failed' } : {}) }
}

/** `finishTurn` in the caller's transaction, for an answer the caller locked. Null when it is final already. */
export async function finishTurnIn(env: AgentChatEnv, tx: OrgTx, message: AgentChatMessageRow, ended: Omit<FinishTurnInput, 'orgId' | 'messageId'>): Promise<FinishedTurn | null> {
  if (message.role !== 'agent' || message.status !== 'streaming') return null
  // TIM-1: the server that held a part before this one comes too late
  if (message.work && ended.part !== undefined && ended.part !== message.work.part) return null
  let input = message.isSummary ? endOfSummary(ended, message.text) : ended
  const chat = await readChat(tx, message.chatId)
  if (!chat) return null
  let work: StoredWork | null = message.work
  if (isAtWork(work)) {
    const goes = await goOnIn(env, tx, chat, message, work, input)
    if (goes.on) return partEnded(env, await answerNow(tx, chat.id, message.id), work.part, input, goes.next)
    input = goes.input
    const { waitsUntil: _waits, takesOver: _takes, commits: _commits, ...stays } = goes.work
    work = { ...stays, endedWhy: goes.ended, needsUsd: goes.needsUsd }
  }
  let text = (input.text ?? message.text).replace(/\r\n?/g, '\n')
  let raw: AgentChatRawProposal[] = []
  // RPO-7.2: an area's answer proposes with its tools only
  const recovery = await recoveryTurnOf(tx, message.id)
  if (input.status === 'done' && !recovery) {
    const found = extractAgentChatProposals(text)
    text = found.text
    raw = found.proposals
  }
  // a link as a document writes it (`#[[file:…]]`) is a citation in an answer: its inner part would read as an attachment
  text = codeReferencesAsCitations(guidesAsLinks(text))
  text = await withLinksThatOpen(tx, chat.projectId, text)
  const resolved = await resolveCitations(tx, { userId: chat.userId, projectId: chat.projectId, chatId: chat.id, messageId: message.id }, parseAgentChatCitations(text), input.commits ? { commits: input.commits } : {})
  text = fitText(withoutProposalIds(removeAgentChatMarkers(text, resolved.dropped)), message.isSummary ? AGENT_CHAT_LIMITS.summaryChars : AGENT_CHAT_LIMITS.textChars)
  const citations = resolved.citations
    .filter((c) => text.includes(c.marker))
    .map((c) => {
      const misquoted = c.kind === 'code' ? input.quotes?.get(c.marker) : undefined
      return misquoted ? { ...c, misquoted } : c
    })
  // AGT-2.2: the proposals the turn's tools added stay first, also of an answer that did not finish: each was checked
  // and whole when it was made, as the suggestions it left in the documents are
  const proposals = [...message.proposals, ...(await checkedProposals(tx, chat, raw, message.proposals))]
  // a canceled answer has no code, except the kill switch's `feature_disabled`
  const errorCode = input.status === 'failed' ? (input.errorCode ?? 'turn_failed') : input.status === 'canceled' && input.errorCode === 'feature_disabled' ? 'feature_disabled' : null
  // RPO-5.1: with the repositories an earlier question opened and this answer read too; RPO-10: and such a release it cites
  const releasesCited = await citedReleases(tx, chat.id, message.codeRead, citations, input.commits)
  const finalRead = releasesCited && (await finalCodeRead(tx, message.id, releasesCited, input.commits))
  const codeRead = finalRead ? JSON.stringify(finalRead) : null
  // TRC-8: the chapters it read of each long file, and those it did not
  const knowledgeRead = outlinesOn(tx.orgId) ? await tx.readFilesAs({ userId: chat.userId }, () => readsOf(tx, { messageId: message.id })) : []
  await forgetReader(tx, { messageId: message.id })
  const at = new Date(env.now())
  // nobody could say what the answer used: what it cost when its runner said it last
  const u: TurnUsage | null = input.usage ?? (message.costUsd === null ? null : { costUsd: message.costUsd })
  const costUsd = u ? roundUsd(Math.max(0, u.costUsd)) : null
  const model = u?.model ? fitText(oneLine(u.model), 100) : null
  const toolCalls = u?.toolCalls != null ? Math.max(0, Math.round(u.toolCalls)) : null
  const toolsUnreachable = input.toolsUnreachable ?? message.toolsUnreachable
  // LIV-1: a step that still goes on ends with the answer
  const stepsEnded = await endSteps(tx, message, { state: input.status === 'done' ? 'done' : 'stopped', at, ...(input.commits ? { commits: input.commits } : {}) })
  // LIV-3: and so does a helper
  const helpersEnded = await endHelpers(tx, { id: message.id, seq: message.seq + stepsEnded }, at)
  // NXT-2: what several models were asked ends with the answer, and their work stops
  if (message.several) await endWithAnswer(tx, message.id, input.status, at)
  const [finished] = await tx.named('specs.agent_chat.finish')<{ seq: number }>`
    update spec_agent_chat_messages set
      status = ${input.status}, text = ${text}, error_code = ${errorCode}, seq = seq + ${stepsEnded + helpersEnded + 1},
      steps_seq = case when ${stepsEnded > 0} then seq + ${stepsEnded} else steps_seq end,
      helpers_seq = case when ${helpersEnded > 0} then seq + ${stepsEnded + helpersEnded} else helpers_seq end,
      citations = ${JSON.stringify(citations)}::text::jsonb, proposals = ${JSON.stringify(proposals)}::text::jsonb,
      questions = case when ${input.status}::text = 'done' then questions end, taken = case when ${input.status}::text = 'done' then taken end, code_read = ${codeRead}::text::jsonb,
      knowledge_read = ${knowledgeRead.length > 0 ? JSON.stringify(knowledgeRead) : null}::text::jsonb,
      cost_usd = ${costUsd}::numeric, model = ${model}, tool_calls = ${toolCalls}::int, tools_unreachable = ${toolsUnreachable}, finished_at = ${at},
      work = ${work ? JSON.stringify(work) : null}::text::jsonb, work_beat_at = null
    where id = ${message.id} and org_id = ${tx.orgId} returning seq`
  if (finished) await notifyAnswer(tx, chat.id, message.id, finished.seq)
  // TIM-4: its workspace is free for the next one
  await leaveLine(tx, chatSubject(message.id), at)
  await tx.named('specs.agent_chat.touch_finished')`update spec_agent_chats set updated_at = ${at} where id = ${chat.id} and org_id = ${tx.orgId}`
  // RVW-2: a review that went to its end
  if (input.status === 'done' && !recovery) await noteReview(tx, { audit: env.audit }, { chatId: chat.id, messageId: message.id, projectId: chat.projectId, userId: chat.userId, byAutomation: chat.automationRunId !== null, at })
  // TIM-1: whoever closed the page is told that the work is over
  if (work && !recovery) await tellWorkEnded(tx, chat, message, work.endedWhy, at)
  // AUTO-1: an automation's turn ended: its run ends with it now, not at the run's next 30-second look
  if (chat.automationRunId && chat.automationMessageId === message.id) await enqueueRunEndCheck(tx, chat.automationRunId, message.id)
  // RPO-7.2: the long run this answer worked on goes on now
  if (recovery) await recoveryAnswerEnded(tx, recovery, message.id, input.commits)
  // DPH-5: a second agent looks whether the pages that it wrote are complete
  if (input.status !== 'canceled' && fullDepth(env, tx.orgId, chat.userId) && proposals.some((p) => p.kind === 'document')) await answerWrote(tx, message.id)
  const durationMs = Math.max(0, at.getTime() - message.createdAt.getTime())
  await env.audit.record(
    {
      action: 'specs.agent_chat.turn_finished',
      orgId: tx.orgId,
      actor: { type: 'user', id: chat.userId },
      target: { type: 'spec_agent_chat', id: chat.id },
      outcome: 'success',
      details: {
        project_id: chat.projectId,
        chat_id: chat.id,
        message_id: message.id,
        status: input.status,
        ...(errorCode ? { error_code: errorCode } : {}),
        ...(costUsd !== null ? { cost_usd: costUsd } : {}),
        ...(toolCalls !== null ? { tool_calls: toolCalls } : {}),
        tools_unreachable: toolsUnreachable,
        citation_count: citations.length,
        proposal_count: proposals.length,
        question_count: input.status === 'done' ? (message.questions?.length ?? 0) : 0,
        duration_ms: durationMs,
        ...(work ? { parts: work.part, work_ended: work.endedWhy } : {}),
      },
    },
    tx,
  )
  if (env.usage && ranOnRunner(input.status, errorCode, costUsd)) {
    await env.usage.record(tx, {
      meter: 'specs.agent_chat_turns',
      quantity: 1,
      occurredAt: at,
      userId: chat.userId,
      dimensions: { projectId: chat.projectId },
      source: 'specs-agent',
      idempotencyKey: `agent-chat-turn:${message.id}`,
    })
  }
  // AGT-9: the oldest message that waited for this answer starts its own turn now (or is refused), unless the chat goes
  const queue = input.queue ?? 'start'
  const next = queue === 'start' ? await startQueuedIn(env, tx, chat.id) : null
  if (queue === 'later') await enqueueQueueStart(tx, chat.id, at.getTime())
  const row = await readMessage(tx, message.id)
  const after = await readChat(tx, chat.id)
  if (!row || !after) throw new Error('spec_agent_chat_messages: the finished answer is gone')
  const outcome = turnOutcome(input.status, errorCode)
  return {
    chat: after,
    message: row,
    next,
    observe: () => {
      env.metrics.turns.inc({ outcome })
      if (work) env.metrics.writing?.inc({ outcome: writingOutcome(row, input.status) })
      env.metrics.turnSeconds.observe({}, durationMs / 1000)
      if (costUsd !== null) env.metrics.cost.observe({}, costUsd)
      env.logger.info('Ask the agent turn finished', {
        event: 'specs.agent_chat.turn_finished',
        org_id: tx.orgId,
        chat_id: chat.id,
        message_id: message.id,
        status: input.status,
        error_code: errorCode,
        duration_ms: durationMs,
        cost_usd: costUsd,
        tool_calls: toolCalls,
        tools_unreachable: toolsUnreachable,
        ...(work ? { parts: work.part, work_ended: work.endedWhy } : {}),
      })
      if (toolsUnreachable) env.metrics.toolsUnreachable.inc()
      if (toolsUnreachable) env.logger.warn('Ask the agent answered without the Specs tools', { event: 'specs.agent_chat.tools_unreachable', org_id: tx.orgId, chat_id: chat.id, message_id: message.id })
    },
  }
}

/** TIM-1: a part of a longer answer ended, and the answer goes on. */
function partEnded(env: AgentChatEnv, now: { chat: AgentChatRow; message: AgentChatMessageRow }, part: number, input: Pick<FinishTurnInput, 'status' | 'errorCode'>, next: QueuedStart | null): FinishedTurn {
  return {
    ...now,
    next,
    goesOn: true,
    observe: () =>
      env.logger.info('Ask the agent: a part of a longer answer ended, and the answer goes on', {
        event: 'specs.agent_chat.part_ended',
        org_id: now.message.orgId,
        chat_id: now.chat.id,
        message_id: now.message.id,
        part,
        status: input.status,
        error_code: input.errorCode ?? null,
        cost_usd: now.message.costUsd,
        waits: next === null,
      }),
  }
}

/** What came of a request to write: `written`, `asked` (it ended with questions to the person), `stopped` (the person did), or `nothing`. */
export function writingOutcome(answer: Pick<AgentChatMessageRow, 'proposals' | 'questions' | 'taken' | 'pages' | 'writes'>, status: FinishTurnInput['status']): 'written' | 'asked' | 'stopped' | 'nothing' {
  if (answer.proposals.length > 0 || answer.writes > 0 || answer.pages.some((p) => p.written.length > 0)) return 'written'
  return asksPerson(answer) ? 'asked' : status === 'canceled' ? 'stopped' : 'nothing'
}

/** AGT-9: hands the turn of a message that waited to the runner, once its transaction committed (never throws). */
export function startNext(env: AgentChatEnv, next: QueuedStart | null): void {
  if (!next) return
  logTurnStarted(env, next.turn, next.caps, next.fellBack)
  if (env.startTurn) return env.startTurn(next.turn)
  void finishTurn(env, { orgId: next.turn.orgId, messageId: next.turn.messageId, status: 'failed', errorCode: 'runner_unavailable' }).catch((err: unknown) => {
    env.logger.error('Ask the agent: a waiting message could not end its answer', { event: 'specs.agent_chat.turn_error', org_id: next.turn.orgId, chat_id: next.turn.chatId, message_id: next.turn.messageId, error: err instanceof Error ? err.name : 'error' })
  })
}

/**
 * Gives a streaming answer its final status (its own transaction). Null when it is final already or gone. AGT-9: when
 * the transaction that also starts the next waiting message fails, the answer ends without it and a job starts it.
 */
export async function finishTurn(env: AgentChatEnv, input: FinishTurnInput): Promise<{ chat: AgentChatRow; message: AgentChatMessageRow } | null> {
  const run = (queue: FinishTurnInput['queue']) =>
    env.db.withOrg(
      input.orgId,
      async (tx) => {
        const message = await lockMessageAndChat(tx, input.messageId)
        return message ? finishTurnIn(env, tx, message, { ...input, queue }) : null
      },
      { name: 'specs.agent_chat.finish' },
    )
  let done: FinishedTurn | null
  try {
    done = await run(input.queue)
  } catch (err) {
    if (input.queue === 'later' || input.queue === 'keep') throw err
    env.logger.error('Ask the agent: the answer ends without starting the waiting message (a job starts it)', { event: 'specs.agent_chat.queue_start_failed', org_id: input.orgId, message_id: input.messageId, error: err instanceof Error ? err.name : 'error' })
    done = await run('later')
  }
  if (!done) return null
  done.observe()
  startNext(env, done.next)
  return { chat: done.chat, message: done.message }
}

// ── cancel and delete ───────────────────────────────────────────────────────

/** The owner stops the chat's streaming answer (`canceled`, the text so far kept). `canceled` is false when none streamed. */
export async function cancelTurn(env: AgentChatEnv, orgId: string, actor: ChatActor, chatId: string): Promise<{ canceled: boolean; message: AgentChatMessageRow | null }> {
  const ended = await env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, actor.userId, { lock: true })
      const streaming = await streamingMessage(tx, chat.id, { lock: true })
      return streaming ? finishTurnIn(env, tx, streaming, { status: 'canceled' }) : null
    },
    { userId: actor.userId, name: 'specs.agent_chat.cancel' },
  )
  if (!ended) return { canceled: false, message: null }
  ended.observe()
  await stopRunner(env, { orgId, chatId, messageId: ended.message.id, userId: actor.userId })
  // AGT-9: a message that waited for the answer starts once the runner was told to stop it
  startNext(env, ended.next)
  return { canceled: true, message: ended.message }
}

/** The owner deletes a chat: a streaming answer ends `canceled`, the chat gets `deleted_at` (purged after 24 hours). */
export async function deleteChat(env: AgentChatEnv, orgId: string, actor: ChatActor, chatId: string): Promise<void> {
  const out = await env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, actor.userId, { lock: true })
      const streaming = await streamingMessage(tx, chat.id, { lock: true })
      // AGT-9: what waited for the answer goes with the chat
      const ended = streaming ? await finishTurnIn(env, tx, streaming, { status: 'canceled', queue: 'keep' }) : null
      await tx.named('specs.agent_chat.delete')`update spec_agent_chats set deleted_at = ${new Date(env.now())} where id = ${chat.id} and org_id = ${orgId}`
      // AGT-4.2: the chat's files go now (the rows go with the chat, in the purge)
      if (env.knowledge) await deleteChatFiles(tx, env.knowledge.objects, chat.id)
      await env.audit.record(
        {
          action: 'specs.agent_chat.deleted',
          orgId,
          actor: { type: 'user', id: actor.userId },
          target: { type: 'spec_agent_chat', id: chat.id },
          outcome: 'success',
          details: { project_id: chat.projectId, chat_id: chat.id, message_count: chat.messageCount },
          ...metaOf(actor.meta),
        },
        tx,
      )
      return ended
    },
    { userId: actor.userId, name: 'specs.agent_chat.delete' },
  )
  if (out) {
    out.observe()
    await stopRunner(env, { orgId, chatId, messageId: out.message.id, userId: actor.userId })
  }
}

async function stopRunner(env: AgentChatEnv, turn: { orgId: string; chatId: string; messageId: string; userId: string }): Promise<TurnUsage | null> {
  try {
    return (await env.stopTurn?.(turn)) ?? null
  } catch (err) {
    env.logger.info('Ask the agent: the runner was not told to stop', { event: 'specs.agent_chat.cancel_unsent', org_id: turn.orgId, chat_id: turn.chatId, reason: (err as { reason?: string }).reason ?? 'error' })
  }
  return null
}

export const metaOf = (meta: SpecsRequestMeta | undefined) => (meta ? { requestId: meta.requestId ?? null, ip: meta.ip ?? null, userAgent: meta.userAgent ?? null } : {})

// ── apply ───────────────────────────────────────────────────────────────────

export interface ApplyInput {
  orgId: string
  chatId: string
  messageId: string
  proposalId: string
  /** AGT-2.2: the person confirmed a `move` or `delete` in the dialog naming the item. */
  confirm?: boolean
  /** TRC-9: the mark of the restricted sources that the person was told of (Send anyway). */
  acceptRestricted?: string | undefined
  /** TRC-9: Leave out: the card is not carried out, and the chat's agent does not get the files any more. */
  leaveOutRestricted?: boolean | undefined
  /** HLP-2: the card of a new change as the person changed it before they agreed. */
  change?: ApplyAgentChatProposalBody['change']
  /** BIG-2: the page as the person changed it while they read it. */
  text?: string | undefined
  /** BIG-3: the actor is not the person of the chat; the page was sent to them (page-sends/). */
  isSent?: boolean
  actor: ChatActor
  /** SPC-10's context of the request (work items). */
  workItems: WorkItemsContext
  /** SPC-01's context of the request (AGT-2.2: specs and project documents made, renamed or deleted). */
  specs: SpecsContext
  /** TST-1's context of the request (TST-2: the Draft test cases Create drafts makes); without it, 503 `unavailable`. */
  tests?: TestsEnv
  /** BIG-3: the page is one of many that were taken over with one press (page-takes/). */
  together?: Together
}

/** What a press on many pages does with each of them, in the transaction of the page. */
export interface Together {
  /** With the answer held, before anything is made. What it throws leaves the page as it was. */
  before(tx: OrgTx, page: { chat: AgentChatRow; message: AgentChatMessageRow; proposal: DocumentProposal }): Promise<void>
  made(tx: OrgTx, page: { proposal: DocumentProposal; created: NonNullable<AgentChatApplied['created']> }): Promise<void>
  /** The page is there. The search, the rules and the counts still have to hear of it: `hear` tells them, while the next page is made. */
  after(hear: () => Promise<boolean>): void
}

export interface Applied {
  message: AgentChatMessageRow
  proposal: AgentChatProposal
}

/** The proposal of an answer of the caller's chat, or a page that was sent to them, with the answer locked; 404 for anything else. */
async function lockedProposal(tx: OrgTx, input: ApplyInput): Promise<{ chat: AgentChatRow; message: AgentChatMessageRow; proposal: AgentChatProposal }> {
  const chat = input.isSent ? await chatOfSent(tx, input, input.actor.userId) : await ownChat(tx, input.chatId, input.actor.userId)
  const message = await readMessage(tx, input.messageId, { lock: true })
  if (!message || message.chatId !== chat.id || message.role !== 'agent') throw new ApiError('not_found')
  const proposal = message.proposals.find((p) => p.id === input.proposalId)
  if (!proposal) throw new ApiError('not_found', 'This answer has no such proposal.')
  // AGT-2.2: the tools' proposals are on the answer while it streams; they are applied once it ended
  if (message.status === 'streaming') throw new ApiError('turn_in_progress', 'Wait for the answer to finish before you apply its proposals.')
  return { chat, message, proposal }
}

/** `undo`: what Take back needs (take-back.ts); without it the card cannot be taken back. A card that is applied again says nothing any more of the time before. */
async function setApplied(tx: OrgTx, message: AgentChatMessageRow, proposalId: string, applied: AgentChatApplied | null, undo?: CardUndo): Promise<AgentChatMessageRow> {
  const proposals = message.proposals.map((p) => {
    if (p.id !== proposalId) return p
    const { undo: _undo, takenBack: _takenBack, ...card } = p as AgentChatProposal & WithUndo & { takenBack?: unknown }
    if (!applied || !undo) return { ...card, applied } as AgentChatProposal
    return { ...card, applied: { ...applied, backUntil: new Date(Date.parse(undo.doneAt) + AGENT_CHAT_TAKE_BACK_MS).toISOString() }, undo } as AgentChatProposal & WithUndo
  })
  return storeProposals(tx, message, proposals)
}

async function storeProposals(tx: OrgTx, message: AgentChatMessageRow, proposals: AgentChatProposal[]): Promise<AgentChatMessageRow> {
  await tx.named('specs.agent_chat.proposal_applied')`
    update spec_agent_chat_messages set proposals = ${JSON.stringify(proposals)}::text::jsonb where id = ${message.id} and org_id = ${tx.orgId}`
  const row = await readMessage(tx, message.id)
  if (!row) throw new Error('spec_agent_chat_messages: the answer is gone')
  return row
}

/** What an applied proposal is about, for its audit row (AGT-2.2): the item renamed, moved or deleted, or the document made. */
function auditTargetOf(proposal: AgentChatProposal, applied: AgentChatApplied | null): { target_type?: AgentChatTargetType | AgentChatDocumentType; target_id?: string } {
  if (proposal.kind === 'rename' || proposal.kind === 'move' || proposal.kind === 'delete') return { target_type: proposal.target.type, target_id: proposal.target.id }
  if (proposal.kind === 'document' && applied?.created) return { target_type: applied.created.type, target_id: applied.created.id }
  if (proposal.kind === 'contract') return { target_type: 'spec', target_id: proposal.spec.id }
  if (proposal.kind === 'test_cases' && proposal.specId) return { target_type: 'spec', target_id: proposal.specId }
  if (proposal.kind === 'test_cases' && proposal.feature) return { target_type: 'feature', target_id: proposal.feature.id }
  return {}
}

type CardAction = 'specs.agent_chat.proposal_applied' | 'specs.agent_chat.proposal_taken_back'

async function auditApplied(env: AgentChatEnv, tx: OrgTx, input: Pick<ApplyInput, 'orgId' | 'messageId' | 'actor'>, chat: AgentChatRow, proposal: AgentChatProposal, count: number, skipped: number, applied: AgentChatApplied | null = null, action: CardAction = 'specs.agent_chat.proposal_applied'): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: { type: 'user', id: input.actor.userId },
      target: { type: 'spec_agent_chat', id: chat.id },
      outcome: 'success',
      details: {
        project_id: chat.projectId,
        chat_id: chat.id,
        message_id: input.messageId,
        proposal_id: proposal.id,
        kind: proposal.kind,
        ...(proposal.kind === 'suggestion' ? { document_id: proposal.documentId } : {}),
        ...auditTargetOf(proposal, applied),
        count,
        skipped_count: skipped,
      },
      ...metaOf(input.actor.meta),
    },
    tx,
  )
}

/** The services a proposal is applied through, with the request's contexts. */
function servicesOf(env: AgentChatEnv, input: ApplyInput): ProposalServices {
  return {
    checkSpecs: env.checkSpecs,
    specs: input.specs,
    workItems: input.workItems,
    suggestions: env.suggestions,
    ...(env.comments ? { comments: env.comments } : {}),
    foldersEnabled: (ctx) => env.flagEnabled(FOLDERS_FLAG, ctx),
    summariesEnabled: (ctx) => env.flagEnabled(SUMMARIES_FLAG, ctx),
    templateOn: (ctx, template) => env.flagEnabled(STARTER_FLAGS[template], ctx),
    fullDepth: (ctx) => fullDepth(env, ctx.orgId, ctx.userId),
    ...(env.knowledge ? { knowledge: { ...env.knowledge, enabled: (ctx) => env.flagEnabled('specs.knowledge', ctx), foldersEnabled: (ctx) => env.flagEnabled('specs.knowledge_folders', ctx), documentsEnabled: (ctx) => env.flagEnabled('specs.knowledge_documents', ctx) } } : {}),
  }
}

/** The agent of a chat, for the person who applies what it proposed. */
const suggesterOf = (input: Pick<ApplyInput, 'actor' | 'messageId'>, chatId: string): SuggestionActor => ({
  userId: input.actor.userId,
  source: 'agent',
  sourceRef: `agent-chat:${chatId}`,
  sourceDetails: { agentChatId: chatId, agentChatMessageId: input.messageId },
  ...(input.actor.meta ? { meta: input.actor.meta } : {}),
})

/** The sources of a proposed document that are turned on for this person and that they can open (TRC-1). */
const sourcesOfCard = (tx: OrgTx, env: AgentChatEnv, userId: string, projectId: string, proposal: DocumentProposal) => proposalSources(tx, userId, projectId, proposal, sourceInUse(env, { orgId: tx.orgId, userId }))

/** The switches that decide which sources of a card count. */
export function sourceInUse(env: Pick<AgentChatEnv, 'flagEnabled'>, who: { orgId: string; userId: string }): SourceInUse {
  if (!env.flagEnabled('specs.requirement_sources', who)) return () => false
  return (s) => env.flagEnabled('code' in s ? 'specs.rule_evidence' : 'concluded' in s ? 'specs.rule_certainty' : 'specs.knowledge', who)
}

/** What the first transaction of an apply left to do after its commit. */
type Rest =
  | { kind: 'done'; message: AgentChatMessageRow; renamed?: RenamedPage[] }
  | { kind: 'page'; message: AgentChatMessageRow; proposal: DocumentProposal; made: DocumentMaterialized }
  | { kind: 'suggestion'; chat: AgentChatRow; proposal: Extract<AgentChatProposal, { kind: 'suggestion' }> }
  | { kind: 'sections'; chat: AgentChatRow; proposal: DocumentProposal; created: NonNullable<AgentChatApplied['created']> }
  | { kind: 'note'; chat: AgentChatRow; proposal: DocumentProposal }
  | { kind: 'comment'; chat: AgentChatRow; proposal: TargetProposal }
  | { kind: 'contract'; chat: AgentChatRow; proposal: ContractProposal; reworded: string[] }

/**
 * Applies one proposal of an answer, as its owner: work items in one transaction with the mark (all or none); a
 * suggestion is marked first (so a second press waits on the lock and gets 409 `proposal_applied`), then each change
 * becomes an SPC-04 suggestion in its own server change, and the mark records what was made. A change whose text is
 * not in the document once (anchor not found or ambiguous) is skipped; when no change could be placed, the mark is
 * taken back and the refusal of the first change answers.
 *
 * AGT-2.2: a `move` or `delete` needs `confirm: true` (409 `confirmation_required`, nothing changed). A rename, move or
 * delete of a spec, project document or work item happens in the transaction of the mark. A new spec or project
 * document is made in that transaction too (its mark names it, so a second press never makes a second one), then its
 * sections become suggestions, and the mark records them. A knowledge note and a comment's deletion go through their
 * own services after the mark, which is taken back when they refuse; so does an API contract (DSI-1), whose text may be
 * read from a repository first.
 *
 * TRC-9: a card whose answer had words of a restricted file asks first (restricted/cards.ts); what is made of it then carries the mark.
 */
export async function applyProposal(env: AgentChatEnv, input: ApplyInput): Promise<Applied> {
  if (!env.flagEnabled(RESTRICTED_FLAG, { orgId: input.orgId, userId: input.actor.userId })) return applyChecked(env, input)
  const asked = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      const { chat, message, proposal } = await lockedProposal(tx, input)
      // one that was applied already says so itself
      if (proposal.applied) return { files: [], stays: null }
      const { files, leftOut } = await askAboutCard(tx, env, input.actor, { chatId: chat.id, projectId: chat.projectId, message, proposal }, { accept: input.acceptRestricted, leaveOut: input.leaveOutRestricted })
      return { files, stays: leftOut ? { message, proposal } : null }
    },
    { userId: input.actor.userId, name: 'specs.agent_chat.apply_asks' },
  )
  return asked.stays ?? withRestricted(asked.files, () => applyChecked(env, input))
}

async function applyChecked(env: AgentChatEnv, input: ApplyInput): Promise<Applied> {
  const person: SpecsActor = { userId: input.actor.userId, source: 'person' }
  const changer: SpecsChangeActor = { ...person, ...(input.actor.meta ? { meta: input.actor.meta } : {}) }
  const services = servicesOf(env, input)
  const rest: Rest = await env.db.withOrg(
    input.orgId,
    async (tx): Promise<Rest> => {
      const locked = await lockedProposal(tx, input)
      const { chat } = locked
      if (locked.proposal.applied) throw new ApiError('proposal_applied', 'This proposal was applied already.', { details: { applied: locked.proposal.applied } })
      if (input.change && locked.proposal.kind !== 'document') throw notChangeable()
      const hasPage = isWrittenPage(env, { orgId: tx.orgId, userId: person.userId }, locked.proposal)
      if (input.together && !hasPage) throw new ApiError('feature_disabled', undefined, { details: { flag: FULL_DEPTH_FLAG } })
      if (input.text !== undefined && !hasPage) throw new ApiError('validation_failed', 'body.text: only the text of a new page can be changed before it is made.')
      const proposal = input.change && locked.proposal.kind === 'document' ? agreedChange(locked.proposal as DocumentProposal, input.change) : locked.proposal
      // the answer keeps the card as the person agreed to it
      const message = proposal === locked.proposal ? locked.message : { ...locked.message, proposals: locked.message.proposals.map((p) => (p.id === proposal.id ? proposal : p)) }
      if (AGENT_CHAT_CONFIRMED_KINDS.includes(proposal.kind) && input.confirm !== true) {
        const target = 'target' in proposal ? proposal.target : null
        throw new ApiError('confirmation_required', `Confirm the ${proposal.kind} first: the person is asked in a dialog naming the item.`, { details: { kind: proposal.kind, target } })
      }
      const at = new Date(env.now()).toISOString()
      switch (proposal.kind) {
        case 'work_items': {
          await env.checkSpecs(tx, person, 'workItem.write', { projectId: chat.projectId })
          // WI-1: items extracted from a document are linked to it, and one whose title an item linked to it has by
          // now (made from another tab or chat since the proposal) is left out and named
          let linked: Map<string, string> | null = null
          // DPH-7: the feature whose page, or whose design, they come from
          let featureId: string | null = null
          if (proposal.source) {
            const found = await extractSourceOf(tx, person.userId, chat.projectId, proposal.source.documentId)
            if (typeof found === 'string') {
              throw new ApiError('not_found', 'The document these work items come from was deleted, or you cannot open it any more.', { details: { documentId: proposal.source.documentId } })
            }
            await lockExtraction(tx, found.id)
            linked = await linkedTitles(tx, chat.projectId, found.id)
            if (!proposal.specId && (fullDepth(env, tx.orgId, person.userId) || proposal.items.some((item) => item.criteria?.length))) featureId = found.featureId
          }
          // GRN-1.3: the proposal's phase by its name (one renamed or deleted since is looked up by the name again), or a
          // new phase of that name, made with the first item Create makes (none made: no phase either)
          let phaseId: string | null = null
          let madePhase: CardUndo['phase']
          const phaseOfItems = async (): Promise<string | null> => {
            if (!proposal.phase || phaseId) return phaseId
            const there = await phaseNamed(tx, chat.projectId, proposal.phase.name)
            if (!there) {
              const { id, name } = await createPhase(tx, input.workItems, changer, chat.projectId, { name: proposal.phase.name })
              madePhase = { id, name }
            }
            phaseId = (there ?? madePhase)?.id ?? null
            return phaseId
          }
          // JSY-1.2: a ticket copied from Jira that got its work item meanwhile is left out and named, too
          const urls = proposal.items.flatMap((item) => (item.link ? [item.link.url] : []))
          if (urls.length > 0) await lockImport(tx, chat.projectId)
          const tickets = await ticketsAt(tx, chat.projectId, urls)
          // what an earlier card of this chat made: the same item proposed again is not made twice
          const fromChat = await chatTitles(tx, chat.projectId, chat.id, proposal.specId ?? null)
          // and what the approval of the spec's plan made of its tasks since the proposal
          const fromPlan = proposal.specId ? await planMadeTitles(tx, proposal.specId) : new Map<string, string>()
          const isScopeOn = env.flagEnabled(SCOPE_FLAG, { orgId: tx.orgId, userId: person.userId })
          // the criteria that the items are for, as the spec has them by now
          const ofPage = featureId !== null && proposal.items.some((item) => item.criteria?.length)
          // its rules are read below: the project before the page, as for whoever moves or deletes the page (each item counts on in the project)
          if (ofPage) await requireProject(tx, chat.projectId, { forUpdate: true })
          const criteria = proposal.specId ? await criteriaNow(tx, proposal.specId) : ofPage ? await featureCriteriaNow(tx, featureId!, new Date(env.now())) : new Map<string, string>()
          refuseGoneCriteria(criteria, proposal)
          const usedCriteria = new Set<string>()
          const made: Array<{ id: string; key: string }> = []
          const duplicates: Array<{ key: string; title: string }> = []
          for (const item of proposal.items) {
            const duplicate = linked?.get(titleKey(item.title)) ?? fromChat.get(titleKey(item.title)) ?? fromPlan.get(planTitleKey(item.title)) ?? (item.link && tickets.get(item.link.url)?.workItem)
            if (duplicate) {
              duplicates.push({ key: duplicate, title: item.title })
              continue
            }
            const description = {
              ...(item.purpose ? { purpose: item.purpose } : {}),
              ...(item.acceptance?.length ? { acceptance: item.acceptance } : {}),
              ...(item.outOfScope ? { outOfScope: item.outOfScope } : {}),
            }
            // SCP-11: left out for now since the proposal
            if (isScopeOn && proposal.specId) await refuseNotNow(tx, proposal.specId, item.criteria ?? [])
            const phase = await phaseOfItems()
            const row = await createWorkItem(
              tx,
              input.workItems,
              changer,
              chat.projectId,
              {
                title: item.title,
                ...(proposal.specId ? { specId: proposal.specId } : {}),
                // the line of tasks.md names them, so the plan's check counts them as covered; those of a page are what the item is done when
                ...((proposal.specId || ofPage) && item.criteria?.length ? { requirementIds: item.criteria } : {}),
                ...(item.type ? { type: item.type } : {}),
                ...(item.status ? { status: item.status } : {}),
                ...(item.status === 'blocked' && item.blockedReason ? { blockedReason: item.blockedReason } : {}),
                ...(Object.keys(description).length > 0 ? { description } : {}),
                ...(phase ? { phaseId: phase } : {}),
                ...(item.assignee ? { assigneeId: item.assignee.id } : {}),
              },
              { sourceRef: `agent-chat:${chat.id}` },
            )
            if (proposal.source && linked) {
              await addContext(tx, input.workItems, { audit: env.audit }, changer, row.id, { kind: 'document', targetId: proposal.source.documentId }, { knowledgeEnabled: false })
              // the work on a feature is found from its page, also when it was made from its design
              if (featureId !== null && featureId !== proposal.source.documentId) await addContext(tx, input.workItems, { audit: env.audit }, changer, row.id, { kind: 'document', targetId: featureId }, { knowledgeEnabled: false })
              linked.set(titleKey(item.title), keyOf(row))
            }
            // BRN-6: the ticket it comes from, as a web address of the item (WI-7), added by the person
            if (item.link) await addLink(tx, input.workItems, changer, row.id, { kind: 'external', url: item.link.url, ...(item.link.title ? { title: item.link.title } : {}) })
            made.push({ id: row.id, key: keyOf(row) })
            for (const id of item.criteria ?? []) usedCriteria.add(id)
          }
          const reworded = rewordedSince(criteria, proposal).filter((id) => usedCriteria.has(id))
          const undo = made.length > 0 ? { doneAt: new Date(env.now()).toISOString(), ...(madePhase ? { phase: madePhase } : {}) } : undefined
          const row = await setApplied(tx, message, proposal.id, { at, workItems: made, ...(duplicates.length > 0 ? { duplicates } : {}), ...(reworded.length > 0 ? { reworded } : {}) }, undo)
          await auditApplied(env, tx, input, chat, proposal, made.length, duplicates.length)
          return { kind: 'done', message: row }
        }
        case 'work_item_changes': {
          // WI-2: the phases, cancels and merges of the planning skills, as the person, all or none
          await env.checkSpecs(tx, person, 'workItem.write', { projectId: chat.projectId })
          const { changed, before, phases } = await applyItemChanges(tx, input.workItems, changer, chat.projectId, proposal)
          const applied: AgentChatApplied = { at, changed }
          const row = await setApplied(tx, message, proposal.id, applied, before.length > 0 ? { doneAt: new Date(env.now()).toISOString(), items: before, ...(phases.length > 0 ? { phases } : {}) } : undefined)
          await auditApplied(env, tx, input, chat, proposal, changed.length, 0, applied)
          return { kind: 'done', message: row }
        }
        case 'test_cases': {
          // TST-2: Draft cases with source `agent` and the chat as reference, made by the person with tests.write
          if (!env.flagEnabled('specs.tests', { orgId: tx.orgId, userId: person.userId })) throw new ApiError('feature_disabled', 'Tests are turned off for this organisation.', { details: { flag: 'specs.tests' } })
          if (!input.tests) throw new ApiError('unavailable', 'Test cases cannot be created here.')
          if (!(await mayOnTests(tx, person.userId, chat.projectId, 'tests.write'))) throw new ApiError('forbidden', 'Your role does not allow creating test cases in this project.')
          const actor = { ...changer, source: 'agent' as const, sourceRef: `agent-chat:${chat.id}` }
          const { made: testCases, reworded } = await createProposedTestCases(tx, input.tests, actor, chat.projectId, proposal)
          const applied: AgentChatApplied = { at, testCases, ...(reworded.length > 0 ? { reworded } : {}) }
          // a case that was there already was changed, not made: its page has its history
          const row = await setApplied(tx, message, proposal.id, applied, proposal.update ? undefined : { doneAt: new Date(env.now()).toISOString() })
          await auditApplied(env, tx, input, chat, proposal, testCases.length, 0, applied)
          return { kind: 'done', message: row }
        }
        case 'suggestion': {
          await env.checkSpecs(tx, person, 'document.suggest', { projectId: chat.projectId, documentId: proposal.documentId })
          await setApplied(tx, message, proposal.id, { at, suggestionIds: [], skipped: 0 })
          return { kind: 'suggestion', chat, proposal }
        }
        case 'document': {
          if (proposal.documentType === 'note') {
            if (!services.knowledge?.enabled({ orgId: tx.orgId, userId: person.userId })) throw new ApiError('feature_disabled', 'Knowledge files are turned off for this organisation.')
            if (!(await mayManageKnowledge(tx, person.userId, chat.projectId))) throw new ApiError('forbidden', 'Your role does not allow adding knowledge files to this project.')
            if (await knowledgeNameTaken(tx, chat.projectId, proposal.name ?? proposal.title)) throw new ApiError('name_taken', 'A knowledge file or note of this name exists.')
            // KB-4: links to work items the answer proposed point at the items made from them by now
            const markdown = await withProposalLinks(tx, chat.projectId, message.proposals, proposal.markdown)
            await setApplied(tx, message, proposal.id, { at })
            return { kind: 'note', chat, proposal: { ...(proposal as DocumentProposal), markdown } }
          }
          await input.together?.before(tx, { chat, message, proposal: proposal as DocumentProposal })
          const page = hasPage ? takenPage({ agentChatId: chat.id, markdown: proposal.markdown }, input.text) : undefined
          const created = await createProposedDocument(tx, services, changer, chat.projectId, proposal as DocumentProposal, message.proposals, page)
          // RPO-7.3: a document of a long run: its area has one less that waits, and features of other areas that go under it do now
          const { children, designs } = await recoveryDocumentCreated(tx, { messageId: message.id, proposalId: proposal.id, documentId: created.id })
          await placeEarlyChildren(tx, services, changer, chat.projectId, children, created.id)
          for (const designId of designs) await becomesDesignOf(tx, services, changer, designId, created.id)
          // DGN-3: what was decided since the design was written is suggested in it
          for (const designId of created.type === 'system_design' ? [created.id] : designs) await lookAtNewDesign(tx, designId)
          const text = page?.made()
          if (page && text) {
            const now = new Date(env.now())
            const { sources, left } = await sourcesOfCard(tx, env, person.userId, chat.projectId, proposal as DocumentProposal)
            const placed = await placeTakenSources(tx, suggesterOf(input, chat.id), { id: created.id, projectId: chat.projectId }, page, sources, now)
            // its links, and those of the project's other pages to it: pages of one answer lead to each other
            if ((await rebuildDocumentLinks(tx, created.id))?.codeLinks) await enqueueLinkCheck(env.db, tx, created.id, env.now(), 'revision')
            const file = await documentFileOf(tx, created.id)
            if (file) await documentAtPath(tx, chat.projectId, file, created.id)
            await carryTo(tx, created.id, null, now)
            const sourcesLeft = left + placed.left
            const applied: AgentChatApplied = { at, created, withText: true, skipped: text.leftOut.length, ...(text.isChanged ? { textChanged: true as const } : {}), ...(sourcesLeft > 0 ? { sourcesLeft } : {}) }
            const row = await setApplied(tx, message, proposal.id, applied)
            // DPH-5: what the second agent asks about it stands in the document now
            if (await moveToDocument(tx, { messageId: message.id, proposalId: proposal.id, documentId: created.id })) await askInDocument(tx, created.id, now.getTime())
            await auditApplied(env, tx, input, chat, proposal, 1, text.leftOut.length, applied)
            await input.together?.made(tx, { proposal: proposal as DocumentProposal, created })
            // SOU-2: looked at again once Create had the time for it, so that a flag is not lost with the program that was making it
            if (allFlagsOf(proposal).length > 0) await lookAtFlagsLater(tx, { messageId: message.id, proposalId: proposal.id }, now)
            return { kind: 'page', message: row, proposal: proposal as DocumentProposal, made: { orgId: tx.orgId, projectId: chat.projectId, specId: created.specId, documentId: created.id, kind: text.kind, revision: 1 } }
          }
          const applied: AgentChatApplied = { at, created, suggestionIds: [], skipped: 0 }
          const row = await setApplied(tx, message, proposal.id, applied)
          // PGE-7: a one-page summary has its text already
          if (proposal.onePage) {
            await auditApplied(env, tx, input, chat, proposal, 1, 0, applied)
            return { kind: 'done', message: row }
          }
          return { kind: 'sections', chat, proposal: proposal as DocumentProposal, created }
        }
        case 'structure': {
          // DOC-7: the folders, what goes into them and the planned specs, together, as the person
          if (!env.flagEnabled(FOLDERS_FLAG, { orgId: tx.orgId, userId: person.userId })) throw new ApiError('feature_disabled', 'The folders of the specification are turned off for now.', { details: { flag: FOLDERS_FLAG } })
          await env.checkSpecs(tx, person, 'document.edit', { projectId: chat.projectId })
          if (proposal.folders.some((f) => f.specs.length > 0)) await env.checkSpecs(tx, person, 'spec.create', { projectId: chat.projectId })
          const structure = await applyStructure(tx, services.specs, changer, chat.projectId, proposal)
          const applied: AgentChatApplied = { at, structure }
          const row = await setApplied(tx, message, proposal.id, applied)
          await auditApplied(env, tx, input, chat, proposal, structure.folders + structure.placed + structure.specs.length, 0, applied)
          return { kind: 'done', message: row }
        }
        case 'contract': {
          // DSI-1: the contract as the person, who may edit the spec's documents; a file taken over is read after the mark
          if (!env.flagEnabled('specs.contracts', { orgId: tx.orgId, userId: person.userId })) throw new ApiError('feature_disabled', 'API contracts are turned off for this organisation.', { details: { flag: 'specs.contracts' } })
          if (!env.contracts) throw new ApiError('unavailable', 'API contracts cannot be added here.')
          await env.checkSpecs(tx, person, 'document.edit', { projectId: chat.projectId, specId: proposal.spec.id })
          const criteria = await criteriaNow(tx, proposal.spec.id)
          refuseGoneCriteria(criteria, proposal)
          await setApplied(tx, message, proposal.id, { at })
          return { kind: 'contract', chat, proposal, reworded: rewordedSince(criteria, proposal) }
        }
        case 'feedback': {
          // FB-3: the change as the person, who needs the right to triage the project's feedback; one proposed on an item
          // someone triaged since, or a theme archived since, answers 409 `stale` (feedback/agent-changes.ts)
          if (!env.flagEnabled('specs.feedback_agent', { orgId: tx.orgId, userId: person.userId })) {
            throw new ApiError('feature_disabled', "The agent's changes to feedback are turned off for now: make the change on the Feedback page.", { details: { flag: 'specs.feedback_agent' } })
          }
          if (!(await mayOnFeedback(tx, person.userId, chat.projectId, 'feedback.triage'))) throw new ApiError('forbidden', 'Your role does not allow triaging feedback in this project.')
          // SCP-8: a drafted business case is behind its own switch too
          if (proposal.change.tool === 'update_feedback_theme' && proposal.change.case && !env.flagEnabled('specs.theme_cases', { orgId: tx.orgId, userId: person.userId })) {
            throw new ApiError('feature_disabled', 'Business cases are turned off for now.', { details: { flag: 'specs.theme_cases' } })
          }
          const feedbackEnv = { audit: env.audit, now: env.now, requestId: input.actor.meta?.requestId ?? null, log: env.logger }
          const done = await applyFeedbackChange(tx, feedbackEnv, { userId: person.userId, userAgent: input.actor.meta?.userAgent ?? null }, chat.projectId, proposal.change, { stale: true })
          const applied: AgentChatApplied = { at, theme: { id: done.theme.id, number: done.theme.number }, ...(done.also.length > 0 ? { alsoThemes: done.also.map((a) => ({ id: a.id, number: a.number })) } : {}), ...(proposal.change.tool === 'merge_feedback_themes' ? { moved: done.moved } : {}) }
          const row = await setApplied(tx, message, proposal.id, applied)
          await auditApplied(env, tx, input, chat, proposal, 1, 0, applied)
          return { kind: 'done', message: row }
        }
        case 'rename':
        case 'move':
        case 'delete': {
          if (proposal.kind === 'delete' && proposal.target.type === 'comment') {
            await refuseChangedTarget(tx, person.userId, chat.projectId, proposal)
            await setApplied(tx, message, proposal.id, { at })
            return { kind: 'comment', chat, proposal }
          }
          const renamed = await applyTargetChange(tx, services, changer, chat.projectId, proposal)
          const applied: AgentChatApplied = { at }
          // GRN-5.2: the answer's other proposals naming the renamed item name it by its new title
          const row = await setApplied(tx, proposal.kind === 'rename' ? { ...message, proposals: relabelRenamed(message.proposals, proposal) } : message, proposal.id, applied)
          await auditApplied(env, tx, input, chat, proposal, 1, 0, applied)
          return { kind: 'done', message: row, renamed }
        }
      }
    },
    { userId: input.actor.userId, name: 'specs.agent_chat.apply' },
  )
  if (rest.kind === 'done') {
    if (rest.renamed && env.flagEnabled(FULL_DEPTH_FLAG, { orgId: input.orgId, userId: person.userId })) await namesInText({ logger: env.logger }, input.orgId, person.userId, rest.renamed)
    return appliedOut(env, rest.message, input.proposalId)
  }
  if (rest.kind === 'page') {
    // the search, the rules and the counts of the project know it, as after any change of a text
    const hear = () => runMaterializedHandlers(rest.made, env.logger)
    if (input.together) input.together.after(hear)
    else await hear()
    const { row } = await makeFlags(env, input, rest.proposal, rest.made.documentId)
    return appliedOut(env, row ?? rest.message, input.proposalId)
  }
  if (rest.kind === 'suggestion') return applySuggestionRest(env, input, rest.chat, rest.proposal)
  let applied: AgentChatApplied
  let count = 1
  let skipped = 0
  if (rest.kind === 'sections') {
    // TRC-1: the sources the agent named for its text, checked again as the person, go with the section they are for
    const { proposal } = rest
    const named = proposal.sources?.length ? await env.db.withOrg(input.orgId, (tx) => sourcesOfCard(tx, env, input.actor.userId, rest.chat.projectId, proposal), { userId: input.actor.userId, name: 'specs.agent_chat.proposal_sources' }) : { sources: [], left: 0 }
    const out = await suggestSections(
      env.suggestions,
      suggesterOf(input, rest.chat.id),
      input.orgId,
      rest.created.id,
      proposal.markdown,
      (reason) => env.logger.info('Ask the agent: the rest of a new document was not suggested', { event: 'specs.agent_chat.sections_skipped', org_id: input.orgId, chat_id: rest.chat.id, reason }),
      proposal.documentType === 'note' ? null : { kind: proposal.documentType === 'spec' ? firstDocumentKind(proposal) : proposal.documentType, sources: named.sources },
    )
    count = out.ids.length
    skipped = out.skipped
    const sourcesLeft = named.left + out.sourcesLeft
    applied = { at: new Date(env.now()).toISOString(), created: rest.created, suggestionIds: out.ids, skipped, ...(sourcesLeft > 0 ? { sourcesLeft } : {}) }
  } else {
    try {
      if (rest.kind === 'note') {
        const created = await createProposedNote(services, env.db, changer, input.orgId, rest.chat.projectId, rest.proposal)
        applied = { at: new Date(env.now()).toISOString(), created }
      } else if (rest.kind === 'contract') {
        const { proposal } = rest
        const text = await proposedText(env.contracts!, env.db, input.orgId, person.userId, rest.chat.projectId, proposal)
        const from = proposal.repository ? { repository: { repositoryId: proposal.repository.repositoryId, path: proposal.repository.path }, from: 'repository' as const } : { from: 'text' as const }
        const made = await env.db.withOrg(input.orgId, (tx) => createContract(tx, input.specs, changer, proposal.spec.id, { name: proposal.name, text, ...from }), { userId: person.userId, name: 'specs.agent_chat.contract' })
        applied = { at: new Date(env.now()).toISOString(), contract: { id: made.id, specSlug: proposal.spec.slug, name: made.name }, ...(rest.reworded.length > 0 ? { reworded: rest.reworded } : {}) }
      } else {
        await deleteProposedComment(services, env.db, changer, input.orgId, rest.chat.projectId, rest.proposal.target.id)
        applied = { at: new Date(env.now()).toISOString() }
      }
    } catch (err) {
      await notApplied(env, input)
      throw err
    }
  }
  const message = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      const { chat, message: locked, proposal } = await lockedProposal(tx, input)
      const row = await setApplied(tx, locked, proposal.id, applied)
      await auditApplied(env, tx, input, chat, proposal, count, skipped, applied)
      return row
    },
    { userId: input.actor.userId, name: 'specs.agent_chat.applied' },
  )
  return appliedOut(env, message, input.proposalId)
}

/**
 * SOU-2: the flags that waited with a page become comments at their sentences, and its card says how many. Those that cannot be made now wait
 * for the job (flags/job.ts). `row`: the answer afterwards; null when the page has no flags.
 */
async function makeFlags(env: AgentChatEnv, input: Pick<ApplyInput, 'orgId' | 'chatId' | 'messageId' | 'proposalId' | 'actor'>, proposal: DocumentProposal, documentId: string): Promise<{ row: AgentChatMessageRow | null; waiting: number }> {
  const flags = proposal.flags ?? []
  const { orgId, actor } = input
  if (flags.length === 0 || !env.comments || !flagsOn(env, { orgId, userId: actor.userId })) return { row: null, waiting: 0 }
  let raised: RaisedFlags
  try {
    raised = await raiseFlags({ db: env.db, comments: env.comments, now: env.now, readLive: env.comments.readLiveDocument ?? readLiveDocument }, suggesterOf(input, input.chatId), orgId, documentId, `${input.messageId}:${input.proposalId}`, flags)
  } catch (err) {
    env.logger.warn('The flags of a new document wait for the next try', { event: 'specs.flags.raise_failed', org_id: orgId, document_id: documentId, err })
    raised = { made: 0, known: 0, waiting: flags.length }
  }
  const row = await env.db.withOrg(
    orgId,
    async (tx) => {
      const message = await readMessage(tx, input.messageId, { lock: true })
      const now = message?.proposals.find((p) => p.id === input.proposalId)
      if (!message || !now?.applied?.created) return null
      return setApplied(tx, message, now.id, withLater({ ...now.applied, flags: raised }, proposal, now))
    },
    { name: 'specs.flags.made' },
  )
  return { row, waiting: row?.proposals.find((p) => p.id === input.proposalId)?.applied?.flags?.waiting ?? 0 }
}

/** SOU-2: makes the flags that Create could not make, as the person who pressed it. Those that are there are left as they are. False while some still wait. */
export async function finishFlags(env: AgentChatEnv, orgId: string, messageId: string, proposalId: string): Promise<boolean> {
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const message = await readMessage(tx, messageId)
      const proposal = message?.proposals.find((p) => p.id === proposalId) as DocumentProposal | undefined
      const created = proposal?.applied?.created
      const flags = proposal?.applied?.flags
      if (!message || !created || (flags && flags.waiting === 0)) return null
      const [chat] = await tx.named('specs.flags.chat')<{ id: string; userId: string }>`
        select c.id, c.user_id as "userId" from spec_agent_chats c join spec_documents d on d.org_id = c.org_id and d.id = ${created.id} and d.deleted_at is null
        where c.org_id = ${tx.orgId} and c.id = ${message.chatId}`
      return chat ? { chat, proposal: proposal!, documentId: created.id } : null
    },
    { name: 'specs.flags.unfinished' },
  )
  if (!found) return true
  const { waiting } = await makeFlags(env, { orgId, chatId: found.chat.id, messageId, proposalId, actor: { userId: found.chat.userId } }, found.proposal, found.documentId)
  return waiting === 0
}

/**
 * KB-4: a proposed note's Markdown with its links to the answer's proposed work items (`[words](proposal:p1/2)`)
 * resolved: an item made from that proposal already becomes a link to its page (`/o/<slug>/specs/<KEY>/items/<item>`,
 * the key added to the words); one not made (the work items were not created, or not yet) keeps its words only.
 */
async function withProposalLinks(tx: OrgTx, projectId: string, proposals: readonly AgentChatProposal[], markdown: string): Promise<string> {
  if (agentChatProposalLinks(markdown).length === 0) return markdown
  const rows = await tx.named('specs.agent_chat.note_links_place')<{ slug: string; key: string }>`
    select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  const place = rows[0]
  return resolveAgentChatProposalLinks(markdown, (id, n) => {
    const key = proposedItemKey(proposals.find((p) => p.id === id), n)
    return key && place ? { key, url: `/o/${encodeURIComponent(place.slug)}/specs/${encodeURIComponent(place.key)}/items/${encodeURIComponent(key)}` } : null
  })
}

/**
 * Take back (take-back.ts): what a card made or changed, and nobody touched since, within a day. All in one transaction, as the person,
 * with the rights that Create or Apply needs. The card is not applied any more and says what stayed. One that was taken back already is
 * answered as it is, so two presses, or two tabs, do it once.
 */
export async function takeBackProposal(env: AgentChatEnv, input: ApplyInput): Promise<Applied> {
  const changer: SpecsChangeActor = { userId: input.actor.userId, source: 'person', ...(input.actor.meta ? { meta: input.actor.meta } : {}) }
  const message = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      const locked = await lockedProposal(tx, input)
      const { chat, message } = locked
      const proposal = locked.proposal as AgentChatProposal & WithUndo
      const { applied, undo } = proposal
      if (!applied && 'takenBack' in proposal && proposal.takenBack) return message
      if (!applied || !undo) throw new ApiError('conflict', 'This cannot be taken back.', { details: { reason: applied ? 'not_kept' : 'not_applied' } })
      if (env.now() > Date.parse(undo.doneAt) + AGENT_CHAT_TAKE_BACK_MS) throw new ApiError('conflict', 'This can be taken back for a day only.', { details: { reason: 'not_kept' } })
      const at = new Date(env.now()).toISOString()
      let out: TakenBackOut
      let versions: Map<string, number> | undefined
      switch (proposal.kind) {
        case 'work_items':
          await env.checkSpecs(tx, changer, 'workItem.write', { projectId: chat.projectId })
          out = await takeItemsBack(tx, input.workItems, changer, applied.workItems ?? [], undo, proposal.source?.documentId ?? null)
          break
        case 'work_item_changes': {
          await env.checkSpecs(tx, changer, 'workItem.write', { projectId: chat.projectId })
          const back = await giveItemsBack(tx, input.workItems, changer, undo)
          versions = back.versions
          out = back
          break
        }
        case 'test_cases':
          if (!input.tests) throw new ApiError('unavailable', 'Test cases cannot be changed here.')
          if (!(await mayOnTests(tx, changer.userId, chat.projectId, 'tests.write'))) throw new ApiError('forbidden', 'Your role does not allow changing test cases in this project.')
          out = await takeCasesBack(tx, input.tests, changer, chat.projectId, applied.testCases ?? [], undo, proposal.bug?.id ?? null)
          break
        default:
          throw new ApiError('conflict', 'This cannot be taken back.', { details: { reason: 'not_kept' } })
      }
      const card = cardTakenBack(proposal, { at, gone: out.gone, stays: out.stays }, versions)
      const row = await storeProposals(tx, message, message.proposals.map((p) => (p.id === card.id ? card : p)))
      await auditApplied(env, tx, input, chat, proposal, out.gone, out.stays.length, applied, 'specs.agent_chat.proposal_taken_back')
      return row
    },
    { userId: input.actor.userId, name: 'specs.agent_chat.take_back' },
  )
  const [proposal] = shownProposals(message.proposals.filter((p) => p.id === input.proposalId)) as [AgentChatProposal]
  return { message, proposal }
}

/** BIG-3: the page that a card became, or the change that it made in a page, was taken back: the card waits again. False when the answer is gone, or the card says something else by now. */
export async function pageTakenBack(env: AgentChatEnv, tx: OrgTx, page: { messageId: string; proposalId: string; documentId: string }, actor: ChatActor): Promise<boolean> {
  const message = await readMessage(tx, page.messageId, { lock: true })
  const proposal = message?.proposals.find((p) => p.id === page.proposalId)
  const chat = message && (await readChat(tx, message.chatId))
  const at = proposal?.kind === 'document' ? proposal.applied?.created?.id : proposal?.kind === 'suggestion' && proposal.applied ? proposal.documentId : null
  if (!message || !chat || chat.deletedAt || !proposal || at !== page.documentId) return false
  await setApplied(tx, message, proposal.id, null)
  await auditApplied(env, tx, { orgId: tx.orgId, messageId: message.id, actor }, chat, proposal, 1, 0, proposal.applied, 'specs.agent_chat.proposal_taken_back')
  return true
}

function appliedOut(env: AgentChatEnv, message: AgentChatMessageRow, proposalId: string): Applied {
  const [proposal] = shownProposals(message.proposals.filter((p) => p.id === proposalId)) as [AgentChatProposal]
  env.metrics.proposalsApplied.inc({ kind: proposal.kind })
  return { message, proposal }
}

/** Suggest this change after its mark: each change as a suggestion (see `applyProposal`). */
async function applySuggestionRest(env: AgentChatEnv, input: ApplyInput, chat: AgentChatRow, proposal: Extract<AgentChatProposal, { kind: 'suggestion' }>): Promise<Applied> {
  const actor: SuggestionActor = {
    userId: input.actor.userId,
    source: 'agent',
    sourceRef: `agent-chat:${chat.id}`,
    sourceDetails: { agentChatId: chat.id },
    ...(input.actor.meta ? { meta: input.actor.meta } : {}),
  }
  const made: string[] = []
  let skipped = 0
  let firstAnchorError: ApiError | null = null
  try {
    for (const [i, change] of proposal.changes.entries()) {
      try {
        const ids = await suggestChange(env, actor, input.orgId, proposal.documentId, change)
        if (ids.length === 0) skipped++
        made.push(...ids)
      } catch (err) {
        if (err instanceof ApiError && (err.code === 'anchor_not_found' || err.code === 'anchor_ambiguous')) {
          firstAnchorError ??= err
          skipped++
          continue
        }
        if (made.length === 0) throw err
        // a later refusal (the pending limit, a pause): what was made stays, the rest is skipped
        skipped += proposal.changes.length - i
        break
      }
    }
  } catch (err) {
    await notApplied(env, input)
    throw err
  }
  if (made.length === 0) {
    await notApplied(env, input)
    throw firstAnchorError ?? new ApiError('anchor_not_found', undefined, { details: { reason: 'not_found' } })
  }
  const message = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      const { chat: locked, message: row } = await lockedProposal(tx, input)
      const out = await setApplied(tx, row, proposal.id, { at: new Date(env.now()).toISOString(), suggestionIds: made, skipped })
      await auditApplied(env, tx, input, locked, proposal, made.length, skipped)
      return out
    },
    { userId: input.actor.userId, name: 'specs.agent_chat.applied' },
  )
  return appliedOut(env, message, input.proposalId)
}

/**
 * One change as SPC-04 suggestions, at the first form of its quote that is in the document (`quoteForms`): as the agent
 * wrote it, else without the Markdown marks that the document's text does not hold. A text with lines of its own (a
 * further criterion, a row of a table) stands beside what it quotes and never in it (`suggestNewLines`). Where the quote
 * is a part of its block, its new words are one suggestion and the blocks after them another. The ids; none when the text
 * has no place there.
 */
async function suggestChange(env: AgentChatEnv, actor: SuggestionActor, orgId: string, documentId: string, change: { find: string; replace: string }): Promise<string[]> {
  const { find, replace } = change
  const forms = quoteForms({ exact: find }, replace)
  return firstFoundForm(forms.length > 0 ? forms : [{ quote: { exact: find } }], async (form): Promise<string[]> => {
    const { quote } = form
    const inQuote = async (text: string) => (await createSuggestion(env.suggestions, actor, orgId, documentId, text === '' ? { kind: 'delete', anchor: { quote } } : { kind: 'replace', anchor: { quote }, text })).id
    if (replace === '') return [await inQuote('')]
    const lines = async (kind: 'insert' | 'replace', text: string) => suggestNewLines(env.suggestions, actor, orgId, documentId, { kind, quote, text })
    // the pipes around the quoted cells are the table's own
    const made = await lines('replace', form.cells && form.text !== undefined ? form.text : replace)
    if (made === 'inline') return [await inQuote(form.text ?? replace)]
    if ('row' in made) return [made.row.id]
    const parts = 'refused' in made && made.refused === 'part_replaced' ? furtherBlocks(replace) : null
    if (!parts) return []
    const own = `\n\n${parts.further}`
    let further = await lines('insert', own)
    // an item goes after the last one of its list: the agent counted without what stands there by now
    if (further !== 'inline' && 'refused' in further && 'next' in further) further = await lines('insert', numberedFrom(own, further.number, further.next))
    if (further === 'inline' || !('row' in further)) return []
    // the form of the quote has its lines without their marks, one for one
    const first = (form.text ?? replace).split('\n').slice(0, parts.first.split('\n').length).join('\n').trimEnd()
    return first === quote.exact || first === '' ? [further.row.id] : [await inQuote(first), further.row.id]
  })
}

/** Takes back a suggestion's mark when nothing was made, so the person may press again. */
async function notApplied(env: AgentChatEnv, input: ApplyInput): Promise<void> {
  await env.db.withOrg(
    input.orgId,
    async (tx) => {
      const { message } = await lockedProposal(tx, input)
      await setApplied(tx, message, input.proposalId, null)
    },
    { userId: input.actor.userId, name: 'specs.agent_chat.apply_undo' },
  )
}
