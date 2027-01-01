import { addAreaEventIn } from '@nexgile/agent-runtime/record'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { type AdminTx, type ChangedRole, deleteOldGroupRoles, type RoleOfSettings, rolesOfWhoLeft, setGroupRoles } from '@nexgile/agent-runtime/store'
import type { AreaSettings } from '../settings.ts'

/** The roles that the settings give to somebody with these groups and this address, and through what. Groups count as written; addresses in any case. */
export function rolesFromSettings(areas: readonly AreaSettings[], who: { groups: readonly string[]; email: string | null }): RoleOfSettings[] {
  const groups = new Set(who.groups)
  const email = who.email?.toLowerCase()
  return areas.flatMap(({ id, roles }) =>
    Object.entries(roles).flatMap(([role, holders]) => {
      const group = holders.groups.find((one) => groups.has(one))
      if (group !== undefined) return [{ area: id, role, through: `group:${group}` }]
      return email !== undefined && holders.people.some((person) => person.toLowerCase() === email) ? [{ area: id, role, through: 'email' }] : []
    }),
  )
}

/**
 * Gives a person what the settings say now, takes what they do not say any more, and writes both into the record of each area. An address in the settings is
 * the one of a person: a new colleague with the address of somebody who has left does not get their roles (`kept`: which, and of whom).
 */
export async function giveSettingsRoles(tx: AdminTx, clock: Pick<Clock, 'now'>, personId: string, roles: readonly RoleOfSettings[], at: Date): Promise<{ kept: Array<{ area: string; role: string; before: string }> }> {
  const kept = await rolesOfWhoLeft(tx, personId, roles)
  const own = roles.filter(({ area, role }) => !kept.some((one) => one.area === area && one.role === role))
  await noteRoles(tx, clock, await setGroupRoles(tx, personId, own, at))
  return { kept }
}

/** Takes the roles of the settings from people who were not here since `before`. */
export async function endOldSettingsRoles(tx: AdminTx, clock: Pick<Clock, 'now'>, before: Date): Promise<number> {
  const ended = await deleteOldGroupRoles(tx, before)
  await noteRoles(tx, clock, ended, { away: true })
  return ended.length
}

async function noteRoles(tx: AdminTx, clock: Pick<Clock, 'now'>, changes: readonly ChangedRole[], more: { away?: true } = {}): Promise<void> {
  for (const { personId, area, role, through, since } of changes) {
    const details = { person: personId, role, source: 'group', ...(through !== null && { through }) }
    await addAreaEventIn(tx, area, clock, since === null ? { type: 'role.given', v: 1, actor: { kind: 'system' }, details } : { type: 'role.taken', v: 1, actor: { kind: 'system' }, details: { ...details, since: since.toISOString(), ...more } })
  }
}
