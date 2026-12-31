/**
 * Takes the pages of a press over, one after the other (BIG-3): each as its own **Take over** does it (`applyProposal`), as the person who
 * pressed. The row of the page says so in the same transaction, so that a server that stops in the middle, or a second one that goes on
 * for it, makes none twice and leaves none out.
 *
 * Before each page is made it is looked at once more: a flag that somebody set a moment ago keeps it back, unless the person takes the flags along.
 */
import { isDbUnavailable, type OrgTx } from '@nexgile/db'
import type { PageTakePage } from '@nexgile/platform-client'
import { ApiError, isApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { pageNow } from '../agent-chat/pages-to-take.ts'
import { applyProposal, type Together } from '../agent-chat/service.ts'
import { runMaterializedHandlers } from '../collab/materialize.ts'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { takeChange } from './changes.ts'
import type { PageTakesEnv } from './env.ts'
import { keepOneByOne } from './one-by-one.ts'
import { holdPage, nextPage, pageLeft, pageSettled, pageTaken, readTake, setTakeState, type Drawn, type TakePageRow, type TakeRow } from './store.ts'

/** The page was made, or left, by another server in this moment. */
export class DoneMeanwhile extends Error {}
/** It is kept back for its flag. */
export class HasFlag extends Error {
  readonly flag: NonNullable<TakePageRow['flag']>
  constructor({ kind, text }: NonNullable<TakePageRow['flag']>) {
    super('the page has a flag')
    this.flag = { kind, text }
  }
}

/** How long one job works before it makes room for others. */
const SLICE_MS = 40_000
/** The database is away: tried again after these, for about two minutes; then the job says so and comes again. */
const WAITS_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 60_000]

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** Does it, again when the database was away for a moment. Whatever `fn` does must be right the second time, too. */
export async function whenBack<T>(fn: () => Promise<T>, wait = sleep): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn()
    } catch (err) {
      if (!isDbUnavailable(err) || i >= WAITS_MS.length) throw err
      await wait(WAITS_MS[i]!)
    }
  }
}

export interface Work {
  orgId: string
  takeId: string
  /** Stops between two pages; the next job goes on. */
  signal?: AbortSignal | undefined
}

/** Goes on with a press. `more`: something is left for the next job. */
export async function goOnTaking(env: PageTakesEnv, work: Work): Promise<'over' | 'more'> {
  const { db, now } = env.chat
  const { orgId } = work
  const until = Date.now() + SLICE_MS
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => whenBack(() => db.withOrg(orgId, fn, { name: `specs.page_takes.${name}` }))
  const take = await inOrg('begin', (tx) => readTake(tx, work.takeId))
  if (!take || take.state !== 'working') return 'over'
  if (take.takenBy === null) {
    // whoever pressed is gone: what was made stays
    await inOrg('ownerless', (tx) => setTakeState(tx, take.id, 'done', new Date(now())))
    return 'over'
  }
  await settleRest(env, orgId, take, inOrg)
  /** What hears of the pages that are there already, one after the other, while the next one is made. */
  let hearing: Promise<void> = Promise.resolve()
  const after = (pageId: string, hear: () => Promise<boolean>) => {
    hearing = hearing.then(async () => ((await hear()) ? inOrg('settle', (tx) => pageSettled(tx, pageId, new Date(now()))) : undefined)).catch((err: unknown) => env.chat.logger.warn('A page of a press is told once more', { event: 'specs.page_takes.not_heard', org_id: orgId, take_id: take.id, err }))
  }
  try {
    for (;;) {
      const page = await inOrg('next', (tx) => nextPage(tx, take.id, 'waiting'))
      if (!page) break
      if (work.signal?.aborted || Date.now() > until) return 'more'
      await takeOne(env, orgId, { ...take, takenBy: take.takenBy }, page, inOrg, (hear) => after(page.id, hear))
    }
  } finally {
    await hearing
  }
  await settleRest(env, orgId, take, inOrg)
  await inOrg('end', async (tx) => {
    const last = await readTake(tx, take.id, { lock: true })
    if (last?.state === 'working') await setTakeState(tx, take.id, 'done', new Date(now()))
  })
  return 'over'
}

type InOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => Promise<T>

async function takeOne(env: PageTakesEnv, orgId: string, take: TakeRow & { takenBy: string }, page: TakePageRow, inOrg: InOrg, after: Together['after']): Promise<void> {
  const { now, logger } = env.chat
  const userId = take.takenBy
  const left = (why: Parameters<typeof pageLeft>[2]) => inOrg('left', (tx) => pageLeft(tx, page, why, new Date(now())))
  const chat = page.messageId === null ? null : await inOrg('chat', (tx) => chatOf(tx, page.messageId!))
  if (page.messageId === null || chat === null) return left({ problem: { code: 'not_found', details: {} } })
  let folders: ReadonlySet<string> = new Set()
  /** Where the features stand that may go under this one now. */
  let stood: ReadonlyMap<string, string | null> = new Map()
  const together: Together = {
    after,
    async before(tx, { chat, message, proposal }) {
      if (!(await holdPage(tx, page.id, 'waiting'))) throw new DoneMeanwhile()
      if (chat.projectId !== take.projectId) throw new ApiError('not_found')
      await keepOneByOne(tx, proposal.documentType)
      if (!take.withFlags) {
        const { flag, checking, isLookedAt } = await pageNow({ flagEnabled: env.chat.flagEnabled, specs: env.specs }, tx, userId, chat.projectId, { chatId: chat.id, messageId: message.id, proposal })
        if (flag) throw new HasFlag(flag)
        if (checking > 0 || isLookedAt) throw new ApiError('conflict', 'An agent still looks at this page.', { details: { reason: 'looked_at' } })
      }
      if (proposal.folder) folders = await foldersOf(tx, take.projectId)
      const under = proposal.documentType === 'feature' && proposal.name ? message.proposals.flatMap((p) => (p.kind === 'document' && p.documentType === 'feature' && p.parent === proposal.name ? (p.applied?.created?.id ?? []) : [])) : []
      stood = proposal.documentType === 'feature' && proposal.name ? await topPlaces(tx, { messageId: message.id, proposalId: proposal.id, name: proposal.name, under }) : new Map()
    },
    async made(tx, { proposal, created }) {
      const more = proposal.folder ? [...(await foldersOf(tx, take.projectId))].filter((id) => !folders.has(id)) : []
      await pageTaken(tx, page, { documentId: created.id, specId: created.specId, ...(await madeOf(tx, created.id, stood)), folders: more }, new Date(now()))
    },
  }
  try {
    if (page.isChange) await whenBack(() => takeChange(env, orgId, take, page))
    else await whenBack(() => applyProposal(env.chat, { orgId, chatId: chat.id, messageId: page.messageId!, proposalId: page.proposalId, isSent: chat.userId !== userId, actor: { userId }, specs: env.specs, workItems: env.workItems, together }))
  } catch (err) {
    if (err instanceof DoneMeanwhile) return
    if (err instanceof HasFlag) return left({ flag: err.flag })
    if (isDbUnavailable(err)) throw err
    if (isApiError(err)) {
      // the transaction was through and its answer was lost: the page is there and its row says so
      if (err.code === 'proposal_applied' && (await inOrg('look', (tx) => holdPage(tx, page.id, 'taken')))) return
      return left({ problem: problemOf(err) })
    }
    logger.error('A page of a press could not be taken over', { event: 'specs.page_takes.failed', org_id: orgId, take_id: take.id, message_id: page.messageId, proposal_id: page.proposalId, err })
    return left({ problem: { code: 'internal', details: {} } })
  }
}

function problemOf(err: ApiError): NonNullable<PageTakePage['problem']> {
  const { reason, limit, max } = (err.details ?? {}) as { reason?: unknown; limit?: unknown; max?: unknown }
  const word = (value: unknown, name: 'reason' | 'limit') => (typeof value === 'string' ? { [name]: value.slice(0, 60) } : {})
  return { code: err.code, details: { ...word(reason, 'reason'), ...word(limit, 'limit'), ...(typeof max === 'number' ? { max } : {}) } }
}

