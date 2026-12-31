/**
 * The jobs of what is measured of the hosted Runtimes (RDY-8): each minute what no place reported is settled all the same, doors that may not be there any more end, and messages that nobody took are sent again.
 * Each hour what is older than thirteen months goes.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../../jobs/registry.ts'
import type { Logger } from '../../../observability/logger.ts'
import { closeDoors, type DoorsEnv } from './help.ts'
import { MINUTE } from './rule.ts'
import { settle } from './settle.ts'
import { dropOld } from './store.ts'
import { HOSTED_MESSAGE_JOB, type MessageEnv, sendMessages, type TellEnv } from './tell.ts'

export const HOSTED_UPTIME_JOB = 'studio.hosted.uptime'
export const HOSTED_OLD_JOB = 'studio.hosted.old'
/** A Runtime of which nothing came in for so long is settled without a report: when both places are silent, or one was deleted from the settings. */
const SILENT_MS = 4 * MINUTE
const AT_ONCE = 8
const LOOK_MS = 45_000

/** In the transaction in which a message is written down. */
export const hurryMessages = (queue: Pick<JobQueue, 'enqueue'>) => (tx: OrgTx): Promise<unknown> => queue.enqueue({ kind: HOSTED_MESSAGE_JOB, orgId: tx.orgId, payload: {} }, tx)

export type WatchJobsEnv = MessageEnv & TellEnv & Omit<DoorsEnv, 'reach'> & { db: Db; logger: Logger }

/** Every Runtime whose last minutes nobody settled. */
export async function settleSilent(env: WatchJobsEnv): Promise<number> {
  if (env.config.watch.places.length === 0) return 0
  const before = new Date(env.now() - SILENT_MS)
  const due = [
    ...(await env.db.system(
      'studio.hosted',
      (tx) => tx.named('studio.hosted.not_settled')<{ id: string; orgId: string }>`
        select h.id, h.org_id as "orgId" from studio_hosted h left join studio_hosted_watch w on w.org_id = h.org_id and w.hosted_id = h.id
        where h.ready_at < ${before} and coalesce(w.decided_until, h.ready_at) < least(${before}, h.ended_at - interval '1 minute') order by w.decided_until nulls first limit 2000`,
      { name: 'studio.hosted.not_settled' },
    )),
  ]
  const until = performance.now() + LOOK_MS
  let done = 0
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let one = due.shift(); one && performance.now() < until; one = due.shift()) {
        const { id, orgId } = one
        try {
          await env.db.withOrg(orgId, (tx) => settle(tx, env, id), { name: 'studio.hosted.settle' })
          done++
        } catch (err) {
          env.logger.warn('The uptime of a hosted Runtime could not be worked out', { event: 'studio_hosted_not_settled', hosted_id: id, org_id: orgId, err })
        }
      }
    }),
  )
  return done
}

export function registerHostedWatchJobs(registry: JobRegistry, envOf: () => WatchJobsEnv): void {
  if (registry.has(HOSTED_UPTIME_JOB)) return
  registry.register(HOSTED_UPTIME_JOB, {
    samplePayload: {}, schedule: { everySeconds: 60 }, maxAttempts: 1,
    async handler() {
      const env = envOf()
      // one that fails keeps nobody from the others
      const all = await Promise.allSettled([settleSilent(env), closeDoors(env), sendMessages(env)])
      const failed = all.find((one) => one.status === 'rejected')
      if (failed) throw failed.reason
    },
  })
  registry.register(HOSTED_MESSAGE_JOB, { samplePayload: {}, maxAttempts: 3, handler: async () => void (await sendMessages(envOf())) })
  registry.register(HOSTED_OLD_JOB, {
    samplePayload: {}, schedule: { everySeconds: 3600 }, maxAttempts: 1,
    async handler() {
      const env = envOf()
      await env.db.system('studio.hosted', (tx) => dropOld(tx, env.now()), { name: 'studio.hosted.drop_old' })
    },
  })
}
