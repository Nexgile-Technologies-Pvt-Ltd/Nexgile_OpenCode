/** Which rights the actions of a system need, and what of them an account does not have. */
import { type ActionDescription, type AppDescription, rightsOf } from '../schema/index.ts'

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

/** What is open with these settings: "everything" leaves out what an area has to name (`when_named`). */
export function openIn({ actions: all }: Pick<AppDescription, 'actions'>, { actions, starts }: Chosen): Chosen {
  const named = actions === null && Object.values(all).some((one) => one.when_named)
  return { actions: named ? new Set(Object.keys(all).filter((id) => !all[id]!.when_named)) : actions, starts }
}

/** What of a connection its rights depend on. */
export interface SignedInAs {
  /** A program signs in without a person: some rights have other names then, and some do not exist. */
  isProgram?: boolean
  /** The settings name mailboxes beside the one of the account, or for a program (`acts_for`). */
  hasMailboxes?: boolean
}
type Needing = Pick<ActionDescription, 'right' | 'right_with'> & Partial<Pick<ActionDescription, 'person_only'>>

/** The name that a right has for a program. Null: only a person can have it. */
export const ofProgram = ({ rights }: Rights, right: string): string | null => {
  const name = Object.hasOwn(rights, right) ? rights[right]!.of_program : undefined
  return name === undefined ? right : name
}

/** A program without a person can never do this over there, whatever stands in the input. */
export const isForPeopleOnly = (app: Rights, { right, right_with: more = {}, person_only: only }: Needing): boolean =>
  only === true || [right, ...Object.values(more)].every((one) => rightsOf({ right: one }).some((name) => ofProgram(app, name) === null))

/** The fewest rights with which these actions and starts work, by the names that they have for whoever signs in. An id that the system does not have needs none. */
export function rightsNeeded(app: Pick<AppDescription, 'rights' | 'actions' | 'starts' | 'fields_of' | 'acts_for'>, chosen: Chosen = { actions: null, starts: null }, { isProgram = false, hasMailboxes = false }: SignedInAs = {}): string[] {
  const { actions, starts } = openIn(app, chosen)
  const of = <One,>(all: Readonly<Record<string, One>>, some: ReadonlySet<string> | null) => Object.entries(all).filter(([id]) => some === null || some.has(id)).map(([, one]) => one)
  const used = of(app.actions, actions)
  // somebody has to say which fields the company has added
  const looks = app.fields_of !== undefined && used.some((one) => one.own_fields !== undefined) ? [app.fields_of] : []
  const all = [...used, ...looks, ...of(app.starts ?? {}, starts)].flatMap(({ right, right_with: more = {}, person_only }: Needing): string[] => {
    if (isProgram && person_only) return []
    const mailbox = app.acts_for?.field
    const isForMailbox = mailbox !== undefined && Object.hasOwn(more, mailbox)
    return [
      // a program has no mailbox of its own, so it needs the right for one of the others or none
      ...(isProgram && isForMailbox ? [] : rightsOf({ right })),
      ...Object.entries(more).flatMap(([field, one]) => (field === mailbox && !hasMailboxes ? [] : rightsOf({ right: one }))),
    ]
  })
  const fewest = fewestRights(app, all)
  if (!isProgram) return fewest
  // two rights of a person can be one for a program, and a larger one holds the smaller ones under their names there
  const names = [...new Set(fewest.flatMap((one) => ofProgram(app, one) ?? []))]
  const held = new Set(names.flatMap((name) => [...withSmaller(app, name)].filter((one) => one !== name).map((one) => ofProgram(app, one))))
  return names.filter((name) => !held.has(name)).sort()
}

/** What the smaller key opens that the page asks for first. Null: there is no such one. */
export function openedByFirst(app: Pick<AppDescription, 'rights' | 'actions' | 'sign_in'>): string[] | null {
  const { first } = app.sign_in.key ?? {}
  if (first === undefined) return null
  return Object.entries(app.actions).filter(([, action]) => !action.when_named && missingRights(app, rightsOf(action), first.rights).length === 0).map(([id]) => id)
}

