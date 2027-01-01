/**
 * DRF-1 (#2446): what the programs find in one source: its tables with their keys, the links between them, each tried against the values, what belongs in no map, and two tables that hold the
 * same things. It is the draft of Studio (`draftFromDatabase`), with what a company with several sources needs beside it.
 */
import type { ProposeLimits } from '../across/propose.ts'
import type { Source } from '../across/profile.ts'
import { type DatabaseReader, placeOf, type TableDescription, tableKey } from '../from-sql/describe.ts'
import { type DatabaseDrafts, type DraftProgress, draftFromDatabase, type DraftStep } from '../from-sql/draft.ts'
import { isNamedLikeCopy, noObjectAmong } from '../from-sql/objects.ts'
import { type Double, doublesIn } from './doubles.ts'
import { inOrder, type LeftOut, namedBy, whyNotWorth } from './worth.ts'

export interface DraftSource extends Source {
  /** What the map calls it: `crm`. */
  connection: string
  /** What people of the company wrote about it. */
  about?: string
  reader: DatabaseReader
  /** Views that only count, by their places: the query of each says so. They are places of numbers (DRF-2), and no things. */
  counting?: ReadonlySet<string>
}

export interface Inside {
  drafts: DatabaseDrafts
  /** In the order of their places. One that is `same_as` another is among `drafts` all the same, and nobody proposes it. */
  leftOut: LeftOut[]
  doubles: Double[]
  /** The doubles with those that the map has decided already. Keep it to go on after a break. */
  compared: readonly Double[]
  /** Tables that nobody looked at, because there were too many: the next draft can begin with them. */
  later: string[]
}
export interface InsideOptions extends Pick<ProposeLimits, 'atOnce' | 'time'> {
  /** Year-month-day. */
  today: string
  /** Places of tables that the map has already. They are the other end of links and are not chosen again. */
  known?: ReadonlySet<string>
  /** Places of tables that are looked at whatever their name says, and beside the `most` others: somebody asked for them. */
  also?: ReadonlySet<string>
  /** Tables that are looked at, without those that the map has. */
  most?: number
  /** What the comparison of the tables with each other said before (`Inside.compared`), so that it is not made again. */
  compared?: readonly Double[]
  progress?: DraftProgress
  save?(progress: DraftProgress): void | Promise<void>
  report?(step: DraftStep | 'doubles', done: number, of: number): void
  signal?: AbortSignal
}
export const MOST_TABLES = 300

export async function lookInside(source: DraftSource, { today, known = new Set(), also = new Set(), most = MOST_TABLES, compared, atOnce = 4, time, progress, save, report, signal }: InsideOptions): Promise<Inside> {
  const isNone = noObjectAmong(source.tables)
  const declared = namedBy(source.tables, [])
  const leftOut: LeftOut[] = []
  const wanted: TableDescription[] = []
  for (const table of source.tables) {
    const place = placeOf(table)
    if (known.has(place) || also.has(place)) { wanted.push(table); continue }
    const why = isNone(table) ?? (source.counting?.has(place) ? 'ready_made' : whyNotWorth(table, (declared.get(place) ?? 0) > 0))
    // whether it is ready made can only be said of sums that nobody leads to. What the values say about that is asked below
    if (why !== null) leftOut.push({ table: place, why }); else wanted.push(table)
  }
  const isSure = (table: TableDescription) => known.has(placeOf(table)) || also.has(placeOf(table))
  const fresh = inOrder(wanted.filter((table) => !isSure(table)))
  const chosen = new Set([...wanted.filter(isSure), ...fresh.slice(0, most)])
  const later = fresh.slice(most).map(placeOf)

  const drafts = await draftFromDatabase({
    reader: source.reader, tables: [...chosen].map(({ schema, name }) => ({ schema, name })), atOnce, ...(progress && { progress }), ...(save && { save }), ...(report && { report }), ...(signal && { signal }),
  })
  signal?.throwIfAborted()
  for (const one of drafts.leftOut) leftOut.push({ table: one.table, why: one.why })
  const own: Source = { ...source, tables: drafts.tables, links: drafts.links }
  const copies = new Set(drafts.tables.filter(isNamedLikeCopy))
  if (!compared) report?.('doubles', 0, 1)
  const doubles = compared ?? await doublesIn({ ...own, tables: drafts.tables.filter((table) => !copies.has(table)) }, { today, atOnce, ...(time !== undefined && { time }) })
  signal?.throwIfAborted()
  // of two, the one that the map has is the one that counts: a person decided that, and is not asked again
  const open: Double[] = []
  for (const double of doubles) {
    const [first, other] = [placeOf(double.first), placeOf(double.other)]
    if (!known.has(first) && !known.has(other)) open.push(double)
    else if (!known.has(first) || !known.has(other)) leftOut.push(known.has(first) ? { table: other, why: 'same_as', instead: first } : { table: first, why: 'same_as', instead: other })
  }
  return { drafts, leftOut: leftOut.sort((a, b) => (a.table < b.table ? -1 : 1)), doubles: open, compared: doubles, later }
}

/** A source without some of its tables, as `proposeThings` takes it, with the links that were found inside of it. A column that leads to a table which is gone leads to no other source either. */
export function without(source: DraftSource, { drafts }: Pick<Inside, 'drafts'>, out: ReadonlySet<string>): DraftSource {
  const isIn = (table: { schema: string; name: string }) => !out.has(placeOf(table))
  const keys = new Map(drafts.tables.map((table) => [tableKey(table), table]))
  return { ...source, tables: source.tables.flatMap((table) => (isIn(table) && keys.has(tableKey(table)) ? [keys.get(tableKey(table))!] : [])), links: drafts.links.filter(({ from }) => isIn(from)) }
}
