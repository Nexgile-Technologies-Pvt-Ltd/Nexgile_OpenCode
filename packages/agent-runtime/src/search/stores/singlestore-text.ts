/**
 * How SingleStore is asked, as text: a column, a filter, and which row is which (KBS-7, docs/agents/company-index.md). It speaks as MySQL does, and
 * these pages say what is its own, read on 30 December 2026 and tried with the programs 9.0 and 10.10:
 * - vectors: https://docs.singlestore.com/db/v10/reference/sql-reference/vector-functions/vector-indexing/
 * - words: https://docs.singlestore.com/db/v10/developer-resources/functional-extensions/working-with-full-text-search/
 * - JSON: https://docs.singlestore.com/db/v10/reference/sql-reference/json-functions/
 *
 * Every value stands beside the text, as `?`. These have no names, so a piece of text and its values are made in the same order.
 */
import { type Filter, type Writer, written } from './filter.ts'
import { type FieldKind, flat, type IndexField, type IndexHit, type IndexPlace, inRange, numberOf, numbers, sameKind, type SqlLine, StoreProblem, textOf, wanted } from './store.ts'

export const TITLE = 'SingleStore'
/** The first version that its vendor still looks after. */
const FIRST = [9, 0] as const

export const quoted = (name: string): string => `\`${name.replaceAll('`', '``')}\``
/** A table, with its database or without. */
export const tableOf = (index: string): string => index.split('.').map(quoted).join('.')
/** The last part of its name, and the database that stands before it. */
export function nameOf(index: string): { database: string | null; table: string } {
  const at = index.indexOf('.')
  return at < 0 ? { database: null, table: index } : { database: index.slice(0, at), table: index.slice(at + 1) }
}

const KINDS: Readonly<Record<string, FieldKind>> = {
  char: 'text', varchar: 'text', tinytext: 'text', text: 'text', mediumtext: 'text', longtext: 'text', enum: 'text',
  tinyint: 'number', smallint: 'number', mediumint: 'number', int: 'number', bigint: 'number', float: 'number', double: 'number', decimal: 'number', year: 'number',
  date: 'day', datetime: 'day', timestamp: 'day',
}
/** `tinyint(1)` is what `bool` becomes. */
export const kindOfColumn = (type: string, whole: string): FieldKind => (/^tinyint\(1\)/i.test(whole) ? 'yes' : (KINDS[type.toLowerCase()] ?? 'other'))

export const versionOf = async (line: SqlLine, signal: AbortSignal): Promise<unknown> => (await line.rows('select @@memsql_version as version', [], signal))[0]?.version
export async function check(line: SqlLine, signal: AbortSignal): Promise<void> {
  const [first = 0, second = 0] = String(await versionOf(line, signal)).split('.').map(Number)
  if (first < FIRST[0] || (first === FIRST[0] && second < FIRST[1])) throw new StoreProblem('cannot', `This is ${TITLE} ${first}.${second}. The version ${FIRST.join('.')} or a later one is needed.`)
}

/** What lies in a column with JSON is named with points: `metadata.source`. The names go beside the text. */
interface Place { column: string; path: string[] }
const placeOf = ({ name, type }: IndexField): Place => {
  if (type !== 'json') return { column: quoted(name), path: [] }
  const [column = '', ...path] = name.split('.')
  return { column: quoted(column), path }
}
const taken = (as: 'json' | 'string' | 'double', { column, path }: Place, beside: (value: unknown) => string): string => (path.length === 0 && as === 'json' ? column : `json_extract_${as}(${[column, ...path.map(beside)].join(', ')})`)

/** Several conditions of which one is enough. */
const anyOf = <T>(all: readonly T[], one: (value: T) => string): string => (all.length === 0 ? '1 = 0' : all.length === 1 ? one(all[0]!) : `(${all.map(one).join(' or ')})`)
/** Two texts are the same when each sign is. Compared as they are, "Legal" is "legal" in a table that was made so. The first comparison is the one that an index knows. */
const same = (column: string, text: string, beside: (value: unknown) => string): string => `(${column} = ${beside(text)} and binary ${column} = binary ${beside(text)})`
/** A moment as this database writes one. It has no zone there, and is taken for one of UTC. */
const moment = (value: string): string => value.replace('T', ' ').replace(/Z$/, '')

