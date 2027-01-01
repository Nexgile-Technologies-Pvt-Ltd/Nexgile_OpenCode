/**
 * The chat with Studio's assistant (STU-3, docs/agents/assistant.md): a person writes, and the assistant answers in the workspace that it
 * has for the whole organisation (turns.ts). What it proposes lies in the draft of the chat (draft.ts), and only the person takes it.
 *
 * - One answer at a time in a chat. It has the time and the cost of a chat of Specs that runs a workflow (`SPECS_AGENT_CHAT_WORKFLOW_*`),
 *   counts in the person's answers of the day, and shares the organisation's cost of the day with the agents of Specs.
 * - Stop ends the answer in the database first, so the page shows it at once, and then tells the runner. What is there stays.
 * - A deleted chat is gone for the person at once, and for good a day later: what its answers cost counts until then.
 * - Nothing here logs or audits a text: ids, counts, the status and the cost.
 */
import type { GroupsOn } from '@nexgile/agent-spec/new-parts'
import { sqlState, type Db, type OrgTx } from '@nexgile/db'
import { STUDIO_ASSISTANT_LIMITS as L, type AgentChatAnswers, type AgentReadiness, type StudioAnswerError, type StudioChatSend, type StudioChatSent } from '@nexgile/platform-client'
import { renderAgentChatAnswers } from '@nexgile/shared/specs/agent-chat-prompt'
import type { z } from 'zod'
import type { SpecsAgentConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { defaultConnectionFacts } from '../../modules/ai-settings/service.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { studioSubject } from '../../modules/runners/line/work.ts'
import type { UsageRecorder } from '../../modules/usage/record.ts'
import type { Logger } from '../../observability/logger.ts'
import { dailyTurnsDecision } from '../../specs/agent-chat/limits.ts'
import { checkedAnswers } from '../../specs/agent-chat/questions.ts'
import { readOwnAgentLimits } from '../../agent-limits/limits.ts'
import { agentDayCost, dailyCostDecision, dayCostRefusal, lockOrgAgentJobs, utcDay } from '../../specs/agent-jobs/limits.ts'
import { decideReadiness } from '../../specs/agent-jobs/readiness.ts'
import { refuseChange } from '../branches/check.ts'
import { openProject, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { takeDocuments } from './documents.ts'
import { bringUpToDate, noteOutdated } from './draft.ts'
import {
  answersSince, chatJson, countMessages, endAnswer, findChat, findMessage, insertAnswer, insertChat, insertMessage, keepFinalCost, lastAnswer, lastProposals, listChats, lockChat, lockChats, markChatDeleted, messageJson, touchChat,
  type ChatPurpose, type ChatRow, type MessageRow,
} from './store.ts'
import { requireBudget } from '../../modules/usage/budget-gate.ts'

export const STUDIO_WATCHDOG_JOB = 'studio.assistant.watchdog'
/** The watchdog looks this long after the time of an answer. The instance that holds it ends it half a minute after that time. */
export const WATCHDOG_AFTER_MS = 120_000

/** What a turn needs to know. */
export interface AssistantTurn {
  orgId: string
  projectId: string
  chatId: string
  /** The answer. */
  messageId: string
  userId: string
  maxCostUsd: number
  timeoutMs: number
}
export type AnswerRef = Pick<AssistantTurn, 'orgId' | 'chatId' | 'messageId' | 'userId'>

export interface AssistantEnv extends StudioEnv {
  db: Db
  logger: Logger
  config: Pick<SpecsAgentConfig, 'chatMaxCostUsd' | 'chatWorkflowMaxCostUsd' | 'chatWorkflowTimeoutMs' | 'chatTurnsPerPersonPerDay' | 'orgDailyCostUsd'>
  usage?: UsageRecorder
  /** The new parts that are switched on for the person (`studio.gaps.<group>`): the assistant writes nothing of the others. */
  groupsOn: (orgId: string, userId: string) => GroupsOn
  /** Hands a stored answer to the runner, after the commit. */
  startTurn: (turn: AssistantTurn) => void
  /** Tells the runner to stop an answer that has ended. Never throws. */
  stopTurn: (answer: AnswerRef) => void
}

export type AssistantActor = StudioActor & { userId: string }
type Sending = z.output<typeof StudioChatSend>

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const usd = (amount: number): number => Math.round(amount * 10_000) / 10_000

/** The person's own chat about this project. Everything else is 404. */
export async function ownChat(tx: OrgTx, userId: string, projectId: string, chatId: string): Promise<ChatRow> {
  await openProject(tx, projectId)
  const chat = await findChat(tx, chatId)
  if (!chat || chat.userId !== userId || chat.projectId !== projectId || chat.purpose !== null) throw new ApiError('not_found', 'There is no such chat.')
  return chat
}

/** Whether the assistant has an AI connection that it can work with. Nexgile's own model is not offered to it. */
export async function assistantReadiness(tx: OrgTx, canFix: boolean): Promise<AgentReadiness> {
  const [workspace] = await tx.named('studio.assistant.own_workspace')<{ id: string }>`
    select id from workspaces where org_id = ${tx.orgId} and kind = 'studio_agent' and desired_state <> 'deleted' and state <> 'deleted' order by created_at limit 1`
  return decideReadiness({ flagOn: true, connection: await defaultConnectionFacts(tx, workspace?.id ?? null) }, canFix)
}

export async function overview(tx: OrgTx, userId: string, projectId: string, canFix: boolean) {
  await openProject(tx, projectId)
  return { readiness: await assistantReadiness(tx, canFix), chats: (await listChats(tx, projectId, userId)).map(chatJson), proposed: await lastProposals(tx, projectId, userId) }
}

// ── writing to it ────────────────────────────────────────────────────────────

/** What one answer may cost now, held for it until it ends. Refused when the day has no room for it. */
async function room(env: AssistantEnv, tx: OrgTx, userId: string, now: number): Promise<number> {
  await lockOrgAgentJobs(tx)
  const { own } = await readOwnAgentLimits(tx)
  const limit = own.answersPerPerson ?? env.config.chatTurnsPerPersonPerDay
  const dayUsd = own.specsDayUsd ?? env.config.orgDailyCostUsd
  const turns = dailyTurnsDecision(await answersSince(tx, userId, utcDay(now).start), limit, now)
  if (!turns.allowed) {
    throw new ApiError('rate_limited', undefined, {
      headers: { 'Retry-After': String(turns.retryAfterSeconds) },
      details: { retryAfterSeconds: turns.retryAfterSeconds, limit, resetsAt: turns.resetsAt.toISOString() },
    })
  }
  await requireBudget(tx, { userId, work: 'studio' })
  const today = await agentDayCost(tx, tx.orgId, now)
  if (dailyCostDecision(today.spentUsd, env.config.chatWorkflowMaxCostUsd, dayUsd, now).allowed) return env.config.chatWorkflowMaxCostUsd
  // near the end of the day's cost an answer is a small one
  const small = dailyCostDecision(today.spentUsd, env.config.chatMaxCostUsd, dayUsd, now, today.heldUsd)
  if (small.allowed) return env.config.chatMaxCostUsd
  throw dayCostRefusal("The organisation's agents reached today's cost limit.", small, true)
}

const oneLine = (text: string): string => text.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/ +/g, ' ').trim()
const titleOf = (text: string): string => {
  const line = [...oneLine(text)]
  return (line.length <= L.titleChars ? line.join('') : `${line.slice(0, L.titleChars - 1).join('').trimEnd()}…`) || '…'
}

/** What the person wrote, or the answers to the card that is the chat's last message, as their words. */
async function wordsOf(tx: OrgTx, chat: ChatRow | null, body: Sending): Promise<{ text: string; answers: AgentChatAnswers | null }> {
  if (body.answers) {
    const card = chat && (await lastAnswer(tx, chat.id))
    if (!card?.questions || card.id !== body.answers.messageId || card.status !== 'done') throw new ApiError('questions_closed')
    const answers = checkedAnswers(card.questions, body.answers)
    return { text: renderAgentChatAnswers(card.questions, answers), answers }
  }
  const text = (body.text ?? '').replace(/\r\n?/g, '\n').toWellFormed().replaceAll('\0', '')
  if (!text.trim()) throw invalid('body.text', 'must not be empty')
  if ([...text].length > L.messageChars) throw invalid('body.text', `must be at most ${L.messageChars} characters`)
  return { text, answers: null }
}

/** Stores the message and an answer that begins, and then starts it. Without `chatId` it is the first message of a new chat. */
export async function send(env: AssistantEnv, orgId: string, actor: AssistantActor, projectId: string, chatId: string | null, body: Sending): Promise<StudioChatSent> {
  const { sent, turn } = await env.db.withOrg(
    orgId,
    async (tx) => {
      let chat = chatId === null ? null : await ownChat(tx, actor.userId, projectId, chatId)
      if (chat) {
        await lockChat(tx, chat.id)
        // read again: somebody may have sent, stopped or deleted while this waited
        chat = await ownChat(tx, actor.userId, projectId, chat.id)
        if (chat.busy) throw new ApiError('turn_in_progress', 'The assistant still answers. Stop it, or wait until it is done.')
        if ((await countMessages(tx, chat.id)) + 2 > L.messages) throw new ApiError('chat_full', 'This chat is full. Start a new one.', { details: { max: L.messages } })
      } else {
        // two windows that begin a chat at once are counted one after the other
        await lockChats(tx, projectId, actor.userId)
        if ((await listChats(tx, projectId, actor.userId)).length >= L.chats) {
          throw new ApiError('limit_reached', `You can have at most ${L.chats} chats about a project. Delete one that you do not need.`, { details: { limit: 'studio_chats', max: L.chats } })
        }
      }
      const project = await openProject(tx, projectId)
      // an answer costs money, and nothing of it could be taken
      await refuseChange(env, tx, actor, projectId, 'project')
      const words = await wordsOf(tx, chat, body)
      // DSI-6: what the organisation's rules about personal data refuse is refused, and what they mask is hidden
      const text = await enforceText(tx, words.text, words.answers ? L.answerChars : L.messageChars)
      const { maxCostUsd, at } = await roomFor(env, tx, actor.userId)
      const id = chat?.id ?? Bun.randomUUIDv7()
      if (!chat) await insertChat(tx, { id, projectId, userId: actor.userId, title: titleOf(text), at })
      // the assistant looks at the project as it is now, and hears which of its changes others overtook
      await noteOutdated(tx, id, (await bringUpToDate(tx, project, id, at)).outdated, at)
      const messageId = Bun.randomUUIDv7()
      await insertMessage(tx, { id: messageId, chatId: id, role: 'person', text, answers: words.answers, at })
      if (body.documents) await takeDocuments(tx, { projectId, userId: actor.userId, chatId: id, messageId, ids: body.documents })
      const turn = await beginAnswer(env, tx, { projectId, chatId: id, userId: actor.userId, maxCostUsd, at })
      const [message, answer] = [await findMessage(tx, messageId), await findMessage(tx, turn.messageId)]
      return { turn, sent: { chat: chatJson((await findChat(tx, id))!), message: messageJson(message!), answer: messageJson(answer!) } }
    },
    { userId: actor.userId, name: 'studio.assistant.send' },
  )
  startAnswer(env, turn)
  return sent
}

/** Refused without a connection to a model, and when the person or the day has no room for another answer. */
async function roomFor(env: AssistantEnv, tx: OrgTx, userId: string): Promise<{ maxCostUsd: number; at: Date }> {
  const readiness = await assistantReadiness(tx, false)
  if (!readiness.ready) throw new ApiError('agent_not_ready', undefined, { details: { reason: readiness.reason } })
  const now = env.now()
  return { maxCostUsd: await room(env, tx, userId, now), at: new Date(now) }
}

/** Stores an answer that begins, with the job that ends it when the instance that writes it goes away. */
async function beginAnswer(env: AssistantEnv, tx: OrgTx, { at, ...of }: Pick<AssistantTurn, 'projectId' | 'chatId' | 'userId' | 'maxCostUsd'> & { at: Date }): Promise<AssistantTurn> {
  const turn: AssistantTurn = { orgId: tx.orgId, ...of, messageId: Bun.randomUUIDv7(), timeoutMs: env.config.chatWorkflowTimeoutMs }
  const { messageId, chatId, maxCostUsd } = turn
  try {
    await insertAnswer(tx, { id: messageId, chatId, maxCostUsd, at })
  } catch (error) {
    if (sqlState(error) === '23505') throw new ApiError('turn_in_progress')
    throw error
  }
  await touchChat(tx, chatId, at)
  await env.queue.enqueue({ kind: STUDIO_WATCHDOG_JOB, payload: { messageId }, dedupeKey: `${STUDIO_WATCHDOG_JOB}:${messageId}`, maxAttempts: 3, runAt: new Date(at.getTime() + turn.timeoutMs + WATCHDOG_AFTER_MS) }, tx)
  return turn
}

/** After the commit. */
export function startAnswer(env: AssistantEnv, turn: AssistantTurn): void {
  env.logger.info('Studio assistant: an answer starts', { event: 'studio.assistant.started', org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId, max_cost_usd: turn.maxCostUsd })
  env.startTurn(turn)
}

/**
 * Work of a model for a person that is no conversation: an answer in a chat of its own, which no list has. So it has the limits, the place in line and the
 * record of every other answer. The caller hands it to `startAnswer` after the commit.
 */
export async function beginWork(env: AssistantEnv, tx: OrgTx, actor: AssistantActor, projectId: string, { purpose, title }: { purpose: ChatPurpose; title: string }): Promise<AssistantTurn> {
  const { maxCostUsd, at } = await roomFor(env, tx, actor.userId)
  const chatId = Bun.randomUUIDv7()
  await insertChat(tx, { id: chatId, projectId, userId: actor.userId, title: titleOf(title), at, purpose })
  return beginAnswer(env, tx, { projectId, chatId, userId: actor.userId, maxCostUsd, at })
}

/** Ends the answer of such work, whoever asked for it. */
export async function stopWork(env: AssistantEnv, orgId: string, messageId: string): Promise<boolean> {
  const ended = await finish(env, orgId, messageId, { status: 'canceled' })
  if (!ended) return false
  const chat = await env.db.withOrg(orgId, (tx) => findChat(tx, ended.chatId), { name: 'studio.assistant.stopped_of' })
  if (chat) env.stopTurn({ orgId, chatId: chat.id, messageId, userId: chat.userId })
  return true
}

// ── the end of an answer ─────────────────────────────────────────────────────

export interface TurnUsage {
  costUsd: number
  model?: string | null
}

export interface TurnEnd {
  status: 'done' | 'failed' | 'canceled'
  errorCode?: StudioAnswerError
  /** The whole answer, when the runner says it. */
  text?: string
  usage?: TurnUsage | null
}

/** Ends an answer that is still written, in the caller's transaction. Null: it ended before. */
async function finishIn(env: AssistantEnv, tx: OrgTx, messageId: string, end: TurnEnd): Promise<MessageRow | null> {
  const found = await findMessage(tx, messageId)
  if (found?.status !== 'streaming') return null
  await lockChat(tx, found.chatId)
  // read under the lock: a proposal may have counted a round meanwhile
  const message = await findMessage(tx, messageId)
  const chat = await findChat(tx, found.chatId)
  if (message?.status !== 'streaming') return null
  const at = new Date(env.now())
  const errorCode = end.status === 'done' ? null : (end.errorCode ?? (end.status === 'failed' ? 'turn_failed' : null))
  const ended = await endAnswer(tx, message.chatId, message.id, {
    status: end.status, errorCode, text: (end.text ?? message.text).replace(/\r\n?/g, '\n').toWellFormed().replaceAll('\0', ''), model: end.usage?.model ? oneLine(end.usage.model).slice(0, 200) : null,
    costUsd: end.usage ? usd(Math.max(0, end.usage.costUsd)) : null, at,
  })
  await leaveLine(tx, studioSubject(message.id), at)
  if (!ended || !chat) return ended
  const { costUsd } = ended
  await env.audit.record(
    {
      action: 'studio.assistant.answered',
      orgId: tx.orgId,
      actor: { type: 'user', id: chat.userId },
      target: { type: 'studio_project', id: chat.projectId },
      outcome: 'success',
      details: {
        chatId: chat.id, messageId: ended.id, status: end.status, ...(errorCode && { errorCode }), ...(costUsd !== null && { costUsd }),
        rounds: ended.rounds, questions: ended.questions?.length ?? 0, durationMs: Math.max(0, at.getTime() - ended.createdAt.getTime()),
      },
    },
    tx,
  )
  // an answer that reached a model
  if (env.usage && (end.status === 'done' || costUsd !== null)) {
    await env.usage.record(tx, { meter: 'studio.assistant_answers', quantity: 1, occurredAt: at, userId: chat.userId, dimensions: { projectId: chat.projectId }, source: 'studio-assistant', idempotencyKey: `studio-assistant-answer:${ended.id}` })
  }
  return ended
}

function logEnd(env: AssistantEnv, orgId: string, answer: MessageRow): void {
  env.logger.info('Studio assistant: an answer ended', {
    event: 'studio.assistant.answered', org_id: orgId, chat_id: answer.chatId, message_id: answer.id, status: answer.status, error_code: answer.errorCode, cost_usd: answer.costUsd, rounds: answer.rounds,
    duration_ms: (answer.finishedAt?.getTime() ?? 0) - answer.createdAt.getTime(),
  })
}

export async function finish(env: AssistantEnv, orgId: string, messageId: string, end: TurnEnd): Promise<MessageRow | null> {
  const ended = await env.db.withOrg(orgId, (tx) => finishIn(env, tx, messageId, end), { name: 'studio.assistant.finish' })
  if (ended) logEnd(env, orgId, ended)
  return ended
}

/** What the runner says that an answer cost, when it ended before the runner knew it: a person stopped it. */
export async function costOfEnded(env: AssistantEnv, orgId: string, messageId: string, { costUsd }: TurnUsage): Promise<void> {
  await env.db.withOrg(orgId, (tx) => keepFinalCost(tx, messageId, usd(Math.max(0, costUsd))), { name: 'studio.assistant.final_cost' })
}

export async function stop(env: AssistantEnv, orgId: string, actor: AssistantActor, projectId: string, chatId: string): Promise<MessageRow | null> {
  const ended = await env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, actor.userId, projectId, chatId)
      const answer = await lastAnswer(tx, chat.id)
      return answer && finishIn(env, tx, answer.id, { status: 'canceled' })
    },
    { userId: actor.userId, name: 'studio.assistant.stop' },
  )
  if (!ended) return null
  logEnd(env, orgId, ended)
  env.stopTurn({ orgId, chatId, messageId: ended.id, userId: actor.userId })
  return ended
}

export async function deleteChat(env: AssistantEnv, orgId: string, actor: AssistantActor, projectId: string, chatId: string): Promise<void> {
  const ended = await env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, actor.userId, projectId, chatId)
      const answer = await lastAnswer(tx, chat.id)
      const ended = answer && (await finishIn(env, tx, answer.id, { status: 'canceled' }))
      await markChatDeleted(tx, chat.id, new Date(env.now()))
      await env.audit.record(
        { action: 'studio.assistant.chat_deleted', orgId, actor: actor.audit, target: { type: 'studio_project', id: projectId }, outcome: 'success', details: { chatId, messages: await countMessages(tx, chat.id) }, ...actor.meta },
        tx,
      )
      return ended
    },
    { userId: actor.userId, name: 'studio.assistant.delete' },
  )
  if (!ended) return
  logEnd(env, orgId, ended)
  env.stopTurn({ orgId, chatId, messageId: ended.id, userId: actor.userId })
}
