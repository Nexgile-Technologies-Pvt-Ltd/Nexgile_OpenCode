/**
 * DRF-1 (#2446): two tables of one source that could both be the true one: `KNA1`, the customers of today, and `CUST_ALL`, a list that nobody has looked after since 2023. No program can
 * know which of them counts, so a person is asked, with what was counted beside it.
 *
 * It is the comparison of ONE-1 (`proposeThings`) with each table as a source of its own: the same keys, the same people and towns behind them, and what speaks against it.
 */
import type { Judged } from '../across/judge.ts'
import { type LeadReason, proposeThings, type ProposeLimits } from '../across/propose.ts'
import type { Source } from '../across/profile.ts'
import { aboutOf } from '../across/words.ts'
import { columnOf, placeOf, type TableDescription } from '../from-sql/describe.ts'
import type { DatabaseDrafts } from '../from-sql/draft.ts'
import { decideLinks, linkName, type LinkGuess, type TableLink } from '../from-sql/links.ts'
import type { DraftSource } from './inside.ts'
import { namedBy } from './worth.ts'

export interface Double {
  /** The one that fits better, by what was counted: others lead to it, it has more, or rows still come. */
  first: TableDescription
  other: TableDescription
  /** Why it is the first one. */
  leads: LeadReason[]
  judged: Judged
}
/** So many tables of one source are called by the same word at most. More of them are parts of something, and no two of a kind. */
const MOST_ALIKE = 4
const MOST_PAIRS = 24

/** Tables of one source with the same word for what they hold: each two of them. Those with other tables behind them come first. */
export function alikeIn({ tables, links = [] }: Pick<Source, 'tables' | 'links'>): [TableDescription, TableDescription][] {
  const named = namedBy(tables, links)
  const byThing = new Map<number, TableDescription[]>()
  for (const table of tables) {
    const { things, parts, notReal } = aboutOf(table.name, table.comment)
    if (!table.readable || things.length === 0 || parts.length > 0 || notReal !== null) continue
    byThing.set(things[0]!, [...(byThing.get(things[0]!) ?? []), table])
  }
  const linked = new Set(links.flatMap(({ from, to }) => [`${placeOf(from)} ${placeOf(to)}`, `${placeOf(to)} ${placeOf(from)}`]))
  for (const table of tables) for (const { to } of table.foreignKeys) linked.add(`${placeOf(table)} ${placeOf(to)}`).add(`${placeOf(to)} ${placeOf(table)}`)
  return [...byThing.values()].filter((same) => same.length <= MOST_ALIKE).flatMap((same) => {
    const sorted = [...same].sort((a, b) => (named.get(placeOf(b)) ?? 0) - (named.get(placeOf(a)) ?? 0) || (b.rows.count ?? 0) - (a.rows.count ?? 0))
    // one that leads to the other belongs to it: a contact of a customer is no second customer
    return sorted.flatMap((first, at) => sorted.slice(at + 1).filter((other) => !linked.has(`${placeOf(first)} ${placeOf(other)}`)).map((other): [TableDescription, TableDescription] => [first, other]))
  }).slice(0, MOST_PAIRS)
}

export async function doublesIn(source: Source, limits: ProposeLimits & { today: string; now?: () => number }): Promise<Double[]> {
  const found: Double[] = []
  const out = new Set<TableDescription>()
  const links = source.links ?? []
  for (const pair of alikeIn(source)) {
    if (pair.some((table) => out.has(table))) continue
    // each of them knows which tables lead to it, whatever the other one is
    const sides = pair.map((table, at): Source => ({ ...source, name: String(at), tables: [table], links: [...links, ...source.tables.flatMap((from) => from.foreignKeys.map((key) => ({ from, to: key.to })))].filter(({ to }) => placeOf(to) === placeOf(table)) as Source['links'] }))
    const { things: [thing] } = await proposeThings(sides, { ...limits, pairs: 1 })
    if (!thing || thing.parts.length < 2) continue
    const [lead, second] = thing.parts as [typeof thing.parts[number], typeof thing.parts[number]]
    out.add(second.table)
    found.push({ first: lead.table, other: second.table, leads: thing.leads, judged: second.judged! })
  }
  return found
}

/**
 * A person said that the other one of two tables counts. Everything that led to `gone` is tried against `instead`, whose key has the same values: what holds leads there. Of a column that could lead
 * to both of them nothing has to be tried.
 */
export async function linksInstead({ reader }: Pick<DraftSource, 'reader'>, { tables, links, questions }: Pick<DatabaseDrafts, 'tables' | 'links' | 'questions'>, gone: string, instead: string): Promise<TableLink[]> {
  const table = tables.find((one) => placeOf(one) === instead)
  if (!table) return []
  const doubtful = questions.flatMap(({ links: both = [] }) => both)
  const has = new Set([...links, ...doubtful].map(linkName))
  const moved: TableLink[] = []
  for (const link of [...links, ...doubtful]) {
    if (placeOf(link.to) !== gone || placeOf(link.from) === instead) continue
    const same = link.to.columns.map((name) => columnOf(table, name)?.name ?? table.columns.find((column) => column.name.toLowerCase() === name.toLowerCase())?.name)
    const key = same.every((name) => name !== undefined) ? (same as string[]) : table.primaryKey?.length === link.to.columns.length ? table.primaryKey : null
    if (key === null) continue
    const to = { schema: table.schema, name: table.name, columns: [...key] }
    if (has.has(linkName({ from: link.from, to }))) continue
    const guess: LinkGuess = { from: link.from, to, about: link.from.columns.join(', '), reason: link.reason ?? 'same', ...(link.when && { when: link.when }), ...(link.role && { role: link.role }) }
    moved.push(...decideLinks(tables, [], [{ guess, matches: await reader.matches({ from: link.from, to, ...(link.when && { when: link.when }) }) }]).links)
  }
  return moved
}
