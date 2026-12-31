/** What a person asks of a press on many pages (BIG-3): begin it, see how far it is, try again what failed, take it back. */
import type { OrgTx } from '@nexgile/db'
import { PAGE_TAKE_LIMITS, type CreatePageTakeBody, type PageTake } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { pageTypeOf } from '../agent-chat/changes-to-take.ts'
import type { SpecsCheck } from '../authz.ts'
import { ownChat } from '../agent-chat/store.ts'
import { readRun } from '../recovery/store.ts'
import { goOnLater, STANDS_STILL_MS } from './queue.ts'
import { readTake, setTakeState, takeJson, UNDO_MS, type TakeRow } from './store.ts'

export interface Asker {
  userId: string
  checkSpecs: SpecsCheck
  now: Date
}

const mayMakePages = (tx: OrgTx, who: Asker, projectId: string) => who.checkSpecs(tx, { userId: who.userId, source: 'person' }, 'spec.create', { projectId })

/** The press of this person; 404 for everybody else's. */
async function ownTake(tx: OrgTx, who: Asker, projectId: string, takeId: string, opts: { lock?: boolean } = {}): Promise<TakeRow> {
  const take = await readTake(tx, takeId, opts)
  if (!take || take.projectId !== projectId || take.takenBy !== who.userId) throw new ApiError('not_found')
  return take
}

interface Card {
  messageId: string
  proposalId: string
  documentType: string
  title: string
  name: string | null
  parent: string | null
  /** Words of a page that is there: a change of it, or a page whose text was made as suggestions. */
  isChange: boolean
}

/**
 * Begins a press. The pages are those that the person had before them; one that is there already, or that another press of theirs has, is not
 * taken a second time: when nothing else is asked for, the answer is that other press.
 */
export async function beginTake(tx: OrgTx, who: Asker, projectId: string, body: CreatePageTakeBody): Promise<PageTake> {
  await mayMakePages(tx, who, projectId)
  const { of } = body
  const chat = 'chatId' in of ? await ownChat(tx, of.chatId, who.userId) : null
  if (chat && chat.projectId !== projectId) throw new ApiError('not_found')
  const runId = 'runId' in of ? of.runId : null
  const isSent = 'sent' in of
  if (runId !== null && !(await readRun(tx, runId, { projectId }))) throw new ApiError('not_found')
  const cards = await cardsOf(tx, who.userId, projectId, { chatId: chat?.id ?? null, runId, isSent }, body.pages)
  const free = await tx.named('specs.page_takes.free')<{ n: number }>`
    select (w.n - 1)::int as n from jsonb_to_recordset((${{ v: cards.map((c, i) => ({ n: i + 1, m: c.messageId, p: c.proposalId })) }}::jsonb) -> 'v') as w(n int, m uuid, p text)
    where not exists (select 1 from page_take_pages x where x.org_id = ${tx.orgId} and x.message_id = w.m and x.proposal_id = w.p and x.state in ('waiting', 'taken', 'stays')) order by w.n`
  if (free.length === 0) return takeJson(tx, await takeWith(tx, who, projectId, cards[0]!), who.now)
  const id = Bun.randomUUIDv7()
  await tx.named('specs.page_takes.insert')`
    insert into page_takes (id, org_id, project_id, taken_by, chat_id, message_id, run_id, is_sent, with_flags, state, created_at, worked_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${who.userId}, ${chat?.id ?? null}, ${('messageId' in of && of.messageId) || null}, ${runId}, ${isSent}, ${body.withFlags === true}, 'working', ${who.now}, ${who.now})`
  const pages = inOrder(free.map((f) => cards[f.n]!)).map((c, position) => ({ id: Bun.randomUUIDv7(), position, m: c.messageId, p: c.proposalId, t: c.documentType, c: c.isChange, title: Array.from(c.title).slice(0, 200).join('') }))
  // of two presses at the same moment the second waits here, and has none of the first one's pages
  const written = await tx.named('specs.page_takes.insert_pages')`
    insert into page_take_pages (id, org_id, project_id, take_id, position, message_id, proposal_id, document_type, is_change, title)
    select w.id, ${tx.orgId}, ${projectId}, ${id}, w.position, w.m, w.p, w.t, w.c, w.title from jsonb_to_recordset((${{ v: pages }}::jsonb) -> 'v') as w(id uuid, position int, m uuid, p text, t text, c boolean, title text) order by w.m, w.p
    on conflict (org_id, message_id, proposal_id) where state in ('waiting', 'taken', 'stays') do nothing returning id`
  if (written.length === 0) {
    await tx.named('specs.page_takes.drop')`delete from page_takes where org_id = ${tx.orgId} and id = ${id}`
    return takeJson(tx, await takeWith(tx, who, projectId, cards[0]!), who.now)
  }
  await goOnLater(tx, id, 'begin')
  return takeJson(tx, (await readTake(tx, id))!, who.now)
}