/** Pages that were made just before a server stopped, or while the database was away: the search, the rules and the counts hear of them now. */
async function settleRest(env: PageTakesEnv, orgId: string, take: TakeRow, inOrg: InOrg): Promise<void> {
  const rest = await inOrg('unsettled', (tx) => tx.named('specs.page_takes.unsettled')<{ id: string; documentId: string; specId: string | null; kind: SpecDocumentKind; revision: number }>`
    select p.id, d.id as "documentId", d.spec_id as "specId", d.kind, d.revision::float8 as revision from page_take_pages p join spec_documents d on d.org_id = p.org_id and d.id = p.document_id
    where p.org_id = ${tx.orgId} and p.take_id = ${take.id} and p.state = 'taken' and p.settled_at is null and d.deleted_at is null order by p.position`)
  for (const { id, ...made } of rest) {
    // whatever still fails then is in the log, and the next change of the page repairs it, as with every page
    for (let i = 0; i < 3 && !(await runMaterializedHandlers({ orgId, projectId: take.projectId, ...made }, env.chat.logger)); i++) await sleep(WAITS_MS[i + 1]!)
    await inOrg('settle', (tx) => pageSettled(tx, id, new Date(env.chat.now())))
  }
}

async function chatOf(tx: OrgTx, messageId: string): Promise<{ id: string; userId: string } | null> {
  const [row] = await tx.named('specs.page_takes.chat')<{ id: string; userId: string }>`
    select h.id, h.user_id as "userId" from spec_agent_chat_messages m join spec_agent_chats h on h.org_id = m.org_id and h.id = m.chat_id where m.org_id = ${tx.orgId} and m.id = ${messageId}`
  return row ?? null
}

async function foldersOf(tx: OrgTx, projectId: string): Promise<ReadonlySet<string>> {
  const rows = await tx.named('specs.page_takes.folders')<{ id: string }>`select id from spec_folders where org_id = ${tx.orgId} and project_id = ${projectId}`
  return new Set(rows.map((r) => r.id))
}

/** The text as it was made, and what belongs to the page already: it was there before. */
async function madeOf(tx: OrgTx, documentId: string, stood: ReadonlyMap<string, string | null>): Promise<{ revision: number; drawn: Drawn[] }> {
  const [doc] = await tx.named('specs.page_takes.revision')<{ revision: number }>`select revision::float8 as revision from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  const drawn = await tx.named('specs.page_takes.drawn')<Omit<Drawn, 'position'>>`
    select id, case when parent_id = ${documentId} then 'child' else 'design' end as what from spec_documents
    where org_id = ${tx.orgId} and deleted_at is null and (parent_id = ${documentId} or design_feature_id = ${documentId}) order by id`
  return { revision: doc!.revision, drawn: drawn.map((d) => ({ ...d, position: stood.get(d.id) ?? null })) }
}

/** The features at the top of the tree that this answer, or this run, proposed under a page of this name: they were made before it. */
async function topPlaces(tx: OrgTx, page: { messageId: string; proposalId: string; name: string; under: readonly string[] }): Promise<Map<string, string | null>> {
  const rows = await tx.named('specs.page_takes.top_places')<{ id: string; position: string | null }>`
    select f.id, f.position from spec_documents f
    where f.org_id = ${tx.orgId} and f.kind = 'feature' and f.parent_id is null and f.deleted_at is null and (f.id = any(${uuidArray(page.under)}::uuid[]) or f.id in (
      select u.document_id from recovery_documents r join recovery_documents u on u.org_id = r.org_id and u.run_id = r.run_id and u.kind = 'feature' and u.parent = ${page.name}
      where r.org_id = ${tx.orgId} and r.message_id = ${page.messageId} and r.proposal_id = ${page.proposalId}))`
  return new Map(rows.map((f) => [f.id, f.position]))
}
