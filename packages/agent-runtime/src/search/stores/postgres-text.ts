/**
 * What the databases with the words of PostgreSQL have in common, as text: how a column is named, a filter, and which row is which (KBS-7,
 * docs/agents/company-index.md). `postgres.ts` asks with it, and a file for each of them says what is different there.
 *
 * An index is a table or a view here, with its schema or without it. What lies in a column with JSON is named with points: `metadata.source`.
 */
import { type Filter, type Value, type Writer, written } from './filter.ts'
import { type FieldKind, flat, type IndexField, type IndexHit, type IndexLook, type IndexPlace, inRange, numberOf, numbers, sameKind, type SqlLine, StoreProblem, textOf, UUID, wanted } from './store.ts'

/** What one of these databases does in its own way. */
export interface Dialect {
  readonly title: string
  /** Where a row lies, for a table without a key: the column that says it, that as a text in brackets, which texts can be one, and the column compared with such a text. */
  readonly place: { column: string; text: string; can: RegExp; is(text: string): string }
  /** An index finds one word, or one of a list, at a time, and refuses a question for several in one. */
  readonly oneAtATime?: true
  /** Parts that fit a filter are found and compared in one question when there are few of them. Without it, they are counted first. */
  readonly fewTogether?: true
  /** Refuses a version that cannot do what is asked here, with the one that can. */
  check?(line: SqlLine, signal: AbortSignal): Promise<void>
  version?(line: SqlLine, signal: AbortSignal): Promise<unknown>
}

export const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
export const tableOf = (index: string): string => index.split('.').map(quoted).join('.')

export const KINDS: Readonly<Record<string, FieldKind>> = {
  text: 'text', varchar: 'text', bpchar: 'text', uuid: 'text', citext: 'text', name: 'text', _text: 'texts', _varchar: 'texts', _uuid: 'texts',
  int2: 'number', int4: 'number', int8: 'number', float4: 'number', float8: 'number', numeric: 'number', date: 'day', timestamp: 'day', timestamptz: 'day', bool: 'yes',
}
export const VECTORS: Readonly<Record<string, string>> = { vector: 'float32', halfvec: 'float16' }
/** A column, or a way into one with JSON. */
export function placeIn(field: IndexField, beside: (value: unknown) => string): { column: string; path: string[]; text(): string } {
  if (field.type !== 'jsonb') return { column: quoted(field.name), path: [], text: () => quoted(field.name) }
  const [column = '', ...path] = field.name.split('.')
  // the database refuses a value beside the text that the text does not name, so it is put there only when it is needed
  return { column: quoted(column), path, text: () => `(${quoted(column)} #>> ${beside(path)}::text[])` }
}

/** Several conditions of which one is enough. */
export const anyOf = <T>(all: readonly T[], one: (value: T) => string): string => (all.length === 1 ? one(all[0]!) : `(${all.map(one).join(' or ')})`)

/** Every value stands beside the text, as `$1`. */
export function sqlFor({ title, oneAtATime }: Dialect, filter: Filter | null, values: unknown[]): string {
  if (!filter) return 'true'
  const beside = (value: unknown): string => `$${values.push(value)}`
  const writer: Writer<string> = {
    all: (parts) => `(${parts.join(' and ')})`,
    any: (parts) => `(${parts.join(' or ')})`,
    not: (part) => `(${part}) is not true`,
    in(field, wantedValues) {
      const { column, path } = placeIn(field, beside)
      if (field.type === 'jsonb') {
        // an index over the whole column finds these, whether the value stands alone or in a list
        const around = (value: unknown): string => JSON.stringify(path.reduceRight((inner: unknown, name) => ({ [name]: inner }), value))
        return `(${wantedValues.flatMap((value) => [value, [value]]).map((value) => `${column} @> ${beside(around(value))}::jsonb`).join(' or ')})`
      }
      if (field.kind === 'texts') return anyOf(oneAtATime ? wantedValues.map((value) => [value]) : [wantedValues], (some) => `${column} && ${beside(some)}::${field.type}`)
      const { texts, numbers: some, yes } = sameKind(wantedValues)
      if (yes.length > 0) return `${column} = any(${beside(yes)}::boolean[])`
      if (some.length > 0) return `${column} = any(${beside(some.map(String))}::numeric[])`
      // what is no UUID is equal to none, and the database would call it a mistake
      return `${column} = any(${beside(field.type === 'uuid' ? texts.filter((one) => UUID.test(one)) : texts)}::${field.type === 'uuid' ? 'uuid' : 'text'}[])`
    },
    is(field, sign, value) {
      const text = placeIn(field, beside).text()
      const way = { less: '<', at_most: '<=', more: '>', at_least: '>=' }[sign]
      if (typeof value === 'number') return `${field.type === 'jsonb' ? `(case when ${text} ~ '^-?[0-9]{1,30}([.][0-9]{1,30})?$' then ${text}::numeric end)` : text} ${way} ${beside(String(value))}::numeric`
      return field.kind === 'day' && field.type !== 'jsonb' ? `${text} ${way} ${beside(value)}::${field.type === 'timestamptz' ? 'timestamptz' : 'timestamp'}` : `${text} collate "C" ${way} ${beside(value)}`
    },
    begins: (field, text) => `starts_with(${placeIn(field, beside).text()}::text, ${beside(text)})`,
    isThere: (field) => `${placeIn(field, beside).text()} is not null`,
  }
  return written(filter, title, writer)
}

