import { useOwnRolesSwitch } from '@nexgile/db'
import type { OrgsWorld } from './two-orgs.ts'

/** Runs `work` while a role with these rights is all that somebody has in the organisation, and gives them their role back. */
export async function withOnly<T>(w: OrgsWorld, orgId: string, userId: string, rights: readonly string[], work: () => Promise<T>): Promise<T> {
  const db = w.t.admin
  const id = Bun.randomUUIDv7()
  const [was] = (await db`select role from memberships where org_id = ${orgId} and user_id = ${userId}`) as Array<{ role: string }>
  useOwnRolesSwitch((org) => org === orgId)
  await db`insert into org_roles (org_id, id, name, rights, known) values (${orgId}, ${id}, 'Only this', ${[...rights]}, ${[...rights]})`
  await db`insert into org_role_grants (org_id, id, role_id, user_id) values (${orgId}, ${Bun.randomUUIDv7()}, ${id}, ${userId})`
  await db`update memberships set role = 'viewer' where org_id = ${orgId} and user_id = ${userId}`
  try {
    return await work()
  } finally {
    await db`delete from org_roles where id = ${id}`
    await db`update memberships set role = ${was!.role} where org_id = ${orgId} and user_id = ${userId}`
    useOwnRolesSwitch((org) => w.deps.flags.isEnabled('cloud.own_roles', { orgId: org }))
  }
}
