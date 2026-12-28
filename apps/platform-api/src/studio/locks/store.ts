/**
 * The locks of Studio's projects in the database (ORG-4; migration 0456_studio_project_locks.sql says what the columns hold). A lock whose
 * time is over has ended, whether or not somebody wrote that down. Every function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_LOCK_LIMITS as L, type StudioLock, type StudioUnlockAsk } from '@nexgile/platform-client'
import { person } from '../projects/store.ts'

export interface LockRow {
  id: string
  path: string
  reason: string
  version: number
  by: string | null
  byName: string | null
  at: Date
  until: Date | null
  endedAt: Date | null
  endedBy: string | null
  endedByName: string | null
}

const lockWith = (tx: OrgTx) => tx.fragment`
  l.id, l.path, l.reason, l.version, l.locked_by as by, b.display_name as "byName", l.locked_at as at, l.until, l.ended_at as "endedAt", l.ended_by as "endedBy", e.display_name as "endedByName"
  from studio_project_locks l left join users b on b.id = l.locked_by left join users e on e.id = l.ended_by`

/** Whether it holds at this time. */
export const holds = (lock: Pick<LockRow, 'endedAt' | 'until'>, now: Date): boolean => lock.endedAt === null && (lock.until === null || lock.until > now)

export const lockJson = (l: LockRow, now: Date): StudioLock => ({
  id: l.id,
  path: l.path,
  reason: l.reason,
  version: l.version,
  by: person(l.by, l.byName),
  at: l.at.toISOString(),
  until: l.until?.toISOString() ?? null,
  ended: holds(l, now) ? null : { at: (l.endedAt ?? l.until!).toISOString(), by: person(l.endedBy, l.endedByName), byItself: l.endedAt === null || l.endedAt.getTime() === l.until?.getTime() },
})

/** What is locked in the project at this time: the whole project first, then by path. */
export function openLocks(tx: OrgTx, projectId: string, now: Date): Promise<LockRow[]> {
  return tx.named('studio.locks.open')<LockRow>`
    select ${lockWith(tx)} where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.ended_at is null and (l.until is null or l.until > ${now}) order by l.path`
}

/** The locks that have ended, the last one first. */
export function endedLocks(tx: OrgTx, projectId: string, now: Date): Promise<LockRow[]> {
  return tx.named('studio.locks.ended')<LockRow>`
    select ${lockWith(tx)} where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and (l.ended_at is not null or l.until <= ${now})
    order by coalesce(l.ended_at, l.until) desc, l.id desc limit ${L.ended}`
}

export async function findLock(tx: OrgTx, projectId: string, id: string): Promise<LockRow | null> {
  const [row] = await tx.named('studio.locks.get')<LockRow>`select ${lockWith(tx)} where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.id = ${id}`
  return row ?? null
}

export async function insertLock(tx: OrgTx, projectId: string, lock: { id: string; path: string; reason: string; version: number; by: string; at: Date; until: Date | null }): Promise<void> {
  await tx.named('studio.locks.insert')`
    insert into studio_project_locks (id, org_id, project_id, path, reason, version, locked_by, locked_at, until)
    values (${lock.id}, ${tx.orgId}, ${projectId}, ${lock.path}, ${lock.reason}, ${lock.version}, ${lock.by}, ${lock.at}, ${lock.until})`
}

/** Ends it, and answers with those who asked for that. Their words have done their work, and go. */
export async function endLock(tx: OrgTx, id: string, by: string, at: Date): Promise<string[]> {
  await tx.named('studio.locks.end')`update studio_project_locks set ended_at = greatest(${at}::timestamptz, locked_at), ended_by = ${by} where org_id = ${tx.orgId} and id = ${id}`
  return (await tx.named('studio.locks.askers')<{ id: string }>`delete from studio_unlock_asks where org_id = ${tx.orgId} and lock_id = ${id} returning user_id as id`).map((row) => row.id)
}

/** Writes down which locks have ended by themselves, so that the same path can be locked again, and forgets the oldest ones that the project no longer shows. */
export async function tidyLocks(tx: OrgTx, projectId: string, now: Date): Promise<void> {
  await tx.named('studio.locks.close')`
    with closed as (update studio_project_locks set ended_at = until where org_id = ${tx.orgId} and project_id = ${projectId} and ended_at is null and until <= ${now} returning id)
    delete from studio_unlock_asks where org_id = ${tx.orgId} and lock_id in (select id from closed)`
  await tx.named('studio.locks.forget')`
    delete from studio_project_locks where org_id = ${tx.orgId} and id in (
      select id from studio_project_locks where org_id = ${tx.orgId} and project_id = ${projectId} and ended_at is not null order by ended_at desc, id desc offset ${L.ended - 1})`
}

// ── who asks to unlock ───────────────────────────────────────────────────────

/** Who asked to unlock these, by lock, the first one first. `only`: what this person asked themselves. */
export async function asksOf(tx: OrgTx, projectId: string, only: string | null): Promise<Map<string, StudioUnlockAsk[]>> {
  const rows = await tx.named('studio.locks.asks')<{ lockId: string; userId: string; name: string | null; words: string; at: Date }>`
    select a.lock_id as "lockId", a.user_id as "userId", u.display_name as name, a.words, a.asked_at as at
    from studio_unlock_asks a join studio_project_locks l on l.org_id = a.org_id and l.id = a.lock_id left join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and l.ended_at is null and (${only}::uuid is null or a.user_id = ${only}::uuid) order by a.asked_at, a.user_id`
  const of = new Map<string, StudioUnlockAsk[]>()
  for (const { lockId, userId, name, words, at } of rows) of.set(lockId, [...(of.get(lockId) ?? []), { by: person(userId, name)!, words, at: at.toISOString() }])
  return of
}

/** False when this person asked for it before: one ask of each person for each lock. */
export async function insertAsk(tx: OrgTx, projectId: string, lockId: string, ask: { userId: string; words: string; at: Date }): Promise<boolean> {
  const rows = await tx.named('studio.locks.ask')`
    insert into studio_unlock_asks (org_id, project_id, lock_id, user_id, words, asked_at) values (${tx.orgId}, ${projectId}, ${lockId}, ${ask.userId}, ${ask.words}, ${ask.at})
    on conflict do nothing returning 1`
  return rows.length > 0
}
