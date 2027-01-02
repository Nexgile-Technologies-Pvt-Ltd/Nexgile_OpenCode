/**
 * The changes of pages that exist, in a press on many pages (BIG-3): what the agent proposed goes into the text as **Suggest** and **Accept** of the
 * card do it, as the person who pressed, and **Undo** takes it out again as the undo of a decision does (suggestions.ts). The suggestions
 * of a page that was made before with its text as suggestions are accepted in the same way.
 *
 * Unlike a new page this takes several transactions. The row of the page says how far it is (`by_press`: the suggestions are the
 * press's own; `suggestion_ids`), so that a server that goes on for another one puts nothing twice into the text and leaves nothing half done.
 */
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import type { FindingKind } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { isChange, lookAtChanges } from '../agent-chat/changes-to-take.ts'
import { pageNow } from '../agent-chat/pages-to-take.ts'
import type { DocumentProposal } from '../agent-chat/proposals.ts'
import { applyProposal, pageTakenBack } from '../agent-chat/service.ts'
import { readChat, readMessage } from '../agent-chat/store.ts'
import { readLiveDocument } from '../collab/index.ts'
import { chatOfSent, NOT_SENT } from '../page-sends/store.ts'
import { decideSuggestions, dropUnrecorded, marked, undoDecisions, waitAgain, withdrawOwn, type SuggestionActor } from '../suggestions.ts'
import type { PageTakesEnv } from './env.ts'
import { keepOneByOne } from './one-by-one.ts'
import { claimPage, HELD_MS, holdPage, letGoOfPage, pageBack, pageTaken, touchTake, type TakePageRow, type TakeRow } from './store.ts'
import { DoneMeanwhile, HasFlag, sleep, whenBack } from './take.ts'

type Taking = TakeRow & { takenBy: string }

/** The card as it stands now. */
interface Now {
  chatId: string
  /** The chat is somebody else's, who sent the page. */
  isSent: boolean
  documentId: string
  specId: string | null
  /** `half`: its suggestions were being made when the server stopped. */
  state: 'waits' | 'text_waits' | 'taken' | 'half'
  /** The suggestions that nobody decided yet. */
  pending: string[]
  flag: { kind: FindingKind; text: string } | null
  /** What a card of a change says. */
  changes: ReadonlyArray<{ find: string; replace: string }>
}

const agentOf = (take: Taking, chatId: string): SuggestionActor => ({ userId: take.takenBy, source: 'agent', sourceRef: `agent-chat:${chatId}` })
const personOf = (take: Taking): SuggestionActor => ({ userId: take.takenBy, source: 'person' })

async function cardNow(env: PageTakesEnv, tx: OrgTx, take: Taking, page: TakePageRow): Promise<Now> {
  const gone = () => new ApiError('not_found')
  const message = page.messageId === null ? null : await readMessage(tx, page.messageId)
  const chat = message && (await readChat(tx, message.chatId))
  const proposal = message?.proposals.find((p) => p.id === page.proposalId)
  if (!message || !chat || !proposal || chat.deletedAt || chat.projectId !== take.projectId) throw gone()
  if (chat.userId !== take.takenBy) await chatOfSent(tx, { chatId: chat.id, messageId: message.id, proposalId: proposal.id }, take.takenBy)
  if (message.status === 'streaming') throw new ApiError('turn_in_progress')
  const now = new Date(env.chat.now())
  if (isChange(proposal)) {
    const [found] = await lookAtChanges(tx, take.takenBy, chat.projectId, [{ chatId: chat.id, messageId: message.id, isWriting: false, userId: take.takenBy, proposal }], NOT_SENT, now)
    const { state, created, suggestionIds, flag } = found?.page ?? {}
    if (!created || (state !== 'waits' && state !== 'text_waits' && state !== 'taken')) throw gone()
    const isHalf = page.byPress && state === 'taken' && page.suggestionIds.length === 0 && (proposal.applied?.suggestionIds ?? []).length === 0
    return { chatId: chat.id, isSent: chat.userId !== take.takenBy, documentId: created.id, specId: created.specId, state: isHalf ? 'half' : state, pending: suggestionIds ?? [], flag: flag ?? null, changes: proposal.changes }
  }
  const made = proposal.kind === 'document' ? proposal.applied : null
  if (!made?.created) throw gone()
  const { flag } = await pageNow({ flagEnabled: env.chat.flagEnabled, specs: env.specs }, tx, take.takenBy, chat.projectId, { chatId: chat.id, messageId: message.id, proposal: proposal as DocumentProposal })
  const pending = await inState(tx, made.suggestionIds ?? [], 'pending')
  return { chatId: chat.id, isSent: chat.userId !== take.takenBy, documentId: made.created.id, specId: made.created.specId, state: pending.length > 0 ? 'text_waits' : 'taken', pending, flag, changes: [] }
}

