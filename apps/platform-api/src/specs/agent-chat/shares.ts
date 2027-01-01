/**
 * AGT-6: Ask the agent chats shared on work items (table `spec_work_item_shared_chats`, migration 0128).
 *
 * - A chat stays personal (SAG-09) until its owner shares it on a work item of the chat's project (owners who may
 *   comment there, `specs.document.comment`: a Viewer reads shared chats and shares none): the item then shows
 *   a read-only copy of its messages as they are at that moment (a turn still being answered left out) to everyone who may open
 *   the item (`specs.project.view`), and `read_shared_chats` gives it to the chat's agent and to coding agents. Nothing
 *   is ever shared without the owner's action.
 * - One copy per item and chat: sharing the chat there again takes a new copy in its place. At most
 *   `sharedChatsPerItem` chats on an item, and `sharedChatChars` characters of text in a copy (422 `limit_reached`).
 * - LIV-1: the copy holds an answer's to-do list and its steps by the ids of what they were about, at most
 *   `AGENT_CHAT_STEP_LIMITS.shared` steps in all. A step names and links that only for a reader who may open it at that moment
 *   (`itemShare`, steps.ts). `read_shared_chats` leaves both out.
 * - LIV-3: of an answer's helpers the copy holds only that they were there, when, and how they ended: their titles and what they
 *   told the agent are in its words about documents that a reader may not open. `read_shared_chats` leaves them out.
 * - The owner unshares it, and the project's Admins and Owners (`specs.project.manage`) may remove any; others 403.
 *   The row is deleted, so it is gone for everyone at once.
 * - The copy is the project's from then on: it stays when the chat is deleted or purged, goes with the item and the
 *   project, and is not in the owner's personal export (privacy.ts reads the chats only). `shared_by` is set to null
 *   when the person is deleted ("Deleted user").
 * - Sharing is behind the kill switch `specs.agent_chat_sharing` (403 `feature_disabled`), with `read_shared_chats`;
 *   reading the copies on an item and unsharing stay possible while it is off.
 * - Audit: `specs.agent_chat.shared` and `specs.agent_chat.unshared` (ids and counts, never the text).
 */
