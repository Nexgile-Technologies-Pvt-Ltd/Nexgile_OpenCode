/**
 * Ask the agent, AGT-9: a message the person sends while an answer of their chat streams waits for it (Queue) or goes
 * into it (Steer).
 *
 * - `storeWaiting`, in the send's transaction under the chat's lock (service.ts `sendMessage`): behind the kill switch
 *   `specs.agent_chat_queue` (403 `feature_disabled`); at most `AGENT_CHAT_LIMITS.queuedPerChat` messages wait in a
 *   chat (422 `limit_reached`, `details.limit` `queued_messages`); the chat keeps room for each waiting message and
 *   its answer (422 `chat_full`); a queued message counts as one of the person's answers of the day (429
 *   `rate_limited`). The question's own checks (its context, references, files and skill) were made as for any
 *   question. A queued message is stored `queued`, a steer `steering`, both with `queued_at` and `delivery`.
 * - `deliverSteer`, after that commit: the runner is asked to give the steer to the running turn (`env.steerTurn`,
 *   turns.ts, `specs:agentChatSteer`). Taken, the steer is `done` with `steered_into` the answer; not taken (the answer
 *   ended, the runner could not be reached, the turn could not take it), it waits as a queued message does, and when
 *   nothing streams any more it starts at once.
 * - `startQueuedIn`, in the transaction that ends an answer (service.ts `finishTurnIn`) or one of its own: the oldest
 *   waiting message starts its turn after the same checks as a question (service.ts `turnRoom`), and its `created_at`
 *   becomes that moment, so the chat reads in order. One that cannot start is `failed` with `error_code`
 *   `feature_disabled` (a kill switch is off), `runner_unavailable` (the project is gone or its agent is not ready) or
 *   `limit_reached` (the chat is full, or the person's answers or the organisation's cost of the day ran out), and the
 *   next one is tried. A steer still with the runner (`steering`, less than `STEER_WAIT_MS` old) holds the queue: its
 *   sender starts it.
 * - `removeQueued`: the owner takes back a message that waits, or one that could not start (404 for any other message,
 *   409 `not_queued` once it started or while it is with the runner); its files go back to the question box.
 * - The PLT-02 job `agent_chat.start_queued` starts a chat's waiting messages when the instance that should have could
 *   not: it was shutting down when the answer ended, or it went away while a steer was with the runner.
 *
 * Nothing here logs a message's text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { createJobQueue } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, type AgentChatDelivery, type AgentChatErrorCode, type AgentChatMessageContext, type AgentChatTask } from '@nexgile/platform-client'
import { renderAgentChatSteer } from '@nexgile/shared/specs/agent-chat-prompt'
import type { JobRegistry } from '../../jobs/registry.ts'
import { ApiError } from '../../http/errors.ts'
import { findLiveProject } from '../authz.ts'
import { attachToQuestion, messageAttachmentOf, type ChatAttachmentRow } from './attachments.ts'
import { configuredAgentChatEnv } from './env.ts'
import { chatRoomDecision } from './limits.ts'
import type { StoredReference } from './references.ts'
import { chatFull, invalid, refuseDailyTurns, startNext, storeAnswer, touchAsked, turnRoom, turnStartOf, type AgentChatEnv, type AgentChatTurnStart, type SentMessage } from './service.ts'
import { ownChat, readChat, readMessage, streamingMessage, taskColumn, type AgentChatMessageRow, type AgentChatRow } from './store.ts'
import { taskReads, type TurnCaps } from './workflow-caps.ts'

/** The PLT-02 job that starts a chat's waiting messages (payload `{ chatId }`). */
export const AGENT_CHAT_QUEUE_JOB = 'agent_chat.start_queued'
/** A steer the runner did not answer for this long waits as a queued message does (its sender went away). */
export const STEER_WAIT_MS = 60_000
/** The job runs this long after it was enqueued (the instance that enqueued it is shutting down, or a steer waits). */
const JOB_DELAY_MS = 5_000

/** Jobs are enqueued only in the transaction that needs them, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('Ask the agent enqueues its queue job in the transaction that needs it only')
    },
  }),
)

/** A waiting message's turn, stored with its answer; `startNext` (service.ts) hands it to the runner after the commit. */
export interface QueuedStart {
  turn: AgentChatTurnStart
  caps: TurnCaps
  fellBack: boolean
}

interface WaitingRow {
  id: string
  status: 'queued' | 'steering'
  queuedAt: Date
  skillIds: string[]
  /** GRN-7: a Plan first question waits as one. */
  planOnly: boolean
  /** The long tool its button asked for. */
  task: AgentChatTask | null
  text: string
}