async function inState(tx: OrgTx, ids: readonly string[], state: 'pending' | 'accepted'): Promise<string[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('specs.page_takes.suggestions')<{ id: string }>`select id from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and status = ${state} order by created_at, id`
  return rows.map((r) => r.id)
}

async function noteChange(tx: OrgTx, page: TakePageRow, me: string, now: Date, at: { documentId: string; specId: string | null; ids: readonly string[]; byPress: boolean }): Promise<void> {
  const rows = await tx.named('specs.page_takes.note_change')`
    update page_take_pages set document_id = ${at.documentId}, spec_id = ${at.specId}, suggestion_ids = ${uuidArray(at.ids)}::uuid[], by_press = ${at.byPress}, held_until = ${new Date(now.getTime() + HELD_MS)}
    where org_id = ${tx.orgId} and id = ${page.id} and held_by = ${me} returning id`
  // this server was away for so long that another one went on
  if (rows.length === 0) throw new DoneMeanwhile()
}

type InOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => Promise<T>

/** Does it as the only server that works on this change; one that comes meanwhile waits, and finds it done. */
async function alone(env: PageTakesEnv, orgId: string, take: Taking, page: TakePageRow, state: 'waiting' | 'taken', fn: (inOrg: InOrg, me: string) => Promise<void>): Promise<void> {
  const me = Bun.randomUUIDv7()
  const inOrg: InOrg = (name, run) => whenBack(() => env.chat.db.withOrg(orgId, run, { userId: take.takenBy, name: `specs.page_takes.${name}` }))
  for (;;) {
    const mine = await inOrg('claim', (tx) => claimPage(tx, page.id, state, me, new Date(env.chat.now())))
    if (mine === null) return
    if (mine !== 'busy') break
    await sleep(500)
  }
  try {
    await fn(inOrg, me)
  } finally {
    // when even that fails, the time of it does it
    await env.chat.db.withOrg(orgId, (tx) => letGoOfPage(tx, page.id, me), { name: 'specs.page_takes.let_go' }).catch(() => undefined)
  }
}

