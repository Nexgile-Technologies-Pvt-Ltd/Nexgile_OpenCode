/**
 * Several people of an organisation changed at once (SEE-5, docs/agents/members.md): another role, a last day, out of the organisation, or a mail that reminds of the invitation.
 *
 * Each person goes the way that they would go alone (`OrgStore`), so rights, limits and the audit log are the same. `judge` says before anything is written who stays as
 * they are and why; a look is nothing but that. What the store refuses all the same leaves that one person as they are, and the others are done.
 */
import type { OrgTx } from '@nexgile/db'
import { isOwner, mayChangeMember, mayGiveRole, type OrgRole, type PeopleChanged, type PeopleKeptWhy } from '@nexgile/platform-client'
import type { Who } from '../../../authz/own-roles.ts'
import { AuthzRefusal } from '../../../authz/authorize.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { invitationEmailGoesOut } from '../../../notifications/email/invitation-limit.ts'
import { isClosed } from '../../installation/gate.ts'
import { invitationQuota, sendInvitation } from '../send-invitation.ts'
import type { Actor, OrgStore } from '../store.ts'
import { aboutPeople, findPeople, readPeople, type PersonRow } from './store.ts'
import { LOOKS_AFTER, readNumbers } from './numbers.ts'

export type Doing = { does: 'role'; role: OrgRole } | { does: 'end'; endsAt: Date | null } | { does: 'take_out' } | { does: 'remind' }
export interface Changing {
  deps: AppDeps
  store: OrgStore
  actor: Actor
  caller: Who
  /** Whether they may withdraw an invitation as well as take somebody out. */
  mayInvite: boolean
  people: ReadonlyArray<{ id: string; role: OrgRole }>
  doing: Doing
  look: boolean
  /** A refusal that the audit log keeps, as it does for one person alone. */
  onRefused(refusal: AuthzRefusal): Promise<void>
}

interface Room {
  /** Those who can come. */
  owners: Set<string>
  /** Null: the plan has no limit. */
  seats: number | null
}

function judge({ actor, caller, doing, mayInvite }: Changing, one: PersonRow | undefined, shown: OrgRole, room: Room, now: number): PeopleKeptWhy | null {
  if (!one) return 'gone'
  const { member, invitation } = one
  if (invitation) {
    if (doing.does === 'role' || doing.does === 'end') return 'invited'
    if (!mayInvite) return 'not_allowed'
    if (doing.does === 'take_out') return null
    if (!mayGiveRole(caller, invitation.role)) return 'too_much'
    // one that is over holds no seat
    return invitation.expiresAt.getTime() <= now && room.seats !== null && room.seats <= 0 ? 'no_seat' : null
  }
  if (doing.does === 'remind') return 'member'
  const { userId, role, endsAt, gone } = member!
  if (userId === actor.userId) return 'yourself'
  if (doing.does === 'role' && role === doing.role) return 'same'
  if (role !== shown) return 'changed'
  if (!mayChangeMember(caller, role)) return isOwner(role) ? 'owner' : 'too_much'
  const isLast = isOwner(role) && ![...room.owners].some((id) => id !== userId)
  switch (doing.does) {
    case 'role':
      if (!mayGiveRole(caller, doing.role, role)) return isOwner(doing.role) ? 'owner' : 'too_much'
      if (isLast) return 'last_owner'
      return isOwner(doing.role) && gone ? 'account_deleted' : null
    case 'end':
      if (isOwner(role)) return 'owner_stays'
      return (endsAt?.getTime() ?? null) === (doing.endsAt?.getTime() ?? null) ? 'same' : null
    case 'take_out': return isLast ? 'last_owner' : null
  }
}

/** What a change was refused with, for somebody who was fine a moment before. */
function whyOf(err: unknown): PeopleKeptWhy | null {
  if (!(err instanceof ApiError)) return null
  const reason = (err.details as { reason?: unknown } | undefined)?.reason
  if (err instanceof AuthzRefusal) return reason === 'owner_protected' ? 'owner' : 'too_much'
  if (err.code === 'not_found') return 'gone'
  if (err.code === 'quota_exceeded') return 'no_seat'
  if (err.code === 'rate_limited') return 'too_many_emails'
  return reason === 'last_owner' || reason === 'owner_stays' || reason === 'account_deleted' ? reason : null
}

