/** What ends preview addresses without a person (SHW-1): their time, a deleted workspace, a deleted chat. */
import { audiencesWithin, worksThere } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { RunnerEventSink } from '../runners/event-sinks.ts'
import { type LinkDeps, PREVIEWS_LINKS_JOB, tellDueLinks } from './links.ts'
import { endPreview, endPreviewsOfChat } from './service.ts'
import { endEditor } from '../web-editor/editor.ts'
import { rulesFor, within } from '../rule-sets/hold.ts'
import { deleteOldPreviews, lostEditors, openWithMaker, orgsWithEditors, orgsWithSharingRules, overduePreviews, reachOf, readRules } from './store.ts'

export const PREVIEWS_SWEEP_JOB = 'previews.sweep'
export const PREVIEWS_SWEEP_EVERY_SECONDS = 300

type JobDeps = LinkDeps & Pick<AppDeps, 'auditSink' | 'keys'>

/** The addresses do not wait for it: the door asks for the time and the workspace itself. This writes down that they ended, and deletes what is old. */
export async function sweepPreviews(deps: JobDeps): Promise<{ ended: number; previews: number; passes: number }> {
  const at = new Date(deps.now())
  let ended = 0
  for (const { orgId, id, reason } of await deps.db.system('previews.sweep', (tx) => overduePreviews(tx, at), { name: 'previews.sweep_overdue' })) {
    if (await deps.db.withOrg(orgId, (tx) => endPreview(deps.auditSink, tx, id, at, reason, { actor: { type: 'system', id: PREVIEWS_SWEEP_JOB } }), { name: 'previews.sweep_end' })) ended += 1
  }
  ended += await endLostEditors(deps, at)
  for (const orgId of await deps.db.system('previews.sweep', (tx) => orgsWithSharingRules(tx), { name: 'previews.sweep_ruled' })) ended += await endRuledOut(deps, orgId, at)
  await tellDueLinks(deps)
  const deleted = await deps.db.system('previews.sweep', (tx) => deleteOldPreviews(tx, at), { name: 'previews.sweep_delete' })
  if (ended + deleted.previews + deleted.passes > 0) deps.logger.info('Preview addresses were cleaned up', { event: 'previews_swept', ended, previews: deleted.previews, passes: deleted.passes })
  return { ended, ...deleted }
}

/** Somebody left the workspace, or lost a right that an editor needs (SHW-6). A window of theirs is closed by the door within seconds; this ends the rest. */
async function endLostEditors(deps: JobDeps, at: Date): Promise<number> {
  let ended = 0
  for (const orgId of await deps.db.system('previews.sweep', orgsWithEditors, { name: 'previews.sweep_editors' })) {
    const gone = await deps.db.withOrg(orgId, async (tx) => {
      const lost = await lostEditors(tx)
      for (const { id } of lost) await endPreview(deps.auditSink, tx, id, at, 'creator_left', { actor: { type: 'system', id: PREVIEWS_SWEEP_JOB } })
      return lost
    }, { name: 'previews.sweep_lost_editors' })
    ended += gone.length
    for (const { workspaceId, userId } of gone) if (userId) await endEditor(deps, { orgId, workspaceId, userId })
  }
  return ended
}

/** CTL-6: those that a set of rules ended, which was given after somebody shared them. The door refuses them from that moment on. */
const endRuledOut = (deps: JobDeps, orgId: string, at: Date): Promise<number> =>
  deps.db.withOrg(orgId, async (tx) => {
    let ended = 0
    const { rules } = await readRules(tx)
    for (const { id, workspaceId, createdBy, audience, place } of await openWithMaker(tx)) {
      const held = await rulesFor(tx, { workspaceId, people: [createdBy] })
      // Whoever has no place there any more is not a matter of the rules
      if (!held || !worksThere(place) || audiencesWithin(within(reachOf(rules, place), held)).includes(audience)) continue
      if (await endPreview(deps.auditSink, tx, id, at, 'rules', { actor: { type: 'system', id: PREVIEWS_SWEEP_JOB } })) ended += 1
    }
    return ended
  }, { name: 'previews.sweep_ruled_out' })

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
