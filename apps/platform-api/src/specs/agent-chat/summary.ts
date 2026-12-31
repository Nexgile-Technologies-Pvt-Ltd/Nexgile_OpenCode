/**
 * LIV-6: how much of a chat its agent still knows, and going on in a new chat.
 *
 * - `readMemory`: the ring at the chat's menu and the line above which the agent reads nothing. It reads the chat as the prompt of the
 *   next answer is made: for the model that answers, without the files a label or the person keeps from it, through
 *   `conversation.ts` and the prompt's own `agentChatMemoryOf`. So the ring says what the agent gets, not a guess of it.
 * - `goOnInNewChat`: a new chat of the same person that goes on from this one. Its first question and answer are the summary
 *   (`is_summary`), an answer like any other: the same checks and limits (`turnRoom`), one of the person's answers of the day, its
 *   cost, its watchdog, its stream. The project's quick model writes it (turns.ts `connectionOf`), from the prompt of
 *   `summary-turn.ts`. The old chat stays as it is. Under its lock the new one is made once: pressed twice, or in two tabs, the
 *   answer is the same chat, until somebody asks something in it.
 *   When the summary fails or is stopped, the new chat is empty but for the link back; going on again in the old chat has it written
 *   again.
 * - `correctSummary`: the person changes the summary before their first question. Afterwards the agent has read it: 409.
 *
 * What the person left out of the old chat (TRC-9) is left out of the new one as well.
 */
import { forModel, withoutFiles, withPrivateArea, type OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, type AgentChatLink, type AgentChatMemory } from '@nexgile/platform-client'
import { agentChatMemoryOf, parseAgentChatCitations, removeAgentChatMarkers } from '@nexgile/shared/specs/agent-chat-prompt'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { findLiveProject } from '../authz.ts'
import { fitText } from '../fit-text.ts'
import { leftOutOf } from '../restricted/held.ts'
import { resolveCitations } from './citations.ts'
import { conversationOf, conversationSwitches, keptInChat, summaryAnswer, summaryOf } from './conversation.ts'
import { choiceOfChat, connectionOfTurn } from './models.ts'
import { featureOff, finishTurn, invalid, storeAnswer, turnRoom, turnStartOf, type AgentChatEnv, type AgentChatTurnStart, type ChatActor } from './service.ts'
import { ownChat, readChat, readMessage, readMessages, type AgentChatMessageRow, type AgentChatRow } from './store.ts'

const percent = (part: number, whole: number): number => (whole === 0 ? 0 : Math.round((part / whole) * 100))

/** What the ring shows of `memory`: 100 % taken, or known, only when that is so to the last message. */
export function memoryShares(memory: { from: number; given: number; total: number }): Pick<AgentChatMemory, 'usedPercent' | 'knownPercent'> {
  if (memory.from > 0) return { usedPercent: 100, knownPercent: Math.min(99, percent(memory.given, memory.total)) }
  return { usedPercent: Math.min(100, percent(memory.given, AGENT_CHAT_LIMITS.historyChars)), knownPercent: 100 }
}

/** Whether a chat is so full that the panel offers to go on in a new one: its agent's memory, or the messages it may hold. */
export function isNearlyFull(usedPercent: number, messageCount: number): boolean {
  return Math.max(usedPercent, percent(messageCount, AGENT_CHAT_LIMITS.messagesPerChat)) >= AGENT_CHAT_LIMITS.goOnPercent
}

/** The chat before this one and the newest one after it, as far as their person still has them. */
async function neighbours(tx: OrgTx, chat: AgentChatRow): Promise<Pick<AgentChatMemory, 'continuedFrom' | 'continuedIn'>> {
  const rows = await tx.named('specs.agent_chat.neighbours')<AgentChatLink & { isBefore: boolean }>`
    select id, title, id = ${chat.continuedFrom}::uuid as "isBefore" from spec_agent_chats
    where org_id = ${tx.orgId} and user_id = ${chat.userId} and deleted_at is null and (id = ${chat.continuedFrom}::uuid or continued_from = ${chat.id})
    order by created_at desc, id desc`
  const link = (row: (typeof rows)[number] | undefined): AgentChatLink | null => (row ? { id: row.id, title: row.title } : null)
  return { continuedFrom: link(rows.find((r) => r.isBefore)), continuedIn: link(rows.find((r) => !r.isBefore)) }
}

