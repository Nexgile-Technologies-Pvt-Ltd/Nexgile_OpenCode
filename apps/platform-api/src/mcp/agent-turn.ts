/**
 * AGT-2: what an Ask the agent turn may write through the Specs MCP server.
 *
 * With the kill switch `specs.agent_writes` on, a chat turn's token of the first-party client `nexgile-specs-agent`
 * carries `specs:write` and is bound to its turn (`issueInternalAgentToken`, stored with the token). A call with such a
 * token acts as the person who asked with source `agent` (actor.ts): its suggestions and comments carry the badge
 * **Spec agent** and the turn as their reference (`sourceRef.agentChatId`, `sourceRef.agentChatMessageId`). The tools
 * the client may call at all are on its allow-list (client-tools.ts); the person's role still decides each one.
 *
 * Before each write of a turn, `checkTurnWrite` refuses with `forbidden`:
 * - while `specs.agent_writes` is off for the organisation and person (a turn already running stops writing within the
 *   flag service's refresh, 10 seconds);
 * - once the turn's answer stopped streaming (it ended, was cancelled or the chat was deleted);
 * - anything outside the chat's own project (another project or organisation): the agent changes only the project the
 *   person asked in.
 *
 * AUTO-1.1: an automation's `agent_prompt` turn (a chat its run started, `automation` on the turn) acts as the run-as
 * person with source `automation` (`automation:<id>`, the run's chain depth plus one, so the loop guard sees its work),
 * the automation, its name and the run on the badge. Its tools are the run's: a tool set to Deny is not listed and
 * answers `forbidden`; every tool answers `forbidden` once the run ended or its automation was deleted. The chat's
 * proposal tools (AGT-2.2) are never an automation's: a proposal waits for the person reading the answer, and nobody
 * reads an automation's chat. RPO-8: but for `propose_document`, whose call waits under Needs attention (Confirm) and
 * makes the document once a person approved it. Nor GRN-1.1's workflow progress (a guided workflow is followed with that person).
 *
 * AGT-2.3: a turn's suggestions and comments count against its limits (`withTurnWrite`, the settings
 * `SPECS_AGENT_CHAT_*_PER_TURN`): each one reserves its place in the answer's `turn_writes` under the answer's row lock
 * before it is made, and gives it back when it fails, so that parallel calls cannot pass a limit. Past one the tool
 * answers `limit_reached` with a sentence the agent passes on. A turn's writes do not count against the grant's
 * `MCP_WRITES_PER_HOUR_PER_GRANT` (limits.ts): these limits bound them.
 *
 * AUTO-1.2: a call of a tool set to Confirm is checked against the tool's input schema, then kept as a pending call of
 * the run (`holdCall`, automations/pending-calls.ts) and answered `needs_person`. Once a person approved it, it runs as
 * the run-as person through the same tool with `approved` on the run (mcp/approved-call.ts): the turn's answer has
 * ended by then, so `checkTurnWrite` does not ask for it to stream, and the run may be `waiting`. It counts against the
 * limits of the answer that asked, like the answer's other writes.
 *
 * RPO-7.2: an answer that works on a long recovery run (`recovery` on the turn) has the few tools its work needs: the
 * others are neither listed nor answered (`recoveryToolRefusal`), so that it reads nothing of the project beyond its
 * area and the common list in its prompt. One that writes a branch of a tree (WHL-3), a page of the design (DGN-2) or the designs of
 * features (DGN-3) also has `read_run_page`. SOU-1: in a run that reads what people wrote it also has the tools that read Knowledge and the
 * copied tickets, and `note_only_on_paper`. WHL-7: in a run about a product without code it has no tool that reads code, and what writes the pages of
 * the product itself also suggests in the ones that the project has.
 *
 * LIV-3: the helpers of an answer call with a token of their own (`helper` on the turn). It gets `SPEC_AGENT_HELPER_TOOLS`,
 * which only read, and nothing else is listed or answered (`helperToolRefusal`), whatever the answer itself may do.
 *
 * LRN-3: `note_for_next_run` is there for the run of an automation that keeps notes (never for a Test, whatever the run's
 * settings say: a note changes nothing of the project), and for the answers to a person who goes on with the chat of such a run
 * (`afterRun`). No other turn lists it.
 *
 * LRN-4: the tools of **Improve our skills** are there for its runs alone: `note_learning_patterns` in the first answer, `propose_improvement` in
 * the second (`learning`). No setting of the automation names them.
 */
