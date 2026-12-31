/**
 * WLK-2: texts that tell an agent what to do, which the agents of a long run found in what they read (`recovery_orders`;
 * docs/specs/recovery-runs.md#something-odd). Such a text has no effect: everything that an agent reads is data. People are told of it, on the page of
 * the tree and in the report, because whoever owns the product should know that it is there.
 *
 * - **Who finds them:** the readers of a product, in the code and the documents (reading-kind.ts), and the answers that write, in files of Knowledge
 *   and tickets (`note_only_on_paper`). The words are kept only when they stand at that place.
 * - **Who sees them:** what stands in a file, whoever may open that file. Nothing of it goes into a log line.
 */
import type { OrgTx } from '@nexgile/db'
import type { RecoveryOrder } from '@nexgile/platform-client'
import { whereWords } from '@nexgile/spec-model/product-odd'
import type { PartAnswer } from '@nexgile/spec-model/product-reading'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { ticketAddress } from '../../trackers/client.ts'
import { trackersOf } from '../../trackers/store.ts'
import { filePage } from '../repo-sync/host-pages.ts'
import { codeAddresses } from './code-addresses.ts'
import { quoteKeyOf, sameQuote, type PromisePlace } from './source-store.ts'
import { readRepositories, type RunRow } from './store.ts'
import type { KeyMeaning } from './tree-findings.ts'

/** Those of one run, and those that somebody is shown. */
export const RUN_ORDERS_MAX = 200

export type OrderPlace = PromisePlace | { repositoryId: string; path: string; line: number | null }

export interface NewOrder {
  place: OrderPlace
  /** The name of the file, the key of the ticket, or the path. */
  label: string
  quote: string
}

/** A text as a reader's answer is kept: in a file of its part, or in a document. */
export interface KeptOrder {
  words: string
  /** Of the code: the file, and the line where it is known. */
  path?: string
  line?: number
  /** Of a document: the file of Knowledge or, of a repository, its connection with the path in `title`. */
  source?: { kind: 'knowledge' | 'repository'; id: string; title: string }
}

/** What a reader named and what stands there. `texts`: what it was shown, by the keys of its prompt; of a long file the whole text. */
export function keptOrders(answer: PartAnswer, meaning: ReadonlyMap<string, KeyMeaning>, texts: ReadonlyMap<string, string>): KeptOrder[] {
  return (answer.orders ?? []).flatMap((o): KeptOrder[] => {
    const at = meaning.get(o.from)
    const line = whereWords(texts.get(o.from) ?? '', o.words)
    if (at === undefined || line === null) return []
    if (typeof at === 'string') return [{ words: o.words, path: at, line }]
    // a page of the project and what somebody said in Get started are the project's own words
    return at.kind === 'knowledge' || at.kind === 'repository' ? [{ words: o.words, source: { kind: at.kind, id: at.id, title: at.title } }] : []
  })
}

/** The same as rows, of a reader of this repository (null: of documents). */
export const ordersOfReader = (orders: readonly KeptOrder[], repositoryId: string | null): NewOrder[] =>
  orders.flatMap((o): NewOrder[] => {
    if (o.source?.kind === 'knowledge') return [{ place: { fileId: o.source.id, fileVersion: null }, label: o.source.title, quote: o.words }]
    if (o.source) return [{ place: { repositoryId: o.source.id, path: o.source.title, line: null }, label: o.source.title, quote: o.words }]
    return repositoryId !== null && o.path !== undefined ? [{ place: { repositoryId, path: o.path, line: o.line ?? null }, label: o.path, quote: o.words }] : []
  })

export interface OrderRow {
  id: string
  fileId: string | null
  fileVersion: number | null
  trackerId: string | null
  ticketKey: string | null
  comment: number | null
  repositoryId: string | null
  path: string | null
  line: number | null
  label: string
  quote: string
}

const isPath = (place: OrderPlace): place is Extract<OrderPlace, { path: string }> => 'path' in place

/** The orders of a run in the order in which they were found. */
export async function readOrders(tx: OrgTx, runId: string): Promise<OrderRow[]> {
  return tx.named('specs.recovery.orders')<OrderRow>`
    select id, file_id as "fileId", file_version as "fileVersion", tracker_id as "trackerId", ticket_key as "ticketKey", comment, repository_id as "repositoryId", path, line, label, quote
    from recovery_orders where org_id = ${tx.orgId} and run_id = ${runId} order by created_at, id limit ${RUN_ORDERS_MAX}`
}

const isSamePlace = (row: Omit<OrderRow, 'id'>, place: OrderPlace): boolean =>
  isPath(place)
    ? row.repositoryId === place.repositoryId && row.path === place.path
    : 'fileId' in place
      ? row.fileId === place.fileId
      : row.trackerId === place.trackerId && row.ticketKey === place.ticketKey && row.comment === place.comment

