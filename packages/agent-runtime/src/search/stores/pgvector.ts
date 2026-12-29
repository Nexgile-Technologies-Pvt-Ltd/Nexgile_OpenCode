/**
 * A table with vectors in another PostgreSQL, with the extension pgvector. Read on 28 December 2026, its version 0.8 and 1.0:
 * - the ways to compare, vectors with 16 bits for each number, and searches with a filter: https://github.com/pgvector/pgvector
 *
 * An index is a table or a view here, with its schema or without it. What lies in a column with JSON is named with points: `metadata.source`.
 */
import { type Filter, type Value, type Writer, written } from './filter.ts'
import { type FieldKind, flat, type IndexField, type IndexHit, type IndexLook, type IndexPlace, type IndexStore, inRange, kindOf, listOf, mayRead, type Measure, numberOf, numbers, sameKind, type SqlLine, StoreProblem, textOf, UUID, wanted } from './store.ts'

const TITLE = 'PostgreSQL'
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const tableOf = (index: string): string => index.split('.').map(quoted).join('.')

const KINDS: Readonly<Record<string, FieldKind>> = {
  text: 'text', varchar: 'text', bpchar: 'text', uuid: 'text', citext: 'text', name: 'text', _text: 'texts', _varchar: 'texts', _uuid: 'texts',
  int2: 'number', int4: 'number', int8: 'number', float4: 'number', float8: 'number', numeric: 'number', date: 'day', timestamp: 'day', timestamptz: 'day', bool: 'yes',
}
const VECTORS: Readonly<Record<string, string>> = { vector: 'float32', halfvec: 'float16' }
/** By the operators for which an index was made, the way to compare. */
const WAYS: Readonly<Record<string, { measure: Measure; sign: string }>> = { cosine: { measure: 'cosine', sign: '<=>' }, l2: { measure: 'euclid', sign: '<->' }, ip: { measure: 'dot', sign: '<#>' } }

/** A column, or a way into one with JSON. */
function placeIn(field: IndexField, beside: (value: unknown) => string): { column: string; path: string[]; text(): string } {
  if (field.type !== 'jsonb') return { column: quoted(field.name), path: [], text: () => quoted(field.name) }
  const [column = '', ...path] = field.name.split('.')
  // the database refuses a value beside the text that the text does not name, so it is put there only when it is needed
  return { column: quoted(column), path, text: () => `(${quoted(column)} #>> ${beside(path)}::text[])` }
}

/** Every value stands beside the text, as `$1`. */
export function sqlFor(filter: Filter | null, values: unknown[]): string {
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
      if (field.kind === 'texts') return `${column} && ${beside(wantedValues)}::${field.type}`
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
  return written(filter, TITLE, writer)
}

const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null
const wordsField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, words }) => name === fields.text && words) ?? null

/** Without an index for words, a table of this size is read as a whole for each question. */
const MOST_WITHOUT_INDEX = 20_000
/** So many that fit are compared one by one, which is exact. An index over vectors looks at the nearest ones first, and can end before it met three that fit. */
const ONE_BY_ONE = 10_000
/** So many parts with a word of the question are put in order. The order is worked out from the whole text of each one, so a word that stands in millions of them takes minutes. */
const MOST_RANKED = 20_000