import type { ModelReader } from '@nexgile/db'
import type { AgentPromptToolPolicy } from '@nexgile/platform-client'
import { SPEC_AGENT_HELPER_TOOLS } from '@nexgile/shared/specs/agent-helpers'
import { leaveDifference, releaseDifference, releaseTurnWrite, reserveDifference, reserveTurnWrite, turnLimitMessage, turnWritesOf, type TurnWrite, type TurnWriteLimits, type TurnWrites } from '../specs/agent-chat/limits.ts'
import { isPlaceOf } from '../specs/private-areas/store.ts'
import { KNOWLEDGE_SOURCE_TOOLS, TICKET_SOURCE_TOOLS } from '../specs/recovery/source-lines.ts'
import type { RecoveryTurn } from '../specs/recovery/work-store.ts'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'
import { isChatOnlyTool, isConfirmOnlyTool, isLearningTool, isWebTool, isWorkflowTool, NOTE_FOR_NEXT_RUN, NOTE_ONLY_ON_PAPER, READ_RUN_PAGE, REPORT_SECURITY_FINDING } from './client-tools.ts'
import { McpToolFailure } from './errors.ts'

/**
 * AUTO-1: the automation run whose `agent_prompt` turn this is. `tools` are the run's (its `effective_permissions`);
 * `runStatus` is null when the run or its automation is gone (deleted meanwhile): the turn then calls nothing.
 */
export interface AutomationTurnRef {
  automationId: string
  name: string
  runId: string
  runStatus: string | null
  chainDepth: number
  tools: Readonly<Record<string, AgentPromptToolPolicy>>
  /** AUTO-1.2: set only for a call a person approved (it runs after the turn's answer ended). */
  approved?: boolean
  /** AUTO-3: the run is a person's Test (what it writes says "Test run"). */
  test?: boolean
  /** LRN-3: the automation keeps notes, and this run may write some (a Test may not). */
  keepsNotes?: true
  /** LRN-4: the run is one of **Improve our skills**, and which of its two answers this is. */
  learning?: 'reading' | 'proposing'
}

/** The chat turn a token was issued for (and, for an automation's turn, its run). */
export interface AgentTurnRef {
  orgId: string
  chatId: string
  messageId: string
  automation?: AutomationTurnRef | null
  recovery?: RecoveryTurn | null
  /** LRN-3: a person goes on with the chat of this run, whose automation keeps notes. */
  afterRun?: { automationId: string; runId: string }
  /** SGN-7: the person of the chat has a role on a part of its project only: the turn lists the tools of area-tools.ts. */
  areas?: true
  /** SRC-15: the AI connection the answer runs on. Absent: nobody knows. */
  model?: ModelReader
  /** TRC-9: the knowledge files that the person took from the chat's agent. */
  leftOut?: readonly string[]
  /** TRC-9: set only for a call that the person let through after the answer ended (approved-call.ts). */
  approved?: true
  /** LIV-3: the call comes from a helper of the answer, not from the agent itself. */
  helper?: true
}

/** Whether a person let this one call through after its answer ended (AUTO-1.2, TRC-9). */
export const isLetThrough = (turn: AgentTurnRef): boolean => turn.approved === true || turn.automation?.approved === true

/** What an answer of a long run does: `page` writes a page of the system's design (DGN-2), whose row is one of the run's areas. */
type RecoveryWork = RecoveryTurn['kind'] | 'page' | 'new' | 'product' | 'plan'
/** WHL-7: `product` writes the pages of a product without code, `new` a branch of its features, and `plan` proposes how these could be built (DGN-3). */
const workOf = (work: RecoveryTurn): RecoveryWork => (work.kind !== 'area' ? work.kind : work.area?.page ? (work.isNew ? 'plan' : 'page') : !work.isNew ? 'area' : work.area?.branch?.product ? 'product' : 'new')

