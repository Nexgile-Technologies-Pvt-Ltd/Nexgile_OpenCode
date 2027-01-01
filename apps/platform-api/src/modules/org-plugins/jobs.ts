/**
 * The jobs of the plugins of an organisation (CTL-14):
 *
 * - `org_plugins.look` `{ marketplaceId, only? }`: reads a marketplace, enqueued in the transaction in which somebody added it or asked for a look.
 * - `org_plugins.due` (every 5 minutes): looks once a day at each marketplace, and at each plugin with a repository of its own. Whoever takes one has an hour for
 *   it; a look that broke off is made again after that, and goes on where it was.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { z } from 'zod'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import { lookAtMarketplace, lookAtPlugin, type PluginLookEnv } from './look.ts'
import { claimDue } from './store.ts'

export const LOOK_JOB = 'org_plugins.look'
export const DUE_JOB = 'org_plugins.due'
const EVERY_SECONDS = 300
/** Nobody else takes it meanwhile, and a look that broke off for good is made again after it. */
export const HELD_MS = 3_600_000
const IN_A_ROUND = 100
const AT_ONCE = 3

const Look = z.strictObject({ marketplaceId: z.uuid(), only: z.string().max(64).optional() })

/** Enqueues only inside the transaction of the change, so it never opens a connection of its own. Without a key: the one of a job that ran is never free again, so a second look would never come. */
const IN_TX = createJobQueue(new Proxy({} as Db, { get() { throw new Error(`${LOOK_JOB} is enqueued in the transaction of the change only`) } }))
export async function enqueueLook(tx: OrgTx, payload: z.infer<typeof Look>): Promise<void> {
  await IN_TX.enqueue({ kind: LOOK_JOB, orgId: tx.orgId, payload, maxAttempts: 3 }, tx)
}

export function registerOrgPluginJobs(registry: JobRegistry, { env, isOn }: { env: () => PluginLookEnv; isOn: (orgId: string) => boolean }): void {
  if (registry.has(LOOK_JOB)) return
  registry.register(LOOK_JOB, {
    samplePayload: { marketplaceId: '00000000-0000-7000-8000-000000000001' },
    maxAttempts: 3,
    async handler(payload, ctx) {
      if (ctx.orgId && isOn(ctx.orgId)) await runLook({ ...env(), now: () => ctx.now().getTime() }, ctx.orgId, payload, ctx.signal)
    },
  })
  registry.register(DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const count = await lookAtDue({ env: { ...env(), now: () => ctx.now().getTime() }, isOn, signal: ctx.signal, log: ctx.log })
      if (count.looked + count.failed > 0) ctx.log.info('Looked where plugins come from', { event: DUE_JOB, ...count })
    },
  })
}

export async function runLook(env: PluginLookEnv, orgId: string, payload: unknown, signal: AbortSignal): Promise<void> {
  const { marketplaceId, only } = Look.parse(payload)
  await lookAtMarketplace(env, orgId, marketplaceId, { ...(only !== undefined && { only }), signal })
}

/** Everything whose turn it is, a hundred of each in a round. */
export async function lookAtDue({ env, isOn, signal, log }: { env: PluginLookEnv; isOn: (orgId: string) => boolean; signal: AbortSignal; log: Pick<Logger, 'warn'> }): Promise<{ looked: number; failed: number }> {
  const at = new Date(env.now())
  const due = await env.db.system('org_plugins.due', (tx) => claimDue(tx, isOn, at, new Date(at.getTime() + HELD_MS), IN_A_ROUND), { name: 'org_plugins.due' })
  const count = { looked: 0, failed: 0 }
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let one = due.shift(); one && !signal.aborted; one = due.shift()) {
      try {
        if (one.kind === 'marketplace') await lookAtMarketplace(env, one.orgId, one.id, { signal })
        else await lookAtPlugin(env, one.orgId, one.id)
        count.looked++
      } catch (error) {
        // one strange repository keeps nobody from looking at the others
        count.failed++
        log.warn('A look at where a plugin comes from failed', { event: DUE_JOB, org_id: one.orgId, error: error instanceof Error ? error.name : 'unknown' })
      }
    }
  }))
  return count
}
