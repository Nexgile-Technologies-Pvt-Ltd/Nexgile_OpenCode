/** Who hears of a request between projects (SGN-5), on each side, and the notices themselves: ids, keys, dates and names of projects, never what is needed or why it was refused. */
import type { OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { NotificationPayload } from '../../notifications/catalogue.ts'
import { projectPeople } from '../approvals.ts'
import { runsProject, runsProjectRow } from '../authz.ts'
import { keyOfRequest, projectActionsOf, readRequestSettings, type RequestRow } from './store.ts'

/** The project's own Owners and Admins; the organisation's, when the project names none of its own. */
export async function managersOf(tx: OrgTx, projectId: string): Promise<string[]> {
  const managers = (await projectPeople(tx, projectId)).filter((p) => runsProject(p.role)).map((p) => p.userId)
  const own = await tx.named('specs.project_requests.own_managers')<{ userId: string }>`
    select pm.user_id as "userId" from spec_project_members pm where pm.org_id = ${tx.orgId} and pm.project_id = ${projectId} and ${runsProjectRow(tx)}`
  const named = own.map((r) => r.userId).filter((id) => managers.includes(id))
  return named.length > 0 ? named : managers
}

/** The receiving side: the person the project names for requests while they may write there, else its Owners and Admins. */
export async function receivers(tx: OrgTx, projectId: string): Promise<string[]> {
  const person = (await readRequestSettings(tx, projectId))?.personId
  if (person && (await projectActionsOf(tx, projectId, person)).has('workItem.write')) return [person]
  return managersOf(tx, projectId)
}

/** The asking side: who sent the request and who works on its item, while they may see the project; else its Owners and Admins. */
export async function askers(tx: OrgTx, r: RequestRow): Promise<string[]> {
  const out: string[] = []
  for (const id of new Set([r.createdBy, r.itemAssigneeId])) if (id && (await projectActionsOf(tx, r.projectId, id)).has('project.view')) out.push(id)
  return out.length > 0 ? out : managersOf(tx, r.projectId)
}

export type AskerNotice = NotificationPayload<'specs.project_request.answered'>['kind'] | NotificationPayload<'specs.project_request.warning'>['kind']
const ANSWERS: readonly string[] = ['accepted', 'refused', 'done']

/** Tells the asking side; `kind` says what of, and its dates are the request's. */
export async function tellAskers(tx: OrgTx, notifier: SpecsNotifier | undefined, r: RequestRow, kind: AskerNotice, actorId: string | null): Promise<void> {
  if (!notifier || r.projectArchived) return
  const recipients = await askers(tx, r)
  const names = { projectId: r.projectId, projectKey: r.projectKey, requestId: r.id, requestKey: keyOfRequest(r), otherProject: r.toProjectName, neededBy: r.neededBy, date: r.acceptedFor }
  const send = { orgId: tx.orgId, recipients, actorId, dedupeKey: `project_request:${r.id}:${kind}:${r.version}` }
  if (ANSWERS.includes(kind)) await notifier.notify(tx, { ...send, type: 'specs.project_request.answered', payload: { ...names, kind: kind as 'accepted' } })
  else await notifier.notify(tx, { ...send, type: 'specs.project_request.warning', payload: { ...names, kind: kind as 'late' } })
}

/** Tells the receiving side of a new request (`kind` null) or of what the asking side did to one. */
export async function tellReceivers(tx: OrgTx, notifier: SpecsNotifier | undefined, r: RequestRow, kind: NotificationPayload<'specs.project_request.changed'>['kind'] | null, actorId: string | null): Promise<void> {
  if (!notifier || !r.toProjectId || !r.toProjectKey || r.toProjectArchived) return
  const recipients = await receivers(tx, r.toProjectId)
  const names = { projectId: r.toProjectId, projectKey: r.toProjectKey, requestId: r.id, requestKey: keyOfRequest(r), otherProject: r.projectName, neededBy: r.neededBy }
  const send = { orgId: tx.orgId, recipients, actorId, dedupeKey: `project_request:${r.id}:${kind ?? 'received'}:${r.version}` }
  if (kind) await notifier.notify(tx, { ...send, type: 'specs.project_request.changed', payload: { ...names, kind } })
  else await notifier.notify(tx, { ...send, type: 'specs.project_request.received', payload: names })
}
