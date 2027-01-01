/** What a match of the map means for the sources: which tables, columns and keys. Pure. */
import { createHash } from 'node:crypto'
import type { BusinessObject, ObjectField } from '@nexgile/agent-spec/schema'
import { bordersOf, type MatchEntry } from '@nexgile/data-across/match'
import type { ListOf } from './lists.ts'
import type { MatchOf } from './run.ts'
import { NoMatch } from './why.ts'

/** What the map says to whoever looks. Something that they may not see is not there. */
export interface MapForMatch {
  object(id: string): BusinessObject | null
  /** The connection of Cowork that leads to a source, by the name that the map has for it. */
  connection(source: string): string | null
}

export function matchOf(entry: Pick<MatchEntry, 'from' | 'to' | 'compare' | 'sure' | 'look'>, map: MapForMatch): MatchOf {
  return { from: listOf(entry, 'from', map), to: listOf(entry, 'to', map), borders: bordersOf(entry), isSureWritten: entry.sure !== undefined }
}

function listOf(entry: Pick<MatchEntry, 'from' | 'to' | 'compare'>, side: 'from' | 'to', map: MapForMatch): ListOf {
  const { object: id, changed } = entry[side]
  const object = map.object(id)
  if (!object) throw new NoMatch('no_object', { object: id })
  const connectionId = object.questions && map.connection(object.questions.connection)
  if (!connectionId || object.table === undefined) throw new NoMatch('no_source', { list: object.title })
  const field = (name: string): ObjectField => {
    const found = Object.hasOwn(object.fields, name) ? object.fields[name] : undefined
    if (!found) throw new NoMatch('no_field', { list: object.title, field: name })
    return found
  }
  const columnOf = (name: string): string => field(name).column ?? name
  /** Two lists are joined by what is compared. A column without a word about it is as good as "never", as for every other question about this table. */
  const compared = (name: string): string => {
    const may = field(name).agents_may
    if (!Array.isArray(may) || !may.includes('join')) throw new NoMatch('closed_field', { list: object.title, field: name })
    return columnOf(name)
  }
  return {
    connectionId, title: object.title, table: object.table, key: object.key.map(columnOf), changed: changed === undefined ? null : columnOf(changed),
    fields: entry.compare.map(({ as, [side]: names }) => ({ as, columns: names.map(compared) })),
  }
}

/** The two lists, whatever is compared in them: an answer of a person is about two records of these (ONE-4). */
export const listsOf = ({ from, to }: Pick<MatchOf, 'from' | 'to'>): string =>
  createHash('sha256').update(JSON.stringify([from, to].map(({ connectionId, table, key }) => [connectionId, table, key]))).digest('hex')

/** Two matches with the same digest find the same pairs in the same lists. What a list is called makes no difference. */
export const digestOf = ({ from, to, borders }: MatchOf): string => {
  const side = ({ connectionId, table, key, fields }: ListOf) => [connectionId, table, key, fields.map(({ as, columns }) => [as, columns]).sort(([a], [b]) => (String(a) < String(b) ? -1 : 1))]
  return createHash('sha256').update(JSON.stringify([side(from), side(to), borders.sure, borders.look])).digest('hex')
}