/** What one call needs, by what its input says. The names are those of the catalogue. */
export function rightsFor({ right, right_with: more = {} }: Needing, input: Readonly<Record<string, unknown>>): string[] {
  const others = Object.entries(more).filter(([field]) => Object.hasOwn(input, field) && input[field] !== null && input[field] !== '')
  return others.length === 0 ? rightsOf({ right }) : [...new Set(others.flatMap(([, one]) => rightsOf({ right: one })))]
}

/** Those of these rights that an account with `all` has: itself, or in a larger one. */
export const rightsThereOf = (app: Rights, some: readonly string[], all: readonly string[]): string[] => some.filter((one) => all.some((other) => withSmaller(app, other).has(one)))

/**
 * The rights with which one action asks, out of those that a connection asks for as a whole: each one itself, or the larger one that stands for it. A
 * service that compares the words knows only those.
 */
export const rightsOutOf = (app: Rights, needed: readonly string[], all: readonly string[]): string[] => fewestRights(app, needed.map((one) => (all.includes(one) ? one : (all.find((other) => withSmaller(app, other).has(one)) ?? one))))

/** The rights as a service writes them into the answer with a token (RFC 6749, 3.3). Some put a comma between two. */
export const rightsIn = (scope: string): string[] => scope.split(/[\s,]+/).filter((one) => one !== '')

/**
 * What of `needed` is not there. Capitals and small letters are the same: services give a right back in other letters than it was asked for, and some
 * with their own address in front of it (`told_after`).
 */
export function missingRights(app: Rights & Partial<Pick<AppDescription, 'sign_in'>>, needed: Iterable<string>, granted: Iterable<string>): string[] {
  const small = (text: string) => text.toLowerCase()
  const front = small(app.sign_in?.consent?.told_after ?? '')
  const bare = (text: string) => (front !== '' && small(text).startsWith(front) ? small(text).slice(front.length) : small(text))
  const names = new Map(Object.keys(app.rights).map((name) => [small(name), name]))
  const has = new Set([...granted].map(bare).flatMap((one) => [one, ...[...withSmaller(app, names.get(one) ?? one)].map(small)]))
  return [...new Set(needed)].filter((one) => !has.has(small(one)))
}

/** What whoever registers the program of a connection, or makes its key, has to know of the rights. */
export interface RightsThere {
  /** `asked`: the system is asked for them when somebody agrees. `given`: whoever registers the program gives them to it. `of_key`: the key has to have them, or the account to which it belongs. */
  how: 'asked' | 'given' | 'of_key'
  rights: string[]
}

/** Null: there are none, or this way of signing in says itself what it needs, such as a service account. */
export function rightsThere(app: Pick<AppDescription, 'rights' | 'actions' | 'starts' | 'fields_of' | 'acts_for' | 'sign_in'>, way: string, chosen?: Chosen): RightsThere | null {
  const { key, consent } = app.sign_in
  const some = (how: RightsThere['how'], rights: string[]): RightsThere | null => (rights.length === 0 ? null : { how, rights })
  // a key that may do all that its owner may needs nothing but an owner who may
  if (way === 'key') return key === undefined || key.rights === 'all' ? null : some('of_key', rightsNeeded(app, chosen))
  // a program that reaches every mailbox has a list of its own, with a warning
  if (way === 'program' || way === 'certificate') return app.acts_for === undefined ? some('given', rightsNeeded(app, chosen, { isProgram: true })) : null
  if ((way !== 'area' && way !== 'person') || consent === undefined) return null
  if (consent.asks_rights === false) return some('given', rightsNeeded(app, chosen))
  // one right for all, which can have the name of the site in it: then its short name says more
  if (consent.scope !== undefined && !consent.scope.includes('${')) return some('asked', rightsIn(consent.scope))
  return some('asked', [...new Set([...(consent.always ?? []), ...rightsNeeded(app, chosen)])])
}
