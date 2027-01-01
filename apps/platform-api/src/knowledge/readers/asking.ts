/**
 * SRC-6.3 (#909): asks a source who may read some of its files, for the daily reading (daily.ts) and the check before an
 * answer (fresh.ts); the sync asks with the reader it has already (`whoReads`). No transaction is open while a source is asked.
 *
 * A source that asked for time gets no request before that time, whoever made it ask: the moment is on the source
 * (`wait_until`), as for the sync. A problem that stays (a revoked token) is written on the connection by its reader.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import type { SourceReader, ConnectorRegistry } from '../connectors/connector.ts'
import { ConnectorError } from '../connectors/connector.ts'
import type { ReadersAsked, ReadersFound } from '../connectors/readers.ts'
import { lockKnowledge } from '../files.ts'
import { retryAfterAt } from '../sync-rules.ts'
import { readersKnown, storeFound, type FileAsked } from './reading.ts'
import { companyReadersOn } from './switch.ts'

export interface ReadersDeps {
  db: Db
  connectors: ConnectorRegistry
  /** The kill switch `specs.knowledge_source_permissions` for the organisation: off, no source is asked. */
  enabled(orgId: string): boolean
  now(): number
  logger: Pick<Logger, 'info' | 'warn'>
}

export interface AskedSource {
  orgId: string
  id: string
  kind: string
}

/** A source that says no time gets this one. */
const WAIT_MS = 60_000

/** The reader of a source; a `ConnectorError` when it cannot be opened. */
export async function openReader(deps: ReadersDeps, source: AskedSource, signal: AbortSignal): Promise<SourceReader> {
  const connector = deps.connectors.get(source.kind)
  if (!connector) throw new ConnectorError('unavailable')
  return connector.open({ orgId: source.orgId, sourceId: source.id }, { db: deps.db, signal })
}

/** What the source says of these files. It never throws what is the source's: that is in `stopped`. */
export async function whoReads(db: Db, reader: SourceReader, source: Pick<AskedSource, 'orgId' | 'id'>, files: readonly ReadersAsked[], signal: AbortSignal, how: { alone?: boolean } = {}): Promise<ReadersFound> {
  // a source without permissions of its own: nobody can say who may read there
  if (!reader.readers) return { files: new Map(files.map((f) => [f.externalId, { reason: 'no_right' as const }])), groups: new Map(), stopped: null }
  return reader.readers(files, { signal, known: readersKnown(db, source.orgId, source.id, how), wide: companyReadersOn(source.orgId) })
}

/**
 * Stores it, and the time the source asked for. `lockWaitMs`: how long it waits for another change of the organisation's files.
 *
 * `lease`: of a run that has the source until then. Null, and nothing stored, when it has it no more: somebody mended the connection while the source
 * was asked, and the answer of before would close its files for another day (#2506).
 */
export async function keepReaders(deps: ReadersDeps, source: AskedSource, files: readonly FileAsked[], found: ReadersFound, opts: { lockWaitMs?: number; lease?: string } = {}): Promise<{ changed: number; read: number } | null> {
  const now = new Date(deps.now())
  noteUnknownKinds(deps.logger, source, found)
  return deps.db.withOrg(
    source.orgId,
    async (tx) => {
      if (opts.lockWaitMs !== undefined) await tx.named('knowledge.readers.lock_wait')`select set_config('lock_timeout', ${String(opts.lockWaitMs)}, true)`
      await lockKnowledge(tx)
      if (found.stopped?.code === 'throttled') await waitForSource(tx, source.id, found.stopped, now)
      if (opts.lease !== undefined && !(await hasLease(tx, source.id, opts.lease))) return null
      return storeFound(tx, source.id, files, found, now)
    },
    { name: 'knowledge.readers.keep', files: 'platform' },
  )
}

/** Held until the commit, so that whoever asks for these files again does it after what is stored here. */
async function hasLease(tx: OrgTx, sourceId: string, lease: string): Promise<boolean> {
  const rows = await tx.named('knowledge.readers.still_leased')`select 1 from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} and readers_next_at = ${lease}::timestamptz for share`
  return rows.length > 0
}

/** A kind of permission without a rule closes files: the log says which kind, so that somebody writes one (`connectors/reader-rules.ts`). */
export function noteUnknownKinds(logger: Pick<Logger, 'warn'>, source: Pick<AskedSource, 'orgId' | 'id'>, found: ReadersFound): void {
  if (!found.unknownKinds?.size) return
  logger.warn('Files closed: a kind of permission has no rule', { event: 'knowledge.permission_kind_unknown', org_id: source.orgId, source_id: source.id, kinds: [...found.unknownKinds].sort().slice(0, 20) })
}

async function waitForSource(tx: OrgTx, sourceId: string, asked: ConnectorError, now: Date): Promise<void> {
  const until = retryAfterAt(asked.retryAfter, now) ?? new Date(now.getTime() + WAIT_MS)
  await tx.named('knowledge.readers.wait')`update knowledge_sources set wait_until = greatest(wait_until, ${until}) where id = ${sourceId} and org_id = ${tx.orgId}`
}

/** The sources of these files with what each is asked for; a file attached to a copied email is asked for by that email. */
export interface AskedFiles extends AskedSource {
  name: string
  active: boolean
  waitUntil: Date | null
  files: FileAsked[]
}

export async function sourcesOfFiles(tx: OrgTx, fileIds: readonly string[]): Promise<AskedFiles[]> {
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.readers.sources_of_files')<{ sourceId: string; kind: string; name: string; active: boolean; waitUntil: Date | null; fileId: string; externalId: string; attachedTo: string | null }>`
    with recursive up (id, source_id, attached_to) as (
      select f.id, f.source_id, f.attached_to from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${textArray(fileIds)}::uuid[])
      union
      select f.id, f.source_id, f.attached_to from up u join knowledge_files f on f.org_id = ${tx.orgId} and f.id = u.attached_to where u.source_id is null
    )
    select s.id as "sourceId", s.kind, s.name, s.state = 'active' as active, s.wait_until as "waitUntil", f.id as "fileId", f.external_id as "externalId", p.external_id as "attachedTo"
    from up u join knowledge_files f on f.org_id = ${tx.orgId} and f.id = u.id join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
      left join knowledge_files p on p.org_id = f.org_id and p.id = f.attached_to and p.source_id = f.source_id
    where f.access_state = 'mirrored' order by s.id, f.id`)
  const sources = new Map<string, AskedFiles>()
  for (const { sourceId, kind, name, active, waitUntil, ...file } of rows) {
    const source = sources.get(sourceId) ?? { orgId: tx.orgId, id: sourceId, kind, name, active, waitUntil, files: [] }
    source.files.push(file)
    sources.set(sourceId, source)
  }
  return [...sources.values()]
}
