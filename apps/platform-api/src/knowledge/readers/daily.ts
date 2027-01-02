/**
 * SRC-6.3 (#909), step 7: the permissions of all files are read again, also of those that nobody changed at the source.
 *
 * - **When.** Every file with the readers of its source is read again after 18 hours, so all are done within 24. A file that
 *   nobody could read the permissions of for 24 hours is closed (`check_failed`): what its source says of it is not known.
 *   `knowledge_sources.readers_next_at` is when a source is due; a sync that ends, a new rule and a check of the connection make
 *   it due at once (`readSoon`).
 * - **How.** `knowledge.readers_due` (every minute) takes the sources that are due: it moves `readers_next_at` to the end of a
 *   lease and queues `knowledge.readers`. A run reads the source's files by their ids for some seconds and queues the next run
 *   with a lease of its own. Whoever sets `readers_next_at` to another moment ends the runs of before; a run that was lost
 *   lets its lease end, and the source is due again.
 * - **One file is no reason to stop.** When the source answers one file with an error, the others of the same call are asked for
 *   one by one, and it is left for the next time. Five in a row: the source is not there, and it is asked again later.
 * - A source that is paused, or that asked for time, is not asked, and its files close after their 24 hours all the same.
 *
 * Kill switch `specs.knowledge_source_permissions`. Logs hold ids, counts and codes, never a name or an address.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobContext, JobPlaces, JobRegistry } from '../../jobs/registry.ts'
import { ConnectorError, type SourceReader } from '../connectors/connector.ts'
import { lockKnowledge } from '../files.ts'
import { enqueueReaders, READERS_DUE_JOB, READERS_JOB } from '../queue.ts'
import { keepReaders, openReader, whoReads, type AskedSource, type ReadersDeps } from './asking.ts'
import { asksSource, forgetPrincipals, READ_AGAIN_HOURS, type FileAsked } from './reading.ts'
import { closeUnchecked, dropUnusedLists } from './store.ts'

const DUE_BATCH = 500
/** Files asked about in one call of the connector. */
const FILES_AT_ONCE = 40
/** A run gives its place back after this long. */
const RUN_MS = 20_000
const CALL_TIMEOUT_MS = 2 * 60_000
const LEASE_MINUTES = 15
/** Files in a row without an answer. */
const MISSES_IN_A_ROW = 5
/** When a source is asked again: that did not answer; that a person has to do something for, or paused; while the switch is off. */
const AGAIN_MINUTES = { unavailable: 10, closed: 60, off: 30, left: 30 } as const

/** A few: conversions, syncs and what people wait for go on beside it. */
const PLACES: JobPlaces = { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)) }

type RunContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal'>
export type RunOutcome = 'done' | 'went_on' | 'waits' | 'lost'

/** When the source is due next, unless somebody else said so meanwhile. */
async function dueIn(tx: OrgTx, source: { id: string; lease: string }, minutes: number, notBefore: Date | null = null): Promise<void> {
  await tx.named('knowledge.readers.due_in')`
    update knowledge_sources set readers_next_at = greatest(now() + make_interval(mins => ${minutes}), ${notBefore}::timestamptz) where id = ${source.id} and org_id = ${tx.orgId} and readers_next_at = ${source.lease}::timestamptz`
}

/** `knowledge.readers_due`: closes what was not checked in time, and starts to read the sources that are due. */
export async function startDueReadings(deps: ReadersDeps, ctx: Pick<JobContext, 'db' | 'log'>): Promise<number> {
  const due = await ctx.db.system(
    'knowledge.readers',
    (tx) => tx.named('knowledge.readers.due')<{ orgId: string; id: string }>`
      select s.org_id as "orgId", s.id from knowledge_sources s join organizations o on o.id = s.org_id
      where s.readers_next_at <= now() and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null order by s.readers_next_at limit ${DUE_BATCH}`,
    { name: 'knowledge.readers.due' },
  )
  let started = 0
  for (const { orgId, id } of due) {
    const closed = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        await lockKnowledge(tx)
        // Two instances may run this at once: the second one finds the source taken
        const [source] = await tx.named('knowledge.readers.take')<{ lease: string; asks: boolean; active: boolean }>`
          update knowledge_sources s set readers_next_at = date_trunc('milliseconds', now()) + make_interval(mins => ${LEASE_MINUTES})
          where s.id = ${id} and s.org_id = ${orgId} and s.readers_next_at <= now() returning s.readers_next_at::text as lease, ${asksSource(tx)} as asks, s.state = 'active' as active`
        if (!source) return 0
        if (!source.asks) {
          await tx.named('knowledge.readers.never')`update knowledge_sources set readers_next_at = null where id = ${id} and org_id = ${orgId}`
          return 0
        }
        const files = await closeUnchecked(tx, id)
        const wait = !deps.enabled(orgId) ? AGAIN_MINUTES.off : !source.active ? AGAIN_MINUTES.closed : null
        if (wait !== null) await dueIn(tx, { id, lease: source.lease }, wait)
        else {
          await enqueueReaders(tx, { sourceId: id, lease: source.lease, after: null })
          started++
        }
        return files
      },
      { name: 'knowledge.readers.start', files: 'platform' },
    )
    if (closed > 0) ctx.log.warn('Files closed: nobody could read their permissions for a day', { event: 'knowledge.readers_closed', org_id: orgId, source_id: id, files: closed })
  }
  return started
}