/** RPO-7.2: the tools of an answer that works on an area, of the one that only compares the list of features in its prompt, and of the one that looks for the parts of the system (DGN-1). */
const RECOVERY_TOOLS: Record<RecoveryWork, ReadonlySet<string>> = {
  area: new Set(['propose_document', 'ask_questions', 'open_repository', 'read_skill', 'list_skills', REPORT_SECURITY_FINDING]),
  merge: new Set(['read_skill', 'list_skills', REPORT_SECURITY_FINDING]),
  sources: new Set(['open_repository', 'search_code_all', 'read_skill', 'list_skills', REPORT_SECURITY_FINDING]),
  map: new Set(['open_repository', 'read_skill', 'list_skills', REPORT_SECURITY_FINDING]),
  page: new Set(['propose_document', 'suggest_spec_change', 'ask_questions', 'open_repository', 'search_code_all', 'read_skill', 'list_skills', REPORT_SECURITY_FINDING]),
  new: new Set(['propose_document', 'ask_questions', 'read_skill', 'list_skills']),
  product: new Set(['propose_document', 'suggest_spec_change', 'ask_questions', 'read_skill', 'list_skills']),
  plan: new Set(['propose_document', 'suggest_spec_change', 'ask_questions', 'read_skill', 'list_skills']),
}

/** SOU-1: what an answer of a run that reads what people wrote has beside those; the one that only compares features needs none of them. */
const SOURCE_TOOLS: ReadonlySet<string> = new Set([...KNOWLEDGE_SOURCE_TOOLS, ...TICKET_SOURCE_TOOLS, NOTE_ONLY_ON_PAPER])

const NO_PROMISES: ReadonlySet<RecoveryWork> = new Set(['page', 'new', 'product', 'plan'])
/** Whether an answer has pages beside its own to read, and to link: a branch of a tree (WHL-3), and one that writes a page of the design or the designs of features (DGN-2, DGN-3). */
export const readsPagesOfRun = (work: RecoveryTurn | null | undefined): boolean => Boolean(work?.area?.branch || work?.area?.page)

function isRecoveryTool(work: RecoveryTurn, tool: string): boolean {
  const kind = workOf(work)
  if (RECOVERY_TOOLS[kind].has(tool)) return true
  if (tool === READ_RUN_PAGE) return readsPagesOfRun(work)
  // (nothing of a product without code is built, so everything is only on paper)
  return work.withSources && kind !== 'merge' && SOURCE_TOOLS.has(tool) && !(NO_PROMISES.has(kind) && tool === NOTE_ONLY_ON_PAPER)
}

/** RPO-7.2: why an answer that works on a long recovery run may not call `tool` (null: it may, or it is another answer). */
export function recoveryToolRefusal(turn: AgentTurnRef | null, tool: string): string | null {
  const work = turn?.recovery
  if (!work) return null
  if (work.runState !== 'running' && work.runState !== 'paused') return 'This recovery run has ended; nothing more can be done from it.'
  if (isRecoveryTool(work, tool)) return null
  const kind = workOf(work)
  if (kind === 'page') return `${tool} is not there for a page of the system's design: read the code, propose the page or suggest what is new in it, and go on without this tool.`
  if (kind === 'sources') return `${tool} is not there for this answer of a long recovery run: it reads what people wrote and looks for it in the code, and writes no document. Go on without it.`
  if (kind === 'new' || kind === 'product' || kind === 'plan') return `${tool} is not there for a product that nobody built: there is no code. Read what people wrote, and propose the pages that your instructions name. Go on without it.`
  return work.kind === 'area'
    ? `${tool} is not there for an area of a long recovery run: it reads the code of its area and the list in your instructions, and proposes features and designs. Go on without it.`
    : work.kind === 'map'
      ? `${tool} is not there for the map of a system: read the code and end your answer with the JSON block. Go on without it.`
      : `${tool} is not needed here: judge by the list in your instructions and end your answer with the JSON block.`
}

const HELPER_TOOLS: ReadonlySet<string> = new Set(SPEC_AGENT_HELPER_TOOLS)

/** LIV-3: why a helper of an answer may not call `tool` (null: it may, or the call is the agent's own). */
export function helperToolRefusal(turn: AgentTurnRef | null, tool: string): string | null {
  if (!turn?.helper || HELPER_TOOLS.has(tool)) return null
  return `${tool} is not there for a helper: a helper only reads the project's documents, items and code. Nothing was done. Go on without it, and tell the agent what is missing.`
}

/** LRN-4: the tool of the other answer of a run of **Improve our skills**. */
const NOT_YET = { reading: 'propose_improvement', proposing: 'note_learning_patterns' } as const

