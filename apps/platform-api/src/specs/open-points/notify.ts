/**
 * REG-1: whom a change of an open point is told, through PLT-12's notifier in the transaction of the change:
 *
 * - `specs.open_point.assigned`: the person who is to decide it, unless they took it themselves;
 * - `specs.open_point.unassigned`: who was to decide it until now, when somebody else gave it to another person or to
 *   nobody, or took it;
 * - `specs.open_point.decided`: who added it, who was to decide it and who commented on it, once it is decided,
 *   confirmed, wrong or dismissed, except the person who did;
 * - `specs.open_point.due`: who is to decide it, and without one who added it, two days before its date; an assumption's
 *   owner on the date (reminders.ts);
 * - `specs.open_point.overdue` (REG-4): the project's Admins, once an assumption is open five working days after its date.
 * - `specs.open_point.look_again` (MAP-5): who looks after an oddity, and without one who added it: the date until which it
 *   stays is over (reminders.ts), or a push changed its code or took it away (oddity-follow.ts).
 *
 * Whoever stands in for the person who is to decide or to look hears of it too (SGN-8).
 *
 * Payloads carry the project's id and key, the point's key, who acted, and the date or the outcome; never its title, a
 * decision or a quote. Nobody is told of a project they can no longer open (the catalogue's `resource`).
 */
import type { OrgTx } from '@nexgile/db'
import { isSettledPoint, openPointKey } from '@nexgile/platform-client'
import type { OPEN_POINT_LOOK_AGAIN } from '../../notifications/catalogue.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { deputiesToTell, type DeputiesAt } from '../deputies/store.ts'
import type { OpenPointRow } from './store.ts'

interface NotifyEnv {
  notifier?: SpecsNotifier | undefined
  deputies?: ((orgId: string) => DeputiesAt) | undefined
}

/** SGN-8: who stands in for the one a point asks something of hears of it too, with whose point it is. */
const deputiesFor = (tx: OrgTx, env: NotifyEnv, point: Pick<OpenPointRow, 'projectId'>, personId: string, actorId: string | null) =>
  deputiesToTell(tx, [personId], point.projectId, env.deputies?.(tx.orgId) ?? null, { except: [actorId] })

async function base(tx: OrgTx, point: Pick<OpenPointRow, 'projectId' | 'number'>, actorId: string | null) {
  const [row] = await tx.named('specs.open_points.notify')<{ key: string; actorName: string | null }>`
    select p.key, (select u.display_name from users u where u.id = ${actorId}::uuid) as "actorName" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${point.projectId}`
  return row ? { payload: { projectId: point.projectId, projectKey: row.key, pointKey: openPointKey(point.number) }, actorName: row.actorName?.slice(0, 200) ?? null } : null
}

/** What makes one change's notification its own: the point as this change left it. */
const versionOf = (point: OpenPointRow) => new Date(point.updatedAt).getTime()

export async function notifyAssigned(tx: OrgTx, env: NotifyEnv, actorId: string, point: OpenPointRow): Promise<void> {
  const { notifier } = env
  if (!notifier || !point.ownerId || point.ownerId === actorId) return
  const about = await base(tx, point, actorId)
  if (!about) return
  const tell = (userId: string, why: { standsInFor?: string | null } = {}) =>
    notifier.notify(tx, {
      type: 'specs.open_point.assigned',
      orgId: tx.orgId,
      recipients: [userId],
      payload: { ...about.payload, actorName: about.actorName, ...why },
      actorId,
      dedupeKey: `open-point:${point.id}:assigned:${versionOf(point)}`,
    })
  await tell(point.ownerId)
  for (const d of await deputiesFor(tx, env, point, point.ownerId, actorId)) await tell(d.userId, { standsInFor: d.forName })
}