interface Taken extends AskedSource {
  waitUntil: Date | null
  files: FileAsked[]
}

/** The source, while this run has it, and its next files that are due. */
async function nextFiles(tx: OrgTx, sourceId: string, lease: string, after: string | null): Promise<Taken | null> {
  const [source] = await tx.named('knowledge.readers.leased')<{ kind: string; waitUntil: Date | null }>`
    select s.kind, s.wait_until as "waitUntil" from knowledge_sources s where s.id = ${sourceId} and s.org_id = ${tx.orgId} and s.readers_next_at = ${lease}::timestamptz and s.state = 'active' and ${asksSource(tx)}`
  if (!source) return null
  // what is attached to a file of the same source has that file's readers, and is written with them
  const files = await tx.named('knowledge.readers.due_files')<FileAsked>`
    select f.id as "fileId", f.external_id as "externalId", null::text as "attachedTo" from knowledge_files f
    where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.access_state <> 'open' and f.status <> 'deleted' and ${after === null ? tx.fragment`true` : tx.fragment`f.id > ${after}`} and ${isDue(tx)}
      and not exists (select 1 from knowledge_files p where p.org_id = f.org_id and p.id = f.attached_to and p.source_id = f.source_id and p.status <> 'deleted')
    order by f.id limit ${FILES_AT_ONCE}`
  return { orgId: tx.orgId, id: sourceId, ...source, files: [...files] }
}

const isDue = (tx: OrgTx) => tx.fragment`(f.access_checked_at is null or f.access_checked_at < now() - make_interval(hours => ${READ_AGAIN_HOURS}))`

/** Everything was asked for: what nobody names any more goes, and the source is due when its oldest file is, or soon when one was left. */
async function endReading(tx: OrgTx, sourceId: string, lease: string): Promise<void> {
  await lockKnowledge(tx)
  await dropUnusedLists(tx, sourceId)
  await forgetPrincipals(tx, sourceId)
  await tx.named('knowledge.readers.ended')`
    update knowledge_sources s set readers_next_at = (
      select case when bool_or(f.access_checked_at is null) then now() + make_interval(mins => ${AGAIN_MINUTES.left})
        else greatest(min(f.access_checked_at) + make_interval(hours => ${READ_AGAIN_HOURS}), now() + make_interval(mins => ${AGAIN_MINUTES.left})) end
      from knowledge_files f where f.org_id = s.org_id and f.source_id = s.id and f.access_state <> 'open' and f.status <> 'deleted')
    where s.id = ${sourceId} and s.org_id = ${tx.orgId} and s.readers_next_at = ${lease}::timestamptz`
}

