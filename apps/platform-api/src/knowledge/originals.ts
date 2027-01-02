/**
 * SRC-11 (#914): the bytes of a version, wherever they are. Most are in the object store. Of a source that keeps "text and
 * link only" (`knowledge_sources.originals` = `at_source`) nothing but the text is stored here, so whoever needs the bytes
 * (the conversion, its scanned pages and pictures, the agent that looks at an image) reads them from the source at that
 * moment, through the connector the sync uses. They are in memory for the time of the call and written nowhere.
 *
 * - **The same bytes**: they are the version's when their SHA-256 is, or when the source names the version we hold (a
 *   document that is exported comes out a little different each time). Otherwise the original `changed`: its new version
 *   comes with the next sync, and only a first conversion takes the bytes as they are now.
 * - **Personal data** that is hidden in the text is hidden in these bytes too, before anybody gets them (DSI-6).
 * - **The source is asked as the sync asks it**: not while its connection is paused or `specs.knowledge_sync` is off, and
 *   not before the time it named (`knowledge_sources.wait_until`).
 * - **A file attached to an email there** has no original of its own: it is taken out of the email once more, and is the one
 *   that has the same SHA-256.
 * - **A short memory**: what was just read is kept for who needs it next (the sync's bytes for the conversion, and those of
 *   the conversion for its scanned pages), so that an original is usually asked for once. At most `MEMORY_BYTES` in one instance, each for `MEMORY_MS`.
 *
 * What went wrong is an `OriginalAway`, whose code is all that is said of it. Logs hold ids and codes.
 */
import { createHash } from 'node:crypto'
import type { Db } from '@nexgile/db'
import { ApiError } from '../http/errors.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import type { Logger } from '../observability/logger.ts'
import { attachedName } from './attached-files.ts'
import { readAll } from './bytes.ts'
import { ConnectorError, type ConnectorRegistry, type SourceFile } from './connectors/connector.ts'
import { CannotHide, ExtractError, type KnowledgeExtractor } from './extractor.ts'
import { parseDecision } from './personal-data/policy.ts'
import { orAborted } from './sync-bytes.ts'
import { cleanVersion, growingWaitMs, retryAfterAt } from './sync-rules.ts'

const MiB = 1024 * 1024
export const MEMORY_BYTES = 64 * MiB
/** A larger one is asked for again. */
export const MEMORY_FILE_BYTES = 32 * MiB
export const MEMORY_MS = 5 * 60_000
/** The longest call for one original. */
export const ORIGINAL_TIMEOUT_MS = 5 * 60_000

/** `knowledge_sources.originals`. */
export const COPIED = 'copied'
export const AT_SOURCE = 'at_source'
/** `original_ref` of a file that is attached to an email at its source: it is read out of that email. */
export const ATTACHED = 'attached'

/**
 * `waiting`: the source asked for time (`until`). `unavailable`: it does not answer, or lets us in no more. `changed`: it
 * has another version now. `gone`: it does not give this original any more.
 */
export type OriginalProblem = 'waiting' | 'unavailable' | 'changed' | 'gone'

export class OriginalAway extends Error {
  constructor(
    readonly problem: OriginalProblem,
    readonly until: Date | null = null,
  ) {
    super(`knowledge original: ${problem}`)
    this.name = 'OriginalAway'
  }
}

/** What a person is told of an original that its source did not give. */
export const awayRefusal = (away: OriginalAway): ApiError =>
  away.problem === 'changed'
    ? new ApiError('conflict', 'The file is another one at its source by now.', { details: { reason: 'source_changed' } })
    : new ApiError('unavailable', 'The file could not be read at its source.', { details: { reason: 'source_unavailable' } })

export interface VersionAt {
  orgId: string
  fileId: string
  version: number
  /** Where its bytes are stored; null: at the source, or nowhere. */
  objectId: string | null
}

/** What the source says of an original that is not the one the sync read. */
export interface ChangedOriginal {
  sha256: string
  sizeBytes: number
  version: string | null
  modifiedAt: Date | null
}

export interface ReadOriginalOptions {
  maxBytes: number
  size?: number
  signal?: AbortSignal
  timeoutMs?: number
  /** Takes the bytes as they are now; without it a changed original is an `OriginalAway`. */
  onChanged?: (now: ChangedOriginal) => Promise<void>
}

export interface Originals {
  read(db: Db, at: Omit<VersionAt, 'objectId'>, opts: ReadOriginalOptions): Promise<Uint8Array>
  /** The bytes that the sync read of a version just stored. */
  keep(at: { fileId: string; version: number; sha256: string }, bytes: Uint8Array): void
}

export interface OriginalsDeps {
  objects: Pick<ObjectsService, 'read'>
  connectors: ConnectorRegistry
  extractor: () => Pick<KnowledgeExtractor, 'hide' | 'attachments'>
  /** The kill switch `specs.knowledge_sync` for the organisation. */
  enabled(orgId: string): boolean
  now(): number
  logger: Pick<Logger, 'info'>
}

