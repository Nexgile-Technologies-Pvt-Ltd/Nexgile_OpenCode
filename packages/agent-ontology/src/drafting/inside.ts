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
  reader: DatabaseReader
}

export interface Inside {
  drafts: DatabaseDrafts
  /** In the order of their places. */
  leftOut: LeftOut[]
  doubles: Double[]
  /** Tables that nobody looked at, because there were too many: the next draft can begin with them. */
  later: string[]
}
export interface InsideOptions extends Pick<ProposeLimits, 'atOnce' | 'time'> {
  /** Year-month-day. */
  today: string
  /** Places of tables that the map has already. They are the other end of links and are not chosen again. */
  known?: ReadonlySet<string>
  /** Tables that are looked at, without those that the map has. */
  most?: number
  progress?: DraftProgress
  save?(progress: DraftProgress): void | Promise<void>
  report?(step: DraftStep | 'doubles', done: number, of: number): void
  signal?: AbortSignal
}
export const MOST_TABLES = 300

export async function lookInside(source: DraftSource, { today, known = new Set(), most = MOST_TABLES, atOnce = 4, time, progress, save, report, signal }: InsideOptions): Promise<Inside> {
  const isNone = noObjectAmong(source.tables)
  const declared = namedBy(source.tables, [])
  const leftOut: LeftOut[] = []
  const wanted: TableDescription[] = []
  for (const table of source.tables) {
    const place = placeOf(table)
    if (known.has(place)) { wanted.push(table); continue }
    const why = isNone(table) ?? whyNotWorth(table, (declared.get(place) ?? 0) > 0)
    // whether it is ready made can only be said of sums that nobody leads to. What the values say about that is asked below
    if (why !== null) leftOut.push({ table: place, why }); else wanted.push(table)
  }
  const fresh = inOrder(wanted.filter((table) => !known.has(placeOf(table))))
  const chosen = new Set([...wanted.filter((table) => known.has(placeOf(table))), ...fresh.slice(0, most)])
  const later = fresh.slice(most).map(placeOf)

  const drafts = await draftFromDatabase({
    reader: source.reader, tables: [...chosen].map(({ schema, name }) => ({ schema, name })), atOnce, ...(progress && { progress }), ...(save && { save }), ...(report && { report }), ...(signal && { signal }),
  })
  signal?.throwIfAborted()
  for (const one of drafts.leftOut) leftOut.push({ table: one.table, why: one.why })
  const own: Source = { ...source, tables: drafts.tables, links: drafts.links }
  report?.('doubles', 0, 1)
  const doubles = await doublesIn({ ...own, tables: drafts.tables.filter((table) => !isNamedLikeCopy(table)) }, { today, atOnce, ...(time !== undefined && { time }) })
  signal?.throwIfAborted()
  // two that the map has both were decided by a person
  const open = doubles.filter(({ first, other }) => !(known.has(placeOf(first)) && known.has(placeOf(other))))
  return { drafts, leftOut: leftOut.sort((a, b) => (a.table < b.table ? -1 : 1)), doubles: open, later }
}

/** A source without some of its tables, as `proposeThings` takes it, with the links that were found inside of it. */
export function without(source: DraftSource, { drafts }: Pick<Inside, 'drafts'>, out: ReadonlySet<string>): DraftSource {
  const isIn = (table: { schema: string; name: string }) => !out.has(placeOf(table))
  const keys = new Map(drafts.tables.map((table) => [tableKey(table), table]))
  return { ...source, tables: source.tables.flatMap((table) => (isIn(table) && keys.has(tableKey(table)) ? [keys.get(tableKey(table))!] : [])), links: drafts.links.filter(({ from, to }) => isIn(from) && isIn(to)) }
}