/** Puts one change into the text of its page. What it throws leaves the page as it was; begun once more after a stop, or when the database is back, it goes on. */
export const takeChange = (env: PageTakesEnv, orgId: string, take: Taking, page: TakePageRow): Promise<void> => alone(env, orgId, take, page, 'waiting', async (inOrg, me) => {
  const at = () => new Date(env.chat.now())
  const now = await inOrg('change', async (tx) => {
    const held = await holdPage(tx, page.id, 'waiting')
    if (!held) throw new DoneMeanwhile()
    const card = await cardNow(env, tx, take, held)
    // whatever this press began it also ends
    if (card.specId !== null && card.state !== 'half' && !held.byPress) await keepOneByOne(tx, 'spec')
    for (const action of ['document.suggest', 'suggestion.decide'] as const) await env.chat.checkSpecs(tx, personOf(take), action, { projectId: take.projectId, documentId: card.documentId })
    // one whose words are on the page already is gone through with, whatever came since
    if (card.flag && !take.withFlags && !held.byPress && held.suggestionIds.length === 0) throw new HasFlag(card.flag)
    const isOwn = card.state === 'waits' || card.state === 'half'
    if (card.state === 'taken' && held.suggestionIds.length === 0) throw new ApiError('proposal_applied')
    const next = { ...card, ids: isOwn ? [] : [...new Set([...held.suggestionIds, ...card.pending])], byPress: isOwn || held.byPress, wasBegun: held.suggestionIds.length > 0 }
    await noteChange(tx, held, me, at(), next)
    await touchTake(tx, take.id, at())
    return next
  })
  if (now.state === 'half') await clearHalf(env, orgId, take, page, me, now, inOrg)
  if (now.state === 'waits' || now.state === 'half') {
    const { proposal } = await applyProposal(env.chat, { orgId, chatId: now.chatId, messageId: page.messageId!, proposalId: page.proposalId, isSent: now.isSent, actor: { userId: take.takenBy }, specs: env.specs, workItems: env.workItems }).catch(async (err: unknown) => {
      // half of it may be on the page: the next try takes that out first
      if (isDbUnavailable(err)) throw err
      // nothing was made, or whoever pressed on the card itself at this moment made it
      await inOrg('not_ours', (tx) => noteChange(tx, page, me, at(), { ...now, ids: [], byPress: false }))
      throw err
    })
    now.ids = proposal.applied?.suggestionIds ?? []
    await inOrg('change_waits', (tx) => noteChange(tx, page, me, at(), now))
  }
  const { ids, documentId, specId } = now
  try {
    const { skipped } = await whenBack(() => decideSuggestions(env.chat.suggestions, personOf(take), orgId, documentId, { decision: 'accept', ids }, { canUndo: true }))
    const accepted = await inOrg('accepted', (tx) => inState(tx, ids, 'accepted'))
    // the server that stopped had them in the text already, and nobody wrote that down: nothing can take them out again by itself
    if (accepted.length === 0 && now.wasBegun && (await isInText(env, orgId, now))) now.ids = []
    else if (accepted.length === 0) throw new ApiError('conflict', 'The page has other words by now.', { details: { reason: skipped[0]?.reason ?? 'outdated' } })
  } catch (err) {
    // what the press itself put on the page goes with it, and the card waits where it was
    if (now.byPress && !isDbUnavailable(err)) await takeOut(env, orgId, take, page, me, now, inOrg)
    throw err
  }
  await inOrg('change_taken', async (tx) => {
    const held = await holdPage(tx, page.id, 'waiting')
    if (!held) return
    await noteChange(tx, held, me, at(), now)
    await pageTaken(tx, held, { documentId, specId, revision: null, folders: [], drawn: [], isHeard: true }, at())
  })
})

/** The letters of a text, without the numbers of requirements: the platform may have given others meanwhile. */
const words = (text: string) => text.replace(/\b(?:REQ|AC)-[A-Z][A-Z0-9-]{0,80}-\d+(?:\.\d+)?\b/gi, '').replace(/[^\p{L}\p{N}]+/gu, '')

/** Whether the words of the change stand on the page, and wait for nobody. */
async function isInText(env: PageTakesEnv, orgId: string, now: Pick<Now, 'documentId' | 'changes'> & { ids: readonly string[] }): Promise<boolean> {
  if ((await marked(env.chat.suggestions, orgId, now.documentId, now.ids)).size > 0) return false
  const text = await (env.chat.suggestions.readLiveDocument ?? readLiveDocument)(orgId, now.documentId, ({ doc, adapter, kind }) => words(adapter.toMarkdown(doc, kind)))
  return text !== null && now.changes.every((c) => text.includes(words(c.replace)))
}