interface OriginalRow {
  ref: string | null
  objectId: string | null
  /** The email it is attached to, and that one's version now. */
  emailId: string | null
  emailVersion: number | null
  name: string
  url: string | null
  contentType: string
  sizeBytes: number
  sha256: string
  sourceVersion: string | null
  modifiedAt: Date | null
  isCurrent: boolean
  personalData: string | null
  decision: unknown
  sourceId: string | null
  kind: string | null
  state: string | null
  waitUntil: Date | null
  waitCount: number | null
}

const GONE: ReadonlySet<string> = new Set(['not_found', 'blocked', 'not_published', 'place_gone'])

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export function createOriginals(deps: OriginalsDeps): Originals {
  const memory = new Map<string, { sha256: string; bytes: Uint8Array; until: number }>()
  const keyOf = (at: { fileId: string; version: number }) => `${at.fileId}:${at.version}`

  /** Drops what is too old, then the oldest until `coming` more bytes fit. */
  function makeRoom(coming: number): void {
    let held = coming
    for (const [key, entry] of memory) {
      if (entry.until <= deps.now()) memory.delete(key)
      else held += entry.bytes.byteLength
    }
    for (const [key, entry] of memory) {
      if (held <= MEMORY_BYTES) return
      memory.delete(key)
      held -= entry.bytes.byteLength
    }
  }

  function remembered(at: { fileId: string; version: number }, sha256: string): Uint8Array | null {
    makeRoom(0)
    const entry = memory.get(keyOf(at))
    return entry?.sha256 === sha256 ? entry.bytes : null
  }

  const keep: Originals['keep'] = (at, bytes) => {
    memory.delete(keyOf(at))
    if (bytes.byteLength > MEMORY_FILE_BYTES) return
    makeRoom(bytes.byteLength)
    memory.set(keyOf(at), { sha256: at.sha256, bytes, until: deps.now() + MEMORY_MS })
  }

  async function fromSource(db: Db, at: Omit<VersionAt, 'objectId'>, row: OriginalRow, opts: ReadOriginalOptions): Promise<Uint8Array> {
    const { orgId } = at
    const { sourceId, kind, waitUntil } = row
    const connector = kind === null ? undefined : deps.connectors.get(kind)
    if (!sourceId || !connector || row.state !== 'active' || !deps.enabled(orgId)) throw new OriginalAway('unavailable')
    if (waitUntil && waitUntil.getTime() > deps.now()) throw new OriginalAway('waiting', waitUntil)
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? ORIGINAL_TIMEOUT_MS)
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
    let file: SourceFile
    let bytes: Uint8Array
    try {
      const reader = await orAborted(connector.open({ orgId, sourceId }, { db, signal }), signal)
      const item = { externalId: row.ref!, name: row.name, url: row.url, version: row.sourceVersion, modifiedAt: row.modifiedAt, contentType: row.contentType, sizeBytes: row.sizeBytes }
      file = await orAborted(reader.read(item, { signal }), signal)
      bytes = await orAborted(readAll(file.body, opts.maxBytes, row.sizeBytes), signal)
    } catch (err) {
      opts.signal?.throwIfAborted()
      if (err instanceof ExtractError) throw err
      if (!(err instanceof ConnectorError)) throw new OriginalAway('unavailable')
      if (err.code !== 'throttled') throw new OriginalAway(GONE.has(err.code) ? 'gone' : 'unavailable')
      const now = new Date(deps.now())
      const count = (row.waitCount ?? 0) + 1
      const until = retryAfterAt(err.retryAfter, now) ?? new Date(now.getTime() + growingWaitMs(count))
      await db.withOrg(
        orgId,
        (tx) => tx.named('knowledge.originals.wait')`
          update knowledge_sources set wait_until = greatest(coalesce(wait_until, ${until}), ${until}), wait_count = greatest(wait_count, ${count}) where id = ${sourceId} and org_id = ${orgId}`,
        { name: 'knowledge.originals.wait', files: 'platform' },
      )
      throw new OriginalAway('waiting', until)
    }
    const sha256 = digest(bytes)
    const contentType = file.contentType?.split(';')[0]!.trim().toLowerCase() ?? row.contentType
    const version = file.version === undefined ? null : cleanVersion(file.version)
    const isSame = sha256 === row.sha256 || (version !== null && version === row.sourceVersion)
    if (contentType !== row.contentType || (!isSame && !opts.onChanged)) throw new OriginalAway('changed')
    if (sha256 !== row.sha256 && opts.onChanged) {
      await opts.onChanged({ sha256, sizeBytes: bytes.byteLength, version: version ?? row.sourceVersion, modifiedAt: file.modifiedAt === undefined ? row.modifiedAt : file.modifiedAt })
      keep({ ...at, sha256 }, bytes)
    } else keep({ ...at, sha256: row.sha256 }, bytes)
    return bytes
  }

  async function rowOf(db: Db, { orgId, fileId, version }: Omit<VersionAt, 'objectId'>): Promise<OriginalRow | null> {
    const [row] = await db.withOrg(
      orgId,
      (tx) => tx.named('knowledge.originals.at')<OriginalRow>`
          select v.original_ref as ref, v.object_id as "objectId", e.id as "emailId", e.current_version as "emailVersion", f.name, f.source_url as url, v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes", coalesce(v.sent_sha256, v.sha256) as sha256,
            v.source_version as "sourceVersion", v.source_modified_at as "modifiedAt", v.version = f.current_version as "isCurrent", v.personal_data as "personalData", v.personal_data_decision as decision,
            s.id as "sourceId", s.kind, s.state, s.wait_until as "waitUntil", s.wait_count as "waitCount"
          from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id
            left join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
            left join knowledge_files e on e.org_id = f.org_id and e.id = f.attached_to and e.status <> 'deleted'
          where f.id = ${fileId} and f.org_id = ${orgId} and v.version = ${version} and f.status <> 'deleted'`,
      { name: 'knowledge.originals.at', files: 'platform' },
    )
    return row ?? null
  }

  /** The bytes as they are at the source, with all that is in them. */
  async function bytesOf(db: Db, at: Omit<VersionAt, 'objectId'>, row: OriginalRow | null, opts: ReadOriginalOptions): Promise<Uint8Array> {
    if (row?.objectId) return readAll(await deps.objects.read(at.orgId, row.objectId), opts.maxBytes)
    if (!row?.ref) throw new OriginalAway('gone')
    // the source has the original as it is now, and no version before
    if (!row.isCurrent) throw new OriginalAway('changed')
    return remembered(at, row.sha256) ?? (row.ref === ATTACHED ? fromEmail(db, at, row, opts) : fromSource(db, at, row, opts))
  }

  async function fromEmail(db: Db, at: Omit<VersionAt, 'objectId'>, row: OriginalRow, { onChanged: _, ...opts }: ReadOriginalOptions): Promise<Uint8Array> {
    if (row.emailId === null || row.emailVersion === null) throw new OriginalAway('gone')
    const from = { orgId: at.orgId, fileId: row.emailId, version: row.emailVersion }
    const email = await rowOf(db, from)
    const bytes = await bytesOf(db, from, email, opts)
    const files = await deps.extractor().attachments(bytes, email!.contentType, opts.signal ? { signal: opts.signal } : {})
    // a photo of which we made a JPEG is found by its name too: a newer version of the program writes the same photo with other bytes
    const file = files.find((f) => digest(f.bytes) === row.sha256) ?? files.find((f) => f.isMade && attachedName(email!.name, f.name) === row.name)
    if (!file) throw new OriginalAway('changed')
    keep({ ...at, sha256: row.sha256 }, file.bytes)
    return file.bytes
  }

  return {
    keep,

    async read(db, at, opts) {
      const said = { file_id: at.fileId, version: at.version, org_id: at.orgId }
      const row = await rowOf(db, at)
      try {
        const known = row !== null && row.isCurrent && remembered(at, row.sha256) !== null
        const bytes = await bytesOf(db, at, row, opts)
        if (!row) throw new OriginalAway('gone')
        deps.logger.info('An original was read at its source', { event: 'knowledge.original_read', ...said, source_id: row.sourceId, bytes: bytes.byteLength, remembered: known })
        const decision = row.personalData === 'hidden' ? parseDecision(row.decision) : null
        if (!decision) return bytes
        return await deps.extractor().hide(bytes, row.contentType, { hide: decision.hide, leaveOut: decision.leaveOut }, opts.signal ? { signal: opts.signal } : {})
      } catch (err) {
        // its values were hidden once: what they cannot be hidden in is another file
        const away = err instanceof CannotHide ? new OriginalAway('changed') : err
        if (away instanceof OriginalAway) deps.logger.info('An original could not be read at its source', { event: 'knowledge.original_away', ...said, source_id: row?.sourceId ?? null, problem: away.problem })
        throw away
      }
    },
  }
}

/** The bytes of a version: from the object store, or from its source. */
export async function readOriginal(d: { objects: Pick<ObjectsService, 'read'>; originals?: Pick<Originals, 'read'> | undefined }, db: Db, at: VersionAt, opts: ReadOriginalOptions): Promise<Uint8Array> {
  if (at.objectId !== null) return readAll(await d.objects.read(at.orgId, at.objectId), opts.maxBytes, opts.size)
  if (!d.originals) throw new OriginalAway('unavailable')
  return d.originals.read(db, at, opts)
}
