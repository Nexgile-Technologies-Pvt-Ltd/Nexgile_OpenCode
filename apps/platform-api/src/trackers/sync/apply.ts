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
 *
 * Nothing here calls Jira. Kill switch `specs.tracker_sync`: while off nothing is applied; the fields stay read-only.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { JobContext } from '../../jobs/registry.ts'
import type { Counter } from '../../observability/metrics.ts'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import { hasTaskLine, readItem } from '../../specs/work-items/records.ts'
import { applyFromTicket, recordTicketChange, type WorkItemsContext } from '../../specs/work-items/service.ts'
import { ticketAddress } from '../client.ts'
import { TrackerError } from '../errors.ts'
import { ticketKeyOf } from '../groups.ts'
import { stateOf } from '../mapping.ts'
import { mappingOf } from '../mappings.ts'
import { findTracker, isUuid, type TrackerRow } from '../store.ts'
import { applySoon, TRACKER_APPLY_JOB } from './queue.ts'
import { settle, setsOf, type FromTicket } from './rules.ts'
import { addPairs, dropUnlinked, duePairs, linksWithoutPair, meaningOfPriority, noteChange, pairGone, personOf, settlePair, syncOf, takePair, type DuePair, type SyncRow } from './store.ts'

export const TRACKER_SYNC_FLAG = 'specs.tracker_sync'
const APPLY_TURN_MS = 20_000
const PAIRS_AT_ONCE = 100

/** `changed`: the item was; `unchanged`: it has the ticket's values already; `gone`: Jira does not show the ticket any more. */
export type PairResult = 'changed' | 'unchanged' | 'gone' | 'failed'

export interface ApplyDeps {
  /** Both kill switches, `specs.trackers` and `specs.tracker_sync`, for the organisation. */
  enabled(orgId: string): boolean
  auditSink: AuditSink
  onActivityJob?: (subscriber: string) => void
  /** `tracker_changes_total{result}` */
  changes?: Counter
}

type ApplyContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now'>

export interface Applied {
  results: Record<PairResult, number>
  /** The turn was over before everything was applied; a job goes on. */
  more: boolean
}

/** The project while its tickets count: its sync is on, it is connected, and its Specs project is not archived. */
async function keptInStep(tx: OrgTx, trackerId: string): Promise<{ tracker: TrackerRow; sync: SyncRow } | null> {
  const tracker = await findTracker(tx, trackerId)
  if (!tracker || tracker.state === 'disconnected') return null
  const sync = await syncOf(tx, trackerId)
  return sync.on && (await findLiveProject(tx, tracker.projectId)) ? { tracker, sync } : null
}

/** Takes the pairs apart whose link is gone, and makes those that are missing. */
export async function pairUp(tx: OrgTx, tracker: TrackerRow, now: Date): Promise<void> {
  await dropUnlinked(tx, tracker.id)
  const links = (await linksWithoutPair(tx, tracker, ticketAddress(tracker.address, ''))).flatMap(({ id, itemId, url }) => {
    const key = ticketKeyOf(tracker.address, url)
    return key ? [{ id, itemId, key }] : []
  })
  await addPairs(tx, tracker, links, now)
}

