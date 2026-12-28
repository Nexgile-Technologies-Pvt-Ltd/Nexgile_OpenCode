/**
 * Locks on a project of Studio (ORG-4, docs/agents/project-locks.md): somebody locks the project, a folder or a file with a reason, others
 * ask to unlock, and somebody unlocks. What a lock refuses is in check.ts.
 *
 * - Whoever manages the project or may approve its releases locks and unlocks, also what somebody else locked: nobody has to wait for one who
 *   has left.
 * - Whoever locks holds the project's row, as each save does. So what was saved before is in the version that the lock names, and what comes
 *   after it is refused.
 * - The same request twice leaves one lock, one ask and one end.
 * - Every lock, ask and end has its row in the audit log. The words of whoever asks are read on the project's pages alone.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import { STUDIO_LOCK_LIMITS as L, studioLockHolds, studioLockPart, type StudioLockNew, type StudioLockPart, type StudioLocks } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { allowsInProject, studioProjectGrant } from '../../authz/studio-project.ts'
import type { Standing } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { managersOf, reaches } from '../access/store.ts'
import { askGit } from '../git/links.ts'
import { holdProject, openProject, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { filesOf, type ProjectRow } from '../projects/store.ts'
import { namesOf } from '../releases/store.ts'
import { approvesIn, noProjectRight, releaseApprovalOf } from '../rights.ts'
import { asksOf, endedLocks, endLock, findLock, holds, insertAsk, insertLock, lockJson, openLocks, tidyLocks, type LockRow } from './store.ts'

export interface LockEnv extends Pick<StudioEnv, 'audit' | 'now'> {
  notifier: Notifier
  queue: JobQueue
}
export type LockActor = StudioActor & { userId: string; standing: Standing }

/** People who hear that somebody asks, when the one who locked it cannot unlock any more. */
const TOLD = 50
const DAY_MS = 86_400_000

const record = <A extends AuditAction>(env: LockEnv, tx: OrgTx, actor: LockActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details }, tx)

/** What the person may do with locks here: their role and their right on the project, asked now and not when the request began. */
async function mayOf(tx: OrgTx, actor: LockActor, projectId: string): Promise<{ lock: boolean; ask: boolean }> {
  const one = { ...actor.standing, studioProject: await studioProjectGrant(tx, projectId, actor.userId, actor.standing.role) }
  return { lock: allowsInProject(one, 'studio.project.share') || allowsInProject(one, 'studio.release.approve'), ask: allowsInProject(one, 'studio.package.edit') }
}

export async function viewLocks(env: Pick<LockEnv, 'now'>, tx: OrgTx, actor: LockActor, projectId: string): Promise<StudioLocks> {
  await openProject(tx, projectId)
  const now = new Date(env.now())
  const may = await mayOf(tx, actor, projectId)
  // a personal space has nobody else who could change something
  const mayLock = may.lock && !(await releaseApprovalOf(tx)).personal
  const asks = await asksOf(tx, projectId, mayLock ? null : actor.userId)
  const open = await openLocks(tx, projectId, now)
  return {
    open: open.map((row) => ({ ...lockJson(row, now), asks: asks.get(row.id) ?? [] })),
    ended: (await endedLocks(tx, projectId, now)).map((row) => lockJson(row, now)),
    mayLock,
    mayAsk: may.ask,
    nobodyUnlocks: open.length > 0 && !mayLock && (await whoUnlocks(tx, projectId, null)).length === 0,
  }
}

/** Holds the project for a change of its locks, and asks for the right after that: somebody may have taken it away while this waited. */
async function holdToLock(tx: OrgTx, actor: LockActor, projectId: string): Promise<ProjectRow> {
  const project = await holdProject(tx, projectId)
  if (!(await mayOf(tx, actor, projectId)).lock) throw noProjectRight('studio.project.lock', projectId)
  return project
}

const invalid = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** What it holds, as the record says it. */
const partOf = (path: string): { part: StudioLockPart; path?: string } => ({ part: studioLockPart(path), ...(path !== '' && { path }) })

export async function lock(env: LockEnv, tx: OrgTx, actor: LockActor, projectId: string, { path, reason, until: typed }: z.output<typeof StudioLockNew>): Promise<StudioLocks> {
  const project = await holdToLock(tx, actor, projectId)
  const at = new Date(env.now())
  const until = typed === null ? null : new Date(typed)
  if (until && until <= at) throw invalid('until', 'must be a time that is still to come')
  if (until && until.getTime() > at.getTime() + L.days * DAY_MS) throw invalid('until', `must be at most ${L.days} days from now. Leave it out for a lock without an end.`)
  if (path !== '' && !(await filesOf(tx, projectId, project.version)).some((file) => studioLockHolds(path, file.path))) {
    throw invalid('path', path.endsWith('/') ? 'must be a folder with files in the newest version of the project' : 'must be a file in the newest version of the project. A folder ends with a slash.')
  }
  const open = await openLocks(tx, projectId, at)
  const there = open.find((row) => row.path === path)
  if (there) {
    // the same person pressed twice
    if (there.by === actor.userId && there.reason === reason && there.until?.getTime() === until?.getTime()) return viewLocks(env, tx, actor, projectId)
    throw new ApiError('conflict', 'This is locked already.', { details: { reason: 'locked_already', lock: lockJson(there, at) } })
  }
  if (open.length >= L.open) throw new ApiError('limit_reached', `A project can have at most ${L.open} locks at the same time. Unlock one of them, or lock a whole folder.`, { details: { limit: 'studio_locks', max: L.open } })
  await tidyLocks(tx, projectId, at)
  const id = Bun.randomUUIDv7()
  await insertLock(tx, projectId, { id, path, reason, version: project.version, by: actor.userId, at, until })
  await record(env, tx, actor, 'studio.lock.set', projectId, { lockId: id, ...partOf(path), version: project.version, until: until?.toISOString() ?? null, reason })
  return viewLocks(env, tx, actor, projectId)
}

