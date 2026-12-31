/** What ends preview addresses without a person (SHW-1): their time, a deleted workspace, a deleted chat. */
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { RunnerEventSink } from '../runners/event-sinks.ts'
import { type LinkDeps, tellDueLinks } from './links.ts'
import { endPreview, endPreviewsOfChat } from './service.ts'
import { deleteOldPreviews, overduePreviews } from './store.ts'

export const PREVIEWS_SWEEP_JOB = 'previews.sweep'
export const PREVIEWS_SWEEP_EVERY_SECONDS = 300
/** An administrator ended many addresses, or shortened them: their pull requests hear of it. */
export const PREVIEWS_LINKS_JOB = 'previews.links'

type JobDeps = LinkDeps & Pick<AppDeps, 'auditSink'>

/** The addresses do not wait for it: the door asks for the time and the workspace itself. This writes down that they ended, and deletes what is old. */
export async function sweepPreviews(deps: JobDeps): Promise<{ ended: number; previews: number; passes: number }> {
  const at = new Date(deps.now())
  let ended = 0
  for (const { orgId, id, reason } of await deps.db.system('previews.sweep', (tx) => overduePreviews(tx, at), { name: 'previews.sweep_overdue' })) {
    if (await deps.db.withOrg(orgId, (tx) => endPreview(deps.auditSink, tx, id, at, reason, { actor: { type: 'system', id: PREVIEWS_SWEEP_JOB } }), { name: 'previews.sweep_end' })) ended += 1
  }
  await tellDueLinks(deps)
  const deleted = await deps.db.system('previews.sweep', (tx) => deleteOldPreviews(tx, at), { name: 'previews.sweep_delete' })
  if (ended + deleted.previews + deleted.passes > 0) deps.logger.info('Preview addresses were cleaned up', { event: 'previews_swept', ended, previews: deleted.previews, passes: deleted.passes })
  return { ended, ...deleted }
}

export function registerPreviewJobs(registry: JobRegistry, deps: () => JobDeps): void {
  if (registry.has(PREVIEWS_SWEEP_JOB)) return
  registry.register(PREVIEWS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: PREVIEWS_SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler() {
      await sweepPreviews(deps())
    },
  })
  registry.register(PREVIEWS_LINKS_JOB, {
    samplePayload: {},
    maxAttempts: 3,
    async handler(_payload, ctx) {
      if (ctx.orgId) await tellDueLinks(deps(), ctx.orgId)
    },
  })
}

/** The runner says that a chat was deleted whose app was shared. */
export const chatDeletedSink = (audit: AuditSink, now: () => number): RunnerEventSink => async (event, { workspaceId, tx }) => {
  if (event.sessionId) await endPreviewsOfChat(audit, tx, workspaceId, event.sessionId, new Date(now()))
}
