/**
 * The days of an entry of the business map, for a run that is open longer than they are. A run keeps the release with which it began, and
 * the day in that release stays as it is, also after the owner has said in a new version that the entry holds for another year. So a day
 * that is over there is looked up in the release that new runs take now. It counts when that release has the same entry, approved, and
 * nothing about it is different but its days: then somebody has said yes to just this, for longer.
 */
import { isDeepStrictEqual } from 'node:util'
import { type Action, type AgentPackage, type BusinessObject, holdsOn, type Link, type Match, type MapThing, type MapWord, type PackageNumber, type Read, type Rule, type Validity, whyNotInUse } from '@nexgile/agent-spec/schema'

/** Where the release is that new runs of a package take. */
export interface ActivePackages {
  /** Null: there is none, or it cannot be read any more. */
  active(areaId: string, packageName: string): Promise<AgentPackage | null>
}

/** The kinds of entries on which a call can rest, each with its part of the package. */
export const ENTRY_KINDS = { object: 'objects', link: 'links', number: 'numbers', thing: 'things', match: 'matches', word: 'words', read: 'reads', rule: 'rules', action: 'actions' } as const
export type Kind = keyof typeof ENTRY_KINDS
type Entries = Pick<AgentPackage, (typeof ENTRY_KINDS)[Kind]>
type MapEntry = Action | BusinessObject | Link | Match | MapThing | MapWord | PackageNumber | Read | Rule

/** Whether `active` says that this approved entry of `own` can be used on this day. `entry`: its kind and its name, such as `rule/refund-allowed`. */
export function holdsByActive(own: Entries, active: Entries, entry: string, day: string): boolean {
  const [before, now] = [entryOf(own, entry), entryOf(active, entry)]
  return before?.state === 'approved' && now !== null && whyNotInUse(now, day) === null && isDeepStrictEqual(whatItDoes(before), whatItDoes(now))
}

/**
 * Why an entry that somebody approved cannot be used today, and what helps, for whoever reads why the step failed. Null: it holds. `active`:
 * the release that new runs take, asked for only when the days of `own` do not hold.
 */
export async function whyNotToday(own: Entries, entry: string, valid: Validity, day: string, active: () => Promise<Entries | null>): Promise<string | null> {
  if (holdsOn({ valid }, day)) return null
  const now = await active()
  if (now && holdsByActive(own, now, entry, day)) return null
  if (day < valid.from) return `It holds from ${valid.from} on, and it is ${day}.`
  const over = `It held until ${valid.until}, and it is ${day}.`
  const later = now && entryOf(now, entry)
  if (later && whyNotInUse(later, day) === null) return `${over} The version that is active now has it with a later day, but it says something else there too, so it does not count for a run that began before. A new run takes it.`
  return `${over} Its owner has to name a later day in a new version. When that one is active, this step can be tried again.`
}

function entryOf(pkg: Entries, entry: string): MapEntry | null {
  const at = entry.indexOf('/')
  const all: Readonly<Record<string, MapEntry>> = pkg[ENTRY_KINDS[entry.slice(0, at) as Kind]]
  const id = entry.slice(at + 1)
  return Object.hasOwn(all, id) ? all[id]! : null
}

/** All but who has approved it, for how long, whose it is and where it was read. The words stay in: a person and a model decide by them. */
const whatItDoes = ({ state: _state, approved: _approved, valid: _valid, owner: _owner, source: _source, ...does }: MapEntry) => {
  const table = 'table' in does && typeof does.table === 'object' ? does.table : undefined
  if (!table?.variants) return does
  // a variant has all of this of its own, and whether somebody has approved it is asked when it decides
  const of = table.variants.of.map(({ state: _is, approved: _by, owner: _whose, source: _from, ...variant }) => variant)
  return { ...does, table: { ...table, variants: { ...table.variants, of } } }
}