export function createReadingHandler(deps: ReadersDeps, options: { runMs?: number } = {}) {
  const runMs = options.runMs ?? RUN_MS

  /** Asks for these files, and for each alone after one of them failed. Answers why the source is left alone now; `lost`: it is not this run's any more. */
  async function readSome(db: Db, reader: SourceReader, source: AskedSource & { lease: string }, files: readonly FileAsked[], signal: AbortSignal, seen: { read: number; changed: number; misses: number }): Promise<ConnectorError | 'lost' | null> {
    const ask = async (some: readonly FileAsked[]) => {
      const found = await whoReads(db, reader, source, some, AbortSignal.any([signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]))
      const kept = await keepReaders({ ...deps, db }, source, some, found, { lease: source.lease })
      if (!kept) return null
      seen.read += kept.read
      seen.changed += kept.changed
      if (found.files.size > 0) seen.misses = 0
      return found
    }
    const found = await ask(files)
    if (!found) return 'lost'
    if (!found.stopped) return null
    if (found.stopped.code !== 'unavailable') return found.stopped
    for (const file of files) {
      if (found.files.has(file.externalId)) continue
      if (signal.aborted) return found.stopped
      const alone = await ask([file])
      if (!alone) return 'lost'
      if (alone.stopped && alone.stopped.code !== 'unavailable') return alone.stopped
      if (alone.stopped && ++seen.misses >= MISSES_IN_A_ROW) return alone.stopped
    }
    return null
  }

  return async function readReaders(payload: Record<string, unknown>, ctx: RunContext): Promise<RunOutcome> {
    const { sourceId, lease } = payload
    let after = (payload.after ?? null) as string | null
    if (!ctx.orgId || typeof sourceId !== 'string' || !/^[0-9a-f-]{36}$/.test(sourceId) || typeof lease !== 'string' || (after !== null && typeof after !== 'string')) throw new TypeError(`${READERS_JOB}: payload needs sourceId, lease and after`)
    const orgId = ctx.orgId
    const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, fn, { name: `knowledge.readers.${name}`, files: 'platform' })
    const seen = { read: 0, changed: 0, misses: 0 }
    const over = (outcome: RunOutcome, code: string | null = null): RunOutcome => {
      ctx.log.info('Permissions of a source read', { event: 'knowledge.readers_read', source_id: sourceId, files: seen.read, changed: seen.changed, outcome, code })
      return outcome
    }
    const until = performance.now() + runMs
    let reader: SourceReader | null = null
    for (;;) {
      const next = await inOrg('next', (tx) => nextFiles(tx, sourceId, lease, after))
      if (!next || ctx.signal.aborted) return over('lost')
      if (next.files.length === 0) {
        await inOrg('end', (tx) => endReading(tx, sourceId, lease))
        return over('done')
      }
      const waits = next.waitUntil && next.waitUntil.getTime() > deps.now() ? new ConnectorError('throttled') : null
      const stopped =
        waits ??
        (await (async () => {
          try {
            reader ??= await openReader({ ...deps, db: ctx.db }, next, AbortSignal.any([ctx.signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]))
          } catch (err) {
            if (err instanceof ConnectorError) return err
            throw err
          }
          return readSome(ctx.db, reader, { ...next, lease }, next.files, ctx.signal, seen)
        })())
      if (stopped === 'lost') return over('lost')
      if (stopped) {
        // a time that the source asked for is on the source
        await inOrg('waits', async (tx) => {
          const [source] = await tx.named('knowledge.readers.asked_wait')<{ waitUntil: Date | null }>`select wait_until as "waitUntil" from knowledge_sources where id = ${sourceId} and org_id = ${orgId}`
          await dueIn(tx, { id: sourceId, lease }, stopped.code === 'throttled' ? 1 : stopped.code === 'unavailable' ? AGAIN_MINUTES.unavailable : AGAIN_MINUTES.closed, stopped.code === 'throttled' ? (source?.waitUntil ?? null) : null)
        })
        return over('waits', stopped.code)
      }
      after = next.files[next.files.length - 1]!.fileId
      if (performance.now() < until) continue
      const going = await inOrg('go_on', async (tx) => {
        const [source] = await tx.named('knowledge.readers.next_lease')<{ lease: string }>`
          update knowledge_sources set readers_next_at = date_trunc('milliseconds', now()) + make_interval(mins => ${LEASE_MINUTES}) where id = ${sourceId} and org_id = ${orgId} and readers_next_at = ${lease}::timestamptz returning readers_next_at::text as lease`
        if (source) await enqueueReaders(tx, { sourceId, lease: source.lease, after })
        return source !== undefined
      })
      return over(going ? 'went_on' : 'lost')
    }
  }
}

export function registerReadersJobs(registry: JobRegistry, deps: ReadersDeps): void {
  if (registry.has(READERS_JOB)) return
  const read = createReadingHandler(deps)
  registry.register(READERS_JOB, {
    samplePayload: { sourceId: '0195d8a4-6c1e-7a00-8000-000000000001', lease: '2026-12-23 08:00:00+00', after: null },
    places: PLACES,
    async handler(payload, ctx) {
      await read(payload, ctx)
    },
  })
  registry.register(READERS_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 60 },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await startDueReadings(deps, ctx)
    },
  })
}