/** Suggestions that the server was making when it stopped: no card names them, and one may have no record yet. They go, and the card waits again. */
async function clearHalf(env: PageTakesEnv, orgId: string, take: Taking, page: TakePageRow, me: string, now: Pick<Now, 'chatId' | 'documentId' | 'specId' | 'changes'>, inOrg: InOrg): Promise<void> {
  const half = await inOrg('half_made', (tx) => tx.named('specs.page_takes.half_made')<{ id: string }>`
    select s.id from spec_suggestions s where s.org_id = ${tx.orgId} and s.document_id = ${now.documentId} and s.author_user_id = ${take.takenBy} and s.source = 'agent' and s.status = 'pending'
      and s.source_ref ->> 'agentChatId' = ${now.chatId} and s.created_at >= ${take.createdAt}
      and not exists (select 1 from spec_agent_chat_messages m cross join lateral jsonb_array_elements(m.proposals) c(p)
        where m.org_id = s.org_id and m.chat_id = ${now.chatId}::uuid and c.p -> 'applied' -> 'suggestionIds' @> to_jsonb(s.id::text))`)
  await whenBack(() => dropUnrecorded(env.chat.suggestions, agentOf(take, now.chatId), orgId, now.documentId, (s) => `${s.inserted}${s.deleted}`.trim() !== '' && now.changes.some((c) => words(c.replace).includes(words(s.inserted)) && words(c.find).includes(words(s.deleted)))))
  await takeOut(env, orgId, take, page, me, { ...now, ids: half.map((r) => r.id) }, inOrg, { again: true })
}

/** The suggestions leave the page, and the card waits again. `again`: they are made anew at once. */
async function takeOut(env: PageTakesEnv, orgId: string, take: Taking, page: TakePageRow, me: string, now: Pick<Now, 'chatId' | 'documentId' | 'specId'> & { ids: readonly string[] }, inOrg: InOrg, { again = false } = {}): Promise<void> {
  const { chatId, documentId, specId } = now
  const pending = await inOrg('take_out', (tx) => inState(tx, now.ids, 'pending'))
  if (pending.length > 0) await whenBack(() => withdrawOwn(env.chat.suggestions, agentOf(take, chatId), orgId, documentId, pending))
  await inOrg('card_waits', async (tx) => {
    if (page.messageId) await pageTakenBack(env.chat, tx, { messageId: page.messageId, proposalId: page.proposalId, documentId }, { userId: take.takenBy })
    await noteChange(tx, page, me, new Date(env.chat.now()), { documentId, specId, ids: [], byPress: again })
  })
}

/** Takes one change out of its page again. When somebody wrote in its words since, the page stays as it is. */
export const takeChangeBack = (env: PageTakesEnv, orgId: string, take: Taking, page: TakePageRow): Promise<void> => alone(env, orgId, take, page, 'taken', async (inOrg) => {
  const { documentId, suggestionIds: ids } = page
  const end = (stays: Parameters<typeof pageBack>[2]) => inOrg('change_back', async (tx) => ((await holdPage(tx, page.id, 'taken')) ? pageBack(tx, page, stays, new Date(env.chat.now())) : undefined))
  const isThere =
    documentId !== null &&
    (await inOrg('change_there', async (tx) => {
      const [row] = await tx.named('specs.page_takes.change_there')`
        select 1 from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
      if (row) await env.chat.checkSpecs(tx, personOf(take), 'suggestion.decide', { projectId: take.projectId, documentId })
      return row !== undefined
    }))
  if (!isThere) return end(['deleted'])
  // nobody knows which words of it are the change
  if (ids.length === 0) return end(['text'])
  await whenBack(() => waitAgain(env.chat.suggestions, personOf(take), orgId, documentId, ids))
  const accepted = await inOrg('change_accepted', (tx) => inState(tx, ids, 'accepted'))
  if (accepted.length > 0) {
    const { refused } = await whenBack(() => undoDecisions(env.chat.suggestions, personOf(take), orgId, documentId, accepted))
    // what could be taken out waits on the page again, beside the words that somebody made their own
    if (refused.some((r) => r.reason !== 'waiting')) return end(['text'])
  }
  const chatId = page.messageId === null ? null : await inOrg('change_chat', async (tx) => (await readMessage(tx, page.messageId!))?.chatId ?? null)
  if (page.byPress && chatId !== null) {
    const pending = await inOrg('change_pending', (tx) => inState(tx, ids, 'pending'))
    if (pending.length > 0) await whenBack(() => withdrawOwn(env.chat.suggestions, agentOf(take, chatId), orgId, documentId, pending))
    await inOrg('change_card', (tx) => pageTakenBack(env.chat, tx, { messageId: page.messageId!, proposalId: page.proposalId, documentId }, { userId: take.takenBy }))
  }
  return end([])
})