export function sqlFor(filter: Filter | null, values: unknown[]): string {
  if (!filter) return '1 = 1'
  const beside = (value: unknown): string => {
    values.push(value)
    return '?'
  }
  const writer: Writer<string> = {
    all: (parts) => `(${parts.join(' and ')})`,
    any: (parts) => `(${parts.join(' or ')})`,
    // what cannot be said of an empty field is no "yes"
    not: (part) => `not coalesce(${part}, false)`,
    in(field, wantedValues) {
      const place = placeOf(field)
      const { texts, numbers: some, yes } = sameKind(wantedValues)
      if (field.type === 'json') {
        // the value stands alone, or in a list
        return anyOf(wantedValues, (value) => {
          const as = typeof value === 'string' ? 'string' : typeof value === 'number' ? 'double' : 'json'
          const its = typeof value === 'boolean' ? String(value) : value
          const exactly = as === 'string' ? 'binary ' : ''
          return `(json_array_contains_${as}(${taken('json', place, beside)}, ${beside(its)}) or ${exactly}${taken(as, place, beside)} = ${exactly}${beside(its)})`
        })
      }
      if (yes.length > 0) return `${place.column} in (${yes.map((one) => beside(one ? 1 : 0)).join(', ')})`
      if (some.length > 0) return `${place.column} in (${some.map(beside).join(', ')})`
      return anyOf(texts, (text) => same(place.column, text, beside))
    },
    is(field, sign, value) {
      const place = placeOf(field)
      const way = { less: '<', at_most: '<=', more: '>', at_least: '>=' }[sign]
      if (field.type === 'json') return typeof value === 'number' ? `${taken('double', place, beside)} ${way} ${beside(value)}` : `binary ${taken('string', place, beside)} ${way} binary ${beside(value)}`
      if (field.kind === 'day') return `${place.column} ${way} ${beside(moment(String(value)))}`
      return `${typeof value === 'number' ? '' : 'binary '}${place.column} ${way} ${beside(value)}`
    },
    begins(field, text) {
      const own = (): string => (field.type === 'json' ? taken('string', placeOf(field), beside) : placeOf(field).column)
      return `binary left(${own()}, ${[...text].length}) = binary ${beside(text)}`
    },
    isThere: (field) => `${field.type === 'json' ? taken('string', placeOf(field), beside) : placeOf(field).column} is not null`,
  }
  return written(filter, TITLE, writer)
}

export const namedIn = ({ look }: IndexPlace, name: string): IndexField => {
  const field = look.fields.find((one) => one.name === name)
  if (!field) throw new StoreProblem('no_field', `The table has no column "${name}" any more.`)
  return field
}
/** What tells a row from the others: its key. A table without one has nothing else, so there it is all that we read of a row. */
function keyOf(place: IndexPlace): string {
  if (place.look.key !== undefined) return `cast(${quoted(place.look.key)} as char)`
  const columns = new Set(wanted({ ...place, also: [] }).map((name) => placeOf(namedIn(place, name)).column))
  return `md5(json_build_array(${[...columns].join(', ')}))`
}
/** Which row has this id. Null: no row can have an id like this. */
export function rowOf(place: IndexPlace, id: string, values: unknown[]): string | null {
  const { key, fields } = place.look
  if (key === undefined) return /^[0-9a-f]{32}$/.test(id) ? (values.push(id), `${keyOf(place)} = ?`) : null
  // compared with a number, a text is the number at its beginning
  if (fields.find(({ name }) => name === key)?.kind === 'number') return /^-?\d{1,18}$/.test(id) ? (values.push(id), `${quoted(key)} = ? :> bigint`) : null
  return same(quoted(key), id, (value) => (values.push(value), '?'))
}

/** The columns under short names, so that their own can have any sign. What was read is made into the values that the fields have. */
export function back(place: IndexPlace, values: unknown[]): { text: string; hits(rows: Array<Record<string, unknown>>): IndexHit[] } {
  const fields = wanted(place).map((name) => namedIn(place, name))
  const text = [`${keyOf(place)} as id`, ...fields.map((field, at) => {
    const where = placeOf(field)
    return `${where.path.length > 0 ? taken('json', where, (value) => (values.push(value), '?')) : where.column} as f${at}`
  })].join(', ')
  const valueOf = ({ kind, type }: IndexField, value: unknown): unknown => {
    if (value === null || value === undefined) return null
    if (type === 'json') return value
    if (kind === 'yes') return Number(value) !== 0
    if (kind === 'number') return numberOf(value)
    return kind === 'day' ? String(value).replace(/^(\S+) (.*)$/, '$1T$2Z') : value
  }
  return {
    text,
    hits: (rows) => rows.map((row) => ({ id: textOf(row.id) ?? '', likeness: numberOf(row.likeness) === null ? null : inRange(numberOf(row.likeness)!), values: flat(Object.fromEntries(fields.map((field, at) => [field.name, valueOf(field, row[`f${at}`])]))) })),
  }
}

/**
 * A vector with the length 1, so that the product of two of them is their cosine, and how it stands in the text. The database reads a value anew for
 * each row that it compares, and four bytes for a number are read thirty times as quickly as a text.
 */
export function besideOf(vector: ArrayLike<number>, element = 'F32'): { asked: string; value: unknown } {
  const long = Math.sqrt(Array.from(vector).reduce((sum, one) => sum + one * one, 0)) || 1
  if (element !== 'F32') return { asked: `(? :> vector(${vector.length}, ${element}))`, value: `[${numbers(Array.from(vector, (one) => one / long)).join(',')}]` }
  const bytes = new DataView(new ArrayBuffer(vector.length * 4))
  for (let at = 0; at < vector.length; at++) bytes.setFloat32(at * 4, vector[at]! / long, true)
  return { asked: `(? :> longblob :> vector(${vector.length}, F32))`, value: new Uint8Array(bytes.buffer) }
}
