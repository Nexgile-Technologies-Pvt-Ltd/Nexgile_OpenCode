/**
 * Changes to which projects are in a programme (SGN-4). A project comes in by somebody who runs the programme and has a
 * role on the project; it goes by them, or by the people who run the project. Only these decide whether the programme may
 * read its numbers: nobody's numbers are published because somebody else added them. Every change is written in both
 * (`side`): with the person in their own, without a person in the other, as SGN-5 does.
 */
import type { OrgTx } from '@nexgile/db'
import { PROGRAMME_LIMITS } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { managersOf } from '../project-requests/people.ts'
import { limitReached, type SpecsChangeActor } from '../store.ts'
import { record, type ProgrammesContext } from './events.ts'
import { requireProgramme } from './store.ts'
import { writeWaitingAgain } from './weeks.ts'

/** Takes a project in. Nothing is published by it. One that is in already stays as it is. */
export async function addProject(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, projectId: string): Promise<void> {
  const programme = await requireProgramme(tx, programmeId, { forUpdate: true })
  // held: somebody who archives it at the same moment waits, or has done it before
  const [held] = await tx.named('specs.programmes.project_held')<{ key: string }>`
    select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and kind = 'project' and archived_at is null for share`
  const project = held && (await findLiveProject(tx, projectId))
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
  await c.notifier.notify(tx, {
    orgId: tx.orgId,
    type: 'specs.programme.joined',
    recipients: await managersOf(tx, projectId),
    actorId: actor.userId,
    dedupeKey: `programme:${programmeId}:${projectId}:${at.getTime()}`,
    payload: { projectId, projectKey: held.key, programmeId, programme: programme.name },
  })
}

/** Takes a project out, for the programme's people (`side` `programme`) or the project's own. Its numbers go with it. */
export async function removeProject(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, side: 'programme' | 'project', programmeId: string, projectId: string): Promise<void> {
  await requireProgramme(tx, programmeId, { forUpdate: true })
  const gone = await tx.named('specs.programmes.remove')<{ id: string }>`
    delete from programme_projects where org_id = ${tx.orgId} and programme_id = ${programmeId} and project_id = ${projectId} returning project_id as id`
  if (gone.length === 0) throw new ApiError('not_found')
  // out of the releases that are planned; what was frozen stays as it was handed over
  await tx.named('specs.programmes.remove_planned')`
    delete from programme_release_projects rp using programme_releases r
    where r.org_id = ${tx.orgId} and r.programme_id = ${programmeId} and r.state = 'planned' and rp.org_id = r.org_id and rp.release_id = r.id and rp.project_id = ${projectId}`
  await writeWaitingAgain(tx, c, programmeId, projectId)
  await record(tx, c, actor, side, { programmeId, projectId }, 'specs.programme.project_removed', {})
}

/** Whether the programme may read the project's numbers. */
export async function setPublishes(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, projectId: string, publishes: boolean): Promise<void> {
  await requireProgramme(tx, programmeId, { forUpdate: true })
  const [row] = await tx.named('specs.programmes.lock')<{ publishes: boolean }>`
    select publishes from programme_projects where org_id = ${tx.orgId} and programme_id = ${programmeId} and project_id = ${projectId} for update`
  if (!row) throw new ApiError('not_found')
  if (row.publishes === publishes) return
  await tx.named('specs.programmes.publish')`
    update programme_projects set publishes = ${publishes}, published_by = ${actor.userId}, updated_at = ${new Date(c.now())}
    where org_id = ${tx.orgId} and programme_id = ${programmeId} and project_id = ${projectId}`
  if (!publishes) await writeWaitingAgain(tx, c, programmeId, projectId)
  await record(tx, c, actor, 'project', { programmeId, projectId }, 'specs.programme.publishing_changed', { publishes })
}
