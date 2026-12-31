/** Own roles (CTL-3): the switch for one organisation, and what the tests put together through the API. */
import type { CreateRoleBody, OwnRole, PlatformClient } from '@nexgile/platform-client'
import type { z } from 'zod'
import { setFlag } from './admin.ts'

export const ROLES_FLAG = 'cloud.own_roles'

export const rolesOn = (org: { slug: string }): Promise<string> => setFlag(ROLES_FLAG, '--enabled', 'true', '--allow-org', org.slug)

type Client = Pick<PlatformClient, 'call'>
type Org = { id: string }

export const makeRole = (client: Client, org: Org, body: z.input<typeof CreateRoleBody>): Promise<OwnRole> => client.call('roles.create', { params: { orgId: org.id }, body })

export const giveRole = (client: Client, org: Org, roleId: string, userIds: readonly string[], only = false) =>
  client.call('roles.give', { params: { orgId: org.id, roleId }, body: { to: userIds.map(id => ({ kind: 'person' as const, id })), only } })

/** A group of the organisation with these people in it. Groups are kept among the people of Studio, so its two switches are turned on. */
export async function makeGroup(client: Client, org: Org & { slug: string }, name: string, userIds: readonly string[]): Promise<string> {
  for (const flag of ['studio.enabled', 'studio.gaps.org']) await setFlag(flag, '--allow-org', org.slug)
  const { group } = await client.call('studio.groups.create', { params: { orgId: org.id }, body: { name } })
  for (const userId of userIds) await client.call('studio.groups.add', { params: { orgId: org.id, groupId: group.id, userId }, body: {} })
  return group.id
}
