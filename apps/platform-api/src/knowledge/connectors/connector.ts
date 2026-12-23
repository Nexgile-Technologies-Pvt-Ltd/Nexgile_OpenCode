/**
 * What the sync (SRC-5, sync.ts) needs to know of a document system, and all it knows of one: a connector lists what
 * changed at the source, page by page, and reads one original's bytes. SharePoint (SRC-3) and Confluence (SRC-4) are
 * connectors; their settings, addresses and credentials stay behind this interface.
 *
 * Everything a connector answers comes from outside: the sync cleans names, addresses and ids before it stores them
 * (sync-rules.ts), and never logs one. A connector says what went wrong with a `ConnectorError`, whose code is all that
 * is kept of it: any other error counts as `unavailable`, and its message is dropped.
 */
import type { Db } from '@nexgile/db'

/** An original at the source, as a listing names it. */
export interface SourceItem {
  /** The id it keeps there when it is renamed or moved. */
  externalId: string
  /** With its extension, which people see here too. */
  name: string
  /** The folders it is in, from the top; absent or empty: none. */
  folderPath?: readonly string[]
  /** Where a person opens it (https). */
  url?: string | null
  /** Changes with its content; null when the source has none, and then each listing reads the bytes to find out. */
  version: string | null
  modifiedAt?: Date | null
  contentType: string
  /** Null when the listing does not say. */
  sizeBytes: number | null
  /**
   * The `externalId` of the original it is attached to (a page's file): the copies are linked the same way. Null: to none
   * (any more); absent: this source has no such links, and the file keeps what it has.
   */
  attachedTo?: string | null
}

/** One line of a listing: an original that is there (new, changed, or in a full listing any), or the id of one that is gone. */
export type SourceChange = SourceItem | { externalId: string; gone: true }

export interface SourcePage {
  /** The same original twice: the later one counts. */
  items: readonly SourceChange[]
  /**
   * Where to go on: the next page while there is `more`, and after the last page the place later changes start from. It may
   * hold a token, so it is stored encrypted. Null after the last page: the source cannot say what changed, so the next run
   * lists everything again (an original with the version we hold is still not read).
   */
  marker: string | null
  more: boolean
}

/** An original's bytes with what is true of these bytes, when that is newer than the listing. */
export interface SourceFile {
  body: ReadableStream<Uint8Array>
  version?: string | null
  modifiedAt?: Date | null
  contentType?: string
}

/** The source a connector is opened for: a `knowledge_sources` row of the connector's kind. */
export interface SyncedSource {
  orgId: string
  sourceId: string
}

export interface CallOptions {
  /** Aborted when the call takes too long, or when the job lost its source to another worker. */
  signal: AbortSignal
}

export interface ListOptions extends CallOptions {
  /**
   * The run that lists, a UUIDv7: the same for all pages of one listing, also for a page that two workers ask for at once,
   * and greater than the one of any listing before. What a connector writes down while it lists goes under this id.
   */
  runId: string
}

/** One earlier or current version of an original, as the source's own list of versions has it (JSY-5). */
export interface SourceVersion {
  /** As the source counts it: `3.0`, `12`. */
  label: string
  madeAt: Date
  /** The name of who made it; null when the source does not say. */
  by: string | null
  /** What that person wrote about the version, when the source keeps such a note. */
  note?: string | null
}

/** One job's view of a source: its settings and credential were read once. */
export interface SourceReader {
  /** The page at `marker`; null: the first page of everything that is there. */
  changes(marker: string | null, opts: ListOptions): Promise<SourcePage>
  read(item: SourceItem, opts: CallOptions): Promise<SourceFile>
  /** Every version the source keeps of an original, in any order (JSY-5); absent when it keeps none. */
  versions?(item: Pick<SourceItem, 'externalId'>, opts: CallOptions): Promise<readonly SourceVersion[]>
}

export interface KnowledgeConnector {
  /** `knowledge_sources.kind` of the sources it reads. */
  readonly kind: string
  /** Its readers have `versions`: people are offered to take them over as a document's history. */
  readonly listsVersions?: boolean
  open(source: SyncedSource, ctx: CallOptions & { db: Db }): Promise<SourceReader>
}

/**
 * About one original: it is not there any more, or it cannot be copied whatever we do. The file is left out with this
 * reason, and the run goes on.
 */
export const ITEM_ERRORS = ['not_found', 'too_large', 'unsupported_type', 'empty_file'] as const
/**
 * About the source: the run cannot go on now. `unavailable` is tried again before the run gives up. `throttled` (429, or
 * 503): the source asks for time, and no request goes to it before then. `marker_expired` (410): the listing cannot go
 * on from the marker it was given, so everything is listed once more.
 */
export const SOURCE_ERRORS = ['unauthorized', 'unavailable', 'throttled', 'marker_expired'] as const
export type ConnectorErrorCode = (typeof ITEM_ERRORS)[number] | (typeof SOURCE_ERRORS)[number]

export class ConnectorError extends Error {
  /** Of `throttled`: the answer's `Retry-After` as it came (seconds or a date), or null when it had none. */
  readonly retryAfter: string | null

  constructor(
    readonly code: ConnectorErrorCode,
    opts: { retryAfter?: string | null } = {},
  ) {
    super(`knowledge connector: ${code}`)
    this.name = 'ConnectorError'
    this.retryAfter = opts.retryAfter ?? null
  }
}

/** The connectors of this process by kind; a source of another kind is not synced here. */
export class ConnectorRegistry {
  private readonly byKind = new Map<string, KnowledgeConnector>()

  register(connector: KnowledgeConnector): void {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(connector.kind) || connector.kind === 'api') throw new Error(`knowledge connector: not a kind a connector can have: ${connector.kind}`)
    if (this.byKind.has(connector.kind)) throw new Error(`knowledge connector registered twice: ${connector.kind}`)
    this.byKind.set(connector.kind, connector)
  }

  get(kind: string): KnowledgeConnector | undefined {
    return this.byKind.get(kind)
  }

  get kinds(): string[] {
    return [...this.byKind.keys()]
  }
}
