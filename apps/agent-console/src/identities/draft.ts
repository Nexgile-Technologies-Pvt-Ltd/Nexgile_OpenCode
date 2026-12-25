/** Who answers for the agents and workflows of an area, what is wrong there, and what an administrator writes to change it. */
import type { Answer, CallInput } from '../api/client.ts'
import { API_ROUTES } from '../api/routes.ts'
import { daysFor } from '../keys/draft.ts'

export type Identities = Answer<'identities.list'>
type Identity = Identities['identities'][number]
export type NewIdentity = NonNullable<CallInput<'identities.put'>['body']>
type Key = Pick<Identity, 'kind' | 'package' | 'id'>

export interface Entry extends Key {
  /** Null: no active release has it any more. */
  title: string | null
  /** The systems that its active release uses, by the names of the package. */
  needs: readonly string[]
  /** Those of them that it may not use. */
  lacks: readonly string[]
  identity: Identity | null
  /** Others that use the same account of a system, by their titles. */
  shares: ReadonlyArray<{ account: string; with: string[] }>
}

/** `agent/refunds/clerk`, as it also stands in the address. */
export const nameOf = ({ kind, package: name, id }: Key): string => [kind, name, id].map(encodeURIComponent).join('/')

/** Everybody who has access or needs it, in one list. Whoever cannot work as they should comes first. */
export function entriesOf({ identities, missing, shared }: Identities): Entry[] {
  const lacks = new Map(missing.map((one) => [nameOf(one), one]))
  const all: Array<Omit<Entry, 'shares'>> = [
    ...identities.map((identity) => ({ kind: identity.kind, package: identity.package, id: identity.id, title: identity.title, needs: identity.needs, lacks: lacks.get(nameOf(identity))?.connections ?? [], identity })),
    ...missing.filter((one) => !identities.some((identity) => nameOf(identity) === nameOf(one))).map(({ connections, ...one }) => ({ ...one, needs: connections, lacks: connections, identity: null })),
  ]
  const titles = new Map(all.map((one) => [nameOf(one), one.title ?? one.id]))
  const sharesOf = (one: Key): Entry['shares'] =>
    shared
      .filter(({ usedBy }) => usedBy.some((user) => nameOf(user) === nameOf(one)))
      .map(({ account, usedBy }) => ({ account, with: usedBy.filter((user) => nameOf(user) !== nameOf(one)).map((user) => titles.get(nameOf(user)) ?? user.id) }))
  const isWell = ({ identity, lacks: left }: Pick<Entry, 'identity' | 'lacks'>): number => Number(identity?.state === 'active' && left.length === 0)
  return all.map((one) => ({ ...one, shares: sharesOf(one) })).sort((a, b) => isWell(a) - isWell(b) || (a.title ?? a.id).localeCompare(b.title ?? b.id) || (nameOf(a) < nameOf(b) ? -1 : 1))
}

/** So long before the last day, the page says that it is near. The operators hear of it on the same day. */
const NEAR_DAYS = 14
export function isNearTheEnd(until: string, now: Date): boolean {
  const [today, last] = [daysFor(now).least, until].map(Date.parse) as [number, number]
  return last >= today && last - today < NEAR_DAYS * 86_400_000
}

export interface AccessDraft {
  /** The id of a person. */
  sponsor: string
  /** `2027-06-30` */
  until: string
  /** By the name of the package: the connection of the area that stands behind it. Empty: no access. */
  accounts: Readonly<Record<string, string>>
}
/** In the order of the form: the first one with a problem gets the focus. */
export const ACCESS_FIELDS = ['sponsor', 'until', 'connections'] as const
export type AccessField = (typeof ACCESS_FIELDS)[number]

/** What stands in the form at the beginning. `known`: the connections of the area. */
export function draftOf({ identity, needs }: Pick<Entry, 'identity' | 'needs'>, known: readonly string[], now: Date): AccessDraft {
  const { least, most } = daysFor(now)
  const has = new Map(Object.entries(identity?.connections ?? {}))
  // Mostly the area calls a system as the package does
  const accountOf = (name: string): string => has.get(name) ?? (known.includes(name) ? name : '')
  return {
    sponsor: identity?.sponsor.isHere ? identity.sponsor.id : '',
    until: identity && identity.until >= least ? identity.until : most,
    accounts: Object.fromEntries([...new Set([...needs, ...has.keys()])].sort().map((name) => [name, accountOf(name)])),
  }
}

/** The request, or the fields that are missing. `seen`: when the entry was changed last that the person had before them. */
export function bodyOf({ sponsor, until, accounts }: AccessDraft, seen: string | null, now: Date): { body: NewIdentity } | { missing: AccessField[] } {
  const { least, most } = daysFor(now)
  const given = Object.entries(accounts).filter(([, account]) => account !== '')
  const wrong: Record<AccessField, boolean> = {
    sponsor: sponsor === '',
    until: !/^\d{4}-\d{2}-\d{2}$/.test(until) || until < least || until > most,
    // whoever shall have nothing at all gets it by "take away"
    connections: given.length === 0 && Object.keys(accounts).length > 0,
  }
  const missing = ACCESS_FIELDS.filter((field) => wrong[field])
  return missing.length > 0 ? { missing } : { body: { sponsor, until, connections: Object.fromEntries(given), seen } }
}

/** Whether an entry of the list is what a form sent, and was written after what the person had before them. */
export const isAsSent = ({ sponsor, until, connections, changedAt }: NonNullable<Entry['identity']>, sent: NewIdentity): boolean =>
  changedAt !== sent.seen && sponsor.id === sent.sponsor && until === sent.until && JSON.stringify(Object.entries(connections).sort()) === JSON.stringify(Object.entries(sent.connections).sort())

/** The fields of the form that the Runtime did not take. */
export const accessFieldsNamed = (fields: ReadonlyArray<{ field: string }>): AccessField[] => ACCESS_FIELDS.filter((name) => fields.some(({ field }) => field === name || field.startsWith(`${name}.`)))

/** Who gets the buttons. The Runtime decides with each request. */
export const mayGiveAccess = (roles: readonly string[]): boolean => (API_ROUTES['identities.put'].roles as readonly string[]).some((role) => roles.includes(role))
