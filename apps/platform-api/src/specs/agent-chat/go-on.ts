/**
 * TIM-1: the parts of a longer answer, one after the other (work.ts says what follows a part; here it is done).
 *
 * - `goOnIn`, in the transaction that ends a part (service.ts `finishTurnIn`): keeps what the part made, and stores the next one, which the caller
 *   hands to the runner after the commit; or lets it wait; or says why the work ends, and then the answer ends as any does.
 * - `lookAfterWork`: the watchdog's look at such an answer. It starts a part that waited, and takes over one whose server is gone.
 * - `whyNotGoOn`: whether the person may still write in the project and has not signed out everywhere. Whoever holds a part asks before it begins and
 *   every ten seconds (turns.ts).
 */
import type { Db, OrgTx } from '@nexgile/db'
import { createJobQueue } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, type AgentChatErrorCode, type AgentWorkEnd } from '@nexgile/platform-client'
import { extractAgentChatProposals } from '@nexgile/shared/specs/agent-chat-prompt'
import { plansToWrite } from '@nexgile/spec-model/writing-request'
import { ApiError } from '../../http/errors.ts'
import { agentDayCost, agentDayLimit, lockOrgAgentJobs, refusePastHostedPlanCap } from '../agent-jobs/limits.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { chatSubject, whereInLine } from '../../modules/runners/line/work.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { fitText } from '../fit-text.ts'
import { asksPerson } from './asked.ts'
import { endHelpers } from './helpers.ts'
import type { QueuedStart } from './queue.ts'
import { AGENT_CHAT_WATCHDOG_JOB, checkedProposals, finishTurnIn, roundUsd, turnOnHostedModel, type AgentChatEnv, type AgentChatTurnStart, type FinishedTurn, type FinishTurnInput } from './service.ts'
import { endSteps } from './steps.ts'
import { lockMessageAndChat, notifyAnswer, readChat, readMessage, type AgentChatMessageRow, type AgentChatRow } from './store.ts'
import { afterPart, capOfPart, isAtWork, needsUsd, partMsOf, progressOf, WORK_GONE_MS, WORK_PART_MIN_MS, WORK_PART_MIN_USD, WORK_WATCH_MS, type Seen, type StoredWork } from './work.ts'
import { workflowCapsOf } from './workflow-caps.ts'
import { budgetEnded } from '../../modules/usage/budget-gate.ts'

type PartEnded = Omit<FinishTurnInput, 'orgId' | 'messageId'>

/** Jobs are enqueued only in the transaction that needs them, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('Ask the agent enqueues the look after a longer answer in its transaction only')
    },
  }),
)

/** The next look at part `part` of an answer. Each part has a chain of looks of its own: one of a part that is over ends. */
export async function enqueueWatch(tx: OrgTx, messageId: string, part: number, atMs: number): Promise<void> {
  await IN_TX.enqueue({ kind: AGENT_CHAT_WATCHDOG_JOB, payload: { messageId, part }, dedupeKey: `agent-chat-watchdog:${messageId}:${part}:${atMs}`, maxAttempts: 3, runAt: new Date(atMs) }, tx)
}

// ── what the parts wrote ────────────────────────────────────────────────────

/** The longest answer of a part that only says that all is done. */
const NOTHING_NEW_CHARS = 24

/** The answer's text with what its last part said: after the words of the parts before it. */
export function textOfParts(message: Pick<AgentChatMessageRow, 'text'>, work: StoredWork, ended: { status: string; text?: string | undefined }, brought: boolean): string {
  const before = message.text.slice(0, work.textAt).trimEnd()
  const last = (ended.text ?? message.text.slice(work.textAt)).replace(/\r\n?/g, '\n').trim()
  if (before === '') return last
  if (last === '' || (ended.status === 'done' && !brought && last.length <= NOTHING_NEW_CHARS)) return before
  return `${before}\n\n${last}`
}

const isNew = (work: StoredWork, seen: Seen) => seen.writes > work.seen.writes || seen.done > work.seen.done