/** A tool's policy in an automation's turn: what the run set, `deny` for anything else and once the run is gone. */
export function automationToolPolicy(turn: AgentTurnRef | null, tool: string): AgentPromptToolPolicy | null {
  const a = turn?.automation
  if (!a) return null
  if (a.runStatus === null) return 'deny'
  // IMP-10: a weakness has one place to go, whatever the automation may write
  if (tool === REPORT_SECURITY_FINDING) return 'allow'
  if (tool === NOTE_FOR_NEXT_RUN) return a.keepsNotes ? 'allow' : 'deny'
  if (isLearningTool(tool)) return a.learning && tool !== NOT_YET[a.learning] ? 'allow' : 'deny'
  const policy = Object.hasOwn(a.tools, tool) ? (a.tools[tool] as AgentPromptToolPolicy) : 'deny'
  // RPO-8: never without a person, whatever the run's tools say
  return policy === 'allow' && isConfirmOnlyTool(tool) ? 'confirm' : policy
}

/**
 * Whether an automation's turn leaves `tool` out of its list: a tool its run's settings deny. A run that is gone or
 * ended still lists its tools, so that a call gets the reason (`automationToolRefusal`) rather than "unknown tool".
 */
export function automationHidesTool(turn: AgentTurnRef | null, tool: string): boolean {
  const a = turn?.automation
  return Boolean(a && a.runStatus !== null && automationToolPolicy(turn, tool) === 'deny')
}

/** LRN-3: why an answer that belongs to no run with notes keeps none (null: it does, or `tool` is another one). */
export const NO_NOTES = 'This automation keeps no notes from this run (a Test writes none, and people can switch the notes off). Do not call note_for_next_run; say in your answer what the next run should know.'
function notesRefusal(turn: AgentTurnRef | null, tool: string): string | null {
  if (tool !== NOTE_FOR_NEXT_RUN || turn?.afterRun || turn?.automation) return null
  return "note_for_next_run keeps notes for an automation's next run, and this chat belongs to no run of an automation that keeps notes. Do not call it."
}

/** SOU-1: why an answer that belongs to no long run that reads what people wrote has no list "Only on paper". */
export const NO_PAPER = 'note_only_on_paper belongs to the answers of a long recovery run that reads what people wrote, and this answer is none of them. Do not call it; say in your answer what is promised and not built.'
const paperRefusal = (turn: AgentTurnRef | null, tool: string): string | null => (tool === NOTE_ONLY_ON_PAPER && !turn?.recovery?.withSources ? NO_PAPER : null)

/** WHL-3: why an answer that writes no pages of a run reads none. */
export const NO_BRANCH = 'read_run_page belongs to the answers of a long recovery run that write a branch of its tree or a page of the design, and this answer is none of them. Do not call it.'
const branchRefusal = (turn: AgentTurnRef | null, tool: string): string | null => (tool === READ_RUN_PAGE && !readsPagesOfRun(turn?.recovery) ? NO_BRANCH : null)

/** LRN-4: why an answer of anything but a run of **Improve our skills** has none of its tools. */
export const NOT_LEARNING = 'This tool belongs to the runs of the automation "Improve our skills", and this answer is none of them. Do not call it.'
const learningRefusal = (turn: AgentTurnRef | null, tool: string): string | null => (isLearningTool(tool) && !turn?.automation ? NOT_LEARNING : null)

/** Whether a turn leaves `tool` out of its list: an automation's (above), one of a long recovery run (RPO-7.2), or the notes of an automation in any other chat (LRN-3); a helper's, all that does more than read (LIV-3). */
export const turnHidesTool = (turn: AgentTurnRef | null, tool: string): boolean => helperToolRefusal(turn, tool) !== null || automationHidesTool(turn, tool) || Boolean(turn?.recovery && !isRecoveryTool(turn.recovery, tool)) || notesRefusal(turn, tool) !== null || paperRefusal(turn, tool) !== null || branchRefusal(turn, tool) !== null || learningRefusal(turn, tool) !== null

/** DGN-3: `open` of propose_document (130 tokens) is for the answers of a long run that write the designs of features; any other answer that names it is told so. */
export const turnHidesArgument = (turn: AgentTurnRef | null, tool: string, argument: string): boolean => tool === 'propose_document' && argument === 'open' && turn?.recovery?.area?.page?.kind !== 'features'

