/**
 * PLT-07's create and start limits from the organisation's plan (PLT-11 step 8):
 * - create: `workspaces.max`, then the start's limits (a new workspace starts right away);
 * - start and wake (every `ensureRunning` reason): `runners.running.max` (the workspace itself not counted),
 *   `runner.resource_classes`, and `runner.seconds.monthly` below 100% (the open, unrecorded part included);
 * - another resource class: `runner.resource_classes`.
 *
 * MCH-10: the plan has to name the size `gpu`, because its card costs money. On a machine of the organisation it is the organisation's own card, so there the
 * plan is not asked for it.
 */
import type { OrgTx } from '@nexgile/db'
import { RESOURCE_CLASS_NAMES } from '@nexgile/platform-client'
import type { RunnerQuota } from '../runners/quota.ts'
import { planHasSize } from './limits.ts'
import type { QuotaService } from './quotas.ts'

export function planRunnerQuota(quotas: QuotaService): RunnerQuota {
  async function hasSize(tx: OrgTx, resourceClass: string, isElsewhere: boolean): Promise<void> {
    if (!isElsewhere || resourceClass !== 'gpu') await quotas.enforce(tx, 'runner.resource_classes', { resourceClass })
  }
  async function canRun(tx: OrgTx, resourceClass: string, except: string | undefined, isElsewhere: boolean): Promise<void> {
    await quotas.enforce(tx, 'runners.running.max', { adding: 1, ...(except ? { except } : {}) })
    await canStart(tx, resourceClass, isElsewhere)
  }
  async function canStart(tx: OrgTx, resourceClass: string, isElsewhere: boolean): Promise<void> {
    await hasSize(tx, resourceClass, isElsewhere)
    // Below 100%: one more second must still fit.
    await quotas.enforce(tx, 'runner.seconds.monthly', { adding: 1 })
  }
  return {
    async beforeCreate(tx, resourceClass, start = true, isElsewhere = false) {
      await quotas.enforce(tx, 'workspaces.max', { adding: 1 })
      if (start) await canRun(tx, resourceClass, undefined, isElsewhere)
      else await hasSize(tx, resourceClass, isElsewhere)
    },
    async beforeRun(tx, ws, isElsewhere = false) {
      await canRun(tx, ws.resourceClass, ws.id, isElsewhere)
    },
    async mayRun(tx, except) {
      return (await quotas.check(tx, 'runners.running.max', { adding: 1, ...(except ? { except } : {}) })).allowed
    },
    async runningMax(tx, opts = {}) {
      return (await quotas.planOf(tx, { lock: opts.lock ?? true })).limits['runners.running.max']
    },
    async beforeLine(tx, ws, isElsewhere = false) {
      await canStart(tx, ws.resourceClass, isElsewhere)
    },
    async beforeResize(tx, resourceClass, isElsewhere = false) {
      await hasSize(tx, resourceClass, isElsewhere)
    },
    async classes(tx) {
      const has = (await quotas.planOf(tx, { lock: false })).limits['runner.resource_classes']
      return RESOURCE_CLASS_NAMES.filter((name) => planHasSize(has, name))
    },
  }
}