/** The commits that all parts read. */
const commitsOf = (work: StoredWork, more: ReadonlyMap<string, string> | undefined): Record<string, string> => ({ ...work.commits, ...(more ? Object.fromEntries(more) : {}) })

// ── the end of a part ───────────────────────────────────────────────────────

export type GoesOn =
  /** The answer streams on: `next` for the runner, null while the part waits. */
  | { on: true; next: QueuedStart | null }
  /** The work ends, and why; `input` is how the answer ends then. */
  | { on: false; ended: AgentWorkEnd; needsUsd: number | null; work: StoredWork; input: PartEnded }

/** What becomes of the longer answer `message` (locked) when its part ends as `input` says. */
export async function goOnIn(env: AgentChatEnv, tx: OrgTx, chat: AgentChatRow, message: AgentChatMessageRow, work: StoredWork, input: PartEnded): Promise<GoesOn> {
  const nowMs = env.now()
  // a part whose runner said nothing at its end cost what it said last
  const partUsd = input.usage ? Math.max(0, input.usage.costUsd) : Math.max(0, (message.costUsd ?? work.spentUsd) - work.spentUsd)
  const there = progressOf(message)
  const seen: Seen = { ...there, began: there.began || there.writes > 0 || partUsd > 0 }
  const spentUsd = roundUsd(work.spentUsd + partUsd)
  const toolCalls = work.toolCalls + Math.max(0, input.usage?.toolCalls ?? 0)
  const lines = message.todo?.lines ?? []
  const next = afterPart(
    work,
    {
      status: input.status,
      errorCode: input.errorCode,
      partOver: input.partOver,
      asked: asksPerson(message),
      writingLeft: lines.some((l) => l.state === 'open' && plansToWrite([l.words])),
    },
    seen,
  )
  const all: PartEnded = {
    ...input,
    text: textOfParts(message, work, input, isNew(work, seen)),
    commits: new Map(Object.entries(commitsOf(work, input.commits))),
    usage: { ...(input.usage?.model !== undefined ? { model: input.usage.model } : message.model ? { model: message.model } : {}), costUsd: spentUsd, toolCalls },
  }
  const ends = (ended: AgentWorkEnd): GoesOn => ({ on: false, ended, needsUsd: ended === 'done' ? null : needsUsd(spentUsd, seen), work: { ...work, spentUsd, toolCalls }, input: all })
  if (input.workEnds) return ends(input.workEnds)
  if ('ends' in next) return ends(next.ends)
  // without a runner nothing goes on
  if (!env.startTurn) return ends('failed')

  const at = new Date(nowMs)
  const kept = await keepPart(tx, chat, message, work, input, all, at)
  const over: StoredWork = {
    ...work,
    part: work.part + 1,
    spentUsd,
    toolCalls,
    textAt: kept.text.length,
    helpersAt: message.helpers.length,
    seen: { writes: Math.max(seen.writes, kept.proposals.length), done: seen.done },
    quiet: next.quiet,
    failures: next.failures,
    commits: commitsOf(work, input.commits),
    ...(input.errorCode === 'lost' || input.errorCode === 'runner_unavailable' ? { takesOver: { costUsd: partUsd } } : { takesOver: undefined }),
  }
  const now = { ...message, text: kept.text, proposals: kept.proposals, costUsd: spentUsd, seq: kept.seq }
  // this server shuts down: another one starts the part
  const waitMs = next.goes === 'later' ? next.waitMs : input.queue === 'later' ? 1 : 0
  if (waitMs > 0) {
    const waitsUntil = nowMs + waitMs
    if (waitsUntil >= Date.parse(work.until)) return ends('time')
    await storePart(tx, chat, now, { ...over, waitsUntil: new Date(waitsUntil).toISOString() }, spentUsd, at)
    await enqueueWatch(tx, message.id, over.part, waitsUntil)
    return { on: true, next: null }
  }
  const started = await startPart(env, tx, chat, now, over, seen)
  return 'ends' in started ? ends(started.ends) : { on: true, next: started }
}