/** The chat's waiting messages, oldest first. */
async function waitingMessages(tx: OrgTx, chatId: string): Promise<WaitingRow[]> {
  return tx.named('specs.agent_chat.waiting')<WaitingRow>`
    select id, status, queued_at as "queuedAt", skill_ids as "skillIds", plan_only as "planOnly", ${taskColumn(tx)}, text from spec_agent_chat_messages
    where org_id = ${tx.orgId} and chat_id = ${chatId} and status in ('queued', 'steering')
    order by queued_at, id`
}

/** PLT-02's job that starts the chat's waiting messages in a little while (deduplicated per chat and moment). */
export async function enqueueQueueStart(tx: OrgTx, chatId: string, nowMs: number, delayMs = JOB_DELAY_MS): Promise<void> {
  const runAt = new Date(nowMs + delayMs)
  await IN_TX.enqueue({ kind: AGENT_CHAT_QUEUE_JOB, payload: { chatId }, dedupeKey: `agent-chat-queue:${chatId}:${runAt.getTime()}`, maxAttempts: 3, runAt }, tx)
}

// ── a message that waits ────────────────────────────────────────────────────

export interface WaitingInput {
  userId: string
  /** The person's chat, locked; an answer of it streams. */
  chat: AgentChatRow
  delivery: AgentChatDelivery
  text: string
  context: AgentChatMessageContext | null
  references: readonly StoredReference[]
  attachments: readonly ChatAttachmentRow[]
  skillIds: readonly string[]
  /** GRN-7: a Plan first question (checked by the send); never a steer. */
  planOnly: boolean
  /** The long tool that the button's request is for; never a steer. */
  task: AgentChatTask | null
}