/** Applies what is due of a project, until the turn is over. */
export async function applyTickets(deps: ApplyDeps, ctx: ApplyContext & { orgId: string }, trackerId: string, turnMs = APPLY_TURN_MS): Promise<Applied> {
  const applied: Applied = { results: { changed: 0, unchanged: 0, gone: 0, failed: 0 }, more: false }
  const { orgId } = ctx
  if (!deps.enabled(orgId)) return applied
  const until = performance.now() + turnMs
  const prepared = await ctx.db.withOrg(
    orgId,
    async (tx) => {
      const kept = await keptInStep(tx, trackerId)
      if (!kept) return null
      await pairUp(tx, kept.tracker, ctx.now())
      // the mapping's counts read every ticket: only when there is something to apply
      const due = (await duePairs(tx, trackerId, 1)).length > 0
      return due ? { stateIn: stateOf((await mappingOf(tx, kept.tracker)).mapping) } : null
    },
    { name: 'trackers.pair_up' },
  )
  if (!prepared) return applied
  /** Pairs of this turn that are due still: one that failed, or whose project is not kept in step any more. */
  const passed = new Set<string>()
  let failure: string | undefined
  rounds: for (;;) {
    const due = (await ctx.db.withOrg(orgId, (tx) => duePairs(tx, trackerId, PAIRS_AT_ONCE + passed.size), { name: 'trackers.pairs_due' })).filter((p) => !passed.has(p.id))
    if (due.length === 0) break
    for (const pair of due) {
      if (ctx.signal.aborted || performance.now() >= until) {
        applied.more = true
        break rounds
      }
      let result: PairResult | null
      try {
        result = await ctx.db.withOrg(orgId, (tx) => applyOne(tx, deps, ctx, trackerId, pair, prepared.stateIn), { name: 'trackers.apply' })
      } catch (err) {
        failure = `${err instanceof Error ? err.name : 'error'} ${sqlState(err) ?? ''}`.trim()
        result = 'failed'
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
      if (results.changed > 0) await noteChange(tx, trackerId, ctx.now())
      if (applied.more) await applySoon(tx, trackerId)
    },
    { name: 'trackers.applied' },
  )
  if (results.failed > 0) ctx.log.warn('Tickets could not be applied to their work items', { event: 'trackers.apply_failed', tracker_id: trackerId, pairs: results.failed, error: failure })
  if (Object.values(results).some((n) => n > 0)) ctx.log.info('Tickets applied to their work items', { event: 'trackers.applied', org_id: orgId, tracker_id: trackerId, ...results, more: applied.more })
  return applied
}

/** Applies one ticket; null when another job did it meanwhile, or the pair is none any more. */
async function applyOne(tx: OrgTx, deps: ApplyDeps, ctx: Pick<ApplyContext, 'log' | 'now'>, trackerId: string, pair: DuePair, stateIn: ReturnType<typeof stateOf>): Promise<PairResult | null> {
  const item = await readItem(tx, pair.itemId, { forUpdate: true })
  const ticket = await takePair(tx, pair.id)
  // what a person changed or stopped since the turn began counts
  const kept = ticket && (await keptInStep(tx, trackerId))
  if (!item || !ticket || !kept) return null
  const context: WorkItemsContext = { audit: deps.auditSink, now: () => ctx.now().getTime(), ...(deps.onActivityJob ? { onActivityJob: deps.onActivityJob } : {}), logger: ctx.log }
  if (ticket.state === 'gone') {
    await pairGone(tx, pair.id)
    await recordTicketChange(tx, context, item, { there: false, problems: [] })
    return 'gone'
  }
  const { tracker, sync } = kept
  const sets = new Set(setsOf(sync.owners))
  const { facts } = ticket
  const who = sets.has('assignee') && facts.assigneeId ? await memberOf(tx, tracker, facts.assigneeId, item.projectId) : null
  const phaseId = sets.has('phase') && facts.sprint ? await phaseNamed(tx, item.projectId, facts.sprint) : null
  const settled = settle(
    sync.owners,
    {
      key: ticket.key,
      title: ticket.title,
      status: stateIn({ statusId: ticket.statusId, status: ticket.status, category: ticket.category, resolution: facts.resolution ?? null }),
      statusName: ticket.status,
      priority: facts.priority ?? null,
      assignee: facts.assignee ? { accountId: facts.assigneeId ?? null, name: facts.assignee } : null,
      dueDate: ticket.dueOn,
      labels: facts.labels ?? [],
      body: ticket.body,
      leftOut: ticket.leftOut !== null,
      sprint: facts.sprint ?? null,
    },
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
    { priority: meaningOfPriority(sync.priorities), person: () => who, phase: () => phaseId },
  )
  const { problems, known } = settled
  let change: FromTicket = settled.change
  for (;;) {
    const refused = await applyFromTicket(tx, context, item, change, ticket.key)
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

/** Who an account is, by what a person said; `no_access` for one who may not edit the project's work items. */
async function memberOf(tx: OrgTx, tracker: Pick<TrackerRow, 'address'>, accountId: string, projectId: string): Promise<{ userId: string } | 'no_access' | null> {
  const userId = await personOf(tx, tracker.address, accountId)
  if (!userId) return null
  const project = await findLiveProject(tx, projectId)
  return project && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('workItem.write') ? { userId } : 'no_access'
}

async function phaseNamed(tx: OrgTx, projectId: string, sprint: string): Promise<string | null> {
  const [phase] = await tx.named('trackers.pairs.phase')<{ id: string }>`select id from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and lower(name) = lower(${sprint}) order by id limit 1`
  return phase?.id ?? null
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