/** Keeps what the part made: its proposals out of the text, its steps and helpers ended. */
async function keepPart(tx: OrgTx, chat: AgentChatRow, message: AgentChatMessageRow, work: StoredWork, input: PartEnded, all: PartEnded, at: Date): Promise<{ text: string; proposals: AgentChatMessageRow['proposals']; seq: number }> {
  const found = input.status === 'done' ? extractAgentChatProposals(all.text ?? '') : { text: all.text ?? '', proposals: [] }
  const proposals = [...message.proposals, ...(await checkedProposals(tx, chat, found.proposals, message.proposals))]
  const before = message.text.slice(0, work.textAt).trimEnd()
  const text = found.text.trim()
  const steps = await endSteps(tx, message, { state: input.status === 'done' ? 'done' : 'stopped', at, ...(input.commits ? { commits: input.commits } : {}) })
  const helpers = await endHelpers(tx, { id: message.id, seq: message.seq + steps }, at)
  const seq = message.seq + steps + helpers + 1
  // the next part writes below, in a paragraph of its own
  const whole = text === '' ? before : fitText(text, AGENT_CHAT_LIMITS.textChars)
  const shown = whole === '' ? '' : `${whole}\n\n`
  await tx.named('specs.agent_chat.part_kept')`
    update spec_agent_chat_messages set text = ${shown}, proposals = ${JSON.stringify(proposals)}::text::jsonb, seq = ${seq},
      steps_seq = case when ${steps > 0} then ${message.seq + steps}::int else steps_seq end,
      helpers_seq = case when ${helpers > 0} then ${message.seq + steps + helpers}::int else helpers_seq end
    where id = ${message.id} and org_id = ${tx.orgId}`
  return { text: shown, proposals, seq }
}

/** Stores the part that runs, or waits, as the answer's: it may cost `maxCostUsd` in all. */
async function storePart(tx: OrgTx, chat: Pick<AgentChatRow, 'id'>, message: Pick<AgentChatMessageRow, 'id'>, work: StoredWork, maxCostUsd: number, at: Date): Promise<void> {
  const [row] = await tx.named('specs.agent_chat.part_stored')<{ seq: number }>`
    update spec_agent_chat_messages set work = ${JSON.stringify(work)}::text::jsonb, work_beat_at = ${at}, max_cost_usd = ${roundUsd(maxCostUsd)}, cost_usd = ${roundUsd(work.spentUsd)}, seq = seq + 1
    where id = ${message.id} and org_id = ${tx.orgId} and status = 'streaming' returning seq`
  if (row) await notifyAnswer(tx, chat.id, message.id, row.seq)
}

/** The least that a part has to have: of a short test's time as much as of an hour. */
const leastMs = (partMs: number) => Math.min(WORK_PART_MIN_MS, Math.round(partMs / 4))

