/**
 * An index in a database with the words of PostgreSQL (KBS-7, docs/agents/company-index.md): what each of them is asked in the same way. What is
 * different from one to the next stands in its `Dialect`, in a file for each.
 */
import { type FieldKind, flat, type IndexField, type IndexPlace, type IndexStore, kindOf, listOf, mayRead, type Measure, numberOf, type OwnIndex, type SqlLine, StoreProblem } from './store.ts'
import { anyOf, back, type Dialect, hits, KINDS, placeNames, quoted, rowOf, sqlFor, tableOf, VECTORS, vectorText } from './postgres-text.ts'

/** By the operators for which an index was made, the way to compare. */
const WAYS: Readonly<Record<string, { measure: Measure; sign: string }>> = { cosine: { measure: 'cosine', sign: '<=>' }, l2: { measure: 'euclid', sign: '<->' }, ip: { measure: 'dot', sign: '<#>' } }


const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null
const wordsField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, words }) => name === fields.text && words) ?? null

/** Without an index for words, a table of this size is read as a whole for each question. */
const MOST_WITHOUT_INDEX = 20_000
/** So many that fit are compared one by one, which is exact. An index over vectors looks at the nearest ones first, and can end before it met three that fit. */
const ONE_BY_ONE = 10_000
/** So many parts with a word of the question are put in order. The order is worked out from the whole text of each one, so a word that stands in millions of them takes minutes. */
const MOST_RANKED = 20_000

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


/** What is asked for with a vector, which stands beside the text as `$1`. `where` puts its values behind those that it gets. */
interface Near {
  table: string
  /** What comes back beside `likeness`. */
  select: string
  where: (values: unknown[]) => string
  /** The vector of a part beside that of the question, as the index knows it, and how alike the two are. */
  near: string
  likeness: string
  /** Whether everything fits, as far as it can be said before. */
  isAll: boolean
  /** A view has no place for its rows. */
  isView?: boolean
  values: unknown[]
  most: number
  signal: AbortSignal
}
/** An index over vectors goes from the nearest part on and leaves out what does not fit, so among few that fit it would walk through all of them. */
export async function nearest({ fewTogether, place }: Dialect, line: SqlLine, { table, select, where, near, likeness, isAll, isView, values, most, signal }: Near): Promise<Array<Record<string, unknown>>> {
  const fits = where(values)
  // `+ 0` keeps the index over the vectors out of it
  const exact = (only: string): string => `select ${select}, ${likeness} as likeness from ${table} where ${only} order by (${near}) + 0 limit ${most}`
  if (!isAll && fewTogether && !isView) {
    const rows = await line.rows(
      `with few as materialized (select ${place.column} as lies from ${table} where ${fits} limit ${ONE_BY_ONE + 1}), counted as (select count(*)::int as fitting from few)
       select fitting, those.* from counted left join lateral (${exact(`${place.column} = any(array(select lies from few where fitting <= ${ONE_BY_ONE}))`)}) as those on true`, values, signal)
    const fitting = numberOf(rows[0]?.fitting) ?? 0
    // when none fits, there is one row that has only the number
    if (fitting <= ONE_BY_ONE) return fitting === 0 ? [] : rows
  } else if (!isAll) {
    const counting: unknown[] = []
    const [few] = await line.rows(`select count(*)::int as fitting from (select from ${table} where ${where(counting)} limit ${ONE_BY_ONE + 1}) as those`, counting, signal)
    if ((numberOf(few?.fitting) ?? 0) <= ONE_BY_ONE) return line.rows(exact(fits), values, signal)
  }
  return line.rows(`select ${select}, ${likeness} as likeness from ${table} where ${fits} order by ${near} limit ${most}`, values, signal)
}