/** How much of the person's chat its agent gets with their next question. */
export async function readMemory(env: AgentChatEnv, orgId: string, userId: string, chatId: string): Promise<AgentChatMemory & { projectId: string }> {
  const before = await env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, userId)
      const connection = await connectionOfTurn(tx, chat.projectId, choiceOfChat(chat), { modelsOn: env.flagEnabled('specs.agent_chat_models', { orgId, userId }), hosted: env.hostedModel ?? null })
      return { model: connection.model, leftOut: (await leftOutOf(tx, chatId)).files }
    },
    { userId, name: 'specs.agent_chat.memory_model' },
  )
  const read = () =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const chat = await ownChat(tx, chatId, userId)
        const all = await readMessages(tx, chatId)
        const labels = await keptInChat(tx, all, chat.context)
        const conversation = conversationOf(all, labels, conversationSwitches(env.flagEnabled, { orgId, userId })).filter((m) => m.text.trim() !== '')
        const memory = agentChatMemoryOf(conversation, summaryOf(all, labels))
        const shares = memoryShares(memory)
        const near = await neighbours(tx, chat)
        return {
          projectId: chat.projectId,
          ...shares,
          firstKnownMessageId: memory.from > 0 ? (conversation[memory.from]?.id ?? null) : null,
          offer: chat.goOnAnsweredAt === null && near.continuedIn === null && isNearlyFull(shares.usedPercent, chat.messageCount),
          ...near,
        }
      },
      { userId, name: 'specs.agent_chat.memory' },
    )
  return withoutFiles(before.leftOut, () => forModel(before.model, () => withPrivateArea(read)))
}

/** The title of the chat that goes on from one with this title: "Basket" is followed by "Basket (2)", and that one by "Basket (3)". */
export function nextChatTitle(title: string): string {
  const [, base = title, number] = /^(.*\S) \((\d{1,4})\)$/s.exec(title) ?? []
  const end = ` (${number ? Number(number) + 1 : 2})`
  return `${fitText(base, AGENT_CHAT_LIMITS.titleChars - end.length)}${end}`
}

/** The newest chat that goes on from `old` and in which nobody asked anything yet, locked; null for none. */
async function unusedNext(tx: OrgTx, old: AgentChatRow): Promise<AgentChatRow | null> {
  const [row] = await tx.named('specs.agent_chat.unused_next')<{ id: string }>`
    select c.id from spec_agent_chats c
    where c.org_id = ${tx.orgId} and c.user_id = ${old.userId} and c.continued_from = ${old.id} and c.deleted_at is null
      and not exists (select 1 from spec_agent_chat_messages m where m.org_id = c.org_id and m.chat_id = c.id and not m.is_summary)
    order by c.created_at desc, c.id desc limit 1`
  return row ? readChat(tx, row.id, { lock: true }) : null
}

