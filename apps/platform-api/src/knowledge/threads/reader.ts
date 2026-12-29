/**
 * SRC-13 (#916): a source of saved threads, whatever chat they are from. What it has are the threads that people sent to its project
 * (`knowledge_threads`); nothing else is ever read. Each chat's connector says what a thread is now, and who may read it.
 *
 * **What it becomes.** A thread is one Markdown file with an entry for each message (render.ts). Files are named and not copied.
 *
 * **Listing.** A chat does not say what changed, so each thread is read, some in a page, and its version is the digest of the text
 * that comes of it. A run that somebody caused by sending a thread reads what is due, unless the others were not looked at for as
 * long as the source's interval; every other run reads them all.
 *
 * What people wrote, their names and the names of channels are in no log line, no audit row and no error.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { ConnectionDeps } from '../connections/service.ts'
import type { SourceConnection } from '../connectors/connection-reader.ts'
import { ConnectorError, type CallOptions, type ListOptions, type SourceChange, type SourceFile, type SourceItem, type SourcePage, type SourceReader, type SyncedSource, type WentAway } from '../connectors/connector.ts'
import type { ReadersAsked, ReadersFound, ReadersKnown } from '../connectors/readers.ts'
import type { WrittenThread } from './render.ts'
import { anyDue, forgetWithoutFile, threadsRead, threadsToRead, type SavedThread } from './store.ts'

/** Threads in one page of a listing, and how many of them at a time: Slack allows some fifty such calls a minute, and Teams more. */
const THREADS_PER_PAGE = 10
const AT_ONCE = 3

/** `lookedAt`: when all threads were read last. Between the pages of a run also where it is. */
interface Marker {
  lookedAt: number | null
  run?: { after: string; whole: boolean; began: number }
}
export interface ThreadSource {
  connection: SourceConnection
  source: SyncedSource
  db: ConnectionDeps['db']
  now(): number
}
/** Why a thread is not there for us. */
export type ThreadGone = Extract<WentAway, 'deleted' | 'no_access'>

/** The file's name: the title, without the point at the end of a sentence. */
const nameOf = (title: string) => `${title.replace(/(?<![\s.…])[\s.…]+$/u, '') || title}.md`
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 40)

export abstract class ThreadReader implements SourceReader {
  /** One folder for them all. A channel's name would be a folder's, which everybody in the project sees. */
  protected abstract readonly folder: string

  constructor(protected readonly at: ThreadSource) {}

  /** The thread as it is now; the reason when it is not there. */
  protected abstract thread(externalId: string, url: string | null, signal: AbortSignal): Promise<WrittenThread | ThreadGone>
  abstract readers(items: readonly ReadersAsked[], opts: CallOptions & { known: ReadersKnown; wide: boolean }): Promise<ReadersFound>

  private stored<T>(what: string, work: (tx: OrgTx) => Promise<T>): Promise<T> {
    return this.at.db.withOrg(this.at.source.orgId, work, { name: `knowledge.threads.${what}` })
  }

  async changes(marker: string | null, { signal, runId }: ListOptions): Promise<SourcePage> {
    const { sourceId } = this.at.source
    const at: Marker = marker === null ? { lookedAt: null } : JSON.parse(marker)
    const run = at.run ?? (await this.begin(at.lookedAt))
    const threads = await this.stored('to_read', (tx) => threadsToRead(tx, sourceId, { runId, after: at.run?.after ?? null, whole: run.whole, limit: THREADS_PER_PAGE }))
    const items: SourceChange[] = new Array(threads.length)
    let next = 0
    await Promise.all(
      Array.from({ length: Math.min(AT_ONCE, threads.length) }, async () => {
        while (next < threads.length) {
          const i = next++
          items[i] = await this.item(threads[i]!, signal)
        }
      }),
    )
    const last = threads.at(-1)
    await this.stored('read', async (tx) => {
      await threadsRead(tx, sourceId, runId, threads)
      await forgetWithoutFile(tx, sourceId, items.flatMap((i) => ('gone' in i ? [i.externalId] : [])))
    })
    if (last && threads.length === THREADS_PER_PAGE) return { items, marker: JSON.stringify({ lookedAt: at.lookedAt, run: { ...run, after: last.id } } satisfies Marker), more: true }
    await this.at.connection.works()
    return { items, marker: JSON.stringify({ lookedAt: run.whole ? run.began : at.lookedAt } satisfies Marker), more: false }
  }

  private async begin(lookedAt: number | null): Promise<{ whole: boolean; began: number }> {
    const began = this.at.now()
    const { sourceId } = this.at.source
    const { due, everyMinutes } = await this.stored('begin', async (tx) => {
      const [row] = await tx.named('knowledge.threads.every')<{ every: number }>`select sync_every_minutes as every from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId}`
      return { due: await anyDue(tx, sourceId), everyMinutes: Number(row?.every ?? 60) }
    })
    // a run comes some minutes before or after its time
    return { whole: !due || lookedAt === null || began - lookedAt >= everyMinutes * 60_000 * 0.8, began }
  }

  private async item(thread: SavedThread, signal: AbortSignal): Promise<SourceItem | { externalId: string; gone: true }> {
    const { externalId, url } = thread
    const now = await this.thread(externalId, url, signal)
    if (typeof now === 'string') return { externalId, gone: true }
    return { externalId, name: nameOf(now.title), folderPath: [this.folder], url, version: digest(now.markdown), modifiedAt: now.lastAt, contentType: 'text/markdown', sizeBytes: null }
  }

  async read(item: SourceItem, { signal }: CallOptions): Promise<SourceFile> {
    const now = await this.thread(item.externalId, item.url ?? null, signal)
    if (typeof now === 'string') throw new ConnectorError('not_found')
    return { body: new Blob([now.markdown]).stream(), version: digest(now.markdown), modifiedAt: now.lastAt }
  }

  async whyGone({ externalId }: { externalId: string }, { signal }: CallOptions): Promise<WentAway | null> {
    const now = await this.thread(externalId, null, signal)
    return typeof now === 'string' ? now : null
  }
}