/** The press that has this page. */
async function takeWith(tx: OrgTx, who: Asker, projectId: string, card: Card): Promise<TakeRow> {
  const [row] = await tx.named('specs.page_takes.with_page')<{ takeId: string }>`
    select take_id as "takeId" from page_take_pages where org_id = ${tx.orgId} and message_id = ${card.messageId} and proposal_id = ${card.proposalId} and state in ('waiting', 'taken', 'stays')`
  if (!row) throw new ApiError('conflict', 'These pages were taken over in this moment.', { details: { reason: 'taken' } })
  return ownTake(tx, who, projectId, row.takeId)
}

/** The cards that the press names, each once: of the person's own answers in this chat or this run, or sent to them. 404 when one is none of them. */
async function cardsOf(tx: OrgTx, userId: string, projectId: string, of: { chatId: string | null; runId: string | null; isSent: boolean }, pages: CreatePageTakeBody['pages']): Promise<Card[]> {
  const wanted = [...new Map(pages.map((p) => [`${p.messageId}:${p.proposalId}`, p])).values()]
  const rows = await tx.named('specs.page_takes.cards')<Omit<Card, 'documentType'> & { documentType: string | null; kind: SpecDocumentKind | null }>`
    select m.id as "messageId", c.p ->> 'id' as "proposalId", c.p ->> 'documentType' as "documentType", d.kind, coalesce(s.title, d.title, c.p ->> 'title') as title, c.p ->> 'name' as name, c.p ->> 'parent' as parent,
      c.p ->> 'kind' = 'suggestion' or jsonb_array_length(coalesce(c.p -> 'applied' -> 'suggestionIds', '[]'::jsonb)) > 0 as "isChange"
    from spec_agent_chat_messages m join spec_agent_chats h on h.org_id = m.org_id and h.id = m.chat_id and h.deleted_at is null and h.project_id = ${projectId}
      cross join lateral jsonb_array_elements(m.proposals) c(p) left join page_sends x on x.org_id = m.org_id and x.message_id = m.id and x.proposal_id = c.p ->> 'id' and x.sent_to = ${userId}
      left join spec_documents d on c.p ->> 'kind' = 'suggestion' and d.org_id = m.org_id and d.id::text = c.p ->> 'documentId' and d.project_id = ${projectId} left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where m.org_id = ${tx.orgId} and m.id = any(${uuidArray([...new Set(wanted.map((p) => p.messageId))])}::uuid[]) and m.role = 'agent' and (x.id is not null or h.user_id = ${userId} and not ${of.isSent})
      and (c.p ->> 'kind' = 'document' and c.p ->> 'documentType' <> 'note' or c.p ->> 'kind' = 'suggestion')
      and (${of.chatId}::uuid is null or m.chat_id = ${of.chatId}::uuid)
      and (${of.runId}::uuid is null or exists (select 1 from recovery_documents d where d.org_id = m.org_id and d.run_id = ${of.runId}::uuid and d.message_id = m.id and d.proposal_id = c.p ->> 'id'))`
  const found = new Map(rows.flatMap(({ kind, ...r }) => {
    // a page that is gone since the list was read says so in its turn; the words of a skill are no page
    const documentType = r.documentType ?? (kind === null ? 'feature' : pageTypeOf(kind))
    return documentType ? [[`${r.messageId}:${r.proposalId}`, { ...r, documentType, title: r.title ?? '' }] as const] : []
  }))
  const cards = wanted.map((p) => found.get(`${p.messageId}:${p.proposalId}`))
  if (cards.some((c) => c === undefined)) throw new ApiError('not_found', 'One of these pages is not there any more.')
  return cards as Card[]
}

