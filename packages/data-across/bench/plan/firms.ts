/**
 * The company of `world.ts`, in which nobody knows by a number who some of the customers are in another source, and the number that is typed in may be wrong. Here the pairs are no list that somebody
 * gives: each record has a name, an address and a phone number, and a match has to find them by these, as it does for a real company.
 */
import type { MapEntries, MatchOfMap } from '@nexgile/agent-spec/asked'
import type { Row } from '../../src/join/index.ts'
import type { PairsOfMatches } from './one-database.ts'
import { pairedMap, pairsByChance, withMoves } from './world.ts'

/** Support and the one that leads, and that one and the third. `erp`, `crm`: who leads. `only`: Support has no number of the others at all. */
export type MatchedKind = 'erp' | 'crm' | 'only'
export interface MatchedCompany {
  /** With the matches at the things, as a question has it. */
  map: MapEntries
  /** Each with what it compares, as the map has it. */
  matches: Array<MatchOfMap & { compare: Array<{ as: string; from: [string]; to: [string] }> }>
  rows: Record<string, Row[]>
  /** What they have to find. */
  pairs: PairsOfMatches
}

const COMPARED = { name: 'name', street: 'street', postalCode: 'zip', town: 'town', phone: 'phone' } as const
const [NAMES, KINDS, STREETS, TOWNS] = [
  ['Aurich', 'Bergmann', 'Calder', 'Dornbach', 'Eilers', 'Falkner', 'Grothe', 'Hartung', 'Immel', 'Jessen', 'Kolbe', 'Lammers', 'Marquardt', 'Nissen', 'Oberle', 'Pohlmann', 'Quandt', 'Rademacher', 'Siebert', 'Tiedemann'],
  ['Leuchten', 'Elektrik', 'Bau', 'Technik', 'Handel', 'Werkzeuge', 'Druck', 'Logistik', 'Garten', 'Metall', 'Glas', 'Holz', 'Papier', 'Textil', 'Chemie'], ['Haupt', 'Linden', 'Markt', 'Bahnhof', 'Garten', 'Ring', 'Tal'], ['Berlin', 'Hamburg', 'Kassel', 'Ulm', 'Trier'],
] as const
/** As one system writes a company and its address, and as the other one does. */
const firm = (n: number, isOther: boolean): string[] => [
  `${NAMES[n % 20]} ${KINDS[Math.floor(n / 20) % 15]} ${isOther ? 'Gesellschaft mbH' : 'GmbH'}`, `${STREETS[n % 7]}${isOther ? 'straße' : 'str.'} ${1 + (n % 90)}`, String(10_000 + n * 131), TOWNS[n % 5]!, `${isOther ? '0' : '+49 '}30 ${5_000_000 + n * 7_919}`,
]

/** `rows`: of `threeSources`. Customers move here too. */
export function matchedCompany(kind: MatchedKind, rows: Readonly<Record<string, readonly Row[]>>, seed: number): MatchedCompany {
  const moved = withMoves(rows, seed)
  const { map, matches } = pairedMap(kind === 'crm' ? 'crm' : 'erp', kind === 'only')
  const own = structuredClone(map)
  const all = Object.fromEntries(Object.entries(moved).map(([id, lines]) => [id, lines.map((line) => [...line])]))
  // where nothing says which of two records counts, it is the one with the most in it, and the answer says so. The one database knows nothing of that
  const pairs = Object.fromEntries(Object.entries(pairsByChance(moved, matches, seed)).map(([id, found]) => [id, kind === 'only' ? found.filter(({ to }, at) => found.findIndex((other) => other.to === to) === at) : found]))
  let next = 0
  const compared = matches.map(({ id, from, to }, at) => {
    const firms = new Map(all[to.object]!.map(([key]) => [key!, next++]))
    const partner = new Map(pairs[id]!.map((pair) => [pair.from, firms.get(pair.to)!]))
    // who has no partner is a company that stands nowhere else
    for (const line of all[from.object]!) line.push(...firm(partner.get(line[0]!) ?? next++, true))
    for (const line of all[to.object]!) line.push(...firm(firms.get(line[0]!)!, false))
    const nameOf = (name: string): string => `${name}_${at + 1}`
    for (const object of [from.object, to.object]) for (const name of Object.values(COMPARED)) Object.assign(own.objects[object]!.fields, { [nameOf(name)]: { type: 'string', title: nameOf(name), nullable: true, agents_may: ['show', 'group', 'join'] } })
    return Object.entries(COMPARED).map(([as, name]) => ({ as, from: [nameOf(name)] as [string], to: [nameOf(name)] as [string] }))
  })
  return { map: own, matches: matches.map((match, at) => ({ ...match, compare: compared[at]! })), rows: all, pairs }
}