/** Whoever was to decide it until now (`was`) is not asked any more. */
export async function notifyNoLongerAsked(tx: OrgTx, env: NotifyEnv, actorId: string, was: string | null, point: OpenPointRow): Promise<void> {
  if (!env.notifier || !was || was === actorId || was === point.ownerId) return
  const about = await base(tx, point, actorId)
  if (!about) return
  const now = point.ownerId === actorId ? {} : point.ownerId ? { to: 'somebody' as const, toName: point.ownerName?.slice(0, 200) ?? null } : { to: 'nobody' as const }
  await env.notifier.notify(tx, {
    type: 'specs.open_point.unassigned',
    orgId: tx.orgId,
    recipients: [was],
    payload: { ...about.payload, actorName: about.actorName, ...now },
    actorId,
    dedupeKey: `open-point:${point.id}:unassigned:${versionOf(point)}`,
  })
}

export async function notifyDecided(tx: OrgTx, env: NotifyEnv, actorId: string, point: OpenPointRow): Promise<void> {
  if (!env.notifier) return
  const commented = await tx.named('specs.open_points.people')<{ id: string }>`
    select distinct created_by as id from open_point_events where org_id = ${tx.orgId} and point_id = ${point.id} and event = 'comment' and created_by is not null`
  const recipients = [...new Set([point.createdBy, point.ownerId, ...commented.map((c) => c.id)])].filter((id): id is string => id !== null && id !== actorId)
  const about = recipients.length > 0 ? await base(tx, point, actorId) : null
  if (!about) return
  await env.notifier.notify(tx, {
    type: 'specs.open_point.decided',
    orgId: tx.orgId,
    recipients,
    payload: { ...about.payload, actorName: about.actorName, outcome: isSettledPoint(point.state) ? (point.state as 'decided' | 'confirmed' | 'wrong') : 'dismissed' },
    actorId,
    dedupeKey: `open-point:${point.id}:decided:${versionOf(point)}`,
  })
}

export async function notifyDue(tx: OrgTx, env: NotifyEnv, point: OpenPointRow & { dueOn: string }): Promise<void> {
  const recipient = point.ownerId ?? point.createdBy
  const about = env.notifier && recipient ? await base(tx, point, null) : null
  if (!about) return
  const tell = (userId: string, why: { standsInFor?: string | null } = {}) =>
    env.notifier!.notify(tx, {
      type: 'specs.open_point.due',
      orgId: tx.orgId,
      recipients: [userId],
      payload: { ...about.payload, dueOn: point.dueOn, ...why },
      dedupeKey: `open-point:${point.id}:due:${point.dueOn}`,
    })
  await tell(recipient!)
  for (const d of await deputiesFor(tx, env, point, recipient!, null)) await tell(d.userId, { standsInFor: d.forName })
}

export async function notifyOverdue(tx: OrgTx, env: NotifyEnv, point: OpenPointRow & { dueOn: string }, admins: readonly string[]): Promise<void> {
  const about = env.notifier && admins.length > 0 ? await base(tx, point, null) : null
  if (!about) return
  await env.notifier!.notify(tx, {
    type: 'specs.open_point.overdue',
    orgId: tx.orgId,
    recipients: [...admins],
    payload: { ...about.payload, ownerName: point.ownerName?.slice(0, 200) ?? null, dueOn: point.dueOn },
    dedupeKey: `open-point:${point.id}:overdue:${point.dueOn}`,
  })
}

/** `key`: the date, or the commit of the push: for each of them they are asked once. */
export async function notifyLookAgain(tx: OrgTx, env: NotifyEnv, point: OpenPointRow, about: { why: (typeof OPEN_POINT_LOOK_AGAIN)[number]; key: string }): Promise<void> {
  const recipient = point.ownerId ?? point.createdBy
  const at = env.notifier && recipient ? await base(tx, point, null) : null
  if (!at) return
  const tell = (userId: string, why: { standsInFor?: string | null } = {}) =>
    env.notifier!.notify(tx, {
      type: 'specs.open_point.look_again',
      orgId: tx.orgId,
      recipients: [userId],
      payload: { ...at.payload, why: about.why, dueOn: about.why === 'date_over' ? point.dueOn : null, ...why },
      dedupeKey: `open-point:${point.id}:look-again:${about.key}`,
    })
  await tell(recipient!)
  for (const d of await deputiesFor(tx, env, point, recipient!, null)) await tell(d.userId, { standsInFor: d.forName })
}
