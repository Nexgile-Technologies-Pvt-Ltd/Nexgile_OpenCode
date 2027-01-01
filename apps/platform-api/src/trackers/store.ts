/**
 * JSY-1.1 (#1087): the rows of the trackers: a tracker's project that is copied (`tracker_projects`), its runs
 * (`tracker_runs`) and its tickets (`tracker_items`). Nothing here calls a tracker.
 *
 * A run is written to by the one job that holds it: `takeStep` writes the job's name on the run, and every transaction of
 * the turn begins with `hold`, which throws `StepLost` when another job took it over or the run ended meanwhile. That is
 * also how pausing, disconnecting and removing stop a run at once: they end it, and its job cannot store anything more.
 */
import type { OrgTx } from '@nexgile/db'
import { TRACKER_LIMITS, TRACKER_SYNC_LIMITS, type Tracker, type TrackerConnectionKind, type TrackerDetail, type TrackerFieldRef, type TrackerRun } from '@nexgile/platform-client'
import { nextTurnAt } from '../knowledge/sync-rules.ts'
import type { ReadyMapping, TrackerProjectRef, TrackerShape } from './client.ts'
import { botsOf, commentCounts, forgetComments, noComments, readingOf, type CommentConfig } from './comments.ts'
import { enqueueRead } from './queue.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)
const RUNS_KEPT = 30
const RUNS_SHOWN = 10

export type StoredState = Tracker['state'] | 'removing'
export type RunPhase = TrackerRun['phase']
export type RunEnd = 'done' | 'failed' | 'stopped'
export interface TrackerConfig extends CommentConfig {
  /** Ids of own fields that are copied. */
  fields?: string[]
  /** The keys that the project had before the one of now, with the moment at which that was seen, oldest first: links to its tickets hold them. */
  formerKeys?: Array<{ key: string; until: string }>
}
/** A project that is called otherwise again and again: links with a key this old are found no more. */
const FORMER_KEYS = 20

/** The fields that a ready mapping needs: nobody has to pick them (JSY-4). */
export const readyFields = (ready: Pick<ReadyMapping, 'fields'> | undefined): TrackerFieldRef[] => (ready ? [ready.fields.acceptance, ready.fields.estimate].filter((f) => f !== null) : [])

/** The own fields that are copied, with their names: those of the ready mapping, then the ones that a person picked. */
export function copiedFieldsOf(row: Pick<TrackerRow, 'config' | 'shape'>): TrackerFieldRef[] {
  const byId = new Map((row.shape.fields ?? []).map((f) => [f.id, f]))
  return [...readyFields(row.shape.ready), ...(row.config.fields ?? []).map((id): TrackerFieldRef => byId.get(id) ?? { id, name: id, kind: 'other' })]
}

