/**
 * The sync of a connected source (SRC-5, #903): the engine every connector uses (connectors/connector.ts). It knows runs,
 * pages and originals, and nothing of the system they come from.
 *
 * - **A run** (`knowledge_sync_runs`) is `full` (everything that is at the source: the first one, or when there is no
 *   marker to go on from) or `changes` (what changed since the last run that ended well). It lists, then copies, then
 *   ends. A source has one open run, and a run has one next step: a job whose payload names the step.
 * - **Listing** (`knowledge.sync_list`): one page a job. The page's originals and the marker of the next page are stored in
 *   one transaction with the next job, so a stop loses at most one page. An original whose digest is the one we hold did
 *   not change and is done here, without a request.
 * - **Copying** (`knowledge.sync_copy`): one turn of `SYNC_TURN_MS`, then the job goes to the end of the line, behind what
 *   others queued meanwhile. At most `SYNC_COPIES_PER_SOURCE` originals of a source are read at a time, and
 *   `SYNC_COPIES_PER_INSTANCE` in one instance. Each is stored with its version, its conversion job and its mark in one
 *   transaction, so a stop loses at most the ones being read, and nothing is copied twice. While
 *   `SYNC_CONVERTING_MAX` files of the source wait for their conversion, no further one is read.
 * - **Unchanged**: with the version we hold, an original is not read; its name, folder and address follow. Without one, or
 *   with another, its bytes are read, and with the same SHA-256 they make no version and no conversion.
 * - **Personal data** (DSI-6): nobody is there to ask, so the organisation's policy decides alone when a copy is converted.
 *   Bytes it refused are not kept, and not read again until they or the policy change.
 * - **The end**: what a full run did not list, or a listing said is gone, becomes `withdrawn` (the copies stay), and the
 *   marker for the next run is stored on the source. Before that, a run that fails changes no marker, so the next one
 *   lists again from the same place.
 * - **One worker**: a step's job writes its own name (`holder`) on the run when it starts, and every transaction of the step
 *   checks it. A worker that lost the job to another one can still read, but not write.
 * - **Schedule** (`knowledge.sync_due`, every minute): the sources that are due, each at a minute of its own (`nextSyncAt`).
 *   **Sync now** starts a run at most every 5 minutes. A run without a step for two hours is lost, and ends.
 * - **Fairness**: the two jobs of runs share half of a worker's places at most (`SYNC_PLACES`), and conversions of synced
 *   files let every upload go first (ingest.ts).
 *
 * Kill switch `specs.knowledge_sync`: while off, no run starts, and an open one waits. Logs and audit rows hold ids, kinds,
 * counts and codes, never a name, an address, an original's id or a marker; an error of a connector is kept as its code.
 */
import { sqlState, type Db, type OrgTx } from '@nexgile/db'
import { KNOWLEDGE_SYNC_ASK_MINUTES, type KnowledgeSource } from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import type { JobContext, JobPlaces, JobRegistry } from '../jobs/registry.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../notifications/email-data.ts'
import type { KnowledgeConfig } from './config.ts'
import { ConnectorError, ITEM_ERRORS, type ConnectorErrorCode, type ConnectorRegistry, type SourceReader } from './connectors/connector.ts'
import { insertVersion, lockKnowledge, nextVersion, type KnowledgeActor, type KnowledgeContext, type SourceActor } from './files.ts'
import { conversionPlaces, type ConversionPlaces } from './ingest.ts'
import { ownerRefOf } from './object-ref.ts'
import { enqueueIngest, enqueueSyncStep, SYNC_COPY_JOB, SYNC_DUE_JOB, SYNC_LIST_JOB } from './queue.ts'
import { personalDataOn, personalDataPolicy } from './personal-data/policy.ts'
import { API_SOURCE, ensureFolderPath, filePushed, followOriginal, freeName, getSource, recordSource, refusedStill, type PushedRow } from './sources.ts'
import { orAborted, receive, storeRest, type SyncObjects } from './sync-bytes.ts'
import { askAgainIn, cleanPage, cleanVersion, itemProblem, listedDigest, maxBytesOf, nextSyncAt, sourceItemOf, type ListedItem } from './sync-rules.ts'

/** Step 3: originals of one source read at a time, and of all sources in one instance. */
export const SYNC_COPIES_PER_SOURCE = 4
export const SYNC_COPIES_PER_INSTANCE = 20
/** A copying job gives its place back after this long. */
export const SYNC_TURN_MS = 10_000
/** Copied files of a source that may wait for their conversion; then copying waits too. */
export const SYNC_CONVERTING_MAX = 20
/** Tries of one original in a run, each in another turn. */
export const SYNC_ITEM_TRIES = 3
/** Originals in a row that could not be read: the source is not there, so the turn ends. */
export const SYNC_FAILURES_IN_A_ROW = 10
/** The next turn after one that copied nothing, or that stopped at `SYNC_FAILURES_IN_A_ROW`. */
export const SYNC_RETRY_WAIT_MS = 30_000
/** How often a turn looks whether conversions made room; and the next turn after one that waited for them only. */
const SYNC_ROOM_POLL_MS = 200
export const SYNC_BUSY_WAIT_MS = 5_000
/** While the kill switch is off. */
export const SYNC_OFF_WAIT_MS = 10 * 60_000
/** The longest call for one page, and for one original. */
export const SYNC_PAGE_TIMEOUT_MS = 2 * 60_000
export const SYNC_ITEM_TIMEOUT_MS = 5 * 60_000
/** A run whose next step is this late has none any more. */
export const SYNC_LOST_AFTER_MS = 2 * 3_600_000
/** Sources one pass of the schedule starts; more wait for the next minute. */
export const SYNC_DUE_BATCH = 500
/** Runs kept of a source. */
export const SYNC_RUNS_KEPT = 30
const TIDY_BATCH = 5_000
const PICK_BATCH = 50

const MARKER_LABEL = 'knowledge-sync-marker'
/** Nobody: the source's own changes. */
const SYNC: SourceActor = { userId: null }

/** The places of a worker that listing and copying share: half of them, so the rest is free for everyone else's jobs. */
export const SYNC_PLACES: JobPlaces = { most: (concurrency) => Math.min(SYNC_COPIES_PER_INSTANCE, Math.max(1, Math.floor(concurrency / 2))) }

