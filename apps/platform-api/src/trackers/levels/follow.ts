/**
 * The tickets of a spec and of its requirements stay as the spec says (`trackers.levels_follow`): the title, the text and,
 * where work items set the status of their tickets, the status by their tasks. The tickets of the work items themselves are
 * the sender's (send/send.ts), whose rules hold here too: what the ticket has already is not sent, a value that somebody
 * changed there is put right with a comment, and what the tracker refuses is kept with its words until something changes.
 *
 * - **What is due** is found by comparing (`startDueLevels`, every minute): the spec, one of its documents or work items
 *   changed since the last look, or a ticket is another than when it was compared last.
 * - **Title and text are always the spec's**, whoever sets those of the work items: nobody could bring a change that was
 *   made in the ticket back into the document.
 * - **A requirement that is not in the document any more** leaves its ticket as it is.
 */
import type { WorkItemTicketField } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { JobContext } from '../../jobs/registry.ts'
import { openConnection } from '../../knowledge/connections/service.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { readOnlyRow } from '../../specs/authz.ts'
import { clientOf as productClient, READ_NOW } from '../products.ts'
import { connectionProblem, PASSES, waitUntil } from '../read.ts'
import { meantBy, ticketNow } from '../send/compare.ts'
import { deliver, type Delivered } from '../send/deliver.ts'
import { knownAfter, planFor, titleThere, type ItemNow, type Plan } from '../send/rules.ts'
import { openWriter, readAgain, type SendOptions } from '../send/send.ts'
import { findTracker, heldUntil, isUuid } from '../store.ts'
import { syncOf } from '../sync/store.ts'
import { planAddress, takesTickets, type LevelsContext, type LevelsDeps } from './make.ts'
import { enqueueFollow, enqueueLevels, TRACKER_LEVELS_FOLLOW_JOB } from './queue.ts'
import { statusOf } from './rules.ts'
import { endRun, keepRun, levelsOf, noteSending, planPairs, settlePlanTicket, takeRun, type PlanPair, type SpecLevels } from './store.ts'

const TURN_MS = 20_000
/** Changes are committed a moment after the time they carry. */
const LOOK_BACK_MS = 30_000
/** After a problem that only a person can mend. */
const CLOSED_WAIT_MS = 15 * 60_000
const DUE_BATCH = 200

interface Wanted {
  pair: PlanPair
  /** The requirement that it is now, with its title. */
  of: { storyId: string; title: string }
  plan: Plan
}

/** What the spec makes of one of its tickets; null: its requirement is not in the document any more. */
export function wantedOf(pair: PlanPair, here: SpecLevels, ticketStatus: ItemNow['status']): { of: Wanted['of']; item: ItemNow; status: boolean } | null {
  const story = pair.level === 'story' ? here.stories.find((s) => here.rows.get(s.id)?.id === pair.id) : null
  if (story === undefined) return null
  const tasks = story ? story.tasks : [...here.stories.filter((s) => !s.notNow).flatMap((s) => s.tasks), ...here.others]
  const whole = story !== null || here.stories.every((s) => s.notNow || s.tasks.length > 0)
  const status = statusOf(tasks.map((t) => t.status), ticketStatus, whole)
  const title = story ? story.title || `Requirement ${story.id}` : here.spec.title
  return {
    of: { storyId: story?.id ?? '', title: story?.title ?? '' },
    item: { title, purpose: story ? (here.storyTexts.get(story.id) ?? '') : here.epicText, status: status ?? ticketStatus, priority: 'none', assignee: null, dueDate: null, labels: [] },
    status: status !== null,
  }
}

