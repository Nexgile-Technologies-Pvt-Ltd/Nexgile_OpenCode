/**
 * Who may see and change a project of Studio (ORG-1, docs/agents/project-members.md): what the members page of a project does, and how an
 * Owner or Admin lets themselves into a project that is shut to them.
 *
 * - Every change holds the project, and then asks again whether the person still manages it: two people who take each other's right away do
 *   not both succeed.
 * - Somebody always manages a project: the last one cannot be taken away. A group counts only while a person is in it who may say who sees a
 *   project. When the last one leaves the organisation, Owners and Admins find the project under those that are shut to them.
 * - A change names what the person saw (`was`). When it is not so any more they are told, and nothing changes.
 * - Every change has its row in the audit log, with ids alone: who, what they may do now, and the reason where there is one.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import {
  memberAllows, STUDIO_ACCESS_LIMITS as L, STUDIO_PROJECT_RIGHTS, studioRightAllows, studioRightHolds, type OrgRole, type StudioAccessAdd, type StudioAccessChange, type StudioAccessFound, type StudioAccessOpen, type StudioAccessSettings, type StudioLetIn, type StudioProject,
  type StudioProjectAccess, type StudioShutProjects,
} from '@nexgile/platform-client'
import type { Standing } from '../../authz/policy.ts'
import { studioProjectGrant } from '../../authz/studio-project.ts'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { StudioActor, StudioEnv } from '../projects/service.ts'
import { openProject } from '../projects/service.ts'
import { findProject, goneBefore, lockProject, projectJson, type ProjectRow } from '../projects/store.ts'
import { noProjectRight } from '../rights.ts'
import {
  changeEntry, countEntries, deleteEntry, entryFor, findEntry, findWho, insertEntry, isThere, listEntries, listShut, managersOf, mayInProject, newProjectsAre, seenElsewhere, setAccess, setNewProjects,
} from './store.ts'

export interface AccessEnv extends Pick<StudioEnv, 'audit' | 'now'> {
  notifier: Notifier
}
export type AccessActor = StudioActor & { userId: string; standing: Standing }

/** People who hear that somebody let themselves in: those who manage the project themselves first, then those of its groups. */
const TOLD = 50

export function record<A extends AuditAction>(env: Pick<StudioEnv, 'audit'>, tx: OrgTx, actor: StudioActor, action: A, target: { type: 'studio_project' | 'org_group' | 'organization'; id: string }, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target, outcome: 'success', ...actor.meta, details }, tx)
}

const conflict = (message: string, details: Record<string, unknown>): ApiError => new ApiError('conflict', message, { details })
const meanwhile = (): ApiError => conflict('Somebody else changed this meanwhile. Look at it again.', { reason: 'changed_meanwhile' })
export const lastManager = (details: Record<string, unknown> = {}): ApiError =>
  conflict('Somebody has to manage the project. Give that right to another person first.', { reason: 'last_manager', ...details })

async function view(tx: OrgTx, actor: AccessActor, project: ProjectRow): Promise<StudioProjectAccess> {
  const grant = await studioProjectGrant(tx, project.id, actor.userId, actor.standing)
  return {
    access: project.access, entries: await listEntries(tx, project.id), mayManage: grant !== null && studioRightAllows(grant, 'studio.project.share') && memberAllows(actor.standing, 'studio.project.share'),
    elsewhere: await seenElsewhere(tx, project.id), limit: L.entries,
  }
}

export const viewAccess = async (tx: OrgTx, actor: AccessActor, projectId: string): Promise<StudioProjectAccess> => view(tx, actor, await openProject(tx, projectId))

/** Holds the project for a change of who sees it, and asks again: somebody may have taken the right away while this waited. */
async function holdToShare(tx: OrgTx, actor: AccessActor, projectId: string): Promise<ProjectRow> {
  await lockProject(tx, projectId)
  const project = await openProject(tx, projectId)
  const grant = await studioProjectGrant(tx, projectId, actor.userId, actor.standing)
  if (!grant) throw new ApiError('not_found')
  if (!studioRightAllows(grant, 'studio.project.share')) throw noProjectRight('studio.project.share', projectId)
  return project
}