export type SyncRunKind = 'full' | 'changes'
type OpenState = 'listing' | 'copying'
type EndState = 'done' | 'failed' | 'stopped'
/** The counts of a run, each the state an item ends in. */
const ITEM_STATES = ['added', 'changed', 'updated', 'unchanged', 'withdrawn', 'left_out', 'failed'] as const
type ItemState = (typeof ITEM_STATES)[number]
type Counts = Partial<Record<ItemState | 'listed' | 'bytes', number>>
export type SyncErrorCode = ConnectorErrorCode | 'connector_missing' | 'internal' | 'listing_stuck' | 'lost' | 'source_paused' | 'storage_full'

export interface SyncDeps {
  connectors: ConnectorRegistry
  objects: SyncObjects
  keys: { encryptForOrg: EncryptForOrg; decryptForOrg: DecryptForOrg }
  config: Pick<KnowledgeConfig, 'fileMaxBytes' | 'sourceMaxFiles' | 'sourceMaxBytes' | 'projectMaxFiles' | 'orgMaxBytes'>
  /** The kill switch `specs.knowledge_sync` for the organisation. */
  enabled(orgId: string): boolean
  /** DRD-11: whether files of this type are refused for the organisation now (`olderFilesOff`). */
  refuses?(orgId: string, contentType: string): Promise<boolean>
  audit: AuditSink
  onActivityJob?: (subscriber: string) => void
}

export interface SyncOptions {
  turnMs?: number
  copiesPerSource?: number
  convertingMax?: number
  /** Where the copies of all sources wait for a place in this instance. */
  places?: ConversionPlaces
}

/** What a job of a run came to: its step is done, the run ended, another worker has it, or it waits. */
export type StepOutcome = 'went_on' | 'waiting' | 'lost' | 'skipped' | EndState

/** Another worker has the run, or the run is gone: this job must not write any more. */
class StepLost extends Error {}

/** Why a step stopped. The message, which the queue and the log keep, is the code alone. */
class SyncError extends Error {
  constructor(readonly code: SyncErrorCode) {
    super(`knowledge sync: ${code}`)
    this.name = 'SyncError'
  }
}

/** What a source's own answer cannot change by a second try. */
const FINAL: ReadonlySet<SyncErrorCode> = new Set(['unauthorized', 'listing_stuck', 'storage_full'])

interface Step {
  runId: string
  step: number
  holder: string
  kind: SyncRunKind
  state: OpenState
  marker: Uint8Array | null
  source: { id: string; projectId: string | null; kind: string; state: string }
}

// ---- starting a run ----

export interface StartOptions {
  now: Date
  /** The person who pressed **Sync now**. */
  askedBy?: string | null
  /** List everything, whatever the source's marker is. */
  full?: boolean
}

/** Starts a run of the source in the caller's transaction; null when one is open. */
export async function startSync(tx: OrgTx, sourceId: string, opts: StartOptions): Promise<{ id: string; kind: SyncRunKind } | null> {
  const id = Bun.randomUUIDv7()
  const [run] = await tx.named('knowledge.sync.start')<{ kind: SyncRunKind }>`
    insert into knowledge_sync_runs (id, org_id, source_id, kind, page_marker, next_step_at, asked_by, started_at)
    select ${id}, s.org_id, s.id, case when s.change_marker is null or ${opts.full ?? false} then 'full' else 'changes' end,
      case when ${opts.full ?? false} then null else s.change_marker end, ${opts.now}, ${opts.askedBy ?? null}::uuid, ${opts.now}
    from knowledge_sources s where s.id = ${sourceId} and s.org_id = ${tx.orgId}
    on conflict (org_id, source_id) where finished_at is null do nothing
    returning kind`
  if (!run) return null
  if (run.kind === 'changes') {
    // What failed last time and may work now is not in the list of what changed since
    const again = await tx.named('knowledge.sync.again')`
      update knowledge_sync_items set run_id = ${id}, state = 'pending', attempts = 0, error_code = null, again = false
      where org_id = ${tx.orgId} and source_id = ${sourceId} and state = 'failed' and again`
    if ((again.count ?? 0) > 0) await tx.named('knowledge.sync.again_count')`update knowledge_sync_runs set listed = ${again.count} where id = ${id} and org_id = ${tx.orgId}`
  }
  await enqueueSyncStep(tx, { kind: SYNC_LIST_JOB, runId: id, step: 1 })
  return { id, kind: run.kind }
}

/** A source starts to be synced (a connector's source was made, or goes on after a pause): a run now, then its schedule. */
export async function beginSyncing(tx: OrgTx, sourceId: string, now: Date): Promise<{ id: string; kind: SyncRunKind } | null> {
  await setNextSync(tx, sourceId, now)
  return startSync(tx, sourceId, { now })
}

async function setNextSync(tx: OrgTx, sourceId: string, now: Date): Promise<void> {
  const [source] = await tx.named('knowledge.sync.every')<{ every: number }>`
    select sync_every_minutes as every from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for update`
  if (!source) return
  await tx.named('knowledge.sync.next')`
    update knowledge_sources set next_sync_at = ${nextSyncAt(sourceId, Number(source.every), now)} where id = ${sourceId} and org_id = ${tx.orgId}`
}

interface SyncedRow {
  projectId: string | null
  kind: string
  state: string
  everyMinutes: number
  askedAt: Date | null
}

async function lockSynced(tx: OrgTx, sourceId: string): Promise<SyncedRow> {
  const [source] = await tx.named('knowledge.sync.source')<SyncedRow>`
    select project_id as "projectId", kind, state, sync_every_minutes as "everyMinutes", sync_asked_at as "askedAt"
    from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for update`
  if (!source) throw new ApiError('not_found')
  if (source.kind === API_SOURCE) throw new ApiError('conflict', 'A script keeps this source: there is nothing to sync.', { details: { reason: 'source_not_synced' } })
  return source
}

/** Step 6's **Sync now**. While a run is open it changes nothing; 429 within 5 minutes of the last time. */
export async function askSync(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, now: Date): Promise<{ source: KnowledgeSource; started: boolean }> {
  const source = await lockSynced(tx, sourceId)
  if (source.state !== 'active') throw new ApiError('conflict', 'This source is paused.', { details: { reason: 'source_paused' } })
  const [open] = await tx.named('knowledge.sync.open')`select 1 from knowledge_sync_runs where org_id = ${tx.orgId} and source_id = ${sourceId} and finished_at is null`
  if (open) return { source: await getSource(tx, sourceId), started: false }
  const wait = askAgainIn(source.askedAt, now)
  if (wait > 0) {
    throw new ApiError('rate_limited', `A source is synced on request at most every ${KNOWLEDGE_SYNC_ASK_MINUTES} minutes.`, { headers: { 'Retry-After': String(wait) }, details: { retryAfterSeconds: wait } })
  }
  await tx.named('knowledge.sync.asked')`update knowledge_sources set sync_asked_at = ${now} where id = ${sourceId} and org_id = ${tx.orgId}`
  await startSync(tx, sourceId, { now, askedBy: actor.userId })
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_sync_asked', { id: sourceId, projectId: source.projectId }, { project_id: source.projectId })
  return { source: await getSource(tx, sourceId), started: true }
}