/** Stores a message sent while an answer streams (the send's transaction, under the chat's lock). */
export async function storeWaiting(env: AgentChatEnv, tx: OrgTx, input: WaitingInput): Promise<{ chat: AgentChatRow; question: AgentChatMessageRow; answer: AgentChatMessageRow; delivery: AgentChatDelivery }> {
  const { chat, userId } = input
  if (!env.flagEnabled('specs.agent_chat_queue', { orgId: tx.orgId, userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat_queue' } })
  // the chat's lock holds the answer streaming: every end of an answer touches its chat (service.ts `finishTurnIn`)
  const answer = await streamingMessage(tx, chat.id)
  if (!answer) throw new ApiError('turn_in_progress', 'An answer of this chat is still streaming.')
  // LIV-6: nothing goes into the summary with which a chat begins: the message waits for it
  const delivery: AgentChatDelivery = answer.isSummary ? 'queue' : input.delivery
  const steer = delivery === 'steer'
  if (input.delivery === 'steer' && (input.references.length > 0 || input.attachments.length > 0 || input.skillIds.length > 0 || input.planOnly || input.task !== null)) throw invalid('body.delivery', 'a steer is text only')
  const waiting = (await waitingMessages(tx, chat.id)).length
  const max = AGENT_CHAT_LIMITS.queuedPerChat
  if (waiting >= max) throw new ApiError('limit_reached', `At most ${max} messages can wait for an answer in a chat.`, { details: { limit: 'queued_messages', max } })
  // room for each waiting message and its answer, this one's too (a steer that cannot be delivered waits as well)
  if (!chatRoomDecision(chat.messageCount + waiting)) throw chatFull()
  const nowMs = env.now()
  // a queued message is one more answer of the person's day (checked again when it starts)
  if (!steer) await refuseDailyTurns(env, tx, userId, nowMs, waiting)
  const id = Bun.randomUUIDv7()
  const at = new Date(nowMs)
  await tx.named('specs.agent_chat.insert_waiting')`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, delivery, context, refs, attachments, skill_ids, skill_reads, plan_only, queued_at, created_at)
    values (${id}, ${tx.orgId}, ${chat.id}, 'person', ${input.text}, ${steer ? 'steering' : 'queued'}, ${delivery},
            ${JSON.stringify(steer ? {} : (input.context ?? {}))}::text::jsonb,
            ${input.references.length > 0 ? JSON.stringify(input.references) : null}::text::jsonb,
            ${input.attachments.length > 0 ? JSON.stringify(input.attachments.map(messageAttachmentOf)) : null}::text::jsonb,
            ${`{${input.skillIds.join(',')}}`}::uuid[], ${taskReads(input.task)}::text::jsonb, ${input.planOnly}, ${at}, ${at})`
  await attachToQuestion(tx, id, input.attachments)
  // a steer whose sender goes away before the runner answered is started by this job (a no-op otherwise)
  if (steer) await enqueueQueueStart(tx, chat.id, nowMs, STEER_WAIT_MS + JOB_DELAY_MS)
  await touchAsked(tx, chat.id, at)
  const question = await readMessage(tx, id)
  const updated = await readChat(tx, chat.id)
  if (!question || !updated) throw new Error('spec_agent_chat_messages: the insert returned no row')
  return { chat: updated, question, answer, delivery }
}

/** After the commit of a steer: the runner is asked to take it into the answer; it waits when the turn cannot. */
export async function deliverSteer(env: AgentChatEnv, orgId: string, userId: string, stored: { chat: AgentChatRow; question: AgentChatMessageRow; answer: AgentChatMessageRow }): Promise<SentMessage> {
  const ids = { org_id: orgId, chat_id: stored.chat.id, message_id: stored.question.id }
  let steered = false
  if (env.steerTurn) {
    try {
      steered = await env.steerTurn({ orgId, chatId: stored.chat.id, messageId: stored.answer.id, userId, text: renderAgentChatSteer(stored.question.text) })
    } catch (err) {
      env.logger.info('Ask the agent: the steer did not reach the runner; it waits', { event: 'specs.agent_chat.steer_unsent', ...ids, reason: (err as { reason?: string }).reason ?? (err instanceof Error ? err.name : 'error') })
    }
  }
  const out = await env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await readChat(tx, stored.chat.id, { lock: true })
      const question = await readMessage(tx, stored.question.id, { lock: true })
      // started meanwhile by the job (the runner took more than a minute), or the chat was deleted
      if (!chat || !question || question.status !== 'steering') return { chat, question, next: null }
      const at = new Date(env.now())
      if (steered) {
        await tx.named('specs.agent_chat.steered')`
          update spec_agent_chat_messages set status = 'done', steered_into = ${stored.answer.id}, finished_at = ${at}
          where id = ${question.id} and org_id = ${tx.orgId}`
        return { chat, question: await readMessage(tx, question.id), next: null }
      }
      await tx.named('specs.agent_chat.steer_waits')`
        update spec_agent_chat_messages set status = 'queued' where id = ${question.id} and org_id = ${tx.orgId}`
      // the answer ended while the runner was asked (its end left the steer to this call): the queue starts now
      const next = chat.deletedAt ? null : await startQueuedIn(env, tx, chat.id)
      return { chat: await readChat(tx, chat.id), question: await readMessage(tx, question.id), next }
    },
    { userId, name: 'specs.agent_chat.steer' },
  )
  env.logger.info(steered ? 'Ask the agent steer delivered into the answer' : 'Ask the agent steer waits for the answer', { event: steered ? 'specs.agent_chat.steered' : 'specs.agent_chat.steer_waits', ...ids })
  startNext(env, out.next)
  const question = out.question ?? stored.question
  const startedHere = out.next !== null && out.next.turn.questionId === question.id
  let answer = stored.answer
  if (startedHere && out.next) {
    const started = await env.db.withOrg(orgId, (tx) => readMessage(tx, out.next!.turn.messageId), { name: 'specs.agent_chat.steer_answer' })
    if (started) answer = started
  }
  return { chat: out.chat ?? stored.chat, question, answer, delivered: steered ? 'steered' : startedHere ? 'started' : 'queued' }
}

// ── starting what waited ────────────────────────────────────────────────────

/** Why a waiting message could not start, as its `error_code`. */
function refusalCode(err: ApiError): AgentChatErrorCode {
  if (err.code === 'feature_disabled') return 'feature_disabled'
  if (err.code === 'chat_full' || err.code === 'rate_limited' || err.code === 'quota_exceeded' || err.code === 'limit_reached') return 'limit_reached'
  return 'runner_unavailable'
}

/**
 * Starts the oldest message that waits in the chat, when nothing streams there (the caller's transaction; the chat is
 * locked here). Null when nothing started: none waits, an answer streams, a steer is still with the runner, or every
 * waiting message was refused (each `failed`).
 */
export async function startQueuedIn(env: AgentChatEnv, tx: OrgTx, chatId: string): Promise<QueuedStart | null> {
  const chat = await readChat(tx, chatId, { lock: true })
  if (!chat || chat.deletedAt || chat.streaming) return null
  const nowMs = env.now()
  for (const next of await waitingMessages(tx, chat.id)) {
    // a steer with the runner holds the queue (its sender starts it), unless its sender went away
    if (next.status === 'steering' && nowMs - next.queuedAt.getTime() < STEER_WAIT_MS) return null
    const at = new Date(nowMs)
    try {
      if (!env.flagEnabled('specs.agent_chat', { orgId: tx.orgId, userId: chat.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat' } })
      if (!env.flagEnabled('specs.agent_chat_queue', { orgId: tx.orgId, userId: chat.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat_queue' } })
      // GRN-7: a Plan first question waits for its own kill switch too (it would otherwise run with writes)
      if (next.planOnly && !env.flagEnabled('specs.agent_plan_first', { orgId: tx.orgId, userId: chat.userId })) {
        throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_plan_first' } })
      }
      if (!(await findLiveProject(tx, chat.projectId))) throw new ApiError('not_found')
      // the chat as it is now: this message is in its count already
      const now = (await readChat(tx, chat.id)) ?? chat
      const { caps, fellBack } = await turnRoom(env, tx, now, chat.userId, next.skillIds[0] ?? null, nowMs, { stored: 1, plans: next.planOnly, planOnly: next.planOnly, task: next.task, text: next.text })
      const answerId = Bun.randomUUIDv7()
      await tx.named('specs.agent_chat.queued_starts')`
        update spec_agent_chat_messages set status = 'done', created_at = ${at}, finished_at = ${at}
        where id = ${next.id} and org_id = ${tx.orgId}`
      await storeAnswer(env, tx, chat.id, answerId, caps, nowMs, { planOnly: next.planOnly })
      await tx.named('specs.agent_chat.touch_queued')`update spec_agent_chats set updated_at = ${at} where id = ${chat.id} and org_id = ${tx.orgId}`
      env.logger.info('Ask the agent waiting message starts its turn', { event: 'specs.agent_chat.queued_started', org_id: tx.orgId, chat_id: chat.id, message_id: next.id, answer_id: answerId })
      return { turn: turnStartOf(tx.orgId, chat, chat.userId, next.id, answerId, caps, nowMs), caps, fellBack }
    } catch (err) {
      if (!(err instanceof ApiError)) throw err
      const code = refusalCode(err)
      await tx.named('specs.agent_chat.queued_refused')`
        update spec_agent_chat_messages set status = 'failed', error_code = ${code}, created_at = ${at}, finished_at = ${at}
        where id = ${next.id} and org_id = ${tx.orgId}`
      env.logger.info('Ask the agent waiting message could not start', { event: 'specs.agent_chat.queued_refused', org_id: tx.orgId, chat_id: chat.id, message_id: next.id, error_code: code, refusal: err.code })
    }
  }
  return null
}

/** `startQueuedIn` in its own transaction, then the turn handed to the runner (the job; tests). */
export async function startQueued(env: AgentChatEnv, orgId: string, chatId: string): Promise<QueuedStart | null> {
  const next = await env.db.withOrg(orgId, (tx) => startQueuedIn(env, tx, chatId), { name: 'specs.agent_chat.start_queued' })
  startNext(env, next)
  return next
}

// ── removing one ────────────────────────────────────────────────────────────

/**
 * The owner removes a message that waits for the answer, or one that could not start: 404 for anything but a message
 * of theirs in the chat that was sent while an answer streamed, 409 `not_queued` once it started or while the runner
 * is asked to take it. Its files go back to the question box. Allowed whatever the kill switches say.
 */
export async function removeQueued(env: AgentChatEnv, orgId: string, userId: string, chatId: string, messageId: string): Promise<{ projectId: string }> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, userId, { lock: true })
      const message = await readMessage(tx, messageId, { lock: true })
      if (!message || message.chatId !== chat.id || message.role !== 'person' || !message.delivery) throw new ApiError('not_found')
      if (message.status !== 'queued' && message.status !== 'failed') throw new ApiError('not_queued')
      await tx.named('specs.agent_chat.queued_files_back')`
        update spec_agent_chat_attachments set message_id = null where org_id = ${tx.orgId} and message_id = ${message.id}`
      await tx.named('specs.agent_chat.queued_remove')`delete from spec_agent_chat_messages where id = ${message.id} and org_id = ${tx.orgId}`
      return { projectId: chat.projectId }
    },
    { userId, name: 'specs.agent_chat.remove_queued' },
  )
}

// ── the job ─────────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The worker's `agent_chat.start_queued`: the chat's oldest waiting message starts when nothing streams there.
 * `shuttingDown` (turns.ts): an instance that shuts down leaves the job to another one (it fails and is retried).
 */
export function registerAgentChatQueueJob(registry: JobRegistry, shuttingDown: () => boolean): void {
  if (registry.has(AGENT_CHAT_QUEUE_JOB)) return
  registry.register(AGENT_CHAT_QUEUE_JOB, {
    samplePayload: { chatId: '01a2273d-97a2-7000-9e62-918f72541c99' },
    maxAttempts: 3,
    async handler(payload, ctx) {
      const chatId = String(payload.chatId ?? '').toLowerCase()
      if (!ctx.orgId || !UUID.test(chatId)) return
      if (shuttingDown()) throw new Error('This instance shuts down: another one starts the chat\'s waiting messages')
      const env = configuredAgentChatEnv()
      if (!env) throw new Error('Ask the agent is not configured in this process (configureAgentChat)')
      await startQueued(env, ctx.orgId, chatId)
    },
  })
}