/** Why a right was given or taken, for the record: only when somebody said it. */
export const why = (reason: string | undefined): { reason?: string } => (reason === undefined ? {} : { reason })

export async function setWhoSees(env: AccessEnv, tx: OrgTx, actor: AccessActor, projectId: string, { access, was, reason }: StudioAccessOpen): Promise<StudioProjectAccess> {
  const project = await holdToShare(tx, actor, projectId)
  // the same click twice, or in two windows
  if (project.access === access) return view(tx, actor, project)
  if (project.access !== was) throw meanwhile()
  if (access === 'people') {
    // whoever shuts it stays inside, and manages it, by themselves or through a group; their right in its unit (ORG-3) counts for nothing in it from now on
    if (project.unitId !== null || project.entry !== STUDIO_PROJECT_RIGHTS.length) {
      const own = await entryFor(tx, projectId, { kind: 'person', id: actor.userId })
      if (own) await changeEntry(tx, own.id, 'manage')
      else await insertEntry(tx, { projectId, who: { kind: 'person', id: actor.userId }, may: 'manage', how: 'added', by: actor.userId, at: new Date(env.now()) })
      if (own?.may !== 'manage') await record(env, tx, actor, 'studio.access.given', { type: 'studio_project', id: projectId }, { kind: 'person', whoId: actor.userId, may: 'manage', was: own?.may ?? null, ...why(reason) })
    }
  }
  await setAccess(tx, projectId, access)
  await record(env, tx, actor, 'studio.access.set', { type: 'studio_project', id: projectId }, { access, was, ...why(reason) })
  return view(tx, actor, (await findProject(tx, projectId))!)
}

export async function find(tx: OrgTx, projectId: string, q: string): Promise<StudioAccessFound> {
  await openProject(tx, projectId)
  const found = await findWho(tx, mayInProject(tx, projectId), q)
  return { found: found.slice(0, L.found), more: found.length > L.found }
}