/** How often a source is synced; the next run follows from it at once. */
export async function setSyncEvery(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, everyMinutes: number, now: Date): Promise<KnowledgeSource> {
  const source = await lockSynced(tx, sourceId)
  if (source.everyMinutes !== everyMinutes) {
    await tx.named('knowledge.sync.set')`
      update knowledge_sources set sync_every_minutes = ${everyMinutes}, updated_at = now(),
        next_sync_at = case when next_sync_at is null then null else ${nextSyncAt(sourceId, everyMinutes, now)}::timestamptz end
      where id = ${sourceId} and org_id = ${tx.orgId}`
    await recordSource(tx, ctx, actor, 'specs.knowledge.source_sync_set', { id: sourceId, projectId: source.projectId }, { project_id: source.projectId, every_minutes: everyMinutes })
  }
  return getSource(tx, sourceId)
}

// ---- the schedule ----

/** `knowledge.sync_due`: starts the runs that are due, and ends the ones that lost their job. */
export async function startDueSyncs(deps: Pick<SyncDeps, 'connectors' | 'enabled'>, ctx: Pick<JobContext, 'db' | 'now' | 'log'>): Promise<{ started: number; lost: number }> {
  const now = ctx.now()
  const { due, lost } = await ctx.db.system(
    'knowledge.sync',
    async (tx) => {
      const ended = await tx.named('knowledge.sync.lost')`
        update knowledge_sync_runs set state = 'failed', error_code = 'lost', finished_at = ${now}, page_marker = null, holder = null
        where finished_at is null and next_step_at < ${new Date(now.getTime() - SYNC_LOST_AFTER_MS)}`
      const kinds = deps.connectors.kinds
      const rows =
        kinds.length === 0
          ? []
          : await tx.named('knowledge.sync.due')<{ orgId: string; id: string }>`
              select s.org_id as "orgId", s.id from knowledge_sources s join organizations o on o.id = s.org_id
              where s.next_sync_at <= ${now} and s.state = 'active' and o.deleted_at is null and o.suspended_at is null
                and s.kind in (select jsonb_array_elements_text(${JSON.stringify(kinds)}::text::jsonb))
              order by s.next_sync_at limit ${SYNC_DUE_BATCH}`
      return { due: rows, lost: ended.count ?? 0 }
    },
    { name: 'knowledge.sync.due' },
  )
  let started = 0
  for (const { orgId, id } of due) {
    const run = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        // Two instances may run this at once: the row's lock and a second look decide
        const [still] = await tx.named('knowledge.sync.due_one')`
          select 1 from knowledge_sources where id = ${id} and org_id = ${orgId} and next_sync_at <= ${now} and state = 'active' for update skip locked`
        if (!still) return null
        await setNextSync(tx, id, now)
        return deps.enabled(orgId) ? startSync(tx, id, { now }) : null
      },
      { name: 'knowledge.sync.start' },
    )
    if (!run) continue
    started++
    ctx.log.info('Knowledge sync started', { event: 'knowledge.sync_started', org_id: orgId, source_id: id, run_id: run.id, run: run.kind })
  }
  if (lost > 0) ctx.log.warn('Knowledge syncs lost their job and were ended', { event: 'knowledge.sync_lost', runs: lost })
  return { started, lost }
}

// ---- a step of a run ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function parsePayload(payload: Record<string, unknown>): { runId: string; step: number } {
  const { runId, step } = payload
  if (typeof runId !== 'string' || !UUID.test(runId) || typeof step !== 'number' || !Number.isInteger(step) || step < 1) throw new TypeError('knowledge sync: payload needs runId and step')
  return { runId, step }
}

/** Makes this job the run's holder, or null when the step is not the run's next one (it was done, or the run ended). */
async function takeStep(tx: OrgTx, runId: string, step: number, holder: string, now: Date): Promise<Step | null> {
  const [run] = await tx.named('knowledge.sync.take')<{ sourceId: string; kind: SyncRunKind; state: OpenState; marker: Uint8Array | null }>`
    update knowledge_sync_runs set holder = ${holder}, next_step_at = ${now}
    where id = ${runId} and org_id = ${tx.orgId} and step = ${step} and finished_at is null
    returning source_id as "sourceId", kind, state, page_marker as marker`
  if (!run) return null
  const [source] = await tx.named('knowledge.sync.step_source')<Step['source']>`
    select id, project_id as "projectId", kind, state from knowledge_sources where id = ${run.sourceId} and org_id = ${tx.orgId}`
  return source ? { runId, step, holder, kind: run.kind, state: run.state, marker: run.marker, source } : null
}

/** Adds to the run's counts, and fails the transaction when another job holds the run. */
async function hold(tx: OrgTx, step: Step, counts: Counts = {}): Promise<void> {
  const n = (name: keyof Counts) => counts[name] ?? 0
  const rows = await tx.named('knowledge.sync.hold')`
    update knowledge_sync_runs set listed = listed + ${n('listed')}, added = added + ${n('added')}, changed = changed + ${n('changed')}, updated = updated + ${n('updated')},
      unchanged = unchanged + ${n('unchanged')}, withdrawn = withdrawn + ${n('withdrawn')}, left_out = left_out + ${n('left_out')}, failed = failed + ${n('failed')},
      bytes = bytes + ${n('bytes')}::bigint
    where id = ${step.runId} and org_id = ${tx.orgId} and step = ${step.step} and holder = ${step.holder} and finished_at is null
    returning id`
  if (rows.length === 0) throw new StepLost()
}

const stillOurs = (db: Db, orgId: string, step: Step): Promise<boolean> =>
  db.withOrg(orgId, (tx) => hold(tx, step), { name: 'knowledge.sync.check' }).then(
    () => true,
    (err: unknown) => !(err instanceof StepLost),
  )

/** The run's next step, queued in the transaction that ends this one. */
async function goOn(tx: OrgTx, step: Step, state: OpenState, now: Date, waitMs = 0): Promise<void> {
  await hold(tx, step)
  const runAt = new Date(now.getTime() + waitMs)
  await tx.named('knowledge.sync.go_on')`
    update knowledge_sync_runs set step = step + 1, state = ${state}, holder = null, next_step_at = ${runAt} where id = ${step.runId} and org_id = ${tx.orgId}`
  await enqueueSyncStep(tx, { kind: state === 'listing' ? SYNC_LIST_JOB : SYNC_COPY_JOB, runId: step.runId, step: step.step + 1, runAt: waitMs > 0 ? runAt : undefined })
}

