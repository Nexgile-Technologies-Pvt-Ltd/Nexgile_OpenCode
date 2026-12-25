/** Who sees what of a case. */
import type { Role } from '@nexgile/agent-runtime/store'
import type { Caller } from '../http/caller.ts'

/** Who sees the values of the cases of an area. An approver sees those of what they decide, in the inbox. */
export const VALUES_FOR: readonly Role[] = ['operator', 'auditor']

/** The roles in the area, also those that only a package names. */
export function rolesOf(caller: Caller, area: string): ReadonlySet<string> {
  if (caller.kind === 'person') return caller.areas.get(area) ?? new Set()
  return new Set(caller.kind === 'access_key' && caller.area === area ? [caller.role] : [])
}

export function maySeeValues(caller: Caller, area: string): boolean {
  const roles = rolesOf(caller, area)
  return VALUES_FOR.some((role) => roles.has(role))
}