import type { OrgTx } from '@nexgile/db'
import {
  AGENT_CHAT_LIMITS,
  AGENT_CHAT_STEP_LIMITS,
  type AgentChatHelper,
  type AgentChatQuestions,
  type SharedAgentChat,
  type SharedAgentChatHelper,
  type SharedAgentChatMessage,
  type SharedAgentChatSummary,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { mayShareChat } from '../../modules/rule-sets/hold.ts'
import { allowedSpecsActions, type SpecsAction } from '../authz.ts'
import { fitText } from '../fit-text.ts'
import { getProject } from '../store.ts'
import { findItem, requireItem } from '../work-items/records.ts'
import { metaOf, type AgentChatEnv, type ChatActor } from './service.ts'
import { struckOf, takenMarkdown } from './asked.ts'
import { summaryAnswer } from './conversation.ts'
import { helperJson } from './helpers.ts'
import { shownStepsOf, stepsOfChat, type StoredStep } from './steps.ts'
import { ownChat, readMessages, steersBeforeTheirAnswers, type AgentChatMessageRow } from './store.ts'

export const SHARING_FLAG = 'specs.agent_chat_sharing'

interface ShareRow {
  id: string
  projectId: string
  itemId: string
  projectKey: string
  itemNumber: number
  itemTitle: string
  chatId: string
  title: string
  messageCount: number
  textChars: number
  sharedBy: string | null
  sharedByName: string | null
  sharedAt: Date
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** A message as the copy keeps it: its steps as they are stored, named only when they are read. */
type CopiedMessage = Omit<SharedAgentChatMessage, 'steps'> & { steps?: StoredStep[] }

const sharedHelper = ({ id, state, startedAt, endedAt }: AgentChatHelper): SharedAgentChatHelper => ({ id, state, startedAt, endedAt })

/** The questions of a Questions card, as the copy keeps them: each question with its options. */
function questionsOf(questions: AgentChatQuestions): NonNullable<SharedAgentChatMessage['questions']> {
  return questions.map((q) => ({ text: q.text, options: q.kind === 'choice' ? q.options.map((o) => o.label) : [] }))
}

/**
 * The copy of a chat's messages: each finished message with its text, citations and the titles of the skills it used;
 * a Questions card's questions, and the answers to one with the question each answers. A turn still being answered is
 * left out whole (the streaming answer and the person's message it answers, AGT-9: with the steers it read), so the copy
 * holds finished turns only; a message that waits or could not start is left out. LIV-6: of a chat that goes on from another one
 * the summary comes first, once it is written.
 * `textChars` counts the text the copy holds. `steps`: those of the answers, by message.
 */
export function snapshotOf(all: readonly AgentChatMessageRow[], steps: ReadonlyMap<string, readonly StoredStep[]> = new Map()): { messages: CopiedMessage[]; textChars: number } {
  // AGT-9: a message that waits or could not start is not part of the chat yet; a steer comes before the answer that
  // read it, and goes with its turn
  const summary = summaryAnswer(all)
  const messages = [...(summary?.status === 'done' ? [summary] : []), ...steersBeforeTheirAnswers(all.filter((m) => !m.isSummary && (m.role === 'agent' || m.status === 'done')))]
  const asked = new Map(messages.flatMap((m) => (m.questions ? [[m.id, m.questions] as const] : [])))
  const unfinished = new Set<number>()
  messages.forEach((m, i) => {
    if (m.status !== 'streaming') return
    unfinished.add(i)
    for (let j = i - 1; j >= 0 && messages[j]!.role === 'person'; j--) {
      unfinished.add(j)
      if (!messages[j]!.steeredInto) break
    }
  })
  const out: CopiedMessage[] = []
  let textChars = 0
  let stepsLeft: number = AGENT_CHAT_STEP_LIMITS.shared
  for (const [i, m] of messages.entries()) {
    const status = m.status === 'done' || m.status === 'failed' || m.status === 'canceled' ? m.status : null
    if (unfinished.has(i) || !status) continue
    const message: CopiedMessage = {
      role: m.role,
      // a message that answered a Questions card holds the answers written out for the agent: the copy keeps them once
      text: m.answers ? '' : fitText(m.taken ? [m.text.trim(), takenMarkdown(m.taken, struckOf(m.id, messages))].filter(Boolean).join('\n\n') : m.text, AGENT_CHAT_LIMITS.textChars),
      status,
      citations: m.citations,
      skills: m.skills.map((s) => s.title),
      createdAt: m.createdAt.toISOString(),
    }
    if (m.isSummary) message.summary = true
    if (m.role === 'agent' && m.todo) message.todo = m.todo
    if (m.role === 'agent' && m.stepCount > 0) message.stepCount = m.stepCount
    const did = (steps.get(m.id) ?? []).slice(0, stepsLeft)
    stepsLeft -= did.length
    if (did.length > 0) message.steps = did
    if (m.helpers.length > 0) message.helpers = m.helpers.map((h) => sharedHelper(helperJson(h)))
    if (m.questions) message.questions = questionsOf(m.questions)
    if (m.answers) {
      const questions = asked.get(m.answers.messageId) ?? []
      message.answers = {
        skipped: m.answers.skipped,
        // DPH-8: what they left out of the lists stands at the lists
        items: [...(m.answers.taken?.added ?? []).map((a) => ({ question: 'Added to what was taken', answer: a.text })), ...m.answers.answers.flatMap((a) => {
          const q = questions.find((x) => x.id === a.questionId)
          if (!q) return []
          const option = q.kind === 'choice' && a.optionId ? q.options.find((o) => o.id === a.optionId)?.label : undefined
          const answer = option ?? a.text ?? ''
          return answer ? [{ question: q.text, answer }] : []
        })],
        note: m.answers.note ?? null,
      }
    }
    textChars += message.text.length + (message.questions ?? []).reduce((n, q) => n + q.text.length + q.options.join('').length, 0)
    textChars += (message.answers?.items ?? []).reduce((n, a) => n + a.question.length + a.answer.length, 0) + (message.answers?.note?.length ?? 0)
    out.push(message)
  }
  return { messages: out, textChars }
}

function summaryJson(r: ShareRow, canUnshare: boolean): SharedAgentChatSummary {
  return {
    id: r.id,
    chatId: r.chatId,
    item: { id: r.itemId, key: `${r.projectKey}-${r.itemNumber}`, title: r.itemTitle },
    title: r.title,
    messageCount: r.messageCount,
    sharedBy: r.sharedBy,
    sharedByName: r.sharedByName,
    sharedAt: r.sharedAt.toISOString(),
    canUnshare,
  }
}

async function sharesWhere(tx: OrgTx, by: { itemId: string } | { chatId: string } | { id: string; itemId: string }): Promise<ShareRow[]> {
  const itemId = 'itemId' in by ? by.itemId : null
  const chatId = 'chatId' in by ? by.chatId : null
  const id = 'id' in by ? by.id : null
  return tx.named('specs.agent_chat.shares')<ShareRow>`
    select s.id, s.project_id as "projectId", s.item_id as "itemId", p.key as "projectKey", w.number as "itemNumber", w.title as "itemTitle",
           s.chat_id as "chatId", s.title, s.message_count as "messageCount", s.text_chars as "textChars",
           s.shared_by as "sharedBy", u.display_name as "sharedByName", s.shared_at as "sharedAt"
    from spec_work_item_shared_chats s
    join work_items w on w.id = s.item_id and w.org_id = s.org_id
    join spec_projects p on p.id = s.project_id and p.org_id = s.org_id
    left join users u on u.id = s.shared_by
    where s.org_id = ${tx.orgId}
      and (${itemId}::uuid is null or s.item_id = ${itemId}::uuid)
      and (${chatId}::uuid is null or s.chat_id = ${chatId}::uuid)
      and (${id}::uuid is null or s.id = ${id}::uuid)
    order by s.shared_at desc, s.id desc
    limit ${AGENT_CHAT_LIMITS.sharedChatsPerItem * 50}`
}

/** Whether `userId` may do `action` in the project (`project.manage`: its Admins and Owners). */
async function projectAllows(tx: OrgTx, userId: string, projectId: string, action: SpecsAction): Promise<boolean> {
  const project = await getProject(tx, projectId)
  if (!project) return false
  const { allowed } = await allowedSpecsActions(tx, { userId }, { id: project.id, orgId: project.orgId, visibility: project.visibility })
  return allowed.includes(action)
}
const managesProject = (tx: OrgTx, userId: string, projectId: string) => projectAllows(tx, userId, projectId, 'project.manage')

/** The work items the caller's own chat is shared on (404 for a chat that is not theirs). */
export async function chatShares(tx: OrgTx, userId: string, chatId: string): Promise<SharedAgentChatSummary[]> {
  const chat = await ownChat(tx, chatId, userId)
  return (await sharesWhere(tx, { chatId: chat.id })).map((r) => summaryJson(r, true))
}

/** The chats shared on an item, newest first (the item was checked: the caller may open it). */
export async function itemShares(tx: OrgTx, userId: string, itemRef: string): Promise<SharedAgentChatSummary[]> {
  const item = await requireItem(tx, itemRef)
  const rows = await sharesWhere(tx, { itemId: item.id })
  const manages = rows.length > 0 && (await managesProject(tx, userId, item.projectId))
  return rows.map((r) => summaryJson(r, manages || r.sharedBy === userId))
}

/** One chat shared on an item, with its copy of the messages; 404 when it is not shared there (any more). */
export async function itemShare(tx: OrgTx, userId: string, itemRef: string, shareId: string): Promise<SharedAgentChat> {
  const item = await requireItem(tx, itemRef)
  const [row] = await sharesWhere(tx, { id: shareId, itemId: item.id })
  if (!row) throw new ApiError('not_found')
  const raw = await tx.named('specs.agent_chat.share_messages')<{ messages: CopiedMessage[] }>`
    select messages from spec_work_item_shared_chats where org_id = ${tx.orgId} and id = ${row.id}`
  const manages = row.sharedBy !== userId && (await managesProject(tx, userId, item.projectId))
  const shown = await shownStepsOf(tx, { userId, projectId: row.projectId, owner: row.sharedBy === userId }, (raw[0]?.messages ?? []).map((m) => m.steps ?? []))
  const messages = (raw[0]?.messages ?? []).map(({ steps: _steps, ...m }, i) => (shown[i]!.length > 0 ? { ...m, steps: shown[i]! } : m))
  return { ...summaryJson(row, manages || row.sharedBy === userId), messages }
}

/** The copies of the chats shared on an item, newest first, for `read_shared_chats` (the item was checked). */
export async function itemShareCopies(tx: OrgTx, itemId: string): Promise<Array<{ share: SharedAgentChatSummary; messages: SharedAgentChatMessage[] }>> {
  const rows = await sharesWhere(tx, { itemId })
  const out: Array<{ share: SharedAgentChatSummary; messages: SharedAgentChatMessage[] }> = []
  for (const r of rows) {
    const raw = await tx.named('specs.agent_chat.share_messages')<{ messages: CopiedMessage[] }>`
      select messages from spec_work_item_shared_chats where org_id = ${tx.orgId} and id = ${r.id}`
    out.push({ share: summaryJson(r, false), messages: (raw[0]?.messages ?? []).map(({ steps: _steps, stepCount: _count, todo: _todo, helpers: _helpers, ...m }) => m) })
  }
  return out
}

/**
 * The work item a chat goes to. Everything that refuses it whatever the chat holds is checked here, so that a person is
 * told so before they are asked about the restricted sources of the chat.
 */
export async function shareTarget(env: AgentChatEnv, tx: OrgTx, userId: string, chat: { projectId: string }, itemRef: string): Promise<{ id: string }> {
  if (!env.flagEnabled(SHARING_FLAG, { orgId: tx.orgId, userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: SHARING_FLAG } })
  const item = await findItem(tx, itemRef)
  if (!item || item.projectId !== chat.projectId) throw invalid('body.item', "is not a work item of this chat's project")
  // what the item shows to everyone is said there as a comment is: a Viewer reads, and does not share
  if (!(await projectAllows(tx, userId, chat.projectId, 'document.comment'))) throw new ApiError('forbidden')
  return item
}

/**
 * Share the caller's own chat on a work item of its project (again: a new copy in place of the old one). 400 for an
 * item that is not in the chat's project (or not there at all) and for a chat with no finished message, 422
 * `limit_reached` past the limits, 403 `feature_disabled` while sharing is off.
 */
export async function shareChat(env: AgentChatEnv, orgId: string, actor: ChatActor, chatId: string, itemRef: string): Promise<SharedAgentChatSummary> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const chat = await ownChat(tx, chatId, actor.userId, { lock: true })
      const item = await shareTarget(env, tx, actor.userId, chat, itemRef)
      await mayShareChat(tx, actor.userId)
      const copy = snapshotOf(await readMessages(tx, chat.id), await stepsOfChat(tx, chat.id))
      if (copy.messages.length === 0) throw invalid('chatId', 'has no finished message to share yet')
      if (copy.textChars > AGENT_CHAT_LIMITS.sharedChatChars) {
        throw new ApiError('limit_reached', 'This chat is too long to share; start a new chat.', { details: { limit: 'shared_chat_chars', max: AGENT_CHAT_LIMITS.sharedChatChars } })
      }
      const others = await tx.named('specs.agent_chat.share_count')<{ n: number }>`
        select count(*)::int as n from spec_work_item_shared_chats where org_id = ${tx.orgId} and item_id = ${item.id} and chat_id <> ${chat.id}`
      if ((others[0]?.n ?? 0) >= AGENT_CHAT_LIMITS.sharedChatsPerItem) {
        throw new ApiError('limit_reached', 'This work item has as many shared chats as it may; unshare one first.', { details: { limit: 'shared_chats_per_item', max: AGENT_CHAT_LIMITS.sharedChatsPerItem } })
      }
      const at = new Date(env.now())
      const title = fitText(chat.title.trim(), AGENT_CHAT_LIMITS.titleChars)
      const rows = await tx.named('specs.agent_chat.share')<{ id: string }>`
        insert into spec_work_item_shared_chats (id, org_id, project_id, item_id, chat_id, title, message_count, messages, text_chars, shared_by, shared_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${chat.projectId}, ${item.id}, ${chat.id}, ${title}, ${copy.messages.length},
                ${JSON.stringify(copy.messages)}::text::jsonb, ${copy.textChars}, ${actor.userId}, ${at})
        on conflict (org_id, item_id, chat_id) do update
          set title = excluded.title, message_count = excluded.message_count, messages = excluded.messages,
              text_chars = excluded.text_chars, shared_by = excluded.shared_by, shared_at = excluded.shared_at
        returning id`
      const shareId = rows[0]!.id
      await env.audit.record(
        {
          action: 'specs.agent_chat.shared',
          orgId,
          actor: { type: 'user', id: actor.userId },
          target: { type: 'spec_agent_chat', id: chat.id },
          outcome: 'success',
          details: { project_id: chat.projectId, chat_id: chat.id, share_id: shareId, work_item_id: item.id, message_count: copy.messages.length },
          ...metaOf(actor.meta),
        },
        tx,
      )
      const [row] = await sharesWhere(tx, { id: shareId, itemId: item.id })
      return summaryJson(row!, true)
    },
    { userId: actor.userId, name: 'specs.agent_chat.share' },
  )
}

/** Remove a shared chat from an item: the person who shared it, or the project's Admins and Owners (403 otherwise). */
export async function unshareChat(env: AgentChatEnv, orgId: string, actor: ChatActor, itemRef: string, shareId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const item = await requireItem(tx, itemRef)
      const [row] = await sharesWhere(tx, { id: shareId, itemId: item.id })
      if (!row) throw new ApiError('not_found')
      if (row.sharedBy !== actor.userId && !(await managesProject(tx, actor.userId, item.projectId))) throw new ApiError('forbidden')
      await tx.named('specs.agent_chat.unshare')`delete from spec_work_item_shared_chats where org_id = ${tx.orgId} and id = ${row.id}`
      await env.audit.record(
        {
          action: 'specs.agent_chat.unshared',
          orgId,
          actor: { type: 'user', id: actor.userId },
          target: { type: 'spec_agent_chat', id: row.chatId },
          outcome: 'success',
          details: { project_id: row.projectId, chat_id: row.chatId, share_id: row.id, work_item_id: item.id, message_count: row.messageCount },
          ...metaOf(actor.meta),
        },
        tx,
      )
    },
    { userId: actor.userId, name: 'specs.agent_chat.unshare' },
  )
}