async function endRun(tx: OrgTx, step: Step, state: EndState, code: SyncErrorCode | null, now: Date): Promise<void> {
  await hold(tx, step)
  await tx.named('knowledge.sync.end')`
    update knowledge_sync_runs set state = ${state}, error_code = ${code}, finished_at = ${now}, page_marker = null, holder = null where id = ${step.runId} and org_id = ${tx.orgId}`
}

/** SRC-2: ends the open runs of these sources now. A job of such a run writes nothing more: `hold` finds the run ended. */
export async function stopOpenRuns(tx: OrgTx, sourceIds: readonly string[], now: Date): Promise<void> {
  if (sourceIds.length === 0) return
  await tx.named('knowledge.sync.stop')`
    update knowledge_sync_runs set state = 'stopped', error_code = 'source_paused', finished_at = ${now}, page_marker = null, holder = null
    where org_id = ${tx.orgId} and source_id = any(${`{${sourceIds.join(',')}}`}::uuid[]) and finished_at is null`
}

/** A call of the connector: it has a time, and what it throws is a `ConnectorError`. */
async function fromSource<T>(call: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, timeoutMs: number): Promise<T> {
  const limited = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  try {
    return await orAborted(call(limited), limited)
  } catch (err) {
    if (signal.aborted) throw new StepLost()
    throw err instanceof ConnectorError ? err : new ConnectorError('unavailable')
  }
}

function codeOf(err: unknown): SyncErrorCode {
  if (err instanceof SyncError || err instanceof ConnectorError) return err.code
  if (err instanceof ApiError && err.code === 'quota_exceeded') return 'storage_full'
  return 'internal'
}

/** What may be said of an error in a log: its kind, never its message. */
const errorFields = (err: unknown) => ({ code: codeOf(err), error: err instanceof Error ? err.name : 'error', sql_state: sqlState(err) ?? undefined })

type SyncJobContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now' | 'jobId' | 'attempt' | 'maxAttempts'>