export const namedIn = ({ look }: IndexPlace, name: string): IndexField => {
  const field = look.fields.find((one) => one.name === name)
  if (!field) throw new StoreProblem('no_field', `The table has no column "${name}" any more.`)
  return field
}
/** What tells a row from the others: its key, or its place in the table. A view has neither, so there it is all that we read of a row. */
function keyOf(dialect: Dialect, place: IndexPlace): string {
  const { key, knownBy } = place.look
  if (key !== undefined) return `${quoted(key)}::text`
  if (knownBy === 'partitions') return `(tableoid::int8::text || ${dialect.place.text})`
  if (knownBy !== 'look') return dialect.place.text
  const columns = new Set(wanted({ ...place, also: [] }).map((name) => placeIn(namedIn(place, name), () => '').column))
  return `md5(jsonb_build_array(${[...columns].join(', ')})::text)`
}
/** Where a row has its place, for a question around this one. */
export const placeNames = ({ place: { column } }: Dialect, { key, knownBy }: IndexLook): string => (key !== undefined || knownBy === 'look' ? '' : `${knownBy === 'partitions' ? 'tableoid, ' : ''}${column}, `)
/** Which row has this id, in the words of its column, so that the index over the ids finds it. Null: no row can have an id like this. */
export function rowOf(dialect: Dialect, place: IndexPlace, id: string): string | null {
  const { look } = place
  if (look.key === undefined && look.knownBy === 'look') return /^[0-9a-f]{32}$/.test(id) ? `${keyOf(dialect, place)} = $1::text` : null
  if (look.key === undefined) {
    const { can, is } = dialect.place
    const [, part = '', lies = ''] = /^(\d{0,10})(\(.*)$/.exec(id) ?? []
    if (!can.test(lies) || (part !== '') !== (look.knownBy === 'partitions')) return null
    return part === '' ? is('$1::text') : `tableoid = split_part($1::text, '(', 1)::oid and ${is("('(' || split_part($1::text, '(', 2))")}`
  }
  const column = quoted(look.key)
  const type = look.fields.find(({ name }) => name === look.key)?.type
  if (type === 'uuid') return UUID.test(id) ? `${column} = $1::uuid` : null
  if (type !== undefined && /^int[248]$/.test(type)) return /^-?\d{1,18}$/.test(id) ? `${column} = $1::int8` : null
  return type === 'text' || type === 'varchar' ? `${column} = $1::text` : `${column}::text = $1`
}
/** The columns under short names, so that their own can have any sign. */
export const back = (dialect: Dialect, place: IndexPlace, values: unknown[]): { text: string; names: string[] } => {
  const names = wanted(place)
  const written = names.map((name, at) => {
    const field = namedIn(place, name)
    const { column, path } = placeIn(field, () => '')
    // days as the text that is the same everywhere
    const text = path.length > 0 ? `${column} #> $${values.push(path)}::text[]` : field.kind === 'day' ? `to_json(${column})` : column
    return `${text} as f${at}`
  })
  return { text: [`${keyOf(dialect, place)} as id`, ...written].join(', '), names }
}
export const hits = (rows: Array<Record<string, unknown>>, names: readonly string[]): IndexHit[] =>
  rows.map((row) => ({ id: textOf(row.id) ?? '', likeness: numberOf(row.likeness) === null ? null : inRange(numberOf(row.likeness)!), values: flat(Object.fromEntries(names.map((name, at) => [name, row[`f${at}`]]))) }))
export const vectorText = (vector: ArrayLike<number>): string => `[${numbers(vector).join(',')}]`