const namedIn = ({ look }: IndexPlace, name: string): IndexField => {
  const field = look.fields.find((one) => one.name === name)
  if (!field) throw new StoreProblem('no_field', `The table has no column "${name}" any more.`)
  return field
}
/** What tells a row from the others: its key, or its place in the table. A view has neither, so there it is all that we read of a row. */
function keyOf(place: IndexPlace): string {
  const { key, knownBy } = place.look
  if (key !== undefined) return `${quoted(key)}::text`
  if (knownBy === 'partitions') return '(tableoid::int8::text || ctid::text)'
  if (knownBy !== 'look') return 'ctid::text'
  const columns = new Set(wanted({ ...place, also: [] }).map((name) => placeIn(namedIn(place, name), () => '').column))
  return `md5(jsonb_build_array(${[...columns].join(', ')})::text)`
}
/** Where a row has its place, for a question around this one. */
const placeNames = ({ key, knownBy }: IndexLook): string => (key !== undefined || knownBy === 'look' ? '' : knownBy === 'partitions' ? 'tableoid, ctid, ' : 'ctid, ')
/** Which row has this id, in the words of its column, so that the index over the ids finds it. Null: no row can have an id like this. */
function rowOf(place: IndexPlace, id: string): string | null {
  const { look } = place
  if (look.key === undefined && look.knownBy === 'look') return /^[0-9a-f]{32}$/.test(id) ? `${keyOf(place)} = $1::text` : null
  if (look.key === undefined && look.knownBy === 'partitions') return /^\d{1,10}\(\d{1,9},\d{1,5}\)$/.test(id) ? "tableoid = split_part($1::text, '(', 1)::oid and ctid = ('(' || split_part($1::text, '(', 2))::tid" : null
  if (look.key === undefined) return /^\(\d{1,9},\d{1,5}\)$/.test(id) ? 'ctid = $1::tid' : null
  const column = quoted(look.key)
  const type = look.fields.find(({ name }) => name === look.key)?.type
  if (type === 'uuid') return UUID.test(id) ? `${column} = $1::uuid` : null
  if (type !== undefined && /^int[248]$/.test(type)) return /^-?\d{1,18}$/.test(id) ? `${column} = $1::int8` : null
  return type === 'text' || type === 'varchar' ? `${column} = $1::text` : `${column}::text = $1`
}
/** The columns under short names, so that their own can have any sign. */
const back = (place: IndexPlace, values: unknown[]): { text: string; names: string[] } => {
  const names = wanted(place)
  const written = names.map((name, at) => {
    const field = namedIn(place, name)
    const { column, path } = placeIn(field, () => '')
    // days as the text that is the same everywhere
    const text = path.length > 0 ? `${column} #> $${values.push(path)}::text[]` : field.kind === 'day' ? `to_json(${column})` : column
    return `${text} as f${at}`
  })
  return { text: [`${keyOf(place)} as id`, ...written].join(', '), names }
}
const hits = (rows: Array<Record<string, unknown>>, names: readonly string[]): IndexHit[] =>
  rows.map((row) => ({ id: textOf(row.id) ?? '', likeness: numberOf(row.likeness) === null ? null : inRange(numberOf(row.likeness)!), values: flat(Object.fromEntries(names.map((name, at) => [name, row[`f${at}`]]))) }))
const vectorText = (vector: ArrayLike<number>): string => `[${numbers(vector).join(',')}]`

const COLUMNS = `
  select a.attname::text as name, t.typname::text as type, a.atttypmod as size, pg_get_expr(d.adbin, d.adrelid) as made_by,
    (select array_agg(distinct o.opcname::text) from pg_index i, unnest(i.indkey::int2[], i.indclass::oid[]) k(col, class) join pg_opclass o on o.oid = k.class where i.indrelid = a.attrelid and i.indisvalid and k.col = a.attnum) as classes,
    exists (select from pg_index i where i.indrelid = a.attrelid and i.indisprimary and i.indnkeyatts = 1 and i.indkey[0] = a.attnum) as is_key
  from pg_attribute a join pg_type t on t.oid = a.atttypid left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = to_regclass($1) and a.attnum > 0 and not a.attisdropped order by a.attnum`