export async function add(env: AccessEnv, tx: OrgTx, actor: AccessActor, projectId: string, { kind, id, may, reason }: StudioAccessAdd): Promise<StudioProjectAccess> {
  const project = await holdToShare(tx, actor, projectId)
  const there = await entryFor(tx, projectId, { kind, id })
  if (there?.may === may) return view(tx, actor, project)
  if (there) throw conflict('This person or group is in the list already, with another right.', { reason: 'already_there', may: there.may })
  if (!(await isThere(tx, { kind, id }))) throw new ApiError('not_found', kind === 'person' ? 'There is no such person in the organisation.' : 'There is no such group in the organisation.', { details: { reason: 'who_not_found' } })
  if ((await countEntries(tx, projectId)) >= L.entries) throw new ApiError('limit_reached', `A project can name at most ${L.entries} people and groups. Make a group of some of them.`, { details: { limit: 'studio_access_entries', max: L.entries } })
  await insertEntry(tx, { projectId, who: { kind, id }, may, how: 'added', by: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.access.given', { type: 'studio_project', id: projectId }, { kind, whoId: id, may, was: null, ...why(reason) })
  return view(tx, actor, project)
}

export async function change(env: AccessEnv, tx: OrgTx, actor: AccessActor, projectId: string, entryId: string, { may, was, reason }: StudioAccessChange): Promise<StudioProjectAccess> {
  const project = await holdToShare(tx, actor, projectId)
  const entry = await findEntry(tx, projectId, entryId)
  if (!entry) throw meanwhile()
  if (entry.may === may) return view(tx, actor, project)
  if (entry.may !== was) throw meanwhile()
  await staysManaged(tx, projectId, entry)
  await changeEntry(tx, entryId, may)
  await record(env, tx, actor, 'studio.access.given', { type: 'studio_project', id: projectId }, { kind: entry.kind, whoId: entry.whoId, may, was, ...why(reason) })
  return view(tx, actor, project)
}

export async function remove(env: AccessEnv, tx: OrgTx, actor: AccessActor, projectId: string, entryId: string, reason?: string): Promise<void> {
  await holdToShare(tx, actor, projectId)
  const entry = await findEntry(tx, projectId, entryId)
  if (!entry) throw new ApiError('not_found', 'This person or group is not in the list any more.', { details: { reason: 'entry_gone' } })
  await staysManaged(tx, projectId, entry)
  await deleteEntry(tx, entryId)
  await record(env, tx, actor, 'studio.access.taken_away', { type: 'studio_project', id: projectId }, { kind: entry.kind, whoId: entry.whoId, was: entry.may, ...why(reason) })
}

/** Refuses to take away the entry through which the last person manages the project. */
async function staysManaged(tx: OrgTx, projectId: string, entry: { id: string; may: string }): Promise<void> {
  if (entry.may !== 'manage' || (await managersOf(tx, projectId, { entryId: entry.id })).length > 0) return
  // nobody managed it through this entry either: a group without people, or somebody who only looks at things here
  if ((await managersOf(tx, projectId)).length === 0) return
  throw lastManager()
}

// ── the organisation ─────────────────────────────────────────────────────────

export const accessSettings = async (tx: OrgTx): Promise<StudioAccessSettings> => ({ newProjects: await newProjectsAre(tx) })

export async function updateSettings(env: AccessEnv, tx: OrgTx, actor: AccessActor, { newProjects }: StudioAccessSettings): Promise<StudioAccessSettings> {
  const was = await newProjectsAre(tx)
  if (was !== newProjects) {
    await setNewProjects(tx, newProjects, actor.userId, new Date(env.now()))
    await record(env, tx, actor, 'studio.access.new_projects', { type: 'organization', id: tx.orgId }, { access: newProjects, was })
  }
  return { newProjects }
}

export const shutProjects = (env: AccessEnv, tx: OrgTx, actor: AccessActor, query: { q: string; offset: number }): Promise<StudioShutProjects> =>
  forNobody(tx, () => listShut(tx, actor.userId, query, goneBefore(env.now())))

/**
 * An Owner or Admin gives themselves a right on a project of some people, and says why. The members page shows it, and whoever manages the
 * project is told. They cannot take a right away from themselves here.
 */
export async function letIn(env: AccessEnv, tx: OrgTx, actor: AccessActor, projectId: string, { may, reason }: StudioLetIn): Promise<StudioProject> {
  // until this is done the project is shut to them
  await forNobody(tx, async () => {
    const project = await lockProject(tx, projectId)
    if (!project || (project.deletedAt && project.deletedAt < goneBefore(env.now()))) throw new ApiError('not_found')
    // everybody sees it, and they manage it: there is nothing to let them into
    if (project.access === 'everyone') return
    const grant = await studioProjectGrant(tx, projectId, actor.userId, actor.standing)
    if (grant && studioRightHolds(grant.may, may)) return
    const told = await managersOf(tx, projectId, {}, TOLD)
    const at = new Date(env.now())
    const own = await entryFor(tx, projectId, { kind: 'person', id: actor.userId })
    if (own) await changeEntry(tx, own.id, may, { reason, by: actor.userId, at })
    else await insertEntry(tx, { projectId, who: { kind: 'person', id: actor.userId }, may, how: 'took', reason, by: actor.userId, at })
    await record(env, tx, actor, 'studio.access.let_in', { type: 'studio_project', id: projectId }, { may, was: grant?.may ?? null, reason })
    await env.notifier.notify(tx, {
      type: 'studio.access.let_in', orgId: tx.orgId, recipients: told, actorId: actor.userId, dedupeKey: `studio:access:let_in:${projectId}:${actor.userId}:${at.getTime()}`,
      payload: { projectId, name: project.title, actorName: await nameOf(tx, actor.userId), may },
    })
  })
  return projectJson((await findProject(tx, projectId))!)
}

async function nameOf(tx: OrgTx, userId: string): Promise<string | null> {
  const [row] = await tx.named('studio.access.actor')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
  return row?.name?.slice(0, 200) ?? null
}
