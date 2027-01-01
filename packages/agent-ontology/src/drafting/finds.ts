/**
 * DRF-1 (#2446): what was found in one source, as drafts for the map of the company. What the map has from the same place, or what a person took out of it, is not drafted again: a second
 * look after weeks brings only what is new.
 */
import type { EntryContent, BusinessMap } from '../entry/entry.ts'
import { freeId, idFrom, takenIds } from '../entry/map.ts'
import { originOf, type Find } from '../entry/merge.ts'
import { placeOf, tableKey, type TableDescription } from '../from-sql/describe.ts'
import type { DatabaseDrafts } from '../from-sql/draft.ts'
import { Names } from '../from-sql/names.ts'
import { linkedColumns, linkFind, objectDraft, type TableMeaning } from '../from-sql/objects.ts'
import type { TableLink } from '../from-sql/links.ts'

export type InsideFind = Find & { kind: 'object' | 'link' }
export interface InsideFinds {
  objects: { table: string; find: InsideFind }[]
  links: { link: TableLink; find: InsideFind }[]
  /** Links that nobody could write: the object or the field of one end is not in the map. */
  withoutEnd: string[]
}
export interface FindOptions {
  /** What the map calls the source. */
  connection: string
  /** As the person knows it. */
  map: BusinessMap
  at: string
  /** The tables that are drafted now, by their places. Without it, all of them. */
  only?: ReadonlySet<string>
  /** What a model said about a table, by its `tableKey`. */
  meanings?: ReadonlyMap<string, TableMeaning>
  /** Whoever found a link that a model proposed. */
  model?: { model: string; prompt: string } | null
  links?: readonly TableLink[]
}

/** `["object","database","crm","public.accounts",""]`, for the entries of the map, and for those that a person took out of it. */
const originsOf = (map: BusinessMap): Set<string> => new Set([...map.entries.flatMap((entry) => entry.origin ?? originOf(entry.kind, entry.content) ?? []), ...map.removed.flatMap(({ origin }) => origin ?? [])])

/** The objects of the map for the tables of this source, by their places. */
export function objectsIn(map: BusinessMap, connection: string, tables: readonly TableDescription[]): Map<string, EntryContent> {
  const found = new Map<string, EntryContent>()
  const places = new Map(tables.map((table) => [placeOf(table), table]))
  for (const { kind, content } of map.entries) {
    if (kind !== 'object') continue
    for (const one of Array.isArray(content.source) ? content.source : [content.source]) {
      if (one?.kind !== 'database' || one.ref !== connection) continue
      const written = typeof content.table === 'string' ? content.table : one.place
      const named = tables.filter(({ name }) => name === written)
      const place = written !== undefined && places.has(written) ? written : named.length === 1 ? placeOf(named[0]!) : null
      if (place !== null && !found.has(place)) found.set(place, content)
    }
  }
  return found
}

export function findsInside(drafts: DatabaseDrafts, { connection, map, at, only, meanings = drafts.meanings, model = drafts.model, links = drafts.links }: FindOptions): InsideFinds {
  const source = { name: connection }
  const names = new Names(drafts.tables)
  const known = objectsIn(map, connection, drafts.tables)
  const origins = originsOf(map)
  const taken = { object: new Set(takenIds(map, 'object')), link: new Set(takenIds(map, 'link')) }
  const wish = (kind: 'object' | 'link', first: string): string => {
    const id = taken[kind].has(first) ? freeId(idFrom(`${connection} ${first}`, kind), taken[kind]) : first
    taken[kind].add(id)
    return id
  }
  const result: InsideFinds = { objects: [], links: [], withoutEnd: [] }
  const contents = new Map<string, EntryContent>(known)
  // a column that leads to one of two tables leads to one of them, whatever a person says to it
  const doubts = drafts.questions.flatMap(({ code, links: all = [] }) => (code === 'two_targets' ? all : []))
  for (const table of drafts.tables) {
    const place = placeOf(table)
    if (known.has(place) || (only && !only.has(place))) continue
    const key = tableKey(table)
    const meaning = meanings.get(key)
    const find = objectDraft(source, names, table, {
      key: drafts.keys.get(key) ?? null, linked: linkedColumns([...links, ...doubts], table), questions: drafts.questions.filter((question) => tableKey(question.table) === key), at, ask: connection, rowsAtSource: true, ...(meaning && { meaning }),
    })
    if (origins.has(originOf('object', find.content) ?? '')) continue
    const content = withLines({ ...find.content, id: wish('object', find.content.id!) } as EntryContent)
    contents.set(place, content)
    result.objects.push({ table: place, find: { ...find, kind: 'object', content } })
  }
  for (const link of links) {
    const [from, to] = [contents.get(placeOf(link.from)), contents.get(placeOf(link.to))]
    if (!from || !to) continue
    const find = linkFind(source, link, from, to, at, link.how === 'model' && model ? model : undefined)
    if (!find) { result.withoutEnd.push(`${placeOf(link.from)}.${link.from.columns.join(', ')} → ${placeOf(link.to)}`); continue }
    if (origins.has(originOf('link', find.content) ?? '')) continue
    result.links.push({ link, find: { ...find, kind: 'link', content: { ...find.content, id: wish('link', find.content.id!) } } })
  }
  return result
}

/**
 * "Our five largest customers", "turnover by branch": most questions of a company want a line for each value of a text, and a name or a branch is not among the words by which a column of one
 * database counts as something to group by (`proposedRight`). Who may see each value sees nothing more in such lines, so a text that may be shown gets this right in the map of the company.
 */
function withLines(content: EntryContent): EntryContent {
  const fields = (content.fields ?? {}) as Record<string, { type?: string; format?: string; agents_may?: unknown; personal?: boolean }>
  return {
    ...content,
    fields: Object.fromEntries(Object.entries(fields).map(([name, field]) => {
      const may = field.agents_may
      // an amount is a text with a format too
      if (field.type !== 'string' || field.format !== undefined || field.personal === true || !Array.isArray(may) || !may.includes('show') || may.includes('group')) return [name, field]
      return [name, { ...field, agents_may: ['show', 'group', ...may.filter((right) => right !== 'show')] }]
    })),
  } as EntryContent
}