export interface TrackerRow {
  id: string
  projectId: string
  connectionId: string | null
  kind: TrackerConnectionKind
  address: string
  externalId: string
  key: string
  name: string
  state: StoredState
  config: TrackerConfig
  shape: Partial<TrackerShape>
  /** Every ticket was read with its comments. */
  commentsRead: boolean
  changedSince: Date | null
  checkedAt: Date | null
  seen: number | null
  readAt: Date | null
  nextReadAt: Date | null
  askedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

interface RunRow {
  id: string
  kind: 'full' | 'changes'
  state: string
  phase: RunPhase
  expected: number | null
  read: number
  added: number
  changed: number
  unchanged: number
  gone: number
  refused: number
  waitingCode: string | null
  nextStepAt: Date
  errorCode: string | null
  startedAt: Date
  finishedAt: Date | null
}

const iso = (at: Date | null) => at?.toISOString() ?? null

const runJson = (run: RunRow): TrackerRun => {
  const waiting = run.finishedAt === null && run.waitingCode !== null
  return {
    id: run.id,
    kind: run.kind,
    state: waiting ? 'waiting' : (run.state as TrackerRun['state']),
    phase: run.phase,
    expected: run.expected,
    read: run.read,
    added: run.added,
    changed: run.changed,
    unchanged: run.unchanged,
    gone: run.gone,
    refused: run.refused,
    waiting: waiting ? { reason: run.waitingCode!, until: run.nextStepAt.toISOString() } : null,
    errorCode: run.errorCode,
    startedAt: run.startedAt.toISOString(),
    finishedAt: iso(run.finishedAt),
  }
}

const summaryJson = (row: TrackerRow, counts: { here: number; gone: number }, run: RunRow | undefined): Tracker => ({
  id: row.id,
  projectId: row.projectId,
  kind: row.kind,
  connectionId: row.connectionId,
  externalId: row.externalId,
  key: row.key,
  name: row.name,
  address: row.address,
  state: row.state as Tracker['state'],
  tickets: counts.here,
  gone: counts.gone,
  seen: row.seen,
  lastReadAt: iso(row.readAt),
  nextReadAt: row.state === 'active' ? iso(row.nextReadAt) : null,
  run: run ? runJson(run) : null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})

// ── reading ──────────────────────────────────────────────────────────────────

/** The projects a Specs project copies; `trackerId` for one of them. One that is being removed is not there any more. */
async function trackerRows(tx: OrgTx, of: { projectId: string } | { trackerId: string }): Promise<TrackerRow[]> {
  const projectId = 'projectId' in of ? of.projectId : null
  const trackerId = 'trackerId' in of ? of.trackerId : null
  return tx.named('trackers.rows')<TrackerRow>`
    select id, project_id as "projectId", connection_id as "connectionId", kind, address, external_id as "externalId", key, name, state, config, shape,
      comments_read as "commentsRead", changed_since as "changedSince", checked_at as "checkedAt", seen, read_at as "readAt", next_read_at as "nextReadAt", asked_at as "askedAt",
      created_at as "createdAt", updated_at as "updatedAt"
    from tracker_projects
    where org_id = ${tx.orgId} and (${projectId}::uuid is null or project_id = ${projectId}::uuid) and (${trackerId}::uuid is null or id = ${trackerId}::uuid) and state <> 'removing'
    order by lower(name), id`
}

export async function findTracker(tx: OrgTx, trackerId: string): Promise<TrackerRow | null> {
  return isUuid(trackerId) ? ((await trackerRows(tx, { trackerId }))[0] ?? null) : null
}

export const trackersOf = (tx: OrgTx, projectId: string): Promise<TrackerRow[]> => trackerRows(tx, { projectId })

/** The Specs project a tracker belongs to, for the rights on it. */
export async function projectOfTracker(tx: OrgTx, trackerId: string): Promise<string | null> {
  return (await findTracker(tx, trackerId))?.projectId ?? null
}

/**
 * For a person's change: the project stays as it is until the transaction ends; null when there is none. `beside`: so do the others of
 * the same tracker, whose tickets such a change looks at again.
 *
 * **Who changes two of these takes them in this order**, or two changes wait for each other until PostgreSQL ends one of them: the
 * connection, the project, the work items by their ids, `tracker_sync`, the pairs (`tracker_links`), the runs and the tickets.
 */
export async function lockTracker(tx: OrgTx, trackerId: string, opts: { beside?: boolean } = {}): Promise<TrackerRow | null> {
  if (!isUuid(trackerId)) return null
  const which = opts.beside ? tx.fragment`p.address = (select address from tracker_projects where org_id = ${tx.orgId} and id = ${trackerId})` : tx.fragment`p.id = ${trackerId}`
  await tx.named('trackers.lock_connection')`
    select 1 from knowledge_connections where org_id = ${tx.orgId} and id in (select p.connection_id from tracker_projects p where p.org_id = ${tx.orgId} and ${which}) order by id for no key update`
  await tx.named('trackers.lock')`select 1 from tracker_projects p where p.org_id = ${tx.orgId} and ${which} order by p.id for no key update`
  return findTracker(tx, trackerId)
}

/** For a job that stores what it read or sent: a person who changes the project's settings waits until it is stored, and the other way round. */
export async function holdTracker(tx: OrgTx, trackerId: string): Promise<void> {
  await tx.named('trackers.hold_project')`select 1 from tracker_projects where id = ${trackerId} and org_id = ${tx.orgId} for no key update`
}

async function countsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, { here: number; gone: number }>> {
  const rows = await tx.named('trackers.counts')<{ id: string; here: number; gone: number }>`
    select tracker_id as id, count(*) filter (where state = 'here')::int as here, count(*) filter (where state = 'gone')::int as gone
    from tracker_items where org_id = ${tx.orgId} and tracker_id = any(${`{${ids.join(',')}}`}::uuid[]) group by tracker_id`
  return new Map(rows.map((r) => [r.id, { here: r.here, gone: r.gone }]))
}

/** The last `each` runs of these projects, newest first. */
async function runsOf(tx: OrgTx, ids: readonly string[], each: number): Promise<Map<string, RunRow[]>> {
  const rows = await tx.named('trackers.runs')<RunRow & { trackerId: string }>`
    select r.* from unnest(${`{${ids.join(',')}}`}::uuid[]) as t (id) cross join lateral (
      select id, tracker_id as "trackerId", kind, state, phase, expected, read, added, changed, unchanged, gone, refused, waiting_code as "waitingCode",
        next_step_at as "nextStepAt", error_code as "errorCode", started_at as "startedAt", finished_at as "finishedAt"
      from tracker_runs where org_id = ${tx.orgId} and tracker_id = t.id order by started_at desc, id desc limit ${each}
    ) r`
  return Map.groupBy(rows, (r) => r.trackerId)
}

export async function listTrackers(tx: OrgTx, projectId: string): Promise<Tracker[]> {
  const rows = await trackerRows(tx, { projectId })
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const [counts, runs] = [await countsOf(tx, ids), await runsOf(tx, ids, 1)]
  return rows.map((row) => summaryJson(row, counts.get(row.id) ?? { here: 0, gone: 0 }, runs.get(row.id)?.[0]))
}

/** `comments`: whether they are read at all (`TRACKER_COMMENTS_FLAG`). */
export async function trackerDetail(tx: OrgTx, row: TrackerRow, comments: boolean): Promise<TrackerDetail> {
  const runs = (await runsOf(tx, [row.id], RUNS_SHOWN)).get(row.id) ?? []
  const used = await tx.named('trackers.used')<{ typeId: string | null; statusId: string | null; tickets: number }>`
    select type_id as "typeId", status_id as "statusId", count(*)::int as tickets from tracker_items
    where org_id = ${tx.orgId} and tracker_id = ${row.id} and state = 'here' group by grouping sets ((type_id), (status_id))`
  const count = (of: 'typeId' | 'statusId', id: string) => used.find((u) => u[of] === id)?.tickets ?? 0
  return {
    ...summaryJson(row, (await countsOf(tx, [row.id])).get(row.id) ?? { here: 0, gone: 0 }, runs[0]),
    fields: copiedFieldsOf({ config: row.config, shape: { ...row.shape, ready: undefined } }),
    types: (row.shape.types ?? []).map((t) => ({ ...t, tickets: count('typeId', t.id) })),
    statuses: (row.shape.statuses ?? []).map((s) => ({ ...s, tickets: count('statusId', s.id) })),
    ownFields: row.shape.fields ?? [],
    comments: { enabled: comments, read: readingOf(row.config), bots: [...botsOf(row.config)], ...(comments ? await commentCounts(tx, row.id) : noComments()) },
    runs: runs.map(runJson),
  }
}

// ── changing a project ───────────────────────────────────────────────────────

export async function insertTracker(tx: OrgTx, row: { id: string; projectId: string; connectionId: string; kind: TrackerConnectionKind; address: string; project: TrackerProjectRef; createdBy: string; now: Date }): Promise<void> {
  await tx.named('trackers.insert')`
    insert into tracker_projects (id, org_id, project_id, connection_id, kind, address, external_id, key, name, created_by, created_at, updated_at)
    values (${row.id}, ${tx.orgId}, ${row.projectId}, ${row.connectionId}, ${row.kind}, ${row.address}, ${row.project.externalId}, ${row.project.key}, ${row.project.name}, ${row.createdBy}, ${row.now}, ${row.now})`
}

/** The project's row in this Specs project, whatever connection it was read through. */
export async function sameTracker(tx: OrgTx, projectId: string, address: string, externalId: string): Promise<{ id: string; state: StoredState } | null> {
  const [row] = await tx.named('trackers.same')<{ id: string; state: StoredState }>`
    select id, state from tracker_projects where org_id = ${tx.orgId} and project_id = ${projectId} and address = ${address} and external_id = ${externalId} and state <> 'removing' for no key update`
  return row ?? null
}

export async function setState(tx: OrgTx, trackerId: string, state: StoredState, now: Date, connectionId?: string | null): Promise<void> {
  await tx.named('trackers.state')`
    update tracker_projects set state = ${state}, updated_at = ${now}, next_read_at = null,
      connection_id = case when ${connectionId === undefined} then connection_id else ${connectionId ?? null}::uuid end
    where id = ${trackerId} and org_id = ${tx.orgId}`
}

/** Another choice of own fields or of comments: every ticket is read again. */
export async function setConfig(tx: OrgTx, trackerId: string, change: Partial<TrackerConfig>, now: Date): Promise<void> {
  await tx.named('trackers.config')`update tracker_projects set config = config || ${JSON.stringify(change)}::text::jsonb where id = ${trackerId} and org_id = ${tx.orgId}`
  await readAllAgain(tx, trackerId, now)
}

/** JSY-3: a ticket was stored without its comments, so the next run reads every ticket. */
export async function commentsMissed(tx: OrgTx, trackerId: string): Promise<void> {
  await tx.named('trackers.comments_missed')`update tracker_projects set comments_read = false where id = ${trackerId} and org_id = ${tx.orgId} and comments_read`
}

/** The next run reads every ticket, from the first one. */
export async function readAllAgain(tx: OrgTx, trackerId: string, now: Date): Promise<void> {
  await tx.named('trackers.all_again')`update tracker_projects set changed_since = null, updated_at = ${now} where id = ${trackerId} and org_id = ${tx.orgId}`
  await tx.named('trackers.forget_bookmark')`update tracker_runs set after_id = null, page_token = null where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
}

export async function setAsked(tx: OrgTx, trackerId: string, now: Date): Promise<void> {
  await tx.named('trackers.asked')`update tracker_projects set asked_at = ${now} where id = ${trackerId} and org_id = ${tx.orgId}`
}

/** The next reading that nobody asked for: each project has a minute of its own. One that is kept in step (JSY-2.1) is read more often. */
export async function setNextRead(tx: OrgTx, trackerId: string, now: Date): Promise<void> {
  await tx.named('trackers.next')`
    update tracker_projects set next_read_at = case when exists (select 1 from tracker_sync where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'on')
      then ${nextTurnAt(trackerId, TRACKER_SYNC_LIMITS.everyMinutes, now)}::timestamptz else ${nextTurnAt(trackerId, TRACKER_LIMITS.everyMinutes, now)}::timestamptz end
    where id = ${trackerId} and org_id = ${tx.orgId}`
}

// ── runs ─────────────────────────────────────────────────────────────────────

export interface StartedRun {
  id: string
  kind: 'full' | 'changes'
}

/** Tickets that changed this long before the last good run began are asked for again: two clocks, and Jira's own delay. */
const OVERLAP_MS = 60 * 60_000
/** How often a run also looks for tickets that are gone, when nobody asked for it; more often while work items are kept in step (JSY-2.1), for Jira tells nobody that a ticket went to another project. */
const CHECK_EVERY_HOURS = { read: 24, inStep: 1 }

/** With comments every ticket is read once in so many days: Jira does not say that a comment was deleted. */
const COMMENTS_AGAIN_DAYS = 7

/**
 * Starts a run of an active project in the caller's transaction; null when one is open. The first run reads every ticket,
 * a later one what changed since, unless the comments of the others are missing (`comments`: they are read). A run that reads everything and did not come to its end is gone on with at its bookmark,
 * with its counts: what it stored is not asked for again.
 */
export async function startRun(tx: OrgTx, trackerId: string, opts: { now: Date; comments: boolean; askedBy?: string | null }): Promise<StartedRun | null> {
  const id = Bun.randomUUIDv7()
  const [run] = await tx.named('trackers.start')<StartedRun>`
    with p as (
      select t.*, coalesce(t.changed_since is null or (wants.comments and (not t.comments_read or t.full_at < ${opts.now}::timestamptz - make_interval(days => ${COMMENTS_AGAIN_DAYS}::int))), true) as whole, wants.comments
      from tracker_projects t cross join lateral (select ${opts.comments}::boolean and coalesce(t.config ->> 'readComments', 'open') <> 'none' as comments) wants
      where t.id = ${trackerId} and t.org_id = ${tx.orgId}
    )
    insert into tracker_runs (id, org_id, tracker_id, kind, since, after_id, checks, comments, read, added, changed, unchanged, refused, next_step_at, asked_by, began_at, started_at)
    select ${id}, p.org_id, p.id, case when p.whole then 'full' else 'changes' end, case when not p.whole then p.changed_since - ${OVERLAP_MS} * interval '1 millisecond' end,
      before.after_id, p.whole or ${opts.askedBy != null} or p.checked_at is null
        or p.checked_at < ${opts.now}::timestamptz - make_interval(hours => case when sync.state = 'on' then ${CHECK_EVERY_HOURS.inStep}::int else ${CHECK_EVERY_HOURS.read}::int end),
      p.comments, coalesce(before.read, 0), coalesce(before.added, 0), coalesce(before.changed, 0), coalesce(before.unchanged, 0), coalesce(before.refused, 0),
      ${opts.now}, ${opts.askedBy ?? null}::uuid, coalesce(before.began_at, ${opts.now}), ${opts.now}
    from p left join tracker_sync sync on sync.org_id = p.org_id and sync.tracker_id = p.id left join lateral (
      select r.* from (select * from tracker_runs where org_id = p.org_id and tracker_id = p.id order by started_at desc, id desc limit 1) r
      where p.whole and r.kind = 'full' and r.state <> 'done' and r.finished_at is not null and r.after_id is not null and (r.comments or not p.comments)
    ) before on true
    where p.state = 'active'
    on conflict (org_id, tracker_id) where finished_at is null do nothing
    returning id, kind`
  if (!run) return null
  await enqueueRead(tx, { runId: id, step: 1 })
  return run
}

/** Ends the open runs of these projects now; the job of such a run stores nothing more. */
export async function stopRuns(tx: OrgTx, trackerIds: readonly string[], now: Date): Promise<void> {
  if (trackerIds.length === 0) return
  await tx.named('trackers.stop')`
    update tracker_runs set state = 'stopped', error_code = 'stopped', finished_at = ${now}, waiting_code = null, holder = null
    where org_id = ${tx.orgId} and tracker_id = any(${`{${trackerIds.join(',')}}`}::uuid[]) and finished_at is null`
}

/** Another job has the run, or it ended: this job must not write any more. */
export class StepLost extends Error {}

export interface Step {
  runId: string
  step: number
  holder: string
  kind: 'full' | 'changes'
  phase: RunPhase
  since: Date | null
  after: string | null
  pageToken: string | null
  checks: boolean
  /** JSY-3: it reads the comments of the tickets. */
  comments: boolean
  expected: number | null
  read: number
  failures: number
  beganAt: Date
  tracker: TrackerRow
  /** Another run through the same connection was told to wait until then. */
  heldUntil: Date | null
}

/** Makes this job the run's holder; null when the step is not the run's next one (it was done, or the run ended). */
export async function takeStep(tx: OrgTx, runId: string, step: number, holder: string, now: Date, comments: boolean): Promise<Step | null> {
  const [run] = await tx.named('trackers.take')<Omit<Step, 'runId' | 'step' | 'holder' | 'tracker' | 'heldUntil'> & { trackerId: string }>`
    update tracker_runs set holder = ${holder}, next_step_at = ${now}, comments = comments and ${comments}
    where id = ${runId} and org_id = ${tx.orgId} and step = ${step} and finished_at is null
    returning tracker_id as "trackerId", kind, phase, since, after_id::text as after, page_token as "pageToken", checks, comments, expected, read, failures, began_at as "beganAt"`
  if (!run) return null
  const tracker = await findTracker(tx, run.trackerId)
  if (!tracker) return null
  const { trackerId: _, ...rest } = run
  return { runId, step, holder, ...rest, tracker, heldUntil: await heldUntil(tx, tracker, now, runId) }
}

/** Until when the connection of the tracker gets no request: a run through it, other than `runId`, was told to wait. */
export async function heldUntil(tx: OrgTx, tracker: Pick<TrackerRow, 'connectionId'>, now: Date, runId: string | null): Promise<Date | null> {
  const [held] = await tx.named('trackers.held')<{ until: Date | null }>`
    select max(r.next_step_at) as until from tracker_projects p join tracker_runs r on r.org_id = p.org_id and r.tracker_id = p.id
    where p.org_id = ${tx.orgId} and p.connection_id = ${tracker.connectionId} and r.id is distinct from ${runId}::uuid and r.finished_at is null and r.waiting_code = 'too_many_requests' and r.next_step_at > ${now}`
  return held?.until ?? null
}

export type RunCounts = Partial<Record<'read' | 'added' | 'changed' | 'unchanged' | 'gone' | 'refused' | 'counted', number>>

/** Adds to the run's counts, and fails the transaction when another job holds the run. */
export async function hold(tx: OrgTx, step: Step, counts: RunCounts = {}): Promise<void> {
  const n = (name: keyof RunCounts) => counts[name] ?? 0
  const rows = await tx.named('trackers.hold')`
    update tracker_runs set read = read + ${n('read')}, added = added + ${n('added')}, changed = changed + ${n('changed')}, unchanged = unchanged + ${n('unchanged')},
      gone = gone + ${n('gone')}, refused = refused + ${n('refused')}, counted = counted + ${n('counted')}
    where id = ${step.runId} and org_id = ${tx.orgId} and step = ${step.step} and holder = ${step.holder} and finished_at is null returning id`
  if (rows.length === 0) throw new StepLost()
}

/** Where the run is; the tracker answered, so nothing failed in a row any more. */
export async function moveTo(tx: OrgTx, step: Step, to: { phase: RunPhase; after: string | null; pageToken?: string | null }): Promise<void> {
  await tx.named('trackers.move')`
    update tracker_runs set phase = ${to.phase}, after_id = ${to.after}::bigint, page_token = ${to.pageToken ?? null}, failures = 0, waiting_code = null where id = ${step.runId} and org_id = ${tx.orgId}`
}

/** The run's next step, queued in the transaction that ends this one. */
export async function goOn(tx: OrgTx, step: Step, now: Date, wait?: { code: string; until: Date; failed: boolean }): Promise<void> {
  await hold(tx, step)
  await tx.named('trackers.go_on')`
    update tracker_runs set step = step + 1, holder = null, next_step_at = ${wait?.until ?? now}, waiting_code = ${wait?.code ?? null}, failures = failures + ${wait?.failed ? 1 : 0}
    where id = ${step.runId} and org_id = ${tx.orgId}`
  await enqueueRead(tx, { runId: step.runId, step: step.step + 1, runAt: wait?.until })
}

/**
 * What the tracker says of the project itself: its names, and how many tickets it has. One with another key has tickets with other
 * keys, and no tracker counts that as a change of each: this run then reads them all.
 */
export async function storeShape(tx: OrgTx, step: Step, found: { project: TrackerProjectRef; shape: TrackerShape; expected: number | null }, now: Date): Promise<void> {
  await tx.named('trackers.shape')`
    update tracker_projects set key = ${found.project.key}, name = ${found.project.name}, shape = ${JSON.stringify(found.shape)}::text::jsonb,
      updated_at = case when key = ${found.project.key} and name = ${found.project.name} then updated_at else ${now} end
    where id = ${step.tracker.id} and org_id = ${tx.orgId}`
  await tx.named('trackers.expected')`update tracker_runs set expected = ${found.expected} where id = ${step.runId} and org_id = ${tx.orgId}`
  const { tracker } = step
  if (found.project.key === tracker.key) return
  const formerKeys = [...(tracker.config.formerKeys ?? []).filter((f) => f.key !== tracker.key && f.key !== found.project.key), { key: tracker.key, until: now.toISOString() }].slice(-FORMER_KEYS)
  await tx.named('trackers.renamed')`update tracker_projects set config = config || ${JSON.stringify({ formerKeys })}::text::jsonb, changed_since = null where id = ${tracker.id} and org_id = ${tx.orgId}`
  await tx.named('trackers.reads_all')`update tracker_runs set kind = 'full', since = null, checks = true where id = ${step.runId} and org_id = ${tx.orgId}`
  tracker.config = { ...tracker.config, formerKeys }
  Object.assign(step, { kind: 'full', since: null, checks: true, after: null })
}

/** `checked`: the run ended with a look for missing tickets, so what it counted is what the account sees. */
export async function endRun(tx: OrgTx, step: Step, end: { state: RunEnd; code: string | null; checked?: boolean }, now: Date): Promise<void> {
  await hold(tx, step)
  // The next run goes on behind the bookmark; one that ended while it looked for missing tickets has read them all
  await tx.named('trackers.end')`
    update tracker_runs set state = ${end.state}, error_code = ${end.code}, finished_at = ${now}, waiting_code = null, holder = null, page_token = null,
      after_id = case when phase = 'checking' then (select max(external_id) from tracker_items where org_id = ${tx.orgId} and tracker_id = ${step.tracker.id}) else after_id end
    where id = ${step.runId} and org_id = ${tx.orgId}`
  if (end.state === 'done') {
    const checked = end.checked ?? false
    await tx.named('trackers.read_at')`
      update tracker_projects p set read_at = ${now}, changed_since = ${step.beganAt}, comments_read = r.comments and (p.comments_read or ${step.kind === 'full'}), full_at = case when ${step.kind === 'full'} then ${now} else full_at end,
        checked_at = case when ${checked} then ${now} else checked_at end, seen = case when ${checked} then r.counted else coalesce(r.expected, p.seen) end
      from tracker_runs r where r.id = ${step.runId} and r.org_id = p.org_id and p.id = ${step.tracker.id} and p.org_id = ${tx.orgId}`
  }
  await tx.named('trackers.prune')`
    delete from tracker_runs where org_id = ${tx.orgId} and tracker_id = ${step.tracker.id} and finished_at is not null
      and id not in (select id from tracker_runs where org_id = ${tx.orgId} and tracker_id = ${step.tracker.id} order by started_at desc, id desc limit ${RUNS_KEPT})`
}

/** Ends a run whose job is gone for good; false when it went on meanwhile. */
export async function endLost(tx: OrgTx, runId: string, before: Date, now: Date): Promise<boolean> {
  const rows = await tx.named('trackers.lost_one')`
    update tracker_runs set state = 'failed', error_code = 'lost', finished_at = ${now}, waiting_code = null, holder = null, page_token = null
    where id = ${runId} and org_id = ${tx.orgId} and finished_at is null and next_step_at < ${before} returning id`
  return rows.length > 0
}