/** The lock, for a change of it. Null when it has ended meanwhile: then there is nothing left to do. */
async function openLock(env: LockEnv, tx: OrgTx, projectId: string, lockId: string): Promise<LockRow | null> {
  const row = await findLock(tx, projectId, lockId)
  if (!row) throw new ApiError('not_found', 'This lock does not exist.')
  return holds(row, new Date(env.now())) ? row : null
}

export async function unlock(env: LockEnv, tx: OrgTx, actor: LockActor, projectId: string, lockId: string): Promise<StudioLocks> {
  const project = await holdToLock(tx, actor, projectId)
  const row = await openLock(env, tx, projectId, lockId)
  if (row) {
    const at = new Date(env.now())
    const askers = await endLock(tx, lockId, actor.userId, at)
    // a commit may wait for this
    await askGit(env.queue, tx, projectId)
    await record(env, tx, actor, 'studio.lock.ended', projectId, { lockId, ...partOf(row.path), asked: askers.length })
    const told = await whoSees(tx, projectId, [...new Set([...askers, ...(row.by ? [row.by] : [])])].filter((id) => id !== actor.userId))
    if (told.length > 0) {
      await env.notifier.notify(tx, {
        type: 'studio.lock.ended', orgId: tx.orgId, recipients: told, actorId: actor.userId, dedupeKey: `studio:lock:ended:${lockId}`,
        payload: { projectId, name: project.title, actorName: (await namesOf(tx, [actor.userId])).get(actor.userId) ?? null, part: studioLockPart(row.path) },
      })
    }
  }
  return viewLocks(env, tx, actor, projectId)
}

/** Tells the one who locked it. When they cannot unlock it any more, it is for the others who can. */
export async function askToUnlock(env: LockEnv, tx: OrgTx, actor: LockActor, projectId: string, lockId: string, words: string): Promise<StudioLocks> {
  const project = await holdProject(tx, projectId)
  if (!(await mayOf(tx, actor, projectId)).ask) throw noProjectRight('studio.package.edit', projectId)
  const row = await openLock(env, tx, projectId, lockId)
  if (row && (await insertAsk(tx, projectId, lockId, { userId: actor.userId, words, at: new Date(env.now()) }))) {
    await record(env, tx, actor, 'studio.lock.asked', projectId, { lockId })
    const told = (await whoUnlocks(tx, projectId, row.by)).filter((id) => id !== actor.userId)
    if (told.length > 0) {
      await env.notifier.notify(tx, {
        type: 'studio.lock.asked', orgId: tx.orgId, recipients: told, actorId: actor.userId, dedupeKey: `studio:lock:asked:${lockId}:${actor.userId}`,
        payload: { projectId, name: project.title, actorName: (await namesOf(tx, [actor.userId])).get(actor.userId) ?? null, part: studioLockPart(row.path) },
      })
    }
  }
  return viewLocks(env, tx, actor, projectId)
}

/** Whoever locked it, while they may still unlock it: else those who manage the project, and at last those who may approve its releases. */
async function whoUnlocks(tx: OrgTx, projectId: string, lockedBy: string | null): Promise<string[]> {
  const managers = await managersOf(tx, projectId, {}, TOLD)
  if (lockedBy && (managers.includes(lockedBy) || (await whoApproves(tx, projectId, lockedBy)).length > 0)) return [lockedBy]
  return managers.length > 0 ? managers : whoApproves(tx, projectId)
}

/** Who may approve releases of this project. `only`: whether this person is one of them. */
async function whoApproves(tx: OrgTx, projectId: string, only: string | null = null): Promise<string[]> {
  return (await tx.named('studio.locks.approvers')<{ id: string }>`
    select m.user_id as id from memberships m
    where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) and (${only}::uuid is null or m.user_id = ${only}::uuid) and ${approvesIn(tx, projectId, 'studio.release.approve')}
    order by m.created_at, m.user_id limit ${TOLD}`).map(({ id }) => id)
}

/** Those of these people who are still in the organisation and see the project. */
async function whoSees(tx: OrgTx, projectId: string, people: readonly string[]): Promise<string[]> {
  if (people.length === 0) return []
  return (await tx.named('studio.locks.see')<{ id: string }>`
    select m.user_id as id from memberships m where m.org_id = ${tx.orgId} and m.user_id = any(${uuidArray(people)}::uuid[]) and (m.ends_at is null or m.ends_at > now()) and ${reaches(tx, projectId, 'look')}`).map(({ id }) => id)
}