export function createSyncHandlers(deps: SyncDeps | (() => SyncDeps), options: SyncOptions = {}) {
  const get = typeof deps === 'function' ? deps : () => deps
  const turnMs = options.turnMs ?? SYNC_TURN_MS
  const copies = options.copiesPerSource ?? SYNC_COPIES_PER_SOURCE
  const convertingMax = options.convertingMax ?? SYNC_CONVERTING_MAX
  const places = options.places ?? conversionPlaces(() => SYNC_COPIES_PER_INSTANCE)

  /** One job: takes its step, opens the source and does `work`; whatever fails, the run knows its next step or its end. */
  const stepJob =
    (state: OpenState, work: (step: Step, reader: SourceReader, orgId: string, d: SyncDeps, ctx: SyncJobContext) => Promise<StepOutcome>) =>
    async (payload: Record<string, unknown>, ctx: SyncJobContext): Promise<StepOutcome> => {
      const d = get()
      if (!ctx.orgId) throw new TypeError('knowledge sync: the job has no organisation')
      const orgId = ctx.orgId
      const { runId, step: number } = parsePayload(payload)
      const step = await ctx.db.withOrg(orgId, (tx) => takeStep(tx, runId, number, `${ctx.jobId}:${ctx.attempt}`, ctx.now()), { name: 'knowledge.sync.take' })
      if (!step || step.state !== state) {
        ctx.log.debug('Knowledge sync step skipped', { event: 'knowledge.sync_skipped', run_id: runId, step: number })
        return 'skipped'
      }
      const end = async (as: EndState, code: SyncErrorCode | null): Promise<StepOutcome> => {
        await ctx.db.withOrg(orgId, (tx) => endRun(tx, step, as, code, ctx.now()), { name: 'knowledge.sync.end' })
        ctx.log.info('Knowledge sync ended', { event: 'knowledge.sync_ended', source_id: step.source.id, run_id: runId, run: step.kind, state: as, code })
        return as
      }
      try {
        if (!d.enabled(orgId)) {
          await ctx.db.withOrg(orgId, (tx) => goOn(tx, step, state, ctx.now(), SYNC_OFF_WAIT_MS), { name: 'knowledge.sync.wait' })
          ctx.log.info('Knowledge sync waits for the kill switch', { event: 'knowledge.sync_waiting', source_id: step.source.id, run_id: runId })
          return 'waiting'
        }
        if (step.source.state !== 'active') return await end('stopped', 'source_paused')
        const connector = d.connectors.get(step.source.kind)
        if (!connector) throw new SyncError('connector_missing')
        const reader = await fromSource((signal) => connector.open({ orgId, sourceId: step.source.id }, { db: ctx.db, signal }), ctx.signal, SYNC_PAGE_TIMEOUT_MS)
        return await work(step, reader, orgId, d, ctx)
      } catch (err) {
        // An error of a run that is not ours any more (its source was deleted, or another worker took it) says nothing
        const ours = !(err instanceof StepLost) && !ctx.signal.aborted && (await stillOurs(ctx.db, orgId, step))
        if (!ours) {
          ctx.log.info('Knowledge sync goes on in another worker', { event: 'knowledge.sync_step_lost', run_id: runId, step: number })
          return 'lost'
        }
        const code = codeOf(err)
        ctx.log.warn('Knowledge sync step failed', { event: 'knowledge.sync_step_failed', source_id: step.source.id, run_id: runId, step: number, attempt: ctx.attempt, ...errorFields(err) })
        if (!FINAL.has(code) && ctx.attempt < ctx.maxAttempts) throw new SyncError(code)
        return await end('failed', code)
      }
    }

  // ---- listing ----

  const list = stepJob('listing', async (step, reader, orgId, d, ctx) => {
    const marker = step.marker
      ? await ctx.db.withOrg(orgId, async (tx) => new TextDecoder().decode(await d.keys.decryptForOrg(tx, { label: MARKER_LABEL, id: step.source.id }, unpackEncrypted(new Uint8Array(step.marker!)))), { name: 'knowledge.sync.marker' })
      : null
    const page = await fromSource((signal) => reader.changes(marker, { signal }), ctx.signal, SYNC_PAGE_TIMEOUT_MS)
    // A page that leads to itself would be listed for ever
    if (page.more && page.marker === marker) throw new SyncError('listing_stuck')
    const changes = cleanPage(page.items, d.config.fileMaxBytes)
    for (const change of changes) if (change.action === 'copy' && !change.problem && (await d.refuses?.(orgId, change.item.contentType))) change.problem = 'unsupported_type'
    const counts = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const found = changes.length > 0 ? await storePage(tx, step, changes) : {}
        await hold(tx, step, found)
        const next = packEncrypted(await d.keys.encryptForOrg(tx, { label: MARKER_LABEL, id: step.source.id }, page.marker))
        await tx.named('knowledge.sync.page_marker')`update knowledge_sync_runs set page_marker = ${next} where id = ${step.runId} and org_id = ${orgId}`
        await goOn(tx, step, page.more ? 'listing' : 'copying', ctx.now())
        return found
      },
      { name: 'knowledge.sync.page' },
    )
    ctx.log.info('Knowledge sync listed a page', { event: 'knowledge.sync_listed', source_id: step.source.id, run_id: step.runId, step: step.step, ...counts, more: page.more })
    return 'went_on'
  })

  // ---- copying ----

  const copy = stepJob('copying', async (step, reader, orgId, d, ctx) => {
    const turn = await copyTurn(step, reader, orgId, d, ctx)
    const next = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        await noteFailures(tx, step, turn.failures)
        const [left] = await tx.named('knowledge.sync.left')`
          select 1 from knowledge_sync_items where org_id = ${orgId} and run_id = ${step.runId} and state = 'pending' and action = 'copy' limit 1`
        if (!left) return 'finish' as const
        await goOn(tx, step, 'copying', ctx.now(), turn.waitMs)
        return 'more' as const
      },
      { name: 'knowledge.sync.turn' },
    )
    ctx.log.info('Knowledge sync copied files', { event: 'knowledge.sync_copied', source_id: step.source.id, run_id: step.runId, step: step.step, copied: turn.copied, failures: turn.failures.size, wait_ms: turn.waitMs })
    if (next === 'more') return 'went_on'
    const counts = await finish(step, orgId, d, ctx)
    ctx.log.info('Knowledge sync ended', { event: 'knowledge.sync_ended', source_id: step.source.id, run_id: step.runId, run: step.kind, state: 'done', ...counts })
    await tidy(ctx.db, orgId, step)
    return 'done'
  })

  interface Turn {
    copied: number
    /** Originals that could not be read or stored this time, with why. */
    failures: Map<string, SyncErrorCode>
    waitMs: number
  }

  async function copyTurn(step: Step, reader: SourceReader, orgId: string, d: SyncDeps, ctx: SyncJobContext): Promise<Turn> {
    const until = performance.now() + turnMs
    const failures = new Map<string, SyncErrorCode>()
    const usage = await ctx.db.withOrg(orgId, (tx) => sourceUsage(tx, step.source.id), { name: 'knowledge.sync.usage' })
    let copied = 0
    let inARow = 0
    let waited = false
    let stop: unknown = null
    const over = () => stop !== null || ctx.signal.aborted || inARow >= SYNC_FAILURES_IN_A_ROW || performance.now() >= until

    // The next original, one caller at a time
    let picked: PendingItem[] = []
    let after = ''
    let line: Promise<unknown> = Promise.resolve()
    const pick = (): Promise<PendingItem | undefined> => {
      const mine = line.then(async () => {
        if (picked.length === 0) {
          picked = await ctx.db.withOrg(orgId, (tx) => pendingItems(tx, step.runId, after), { name: 'knowledge.sync.pick' })
          after = picked[picked.length - 1]?.externalId ?? after
        }
        return picked.shift()
      })
      line = mine.catch(() => undefined)
      return mine
    }

    // One look for all of the turn's workers, while the files copied before wait for their conversion
    let looking: Promise<void> | null = null
    const room = (): Promise<void> => {
      waited = true
      looking ??= (async () => {
        do await Bun.sleep(SYNC_ROOM_POLL_MS)
        while (!over() && (await ctx.db.withOrg(orgId, (tx) => convertingFiles(tx, step.source.id), { name: 'knowledge.sync.room' })) >= convertingMax)
      })().finally(() => {
        looking = null
      })
      return looking
    }

    const worker = async (): Promise<void> => {
      while (!over()) {
        const next = await pick()
        if (!next) return
        try {
          while (!over()) {
            const release = await places.take()
            const came = await copyItem(step, reader, next, usage, orgId, d, ctx).finally(release)
            if (came === 'busy') {
              await room()
              continue
            }
            copied++
            inARow = 0
            break
          }
        } catch (err) {
          const code = codeOf(err)
          if (err instanceof StepLost || ctx.signal.aborted || FINAL.has(code)) {
            stop ??= err
            return
          }
          if (!(err instanceof ConnectorError)) ctx.log.warn('Knowledge sync could not store a file', { event: 'knowledge.sync_item_failed', source_id: step.source.id, run_id: step.runId, ...errorFields(err) })
          failures.set(next.externalId, code)
          inARow++
        }
      }
    }
    const done = await Promise.allSettled(Array.from({ length: copies }, worker))
    if (stop !== null) throw stop
    for (const r of done) if (r.status === 'rejected') throw r.reason
    if (ctx.signal.aborted) throw new StepLost()
    // Nothing worked and more than one original failed: it is the source, so the job is tried again and no original is blamed
    if (copied === 0 && failures.size >= SYNC_ITEM_TRIES) throw new SyncError([...failures.values()].every((c) => c === 'unavailable') ? 'unavailable' : 'internal')
    const waitMs = inARow >= SYNC_FAILURES_IN_A_ROW || (copied === 0 && failures.size > 0) ? SYNC_RETRY_WAIT_MS : copied === 0 && waited ? SYNC_BUSY_WAIT_MS : 0
    return { copied, failures, waitMs }
  }

  /** One original: `busy` when too many of the source's files wait for their conversion, `done` when its row says what became of it. */
  async function copyItem(step: Step, reader: SourceReader, pending: PendingItem, usage: SourceUsage, orgId: string, d: SyncDeps, ctx: SyncJobContext): Promise<'done' | 'busy'> {
    const { externalId, item } = pending
    const tctx: KnowledgeContext = { audit: d.audit, config: d.config, ...(d.onActivityJob ? { onActivityJob: d.onActivityJob } : {}) }
    const settleNow = (state: ItemState, code: string | null) => ctx.db.withOrg(orgId, (tx) => settle(tx, step, externalId, state, { code }), { name: 'knowledge.sync.settle' })

    const before = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        await lockKnowledge(tx)
        const held = await filePushed(tx, step.source.id, externalId)
        if (held && item.version !== null && held.sourceVersion === item.version && (await isKept(tx, held)) && held.contentType === item.contentType) {
          await settle(tx, step, externalId, (await follow(tx, tctx, step, held, item)) ? 'updated' : 'unchanged')
          return 'done' as const
        }
        return (await convertingFiles(tx, step.source.id)) >= convertingMax ? ('busy' as const) : { held, kept: held !== null && (await isKept(tx, held)) }
      },
      { name: 'knowledge.sync.before' },
    )
    if (before === 'done' || before === 'busy') return before
    const { held, kept } = before

    if (!held && usage.files + 1 > d.config.sourceMaxFiles) {
      await settleNow('failed', 'source_max_files')
      return 'done'
    }
    if (usage.bytes + (item.size ?? 0) - (held?.sizeBytes ?? 0) > d.config.sourceMaxBytes) {
      await settleNow('failed', 'source_max_bytes')
      return 'done'
    }
    // Counted before the bytes come, so that the originals read beside this one see it
    const reserved = { files: held ? 0 : 1, bytes: (item.size ?? 0) - (held?.sizeBytes ?? 0) }
    usage.files += reserved.files
    usage.bytes += reserved.bytes
    let stored = false
    try {
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(SYNC_ITEM_TIMEOUT_MS)])
      const file = await fromSource(() => reader.read(sourceItemOf(externalId, item), { signal }), ctx.signal, SYNC_ITEM_TIMEOUT_MS)
      const now: ListedItem = {
        ...item,
        contentType: file.contentType === undefined ? item.contentType : file.contentType.split(';')[0]!.trim().toLowerCase(),
        version: file.version === undefined ? item.version : cleanVersion(file.version),
        modifiedAt: file.modifiedAt === undefined ? item.modifiedAt : (file.modifiedAt?.toISOString() ?? null),
      }
      const problem = itemProblem({ contentType: now.contentType, size: null }, d.config.fileMaxBytes) ?? ((await d.refuses?.(orgId, now.contentType)) ? 'unsupported_type' : null)
      if (problem) {
        await file.body.cancel().catch(() => undefined)
        throw new ConnectorError(problem)
      }
      const got = await receive(d.objects, file.body, { orgId, contentType: now.contentType, maxBytes: maxBytesOf(now.contentType, d.config.fileMaxBytes), signal }).catch((err: unknown) => {
        if (ctx.signal.aborted) throw new StepLost()
        throw err instanceof ConnectorError || err instanceof ApiError ? err : new ConnectorError('unavailable')
      })
      if (got.sizeBytes === 0) throw new ConnectorError('empty_file')
      if (held && kept && held.sha256 === got.sha256 && held.contentType === now.contentType) {
        if (got.upload) await d.objects.abortServerUpload(got.upload.ref).catch(() => undefined)
        await ctx.db.withOrg(
          orgId,
          async (tx) => {
            await lockKnowledge(tx)
            const still = await filePushed(tx, step.source.id, externalId)
            // Someone deleted the file meanwhile: the next try stores it as a new one
            if (!still || still.sha256 !== got.sha256) throw new SyncError('internal')
            await settle(tx, step, externalId, (await follow(tx, tctx, step, still, now)) ? 'updated' : 'unchanged')
          },
          { name: 'knowledge.sync.same' },
        )
        return 'done'
      }
      const upload = await storeRest(d.objects, got, { orgId, contentType: now.contentType }).catch(async (err: unknown) => {
        if (got.upload) await d.objects.abortServerUpload(got.upload.ref).catch(() => undefined)
        throw err
      })
      try {
        await d.objects.finishServerUpload(
          { ...upload.ref, partCount: upload.parts, sizeBytes: got.sizeBytes, sha256: got.sha256, fileName: now.name, contentType: now.contentType, createdBy: null, ownerRef: ownerRefOf(held?.id ?? upload.ref.objectId) },
          async (tx, object) => {
            await lockKnowledge(tx)
            const row = await filePushed(tx, step.source.id, externalId)
            await storeVersion(tx, tctx, step, row, externalId, now, { objectId: object.id, sizeBytes: got.sizeBytes, sha256: got.sha256 })
            await settle(tx, step, externalId, row ? 'changed' : 'added', { bytes: got.sizeBytes })
          },
        )
      } catch (err) {
        await d.objects.abortServerUpload(upload.ref).catch(() => undefined)
        throw err
      }
      stored = true
      usage.bytes += got.sizeBytes - (item.size ?? 0)
      return 'done'
    } catch (err) {
      const code = codeOf(err)
      if (err instanceof ConnectorError && (ITEM_ERRORS as readonly string[]).includes(code)) {
        await settleNow('left_out', code)
        return 'done'
      }
      throw err
    } finally {
      if (!stored) {
        usage.files -= reserved.files
        usage.bytes -= reserved.bytes
      }
    }
  }

  return { list, copy }
}