export function createFollowHandler(deps: LevelsDeps, options: SendOptions = {}) {
  const clientOf = options.client ?? productClient

  return async function follow(payload: Record<string, unknown>, ctx: LevelsContext): Promise<'done' | 'waiting' | 'off'> {
    const { trackerId, specId } = payload
    if (!ctx.orgId || !isUuid(trackerId) || !isUuid(specId)) throw new TypeError(`${TRACKER_LEVELS_FOLLOW_JOB}: payload needs trackerId and specId`)
    const orgId = ctx.orgId
    if (!deps.enabled(orgId)) return 'off'
    const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `trackers.${name}` })
    const until = performance.now() + (options.turnMs ?? TURN_MS)
    const holder = Bun.randomUUIDv7()
    const lookedAt = new Date(ctx.now().getTime() - LOOK_BACK_MS)

    const ready = await inTx('levels_follow_take', async (tx) => {
      const tracker = await findTracker(tx, trackerId)
      if (!tracker || !(await takesTickets(tx, tracker)) || (await heldUntil(tx, tracker, ctx.now(), null)) || !(await takeRun(tx, trackerId, specId, false, holder, ctx.now()))) return null
      const sync = await syncOf(tx, trackerId)
      return { tracker, sync, meant: await meantBy(tx, tracker, sync), planUrl: await planAddress(tx, deps.publicUrl, tracker.projectId), policy: personalDataOn(orgId) ? await personalDataPolicy(tx) : null }
    })
    if (!ready) return 'off'
    const { tracker, sync, meant, planUrl, policy } = ready
    const fields: WorkItemTicketField[] = ['title', 'purpose']

    /** The tickets that need something; the others are settled. */
    const compared = (only: ReadonlySet<string> | null) => inTx('levels_compare', async (tx) => {
      const here = await levelsOf(tx, tracker, specId, { scope: deps.scope(orgId, null), now: ctx.now(), planUrl })
      const out: Wanted[] = []
      if (!here) return { url: '', title: '', out }
      for (const pair of await planPairs(tx, tracker.id, specId)) {
        if (only && !only.has(pair.id)) continue
        const now = ticketNow(pair, meant)
        const wanted = wantedOf(pair, here, now.state)
        const plan: Plan = wanted ? planFor(wanted.status && sync.owners.status === 'nexgile' ? [...fields, 'status'] : fields, now, wanted.item, pair.known, meant.there, ctx.now()) : { edit: {}, status: null, steps: [], known: pair.known, sent: {}, problems: [] }
        const of = wanted?.of ?? { storyId: pair.storyId, title: pair.storyTitle }
        if (plan.steps.length > 0) out.push({ pair, of, plan })
        else await settlePlanTicket(tx, pair.id, { ...of, digest: pair.digest, known: plan.known, problems: plan.problems })
      }
      return { url: planUrl(here.spec.slug), title: here.spec.title, out }
    })
    const may = async () => !ctx.signal.aborted && deps.enabled(orgId) && (await inTx('levels_keep', async (tx) => (await keepRun(tx, tracker.id, specId, holder, ctx.now())) && (await takesTickets(tx, tracker))))
    const end = async (of: { nextAt?: Date; lookedAt?: Date }) => {
      await inTx('levels_follow_end', (tx) => endRun(tx, tracker.id, specId, holder, of))
      return of.nextAt ? ('waiting' as const) : ('done' as const)
    }

    try {
      const due = (await compared(null)).out
      if (due.length === 0) return await end({ lookedAt })
      const writer = await openWriter(deps.connections, orgId, tracker, ctx.signal)
      const reader = clientOf(tracker.kind, await openConnection(deps.connections, orgId, tracker.connectionId!, ctx.signal))
      let at = 0
      // each turn gets some of them done, however long the look at all of them took
      for (; at < due.length && (at === 0 || performance.now() < until) && !ctx.signal.aborted; at += READ_NOW) {
        const some = due.slice(at, at + READ_NOW)
        // against the tickets as they are now, so that somebody's change of a minute ago is seen
        await readAgain(ctx.db, orgId, tracker, reader, some.map((d) => d.pair.externalId), policy, ctx.now)
        const { out: wanting, url, title } = await compared(new Set(some.map((d) => d.pair.id)))
        const sent: Array<Wanted & { delivered: Delivered }> = []
        for (const wanted of wanting) {
          await inTx('levels_on_its_way', (tx) => noteSending(tx, wanted.pair.id, wanted.plan.sent))
          const { externalId: id, ticket } = wanted.pair
          const delivered = await deliver(writer, { id, closed: ticket.category === 'done', statusId: ticket.statusId }, wanted.plan, { key: title, url, what: 'spec' }, meant.there, may)
          if (delivered.end === 'stopped') return await end({})
          if (delivered.end === 'done') sent.push({ ...wanted, delivered })
          deps.sends?.inc({ result: delivered.problems.length > 0 ? 'refused' : 'sent' })
        }
        if (sent.length === 0) continue
        await readAgain(ctx.db, orgId, tracker, reader, sent.map((s) => s.pair.externalId), policy, ctx.now)
        await inTx('levels_settle', async (tx) => {
          const after = new Map((await planPairs(tx, tracker.id, specId)).map((p) => [p.id, p]))
          for (const { pair, of, plan, delivered } of sent) {
            const now = after.get(pair.id)
            if (now) await settlePlanTicket(tx, pair.id, { ...of, digest: now.digest, known: knownAfter(plan, pair.known, delivered.took, ticketNow(now, meant)), problems: [...plan.problems, ...delivered.problems] })
          }
        })
      }
      // the turn was over before the last ticket: the spec counts as not looked at, so that the next minute goes on with it
      return await end(at < due.length ? {} : { lookedAt })
    } catch (err) {
      const problem = connectionProblem(err)
      if (problem) return end({ nextAt: PASSES.has(problem.code) ? waitUntil(problem, 5, ctx.now(), options.random ?? Math.random) : new Date(ctx.now().getTime() + CLOSED_WAIT_MS) })
      // the next look is a quarter of an hour later, so that a fault of ours does not go round every minute
      await end({ nextAt: new Date(ctx.now().getTime() + CLOSED_WAIT_MS) })
      throw err
    }
  }
}