const WORDS = `select pg_get_indexdef(i.indexrelid) as made_by from pg_index i where i.indrelid = to_regclass($1) and i.indisvalid and pg_get_indexdef(i.indexrelid) like '%to\\_tsvector(%'`
/** \`to_tsvector('english'::regconfig, document)\`, of one column alone. */
const BY = /to_tsvector\('([a-z_]+)'::regconfig, (?:COALESCE\()?\(?("(?:[^"]|"")+"|[a-z_][a-z0-9_$]*)/

/**
 * The words as one question. Of a large table only those that stand in few parts, which say the most: whoever has a common one beside them comes first
 * all the same, because the order is made once more from the text. With common words alone, all of them have to be there. Empty: no part has any.
 */
function tellingOf(counts: ReadonlyArray<{ word: string; fitting: number }>): string {
  const there = counts.filter(({ fitting }) => fitting > 0).sort((a, b) => a.fitting - b.fitting)
  let all = 0
  const few = there.filter(({ fitting }) => (all += fitting) <= MOST_RANKED)
  return (few.length > 0 ? few : there).map(({ word }) => word).join(few.length > 0 ? ' | ' : ' & ')
}

/** Of a view, and of a table in partitions, only the plan for reading all of it says about how many rows it has. */
async function plannedRows(line: SqlLine, table: string, signal: AbortSignal): Promise<number | null> {
  const [row] = await line.rows(`explain (format json) select from ${table}`, [], signal)
  const plan = row?.['QUERY PLAN'] as Array<{ Plan?: Record<string, unknown> }> | undefined
  return numberOf(plan?.[0]?.Plan?.['Plan Rows'])
}

export const pgvector: IndexStore<SqlLine> = {
  title: TITLE,
  can: (place) => ({ words: wordsField(place) ? 'ranked' : null, meaning: vectorField(place) !== null, write: true }),
  async look(line, index, signal) {
    const table = tableOf(index)
    const columns = await line.rows(COLUMNS, [table], signal)
    if (columns.length === 0) throw new StoreProblem('no_index', `${TITLE} has no table "${index}", or this account may not see it.`)
    const [size] = await line.rows('select reltuples::bigint::text as about, relkind::text as sort from pg_class where oid = to_regclass($1)', [table], signal)
    const isTable = size?.sort === 'r' || size?.sort === 'm'
    const about = (isTable ? numberOf(size?.about) : await plannedRows(line, table, signal)) ?? -1
    // what the database counted for itself is near enough for a large table, and a small one is counted
    const parts = about > 100_000 ? about : numberOf((await line.rows(`select count(*)::text as parts from ${table}`, [], signal))[0]?.parts)
    const byWords = new Map<string, { by: string; type: string }>()
    const learn = (madeBy: unknown, by: (config: string, column: string) => string): void => {
      const [, config, column] = BY.exec(String(madeBy ?? '')) ?? []
      if (config === undefined || column === undefined) return
      const name = column.startsWith('"') ? column.slice(1, -1).replaceAll('""', '"') : column
      if (!byWords.has(name)) byWords.set(name, { type: config, by: by(config, column) })
    }
    for (const { name, type, made_by } of columns) if (type === 'tsvector') learn(made_by, () => quoted(String(name)))
    for (const { made_by } of await line.rows(WORDS, [table], signal)) learn(made_by, (config, column) => `to_tsvector('${config}'::regconfig, ${column})`)
    if (parts !== null && parts <= MOST_WITHOUT_INDEX) for (const { name, type } of columns) if (KINDS[String(type)] === 'text') learn(`to_tsvector('simple'::regconfig, ${quoted(String(name))})`, (config, column) => `to_tsvector('${config}'::regconfig, ${column}::text)`)
    const json = columns.filter(({ type }) => type === 'jsonb').map(({ name }) => String(name))
    const inJson = new Map<string, FieldKind>()
    if (json.length > 0) {
      for (const row of await line.rows(`select ${json.map(quoted).join(', ')} from ${table} limit 20`, [], signal)) {
        for (const [name, value] of Object.entries(flat(row))) if (name.includes('.') && value !== null) inJson.set(name, kindOf(value))
      }
    }
    const key = columns.find(({ is_key }) => is_key === true)
    return {
      parts,
      fields: [
        ...columns.map(({ name, type, size: typed, classes }): IndexField => {
          const common = { name: String(name), type: String(type), shows: type !== 'tsvector' }
          const element = VECTORS[String(type)]
          if (element !== undefined) {
            const way = listOf(classes).map((one) => WAYS[/_(cosine|l2|ip)_ops$/.exec(String(one))?.[1] ?? '']).find((one) => one !== undefined) ?? WAYS.cosine!
            return { ...common, kind: 'vector', size: (numberOf(typed) ?? -1) > 0 ? numberOf(typed) : null, measure: way.measure, element, by: way.sign, filters: false, words: false, shows: false }
          }
          const words = byWords.get(String(name))
          return { ...common, kind: KINDS[String(type)] ?? 'other', filters: KINDS[String(type)] !== undefined, words: words !== undefined, ...(words && { by: `${words.type}:${words.by}` }) }
        }),
        ...[...inJson].map(([name, kind]): IndexField => ({ name, kind, type: 'jsonb', filters: true, words: false, shows: true })),
      ],
      isWhole: json.length === 0,
      ...(key ? { key: String(key.name) } : size?.sort === 'p' ? { knownBy: 'partitions' as const } : size?.sort === 'v' || size?.sort === 'f' ? { knownBy: 'look' as const } : {}),
    }
  },
  async some(line, place, most, signal) {
    const values: unknown[] = []
    const { text, names } = back(place, values)
    return hits(await line.rows(`select ${text} from ${tableOf(place.index)} limit ${most}`, values, signal), names)
  },
  async byWords(line, place, { words, most, filter, signal }) {
    const by = wordsField(place)!.by!
    const cut = by.indexOf(':')
    const document = by.slice(cut + 1)
    const table = tableOf(place.index)
    const quotedWords = words.map((word) => `'${word}'`)
    let asked = quotedWords.join(' | ')
    if ((place.look.parts ?? 0) > MOST_RANKED) {
      const counting: unknown[] = [quotedWords, by.slice(0, cut)]
      const counts = await line.rows(`select word, (select count(*)::int from (select from ${table} where ${document} @@ to_tsquery($2::text::regconfig, word) and ${sqlFor(filter, counting)} limit ${MOST_RANKED + 1}) as those) as fitting from unnest($1::text[]) as word`, counting, signal)
      asked = tellingOf(counts.map(({ word, fitting }) => ({ word: String(word), fitting: numberOf(fitting) ?? 0 })))
      if (asked === '') return []
    }
    const values: unknown[] = [asked, by.slice(0, cut)]
    const { text, names } = back(place, values)
    const query = 'to_tsquery($2::text::regconfig, $1)'
    const those = `select ${placeNames(place.look)}* from ${table} where ${document} @@ ${query} and ${sqlFor(filter, values)} limit ${MOST_RANKED}`
    return hits(await line.rows(`select ${text} from (${those}) as those order by ts_rank_cd(${document}, ${query}) desc limit ${most}`, values, signal), names)
  },
  async byMeaning(line, place, { vector, most, filter, signal }) {
    const { name, type, by } = vectorField(place)!
    const table = tableOf(place.index)
    const column = quoted(name)
    const values: unknown[] = [vectorText(vector)]
    const { text, names } = back(place, values)
    const where = `${column} is not null and ${sqlFor(filter, values)}`
    const likeness = `1 - (${column} <=> $1::${type}) as likeness`
    if (filter) {
      const counting: unknown[] = []
      const [few] = await line.rows(`select count(*)::int as fitting from (select from ${table} where ${sqlFor(filter, counting)} limit ${ONE_BY_ONE + 1}) as those`, counting, signal)
      if ((numberOf(few?.fitting) ?? 0) <= ONE_BY_ONE) {
        // \`+ 0\` keeps the index over the vectors out of it
        return hits(await line.rows(`select ${text}, ${likeness} from ${table} where ${where} order by (${column} ${by} $1::${type}) + 0 limit ${most}`, values, signal), names)
      }
    }
    return hits(await line.rows(`select ${text}, ${likeness} from ${table} where ${where} order by ${column} ${by} $1::${type} limit ${most}`, values, signal), names)
  },
  async one(line, place, id, signal) {
    const row = rowOf(place, id)
    if (row === null) return null
    const values: unknown[] = [id]
    const { text, names } = back(place, values)
    return hits(await line.rows(`select ${text} from ${tableOf(place.index)} where ${row} limit 1`, values, signal), names)[0] ?? null
  },
  own: {
    atOnce: 500,
    names: { begins: 'nexgile', between: '_' },
    async make(line, index, size, signal, hasBegun = false) {
      const table = tableOf(index)
      const [there] = await line.rows('select to_regclass($1) is not null as is_there', [table], signal)
      const isThere = there?.is_there === true
      if (isThere && !hasBegun) return 'there'
      // an index over the vectors takes 2,000 numbers of 32 bits, or 4,000 of 16 bits
      const type = size > 2_000 ? 'halfvec' : 'vector'
      if (!isThere) await line.rows(`create table ${table} (id uuid primary key, document text not null, number integer not null, since integer not null, until integer not null, readers text[] not null, vector ${type}(${Math.trunc(size)}) not null)`, [], signal, true)
      if (size <= 4_000) await line.rows(`create index if not exists ${quoted(`${index}_near`)} on ${table} using hnsw (vector ${type}_cosine_ops)`, [], signal, true)
      await line.rows(`create index if not exists ${quoted(`${index}_document`)} on ${table} (document)`, [], signal, true)
      return isThere ? 'there' : 'made'
    },
    async put(line, index, parts, signal) {
      if (parts.length === 0) return
      const rows = parts.map(({ vector, readers, ...part }) => ({ ...part, readers: [...readers], vector: vectorText(vector) }))
      await line.rows(
        `insert into ${tableOf(index)} (id, document, number, since, until, readers, vector)
         select id, document, number, since, until, readers, vector from jsonb_populate_recordset(null::${tableOf(index)}, $1::jsonb)
         on conflict (id) do update set document = excluded.document, number = excluded.number, since = excluded.since, until = excluded.until, readers = excluded.readers, vector = excluded.vector`,
        [JSON.stringify(rows)], signal, true,
      )
    },
    async remove(line, index, ids, signal) {
      if (ids.length > 0) await line.rows(`delete from ${tableOf(index)} where id = any($1::uuid[])`, [ids], signal, true)
    },
    async drop(line, index, signal) {
      await line.rows(`drop table if exists ${tableOf(index)}`, [], signal, true)
    },
    async near(line, index, { vector, most, version, readers, documents, signal }) {
      const values: unknown[] = [vectorText(vector), version]
      const reader = mayRead(readers)
      const only = ['since <= $2', 'until > $2', ...(reader ? [`readers && $${values.push(reader)}::text[]`] : []), ...(documents ? [`document = any($${values.push(documents)}::text[])`] : [])].join(' and ')
      const type = vector.length > 2_000 ? 'halfvec' : 'vector'
      const rows = await line.rows(`select document, number, 1 - (vector <=> $1::${type}) as likeness from ${tableOf(index)} where ${only} order by vector <=> $1::${type} limit ${most}`, values, signal)
      return rows.map(({ document, number, likeness }) => ({ document: String(document), number: Number(number), likeness: numberOf(likeness) ?? 0 }))
    },
  },
}

