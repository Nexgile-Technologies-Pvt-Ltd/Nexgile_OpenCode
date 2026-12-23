/**
 * Changes to which projects are in a programme (SGN-4). A project comes in by somebody who runs the programme and has a
 * role on the project; it goes by them, or by the people who run the project. Only these decide whether the programme may
 * read its numbers: nobody's numbers are published because somebody else added them. Every change is written in both
 * (`side`): with the person in their own, without a person in the other, as SGN-5 does.
 */
import type { OrgTx } from '@nexgile/db'
import { PROGRAMME_LIMITS } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { managersOf } from '../project-requests/people.ts'
import { getProject, limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { requireProgramme } from './store.ts'

export interface ProgrammesContext extends SpecsContext {
  notifier?: SpecsNotifier
}

type ProgrammeVerb = Extract<Parameters<typeof recordSpecsEvent>[2]['verb'], `specs.programme.${string}`>

async function record<V extends ProgrammeVerb>(
  tx: OrgTx,
  c: ProgrammesContext,
  actor: SpecsChangeActor,
  side: 'programme' | 'project',
  ids: { programmeId: string; projectId: string },
  verb: V,
  extra: Omit<AuditDetailsOf<V>, 'project_id' | 'other_project_id' | 'side'>,
): Promise<void> {
  for (const at of ['programme', 'project'] as const) {
    const [here, other] = at === 'programme' ? [ids.programmeId, ids.projectId] : [ids.projectId, ids.programmeId]
    await recordSpecsEvent(tx, c, {
      projectId: here,
      verb,
      objectType: 'spec_project',
      objectId: other,
      ...(at === side ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const, actorUserId: null }),
      data: { project_id: here, other_project_id: other, side: at, ...extra } as unknown as AuditDetailsOf<V>,
    })
  }
}

/** Takes a project in. Nothing is published by it. One that is in already stays as it is. */
export async function addProject(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, projectId: string): Promise<void> {
  const programme = await requireProgramme(tx, programmeId, { forUpdate: true })
  const project = await findLiveProject(tx, projectId)
  const seen = project?.kind === 'project' && (await allowedSpecsActions(tx, actor, project)).allowed.includes('project.view')
  // the same answer for a project they cannot open, one that does not exist, and a programme
  if (!seen) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.projectId', message: 'must be a project you have a role on' }] })
  const rows = await tx.named('specs.programmes.has')<{ id: string }>`select project_id as id from programme_projects where org_id = ${tx.orgId} and programme_id = ${programmeId}`
  if (rows.some((r) => r.id === projectId)) return
  if (rows.length >= PROGRAMME_LIMITS.projects) throw limitReached(c, 'projects_per_programme', PROGRAMME_LIMITS.projects)
  const at = new Date(c.now())
  await tx.named('specs.programmes.add')`
    insert into programme_projects (org_id, programme_id, project_id, added_by, added_at, updated_at) values (${tx.orgId}, ${programmeId}, ${projectId}, ${actor.userId}, ${at}, ${at})`
  await record(tx, c, actor, 'programme', { programmeId, projectId }, 'specs.programme.project_added', {})
  if (!c.notifier) return
  const row = await getProject(tx, projectId)
  await c.notifier.notify(tx, {
    orgId: tx.orgId,
    type: 'specs.programme.joined',
    recipients: await managersOf(tx, projectId),
    actorId: actor.userId,
    dedupeKey: `programme:${programmeId}:${projectId}:${at.getTime()}`,
    payload: { projectId, projectKey: row!.key, programmeId, programme: programme.name },
  })
}

/** Takes a project out, for the programme's people (`side` `programme`) or the project's own. Its numbers go with it. */
export async function removeProject(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, side: 'programme' | 'project', programmeId: string, projectId: string): Promise<void> {
  await requireProgramme(tx, programmeId, { forUpdate: true })
  const gone = await tx.named('specs.programmes.remove')<{ id: string }>`
    delete from programme_projects where org_id = ${tx.orgId} and programme_id = ${programmeId} and project_id = ${projectId} returning project_id as id`
  if (gone.length === 0) throw new ApiError('not_found')
  await record(tx, c, actor, side, { programmeId, projectId }, 'specs.programme.project_removed', {})
}

/** Whether the programme may read the project's numbers. */
export async function setPublishes(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, projectId: string, publishes: boolean): Promise<void> {
  await requireProgramme(tx, programmeId)
  const [row] = await tx.named('specs.programmes.lock')<{ publishes: boolean }>`
    select publishes from programme_projects where org_id = ${tx.orgId} and programme_id = ${programmeId} and project_id = ${projectId} for update`
  if (!row) throw new ApiError('not_found')
  if (row.publishes === publishes) return
  await tx.named('specs.programmes.publish')`
    update programme_projects set publishes = ${publishes}, published_by = ${actor.userId}, updated_at = ${new Date(c.now())}
    where org_id = ${tx.orgId} and programme_id = ${programmeId} and project_id = ${projectId}`
  await record(tx, c, actor, 'project', { programmeId, projectId }, 'specs.programme.publishing_changed', { publishes })
}
