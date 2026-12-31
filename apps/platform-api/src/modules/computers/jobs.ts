/** What ends the share of a computer without a person (CLI-7): its time. No call waits for it, because each one asks for the time itself. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { deleteOld, findComputer, overdue } from './store.ts'

export const COMPUTERS_SWEEP_JOB = 'computers.sweep'
export const COMPUTERS_SWEEP_EVERY_SECONDS = 300

type JobDeps = Pick<AppDeps, 'computers' | 'db' | 'logger' | 'now'>

export async function sweepComputers({ computers, db, logger, now }: JobDeps): Promise<{ ended: number; deleted: number }> {
  const at = new Date(now())
  let ended = 0
  for (const { orgId, id } of await db.system('computers.sweep', (tx) => overdue(tx, at), { name: 'computers.sweep_overdue' })) {
    const row = await db.withOrg(orgId, async (tx) => {
      const found = await findComputer(tx, id)
      return found && found.until <= at ? computers.service.end(tx, found, 'time', { actor: { type: 'system', id: COMPUTERS_SWEEP_JOB } }, at) : null
    }, { name: 'computers.sweep_end' })
    if (row) ended += 1
  }
  const deleted = await db.system('computers.sweep', (tx) => deleteOld(tx, at), { name: 'computers.sweep_delete' })
  if (ended + deleted > 0) logger.info('Shares of computers were cleaned up', { event: 'computers_swept', ended, deleted })
  return { ended, deleted }
}

export function registerComputerJobs(registry: JobRegistry, deps: () => JobDeps): void {
  if (registry.has(COMPUTERS_SWEEP_JOB)) return
  registry.register(COMPUTERS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: COMPUTERS_SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler() {
      await sweepComputers(deps())
    },
  })
}
