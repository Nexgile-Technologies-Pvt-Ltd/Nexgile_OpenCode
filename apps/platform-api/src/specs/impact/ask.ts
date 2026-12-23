/** Asking for a spec's impact report (IMP-1): the row it waits in, the job that makes it, and the event. One that is not ready yet gives way to it. The caller holds the spec's row. */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { ImpactName } from '@nexgile/platform-client'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import { IMPACT_JOB, IMPACT_JOB_ATTEMPTS } from './job.ts'
import { insertReport, reportsOf, setStatus } from './store.ts'

export async function askForReport(
  tx: OrgTx,
  queue: Pick<JobQueue, 'enqueue'>,
  ctx: SpecsEventContext,
  actor: SpecsChangeActor,
  spec: { id: string; projectId: string },
  { wake, names, at }: { wake: boolean; names: readonly ImpactName[]; at: Date },
): Promise<void> {
  const { open } = await reportsOf(tx, spec.id)
  if (open) await setStatus(tx, open.id, 'failed', at)
  const id = Bun.randomUUIDv7()
  await insertReport(tx, { id, projectId: spec.projectId, specId: spec.id, askedBy: actor.userId, at, wake, names })
  await queue.enqueue({ kind: IMPACT_JOB, orgId: tx.orgId, payload: { reportId: id, askedAt: at.getTime() }, dedupeKey: `specs-impact:${id}`, maxAttempts: IMPACT_JOB_ATTEMPTS }, tx)
  await recordSpecsEvent(tx, ctx, {
    projectId: spec.projectId,
    verb: 'specs.impact.asked',
    objectType: 'spec_impact_report',
    objectId: id,
    specId: spec.id,
    ...eventActor(actor),
    data: { project_id: spec.projectId, spec_id: spec.id, names: names.length, wake },
    meta: actor.meta,
  })
}
