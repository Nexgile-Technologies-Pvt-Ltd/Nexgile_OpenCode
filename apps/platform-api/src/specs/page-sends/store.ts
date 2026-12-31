/** The rows of `page_sends` (migration `page_takes`): which page of an answer is with whom (BIG-3). */
import type { OrgTx } from '@nexgile/db'
import type { PageToTake } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { readChat, type AgentChatRow } from '../agent-chat/store.ts'
import { restrictedAmong } from '../restricted/files.ts'

export interface PageAt {
  messageId: string
  proposalId: string
}

export interface PageSend extends PageAt {
  sentBy: string | null
  sentTo: string
  sentAt: Date
}

export const sendKey = ({ messageId, proposalId }: PageAt): string => `${messageId}:${proposalId}`

/** With whom the pages of these answers are; by {@link sendKey}. */
export async function sendsOf(tx: OrgTx, messageIds: readonly string[]): Promise<ReadonlyMap<string, PageSend>> {
  if (messageIds.length === 0) return new Map()
  const rows = await tx.named('specs.page_sends.of')<PageSend>`
    select message_id as "messageId", proposal_id as "proposalId", sent_by as "sentBy", sent_to as "sentTo", sent_at as "sentAt" from page_sends
    where org_id = ${tx.orgId} and message_id = any(${uuidArray([...new Set(messageIds)])}::uuid[])`
  return new Map(rows.map((r) => [sendKey(r), r]))
}

/** Where a page is that was sent to this person; 404 when it is not with them. */
export async function sentPageAt(tx: OrgTx, userId: string, { projectId, messageId, proposalId }: PageAt & { projectId: string }): Promise<PageAt & { chatId: string }> {
  const [row] = await tx.named('specs.page_sends.at')<{ chatId: string }>`
    select m.chat_id as "chatId" from page_sends s join spec_agent_chat_messages m on m.org_id = s.org_id and m.id = s.message_id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.message_id = ${messageId} and s.proposal_id = ${proposalId} and s.sent_to = ${userId}`
  if (!row) throw new ApiError('not_found')
  return { chatId: row.chatId, messageId, proposalId }
}

/** With whom pages are, as far as a reader is told: whoever has one, whoever sent it, and the person of the chat. */
export interface Sends {
  of(page: PageAt): PageToTake['sent']
}
export const NOT_SENT: Sends = { of: () => null }

interface Named {
  id: string
  name: string
}

/** The same for these pages, with names. A page of a chat that the reader may not read ({@link closedChats}) is not with them. */
export async function readSends(tx: OrgTx, projectId: string, userId: string, pages: ReadonlyArray<{ messageId: string; chatId: string | null; userId: string | null }>): Promise<Sends> {
  const sends = await sendsOf(tx, pages.map((p) => p.messageId))
  if (sends.size === 0) return NOT_SENT
  const answers = new Map(pages.map((p) => [p.messageId, p]))
  const toMe = [...sends.values()].filter((s) => s.sentTo === userId)
  const closed = await closedChats(tx, projectId, userId, toMe.flatMap((s) => answers.get(s.messageId)?.chatId ?? []))
  const ids = [...new Set([...sends.values()].flatMap((s) => [s.sentTo, ...(s.sentBy ? [s.sentBy] : [])]))]
  const rows = await tx.named('specs.page_sends.people')<{ id: string; name: string | null }>`select id, display_name as name from users where id = any(${uuidArray(ids)}::uuid[])`
  const names = new Map(rows.map((r) => [r.id, r.name ?? '']))
  const named = (id: string): Named => ({ id, name: names.get(id) ?? '' })
  return {
    of(page) {
      const send = sends.get(sendKey(page))
      const answer = answers.get(page.messageId)
      if (!send || !answer || ![send.sentTo, send.sentBy, answer.userId].includes(userId)) return null
      const isToMe = send.sentTo === userId
      if (isToMe && answer.chatId !== null && closed.has(answer.chatId)) return null
      return { to: named(send.sentTo), by: send.sentBy ? named(send.sentBy) : null, at: send.sentAt.toISOString(), isToMe }
    },
  }
}

/** The live chat of a page that was sent to this person; 404 when it is not with them, or not theirs to read any more ({@link closedChats}). */
export async function chatOfSent(tx: OrgTx, at: PageAt & { chatId: string }, userId: string): Promise<AgentChatRow> {
  const send = (await sendsOf(tx, [at.messageId])).get(sendKey(at))
  const chat = send?.sentTo === userId ? await readChat(tx, at.chatId) : null
  if (!chat || chat.deletedAt || (await closedChats(tx, chat.projectId, userId, [chat.id])).size > 0) throw new ApiError('not_found')
  return chat
}

/**
 * The chats of whose words this person may read nothing: an agent reads what the person it works for may read, and one that got words of a file
 * which the other one may not open keeps its pages, all of them, for what it read is in its conversation from then on (TRC-9).
 */
export async function closedChats(tx: OrgTx, projectId: string, userId: string, chatIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (chatIds.length === 0) return new Set()
  const given = await tx.named('specs.page_sends.given')<{ chatId: string; fileId: string }>`
    select distinct m.chat_id as "chatId", g.id as "fileId" from spec_agent_chat_messages m cross join lateral unnest(m.given_files) g(id)
    where m.org_id = ${tx.orgId} and m.chat_id = any(${uuidArray([...new Set(chatIds)])}::uuid[])`
  const closed = new Set((await restrictedAmong(tx, projectId, [userId], given.map((g) => g.fileId))).filter((f) => f.readers !== null && !f.readers.includes(userId)).map((f) => f.id))
  return new Set(given.filter((g) => closed.has(g.fileId)).map((g) => g.chatId))
}

/** What waits for this person in a project: how many pages that nobody took over yet, since when, and who sent the last one. */
export async function waitingSends(tx: OrgTx, projectId: string, userId: string): Promise<{ waiting: number; since: Date; sentByName: string | null } | null> {
  const rows = await tx.named('specs.page_sends.waiting')<{ chatId: string; waiting: number; since: Date; last: Date; sentByName: string | null }>`
    select m.chat_id as "chatId", count(*)::int as waiting, min(s.sent_at) as since, max(s.sent_at) as last, (array_agg(u.display_name order by s.sent_at desc, s.id))[1] as "sentByName"
    from page_sends s join spec_agent_chat_messages m on m.org_id = s.org_id and m.id = s.message_id join spec_agent_chats h on h.org_id = m.org_id and h.id = m.chat_id and h.deleted_at is null left join users u on u.id = s.sent_by
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.sent_to = ${userId}
      and exists (select 1 from jsonb_array_elements(m.proposals) c(p) where c.p ->> 'id' = s.proposal_id and coalesce(c.p -> 'applied', 'null'::jsonb) = 'null'::jsonb)
    group by m.chat_id`
  const closed = await closedChats(tx, projectId, userId, rows.map((r) => r.chatId))
  const open = rows.filter((r) => !closed.has(r.chatId)).sort((a, b) => b.last.getTime() - a.last.getTime())
  if (open.length === 0) return null
  return { waiting: open.reduce((n, r) => n + r.waiting, 0), since: new Date(Math.min(...open.map((r) => r.since.getTime()))), sentByName: open[0]!.sentByName }
}
