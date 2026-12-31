import { check, type SessionStore } from './session'

export type Role = 'reader' | 'editor' | 'owner'
const RANK: Record<Role, number> = { reader: 0, editor: 1, owner: 2 }

export interface Member {
  userId: string
  role: Role
}

/** Whether somebody with this role may do what needs `least`. */
export function mayDo(member: Member | undefined, least: Role): boolean {
  if (!member) return false
  return RANK[member.role] >= RANK[least]
}

/** Deletes a project. Only owners may. */
export async function deleteProject(o: {
  store: SessionStore
  members: Map<string, Member>
  userId: string
  token: string
  now: number
  remove: () => Promise<void>
}): Promise<'deleted' | 'signed_out' | 'refused'> {
  const session = await check(o.store, o.userId, o.token, o.now)
  if (!session) return 'signed_out'
  if (!mayDo(o.members.get(session.userId), 'owner')) return 'refused'
  await o.remove()
  return 'deleted'
}