/** Why a turn may not call `tool` now; null: it may. */
export const turnToolRefusal = (turn: AgentTurnRef | null, tool: string): string | null => helperToolRefusal(turn, tool) ?? automationToolRefusal(turn, tool) ?? recoveryToolRefusal(turn, tool) ?? notesRefusal(turn, tool) ?? paperRefusal(turn, tool) ?? branchRefusal(turn, tool) ?? learningRefusal(turn, tool)

/** Where a refused call of an automation's turn is recorded: the turn's organisation (null for any other caller). */
export const automationRefusalScope = (turn: AgentTurnRef | null): { orgId: string | null; projectId: null } => ({ orgId: turn?.automation || turn?.recovery || turn?.helper ? turn.orgId : null, projectId: null })

/**
 * The refusal of a tool an automation's turn may not call now (null: it may, a Confirm tool as a pending call): Deny,
 * and every tool once the run ended or is gone. An approved call (AUTO-1.2) may run while its run runs or waits. A
 * sentence the agent can pass on.
 */
export function automationToolRefusal(turn: AgentTurnRef | null, tool: string): string | null {
  const a = turn?.automation
  if (!a) return null
  if (a.runStatus === null) return 'This automation run is gone (the automation was deleted); nothing more can be done from it.'
  // GRN-2: nobody answers questions in an automation's chat (its first message says to leave them as comments)
  const noQuestions =
    "Nobody reads an automation's chat to answer questions. Do not call ask_questions: leave each question as a comment on the document or work item it is about, if you may comment, or put it in your answer."
  // AGT-2.2: a proposal waits for the person reading the answer, and nobody reads an automation's chat
  const chatOnly = `${tool} makes a proposal for the person reading the chat to apply, and nobody reads an automation's chat. Do not call it; say in your answer what you would have proposed.`
  // GRN-1.1: a guided workflow is followed with the person reading the chat
  const workflow = `${tool} keeps the progress of a guided workflow followed with the person reading the chat, and nobody reads an automation's chat. Do not call it.`
  // AGT-8: the web is searched for a person who asks in the chat, never by an automation's run
  const web = isWebTool(tool) ? `${tool} reaches the web for a person who asks in the chat, and an automation's run does not search the web. Do not call it; answer from the project's sources.` : null
  if (a.approved) {
    if (tool === 'ask_questions') return noQuestions
    if (web) return web
    if (isChatOnlyTool(tool) && !isConfirmOnlyTool(tool)) return chatOnly
    if (isWorkflowTool(tool)) return workflow
    // TRC-9: a text that waited for its person is sent whenever they say so
    return turn?.approved || a.runStatus === 'running' || a.runStatus === 'waiting' ? null : 'This automation run has ended; nothing more can be done from it.'
  }
  if (a.runStatus !== 'running') return 'This automation run has ended; nothing more can be done from it.'
  if (tool === 'ask_questions') return noQuestions
  if (web) return web
  if (isChatOnlyTool(tool) && !isConfirmOnlyTool(tool)) return chatOnly
  if (isWorkflowTool(tool)) return workflow
  const policy = automationToolPolicy(turn, tool)
  if (policy === 'deny' && tool === NOTE_FOR_NEXT_RUN) return NO_NOTES
  if (policy === 'deny' && isLearningTool(tool)) return a.learning === 'reading' ? 'The reading is not done: keep what you see with note_learning_patterns. The proposals are written after it.' : a.learning ? 'The reading is done: propose from the patterns in your instructions.' : NOT_LEARNING
  if (policy === 'deny') return `The automation "${a.name}" does not allow ${tool} (its tool settings say Deny). Do not call it; say in your answer what you would have done.`
  return null
}

/** AUTO-1.2: whether an automation turn's call of `tool` waits for a person (Confirm) rather than being made now. */
export function automationHoldsCall(turn: AgentTurnRef | null, tool: string): boolean {
  const a = turn?.automation
  return Boolean(a && !a.approved && automationToolPolicy(turn, tool) === 'confirm')
}

/** The sentence of a Confirm tool's refusal where no call can be kept for a person (a server without the store's hold). */
export const confirmUnavailable = (turn: AgentTurnRef, tool: string): string =>
  `The automation "${turn.automation?.name ?? ''}" needs a person's approval for ${tool}, and approvals cannot be asked for here. Put what you would have done in your answer instead.`

