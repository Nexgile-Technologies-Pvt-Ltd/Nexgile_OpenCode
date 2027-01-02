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
 * - **Waiting**: a source that answers `throttled` gets no request before the time it named (`wait_until` on the source, so
 *   it holds for a new run too), or, when it named none, after a wait that grows from 30 seconds to 1 hour. The job ends
 *   well and the next one is queued for then, so waiting uses no attempt. A run that has waited for 8 hours without one
 *   page or file ends as failed.
 * - **Folders** (SRC-3, sync-tree.ts): a connector may name an original's folder by its id and list the folders beside the
 *   originals. Then the listing ends with one more step that gives each original its place, before anything is copied. A
 *   source with folders is listed in full at least every `SYNC_FULL_EVERY_MS`: what its lists of changes left out is put
 *   right then.
 * - **A list of changes that cannot go on**: the source does not know our marker any more (`marker_expired`), or a folder
 *   changed, and the list does not say which files are in it (`folders_changed`). The run stops, and a full one starts in
 *   the same transaction. It copies no unchanged file, and withdraws only at its end, as every full run.
 * - **Filters** (`knowledge_sources.filters`): what a person chose not to have is left out with its reason, and counts as
 *   gone when a copy of it is here.
 * - **Before anything is copied** (SRC-3.2, sync-preview.ts), a source that would be over one of its limits ends its run. The
 *   first run of a place a person chose, and one with other filters, is a count (**Preview**): it stops there.
 * - **The end**: what a full run did not list, or a listing said is gone, becomes `withdrawn` (the copies stay), the file of
 *   an original that is attached to another one is linked to that one's file, and the marker for the next run is stored on
 *   the source. It has none when the source cannot say what changed: then every run is a full one. Before that, a run that
 *   fails changes no marker, so the next one
 *   lists again from the same place.
 * - **A mass withdrawal** (more than 20 % of the source's files, and at least 50) looks like a lost right on a folder. The
 *   run stops before it: the files stay as they are, marked `asked`, and the source has a question
 *   (`withdrawal_id`) that an Admin answers (`answerWithdrawal`). Later runs go on; what else is gone meanwhile joins the
 *   question, and what is back leaves it.
 * - **Who may read a file** (SRC-6.3) is asked after its bytes came and stored with them, so nobody finds a file of which it
 *   is not known. Where the source does not say, the copy stays closed until the daily reading (readers/daily.ts) finds out.
 * - **Failures**: the third failed run in a row tells the organisation's Owners and Admins, once until a run ends well.
 * - **One worker**: a step's job writes its own name (`holder`) on the run when it starts, and every transaction of the step
 *   checks it. A worker that lost the job to another one can still read, but not write.
 * - **Schedule** (`knowledge.sync_due`, every minute): the sources that are due, each at a minute of its own (`nextSyncAt`).
 *   **Sync now** starts a run at most every 5 minutes. A run without a step for two hours is lost, and ends.
 * - **Preview** (SRC-4.2): the first run of a source in the state `preview`, and one with other filters of a source that is
 *   synced already, stops once it has listed everything (`counted`): nothing is copied before a person saw the numbers.
 *   `startCounted` lets the same run go on. A run that counts gives up sooner, because somebody waits for it, and stops when
 *   there is far more than a source may have. A source that nobody started is deleted after a day, and other filters that
 *   nobody confirmed for a day are dropped (`count_over`).
 * - **Fairness**: the two jobs of runs share half of a worker's places at most (`SYNC_PLACES`), and conversions of synced
 *   files let every upload go first (ingest.ts).
 *
 * Kill switch `specs.knowledge_sync`: while off, no run starts, and an open one waits. Logs and audit rows hold ids, kinds,
 * counts and codes, never a name, an address, an original's id or a marker; an error of a connector is kept as its code.
 */
import { sqlState, type Db, type OrgTx } from '@nexgile/db'
import { isChatKind, isMeetingKind, KNOWLEDGE_PLACE_LIMITS, KNOWLEDGE_SYNC_ASK_MINUTES, type KnowledgeSource, type KnowledgeWithdrawalReason } from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import type { JobContext, JobPlaces, JobRegistry } from '../jobs/registry.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../notifications/email-data.ts'
import type { Notifier } from '../notifications/notify.ts'
import type { Counter } from '../observability/metrics.ts'
import { ofClosedProject } from '../specs/authz.ts'
import { hasAttached } from './attached-files.ts'
import { reportOf } from './attachments.ts'
import type { KnowledgeConfig } from './config.ts'
import { ConnectorError, ITEM_ERRORS, type ConnectorErrorCode, type ConnectorRegistry, type SourceReader } from './connectors/connector.ts'
import type { ReadersFound } from './connectors/readers.ts'
import { insertVersion, lockKnowledge, lockKnowledgeOf, nextVersion, type KnowledgeActor, type KnowledgeContext, type SourceActor } from './files.ts'
import { anyMeetingDue } from './meetings/store.ts'
import { conversionPlaces, type ConversionPlaces } from './ingest.ts'
import { ownerRefOf } from './object-ref.ts'
import { AT_SOURCE, MEMORY_FILE_BYTES, type Originals } from './originals.ts'
import { enqueueAttachments, enqueueIngest, enqueueLabelContents, enqueueSyncStep, SYNC_COPY_JOB, SYNC_DUE_JOB, SYNC_LIST_JOB } from './queue.ts'
import { personalDataOn, personalDataPolicy } from './personal-data/policy.ts'
import { countingLabels, countingOf, mustNotBeRead, storeSourceLabels } from './labels/found.ts'
import { lookUpOwners } from './owners/look-up.ts'
import { storeSourceOwner } from './owners/store.ts'
import { noteUnknownKinds, whoReads } from './readers/asking.ts'
import { asksSource, readAgain, readSoon, storeFound, type FileAsked } from './readers/reading.ts'
import { gonesDue } from './removal/gone.ts'
import { neverCopied } from './removal/never-copied.ts'
import { forgetListed } from './removal/remove.ts'
import { API_SOURCE, ensureFolderPath, filePushed, followOriginal, freeName, getSource, notCopiedStill, recordSource, refusedStill, type PushedRow, type SourceRights } from './sources.ts'
import { readAfterSync, storeOriginal } from './source-files.ts'
import { storeSourceWords } from './states/store.ts'
import { cleanWords } from './states/words.ts'
import { cleanDays } from './validity/source-days.ts'
import { storeSourceDays } from './validity/store.ts'
import { orAborted, readPast, receive, storeRest, type Received, type SyncObjects } from './sync-bytes.ts'
import { SYNC_FAILED_RUNS_TOLD, tellFailing, tellWithdrawal } from './sync-health.ts'
import { bytesHere, countFound, overLimits, roomAfter, RUN_COUNTED, SOURCE_PREVIEW, storeCount } from './sync-preview.ts'
import { askAgainIn, cleanOwner, cleanPage, cleanPerson, cleanVersion, FILTER_CODES, growingWaitMs, isFiltered, itemProblem, listedDigest, maxBytesOf, nextSyncAt, retryAfterAt, sourceItemOf, type CleanChange, type FileLimits, type ListedItem, type SourceFilters } from './sync-rules.ts'
import { bytesWanted, hasTree, PLACE_BATCH, placeOriginals, storeFolders, treeOf, type TreeRun } from './sync-tree.ts'
import { goneOriginals, withdrawGone } from './sync-withdrawal.ts'
import { anyDue } from './threads/store.ts'
import { ASKED_FILES, whyGone } from './withdrawals/ask-source.ts'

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
/** A run that only waited for this long, without one page listed or one file copied, ends as failed. */
export const SYNC_WAITS_END_AFTER_MS = 8 * 3_600_000
/** The longest call for one page, and for one original. */
export const SYNC_PAGE_TIMEOUT_MS = 2 * 60_000
export const SYNC_ITEM_TIMEOUT_MS = 5 * 60_000
/** A run whose next step is this late has none any more. */
export const SYNC_LOST_AFTER_MS = 2 * 3_600_000
/** A source with folders is listed in full when it last was this long ago. */
export const SYNC_FULL_EVERY_MS = 7 * 24 * 3_600_000
/** Sources one pass of the schedule starts; more wait for the next minute. */
export const SYNC_DUE_BATCH = 500
/** Runs kept of a source. */
export const SYNC_RUNS_KEPT = 30
/** Tries of one step while a person waits for the numbers of a preview. */
export const SYNC_PREVIEW_TRIES = 3
/** A preview stops counting at this many times the files a source may have: it could not start anyway. */
export const SYNC_PREVIEW_STOPS_AT = 2
const TIDY_BATCH = 5_000
const PICK_BATCH = 50

const MARKER_LABEL = 'knowledge-sync-marker'
/** Nobody: the source's own changes. */
const SYNC: SourceActor = { userId: null }

/** The places of a worker that listing and copying share: half of them, so the rest is free for everyone else's jobs. */
export const SYNC_PLACES: JobPlaces = { most: (concurrency) => Math.min(SYNC_COPIES_PER_INSTANCE, Math.max(1, Math.floor(concurrency / 2))), isWaiting: true }

export type SyncRunKind = 'full' | 'changes'
type OpenState = 'listing' | 'copying'
type EndState = 'done' | 'failed' | 'stopped'
/** The counts of a run, each the state an item ends in. */
const ITEM_STATES = ['added', 'changed', 'updated', 'unchanged', 'withdrawn', 'left_out', 'failed'] as const
type ItemState = (typeof ITEM_STATES)[number]
type Counts = Partial<Record<ItemState | 'listed' | 'bytes', number>>
export type SyncErrorCode = ConnectorErrorCode | 'connector_missing' | 'folders_changed' | 'internal' | 'listing_stuck' | 'lost' | 'mass_withdrawal' | 'count_over' | 'source_max_bytes' | 'source_max_files' | 'source_paused' | 'storage_full' | 'too_many_files'

export interface SyncDeps {
  connectors: ConnectorRegistry
  objects: SyncObjects
  /** SRC-11: is given what was just read of an original that stays at its source. */
  originals?: Pick<Originals, 'keep'>
  keys: { encryptForOrg: EncryptForOrg; decryptForOrg: DecryptForOrg }
  config: Pick<KnowledgeConfig, 'fileMaxBytes' | 'sourceMaxFiles' | 'sourceMaxBytes' | 'projectMaxFiles' | 'orgMaxBytes'>
  /** The kill switch `specs.knowledge_sync` for the organisation. */
  enabled(orgId: string): boolean
  /** SRC-6.3: the kill switch `specs.knowledge_source_permissions` for the organisation; absent: on. Off, no source is asked who may read its files. */
  asksReaders?(orgId: string): boolean
  /** DRD-11: whether files of this type are refused for the organisation now (`olderFilesOff`). */
  refuses?(orgId: string, contentType: string): Promise<boolean>
  /** DRD-12: the most bytes of a file of this type for the organisation (`fileLimit`); absent: `fileMaxBytes`. */
  limitOf?(orgId: string, contentType: string): number
  audit: AuditSink
  onActivityJob?: (subscriber: string) => void
  /** Tells people that a source keeps failing, or waits for an answer. */
  notifier?: Notifier
  /** Counted after the transaction that did it; no label names an organisation or a source. */
  metrics?: SyncMetrics
}

export interface SyncMetrics {
  /** `knowledge_sync_items_total{result}` */
  items: Counter
  /** `knowledge_sync_bytes_total` */
  bytes: Counter
  /** `knowledge_sync_waits_total{time}`: the source named the time (`asked`), or it did not (`growing`). */
  waits: Counter
  /** `knowledge_sync_runs_total{state}` */
  runs: Counter
}

export interface SyncOptions {
  turnMs?: number
  copiesPerSource?: number
  convertingMax?: number
  /** Where the copies of all sources wait for a place in this instance. */
  places?: ConversionPlaces
}

const limitsOf = (d: SyncDeps, orgId: string): FileLimits => (contentType) => d.limitOf?.(orgId, contentType) ?? d.config.fileMaxBytes

/** What a job of a run came to: its step is done, the run ended, another worker has it, or it waits. */
export type StepOutcome = 'went_on' | 'counted' | 'waiting' | 'lost' | 'skipped' | EndState

/** Another worker has the run, or the run is gone: this job must not write any more. */
class StepLost extends Error {}

/** Why a step stopped. The message, which the queue and the log keep, is the code alone. */
class SyncError extends Error {
  constructor(readonly code: SyncErrorCode) {
    super(`knowledge sync: ${code}`)
    this.name = 'SyncError'
  }
}

/**
 * A count of so many files stops: the source could not start anyway. Not where only the end of the listing says which of the
 * files belong to it, in a folder of a library or without some of its folders. `listed` is the run's number with this page,
 * and has the ones in it that are left out and wait for their place: how many are to be copied is counted only each time it
 * passes the most there may be once more.
 */
async function tooManyToCount(tx: OrgTx, step: Step, listed: number, max: number): Promise<boolean> {
  if (!step.counting || step.source.topFolder !== null || step.source.filters?.leaveOut?.length) return false
  const most = SYNC_PREVIEW_STOPS_AT * max
  if (Math.floor(listed / most) === Math.floor(step.toCopy / most)) return false
  const [row] = await tx.named('knowledge.sync.too_many')<{ n: number }>`
    select count(*)::int as n from knowledge_sync_items where org_id = ${tx.orgId} and source_id = ${step.source.id} and run_id = ${step.runId} and action = 'copy' and error_code is null`
  return Number(row!.n) >= most
}

/** What a source's own answer cannot change by a second try. */
const FINAL: ReadonlySet<SyncErrorCode> = new Set(['unauthorized', 'listing_stuck', 'marker_expired', 'place_gone', 'source_max_bytes', 'source_max_files', 'storage_full'])

/** Only what a listing says can change these: trying the original again would come to the same. */
const LISTED_REASONS: readonly string[] = ['not_published', 'being_edited', 'too_many_rows', 'export_too_large', ...FILTER_CODES]

interface Step {
  runId: string
  step: number
  holder: string
  kind: SyncRunKind
  state: OpenState
  /** Everything is listed, and the originals wait for their places. */
  placing: boolean
  /** SRC-3: it counts what is there, and nobody confirmed the numbers yet. */
  counting: boolean
  /** SRC-3: a person confirmed its numbers, with how many files go. */
  confirmed: boolean
  marker: Uint8Array | null
  /** When the run last listed a page or copied a file, or started. */
  progressedAt: Date
  /** The originals it has listed so far, without the ones left out that have their place. */
  toCopy: number
  source: { id: string; projectId: string | null; kind: string; state: string; waitUntil: Date | null; waitCount: number; topFolder: string | null; filters: SourceFilters | null; /** SRC-11: whether the originals are copied, or stay there. */ originals: string; /** SRC-6.3: its files are read by who may open them there. */ asksReaders: boolean; /** The organisation was suspended or deleted since the run began. */ isClosed: boolean }
}

// ---- starting a run ----

export interface StartOptions {
  now: Date
  /** The person who pressed **Sync now**. */
  askedBy?: string | null
  /** List everything, whatever the source's marker is. */
  full?: boolean
  /** SRC-3: count what is there with these filters, and wait for a person before anything is copied (sync-preview.ts). */
  count?: { filters: SourceFilters }
}

/** Starts a run of the source in the caller's transaction; null when one is open. */
export async function startSync(tx: OrgTx, sourceId: string, opts: StartOptions): Promise<{ id: string; kind: SyncRunKind } | null> {
  const id = Bun.randomUUIDv7()
  const fullBefore = new Date(opts.now.getTime() - SYNC_FULL_EVERY_MS)
  const [run] = await tx.named('knowledge.sync.start')<{ kind: SyncRunKind }>`
    insert into knowledge_sync_runs (id, org_id, source_id, kind, page_marker, next_step_at, asked_by, started_at, preview, filters)
    select ${id}, s.org_id, s.id, k.kind, case when k.kind = 'full' then null else s.change_marker end, ${opts.now}, ${opts.askedBy ?? null}::uuid, ${opts.now},
      ${opts.count !== undefined}, ${opts.count ? JSON.stringify(opts.count.filters) : null}::text::jsonb
    from knowledge_sources s cross join lateral (
      select case when s.change_marker is null or ${(opts.full ?? false) || opts.count !== undefined}
        or (s.last_full_run_at < ${fullBefore} and exists (select 1 from knowledge_source_folders f where f.org_id = s.org_id and f.source_id = s.id))
        then 'full' else 'changes' end as kind
    ) k
    where s.id = ${sourceId} and s.org_id = ${tx.orgId}
    on conflict (org_id, source_id) where finished_at is null do nothing
    returning kind`
  if (!run) return null
  // A full listing writes the folders as they are now, so no list of changes may be read against them before one ended well
  if (run.kind === 'full') await tx.named('knowledge.sync.forget_marker')`update knowledge_sources set change_marker = null where id = ${sourceId} and org_id = ${tx.orgId} and change_marker is not null`
  if (run.kind === 'changes') {
    // What failed last time and may work now is not in the list of what changed since. It keeps `again` and its reason
    // until it is settled or listed: a run that ends before gives it back (`giveBack`)
    const again = await tx.named('knowledge.sync.again')`
      update knowledge_sync_items set run_id = ${id}, state = 'pending', attempts = 0
      where org_id = ${tx.orgId} and source_id = ${sourceId} and state in ('failed', 'left_out') and again`
    if ((again.count ?? 0) > 0) await tx.named('knowledge.sync.again_count')`update knowledge_sync_runs set listed = ${again.count} where id = ${id} and org_id = ${tx.orgId}`
  }
  await enqueueSyncStep(tx, { kind: SYNC_LIST_JOB, runId: id, step: 1 })
  return { id, kind: run.kind }
}

/** A source starts to be synced (a connector's source was made, or goes on after a pause): a run now, then its schedule. */
export async function beginSyncing(tx: OrgTx, sourceId: string, now: Date): Promise<{ id: string; kind: SyncRunKind } | null> {
  await setBegun(tx, sourceId, now)
  return startSync(tx, sourceId, { now })
}

async function setBegun(tx: OrgTx, sourceId: string, now: Date): Promise<void> {
  await setNextSync(tx, sourceId, now)
  await tx.named('knowledge.sync.begin')`update knowledge_sources set sync_began_at = ${now} where id = ${sourceId} and org_id = ${tx.orgId}`
  await readSoon(tx, { sourceId })
}

/**
 * SRC-4.2: a person saw the numbers and wants the files: the source has the filters of the count and is synced from now on,
 * and the run that counted copies what it listed. False when the source has no such run.
 */
export async function startCounted(tx: OrgTx, sourceId: string, askedBy: string, now: Date): Promise<boolean> {
  const [run] = await tx.named('knowledge.sync.start_counted')<{ id: string; step: number }>`
    update knowledge_sync_runs set state = 'copying', step = step + 1, asked_by = ${askedBy}, confirmed_by = ${askedBy}, confirmed_at = ${now}, next_step_at = ${now}, progressed_at = ${now}
    where org_id = ${tx.orgId} and source_id = ${sourceId} and state = ${RUN_COUNTED} and finished_at is null returning id, step`
  if (!run) return false
  await tx.named('knowledge.sync.begin_counted')`
    update knowledge_sources s set state = 'active', filters = r.filters, updated_at = now()
    from knowledge_sync_runs r where r.id = ${run.id} and r.org_id = s.org_id and s.id = ${sourceId} and s.org_id = ${tx.orgId}`
  await setBegun(tx, sourceId, now)
  await enqueueSyncStep(tx, { kind: SYNC_COPY_JOB, runId: run.id, step: Number(run.step) })
  return true
}

async function setNextSync(tx: OrgTx, sourceId: string, now: Date): Promise<void> {
  const [source] = await tx.named('knowledge.sync.every')<{ every: number }>`
    select sync_every_minutes as every from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for no key update`
  if (!source) return
  await tx.named('knowledge.sync.next')`
    update knowledge_sources set next_sync_at = ${nextSyncAt(sourceId, Number(source.every), now)} where id = ${sourceId} and org_id = ${tx.orgId}`
}

/**
 * Something about the source changed that its next run brings: that one does not wait for its hour. With `all` it lists
 * everything: what has to be looked at again is not in the list of what changed at the source. A run that is open now began
 * before the change, and the files it has passed do not get it: it keeps the wish, and the next one comes as soon as it ends
 * (`goAgain`). Also after a count of a source in use was given up: its list took the place of the one before, which names the
 * files that could not be copied, and the next run brings that back.
 */
export async function syncSoon(tx: OrgTx, sourceId: string, now: Date, opts: { all?: boolean } = {}): Promise<void> {
  const all = opts.all ?? false
  // The source comes first, as in `holdSource`; a run that somebody starts at this moment is seen below
  await tx.named('knowledge.sync.soon')`
    update knowledge_sources set next_sync_at = case when state = 'active' and next_sync_at is not null then least(next_sync_at, ${now}) else next_sync_at end, change_marker = case when ${all} then null else change_marker end
    where id = ${sourceId} and org_id = ${tx.orgId}`
  await tx.named('knowledge.sync.soon_after')`
    update knowledge_sync_runs set wanted = case when ${all} or wanted = 'all' then 'all' else 'soon' end
    where org_id = ${tx.orgId} and source_id = ${sourceId} and finished_at is null`
}

/** A run ended, and while it was open somebody changed what the source's next run brings (`syncSoon`): that one comes now. The caller holds the source before the run. */
async function goAgain(tx: OrgTx, runId: string, now: Date): Promise<void> {
  await tx.named('knowledge.sync.go_again')`
    update knowledge_sources s set next_sync_at = least(s.next_sync_at, ${now}), change_marker = case when r.wanted = 'all' then null else s.change_marker end
    from knowledge_sync_runs r where r.id = ${runId} and r.org_id = ${tx.orgId} and r.wanted is not null and s.id = r.source_id and s.org_id = r.org_id and s.state = 'active' and s.next_sync_at is not null`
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
    from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for no key update`
  if (!source) throw new ApiError('not_found')
  if (source.kind === API_SOURCE) throw new ApiError('conflict', 'A script keeps this source: there is nothing to sync.', { details: { reason: 'source_not_synced' } })
  return source
}

/**
 * Step 6's **Sync now**, and with `failed` step 8's **Try the failed ones again**, which also takes what was left out: a
 * limit may be higher now, or a type known. While a run is open it starts none (the failed ones are then the next run's, which comes as soon as this one ended);
 * 429 within 5 minutes of the last time.
 */
export async function askSync(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, now: Date, opts: { failed?: boolean; may?: SourceRights } = {}): Promise<{ source: KnowledgeSource; started: boolean }> {
  const source = await lockSynced(tx, sourceId)
  if (source.state !== 'active') throw new ApiError('conflict', 'This source is paused.', { details: { reason: 'source_paused' } })
  const again = async () => {
    if (opts.failed) await tx.named('knowledge.sync.ask_again')`update knowledge_sync_items set again = true where org_id = ${tx.orgId} and source_id = ${sourceId} and state in ('failed', 'left_out') and not again
      and error_code not in (select jsonb_array_elements_text(${JSON.stringify(LISTED_REASONS)}::text::jsonb))`
  }
  const [open] = await tx.named('knowledge.sync.open')`select 1 from knowledge_sync_runs where org_id = ${tx.orgId} and source_id = ${sourceId} and finished_at is null`
  if (open) {
    await again()
    if (opts.failed) await syncSoon(tx, sourceId, now)
    return { source: await getSource(tx, sourceId, opts.may), started: false }
  }
  const wait = askAgainIn(source.askedAt, now)
  if (wait > 0) {
    throw new ApiError('rate_limited', `A source is synced on request at most every ${KNOWLEDGE_SYNC_ASK_MINUTES} minutes.`, { headers: { 'Retry-After': String(wait) }, details: { limit: 'knowledge_sync_ask', retryAfterSeconds: wait } })
  }
  await again()
  await tx.named('knowledge.sync.asked')`update knowledge_sources set sync_asked_at = ${now} where id = ${sourceId} and org_id = ${tx.orgId}`
  await startSync(tx, sourceId, { now, askedBy: actor.userId })
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_sync_asked', { id: sourceId, projectId: source.projectId }, { project_id: source.projectId })
  return { source: await getSource(tx, sourceId, opts.may), started: true }
}

/** How often a source is synced; the next run follows from it at once. */
export async function setSyncEvery(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, everyMinutes: number, now: Date, may: SourceRights = {}): Promise<KnowledgeSource> {
  const source = await lockSynced(tx, sourceId)
  if (source.everyMinutes !== everyMinutes) {
    await tx.named('knowledge.sync.set')`
      update knowledge_sources set sync_every_minutes = ${everyMinutes}, updated_at = now(),
        next_sync_at = case when next_sync_at is null or next_sync_at <= ${now} then next_sync_at else ${nextSyncAt(sourceId, everyMinutes, now)}::timestamptz end
      where id = ${sourceId} and org_id = ${tx.orgId}`
    await recordSource(tx, ctx, actor, 'specs.knowledge.source_sync_set', { id: sourceId, projectId: source.projectId }, { project_id: source.projectId, every_minutes: everyMinutes })
  }
  return getSource(tx, sourceId, may)
}

// ---- the schedule ----

/** `knowledge.sync_due`: starts the runs that are due, ends the ones that lost their job, and deletes the previews nobody started. */
export async function startDueSyncs(deps: Pick<SyncDeps, 'connectors' | 'enabled' | 'notifier' | 'metrics'>, ctx: Pick<JobContext, 'db' | 'now' | 'log'>): Promise<{ started: number; lost: number }> {
  const now = ctx.now()
  const lostBefore = new Date(now.getTime() - SYNC_LOST_AFTER_MS)
  const previewsBefore = new Date(now.getTime() - KNOWLEDGE_PLACE_LIMITS.previewHours * 3_600_000)
  const { due, overdue, previews } = await ctx.db.system(
    'knowledge.sync',
    async (tx) => {
      const late = await tx.named('knowledge.sync.lost')<{ orgId: string; id: string; sourceId: string; counted: boolean; counting: boolean }>`
        select org_id as "orgId", id, source_id as "sourceId", state = ${RUN_COUNTED} as counted, preview and confirmed_at is null as counting from knowledge_sync_runs
        where finished_at is null and next_step_at < ${now} and (state = ${RUN_COUNTED} or next_step_at < ${lostBefore}) order by next_step_at limit ${SYNC_DUE_BATCH}`
      const kinds = deps.connectors.kinds
      const rows =
        kinds.length === 0
          ? []
          : await tx.named('knowledge.sync.due')<{ orgId: string; id: string }>`
              select s.org_id as "orgId", s.id from knowledge_sources s join organizations o on o.id = s.org_id
              where s.next_sync_at <= ${now} and s.state = 'active' and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and not ${ofClosedProject(tx, tx.fragment`s.org_id`, tx.fragment`s.project_id`)}
                and s.kind in (select jsonb_array_elements_text(${JSON.stringify(kinds)}::text::jsonb))
              order by s.next_sync_at limit ${SYNC_DUE_BATCH}`
      const old = await tx.named('knowledge.sync.old_previews')<{ orgId: string; id: string }>`
        select org_id as "orgId", id from knowledge_sources where state = ${SOURCE_PREVIEW} and created_at < ${previewsBefore} order by created_at limit ${SYNC_DUE_BATCH}`
      return { due: rows, overdue: late, previews: old }
    },
    { name: 'knowledge.sync.due' },
  )
  let lost = 0
  for (const run of overdue) {
    // A count nobody confirmed in time is over, not lost
    const [state, code] = run.counted ? (['stopped', 'count_over'] as const) : (['failed', 'lost'] as const)
    const ended = await ctx.db.withOrg(
      run.orgId,
      async (tx) => {
        await holdSource(tx, run.sourceId)
        const rows = await tx.named('knowledge.sync.lost_one')`
          update knowledge_sync_runs set state = ${state}, error_code = ${code}, finished_at = ${now}, page_marker = null, holder = null
          where id = ${run.id} and org_id = ${run.orgId} and finished_at is null and next_step_at < ${run.counted ? now : lostBefore} and (state = ${RUN_COUNTED}) = ${run.counted}`
        if ((rows.count ?? 0) === 0) return false
        await giveBack(tx, run.id)
        await goAgain(tx, run.id, now)
        await (run.counting ? syncSoon(tx, run.sourceId, now) : countFailedRun(tx, deps, run.sourceId, run.id))
        return true
      },
      { name: 'knowledge.sync.lost', files: 'platform' },
    )
    if (!ended) continue
    if (!run.counted) lost++
    deps.metrics?.runs.inc({ state })
  }
  for (const { orgId, id } of previews) {
    const gone = await ctx.db.withOrg(orgId, (tx) => dropPreview(tx, id, previewsBefore), { name: 'knowledge.sync.old_preview', files: 'platform' })
    if (gone) ctx.log.info('Knowledge source preview deleted: nobody started it', { event: 'knowledge.preview_expired', org_id: orgId, source_id: id })
  }
  let started = 0
  for (const { orgId, id } of due) {
    const run = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        // Two instances may run this at once: the row's lock and a second look decide
        const [still] = await tx.named('knowledge.sync.due_one')`
          select 1 from knowledge_sources where id = ${id} and org_id = ${orgId} and next_sync_at <= ${now} and state = 'active' for no key update skip locked`
        if (!still) return null
        await setNextSync(tx, id, now)
        return deps.enabled(orgId) ? startSync(tx, id, { now }) : null
      },
      { name: 'knowledge.sync.start', files: 'platform' },
    )
    if (!run) continue
    started++
    ctx.log.info('Knowledge sync started', { event: 'knowledge.sync_started', org_id: orgId, source_id: id, run_id: run.id, run: run.kind })
  }
  if (lost > 0) ctx.log.warn('Knowledge syncs lost their job and were ended', { event: 'knowledge.sync_lost', runs: lost })
  return { started, lost }
}

/** Deletes a source that was never started, with what its run listed; `before`: only when it is older. A run of it ends. */
export async function dropPreview(tx: OrgTx, sourceId: string, before: Date | null = null): Promise<boolean> {
  const rows = await tx.named('knowledge.sync.drop_preview')`
    delete from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} and state = ${SOURCE_PREVIEW} and (${before}::timestamptz is null or created_at < ${before}::timestamptz)`
  return (rows.count ?? 0) > 0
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
  const [run] = await tx.named('knowledge.sync.take')<{ sourceId: string; kind: SyncRunKind; state: OpenState; placing: boolean; counting: boolean; confirmed: boolean; filters: SourceFilters | null; marker: Uint8Array | null; progressedAt: Date; listed: number; leftOut: number }>`
    update knowledge_sync_runs set holder = ${holder}, next_step_at = ${now}
    where id = ${runId} and org_id = ${tx.orgId} and step = ${step} and finished_at is null
    returning source_id as "sourceId", kind, state, to_place as "placing", preview and confirmed_at is null as counting, confirmed_at is not null as confirmed, filters, page_marker as marker,
      coalesce(progressed_at, started_at) as "progressedAt", listed, left_out as "leftOut"`
  if (!run) return null
  const [source] = await tx.named('knowledge.sync.step_source')<Step['source']>`
    select id, project_id as "projectId", kind, state, wait_until as "waitUntil", wait_count as "waitCount", top_folder as "topFolder", filters, originals, ${asksSource(tx)} as "asksReaders",
      exists (select 1 from organizations o where o.id = s.org_id and (o.deleted_at is not null or o.suspended_at is not null or o.key_locked_at is not null)) or ${ofClosedProject(tx, tx.fragment`s.org_id`, tx.fragment`s.project_id`)} as "isClosed"
    from knowledge_sources s where id = ${run.sourceId} and org_id = ${tx.orgId}`
  if (!source) return null
  const { kind, state, placing, counting, confirmed, marker, progressedAt } = run
  return { runId, step, holder, kind, state, placing, counting, confirmed, marker, progressedAt, toCopy: Number(run.listed) - Number(run.leftOut), source: { ...source, filters: run.filters ?? source.filters } }
}

/**
 * For a transaction that changes a run and then its source: the source comes first, as for a person who pauses or removes it and ends its open run
 * with it (`stopOpenRuns`). The other way round each waits for the other.
 */
async function holdSource(tx: OrgTx, sourceId: string): Promise<void> {
  await tx.named('knowledge.sync.hold_source')`select 1 from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} for no key update`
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
  db.withOrg(orgId, (tx) => hold(tx, step), { name: 'knowledge.sync.check', files: 'platform' }).then(
    () => true,
    (err: unknown) => !(err instanceof StepLost),
  )

/** The run's next step, queued in the transaction that ends this one. `progress`: this one listed a page or copied a file. */
async function goOn(tx: OrgTx, step: Step, state: OpenState, now: Date, opts: { waitMs?: number; progress?: boolean } = {}): Promise<void> {
  await hold(tx, step)
  const waitMs = opts.waitMs ?? 0
  const runAt = new Date(now.getTime() + waitMs)
  await tx.named('knowledge.sync.go_on')`
    update knowledge_sync_runs set step = step + 1, state = ${state}, holder = null, next_step_at = ${runAt},
      progressed_at = case when ${opts.progress ?? false} then ${now}::timestamptz else progressed_at end
    where id = ${step.runId} and org_id = ${tx.orgId}`
  await enqueueSyncStep(tx, { kind: state === 'listing' ? SYNC_LIST_JOB : SYNC_COPY_JOB, runId: step.runId, step: step.step + 1, runAt: waitMs > 0 ? runAt : undefined })
}

/** The caller holds the source (`holdSource`) before the run. */
async function endRun(tx: OrgTx, step: Step, state: EndState, code: SyncErrorCode | null, now: Date): Promise<void> {
  await hold(tx, step)
  await tx.named('knowledge.sync.end')`
    update knowledge_sync_runs set state = ${state}, error_code = ${code}, finished_at = ${now}, page_marker = null, holder = null where id = ${step.runId} and org_id = ${tx.orgId}`
  await giveBack(tx, step.runId)
  await goAgain(tx, step.runId, now)
}

/**
 * The originals that a run took over from an earlier one to try them again, and did not get to: no list of what changed
 * names them, so they are failed ones again, with the reason they had, for the next run. The list of a count that was not
 * confirmed goes: it names files that nobody asked to have here, and the next run of the source lists everything.
 */
async function giveBack(tx: OrgTx, runId: string): Promise<void> {
  await tx.named('knowledge.sync.drop_count')`
    delete from knowledge_sync_items i using knowledge_sync_runs r
    where r.id = ${runId} and r.org_id = ${tx.orgId} and r.preview and r.confirmed_at is null and i.org_id = r.org_id and i.run_id = r.id`
  await tx.named('knowledge.sync.give_back')`update knowledge_sync_items set state = 'failed' where org_id = ${tx.orgId} and run_id = ${runId} and state = 'pending' and again`
}

/** One more failed run in a row; the third one tells the organisation's Owners and Admins, and no later one does. */
async function countFailedRun(tx: OrgTx, d: Pick<SyncDeps, 'notifier'>, sourceId: string, runId: string): Promise<void> {
  const [source] = await tx.named('knowledge.sync.failed_run')<{ runs: number }>`
    update knowledge_sources set failed_runs = failed_runs + 1 where id = ${sourceId} and org_id = ${tx.orgId} returning failed_runs as runs`
  if (source && Number(source.runs) === SYNC_FAILED_RUNS_TOLD && d.notifier) await tellFailing(tx, d.notifier, sourceId, runId)
}

/** The source answered: a wait it asked for before is over. The caller holds the source (`holdSource`) before the run. */
async function answered(tx: OrgTx, step: Step): Promise<void> {
  if (step.source.waitCount === 0) return
  await tx.named('knowledge.sync.answered')`update knowledge_sources set wait_until = null, wait_count = 0 where id = ${step.source.id} and org_id = ${tx.orgId}`
}

interface Wait {
  until: Date
  /** The source named the time itself. */
  asked: boolean
}

/** Step 4: when the source may be asked again: the latest time its answers named, or a wait that grows with each in a row. */
function waitOf(errors: readonly ConnectorError[], count: number, now: Date): Wait {
  const times = errors.map((e) => retryAfterAt(e.retryAfter, now)).filter((at): at is Date => at !== null)
  if (times.length > 0) return { until: new Date(Math.max(...times.map((at) => at.getTime()))), asked: true }
  return { until: new Date(now.getTime() + growingWaitMs(count)), asked: false }
}

/** SRC-2: ends the open runs of these sources now. A job of such a run writes nothing more: `hold` finds the run ended. */
export async function stopOpenRuns(tx: OrgTx, sourceIds: readonly string[], now: Date): Promise<void> {
  if (sourceIds.length === 0) return
  const runs = await tx.named('knowledge.sync.stop')<{ id: string }>`
    update knowledge_sync_runs set state = 'stopped', error_code = 'source_paused', finished_at = ${now}, page_marker = null, holder = null
    where org_id = ${tx.orgId} and source_id = any(${`{${sourceIds.join(',')}}`}::uuid[]) and finished_at is null returning id`
  for (const run of runs) await giveBack(tx, run.id)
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
      const step = await ctx.db.withOrg(orgId, (tx) => takeStep(tx, runId, number, `${ctx.jobId}:${ctx.attempt}`, ctx.now()), { name: 'knowledge.sync.take', files: 'platform' })
      if (!step || step.state !== state) {
        ctx.log.debug('Knowledge sync step skipped', { event: 'knowledge.sync_skipped', run_id: runId, step: number })
        return 'skipped'
      }
      const end = async (as: EndState, code: SyncErrorCode | null): Promise<StepOutcome> => {
        await ctx.db.withOrg(
          orgId,
          async (tx) => {
            await holdSource(tx, step.source.id)
            await endRun(tx, step, as, code, ctx.now())
            if (as === 'failed' && !step.counting) await countFailedRun(tx, d, step.source.id, runId)
          },
          { name: 'knowledge.sync.end', files: 'platform' },
        )
        d.metrics?.runs.inc({ state: as })
        ctx.log.info('Knowledge sync ended', { event: 'knowledge.sync_ended', source_id: step.source.id, run_id: runId, run: step.kind, state: as, code })
        return as
      }
      try {
        if (!d.enabled(orgId)) {
          await ctx.db.withOrg(orgId, (tx) => goOn(tx, step, state, ctx.now(), { waitMs: SYNC_OFF_WAIT_MS, progress: true }), { name: 'knowledge.sync.wait', files: 'platform' })
          ctx.log.info('Knowledge sync waits for the kill switch', { event: 'knowledge.sync_waiting', source_id: step.source.id, run_id: runId })
          return 'waiting'
        }
        if (step.source.isClosed || (step.source.state !== 'active' && !(step.counting && step.source.state === SOURCE_PREVIEW))) return await end('stopped', 'source_paused')
        // Another run of the source was told to wait, or this job came early
        const early = step.source.waitUntil ? step.source.waitUntil.getTime() - ctx.now().getTime() : 0
        if (early > 0) {
          await ctx.db.withOrg(orgId, (tx) => goOn(tx, step, state, ctx.now(), { waitMs: early }), { name: 'knowledge.sync.wait', files: 'platform' })
          return 'waiting'
        }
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
        if (err instanceof ConnectorError && err.code === 'throttled') return await waitForSource(step, state, orgId, d, ctx, [err], false)
        const code = codeOf(err)
        if (code === 'marker_expired' && step.kind === 'changes') return await startOver(step, orgId, d, ctx, code)
        ctx.log.warn('Knowledge sync step failed', { event: 'knowledge.sync_step_failed', source_id: step.source.id, run_id: runId, step: number, attempt: ctx.attempt, ...errorFields(err) })
        const tries = step.counting ? Math.min(SYNC_PREVIEW_TRIES, ctx.maxAttempts) : ctx.maxAttempts
        if (!FINAL.has(code) && ctx.attempt < tries) throw new SyncError(code)
        return await end('failed', code)
      }
    }

  /**
   * Step 4: ends the job well and queues the next one for the time the source named. The time is on the source, so a run
   * that starts meanwhile waits too. `progress`: this job copied something before the source asked.
   */
  async function waitForSource(step: Step, state: OpenState, orgId: string, d: SyncDeps, ctx: SyncJobContext, errors: readonly ConnectorError[], progress: boolean, first?: (tx: OrgTx) => Promise<void>): Promise<StepOutcome> {
    const now = ctx.now()
    const count = progress ? 1 : step.source.waitCount + 1
    const wait = waitOf(errors, count, now)
    const over = !progress && now.getTime() - step.progressedAt.getTime() >= SYNC_WAITS_END_AFTER_MS
    await ctx.db.withOrg(
      orgId,
      async (tx) => {
        await holdSource(tx, step.source.id)
        await first?.(tx)
        await hold(tx, step)
        await tx.named('knowledge.sync.wait')`update knowledge_sources set wait_until = ${wait.until}, wait_count = ${count} where id = ${step.source.id} and org_id = ${orgId}`
        if (!over) return goOn(tx, step, state, now, { waitMs: wait.until.getTime() - now.getTime(), progress })
        await endRun(tx, step, 'failed', 'throttled', now)
        if (!step.counting) await countFailedRun(tx, d, step.source.id, step.runId)
      },
      { name: 'knowledge.sync.wait', files: 'platform' },
    )
    d.metrics?.waits.inc({ time: wait.asked ? 'asked' : 'growing' })
    ctx.log.info('Knowledge sync waits for its source', { event: 'knowledge.sync_throttled', source_id: step.source.id, run_id: step.runId, step: step.step, wait_ms: wait.until.getTime() - now.getTime(), asked: wait.asked, in_a_row: count, ended: over })
    if (!over) return 'waiting'
    d.metrics?.runs.inc({ state: 'failed' })
    return 'failed'
  }

  /** Step 5: this list of changes is of no use. The run stops, and a full one starts with it. */
  async function startOver(step: Step, orgId: string, d: SyncDeps, ctx: SyncJobContext, code: 'marker_expired' | 'folders_changed'): Promise<StepOutcome> {
    const run = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const now = ctx.now()
        await holdSource(tx, step.source.id)
        await endRun(tx, step, 'stopped', code, now)
        await answered(tx, step)
        return startSync(tx, step.source.id, { now, full: true, ...(step.counting ? { count: { filters: step.source.filters ?? {} } } : {}) })
      },
      { name: 'knowledge.sync.start_over', files: 'platform' },
    )
    d.metrics?.runs.inc({ state: 'stopped' })
    ctx.log.info('Knowledge sync starts again with a full listing', { event: `knowledge.sync_${code}`, source_id: step.source.id, run_id: step.runId, next_run_id: run?.id })
    return 'stopped'
  }

  // ---- listing ----

  /**
   * Everything is listed and has its place, and nothing was copied yet: a count stores its numbers and waits for a person; any
   * other run goes on to copy, unless the source would be over one of its limits then (sync-preview.ts).
   */
  async function allListed(tx: OrgTx, step: Step, d: SyncDeps, now: Date): Promise<'counted' | 'went_on'> {
    const run = { runId: step.runId, sourceId: step.source.id }
    if (step.counting) {
      await hold(tx, step)
      await storeCount(tx, step.runId, await countFound(tx, { ...run, filters: step.source.filters ?? {} }, limitsOf(d, tx.orgId)), now)
      return 'counted'
    }
    const [over] = overLimits(await roomAfter(tx, run), d.config, step.source.originals)
    if (over) throw new SyncError(`source_max_${over}`)
    await goOn(tx, step, 'copying', now, { progress: true })
    return 'went_on'
  }

  const list = stepJob('listing', async (step, reader, orgId, d, ctx) => {
    if (step.placing) return place(step, orgId, d, ctx)
    const marker = step.marker
      ? await ctx.db.withOrg(orgId, async (tx) => new TextDecoder().decode(await d.keys.decryptForOrg(tx, { label: MARKER_LABEL, id: step.source.id }, unpackEncrypted(new Uint8Array(step.marker!)))), { name: 'knowledge.sync.marker', files: 'platform' })
      : null
    const page = await fromSource((signal) => reader.changes(marker, { signal, runId: step.runId }), ctx.signal, SYNC_PAGE_TIMEOUT_MS)
    // A page that leads to itself would be listed for ever
    if (page.more && (page.marker === marker || page.marker === null)) throw new SyncError('listing_stuck')
    const counting = await ctx.db.withOrg(orgId, countingOf, { name: 'knowledge.sync.labels' })
    const { changes, folders } = cleanPage(page.items, { limitOf: limitsOf(d, orgId), filters: step.source.filters ?? {}, labelsOf: (said) => countingLabels(counting, said) })
    for (const change of changes) if (change.action === 'copy' && !change.problem && (await d.refuses?.(orgId, change.item.contentType))) change.problem = 'unsupported_type'
    const { counts, came } = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        // a count that finds too much ends here
        if (step.source.waitCount > 0 || step.counting) await holdSource(tx, step.source.id)
        // SRC-19: what was deleted here for legal reasons is not even listed: its name is the document's
        const never = await neverCopied(tx, step.source.id, changes.flatMap((c) => (c.action === 'copy' ? [c.externalId] : [])))
        await forgetListed(tx, step.source.id, [...never])
        const wanted = changes.filter((c) => !never.has(c.externalId))
        const found = wanted.length > 0 ? await storePage(tx, step, wanted) : {}
        await hold(tx, step, found)
        const next = page.marker === null ? null : packEncrypted(await d.keys.encryptForOrg(tx, { label: MARKER_LABEL, id: step.source.id }, page.marker))
        await storeFolders(tx, { runId: step.runId, sourceId: step.source.id }, folders, changes.filter((c) => c.action === 'withdraw').map((c) => c.externalId))
        const placing = !page.more && (step.source.topFolder !== null || (await hasTree(tx, { runId: step.runId, sourceId: step.source.id })))
        await tx.named('knowledge.sync.page_marker')`update knowledge_sync_runs set page_marker = ${next}, to_place = ${placing} where id = ${step.runId} and org_id = ${orgId}`
        await answered(tx, step)
        const listed = step.toCopy + (found.listed ?? 0) - (found.left_out ?? 0)
        if (page.more && (await tooManyToCount(tx, step, listed, d.config.sourceMaxFiles))) {
          await endRun(tx, step, 'stopped', 'too_many_files', ctx.now())
          return { counts: found, came: 'stopped' as const }
        }
        if (!page.more && !placing) return { counts: found, came: await allListed(tx, step, d, ctx.now()) }
        await goOn(tx, step, 'listing', ctx.now(), { progress: true })
        return { counts: found, came: 'went_on' as const }
      },
      { name: 'knowledge.sync.page', files: 'platform' },
    )
    countItems(d, counts)
    ctx.log.info('Knowledge sync listed a page', { event: 'knowledge.sync_listed', source_id: step.source.id, run_id: step.runId, step: step.step, ...counts, more: page.more, counted: came === 'counted' })
    return came
  })

  /** The last step of a listing with folders: the originals get their places (sync-tree.ts), `turnMs` a job. */
  async function place(step: Step, orgId: string, d: SyncDeps, ctx: SyncJobContext): Promise<StepOutcome> {
    const run: TreeRun = { runId: step.runId, sourceId: step.source.id, full: step.kind === 'full', topFolder: step.source.topFolder, filters: step.source.filters ?? {} }
    const until = performance.now() + turnMs
    const tree = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        await hold(tx, step)
        return treeOf(tx, run)
      },
      { name: 'knowledge.sync.tree', files: 'platform' },
    )
    if (tree === 'gone') throw new ConnectorError('place_gone')
    if (tree === 'changed') return startOver(step, orgId, d, ctx, 'folders_changed')
    let more: boolean
    let originals = 0
    do {
      if (ctx.signal.aborted) throw new StepLost()
      const placed = await ctx.db.withOrg(
        orgId,
        async (tx) => {
          const got = await placeOriginals(tx, run, tree)
          await hold(tx, step, got.counts)
          return got
        },
        { name: 'knowledge.sync.place', files: 'platform' },
      )
      if (placed.lost) return startOver(step, orgId, d, ctx, 'folders_changed')
      countItems(d, placed.counts)
      originals += placed.taken
      more = placed.taken === PLACE_BATCH
    } while (more && performance.now() < until)
    const came = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        if (!more) return allListed(tx, step, d, ctx.now())
        await goOn(tx, step, 'listing', ctx.now(), { progress: true })
        return 'went_on' as const
      },
      { name: 'knowledge.sync.placed', files: 'platform' },
    )
    ctx.log.info('Knowledge sync placed files in their folders', { event: 'knowledge.sync_placed', source_id: step.source.id, run_id: step.runId, step: step.step, originals, more, counted: came === 'counted' })
    return came
  }

  // ---- copying ----

  const copy = stepJob('copying', async (step, reader, orgId, d, ctx) => {
    const turn = await copyTurn(step, reader, orgId, d, ctx)
    countItems(d, turn.results)
    if (turn.throttled.length > 0) {
      let failed = 0
      const came = await waitForSource(step, 'copying', orgId, d, ctx, turn.throttled, turn.copied > 0, async (tx) => {
        failed = await noteFailures(tx, step, turn.failures)
      })
      countItems(d, { failed })
      return came
    }
    let failed = 0
    const next = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        if (turn.copied > 0 && step.source.waitCount > 0) await holdSource(tx, step.source.id)
        failed = await noteFailures(tx, step, turn.failures)
        if (turn.copied > 0) await answered(tx, step)
        const [left] = await tx.named('knowledge.sync.left')`
          select 1 from knowledge_sync_items where org_id = ${orgId} and run_id = ${step.runId} and state = 'pending' and action = 'copy' limit 1`
        if (!left) return 'finish' as const
        await goOn(tx, step, 'copying', ctx.now(), { waitMs: turn.waitMs, progress: turn.copied > 0 })
        return 'more' as const
      },
      { name: 'knowledge.sync.turn', files: 'platform' },
    )
    countItems(d, { failed })
    ctx.log.info('Knowledge sync copied files', { event: 'knowledge.sync_copied', source_id: step.source.id, run_id: step.runId, step: step.step, copied: turn.copied, failures: turn.failures.size, wait_ms: turn.waitMs })
    if (next === 'more') return 'went_on'
    const run = { runId: step.runId, full: step.kind === 'full', sourceId: step.source.id }
    const gone = await ctx.db.withOrg(orgId, (tx) => goneOriginals(tx, run, ASKED_FILES), { name: 'knowledge.sync.gone_originals', files: 'platform' })
    const { state: as, code, counts } = await finish(step, orgId, d, ctx, gone.length > 0 ? await whyGone(reader, gone, ctx.signal) : new Map())
    countItems(d, { withdrawn: counts.withdrawn })
    d.metrics?.runs.inc({ state: as })
    ctx.log.info('Knowledge sync ended', { event: 'knowledge.sync_ended', source_id: step.source.id, run_id: step.runId, run: step.kind, state: as, code, ...counts })
    await tidy(ctx.db, orgId, step)
    if (as === 'done') await lookUpOwners(ctx, orgId, step.source.id, reader)
    return as
  })

  interface Turn {
    copied: number
    /** Originals that could not be read or stored this time, with why. */
    failures: Map<string, SyncErrorCode>
    /** What became of the others, and the bytes that were stored. */
    results: Counts
    waitMs: number
    /** The answers that asked for time; the turn ended with the first. */
    throttled: ConnectorError[]
  }

  async function copyTurn(step: Step, reader: SourceReader, orgId: string, d: SyncDeps, ctx: SyncJobContext): Promise<Turn> {
    const until = performance.now() + turnMs
    const failures = new Map<string, SyncErrorCode>()
    const usage = await ctx.db.withOrg(orgId, (tx) => sourceUsage(tx, step.source.id), { name: 'knowledge.sync.usage', files: 'platform' })
    let copied = 0
    /** Failures of originals that no earlier turn blamed. */
    let fresh = 0
    let inARow = 0
    let waited = false
    let stop: unknown = null
    const throttled: ConnectorError[] = []
    const results: Counts = {}
    const over = () => stop !== null || throttled.length > 0 || ctx.signal.aborted || inARow >= SYNC_FAILURES_IN_A_ROW || performance.now() >= until

    // The next original, one caller at a time: the ones that failed in an earlier turn come after all others
    let picked: PendingItem[] = []
    let after = ''
    let failedBefore = false
    let line: Promise<unknown> = Promise.resolve()
    const pick = (): Promise<PendingItem | undefined> => {
      const mine = line.then(async () => {
        if (picked.length === 0) {
          const more = () => ctx.db.withOrg(orgId, (tx) => pendingItems(tx, step.runId, after, failedBefore), { name: 'knowledge.sync.pick', files: 'platform' })
          picked = await more()
          if (picked.length === 0 && !failedBefore) {
            failedBefore = true
            after = ''
            picked = await more()
          }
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
        while (!over() && (await ctx.db.withOrg(orgId, (tx) => convertingFiles(tx, step.source.id), { name: 'knowledge.sync.room', files: 'platform' })) >= convertingMax)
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
            const came = await copyItem(step, reader, next, usage, orgId, d, ctx, over).finally(release)
            if (came === 'later') break
            if (came === 'busy') {
              await room()
              continue
            }
            results[came.state] = (results[came.state] ?? 0) + 1
            results.bytes = (results.bytes ?? 0) + (came.bytes ?? 0)
            copied++
            inARow = 0
            break
          }
        } catch (err) {
          if (err instanceof ConnectorError && err.code === 'throttled') {
            throttled.push(err)
            return
          }
          const code = codeOf(err)
          if (err instanceof StepLost || ctx.signal.aborted || FINAL.has(code)) {
            stop ??= err
            return
          }
          if (!(err instanceof ConnectorError)) ctx.log.warn('Knowledge sync could not store a file', { event: 'knowledge.sync_item_failed', source_id: step.source.id, run_id: step.runId, ...errorFields(err) })
          failures.set(next.externalId, code)
          if (!failedBefore) fresh++
          inARow++
        }
      }
    }
    const done = await Promise.allSettled(Array.from({ length: copies }, worker))
    if (stop !== null) throw stop
    for (const r of done) if (r.status === 'rejected') throw r.reason
    if (ctx.signal.aborted) throw new StepLost()
    if (throttled.length > 0) return { copied, failures, results, throttled, waitMs: 0 }
    // Nothing worked and more than one original failed for the first time: it is the source, so the job is tried again and
    // no original is blamed. The ones that failed before, while others came, are to blame themselves
    if (copied === 0 && fresh >= SYNC_ITEM_TRIES) throw new SyncError([...failures.values()].every((c) => c === 'unavailable') ? 'unavailable' : 'internal')
    const waitMs = inARow >= SYNC_FAILURES_IN_A_ROW || (copied === 0 && failures.size > 0) ? SYNC_RETRY_WAIT_MS : copied === 0 && waited ? SYNC_BUSY_WAIT_MS : 0
    return { copied, failures, results, throttled, waitMs }
  }

  /**
   * One original: what its row says became of it, `busy` when too many of the source's files wait for their conversion, or
   * `later` when the turn ended (`over`) before the source was asked for it.
   */
  async function copyItem(step: Step, reader: SourceReader, pending: PendingItem, usage: SourceUsage, orgId: string, d: SyncDeps, ctx: SyncJobContext, over: () => boolean): Promise<{ state: ItemState; bytes?: number } | 'busy' | 'later'> {
    const { externalId, item } = pending
    const tctx: KnowledgeContext = { audit: d.audit, config: d.config, ...(d.onActivityJob ? { onActivityJob: d.onActivityJob } : {}) }
    const settleNow = async (state: ItemState, code: string | null) => {
      await ctx.db.withOrg(orgId, (tx) => settle(tx, step, externalId, state, { code }), { name: 'knowledge.sync.settle', files: 'platform' })
      return { state }
    }
    // One that was left out before and is tried again: what its listing says may still be reason enough
    const limits = limitsOf(d, orgId)
    const known = itemProblem(item, limits)
    if (known) return settleNow('left_out', known)

    const before = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        await lockKnowledge(tx)
        if (await deletedForGood(tx, step, externalId)) return { state: 'left_out' as const }
        const held = await filePushed(tx, step.source.id, externalId)
        if (await leftOutForLabel(tx, tctx, step, externalId, held, item)) return { state: 'left_out' as const }
        // SRC-15: what its source says now decides whether its bytes are wanted again
        if (held?.isNotCopied) await storeSourceLabels(tx, held.id, item.labels)
        if (held && item.version !== null && held.sourceVersion === item.version && (await isKept(tx, step, held)) && held.contentType === item.contentType) {
          const state = (await follow(tx, tctx, step, held, item)) ? ('updated' as const) : ('unchanged' as const)
          await settle(tx, step, externalId, state)
          return { state }
        }
        return (await convertingFiles(tx, step.source.id)) >= convertingMax ? ('busy' as const) : { held, kept: held !== null && (await isKept(tx, step, held)), counting: await countingOf(tx) }
      },
      { name: 'knowledge.sync.before', files: 'platform' },
    )
    if (before === 'busy') return before
    if (before.state) return { state: before.state }
    const { held, kept, counting } = before

    const isCopied = step.source.originals !== AT_SOURCE
    // Counted before the bytes come, so that the originals read beside this one see it. SRC-11: a text, once it was read
    const reserved = isCopied ? (item.size ?? 0) - (held && !held.isAtSource ? (held.sizeBytes ?? 0) : 0) : 0
    // Checked before the run began to copy, with the sizes the listing said (`allListed`)
    if (usage.bytes + reserved > d.config.sourceMaxBytes) return settleNow('failed', 'source_max_bytes')
    usage.bytes += reserved
    let stored = false
    try {
      // The source may have asked for time while this one waited for its place: it gets no request after that
      if (over()) return 'later'
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(SYNC_ITEM_TIMEOUT_MS)])
      const file = await fromSource(() => reader.read(sourceItemOf(externalId, item), { signal }), ctx.signal, SYNC_ITEM_TIMEOUT_MS)
      const now: ListedItem = {
        ...item,
        contentType: file.contentType === undefined ? item.contentType : file.contentType.split(';')[0]!.trim().toLowerCase(),
        version: file.version === undefined ? item.version : cleanVersion(file.version),
        modifiedAt: file.modifiedAt === undefined ? item.modifiedAt : (file.modifiedAt?.toISOString() ?? null),
        ...(file.modifiedBy === undefined ? {} : { by: cleanPerson(file.modifiedBy) }),
        ...(file.stateWords === undefined ? {} : { stateWords: cleanWords(file.stateWords) }),
        ...(file.validity === undefined ? {} : { validity: cleanDays(file.validity) }),
        ...(file.owner === undefined ? {} : { owner: cleanOwner(file.owner) }),
      }
      const labels = countingLabels(counting, file.labels)
      if (labels) {
        now.labels = labels
        // the label it got since it was listed: its bytes are not read
        const isLeftOut = await ctx.db.withOrg(
          orgId,
          async (tx) => {
            await lockKnowledge(tx)
            return leftOutForLabel(tx, tctx, step, externalId, await filePushed(tx, step.source.id, externalId), now)
          },
          { name: 'knowledge.sync.label_now', files: 'platform' },
        )
        if (isLeftOut) {
          await file.body.cancel().catch(() => undefined)
          return { state: 'left_out' }
        }
      }
      const problem = itemProblem({ contentType: now.contentType, size: null }, limits) ?? ((await d.refuses?.(orgId, now.contentType)) ? 'unsupported_type' : null)
      if (problem) {
        await file.body.cancel().catch(() => undefined)
        throw new ConnectorError(problem)
      }
      const notRead = (err: unknown): never => {
        if (ctx.signal.aborted) throw new StepLost()
        throw err instanceof ConnectorError || err instanceof ApiError ? err : new ConnectorError('unavailable')
      }
      const maxBytes = maxBytesOf(now.contentType, limits)
      const got: Received & { bytes?: Uint8Array | null } = isCopied
        ? await receive(d.objects, file.body, { orgId, contentType: now.contentType, maxBytes, signal }).catch(notRead)
        : { ...(await readPast(file.body, { maxBytes, signal, keepBytes: MEMORY_FILE_BYTES }).catch(notRead)), rest: new Uint8Array(), upload: null }
      if (got.sizeBytes === 0) throw new ConnectorError('empty_file')
      const who = await readersNow(step, reader, externalId, now, orgId, d, ctx, signal).catch(async (err: unknown) => {
        if (got.upload) await d.objects.abortServerUpload(got.upload.ref).catch(() => undefined)
        throw err
      })
      if (held && kept && held.sha256 === got.sha256 && held.contentType === now.contentType) {
        if (got.upload) await d.objects.abortServerUpload(got.upload.ref).catch(() => undefined)
        return await ctx.db.withOrg(
          orgId,
          async (tx) => {
            await lockKnowledge(tx)
            const still = await filePushed(tx, step.source.id, externalId)
            // Someone deleted the file meanwhile: the next try stores it as a new one
            if (!still || still.sha256 !== got.sha256) throw new SyncError('internal')
            const state = (await follow(tx, tctx, step, still, now)) ? ('updated' as const) : ('unchanged' as const)
            await storeReaders(tx, step, { fileId: still.id, externalId, attachedTo: now.attachedTo ?? null }, who, ctx.now())
            await settle(tx, step, externalId, state)
            return { state }
          },
          { name: 'knowledge.sync.same', files: 'platform' },
        )
      }
      let state: ItemState = 'added'
      if (!isCopied) {
        await ctx.db.withOrg(
          orgId,
          async (tx) => {
            await lockKnowledge(tx)
            await requireMode(tx, step)
            if ((await neverCopied(tx, step.source.id, [externalId])).size > 0) throw new DeletedForGood()
            const row = await filePushed(tx, step.source.id, externalId)
            const at = await storeVersion(tx, tctx, step, row, externalId, now, { objectId: null, originalRef: item.id ?? externalId, sizeBytes: got.sizeBytes, sha256: got.sha256 })
            await storeReaders(tx, step, { fileId: at.fileId, externalId, attachedTo: now.attachedTo ?? null }, who, ctx.now())
            state = row ? 'changed' : 'added'
            await settle(tx, step, externalId, state, { bytes: got.sizeBytes })
            // before the commit, which lets its conversion begin
            if (got.bytes) d.originals?.keep({ ...at, sha256: got.sha256 }, got.bytes)
          },
          { name: 'knowledge.sync.at_source', files: 'platform' },
        )
        return { state, bytes: got.sizeBytes }
      }
      const upload = await storeRest(d.objects, got, { orgId, contentType: now.contentType }).catch(async (err: unknown) => {
        if (got.upload) await d.objects.abortServerUpload(got.upload.ref).catch(() => undefined)
        throw err
      })
      try {
        await d.objects.finishServerUpload(
          { ...upload.ref, partCount: upload.parts, sizeBytes: got.sizeBytes, sha256: got.sha256, fileName: now.name, contentType: now.contentType, createdBy: null, ownerRef: ownerRefOf(held?.id ?? upload.ref.objectId), files: 'platform', lock: lockKnowledgeOf(held?.id) },
          async (tx, object) => {
            await requireMode(tx, step)
            if ((await neverCopied(tx, step.source.id, [externalId])).size > 0) throw new DeletedForGood()
            const row = await filePushed(tx, step.source.id, externalId)
            if (row && isOriginalOf(row, now, got.sha256)) {
              const at = { fileId: row.id, version: row.currentVersion }
              await storeOriginal(tx, at, { objectId: object.id, sizeBytes: got.sizeBytes, sha256: got.sha256 })
              // what is attached to an email or a PDF is stored with it
              if (hasAttached(now.contentType, await reportOf(tx, at))) await enqueueAttachments(tx, at)
              await follow(tx, tctx, step, row, now)
              await storeReaders(tx, step, { fileId: row.id, externalId, attachedTo: now.attachedTo ?? null }, who, ctx.now())
              state = 'updated'
              await settle(tx, step, externalId, state, { bytes: got.sizeBytes })
              return
            }
            const { fileId } = await storeVersion(tx, tctx, step, row, externalId, now, { objectId: object.id, sizeBytes: got.sizeBytes, sha256: got.sha256 })
            await storeReaders(tx, step, { fileId, externalId, attachedTo: now.attachedTo ?? null }, who, ctx.now())
            state = row ? 'changed' : 'added'
            await settle(tx, step, externalId, state, { bytes: got.sizeBytes })
          },
        )
      } catch (err) {
        await d.objects.abortServerUpload(upload.ref).catch(() => undefined)
        throw err
      }
      stored = true
      usage.bytes += got.sizeBytes - (item.size ?? 0)
      return { state, bytes: got.sizeBytes }
    } catch (err) {
      if (err instanceof DeletedForGood) {
        await ctx.db.withOrg(orgId, (tx) => deletedForGood(tx, step, externalId), { name: 'knowledge.sync.settle' })
        return { state: 'left_out' }
      }
      const code = codeOf(err)
      if (err instanceof ConnectorError && (ITEM_ERRORS as readonly string[]).includes(code)) {
        return await settleNow('left_out', code)
      }
      throw err
    } finally {
      if (!stored) usage.bytes -= reserved
    }
  }

  return { list, copy }
}

// ---- the rows of a step ----

/**
 * Whether the bytes the source sent are known here and need not come again: they are stored (perhaps without the personal
 * data they had), or stay at a source of which only the text is kept (SRC-11), or the organisation's policy (DSI-6) or a label
 * (SRC-15) refused them and would again.
 */
async function isKept(tx: OrgTx, step: Step, row: PushedRow): Promise<boolean> {
  if (row.isNotCopied) return notCopiedStill(tx, row)
  if (row.isAtSource) return step.source.originals === AT_SOURCE
  if (row.objectState === 'ready' || row.objectState === 'verifying') return true
  return row.personalData === 'refused' && refusedStill(row, personalDataOn(tx.orgId) ? await personalDataPolicy(tx) : null)
}

/**
 * Stores what a page says and answers the counts it adds. A line about an original that an earlier page named replaces it.
 * A file whose personal data was refused (DSI-6) is looked at again even when nothing of it changed: the policy may have.
 * One that is here and that a filter leaves out now goes as one that is gone. SRC-11: one whose original was not stored
 * before is copied when its source keeps copies now.
 */
async function storePage(tx: OrgTx, step: Step, changes: readonly CleanChange[]): Promise<Counts> {
  const rows = changes.map((c) =>
    c.action === 'copy'
      ? { external_id: c.externalId, action: c.action, item: c.item, listed: c.listed, problem: c.problem, to_place: c.item.parent !== undefined, filtered: c.problem !== null && isFiltered(c.problem) }
      : { external_id: c.externalId, action: c.action, item: {}, listed: null, problem: null, to_place: false, filtered: false },
  )
  const [counts] = await tx.named('knowledge.sync.store_page')<Record<'listed' | 'unchanged' | 'leftOut' | 'listedBefore' | 'unchangedBefore' | 'leftOutBefore', number>>`
    with given as materialized (
      select * from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (external_id text, action text, item jsonb, listed text, problem text, to_place boolean, filtered boolean)
    ),
    held as materialized (
      select f.external_id, f.source_listed, f.source_state, ${bytesWanted(tx)} as wanted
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
      select ${tx.orgId}, ${step.source.id}, g.external_id, ${step.runId}, case when g.filtered and not g.to_place and h.source_state = 'current' then 'withdraw' else g.action end,
        case when g.to_place then 'placing' when g.filtered and h.source_state = 'current' then 'pending' when g.problem is not null then 'left_out' when g.action = 'copy' and h.source_listed = g.listed and h.source_state = 'current' and not h.wanted then 'unchanged' else 'pending' end,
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

async function pendingItems(tx: OrgTx, runId: string, after: string, failedBefore: boolean): Promise<PendingItem[]> {
  return tx.named('knowledge.sync.pending')<PendingItem>`
    select external_id as "externalId", item from knowledge_sync_items
    where org_id = ${tx.orgId} and run_id = ${runId} and state = 'pending' and action = 'copy' and external_id > ${after} and (attempts > 0) = ${failedBefore}
    order by external_id limit ${PICK_BATCH}`
}

interface SourceUsage {
  bytes: number
}

/** The bytes of the current versions of the source's files here, or of their texts (SRC-11): only this run adds to them. */
async function sourceUsage(tx: OrgTx, sourceId: string): Promise<SourceUsage> {
  const [row] = await tx.named('knowledge.sync.usage')<SourceUsage>`
    select coalesce(sum(${bytesHere(tx)}), 0)::float8 as bytes
    from knowledge_files f join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.source_id = ${sourceId} and f.status <> 'deleted'`
  return { bytes: Number(row?.bytes ?? 0) }
}

/** The source's files that are stored and wait for their conversion, or are in it (0171's index). */
async function convertingFiles(tx: OrgTx, sourceId: string): Promise<number> {
  const [row] = await tx.named('knowledge.sync.converting')<{ n: number }>`
    select count(*)::int as n from knowledge_files where org_id = ${tx.orgId} and source_id = ${sourceId} and status = 'processing'`
  return Number(row?.n ?? 0)
}

/** SRC-19: an Admin deleted the file for legal reasons while a run was copying it. */
class DeletedForGood extends Error {}

/** Leaves the original out when it must not be copied again, and what its listing said with it. */
async function deletedForGood(tx: OrgTx, step: Step, externalId: string): Promise<boolean> {
  if ((await neverCopied(tx, step.source.id, [externalId])).size === 0) return false
  await settle(tx, step, externalId, 'left_out', { code: 'deleted_for_good' })
  await forgetListed(tx, step.source.id, [externalId])
  return true
}

/**
 * SRC-15: leaves the original out when a label says that nothing of it is kept here, before anything of it is read. A file that
 * is here follows its original, and loses its text and bytes.
 */
async function leftOutForLabel(tx: OrgTx, ctx: KnowledgeContext, step: Step, externalId: string, held: PushedRow | null, item: ListedItem): Promise<boolean> {
  const [page] = item.attachedTo
    ? await tx.named('knowledge.sync.attached_to')<{ id: string }>`
        select id from knowledge_files where org_id = ${tx.orgId} and source_id = ${step.source.id} and external_id = ${item.attachedTo} and status <> 'deleted'`
    : []
  if (!(await mustNotBeRead(tx, item.labels, { fileId: held?.id ?? null, attachedTo: page?.id ?? null }))) return false
  if (held) await follow(tx, ctx, step, held, item)
  await settle(tx, step, externalId, 'left_out', { code: 'label_no_copy' })
  return true
}

/** What became of an original, in its row and in the run's counts, or nothing when another worker has the run. */
async function settle(tx: OrgTx, step: Step, externalId: string, state: ItemState, more: { code?: string | null; bytes?: number } = {}): Promise<void> {
  const rows = await tx.named('knowledge.sync.settle')`
    update knowledge_sync_items set state = ${state}, error_code = ${more.code ?? null}, again = false
    where org_id = ${tx.orgId} and source_id = ${step.source.id} and external_id = ${externalId} and run_id = ${step.runId} and state = 'pending'
    returning state`
  if (rows.length === 0) throw new StepLost()
  await hold(tx, step, { [state]: 1, ...(more.bytes === undefined ? {} : { bytes: more.bytes }) })
}

/** One more try of each; the last one fails the original for this run, and the next run tries it again. */
async function noteFailures(tx: OrgTx, step: Step, failures: ReadonlyMap<string, SyncErrorCode>): Promise<number> {
  if (failures.size === 0) return 0
  const [row] = await tx.named('knowledge.sync.failures')<{ failed: number }>`
    with given as (select * from jsonb_to_recordset((${{ rows: [...failures].map(([external_id, code]) => ({ external_id, code })) }}::jsonb) -> 'rows') as g (external_id text, code text)),
    noted as (
      update knowledge_sync_items i set attempts = i.attempts + 1, error_code = g.code, again = i.again or i.attempts + 1 >= ${SYNC_ITEM_TRIES},
        state = case when i.attempts + 1 >= ${SYNC_ITEM_TRIES} then 'failed' else 'pending' end
      from given g
      where i.org_id = ${tx.orgId} and i.source_id = ${step.source.id} and i.external_id = g.external_id and i.run_id = ${step.runId} and i.state = 'pending'
      returning i.state
    )
    select (count(*) filter (where state = 'failed'))::int as failed from noted`
  const failed = Number(row?.failed ?? 0)
  await hold(tx, step, { failed })
  return failed
}

/** `knowledge_sync_items_total` and `knowledge_sync_bytes_total`, once what they count is committed. */
function countItems(d: Pick<SyncDeps, 'metrics'>, counts: Counts): void {
  if (!d.metrics) return
  for (const result of ITEM_STATES) if ((counts[result] ?? 0) > 0) d.metrics.items.inc({ result }, counts[result])
  if ((counts.bytes ?? 0) > 0) d.metrics.bytes.inc({}, counts.bytes)
}

/** The file that is here follows its original: name, folder, address, and what the listing said. Whether it changed. */
async function follow(tx: OrgTx, ctx: KnowledgeContext, step: Step, row: PushedRow, item: ListedItem): Promise<boolean> {
  const { projectId } = step.source
  const name = await freeName(tx, projectId, item.name, row)
  const folder = await ensureFolderPath(tx, ctx, SYNC, projectId, item.folders, { orNearest: true })
  const changed = await followOriginal(tx, ctx, SYNC, row, { name, folder, url: item.url, version: item.version, modifiedAt: item.modifiedAt, modifiedBy: item.by }, { newVersion: false })
  const stated = await storeSourceWords(tx, row.id, item.stateWords)
  const dated = await storeSourceDays(tx, row.id, item.validity)
  const owned = await storeSourceOwner(tx, row.id, item.owner)
  const labelled = await storeSourceLabels(tx, row.id, item.labels)
  if (labelled.noCopy && !row.isNotCopied) await enqueueLabelContents(tx)
  await noteListed(tx, row.id, item)
  // in another folder, or back again, it may have other readers
  if (changed && step.source.asksReaders) await readAgain(tx, row.id)
  return changed || stated || dated || owned || labelled.changed
}

/**
 * SRC-6.3: who may read the original there, asked after its bytes came: whoever closes a file and then writes in it what is
 * not for everyone has closed the copy too. Null: nobody is asked. A source that takes us no more, or asks for time, stops
 * the original, which comes later with its readers; one that only does not say who reads it leaves the copy closed.
 */
async function readersNow(step: Step, reader: SourceReader, externalId: string, item: ListedItem, orgId: string, d: SyncDeps, ctx: Pick<SyncJobContext, 'db' | 'log'>, signal: AbortSignal): Promise<ReadersFound | null> {
  if (!step.source.asksReaders || d.asksReaders?.(orgId) === false) return null
  const found = await whoReads(ctx.db, reader, { orgId, id: step.source.id }, [{ externalId, attachedTo: item.attachedTo ?? null }], signal)
  noteUnknownKinds(ctx.log, { orgId, id: step.source.id }, found)
  if (found.stopped && found.stopped.code !== 'unavailable') throw found.stopped
  return found
}

/** Stores them with the file. One of which they are not known keeps those it had, and is asked for again before anybody is shown it. */
async function storeReaders(tx: OrgTx, step: Step, file: FileAsked, found: ReadersFound | null, now: Date): Promise<void> {
  if (!step.source.asksReaders) return
  if (found?.files.has(file.externalId)) await storeFound(tx, step.source.id, [file], found, now)
  else await readAgain(tx, file.fileId)
}

/** What the listing said of the file, for the next one; not a change of the file. */
async function noteListed(tx: OrgTx, fileId: string, item: ListedItem): Promise<void> {
  await tx.named('knowledge.sync.listed')`update knowledge_files set source_listed = ${listedDigest(item)}::text where id = ${fileId} and org_id = ${tx.orgId}`
}

/** SRC-11: somebody changed meanwhile whether the source's originals are copied: this one is read again in the next turn. */
async function requireMode(tx: OrgTx, step: Step): Promise<void> {
  const [now] = await tx.named('knowledge.sync.mode')<{ originals: string }>`select originals from knowledge_sources where id = ${step.source.id} and org_id = ${tx.orgId}`
  if (now?.originals !== step.source.originals) throw new SyncError('internal')
}

/**
 * SRC-11: whether these bytes are the ones the current version was read from while its original stayed at the source. One
 * with hidden values is read anew instead: what is stored of a file has them hidden.
 */
const isOriginalOf = (row: PushedRow, now: ListedItem, sha256: string): boolean =>
  row.isAtSource && row.personalData !== 'hidden' && row.contentType === now.contentType && (row.sha256 === sha256 || (now.version !== null && row.sourceVersion === now.version))

/** What a version's bytes are, and where: in the store, or at the source (`originalRef`, SRC-11). */
type VersionBytes = { sizeBytes: number; sha256: string } & ({ objectId: string } | { objectId: null; originalRef: string })

/** A new file of the source, or the next version of `row`, whose bytes are there: it goes straight to its conversion. */
async function storeVersion(tx: OrgTx, ctx: KnowledgeContext, step: Step, row: PushedRow | null, externalId: string, item: ListedItem, object: VersionBytes): Promise<{ fileId: string; version: number }> {
  const { id: sourceId, projectId } = step.source
  const name = await freeName(tx, projectId, item.name, row)
  const folder = await ensureFolderPath(tx, ctx, SYNC, projectId, item.folders, { orNearest: true })
  const { fileId, version } = await nextVersion(tx, SYNC, projectId, name, 'file', row, null, folder, { sourceId, externalId, url: item.url })
  if (object.objectId) await tx.named('knowledge.sync.owner')`update objects set owner_ref = ${ownerRefOf(fileId)} where id = ${object.objectId} and org_id = ${tx.orgId}`
  await insertVersion(tx, SYNC, { fileId, version, ...object, contentType: item.contentType, uploadedBy: null, ask: false, sourceVersion: item.version, sourceModifiedAt: item.modifiedAt ? new Date(item.modifiedAt) : null, sourceModifiedBy: item.by ?? null })
  if (row) await followOriginal(tx, ctx, SYNC, row, { name, folder, url: item.url, version: item.version, modifiedAt: item.modifiedAt }, { newVersion: true })
  await storeSourceWords(tx, fileId, item.stateWords)
  await storeSourceDays(tx, fileId, item.validity)
  await storeSourceOwner(tx, fileId, item.owner)
  await storeSourceLabels(tx, fileId, item.labels)
  await noteListed(tx, fileId, item)
  await tx.named('knowledge.sync.processing')`update knowledge_files set status = 'processing', updated_at = now() where id = ${fileId} and org_id = ${tx.orgId}`
  await enqueueIngest(tx, { orgId: tx.orgId, fileId, version, synced: true, suffix: object.objectId ?? Bun.randomUUIDv7() })
  return { fileId, version }
}

interface Ended {
  state: 'done' | 'stopped'
  code: SyncErrorCode | null
  counts: Record<ItemState | 'listed', number>
}

/**
 * The end of a run that copied everything it could: withdrawals, or the question that comes before many of them; the
 * marker of the next run; and one entry in the activity.
 */
async function finish(step: Step, orgId: string, d: SyncDeps, ctx: SyncJobContext, why: ReadonlyMap<string, KnowledgeWithdrawalReason>): Promise<Ended> {
  return ctx.db.withOrg(
    orgId,
    async (tx) => {
      await lockKnowledge(tx)
      await holdSource(tx, step.source.id)
      await hold(tx, step)
      await tx.named('knowledge.sync.attach')`
        update knowledge_files f set attached_to = p.id
        from knowledge_sync_items i left join knowledge_files p on p.org_id = i.org_id and p.source_id = i.source_id and p.external_id = i.item->>'attachedTo' and p.external_id <> i.external_id and p.status <> 'deleted'
        where i.org_id = ${orgId} and i.source_id = ${step.source.id} and i.run_id = ${step.runId} and i.action = 'copy' and i.item ? 'attachedTo'
          and f.org_id = i.org_id and f.source_id = i.source_id and f.external_id = i.external_id and f.status <> 'deleted' and f.attached_to is distinct from p.id`
      const now = ctx.now()
      const { withdrawn, asked } = await withdrawGone(tx, { runId: step.runId, full: step.kind === 'full', sourceId: step.source.id, confirmed: step.confirmed }, why, now)
      await hold(tx, step, { withdrawn })
      // TRC-4, TRC-5: the columns with a file's days or its owner were chosen while it listed: the next run lists everything with them.
      // SRC-11: so it does when somebody wanted copies meanwhile
      await tx.named('knowledge.sync.marker')`
        update knowledge_sources s set change_marker = case when s.originals_at > r.started_at or exists (select 1 from knowledge_connections c where c.id = s.connection_id and c.org_id = s.org_id and greatest(c.valid_columns_at, c.owner_column_at) > r.started_at) then null else r.page_marker end, synced_at = ${now}, failed_runs = 0, last_full_run_at = case when r.kind = 'full' then ${now} else s.last_full_run_at end
        from knowledge_sync_runs r
        where s.id = ${step.source.id} and s.org_id = ${orgId} and r.id = ${step.runId} and r.org_id = s.org_id`
      const ended = asked ? ({ state: 'stopped', code: 'mass_withdrawal' } as const) : ({ state: 'done', code: null } as const)
      await endRun(tx, step, ended.state, ended.code, now)
      await gonesDue(tx, step.source.id)
      // SRC-13: somebody sent a thread while this run was open
      if (isChatKind(step.source.kind) && (await anyDue(tx, step.source.id))) await startSync(tx, step.source.id, { now })
      // KNW-6: a meeting came while this run was open
      if (isMeetingKind(step.source.kind) && (await anyMeetingDue(tx, step.source.id))) await startSync(tx, step.source.id, { now })
      if (step.source.originals === AT_SOURCE) await readAfterSync(tx, step.source.id, now)
      const [run] = await tx.named('knowledge.sync.counts')<Record<ItemState | 'listed', number>>`
        select listed, added, changed, updated, unchanged, withdrawn, left_out, failed from knowledge_sync_runs where id = ${step.runId} and org_id = ${orgId}`
      const counts = Object.fromEntries((['listed', ...ITEM_STATES] as const).map((name) => [name, Number(run![name])])) as Record<ItemState | 'listed', number>
      const { listed, unchanged, ...news } = counts
      // what was copied without its readers, or moved, is asked for now
      if (step.source.asksReaders && news.added + news.changed + news.updated > 0) await readSoon(tx, { sourceId: step.source.id })
      const tctx: KnowledgeContext = { audit: d.audit, config: d.config, ...(d.onActivityJob ? { onActivityJob: d.onActivityJob } : {}) }
      if (Object.values(news).some((n) => n > 0)) {
        await recordSource(tx, tctx, SYNC, 'specs.knowledge.source_synced', { id: step.source.id, projectId: step.source.projectId }, { project_id: step.source.projectId, kind: step.source.kind, run: step.kind, ...news })
      }
      if (asked) {
        await recordSource(tx, tctx, SYNC, 'specs.knowledge.source_withdrawal_asked', { id: step.source.id, projectId: step.source.projectId }, { project_id: step.source.projectId, files: asked.files, of: asked.of })
        if (asked.first && d.notifier) await tellWithdrawal(tx, d.notifier, step.source.id, step.runId)
      }
      return { ...ended, counts }
    },
    { name: 'knowledge.sync.finish', files: 'platform' },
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
        delete from knowledge_sync_items i where i.org_id = ${orgId} and i.source_id = ${step.source.id}
          and i.ctid = any(array(
            select o.ctid from knowledge_sync_items o join knowledge_sync_runs r on r.org_id = o.org_id and r.id = o.run_id
            where o.org_id = ${orgId} and o.source_id = ${step.source.id} and r.finished_at is not null
              and (o.state not in ('failed', 'left_out') or (${step.kind === 'full'} and o.run_id <> ${step.runId}))
            limit ${TIDY_BATCH}))
          and exists (select 1 from knowledge_sync_runs r where r.org_id = i.org_id and r.id = i.run_id and r.finished_at is not null)`,
      { name: 'knowledge.sync.tidy', files: 'platform' },
    )
    if ((removed.count ?? 0) < TIDY_BATCH) break
  }
  await db.withOrg(
    orgId,
    (tx) => tx.named('knowledge.sync.prune')`
      delete from knowledge_sync_runs r where r.org_id = ${orgId} and r.source_id = ${step.source.id} and r.finished_at is not null
        and r.id not in (select id from knowledge_sync_runs where org_id = ${orgId} and source_id = ${step.source.id} order by started_at desc, id desc limit ${SYNC_RUNS_KEPT})
        and not exists (select 1 from knowledge_sync_items i where i.org_id = r.org_id and i.run_id = r.id)`,
    { name: 'knowledge.sync.prune', files: 'platform' },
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
