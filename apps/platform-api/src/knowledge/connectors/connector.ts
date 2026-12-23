/**
 * What the sync (SRC-5, sync.ts) needs to know of a document system, and all it knows of one: a connector lists what
 * changed at the source, page by page, and reads one original's bytes. SharePoint (SRC-3), Confluence (SRC-4) and Google
 * Drive (SRC-12) are connectors; their settings, addresses and credentials stay behind this interface.
 *
 * Everything a connector answers comes from outside: the sync cleans names, addresses and ids before it stores them
 * (sync-rules.ts), and never logs one. A connector says what went wrong with a `ConnectorError`, whose code is all that
 * is kept of it: any other error counts as `unavailable`, and its message is dropped.
 */
import type { Db } from '@nexgile/db'
import type { SourceDays } from '../validity/source-days.ts'
import type { ReadersAsked, ReadersFound, ReadersKnown } from './readers.ts'

/** TRC-5: who keeps an original, as its source names them. */
export interface SourceOwner {
  /** The id of an account there, for `SourceReader.person`; null when the name is all there is: a role, a team, a text. */
  ref: string | null
  name: string | null
}

/** SRC-15: a label as a list of the source names it. A list of SharePoint has the name of a sensitivity label and not its id. */
export interface SourceLabel {
  origin: 'microsoft' | 'confluence'
  name: string
}

/** An original at the source, as a listing names it. */
export interface SourceItem {
  /** The id it keeps there when it is renamed or moved. */
  externalId: string
  /** With its extension, which people see here too. */
  name: string
  /**
   * Where it is: the names of its folders from the top (absent or empty: none), or the id of the folder it is in, when the
   * listing has the folders too (`SourceFolder`).
   */
  folderPath?: readonly string[]
  parentId?: string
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
  /** The name of who changed it last, for people to read. */
  modifiedBy?: string | null
  /**
   * REG-3: the words the source has for the state of the original ("Pending", a page's status, its labels), as they are
   * there; empty: it has none (any more). Absent: the source does not say, and the file keeps what it has.
   */
  stateWords?: readonly string[]
  /**
   * TRC-4: the first and the last day it holds, `YYYY-MM-DD`, where the source has columns for them that somebody named;
   * null: it has no such day (any more). Absent: the source does not say, and the file keeps what it has.
   */
  validity?: SourceDays
  /** TRC-5: who keeps it; null: the source names nobody (any more). Absent: the source does not say, and the file keeps what it has. */
  owner?: SourceOwner | null
  /** SRC-15: its confidentiality labels; empty: it has none (any more). Absent: the source does not say, and the file keeps what it has. */
  labels?: readonly SourceLabel[]
  /** The connector knows from the listing that it must not be copied: it is left out with this reason. */
  leftOut?: ItemErrorCode
}

/**
 * A folder at the source (SRC-3). The sync keeps the tree of the folders a source lists, so a connector need not know
 * where a file is, and lists everything once more when a folder it knows has another name or place, or is gone: a source
 * that lists what changed does not name the files below such a folder. In any order; the top has no parent.
 */
export interface SourceFolder {
  externalId: string
  folder: true
  name: string
  parentId: string | null
}

/** One line of a listing: an original or a folder that is there (new, changed, or in a full listing any), or the id of one that is gone. */
export type SourceChange = SourceItem | SourceFolder | { externalId: string; gone: true }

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
  modifiedBy?: string | null
  /** As `SourceItem.stateWords`. */
  stateWords?: readonly string[]
  /** As `SourceItem.validity`. */
  validity?: SourceDays
  /** As `SourceItem.owner`. */
  owner?: SourceOwner | null
  /** As `SourceItem.labels`. */
  labels?: readonly SourceLabel[]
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

/**
 * TRC-3: what became of an original. `no_access`: it may be there still, but the connection does not see it any more;
 * `out_of_scope`: it is there, and not among what was chosen for the source (any more).
 */
export type WentAway = 'archived' | 'deleted' | 'out_of_scope' | 'no_access'

/** One job's view of a source: its settings and credential were read once. */
export interface SourceReader {
  /** The page at `marker`; null: the first page of everything that is there. */
  changes(marker: string | null, opts: ListOptions): Promise<SourcePage>
  read(item: SourceItem, opts: CallOptions): Promise<SourceFile>
  /**
   * TRC-3: why an original that the listing does not name any more, or names as gone, went away; null: the source does not
   * say. `not_found` is an answer here, never an error. Absent: this source cannot tell.
   */
  whyGone?(item: { externalId: string; /** The original it was attached to. */ attachedTo: string | null }, opts: CallOptions): Promise<WentAway | null>
  /**
   * TRC-5: the person behind a `SourceOwner.ref`: their name, and the address by which they may have an account here. The
   * address is compared and dropped. Null: there is no such person (any more); undefined: we may not ask.
   */
  person?(ref: string, opts: CallOptions): Promise<{ name: string | null; address: string | null } | null | undefined>
  /** TRC-5: the team that keeps everything here that names no owner of its own; null: none. */
  team?(opts: CallOptions): Promise<string | null>
  /**
   * SRC-6.3: who may read these originals there. A problem of the source is in the answer (`stopped`), beside what was read
   * before it. Absent: the source has no permissions we could copy. `wide`: whether what is open to the whole company, or to
   * everybody, lets anybody in here (SRC-7).
   */
  readers?(items: readonly ReadersAsked[], opts: CallOptions & { known: ReadersKnown; wide: boolean }): Promise<ReadersFound>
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

export interface ConnectorConnection {
  orgId: string
  connectionId: string
}

/**
 * About one original: it is not there any more, or it cannot be copied whatever we do. The file is left out with this
 * reason, and the run goes on. `not_published`: the source has a draft of it only. `blocked`: the source keeps it back,
 * for its rights or for what is in it, while it gives the others. `being_edited`: the source gives only the draft of what
 * was published before (SRC-14). `too_many_rows`: a table with more rows than are copied. `export_too_large`: the source makes a file
 * of it only up to a size of its own (SRC-12).
 */
export const ITEM_ERRORS = ['not_found', 'too_large', 'unsupported_type', 'empty_file', 'not_published', 'being_edited', 'too_many_rows', 'export_too_large', 'blocked'] as const
export type ItemErrorCode = (typeof ITEM_ERRORS)[number]
/**
 * About the source: the run cannot go on now. `unavailable` is tried again before the run gives up. `throttled` (429, or
 * 503): the source asks for time, and no request goes to it before then. `marker_expired` (410): the listing cannot go
 * on from the marker it was given, so everything is listed once more. `place_gone`: the chosen place itself is not there.
 */
export const SOURCE_ERRORS = ['unauthorized', 'unavailable', 'throttled', 'marker_expired', 'place_gone'] as const
export type ConnectorErrorCode = ItemErrorCode | (typeof SOURCE_ERRORS)[number]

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
