/** Who sees what of a case. */
import { SEES_VALUES } from '@nexgile/agent-runtime/people'
import { ROLES, type RunFilter } from '@nexgile/agent-runtime/store'
import { type Caller, isProgramKey } from '../http/caller.ts'
import type { Reader } from './others-data.ts'

/** Who sees the values of the cases of an area, but for those of `others-data.ts`. An approver sees those of what they decide, in the inbox. */
export const VALUES_FOR = SEES_VALUES

/** Who may use every start of the area. Others use those that are open to a role of theirs (`open_to`). */
export const MAY_START = ['operator', 'builder'] as const

/** The roles in the area, also those that only a package names. */
export function rolesOf(caller: Caller, area: string): ReadonlySet<string> {
  if (caller.kind === 'person') return caller.areas.get(area) ?? new Set()
  return new Set(caller.kind === 'access_key' && caller.area === area ? [caller.role] : [])
}

/** Whoever has a role of the Runtime sees every run of the area, and what starts them. */
export const seesAllRuns = (caller: Caller, area: string): boolean => {
  const roles = rolesOf(caller, area)
  return ROLES.some((role) => roles.has(role))
}

/**
 * The runs that a caller sees. A role that only a package names, such as `employee`, shows the runs in the name of its person and no others (#1617), and a key
 * that was made for one example those that it has begun itself (TLK-3).
 */
export const runsOf = (caller: Caller, area: string): Pick<RunFilter, 'forPerson' | 'begunBy'> => (seesAllRuns(caller, area) ? {} : isProgramKey(caller) ? { begunBy: caller.id } : { forPerson: caller.kind === 'person' ? caller.id : '' })

/** An auditor also sees what was read with the own access of a person. */
export const readerOf = (caller: Caller, area: string): Reader => ({ person: caller.kind === 'person' ? caller.id : null, isAuditor: rolesOf(caller, area).has('auditor') })

export function maySeeValues(caller: Caller, area: string): boolean {
  const roles = rolesOf(caller, area)
  return VALUES_FOR.some((role) => roles.has(role))
}