export const overPostgres = (dialect: Dialect, own: OwnIndex<SqlLine>): IndexStore<SqlLine> => ({
  title: dialect.title,
  can: (place) => ({ words: wordsField(place) ? 'ranked' : null, meaning: vectorField(place) !== null, write: true }),
  async look(line, index, signal) {
    await dialect.check?.(line, signal)
    const table = tableOf(index)
    const columns = await line.rows(COLUMNS, [table], signal)
    if (columns.length === 0) throw new StoreProblem('no_index', `${dialect.title} has no table "${index}", or this account may not see it.`)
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
    const { text, names } = back(dialect, place, values)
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
      const counts = await line.rows(`select word, (select count(*)::int from (select from ${table} where ${document} @@ to_tsquery($2::text::regconfig, word) and ${sqlFor(dialect, filter, counting)} limit ${MOST_RANKED + 1}) as those) as fitting from unnest($1::text[]) as word`, counting, signal)
      asked = tellingOf(counts.map(({ word, fitting }) => ({ word: String(word), fitting: numberOf(fitting) ?? 0 })))
      if (asked === '') return []
    }
    const values: unknown[] = [asked, by.slice(0, cut)]
    const holds = (at: string): string => `${document} @@ to_tsquery($2::text::regconfig, ${at})`
    const hasOne = dialect.oneAtATime && asked.includes(' | ') ? anyOf(asked.split(' | '), (word) => holds(`$${values.push(word)}`)) : holds('$1')
    const { text, names } = back(dialect, place, values)
    const those = `select ${placeNames(dialect, place.look)}* from ${table} where ${hasOne} and ${sqlFor(dialect, filter, values)} limit ${MOST_RANKED}`
    return hits(await line.rows(`select ${text} from (${those}) as those order by ts_rank_cd(${document}, to_tsquery($2::text::regconfig, $1)) desc limit ${most}`, values, signal), names)
  },
  async byMeaning(line, place, { vector, most, filter, signal }) {
    const { name, type, by } = vectorField(place)!
    const column = quoted(name)
    const values: unknown[] = [vectorText(vector)]
    const { text: select, names } = back(dialect, place, values)
    const where = (beside: unknown[]): string => `${column} is not null and ${sqlFor(dialect, filter, beside)}`
    return hits(await nearest(dialect, line, { table: tableOf(place.index), select, where, near: `${column} ${by} $1::${type}`, likeness: `1 - (${column} <=> $1::${type})`, isAll: filter === null, isView: place.look.knownBy === 'look', values, most, signal }), names)
  },
  async one(line, place, id, signal) {
    const row = rowOf(dialect, place, id)
    if (row === null) return null
    const values: unknown[] = [id]
    const { text, names } = back(dialect, place, values)
    return hits(await line.rows(`select ${text} from ${tableOf(place.index)} where ${row} limit 1`, values, signal), names)[0] ?? null
  },
  own,
})

/** The table that the Runtime makes for itself: which type its vectors have, and the lines that make its indexes. */
interface Ours {
  typeOf(size: number): 'vector' | 'halfvec'
  indexes(index: string, size: number): string[]
}
export const tableOfOurs = (dialect: Dialect, { typeOf, indexes }: Ours): OwnIndex<SqlLine> => ({
  atOnce: 500,
  names: { begins: 'nexgile', between: '_' },
  async make(line, index, size, signal, hasBegun = false) {
    await dialect.check?.(line, signal)
    const table = tableOf(index)
    const [there] = await line.rows('select to_regclass($1) is not null as is_there', [table], signal)
    const isThere = there?.is_there === true
    if (isThere && !hasBegun) return 'there'
    if (!isThere) await line.rows(`create table ${table} (id uuid primary key, document text not null, number integer not null, since integer not null, until integer not null, readers text[] not null, vector ${typeOf(size)}(${Math.trunc(size)}) not null)`, [], signal, true)
    for (const made of indexes(index, size)) await line.rows(made, [], signal, true)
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
    const reader = mayRead(readers)
    const where = (beside: unknown[]): string => ['since <= $2', 'until > $2', ...(reader ? [`readers && $${beside.push(reader)}::text[]`] : []), ...(documents ? [`document = any($${beside.push(documents)}::text[])`] : [])].join(' and ')
    const way = `vector <=> $1::${typeOf(vector.length)}`
    // pgvector itself goes on until it has as many that fit as were asked for
    const rows = await nearest(dialect, line, { table: tableOf(index), select: 'document, number', where, near: way, likeness: `1 - (${way})`, isAll: !dialect.fewTogether, values: [vectorText(vector), version], most, signal })
    return rows.map(({ document, number, likeness }) => ({ document: String(document), number: Number(number), likeness: numberOf(likeness) ?? 0 }))
  },
})
