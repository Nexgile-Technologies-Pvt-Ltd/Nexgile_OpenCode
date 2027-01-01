/**
 * JSY-2.1 (#1090): what the tickets of a copied project say, applied to the work items they are paired with. A ticket gets
 * into the copy in one of three ways (a run, a message of a webhook, a person who asks); from there on there is one way.
 *
 * - **A pair** is a work item that links a ticket of the copy by its web address, one item for a ticket: the first link of
 *   the item, and of two items the one with the lower number. It holds while the link does.
 * - **Once**: a pair remembers the digest of the ticket that was applied last, so it does not matter how often, by which
 *   way or in which order the news came: what is applied is the ticket as the copy has it now, and that only once.
 * - **One transaction a pair**, which holds the item's row: a person who changes the item waits a moment, and an item that
 *   cannot be changed for a reason nobody thought of holds up no other.
 * - **A ticket that Jira does not show any more** changes nothing: the pair says so, and the fields are the item's own again.
 * - **New tickets** become work items by the rule that a person turned on (arrivals.ts), before anything else is applied.
 *
 * Nothing here calls Jira. Kill switch `specs.tracker_sync`: while off nothing is applied; the fields stay read-only.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import { TRACKER_SENDING_LIMITS } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import type { Counter } from '../../observability/metrics.ts'
import { findOpenProject } from '../../specs/authz.ts'
import { hasTaskLine, readItem } from '../../specs/work-items/records.ts'
import { applyFromTicket, recordTicketChange, type WorkItemsContext } from '../../specs/work-items/service.ts'
import { TrackerError } from '../errors.ts'
import { onlyClosedOf, onlyOpenOf, stateOf } from '../mapping.ts'
import { mappingOf, mappingSavedAt } from '../mappings.ts'
import { isOfPlan } from '../levels/store.ts'
import { finishMade, isBeingMade } from '../send/making.ts'
import { sendSoon } from '../send/queue.ts'
import { productOf } from '../products.ts'
import { findTracker, holdTracker, isUuid, type TrackerRow } from '../store.ts'
import { becomes, makeItem, type Into } from './arrivals.ts'
import { whoLabeled } from './labeled.ts'
import { applySoon, TRACKER_APPLY_JOB } from './queue.ts'
import type { FromTicket, Meanings } from './rules.ts'
import { saidBy } from './said.ts'
import { addPairs, arrivals, dropUnlinked, duePairs, linksToPair, noteChange, pairGone, settlePair, syncOf, takePair, type Arrival, type DuePair, type SyncRow } from './store.ts'

export const TRACKER_SYNC_FLAG = 'specs.tracker_sync'
const APPLY_TURN_MS = 20_000
const PAIRS_AT_ONCE = 100

/** `changed`: the item was; `unchanged`: it has the ticket's values already; `gone`: Jira does not show the ticket any more; `made`: a new ticket became an item (JSY-2.2). */
export type PairResult = 'changed' | 'unchanged' | 'gone' | 'made' | 'failed'

export interface ApplyDeps {
  /** Both kill switches, `specs.trackers` and `specs.tracker_sync`, for the organisation. */
  enabled(orgId: string): boolean
  auditSink: AuditSink
  onActivityJob?: (subscriber: string) => void
  /** `tracker_changes_total{result}` */
  changes?: Counter
}

type ApplyContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now'>

const contextOf = (deps: Pick<ApplyDeps, 'auditSink' | 'onActivityJob'>, ctx: Pick<ApplyContext, 'log' | 'now'>): WorkItemsContext => ({ audit: deps.auditSink, now: () => ctx.now().getTime(), ...(deps.onActivityJob ? { onActivityJob: deps.onActivityJob } : {}), logger: ctx.log })

export interface Applied {
  results: Record<PairResult, number>
  /** The turn was over before everything was applied; a job goes on. */
  more: boolean
}

/** The project while its tickets count: its sync is on, it is connected, and its Specs project can be changed. */
async function keptInStep(tx: OrgTx, trackerId: string): Promise<{ tracker: TrackerRow; sync: SyncRow } | null> {
  const tracker = await findTracker(tx, trackerId)
  if (!tracker || tracker.state === 'disconnected') return null
  const sync = await syncOf(tx, trackerId)
  return sync.on && (await findOpenProject(tx, tracker.projectId)) ? { tracker, sync } : null
}

/** Takes the pairs apart whose link is gone, and makes those that are missing. */
export async function pairUp(tx: OrgTx, tracker: TrackerRow, now: Date): Promise<void> {
  await dropUnlinked(tx, tracker.id)
  await addPairs(tx, tracker, await linksToPair(tx, tracker), now)
}