const keyOf = (o: NewOrder): string => (isPath(o.place) ? new Bun.CryptoHasher('sha256').update(`code:${o.place.repositoryId}:${o.place.path}\n${o.quote}`).digest('hex') : quoteKeyOf(o.place, o.quote))

/** Keeps those that nobody named yet, and says how many. What is gone meanwhile (a file, a repository) is not kept. */
export async function keepOrders(tx: OrgTx, run: Pick<RunRow, 'id'>, messageId: string | null, orders: readonly NewOrder[], at: Date): Promise<number> {
  if (orders.length === 0) return 0
  const there: Array<Omit<OrderRow, 'id'>> = await readOrders(tx, run.id)
  let kept = 0
  for (const o of orders) {
    if (there.length >= RUN_ORDERS_MAX) break
    if (there.some((row) => isSamePlace(row, o.place) && sameQuote(row.quote, o.quote))) continue
    const code = isPath(o.place) ? o.place : null
    const file = !isPath(o.place) && 'fileId' in o.place ? o.place : null
    const ticket = !isPath(o.place) && 'trackerId' in o.place ? o.place : null
    const row = {
      fileId: file?.fileId ?? null, fileVersion: file?.fileVersion ?? null,
      trackerId: ticket?.trackerId ?? null, ticketKey: ticket?.ticketKey ?? null, comment: ticket?.comment ?? null,
      repositoryId: code?.repositoryId ?? null, path: code?.path ?? null, line: code?.line ?? null,
      label: o.label, quote: o.quote,
    }
    const written = await tx.named('specs.recovery.order_keep')<{ id: string }>`
      insert into recovery_orders (id, org_id, run_id, message_id, file_id, file_version, tracker_id, ticket_key, comment, repository_id, path, line, label, quote, quote_key, created_at)
      select ${Bun.randomUUIDv7()}, ${tx.orgId}, ${run.id}, ${messageId}, ${row.fileId}, ${row.fileVersion}, ${row.trackerId}, ${row.ticketKey}, ${row.comment}, ${row.repositoryId}, ${row.path}, ${row.line}, ${row.label}, ${row.quote}, ${keyOf(o)}, ${at}
      where (${row.fileId}::uuid is null or exists (select 1 from knowledge_files where org_id = ${tx.orgId} and id = ${row.fileId}::uuid))
        and (${row.repositoryId}::uuid is null or exists (select 1 from spec_project_repositories where org_id = ${tx.orgId} and id = ${row.repositoryId}::uuid))
      on conflict (org_id, run_id, quote_key) do nothing returning id`
    if (written.length === 0) continue
    kept++
    there.push(row)
  }
  return kept
}

export interface OrdersReader {
  userId: string
  /** BRN-4: the repositories (lower-case ids) that they can open at the Git host; null: it is not asked. Only called for words that stand in the code. */
  readable: () => Promise<ReadonlySet<string> | null>
}

/** Those that this person may see, each with where it opens. */
export async function ordersFor(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>, { userId, readable }: OrdersReader): Promise<RecoveryOrder[]> {
  const rows = await readOrders(tx, run.id)
  if (rows.length === 0) return []
  const files = rows.flatMap((r) => r.fileId ?? [])
  const open = files.length > 0 ? await readableKnowledgeFiles(tx, userId, files, { countingIn: run.projectId, whenUnchecked: 'leave_out' }) : new Map<string, { name: string }>()
  const trackers = rows.some((r) => r.trackerId !== null) ? await trackersOf(tx, run.projectId) : []
  const addresses = await codeAddresses(tx, rows.flatMap((r) => r.repositoryId ?? []))
  const hasCode = rows.some((r) => r.repositoryId !== null)
  const repositories = hasCode ? await readRepositories(tx, run.id) : []
  const mayRead = hasCode ? await readable() : null
  return rows.flatMap((r): RecoveryOrder[] => {
    const own = { id: r.id, words: r.quote }
    if (r.fileId !== null) {
      const file = open.get(r.fileId)
      return file ? [{ ...own, who: 'file', name: file.name, file: { id: r.fileId, version: r.fileVersion }, url: null }] : []
    }
    if (r.trackerId !== null) {
      const tracker = trackers.find((t) => t.id === r.trackerId)
      return [{ ...own, who: 'ticket', name: r.ticketKey!, file: null, url: tracker ? ticketAddress(tracker.address, r.ticketKey!) : null }]
    }
    const repository = repositories.find((x) => x.id === r.repositoryId)
    const address = addresses.get(r.repositoryId!)
    if (mayRead && !(address && mayRead.has(address.gitRepositoryId.toLowerCase()))) return []
    const inOther = repositories.length > 1 && repository ? `${repository.fullName}: ` : ''
    return [{ ...own, who: 'code', name: `${inOther}${r.path}${r.line === null ? '' : `:${r.line}`}`, file: null, url: address ? filePage(address, { path: r.path!, commit: repository?.commitSha ?? null, ...(r.line === null ? {} : { from: r.line }) }) : null }]
  })
}
