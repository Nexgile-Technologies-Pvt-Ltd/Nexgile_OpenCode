/**
 * Slack (SRC-13, #916): the connector of sources of the kind `slack`, over the bot token of an app in the customer's workspace.
 * What such a source has are the threads that people sent to its project (`knowledge_threads`); nothing else is ever read.
 *
 * **What it becomes.** A thread is one Markdown file with an entry for each message (../render.ts). Files are named and not copied.
 *
 * **Listing.** Slack does not say what changed, so each thread is read, some in a page, and its version is the digest of the text
 * that comes of it. A run that somebody caused by sending a thread reads what is due, unless the others were not looked at for as
 * long as the source's interval; every other run reads them all.
 *
 * **Gone.** A thread without a message, and one of a channel that the app is not in (any more): Slack says the same of a channel
 * that was deleted. Whoever takes the app out of a channel takes its threads out of Specs with it.
 *
 * What people wrote, their names and the names of channels are in no log line, no audit row and no error.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_THREAD_LIMITS } from '@nexgile/platform-client'
import type { ConnectionDeps } from '../../connections/service.ts'
import { openSourceConnection, type SourceConnection } from '../../connectors/connection-reader.ts'
import { ConnectorError, type CallOptions, type KnowledgeConnector, type ListOptions, type SourceChange, type SourceFile, type SourceItem, type SourcePage, type SourceReader, type SyncedSource, type WentAway } from '../../connectors/connector.ts'
import type { ReadersAsked, ReadersFound, ReadersKnown } from '../../connectors/readers.ts'
import { writeThread, type WrittenThread } from '../render.ts'
import { anyDue, forgetWithoutFile, threadsRead, threadsToRead, type SavedThread } from '../store.ts'
import { asThread, isClosed, isGone, namesOf, peopleIn, readThreadKey, SLACK, slackAsk, slackChannel, SlackNo, threadMessages, type SlackAsk } from './calls.ts'
import { SlackReaders } from './readers.ts'

/** Threads in one page of a listing, and how many of them at a time: Slack allows some fifty such calls a minute. */
const THREADS_PER_PAGE = 10
const AT_ONCE = 3
/** 200 messages with all that Slack says of each. */
const ANSWER_MAX_BYTES = 16 * 1024 * 1024
/** One folder for them all. A channel's name would be a folder's, which everybody in the project sees. */
export const SLACK_FOLDER = 'Slack threads'

type Db = ConnectionDeps['db']
/** `lookedAt`: when all threads were read last. Between the pages of a run also where it is. */
interface Marker {
  lookedAt: number | null
  run?: { after: string; whole: boolean; began: number }
}

/** The file's name: the title, without the point at the end of a sentence. */
const nameOf = (title: string) => `${title.replace(/[\s.…]+$/u, '') || title}.md`
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 40)

/** What Slack does not answer for a reason of its own is a wait; what is about the thread is the caller's. */
const orWait = (err: unknown): never => {
  throw err instanceof SlackNo ? new ConnectorError('unavailable') : err
}

class SlackReader implements SourceReader {
  private readonly channels = new Map<string, Promise<string | null>>()
  private readonly people: SlackReaders

  constructor(
    private readonly connection: SourceConnection,
    private readonly source: SyncedSource,
    private readonly db: Db,
    private readonly now: () => number,
  ) {
    this.people = new SlackReaders({ ask: (signal) => this.ask(signal), workspaceId: this.workspaceId, now })
  }

  private get workspaceId(): string {
    return this.connection.session.config.workspaceId ?? ''
  }

  private ask(signal: AbortSignal): SlackAsk {
    return slackAsk(this.connection.request, signal, { maxBytes: ANSWER_MAX_BYTES })
  }

  private stored<T>(what: string, work: (tx: OrgTx) => Promise<T>): Promise<T> {
    return this.db.withOrg(this.source.orgId, work, { name: `knowledge.threads.${what}` })
  }

  /** What the channel is called now; null when the app may not ask. */
  private channelName(id: string, signal: AbortSignal): Promise<string | null> {
    let name = this.channels.get(id)
    if (!name) {
      name = this.connection
        .getIfAllowed(`/conversations.info?channel=${encodeURIComponent(id)}`, { signal })
        .then(async (answer) => (answer?.ok === true ? ((await slackChannel(async () => answer, id))?.name ?? null) : null))
      this.channels.set(id, name)
      name.catch(() => this.channels.delete(id))
    }
    return name
  }

  /** The thread as it is now; the reason when it is not there for us. */
  private async thread(externalId: string, url: string | null, signal: AbortSignal): Promise<WrittenThread | Extract<WentAway, 'deleted' | 'no_access'>> {
    const id = readThreadKey(externalId)
    if (!id) return 'deleted'
    const ask = this.ask(signal)
    try {
      const read = await threadMessages(ask, id, KNOWLEDGE_THREAD_LIMITS.messages)
      if (read.messages.length === 0) return 'deleted'
      const [people, channel] = await Promise.all([
        namesOf(ask, { connectionId: this.connection.connectionId, workspaceId: this.workspaceId, now: this.now() }, peopleIn(read.messages)),
        this.channelName(id.channel, signal),
      ])
      return writeThread(asThread({ url, channel }, read, people)) ?? 'deleted'
    } catch (err) {
      if (isGone(err)) return 'deleted'
      if (isClosed(err)) return 'no_access'
      return orWait(err)
    }
  }

  async changes(marker: string | null, { signal, runId }: ListOptions): Promise<SourcePage> {
    const { sourceId } = this.source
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
    await this.connection.works()
    return { items, marker: JSON.stringify({ lookedAt: run.whole ? run.began : at.lookedAt } satisfies Marker), more: false }
  }

  private async begin(lookedAt: number | null): Promise<{ whole: boolean; began: number }> {
    const began = this.now()
    const { due, everyMinutes } = await this.stored('begin', async (tx) => {
      const [row] = await tx.named('knowledge.threads.every')<{ every: number }>`select sync_every_minutes as every from knowledge_sources where id = ${this.source.sourceId} and org_id = ${tx.orgId}`
      return { due: await anyDue(tx, this.source.sourceId), everyMinutes: Number(row?.every ?? 60) }
    })
    // a run comes some minutes before or after its time
    return { whole: !due || lookedAt === null || began - lookedAt >= everyMinutes * 60_000 * 0.8, began }
  }

  private async item(thread: SavedThread, signal: AbortSignal): Promise<SourceItem | { externalId: string; gone: true }> {
    const { externalId, url } = thread
    const now = await this.thread(externalId, url, signal)
    if (typeof now === 'string') return { externalId, gone: true }
    return { externalId, name: nameOf(now.title), folderPath: [SLACK_FOLDER], url, version: digest(now.markdown), modifiedAt: now.lastAt, contentType: 'text/markdown', sizeBytes: null }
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

  readers(items: readonly ReadersAsked[], { signal, known, wide }: CallOptions & { known: ReadersKnown; wide: boolean }): Promise<ReadersFound> {
    return this.people.of(items, known, signal, wide)
  }
}

export class SlackConnector implements KnowledgeConnector {
  readonly kind = SLACK

  constructor(private readonly connections: ConnectionDeps) {}

  async open(source: SyncedSource, { db }: { db: Db; signal: AbortSignal }): Promise<SourceReader> {
    return new SlackReader(await openSourceConnection(this.connections, source, SLACK), source, db, this.connections.now)
  }
}
