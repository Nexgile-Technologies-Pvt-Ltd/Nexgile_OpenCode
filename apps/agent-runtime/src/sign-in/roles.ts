import type { AreaSettings } from '../settings.ts'

/** The roles that the settings give to somebody with these groups and this address. Groups count as written; addresses in any case. */
export function rolesFromSettings(areas: readonly AreaSettings[], who: { groups: readonly string[]; email: string | null }): Array<{ area: string; role: string }> {
  const groups = new Set(who.groups)
  const email = who.email?.toLowerCase()
  return areas.flatMap(({ id, roles }) =>
    Object.entries(roles)
      .filter(([, holders]) => holders.groups.some((group) => groups.has(group)) || (email !== undefined && holders.people.some((person) => person.toLowerCase() === email)))
      .map(([role]) => ({ area: id, role })),
  )
}