/** `sourceRef` of a turn's actor (as SAG-09's applied proposals keep it). */
export const agentChatSourceRef = (turn: Pick<AgentTurnRef, 'chatId'>): string => `agent-chat:${turn.chatId}`

/** The idempotency owner of a call (idempotency.ts): a turn's `requestId`s are apart from every other turn's of the grant. */
export const turnCallerKey = (callerKey: string, turn: Pick<AgentTurnRef, 'messageId'> | null): string => (turn ? `${callerKey}:turn:${turn.messageId}` : callerKey)

/** The turn of the call: set only for a `nexgile-specs-agent` token bound to a turn (route.ts reads it). */
export function agentTurnOf(ctx: Pick<McpToolContext, 'agentTurn'>): AgentTurnRef | null {
  return ctx.agentTurn ?? null
}

/** Where a write of the turn lands: the organisation and the project of the document, item or proposal. */
export interface TurnWriteTarget {
  orgId: string
  projectId: string
}

/**
 * The checks before a write of a turn (nothing for any other caller): the kill switch, the answer still streaming, the
 * chat's project. Throws `forbidden` with a sentence the agent can pass on.
 */
export async function checkTurnWrite(deps: McpToolDeps, ctx: McpToolContext, target: TurnWriteTarget): Promise<void> {
  const turn = agentTurnOf(ctx)
  if (!turn) return
  if (!deps.app.flags.isEnabled('specs.agent_writes', { orgId: turn.orgId, userId: ctx.principal.userId })) {
    throw new McpToolFailure('forbidden', 'Changes by the agent are turned off for this organisation. Put the change in your answer for the person to make.')
  }
  await checkTurnPlace(deps, ctx, target)
}

/** `checkTurnWrite` without the kill switch of the agent's changes: the answer still streaming, the chat's project (IMP-10's report changes nothing the project sees). */
export async function checkTurnPlace(deps: McpToolDeps, ctx: McpToolContext, target: TurnWriteTarget): Promise<void> {
  const turn = agentTurnOf(ctx)
  if (!turn) return
  if (target.orgId !== turn.orgId) throw new McpToolFailure('forbidden', 'You may change only the project of this chat.')
  const chat = await deps.app.db.withOrg(
    turn.orgId,
    async (tx) => {
      const rows = await tx.named('mcp.agent_turn.chat')<{ projectId: string; status: string }>`
        select c.project_id as "projectId", m.status
        from spec_agent_chat_messages m join spec_agent_chats c on c.id = m.chat_id and c.org_id = m.org_id
        where m.org_id = ${tx.orgId} and m.id = ${turn.messageId} and c.id = ${turn.chatId} and c.deleted_at is null`
      const [row] = rows
      // KNW-3: the person's own private area in the project counts as the chat's place, in a chat that only they get answers in
      return row ? { ...row, isHere: await isPlaceOf(tx, target.projectId, row.projectId, ctx.principal.userId) } : null
    },
    { userId: ctx.principal.userId, name: 'mcp.agent_turn.chat' },
  )
  // AUTO-1.2: an approved call of an automation runs after its turn's answer ended
  if (!chat || (chat.status !== 'streaming' && !isLetThrough(turn))) throw new McpToolFailure('forbidden', 'This answer has ended; nothing more can be changed from it.')
  if (!chat.isHere) throw new McpToolFailure('forbidden', 'You may change only the project of this chat.')
}

/** AGT-2.3: the per-turn limits of the configuration. */
export function turnWriteLimitsOf(deps: Pick<McpToolDeps, 'app'>): TurnWriteLimits {
  const c = deps.app.config.specsAgent
  return { suggestions: c.chatSuggestionsPerTurn, documents: c.chatDocumentsPerTurn, comments: c.chatCommentsPerTurn }
}

/** Changes the answer's `turn_writes` under its row lock; `change` sees what it holds and whether it still streams. */
async function changeTurnWrites(deps: McpToolDeps, ctx: McpToolContext, turn: AgentTurnRef, change: (writes: TurnWrites, streaming: boolean) => TurnWrites): Promise<void> {
  await deps.app.db.withOrg(
    turn.orgId,
    async (tx) => {
      const rows = await tx.named('mcp.agent_turn.writes')<{ turnWrites: unknown; status: string }>`
        select turn_writes as "turnWrites", status from spec_agent_chat_messages where org_id = ${tx.orgId} and id = ${turn.messageId} for no key update`
      const row = rows[0]
      if (!row) throw new McpToolFailure('forbidden', 'This answer has ended; nothing more can be changed from it.')
      const next = change(turnWritesOf(row.turnWrites), row.status === 'streaming')
      await tx.named('mcp.agent_turn.writes_set')`
        update spec_agent_chat_messages set turn_writes = ${JSON.stringify(next)}::text::jsonb where org_id = ${tx.orgId} and id = ${turn.messageId}`
    },
    { userId: ctx.principal.userId, name: 'mcp.agent_turn.writes' },
  )
}