// ---- the rows of a step ----

/**
 * Whether the bytes the source sent are known here and need not come again: they are stored (perhaps without the
 * personal data they had), or the organisation's policy refused them and would again (DSI-6).
 */
async function isKept(tx: OrgTx, row: PushedRow): Promise<boolean> {
  if (row.objectState === 'ready' || row.objectState === 'verifying') return true
  return row.personalData === 'refused' && refusedStill(row, personalDataOn(tx.orgId) ? await personalDataPolicy(tx) : null)
}

/**
 * Stores what a page says and answers the counts it adds. A line about an original that an earlier page named replaces it.
 * A file whose personal data was refused (DSI-6) is looked at again even when nothing of it changed: the policy may have.
 */
async function storePage(tx: OrgTx, step: Step, changes: ReturnType<typeof cleanPage>): Promise<Counts> {
  const rows = changes.map((c) => (c.action === 'copy' ? { external_id: c.externalId, action: c.action, item: c.item, listed: c.listed, problem: c.problem } : { external_id: c.externalId, action: c.action, item: {}, listed: null, problem: null }))
  const [counts] = await tx.named('knowledge.sync.store_page')<Record<'listed' | 'unchanged' | 'leftOut' | 'listedBefore' | 'unchangedBefore' | 'leftOutBefore', number>>`
    with given as materialized (
      select * from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (external_id text, action text, item jsonb, listed text, problem text)
    ),
    held as materialized (
      select f.external_id, f.source_listed, f.source_state, v.personal_data is not distinct from 'refused' as refused
      from knowledge_files f join given g on g.external_id = f.external_id
        left join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      where f.org_id = ${tx.orgId} and f.source_id = ${step.source.id} and f.status <> 'deleted'
    ),
    earlier as materialized (
      select i.external_id, i.run_id = ${step.runId}::uuid and i.action = 'copy' as counted, i.state from knowledge_sync_items i join given g on g.external_id = i.external_id
      where i.org_id = ${tx.orgId} and i.source_id = ${step.source.id}
    ),
    stored as (
      insert into knowledge_sync_items as i (org_id, source_id, external_id, run_id, action, state, item, error_code)
      select ${tx.orgId}, ${step.source.id}, g.external_id, ${step.runId}, g.action,
        case when g.problem is not null then 'left_out' when g.action = 'copy' and h.source_listed = g.listed and h.source_state = 'current' and not h.refused then 'unchanged' else 'pending' end,
        g.item, g.problem
      from given g left join held h on h.external_id = g.external_id left join earlier e on e.external_id = g.external_id
      where g.action = 'copy' or h.external_id is not null or e.external_id is not null
      on conflict (org_id, source_id, external_id) do update set run_id = excluded.run_id, action = excluded.action, state = excluded.state, item = excluded.item,
        error_code = excluded.error_code, attempts = 0, again = false
      returning i.action, i.state
    )
    select (select count(*) from stored where action = 'copy')::int as listed, (select count(*) from stored where state = 'unchanged')::int as unchanged,
      (select count(*) from stored where state = 'left_out')::int as "leftOut", (select count(*) from earlier where counted)::int as "listedBefore",
      (select count(*) from earlier where counted and state = 'unchanged')::int as "unchangedBefore", (select count(*) from earlier where counted and state = 'left_out')::int as "leftOutBefore"`
  const c = counts!
  return { listed: c.listed - c.listedBefore, unchanged: c.unchanged - c.unchangedBefore, left_out: c.leftOut - c.leftOutBefore }
}