/** Asks the clock and the money for the part that `work` describes, and stores it as the running one; or why it cannot run. */
async function startPart(env: AgentChatEnv, tx: OrgTx, chat: AgentChatRow, message: AgentChatMessageRow, work: StoredWork, seen: Seen): Promise<QueuedStart | { ends: AgentWorkEnd }> {
  // switched off meanwhile: an answer has one turn again, and this one had it
  if (!env.flagEnabled('specs.full_depth', { orgId: tx.orgId, userId: chat.userId })) return { ends: 'time' }
  const nowMs = env.now()
  const partMs = Math.min(partMsOf(env.config), Date.parse(work.until) - nowMs)
  if (partMs < leastMs(partMsOf(env.config))) return { ends: 'time' }
  const requestLeftUsd = work.maxCostUsd - work.spentUsd
  if (requestLeftUsd < WORK_PART_MIN_USD) return { ends: 'cost' }
  let hosted: boolean
  try {
    hosted = await turnOnHostedModel(env, tx, chat, chat.userId, (await refuseWhenNotReady(tx, chat.projectId, env.hostedModel)).hostedModel)
  } catch (err) {
    // the project's agent was switched off, or has no AI connection any more
    if (err instanceof ApiError) return { ends: 'failed' }
    throw err
  }
  await lockOrgAgentJobs(tx)
  if (await budgetEnded(tx, { userId: chat.userId, work: 'specs' })) return { ends: 'budget' }
  const { limitUsd } = await agentDayLimit(tx, env, hosted)
  const today = await agentDayCost(tx, tx.orgId, nowMs, { withRecovery: hosted })
  // the day has this answer as what it may cost now: what its parts cost counts, and the rest is asked for again
  const others = Math.max(0, today.spentUsd - (message.maxCostUsd ?? 0))
  const cap = capOfPart({ mostUsd: workflowCapsOf(env.config, work.kind).maxCostUsd, leastUsd: Math.max(WORK_PART_MIN_USD, env.config.chatMaxCostUsd), roomUsd: limitUsd - others - work.spentUsd, requestLeftUsd })
  if (cap === null) return { ends: 'day' }
  if (hosted) {
    try {
      await refusePastHostedPlanCap(env, tx, cap, null)
    } catch (err) {
      if (err instanceof ApiError) return { ends: 'plan' }
      throw err
    }
  }
  const { waitsUntil: _waited, takesOver, ...rest } = work
  const part: StoredWork = { ...rest, partAt: new Date(nowMs).toISOString(), partMs, partUsd: cap, seen: { writes: Math.max(seen.writes, work.seen.writes), done: seen.done } }
  await storePart(tx, chat, message, part, work.spentUsd + cap, new Date(nowMs))
  await enqueueWatch(tx, message.id, part.part, nowMs + WORK_WATCH_MS)
  const question = await questionOf(tx, message)
  if (question === null) return { ends: 'failed' }
  const turn: AgentChatTurnStart = {
    orgId: tx.orgId,
    projectId: chat.projectId,
    chatId: chat.id,
    userId: chat.userId,
    questionId: question,
    messageId: message.id,
    maxCostUsd: cap,
    timeoutMs: partMs,
    startedAt: nowMs,
    work: { part: part.part, since: Date.parse(part.startedAt), spentUsd: part.spentUsd, text: message.text, steps: message.stepCount, helpers: part.helpersAt, ...(takesOver ? { takesOver } : {}) },
  }
  return { turn, caps: { maxCostUsd: cap, timeoutMs: partMs, workflow: work.kind }, fellBack: false }
}

/** The person's message that the answer is to. */
async function questionOf(tx: OrgTx, answer: Pick<AgentChatMessageRow, 'id' | 'chatId' | 'createdAt'>): Promise<string | null> {
  const [row] = await tx.named('specs.agent_chat.question_of')<{ id: string }>`
    select id from spec_agent_chat_messages where org_id = ${tx.orgId} and chat_id = ${answer.chatId} and role = 'person' and steered_into is null and status = 'done'
      and (created_at, id) < (${answer.createdAt}, ${answer.id}::uuid) order by created_at desc, id desc limit 1`
  return row?.id ?? null
}

// ── looking after it ────────────────────────────────────────────────────────

/** How long work that got its place in the line may take to begin: the line gives it to another server twice in this time. */
const LINE_BEGINS_MS = 4 * 60_000

/** How an answer ends that waited for its next part, which cannot begin. */
const CODE_OF: Record<AgentWorkEnd, AgentChatErrorCode> = {
  done: 'turn_failed', stopped: 'turn_failed', time: 'timeout', cost: 'cost_limit', day: 'cost_limit', plan: 'plan_limit', budget: 'budget_ended', rights: 'turn_failed', signed_out: 'turn_failed', stuck: 'timeout', mistakes: 'mistakes', failed: 'runner_unavailable',
}
export const codeOfWorkEnd = (why: AgentWorkEnd): AgentChatErrorCode => CODE_OF[why]

/**
 * The watchdog's look at part `part` of a longer answer: starts it when its wait is over, ends it for a server that is gone (the next part begins
 * then), or looks again later. Null: nothing for the caller to do.
 */