async function makeNext(tx: OrgTx, old: AgentChatRow, at: Date): Promise<AgentChatRow> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.agent_chat.insert_next')`
    insert into spec_agent_chats (id, org_id, project_id, user_id, title, context, created_at, updated_at, last_read_at, model_connection, model_id, model_word, continued_from, left_out_files, left_out_at)
    select ${id}, org_id, project_id, user_id, ${nextChatTitle(old.title)}, context, ${at}, ${at}, ${at}, model_connection, model_id, model_word, id, left_out_files, left_out_at
    from spec_agent_chats where org_id = ${tx.orgId} and id = ${old.id}`
  const chat = await readChat(tx, id, { lock: true })
  if (!chat) throw new Error('spec_agent_chats: the insert returned no row')
  return chat
}

/** The person goes on in a new chat, which begins with a summary of this one; answers that chat as it is once the summary is being written. */
export async function goOnInNewChat(env: AgentChatEnv, orgId: string, actor: ChatActor, chatId: string): Promise<AgentChatRow> {
  const made = await env.db.withOrg(
    orgId,
    async (tx): Promise<{ chat: AgentChatRow; turn: AgentChatTurnStart | null }> => {
      const old = await ownChat(tx, chatId, actor.userId, { lock: true })
      if (featureOff(env, orgId, actor.userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_chat' } })
      if (!(await findLiveProject(tx, old.projectId))) throw new ApiError('not_found')
      const unused = await unusedNext(tx, old)
      const written = unused ? summaryAnswer(await readMessages(tx, unused.id)) : null
      // pressed again: the same chat, unless its summary is still missing and nobody writes it
      if (unused && (written?.status === 'done' || written?.status === 'streaming')) return { chat: unused, turn: null }
      if (old.streaming) throw new ApiError('turn_in_progress', 'An answer of this chat is still streaming.')
      if (!(await readMessages(tx, old.id)).some((m) => m.role === 'agent' && !m.isSummary && (m.status === 'done' || m.status === 'canceled') && m.text.trim() !== '')) throw new ApiError('chat_empty')
      const nowMs = env.now()
      const at = new Date(nowMs)
      const chat = unused ?? (await makeNext(tx, old, at))
      const { caps } = await turnRoom(env, tx, chat, actor.userId, null, nowMs)
      const [questionId, answerId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await tx.named('specs.agent_chat.insert_summary_question')`
        insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, context, is_summary, created_at, finished_at)
        values (${questionId}, ${orgId}, ${chat.id}, 'person', ${`Summary of the chat "${old.title}"`}, 'done', '{}'::jsonb, true, ${at}, ${at})`
      await storeAnswer(env, tx, chat.id, answerId, caps, nowMs, { isSummary: true })
      await tx.named('specs.agent_chat.go_on_answered')`
        update spec_agent_chats set continue_offered_at = coalesce(continue_offered_at, ${at}) where org_id = ${orgId} and id = ${old.id}`
      const after = await readChat(tx, chat.id)
      if (!after) throw new Error('spec_agent_chats: the new chat is gone')
      return { chat: after, turn: { ...turnStartOf(orgId, after, actor.userId, questionId, answerId, { ...caps, workflow: null }, nowMs), summary: true } }
    },
    { userId: actor.userId, name: 'specs.agent_chat.go_on' },
  )
  if (!made.turn) return made.chat
  env.logger.info('Ask the agent goes on in a new chat', { event: 'specs.agent_chat.went_on', org_id: orgId, chat_id: made.chat.id, from_chat_id: chatId, message_id: made.turn.messageId })
  if (env.startTurn) {
    env.startTurn(made.turn)
    return made.chat
  }
  const ended = await finishTurn(env, { orgId, messageId: made.turn.messageId, status: 'failed', errorCode: 'runner_unavailable' })
  return ended?.chat ?? made.chat
}

/** The person corrects the summary with which their chat begins, before their first question. */
export async function correctSummary(env: AgentChatEnv, orgId: string, actor: ChatActor, chatId: string, text: string): Promise<{ projectId: string; message: AgentChatMessageRow }> {
  const written = text.replace(/\r\n?/g, '\n').trim()
  if (written === '') throw invalid('body.text', 'must not be empty')
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, actor.userId, { lock: true })
      const all = await readMessages(tx, chatId)
      const summary = summaryAnswer(all)
      if (!summary) throw new ApiError('not_found')
      if (all.some((m) => !m.isSummary)) throw new ApiError('summary_closed')
      if (summary.status === 'streaming') throw new ApiError('turn_in_progress', 'The summary is still being written.')
      if (summary.status !== 'done') throw new ApiError('not_found')
      // DSI-6: what the organisation's policy refuses is refused, what it masks is hidden
      const typed = await enforceText(tx, written, AGENT_CHAT_LIMITS.summaryChars)
      const { citations, dropped } = await resolveCitations(tx, { userId: actor.userId, projectId: chat.projectId, chatId, messageId: summary.id }, parseAgentChatCitations(typed))
      const kept = fitText(removeAgentChatMarkers(typed, dropped), AGENT_CHAT_LIMITS.summaryChars)
      await tx.named('specs.agent_chat.correct_summary')`
        update spec_agent_chat_messages set text = ${kept}, citations = ${JSON.stringify(citations.filter((c) => kept.includes(c.marker)))}::text::jsonb, edited_at = ${new Date(env.now())}, seq = seq + 1
        where org_id = ${orgId} and id = ${summary.id}`
      const message = await readMessage(tx, summary.id)
      if (!message) throw new Error('spec_agent_chat_messages: the summary is gone')
      return { projectId: chat.projectId, message }
    },
    { userId: actor.userId, name: 'specs.agent_chat.correct_summary' },
  )
}
