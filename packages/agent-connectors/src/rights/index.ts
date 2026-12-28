/** Which rights the actions of a system need, and what of them an account does not have. */
import { type AppDescription, rightsOf } from '../schema/index.ts'

type Rights = Pick<AppDescription, 'rights'>

/** This right and the smaller ones that it has in it, however deep. */
function withSmaller({ rights }: Rights, right: string, seen = new Set<string>()): Set<string> {
  if (seen.has(right)) return seen
  seen.add(right)
  for (const one of (Object.hasOwn(rights, right) ? rights[right]!.includes : undefined) ?? []) withSmaller({ rights }, one, seen)
  return seen
}

/** The fewest rights with which all of these work: one that another one has in it is not asked for. */
export function fewestRights(app: Rights, needed: Iterable<string>): string[] {
  const all = [...new Set(needed)]
  return all.filter((one) => !all.some((other) => other !== one && withSmaller(app, other).has(one) && !(withSmaller(app, one).has(other) && other > one))).sort()
}

/** Actions and starts of a system, by their ids. Null: all of them. */
export interface Chosen {
  actions: ReadonlySet<string> | null
  starts: ReadonlySet<string> | null
}

/** The fewest rights with which these actions and starts work. An id that the system does not have needs none. */
export function rightsNeeded(app: Pick<AppDescription, 'rights' | 'actions' | 'starts' | 'fields_of'>, { actions, starts }: Chosen = { actions: null, starts: null }): string[] {
  const of = <One,>(all: Readonly<Record<string, One>>, chosen: ReadonlySet<string> | null) => Object.entries(all).filter(([id]) => chosen === null || chosen.has(id)).map(([, one]) => one)
  const used = of(app.actions, actions)
  // somebody has to say which fields the company has added
  const looks = app.fields_of !== undefined && used.some((one) => one.own_fields !== undefined) ? [app.fields_of] : []
  return fewestRights(app, [...used, ...looks, ...of(app.starts ?? {}, starts)].flatMap(rightsOf))
}

/**
 * The rights with which one action asks, out of those that a connection asks for as a whole: each one itself, or the larger one that stands for it. A
 * service that compares the words knows only those.
 */
export const rightsOutOf = (app: Rights, needed: readonly string[], all: readonly string[]): string[] => fewestRights(app, needed.map((one) => (all.includes(one) ? one : (all.find((other) => withSmaller(app, other).has(one)) ?? one))))

/** The rights as a service writes them into the answer with a token (RFC 6749, 3.3). Some put a comma between two. */
export const rightsIn = (scope: string): string[] => scope.split(/[\s,]+/).filter((one) => one !== '')

/** What of `needed` is not there. Capitals and small letters are the same: services give a right back in other letters than it was asked for. */
export function missingRights(app: Rights, needed: Iterable<string>, granted: Iterable<string>): string[] {
  const small = (text: string) => text.toLowerCase()
  const names = new Map(Object.keys(app.rights).map((name) => [small(name), name]))
  const has = new Set([...granted].flatMap((one) => [small(one), ...[...withSmaller(app, names.get(small(one)) ?? one)].map(small)]))
  return [...new Set(needed)].filter((one) => !has.has(small(one)))
}