/** Applies what is due of a project, until the turn is over. */
export async function applyTickets(deps: ApplyDeps, ctx: ApplyContext & { orgId: string }, trackerId: string, turnMs = APPLY_TURN_MS): Promise<Applied> {
  const applied: Applied = { results: { changed: 0, unchanged: 0, gone: 0, made: 0, failed: 0 }, more: false }
  const { orgId } = ctx
  if (!deps.enabled(orgId)) return applied
  const until = performance.now() + turnMs
  const prepared = await ctx.db.withOrg(
    orgId,
    async (tx) => {
      await holdTracker(tx, trackerId)
      const kept = await keptInStep(tx, trackerId)
      if (!kept) return null
      const { tracker, sync } = kept
      if ((await finishMade(tx, contextOf(deps, ctx), tracker)) > 0) await sendSoon(tx, trackerId)
      await pairUp(tx, tracker, ctx.now())
      const arrived = sync.newTickets.on && sync.newSince ? await arrivals(tx, trackerId, sync) : []
      // the mapping's counts read every ticket: only when there is something to apply
      if (arrived.length === 0 && (await duePairs(tx, trackerId, 1)).length === 0) return null
      const { mapping, savedAt } = await mappingOf(tx, tracker)
      const into = becomes(mapping)
      const means = mapping.statuses.map((s) => ({ means: s.to }))
      const says = { onlyOpen: onlyOpenOf(means) !== null, onlyClosed: productOf(tracker.kind).forms.noReasons === true && onlyClosedOf(means) !== null }
      return { stateIn: stateOf(mapping), savedAt: savedAt?.getTime() ?? null, says, arrived: arrived.flatMap((ticket) => (into(ticket) ? [{ ticket, into: into(ticket)! }] : [])) }
    },
    { name: 'trackers.pair_up' },
  )
  if (!prepared) return applied
  /** Pairs of this turn that are due still: one that failed, or whose project is not kept in step any more. */
  const passed = new Set<string>()
  let failure: string | undefined
  const over = () => ctx.signal.aborted || performance.now() >= until
  const failed = (err: unknown): 'failed' => {
    failure = `${err instanceof Error ? err.name : 'error'} ${sqlState(err) ?? ''}`.trim()
    return 'failed'
  }
  for (const [i, { ticket, into }] of prepared.arrived.entries()) {
    if (i >= TRACKER_SENDING_LIMITS.newAtOnce || over()) {
      applied.more = true
      break
    }
    let result: 'made' | 'failed' | 'full' | typeof OUTDATED | null
    try {
      result = await ctx.db.withOrg(orgId, (tx) => makeOne(tx, deps, ctx, trackerId, ticket, into, prepared.savedAt), { name: 'trackers.make_item' })
    } catch (err) {
      // the project has all the work items it can have: the ticket waits, and is tried again when there is room
      result = err instanceof ApiError && err.code === 'limit_reached' ? 'full' : failed(err)
    }
    if (result === 'full') {
      ctx.log.warn('New tickets make no work items: the project is full', { event: 'trackers.items_full', org_id: orgId, tracker_id: trackerId })
      break
    }
    if (result === OUTDATED) {
      applied.more = true
      break
    }
    if (result === null) continue
    applied.results[result]++
    deps.changes?.inc({ result })
  }
  rounds: for (;;) {
    const due = (await ctx.db.withOrg(orgId, (tx) => duePairs(tx, trackerId, PAIRS_AT_ONCE + passed.size), { name: 'trackers.pairs_due' })).filter((p) => !passed.has(p.id))
    if (due.length === 0) break
    for (const pair of due) {
      if (over()) {
        applied.more = true
        break rounds
      }
      let result: PairResult | typeof OUTDATED | null
      try {
        result = await ctx.db.withOrg(orgId, (tx) => applyOne(tx, deps, ctx, trackerId, pair, prepared), { name: 'trackers.apply' })
      } catch (err) {
        result = failed(err)
      }
      if (result === OUTDATED) {
        applied.more = true
        break rounds
      }
      if (result === null || result === 'failed') passed.add(pair.id)
      if (result === null) continue
      applied.results[result]++
      deps.changes?.inc({ result })
    }
  }
  const { results } = applied
  await ctx.db.withOrg(
    orgId,
    async (tx) => {
      if (results.changed + results.made > 0) await noteChange(tx, trackerId, ctx.now())
      if (applied.more) await applySoon(tx, trackerId)
      // a ticket that changed may have lost what is set here, and a new pair may never have had it (JSY-2.2)
      if (results.changed + results.unchanged + results.made > 0) await sendSoon(tx, trackerId)
    },
    { name: 'trackers.applied' },
  )
  if (results.failed > 0) ctx.log.warn('Tickets could not be applied to their work items', { event: 'trackers.apply_failed', tracker_id: trackerId, pairs: results.failed, error: failure })
  if (Object.values(results).some((n) => n > 0)) ctx.log.info('Tickets applied to their work items', { event: 'trackers.applied', org_id: orgId, tracker_id: trackerId, ...results, more: applied.more })
  return applied
}

