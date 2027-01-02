/**
 * **Send to somebody** (BIG-3): a page of an answer goes to another person of the project, who reads it and may take it over. Nothing is
 * written into the project by it, and nothing else of the chat can be read through it.
 */
import type { OrgTx } from '@nexgile/db'
import { SENT_PAGE_LIMITS, type SendPagesBody, type SentPagePeople, type SentPages } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { SpecsRequestMeta } from '../activity.ts'
import { metaOf } from '../agent-chat/service.ts'
import { allowedSpecsActions, findLiveProject, projectPeople, type ProjectPerson, type SpecsCheck } from '../authz.ts'
import { notifyPagesSent } from './notify.ts'
import { closedChats, type PageAt } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

export interface Sender {
  userId: string
  meta?: SpecsRequestMeta | undefined
  audit: AuditSink
  checkSpecs: SpecsCheck
  notifier: SpecsNotifier
  now: Date
}

/** Everybody who may create pages in the project, but for the person who asks. Who has a part of the project, or is a guest, is not told who else works on it. */
async function takersOf(tx: OrgTx, userId: string, projectId: string): Promise<Array<ProjectPerson & { name: string }>> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { areas, guest } = await allowedSpecsActions(tx, { userId }, project)
  if (areas || guest) return []
  return [...(await projectPeople(tx, project)).values()].filter((p): p is ProjectPerson & { name: string } => p.id !== userId && !!p.name && p.actions.has('spec.create'))
}

export async function sendPeople(tx: OrgTx, userId: string, projectId: string): Promise<SentPagePeople> {
  const people = await takersOf(tx, userId, projectId)
  return { items: people.sort((a, b) => compareNames(a.name, b.name)).slice(0, SENT_PAGE_LIMITS.people).map(({ id, name }) => ({ id, name })) }
}

interface Card extends PageAt {
  chatId: string
  isTaken: boolean
}

/** The pages as far as they are this person's to send: of an own chat, or one that is with them. 404 when one is not. */
async function cardsOf(tx: OrgTx, userId: string, projectId: string, pages: readonly PageAt[]): Promise<Card[]> {
  const wanted = [...new Map(pages.map(({ messageId, proposalId }) => [`${messageId}:${proposalId}`, { m: messageId, p: proposalId }])).values()]
  const rows = await tx.named('specs.page_sends.cards')<Card>`
    select m.id as "messageId", w.p as "proposalId", m.chat_id as "chatId", coalesce(c.p -> 'applied', 'null'::jsonb) <> 'null'::jsonb as "isTaken"
    from jsonb_to_recordset((${{ v: wanted }}::jsonb) -> 'v') as w(m uuid, p text) join spec_agent_chat_messages m on m.org_id = ${tx.orgId} and m.id = w.m and m.role = 'agent'
      join spec_agent_chats h on h.org_id = m.org_id and h.id = m.chat_id and h.deleted_at is null and h.project_id = ${projectId}
      cross join lateral jsonb_array_elements(m.proposals) c(p) left join page_sends s on s.org_id = m.org_id and s.message_id = m.id and s.proposal_id = w.p
    where c.p ->> 'id' = w.p and (c.p ->> 'kind' = 'document' and c.p ->> 'documentType' <> 'note' or c.p ->> 'kind' = 'suggestion') and (h.user_id = ${userId} or s.sent_to = ${userId})
    order by m.id, w.p`
  if (rows.length !== wanted.length) throw new ApiError('not_found', 'One of these pages is not there any more.')
  return rows
}

/** Sends pages to a person, passes them on, or takes them back from whoever has them. One that is in the project already stays as it is. */
export async function sendPages(tx: OrgTx, who: Sender, projectId: string, { to, pages }: SendPagesBody): Promise<SentPages> {
  await who.checkSpecs(tx, { userId: who.userId, source: 'person' }, 'spec.create', { projectId })
  const cards = await cardsOf(tx, who.userId, projectId, pages)
  const open = cards.filter((c) => !c.isTaken)
  const at = JSON.stringify(open.map((c) => ({ m: c.messageId, p: c.proposalId })))
  if (to === null) {
    const back = await tx.named('specs.page_sends.back')<{ messageId: string }>`
      delete from page_sends s using jsonb_to_recordset(${at}::text::jsonb) as w(m uuid, p text) where s.org_id = ${tx.orgId} and s.message_id = w.m and s.proposal_id = w.p returning s.message_id as "messageId"`
    await noteSent(tx, who, projectId, back.map((b) => ({ ...b, sentTo: null })), cards)
    return { to: null, sent: 0 }
  }
  const person = (await takersOf(tx, who.userId, projectId)).find((p) => p.id === to)
  if (!person) throw new ApiError('invalid_target', 'This person may not create pages in this project.', { details: { reason: 'may_not_take' } })
  if (cards.length > 0 && open.length === 0) throw new ApiError('conflict', 'These pages are in the project already.', { details: { reason: 'taken' } })
  const closed = await closedChats(tx, projectId, to, open.map((c) => c.chatId))
  if (closed.size > 0) throw new ApiError('conflict', 'For these pages the agent read a file that this person may not open.', { details: { reason: 'closed_file' } })
  const news = await tx.named('specs.page_sends.send')<{ messageId: string }>`
    insert into page_sends (id, org_id, project_id, message_id, proposal_id, sent_by, sent_to, sent_at)
    select w.id, ${tx.orgId}, ${projectId}, w.m, w.p, ${who.userId}, ${to}, ${who.now} from jsonb_to_recordset(${JSON.stringify(open.map((c) => ({ id: Bun.randomUUIDv7(), m: c.messageId, p: c.proposalId })))}::text::jsonb) as w(id uuid, m uuid, p text) order by w.m, w.p
    on conflict (org_id, message_id, proposal_id) do update set sent_by = excluded.sent_by, sent_to = excluded.sent_to, sent_at = excluded.sent_at where page_sends.sent_to <> excluded.sent_to returning message_id as "messageId"`
  await noteSent(tx, who, projectId, news.map((n) => ({ ...n, sentTo: to })), cards)
  if (news.length > 0) await notifyPagesSent(tx, who.notifier, projectId, who.userId, to, news.length, who.now)
  return { to: { id: person.id, name: person.name }, sent: open.length }
}

/** One line in the audit log for each chat: with whom how many of its pages are now. */
async function noteSent(tx: OrgTx, who: Sender, projectId: string, changed: ReadonlyArray<{ messageId: string; sentTo: string | null }>, cards: readonly Card[]): Promise<void> {
  const chats = new Map(cards.map((c) => [c.messageId, c.chatId]))
  for (const [chatId, pages] of Map.groupBy(changed, (c) => chats.get(c.messageId)!)) {
    await who.audit.record({ action: 'specs.agent_chat.pages_sent', orgId: tx.orgId, actor: { type: 'user', id: who.userId }, target: { type: 'spec_agent_chat', id: chatId }, outcome: 'success', details: { project_id: projectId, chat_id: chatId, to_user_id: pages[0]!.sentTo, count: pages.length }, ...metaOf(who.meta) }, tx)
  }
}