/**
 * Runs `run`, the write `write` of a turn, within the turn's limits (only `run` for any other caller): refused with
 * `limit_reached` past one, and its place given back when `run` fails, or when `wrote` says its result wrote nothing
 * (GRN-4.1: a comment an open thread already makes).
 */
export async function withTurnWrite<T>(deps: McpToolDeps, ctx: McpToolContext, write: TurnWrite, run: () => Promise<T>, wrote?: (result: T) => boolean): Promise<T> {
  const turn = agentTurnOf(ctx)
  if (!turn) return run()
  const limits = turnWriteLimitsOf(deps)
  await changeTurnWrites(deps, ctx, turn, (writes, streaming) => {
    // AUTO-1.2: an approved call of an automation runs after its answer ended, and counts against that answer's limits
    if (!streaming && !isLetThrough(turn)) throw new McpToolFailure('forbidden', 'This answer has ended; nothing more can be changed from it.')
    const d = reserveTurnWrite(writes, write, limits)
    if (d.allowed) return d.writes
    deps.app.metrics.specsAgentLimitRefusals.inc({ limit: `chat_${d.limit}` })
    throw new McpToolFailure('limit_reached', turnLimitMessage(d.limit, d.max), { limit: d.limit, max: d.max })
  })
  const giveBack = () =>
    changeTurnWrites(deps, ctx, turn, (writes) => releaseTurnWrite(writes, write)).catch((releaseErr: unknown) => {
      deps.app.logger.warn('A failed write of an Ask the agent turn could not be given back', { event: 'agent_turn_write_release_failed', message_id: turn.messageId, err: releaseErr })
    })
  let result: T
  try {
    result = await run()
  } catch (err) {
    await giveBack()
    throw err
  }
  if (wrote && !wrote(result)) await giveBack()
  return result
}

/**
 * DFT-2: a difference that the agent reports (`report_difference`). One that is known counts for nothing, also when the turn wrote
 * down as many new ones as it may (`max`): so `run` is told whether there is room for a new one, and answers what became of it.
 * `left`: there was none. It is counted then, and the answer is how many the turn found and did not write down so far.
 */
export async function withTurnDifference<T>(deps: McpToolDeps, ctx: McpToolContext, max: number, run: (hasRoom: boolean) => Promise<T>, outcomeOf: (result: T) => 'new' | 'known' | 'left'): Promise<{ result: T; left: number }> {
  const turn = agentTurnOf(ctx)
  if (!turn) return { result: await run(true), left: 0 }
  let hasRoom = false
  await changeTurnWrites(deps, ctx, turn, (writes, streaming) => {
    if (!streaming && !isLetThrough(turn)) throw new McpToolFailure('forbidden', 'This answer has ended; nothing more can be changed from it.')
    const d = reserveDifference(writes, max)
    hasRoom = d.allowed
    return d.writes
  })
  const giveBack = async () => {
    if (!hasRoom) return
    await changeTurnWrites(deps, ctx, turn, releaseDifference).catch((releaseErr: unknown) => {
      deps.app.logger.warn('A difference that was not written down could not be given back', { event: 'agent_turn_write_release_failed', message_id: turn.messageId, err: releaseErr })
    })
  }
  let result: T
  try {
    result = await run(hasRoom)
  } catch (err) {
    await giveBack()
    throw err
  }
  const outcome = outcomeOf(result)
  if (outcome !== 'new') await giveBack()
  let left = 0
  if (outcome === 'left' && !hasRoom) {
    deps.app.metrics.specsAgentLimitRefusals.inc({ limit: 'chat_differences_per_turn' })
    await changeTurnWrites(deps, ctx, turn, (writes) => {
      const now = leaveDifference(writes)
      left = now.differencesLeft ?? 0
      return now
    })
  }
  return { result, left }
}