/** `trackers.levels_due`: goes on with a making that lost its job, and starts the look at the tickets of each spec that changed. */
export async function startDueLevels(deps: Pick<LevelsDeps, 'enabled'>, ctx: Pick<JobContext, 'db' | 'now' | 'log'>): Promise<number> {
  const due = await ctx.db.system(
    'trackers.levels_due',
    (tx) => tx.named('trackers.levels_due')<{ orgId: string; trackerId: string; specId: string; making: boolean }>`
      select r.org_id as "orgId", r.tracker_id as "trackerId", r.spec_id as "specId", r.state = 'making' as making
      from plan_ticket_runs r join tracker_projects p on p.org_id = r.org_id and p.id = r.tracker_id join tracker_sync y on y.org_id = r.org_id and y.tracker_id = r.tracker_id
        join organizations o on o.id = r.org_id join spec_projects j on j.org_id = p.org_id and j.id = p.project_id join specs s on s.org_id = r.org_id and s.id = r.spec_id
      where p.state = 'active' and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and j.archived_at is null and s.deleted_at is null and not ${readOnlyRow(tx, tx.fragment`j`)}
        and case when r.state = 'making' then r.next_at <= ${ctx.now()}
          else (r.next_at is null or r.next_at <= ${ctx.now()}) and y.state = 'on' and y.sending = 'on'
            and exists (select 1 from plan_tickets t join tracker_items i on i.org_id = t.org_id and i.tracker_id = t.tracker_id and i.external_id = t.external_id and i.state = 'here'
              where t.org_id = r.org_id and t.tracker_id = r.tracker_id and t.spec_id = r.spec_id and (r.looked_at is null or t.seen is distinct from i.digest or s.updated_at > r.looked_at
                or exists (select 1 from work_items w where w.org_id = r.org_id and w.spec_id = r.spec_id and w.updated_at > r.looked_at)
                or exists (select 1 from spec_documents d where d.org_id = r.org_id and d.spec_id = r.spec_id and d.updated_at > r.looked_at))) end
      order by r.looked_at nulls first, r.org_id, r.tracker_id, r.spec_id limit ${DUE_BATCH}`,
    { name: 'trackers.levels_due' },
  )
  let started = 0
  for (const { orgId, trackerId, specId, making } of due) {
    if (!deps.enabled(orgId)) continue
    await ctx.db.withOrg(orgId, (tx) => (making ? enqueueLevels(tx, trackerId, specId) : enqueueFollow(tx, trackerId, specId)), { name: 'trackers.levels_start' })
    started++
  }
  return started
}
