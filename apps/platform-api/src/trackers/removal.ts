/**
 * JSY-1.1 (#1087): taking the tickets of a removed project away, the job `trackers.remove` `{ trackerId, step }`. The project
 * is `removing` since the person's own transaction: no screen, search or agent sees it, and nothing is read for it. Its
 * tickets go some thousand at a time, so no transaction is long, and its row goes last.
 */
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { enqueueRemoval, TRACKER_REMOVE_JOB } from './queue.ts'
import { isUuid } from './store.ts'

const TICKETS_PER_TRANSACTION = 2_000
const RUN_MS = 30_000

export function createRemovalHandler(options: { runMs?: number; perTransaction?: number } = {}) {
  const runMs = options.runMs ?? RUN_MS
  const some = options.perTransaction ?? TICKETS_PER_TRANSACTION
  return async function remove(payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log'>): Promise<{ tickets: number; done: boolean }> {
    const { trackerId, step } = payload
    const { orgId } = ctx
    if (!orgId || !isUuid(trackerId) || typeof step !== 'number' || !Number.isInteger(step)) throw new TypeError(`${TRACKER_REMOVE_JOB}: payload needs trackerId and step`)
    const until = performance.now() + runMs
    let tickets = 0
    for (;;) {
      const over = performance.now() >= until
      const left = await ctx.db.withOrg(
        orgId,
        async (tx) => {
          const [tracker] = await tx.named('trackers.removing')`select 1 from tracker_projects where id = ${trackerId} and org_id = ${orgId} and state = 'removing' for update`
          if (!tracker) return false
          const gone = await tx.named('trackers.remove_tickets')`
            delete from tracker_items where org_id = ${orgId} and id in (select id from tracker_items where org_id = ${orgId} and tracker_id = ${trackerId} limit ${some})`
          const n = gone.count ?? 0
          tickets += n
          if (n === some) {
            if (over) await enqueueRemoval(tx, trackerId, step + 1)
            return true
          }
          await tx.named('trackers.remove_row')`delete from tracker_projects where id = ${trackerId} and org_id = ${orgId}`
          return false
        },
        { name: 'trackers.remove' },
      )
      if (left && !over) continue
      ctx.log.info('Tickets of a removed project deleted', { event: 'trackers.removed', tracker_id: trackerId, tickets, done: !left })
      return { tickets, done: !left }
    }
  }
}

export function registerTrackerRemovalJob(registry: JobRegistry): void {
  if (registry.has(TRACKER_REMOVE_JOB)) return
  const remove = createRemovalHandler()
  registry.register(TRACKER_REMOVE_JOB, {
    samplePayload: { trackerId: '01a2273d-97a2-7000-9e62-918f72541c90', step: 1 },
    async handler(payload, ctx) {
      await remove(payload, ctx)
    },
  })
}