/** A person kept another mapping since the turn began: what a status means is read anew, by the next turn (#2506). */
const OUTDATED = 'outdated'

async function makeOne(tx: OrgTx, deps: ApplyDeps, ctx: Pick<ApplyContext, 'log' | 'now'>, trackerId: string, ticket: Arrival, into: Into, savedAt: number | null): Promise<'made' | typeof OUTDATED | null> {
  // whoever keeps another mapping waits for this pair, and then has it looked at again
  await holdTracker(tx, trackerId)
  if ((await mappingSavedAt(tx, trackerId)) !== savedAt) return OUTDATED
  const kept = await keptInStep(tx, trackerId)
  if (!kept?.sync.newTickets.on || (await isBeingMade(tx, trackerId, ticket.externalId)) || (await isOfPlan(tx, trackerId, ticket.externalId))) return null
  return (await makeItem(tx, contextOf(deps, ctx), kept.tracker, kept.sync, ticket, into)) ? 'made' : null
}

/** Applies one ticket; null when another job did it meanwhile, or the pair is none any more. */
async function applyOne(tx: OrgTx, deps: ApplyDeps, ctx: Pick<ApplyContext, 'log' | 'now'>, trackerId: string, pair: DuePair, { stateIn, savedAt, says }: { stateIn: ReturnType<typeof stateOf>; savedAt: number | null; says: Pick<Meanings, 'onlyOpen' | 'onlyClosed'> }): Promise<PairResult | typeof OUTDATED | null> {
  const item = await readItem(tx, pair.itemId, { forUpdate: true })
  const ticket = await takePair(tx, pair.id)
  // what a person changed or stopped since the turn began counts
  const kept = ticket && (await keptInStep(tx, trackerId))
  if (!item || !ticket || !kept) return null
  if ((await mappingSavedAt(tx, trackerId)) !== savedAt) return OUTDATED
  const context = contextOf(deps, ctx)
  if (ticket.state === 'gone') {
    await pairGone(tx, pair.id)
    await recordTicketChange(tx, context, item, { there: false, problems: [] })
    return 'gone'
  }
  const { tracker, sync } = kept
  const settled = await saidBy(
    tx,
    tracker,
    ticket,
    stateIn({ statusId: ticket.statusId, status: ticket.status, category: ticket.category, resolution: ticket.facts.resolution ?? null }),
    {
      title: item.title,
      status: item.status,
      priority: item.priority,
      assigneeId: item.assigneeId,
      startDate: item.startDate,
      dueDate: item.dueDate,
      labels: item.labels.map((l) => l.name),
      purpose: item.purpose,
      phaseId: item.phaseId,
      hasTaskLine: hasTaskLine(item),
    },
    sync.owners,
    sync,
    says,
  )
  const { problems, known } = settled
  let change: FromTicket = settled.change
  for (;;) {
    const refused = await applyFromTicket(tx, context, item, change, ticket.key, (added) => whoLabeled(tx, pair.id, tracker.address, added, ticket.before.labels))
    if (refused === null) break
    // the rest of what the ticket says is applied all the same
    const field = refused === 'children_open' ? 'status' : 'labels'
    problems.push({ field, code: refused, value: null })
    const { [field]: _, ...rest } = change
    change = rest
    delete known[field]
  }
  const changed = Object.keys(change).length > 0
  await settlePair(tx, pair.id, { digest: ticket.digest, key: ticket.key, known, problems, changed }, ctx.now())
  // an open page of the item learns it, also when the item itself has the ticket's values already
  if (!changed && (ticket.before.state !== 'linked' || !Bun.deepEquals(ticket.before.problems, problems))) await recordTicketChange(tx, context, item, { there: true, problems: problems.map((p) => p.field) })
  return changed ? 'changed' : 'unchanged'
}

/** `trackers.apply`. It fails when a pair does, so that the queue tries again and says when it gives up. */
export function createApplyHandler(deps: ApplyDeps, options: { turnMs?: number } = {}) {
  return async function apply(payload: Record<string, unknown>, ctx: ApplyContext): Promise<Applied> {
    const { trackerId } = payload
    if (!ctx.orgId || !isUuid(trackerId)) throw new TypeError(`${TRACKER_APPLY_JOB}: payload needs trackerId`)
    const applied = await applyTickets(deps, { ...ctx, orgId: ctx.orgId }, trackerId, options.turnMs)
    if (applied.results.failed > 0 && !applied.more) throw new TrackerError('internal')
    return applied
  }
}