/** The features first, each after the one it goes under, for the designs and specs look for theirs; what changes a page that is there comes last. */
function inOrder(cards: readonly Card[]): Card[] {
  const features = new Map(cards.flatMap((c) => (c.documentType === 'feature' && !c.isChange && c.name ? [[c.name, c] as const] : [])))
  const out = new Set<Card>()
  const add = (card: Card, above: ReadonlySet<Card>) => {
    if (out.has(card) || above.has(card)) return
    const parent = card.parent ? features.get(card.parent) : undefined
    if (parent) add(parent, new Set([...above, card]))
    out.add(card)
  }
  for (const c of cards) if (c.documentType === 'feature' && !c.isChange) add(c, new Set())
  for (const c of cards) if (!c.isChange) out.add(c)
  for (const c of cards) out.add(c)
  return [...out]
}

/** How far it is. One that stands still is taken up again: its server is gone. */
export async function getTake(tx: OrgTx, who: Asker, projectId: string, takeId: string): Promise<PageTake> {
  const take = await ownTake(tx, who, projectId, takeId)
  await wakeTake(tx, take, who.now)
  return takeJson(tx, take, who.now)
}

export async function wakeTake(tx: OrgTx, take: TakeRow, now: Date): Promise<void> {
  if ((take.state === 'working' || take.state === 'undoing') && now.getTime() - take.workedAt.getTime() > STANDS_STILL_MS) await goOnLater(tx, take.id, `still:${Math.floor(now.getTime() / STANDS_STILL_MS)}`)
}

/** Tries the pages once more that could not be made. What has a flag waits for a person, not for another try. */
export async function takeAgain(tx: OrgTx, who: Asker, projectId: string, takeId: string): Promise<PageTake> {
  const take = await ownTake(tx, who, projectId, takeId, { lock: true })
  await mayMakePages(tx, who, projectId)
  if (take.state === 'undoing' || take.state === 'undone') throw new ApiError('conflict', 'This was taken back.', { details: { reason: 'taken_back' } })
  if (take.state === 'working') return takeJson(tx, take, who.now)
  const waits = await tx.named('specs.page_takes.again')`
    update page_take_pages p set state = 'waiting', problem = null where p.org_id = ${tx.orgId} and p.take_id = ${take.id} and p.state = 'failed' and p.message_id is not null and p.problem ->> 'code' <> 'proposal_applied'
      and not exists (select 1 from page_take_pages x where x.org_id = p.org_id and x.message_id = p.message_id and x.proposal_id = p.proposal_id and x.state in ('waiting', 'taken', 'stays')) returning p.id`
  if (waits.length === 0) return takeJson(tx, take, who.now)
  await setTakeState(tx, take.id, 'working', who.now)
  await goOnLater(tx, take.id, `again:${who.now.getTime()}`)
  return takeJson(tx, (await readTake(tx, take.id))!, who.now)
}

/** Takes it back. Pressed twice, or in two tabs, it is done once. 409 `conflict` with `reason` `not_kept` after a day, `working` while pages are still made. */
export async function undoTake(tx: OrgTx, who: Asker, projectId: string, takeId: string): Promise<PageTake> {
  const take = await ownTake(tx, who, projectId, takeId, { lock: true })
  await mayMakePages(tx, who, projectId)
  if (take.state === 'undoing' || take.state === 'undone') return takeJson(tx, take, who.now)
  if (take.doneAt === null) throw new ApiError('conflict', 'Pages are still being taken over.', { details: { reason: 'working' } })
  if (who.now.getTime() > take.doneAt.getTime() + UNDO_MS) throw new ApiError('conflict', `This can be taken back for ${PAGE_TAKE_LIMITS.undoHours} hours only.`, { details: { reason: 'not_kept' } })
  await setTakeState(tx, take.id, 'undoing', who.now)
  await goOnLater(tx, take.id, 'undo')
  return takeJson(tx, (await readTake(tx, take.id))!, who.now)
}