export async function lookAfterWork(env: AgentChatEnv, tx: OrgTx, messageId: string, part: number): Promise<{ finished: FinishedTurn } | { next: QueuedStart } | null> {
  const message = await lockMessageAndChat(tx, messageId)
  if (message?.status !== 'streaming' || !isAtWork(message.work) || message.work.part !== part) return null
  const { work } = message
  const nowMs = env.now()
  if (work.waitsUntil) {
    if (nowMs < Date.parse(work.waitsUntil)) {
      await enqueueWatch(tx, messageId, part, Date.parse(work.waitsUntil))
      return null
    }
    const chat = await readChat(tx, message.chatId)
    if (!chat) return null
    const started = await startPart(env, tx, chat, message, work, progressOf(message))
    if (!('ends' in started)) return { next: started }
    const finished = await finishTurnIn(env, tx, message, { status: 'failed', errorCode: CODE_OF[started.ends], workEnds: started.ends })
    return finished && { finished }
  }
  // TIM-4: it waits in line for a workspace, or was just given one: the line starts it, and nobody holds it until then
  const inLine = await whereInLine(tx, chatSubject(messageId))
  if (inLine?.state === 'waiting' || (inLine?.startedAt && inLine.begunAt === null && nowMs - inLine.startedAt.getTime() < LINE_BEGINS_MS)) {
    await enqueueWatch(tx, messageId, part, nowMs + WORK_WATCH_MS)
    return null
  }
  const [held] = await tx.named('specs.agent_chat.work_held')<{ at: Date | null }>`
    select work_beat_at as at from spec_agent_chat_messages where id = ${messageId} and org_id = ${tx.orgId}`
  if (nowMs - (held?.at?.getTime() ?? 0) < WORK_GONE_MS) {
    await enqueueWatch(tx, messageId, part, nowMs + WORK_WATCH_MS)
    return null
  }
  const finished = await finishTurnIn(env, tx, message, { status: 'failed', errorCode: 'lost' })
  return finished && { finished }
}

/** The answer as it stands after a part went on. */
export async function answerNow(tx: OrgTx, chatId: string, messageId: string): Promise<{ chat: AgentChatRow; message: AgentChatMessageRow }> {
  const [chat, message] = [await readChat(tx, chatId), await readMessage(tx, messageId)]
  if (!chat || !message) throw new Error('spec_agent_chat_messages: the answer is gone')
  return { chat, message }
}

/**
 * Why the person of a longer answer may not go on writing: they may not suggest in the project any more, or signed out everywhere since it began (no
 * session of theirs is left, and one was ended meanwhile; a browser that was closed ends none). Null: nothing stands against it.
 */
export async function whyNotGoOn(env: Pick<AgentChatEnv, 'db' | 'now'>, turn: { orgId: string; projectId: string; userId: string }, since: Date): Promise<Extract<AgentWorkEnd, 'rights' | 'signed_out'> | null> {
  const may = await env.db.withOrg(
    turn.orgId,
    async (tx) => {
      const project = await findLiveProject(tx, turn.projectId)
      return project !== null && (await allowedSpecsActions(tx, { userId: turn.userId }, project)).allowed.includes('document.suggest')
    },
    { name: 'specs.agent_chat.work_rights' },
  )
  if (!may) return 'rights'
  const now = new Date(env.now())
  const out = await env.db.withUser(
    turn.userId,
    async (tx) => {
      const [row] = await tx.named('specs.agent_chat.work_signed_out')<{ live: boolean; ended: boolean }>`
        select exists (select 1 from user_sessions where user_id = ${turn.userId} and revoked_at is null and idle_expires_at > ${now} and absolute_expires_at > ${now}) as live,
          exists (select 1 from user_sessions where user_id = ${turn.userId} and revoked_at >= ${since}) as ended`
      return row !== undefined && !row.live && row.ended
    },
    { name: 'specs.agent_chat.work_signed_out' },
  )
  return out ? 'signed_out' : null
}
