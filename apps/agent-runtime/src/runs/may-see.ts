/** Who sees what of a case. */
import type { Role } from '@nexgile/agent-runtime/store'
import type { Caller } from '../http/caller.ts'
import type { Reader } from './others-data.ts'

/** Who sees the values of the cases of an area, but for those of `others-data.ts`. An approver sees those of what they decide, in the inbox. */
export const VALUES_FOR: readonly Role[] = ['operator', 'auditor']

/** The roles in the area, also those that only a package names. */
export function rolesOf(caller: Caller, area: string): ReadonlySet<string> {
  if (caller.kind === 'person') return caller.areas.get(area) ?? new Set()
  return new Set(caller.kind === 'access_key' && caller.area === area ? [caller.role] : [])
}

/** An auditor also sees what was read with the own access of a person. */
export const readerOf = (caller: Caller, area: string): Reader => ({ person: caller.kind === 'person' ? caller.id : null, isAuditor: rolesOf(caller, area).has('auditor') })

export function maySeeValues(caller: Caller, area: string): boolean {
  const roles = rolesOf(caller, area)
  return VALUES_FOR.some((role) => roles.has(role))
}