interface PendingItem {
  externalId: string
  item: ListedItem
}

async function pendingItems(tx: OrgTx, runId: string, after: string): Promise<PendingItem[]> {
  return tx.named('knowledge.sync.pending')<PendingItem>`
    select external_id as "externalId", item from knowledge_sync_items
    where org_id = ${tx.orgId} and run_id = ${runId} and state = 'pending' and action = 'copy' and external_id > ${after}
    order by external_id limit ${PICK_BATCH}`
}

interface SourceUsage {
  files: number
  bytes: number
}

/** The source's files and the bytes of their current versions: only this run adds to them. */
async function sourceUsage(tx: OrgTx, sourceId: string): Promise<SourceUsage> {
  const [row] = await tx.named('knowledge.sync.usage')<SourceUsage>`
    select count(*)::int as files, coalesce(sum(v.size_bytes) filter (where v.object_id is not null), 0)::float8 as bytes
    from knowledge_files f left join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.status <> 'deleted'`
  return { files: Number(row?.files ?? 0), bytes: Number(row?.bytes ?? 0) }
}

/** The source's files that are stored and wait for their conversion, or are in it (0171's index). */
async function convertingFiles(tx: OrgTx, sourceId: string): Promise<number> {
  const [row] = await tx.named('knowledge.sync.converting')<{ n: number }>`
    select count(*)::int as n from knowledge_files where org_id = ${tx.orgId} and source_id = ${sourceId} and status = 'processing'`
  return Number(row?.n ?? 0)
}

/** What became of an original, in its row and in the run's counts, or nothing when another worker has the run. */
async function settle(tx: OrgTx, step: Step, externalId: string, state: ItemState, more: { code?: string | null; bytes?: number } = {}): Promise<void> {
  const rows = await tx.named('knowledge.sync.settle')`
    update knowledge_sync_items set state = ${state}, error_code = ${more.code ?? null}
    where org_id = ${tx.orgId} and source_id = ${step.source.id} and external_id = ${externalId} and run_id = ${step.runId} and state = 'pending'
    returning state`
  if (rows.length === 0) throw new StepLost()
  await hold(tx, step, { [state]: 1, ...(more.bytes === undefined ? {} : { bytes: more.bytes }) })
}

/** One more try of each; the last one fails the original for this run, and the next run tries it again. */
async function noteFailures(tx: OrgTx, step: Step, failures: ReadonlyMap<string, SyncErrorCode>): Promise<void> {
  if (failures.size === 0) return
  const [row] = await tx.named('knowledge.sync.failures')<{ failed: number }>`
    with given as (select * from jsonb_to_recordset((${{ rows: [...failures].map(([external_id, code]) => ({ external_id, code })) }}::jsonb) -> 'rows') as g (external_id text, code text)),
    noted as (
      update knowledge_sync_items i set attempts = i.attempts + 1, error_code = g.code, again = i.attempts + 1 >= ${SYNC_ITEM_TRIES},
        state = case when i.attempts + 1 >= ${SYNC_ITEM_TRIES} then 'failed' else 'pending' end
      from given g
      where i.org_id = ${tx.orgId} and i.source_id = ${step.source.id} and i.external_id = g.external_id and i.run_id = ${step.runId} and i.state = 'pending'
      returning i.state
    )
    select (count(*) filter (where state = 'failed'))::int as failed from noted`
  await hold(tx, step, { failed: Number(row?.failed ?? 0) })
}

/** The file that is here follows its original: name, folder, address, and what the listing said. Whether it changed. */
async function follow(tx: OrgTx, ctx: KnowledgeContext, step: Step, row: PushedRow, item: ListedItem): Promise<boolean> {
  const { projectId } = step.source
  const name = await freeName(tx, projectId, item.name, row)
  const folder = await ensureFolderPath(tx, ctx, SYNC, projectId, item.folders, { orNearest: true })
  const changed = await followOriginal(tx, ctx, SYNC, row, { name, folder, url: item.url, version: item.version, modifiedAt: item.modifiedAt }, { newVersion: false })
  await noteListed(tx, row.id, item)
  return changed
}

/** What the listing said of the file, for the next one; not a change of the file. */
async function noteListed(tx: OrgTx, fileId: string, item: ListedItem): Promise<void> {
  await tx.named('knowledge.sync.listed')`update knowledge_files set source_listed = ${listedDigest(item)}::text where id = ${fileId} and org_id = ${tx.orgId}`
}

