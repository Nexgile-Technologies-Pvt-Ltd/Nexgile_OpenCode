/** What ends published pages without a person (SHW-3): their time. The address does not wait for it, because each visit asks for the time itself. */
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { endPublication } from './service.ts'
import { deleteOldPublications, overduePublications } from './store.ts'

export const PUBLICATIONS_SWEEP_JOB = 'publications.sweep'
export const PUBLICATIONS_SWEEP_EVERY_SECONDS = 300

type JobDeps = Pick<AppDeps, 'auditSink' | 'db' | 'logger' | 'now' | 'objects'>

export async function sweepPublications(deps: JobDeps): Promise<{ ended: number; deleted: number }> {
  const at = new Date(deps.now())
  let ended = 0
  for (const { orgId, id } of await deps.db.system('publications.sweep', (tx) => overduePublications(tx, at), { name: 'publications.sweep_overdue' })) {
    if (await deps.db.withOrg(orgId, (tx) => endPublication(deps, tx, id, 'expired', { actor: { type: 'system', id: PUBLICATIONS_SWEEP_JOB } }), { name: 'publications.sweep_end' })) ended += 1
  }
  const deleted = await deps.db.system('publications.sweep', (tx) => deleteOldPublications(tx, at), { name: 'publications.sweep_delete' })
  if (ended + deleted > 0) deps.logger.info('Published pages were cleaned up', { event: 'publications_swept', ended, deleted })
  return { ended, deleted }
}

export function registerPublicationJobs(registry: JobRegistry, deps: () => JobDeps): void {
  if (registry.has(PUBLICATIONS_SWEEP_JOB)) return
  registry.register(PUBLICATIONS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: PUBLICATIONS_SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler() {
      await sweepPublications(deps())
    },
  })
}