export async function changePeople(tx: OrgTx, changing: Changing): Promise<PeopleChanged> {
  const { deps, store, actor, caller, people, doing, look } = changing
  const now = deps.now()
  const ids = people.map(({ id }) => id)
  // two who change the same people at once: the second one sees what the first one did
  if (!look && doing.does !== 'remind') await store.holdMembers(tx, ids)
  const about = await aboutPeople(tx, now)
  const found = new Map((await readPeople(tx, ids, about)).map((one) => [one.id, one]))
  const { tiles } = await findPeople(tx, { query: { q: undefined, group: undefined, sort: 'role', down: false }, filters: [], invitations: true, after: 0, limit: 0 }, about, now)
  const most = (await deps.usage.quotas.planOf(tx)).limits['members.max'] ?? null
  const room: Room = { owners: new Set(await store.ownersNow(tx)), seats: most === null ? null : most - tiles.used }

  const one = async (person: PersonRow): Promise<void> => {
    switch (doing.does) {
      case 'role': return store.updateRole(tx, actor, caller, person.id, doing.role)
      case 'end': return store.setEnd(tx, actor, caller, person.id, doing.endsAt)
      case 'take_out': return person.invitation ? store.revokeInvitation(tx, actor, person.id) : void (await store.removeMember(tx, actor, caller, person.id))
      case 'remind':
        await invitationQuota(deps, tx)
        await sendInvitation(deps, tx, await store.resendInvitation(tx, actor, caller, person.id))
    }
  }

  const answer: PeopleChanged['people'] = []
  for (const { id, role } of people) {
    const person = found.get(id)
    let why = judge(changing, person, role, room, now)
    // the link that they have stays good: in an installation without email, and for an address that got its three mails today or whose mail came back
    if (!why && doing.does === 'remind' && isClosed('mail')) why = 'no_mail'
    if (!why && doing.does === 'remind' && !(await invitationEmailGoesOut(deps.db, person!.invitation!.email, now))) why = 'too_many_emails'
    if (!why && !look) {
      await tx.named('orgs.people_begin')`savepoint one_person`
      try {
        await one(person!)
        await tx.named('orgs.people_done')`release savepoint one_person`
      } catch (err) {
        why = whyOf(err)
        if (!why) throw err
        await tx.named('orgs.people_undo')`rollback to savepoint one_person`
        if (err instanceof AuthzRefusal) await changing.onRefused(err)
      }
    }
    if (!why) {
      if (doing.does === 'take_out' || (doing.does === 'role' && !isOwner(doing.role))) room.owners.delete(id)
      if (doing.does === 'remind' && room.seats !== null && person!.invitation!.expiresAt.getTime() <= now) room.seats -= 1
    }
    answer.push({ id, name: person ? (person.member ? (person.member.displayName ?? person.member.email) : person.invitation!.email) : null, done: !why, why })
  }
  const goes = doing.does === 'take_out' ? answer.filter(({ id, done }) => done && found.get(id)?.member).map(({ id }) => id) : []
  return { people: answer, leaves: look && goes.length > 0 ? await leftBehind(tx, goes, about.today) : null }
}

/** What some people look after and have to do, which nobody does once they are gone. */
async function leftBehind(tx: OrgTx, ids: readonly string[], today: string): Promise<NonNullable<PeopleChanged['leaves']>> {
  const numbers = await readNumbers(tx, ['looks_after', 'tasks'], { today, ids })
  const sum = (part: (typeof LOOKS_AFTER)[number] | 'tasks'): number => [...numbers.values()].reduce((all, theirs) => all + Number(theirs.get(part) ?? 0), 0)
  return { agents: sum('agents'), sources: sum('sources'), documents: sum('documents'), tasks: sum('tasks') }
}