/** A new file of the source, or the next version of `row`, whose bytes are stored: it goes straight to its conversion. */
async function storeVersion(tx: OrgTx, ctx: KnowledgeContext, step: Step, row: PushedRow | null, externalId: string, item: ListedItem, object: { objectId: string; sizeBytes: number; sha256: string }): Promise<void> {
  const { id: sourceId, projectId } = step.source
  const name = await freeName(tx, projectId, item.name, row)
  const folder = await ensureFolderPath(tx, ctx, SYNC, projectId, item.folders, { orNearest: true })
  const { fileId, version } = await nextVersion(tx, SYNC, projectId, name, 'file', row, null, folder, { sourceId, externalId, url: item.url })
  await tx.named('knowledge.sync.owner')`update objects set owner_ref = ${ownerRefOf(fileId)} where id = ${object.objectId} and org_id = ${tx.orgId}`
  await insertVersion(tx, { fileId, version, ...object, contentType: item.contentType, uploadedBy: null, ask: false, sourceVersion: item.version, sourceModifiedAt: item.modifiedAt ? new Date(item.modifiedAt) : null })
  if (row) await followOriginal(tx, ctx, SYNC, row, { name, folder, url: item.url, version: item.version, modifiedAt: item.modifiedAt }, { newVersion: true })
  await noteListed(tx, fileId, item)
  await tx.named('knowledge.sync.processing')`update knowledge_files set status = 'processing', updated_at = now() where id = ${fileId} and org_id = ${tx.orgId}`
  await enqueueIngest(tx, { orgId: tx.orgId, fileId, version, synced: true, suffix: object.objectId })
}

/** The end of a run that copied everything it could: withdrawals, the marker of the next run, and one entry in the activity. */
async function finish(step: Step, orgId: string, d: SyncDeps, ctx: SyncJobContext): Promise<Record<string, number>> {
  return ctx.db.withOrg(
    orgId,
    async (tx) => {
      await lockKnowledge(tx)
      const withdrawn = await tx.named('knowledge.sync.withdraw')`
        update knowledge_files f set source_state = 'withdrawn'
        where f.org_id = ${orgId} and f.source_id = ${step.source.id} and f.status <> 'deleted' and f.source_state = 'current'
          and case when ${step.kind === 'full'}
            then not exists (select 1 from knowledge_sync_items i where i.org_id = f.org_id and i.source_id = f.source_id and i.external_id = f.external_id and i.run_id = ${step.runId} and i.action = 'copy')
            else exists (select 1 from knowledge_sync_items i where i.org_id = f.org_id and i.source_id = f.source_id and i.external_id = f.external_id and i.run_id = ${step.runId} and i.action = 'withdraw')
          end`
      await hold(tx, step, { withdrawn: withdrawn.count })
      const now = ctx.now()
      await tx.named('knowledge.sync.marker')`
        update knowledge_sources s set change_marker = r.page_marker, synced_at = ${now}, last_full_run_at = case when r.kind = 'full' then ${now} else s.last_full_run_at end
        from knowledge_sync_runs r
        where s.id = ${step.source.id} and s.org_id = ${orgId} and r.id = ${step.runId} and r.org_id = s.org_id`
      await endRun(tx, step, 'done', null, now)
      const [run] = await tx.named('knowledge.sync.counts')<Record<ItemState | 'listed', number>>`
        select listed, added, changed, updated, unchanged, withdrawn, left_out, failed from knowledge_sync_runs where id = ${step.runId} and org_id = ${orgId}`
      const counts = Object.fromEntries((['listed', ...ITEM_STATES] as const).map((name) => [name, Number(run![name])])) as Record<ItemState | 'listed', number>
      const { listed, unchanged, ...news } = counts
      if (Object.values(news).some((n) => n > 0)) {
        const tctx: KnowledgeContext = { audit: d.audit, config: d.config, ...(d.onActivityJob ? { onActivityJob: d.onActivityJob } : {}) }
        await recordSource(tx, tctx, SYNC, 'specs.knowledge.source_synced', { id: step.source.id, projectId: step.source.projectId }, { project_id: step.source.projectId, kind: step.source.kind, run: step.kind, ...news })
      }
      return counts
    },
    { name: 'knowledge.sync.finish' },
  )
}

/**
 * Removes the rows of originals that went well, and what a full run did not name any more; the ones that failed or were
 * left out stay with their reason. In batches after the run ended: a stop here leaves rows for the next run to remove. A
 * row that a run started meanwhile took over (its `run_id` changed) stays.
 */
async function tidy(db: Db, orgId: string, step: Step): Promise<void> {
  for (;;) {
    const removed = await db.withOrg(
      orgId,
      (tx) => tx.named('knowledge.sync.tidy')`
        delete from knowledge_sync_items i
        using (
          select o.external_id, o.run_id from knowledge_sync_items o join knowledge_sync_runs r on r.org_id = o.org_id and r.id = o.run_id
          where o.org_id = ${orgId} and o.source_id = ${step.source.id} and r.finished_at is not null
            and (o.state not in ('failed', 'left_out') or (${step.kind === 'full'} and o.run_id <> ${step.runId}))
          limit ${TIDY_BATCH}
        ) gone
        where i.org_id = ${orgId} and i.source_id = ${step.source.id} and i.external_id = gone.external_id and i.run_id = gone.run_id`,
      { name: 'knowledge.sync.tidy' },
    )
    if ((removed.count ?? 0) < TIDY_BATCH) break
  }
  await db.withOrg(
    orgId,
    (tx) => tx.named('knowledge.sync.prune')`
      delete from knowledge_sync_runs r where r.org_id = ${orgId} and r.source_id = ${step.source.id} and r.finished_at is not null
        and r.id not in (select id from knowledge_sync_runs where org_id = ${orgId} and source_id = ${step.source.id} order by started_at desc, id desc limit ${SYNC_RUNS_KEPT})
        and not exists (select 1 from knowledge_sync_items i where i.org_id = r.org_id and i.run_id = r.id)`,
    { name: 'knowledge.sync.prune' },
  )
}

/** Registers the schedule and the two jobs of a run with the worker. */
export function registerSyncJobs(registry: JobRegistry, deps: SyncDeps | (() => SyncDeps), options: SyncOptions = {}): void {
  if (registry.has(SYNC_LIST_JOB)) return
  const get = typeof deps === 'function' ? deps : () => deps
  const { list, copy } = createSyncHandlers(deps, options)
  const samplePayload = { runId: '0195d8a4-6c1e-7a00-8000-000000000001', step: 1 }
  registry.register(SYNC_LIST_JOB, {
    samplePayload,
    places: SYNC_PLACES,
    async handler(payload, ctx) {
      await list(payload, ctx)
    },
  })
  registry.register(SYNC_COPY_JOB, {
    samplePayload,
    places: SYNC_PLACES,
    async handler(payload, ctx) {
      await copy(payload, ctx)
    },
  })
  registry.register(SYNC_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 60 },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await startDueSyncs(get(), ctx)
    },
  })
}
