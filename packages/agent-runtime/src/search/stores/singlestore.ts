/** SingleStore in its dialect of MySQL. How it is asked, and what of it was read: `singlestore-text.ts`. An index is a table or a view here, with its database or without it. */
import { back, besideOf, check, kindOfColumn, nameOf, quoted, rowOf, sqlFor, tableOf, TITLE, versionOf } from './singlestore-text.ts'
import { type FieldKind, flat, type IndexField, type IndexPlace, type IndexStore, kindOf, loose, mayRead, type Measure, numberOf, type OwnIndex, type SqlLine, StoreProblem } from './store.ts'

/** So many that the index finds are compared with the conditions, at least. */
const LOOKS_AT = 100
/** How far an index looks for the near ones. As it is set over there, it misses too many of them. */
const FAR = { hnsw: '"ef":200', ivf: '"nprobe":32' }
function indexOver(options: unknown): { measure: Measure; far: string } {
  let given: Record<string, unknown> = {}
  try {
    given = loose(JSON.parse(String(options) || '{}'))
  } catch {
    // written in another form: then it works with what is usual there
  }
  const type = String(given.index_type ?? 'AUTO').toUpperCase()
  const lists = numberOf(given.nlist)
  return { measure: String(given.metric_type ?? 'DOT_PRODUCT').toUpperCase() === 'EUCLIDEAN_DISTANCE' ? 'euclid' : 'dot', far: type.startsWith('HNSW') ? FAR.hnsw : type.startsWith('IVF') && (lists === null || lists >= 32) ? FAR.ivf : '' }
}
/**
 * The index gives what is nearest, and then the conditions take out what does not fit. The version 10 goes on by itself until it has enough. The one
 * before it does not, so when too few are left, all that fit are compared.
 */
async function nearest(most: number, far: string, ask: (how: string) => Promise<Array<Record<string, unknown>>>): Promise<Array<Record<string, unknown>>> {
  const found = await ask(`search_options '{${[`"k":${Math.max(LOOKS_AT, most)}`, ...(far === '' ? [] : [far])].join(',')}}'`)
  return found.length >= most ? found : ask('use index ()')
}
/** `VECTOR(384, F32)`. One with whole numbers has too little in it to be compared with a question. */
const VECTOR = /^vector\((\d+), ?(F16|F32|F64)\)/i
const ELEMENTS: Readonly<Record<string, string>> = { F16: 'float16', F32: 'float32', F64: 'float64' }

const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null
const wordsField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, words }) => name === fields.text && words) ?? null

const THERE = 'select column_name as name, data_type as type, column_type as whole from information_schema.columns where table_schema = coalesce(?, database()) and table_name = ? order by ordinal_position'
const INDEXES = 'select index_name as called, column_name as name, index_type as type, non_unique as repeats, index_options as options from information_schema.statistics where table_schema = coalesce(?, database()) and table_name = ?'

/** Words that Lucene reads as words. A sign of its language has a stroke before it. */
const inLucene = (column: string, words: readonly string[]): string => `${column.replace(/[^\p{L}\p{N}_]/gu, String.raw`\$&`)}:(${words.map((word) => `"${word.replace(/["\\]/g, ' ')}"`).join(' OR ')})`

export const singlestore: IndexStore<SqlLine> = {
  title: TITLE,
  can: (place) => ({ words: wordsField(place) ? 'ranked' : null, meaning: vectorField(place) !== null, write: true }),
  version: versionOf,
  async look(line, index, signal) {
    await check(line, signal)
    const { database, table } = nameOf(index)
    const columns = await line.rows(THERE, [database, table], signal)
    if (columns.length === 0) throw new StoreProblem('no_index', `${TITLE} has no table "${index}", or this account may not see it.`)
    const indexes = await line.rows(INDEXES, [database, table], signal)
    const [count] = await line.rows(`select count(*) as parts from ${tableOf(index)}`, [], signal)
    // the older index over words is asked in another way, and only the text of the table says which one it is
    const hasWords = indexes.some(({ type }) => type === 'FULLTEXT')
    const [made] = hasWords ? await line.rows(`show create table ${tableOf(index)}`, [], signal) : []
    const isOlder = hasWords && !/FULLTEXT USING VERSION 2/i.test(String(made?.['Create Table']))
    const json = columns.filter(({ type }) => String(type).toLowerCase() === 'json').map(({ name }) => String(name))
    const inJson = new Map<string, FieldKind>()
    if (json.length > 0) {
      const some = await line.rows(`select ${json.map((name, at) => `${quoted(name)} as f${at}`).join(', ')} from ${tableOf(index)} limit 20`, [], signal)
      for (const row of some) for (const [name, value] of Object.entries(flat(Object.fromEntries(json.map((one, at) => [one, row[`f${at}`]]))))) if (value !== null) inJson.set(name, kindOf(value))
    }
    // a key over one column. One over several says nothing about each of them
    const alone = (name: unknown): boolean => indexes.some((one) => one.name === name && numberOf(one.repeats) === 0 && indexes.filter(({ called }) => called === one.called).length === 1)
    const key = columns.find(({ name, whole }) => alone(name) && ['text', 'number'].includes(kindOfColumn(String(whole).replace(/\W.*$/, ''), String(whole))))
    return {
      parts: numberOf(count?.parts),
      isWhole: json.length === 0,
      ...(key ? { key: String(key.name) } : { knownBy: 'look' as const }),
      fields: [
        ...columns.filter(({ name }) => !json.includes(String(name))).map(({ name, type, whole }): IndexField => {
          const [, size, element] = VECTOR.exec(String(whole)) ?? []
          const common = { name: String(name), type: String(type).toLowerCase() }
          if (size !== undefined && element !== undefined) {
            const by = indexes.find((one) => one.name === name && one.type === 'VECTOR')
            const near = by && indexOver(by.options)
            return { ...common, kind: 'vector', type: element.toUpperCase(), size: Number(size), measure: near?.measure ?? 'cosine', element: ELEMENTS[element.toUpperCase()]!, ...(near && { by: near.far }), filters: false, words: false, shows: false }
          }
          const kind = kindOfColumn(common.type, String(whole))
          const words = kind === 'text' && indexes.some((one) => one.name === name && one.type === 'FULLTEXT')
          return { ...common, kind, filters: kind !== 'other', words, shows: kind !== 'other', ...(words && { by: isOlder ? 'older' : 'lucene' }) }
        }),
        // a column with a list, or what lies in one
        ...[...inJson].map(([name, kind]): IndexField => ({ name, kind, type: 'json', filters: true, words: false, shows: true })),
      ],
    }
  },
  async some(line, place, most, signal) {
    const values: unknown[] = []
    const { text, hits } = back(place, values)
    return hits(await line.rows(`select ${text} from ${tableOf(place.index)} limit ${most}`, values, signal))
  },
  async byWords(line, place, { words, most, filter, signal }) {
    const { name, by } = wordsField(place)!
    const table = tableOf(place.index)
    const holds = by === 'older' ? `match(${quoted(name)}) against (?)` : `match(table ${table}) against (?)`
    const asked = by === 'older' ? words.map((word) => `"${word.replace(/["\\]/g, ' ')}"`).join(' ') : inLucene(name, words)
    const values: unknown[] = []
    const { text, hits } = back(place, values)
    values.push(asked)
    const fits = sqlFor(filter, values)
    return hits(await line.rows(`select ${text} from ${table} where ${holds} and ${fits} order by ${holds} desc limit ${most}`, [...values, asked], signal))
  },
  async byMeaning(line, place, { vector, most, filter, signal }) {
    const { name, type, by, measure } = vectorField(place)!
    const column = quoted(name)
    const { asked: question, value: asked } = besideOf(vector, type)
    const values: unknown[] = []
    const { text, hits } = back(place, values)
    const alike = `(${column} <*> ${question}) / sqrt(${column} <*> ${column})`
    values.push(asked)
    const fits = sqlFor(filter, values)
    const ask = (way: string) => line.rows(`select ${text}, ${alike} as likeness from ${tableOf(place.index)} where ${column} is not null and ${fits} order by ${way} limit ${most}`, [...values, asked], signal)
    if (by === undefined) return hits(await ask(`${alike} desc`))
    const [sign, order] = measure === 'euclid' ? ['<->', 'asc'] : ['<*>', 'desc']
    return hits(await nearest(most, by, (how) => ask(`${column} ${sign} ${question} ${how} ${order}`)))
  },
  async one(line, place, id, signal) {
    const values: unknown[] = []
    const { text, hits } = back(place, values)
    const row = rowOf(place, id, values)
    return row === null ? null : (hits(await line.rows(`select ${text} from ${tableOf(place.index)} where ${row} limit 1`, values, signal))[0] ?? null)
  },
  own: ownInSinglestore(),
}

/** The table that the Runtime makes for itself. */
function ownInSinglestore(): OwnIndex<SqlLine> {
  const columns = ['id', 'document', 'number', 'since', 'until', 'readers', 'vector']
  return {
    atOnce: 500,
    names: { begins: 'nexgile', between: '_' },
    async make(line, index, size, signal, hasBegun = false) {
      await check(line, signal)
      const { database, table } = nameOf(index)
      const isThere = (await line.rows(THERE, [database, table], signal)).length > 0
      // it comes with its indexes, or not at all
      if (isThere && !hasBegun) return 'there'
      await line.rows(
        `create table if not exists ${tableOf(index)} (id char(36) not null, document varchar(255) not null, number int not null, since int not null, until int not null, readers json not null, vector vector(${Math.trunc(size)}, F32) not null,
         sort key (), shard key (id), primary key (id) using hash, key by_document (document) using hash, vector index near (vector) index_options '{"index_type":"HNSW_FLAT","metric_type":"DOT_PRODUCT"}') collate utf8mb4_bin`, [], signal, true)
      return isThere ? 'there' : 'made'
    },
    async put(line, index, parts, signal) {
      if (parts.length === 0) return
      const row = `(?, ?, ?, ?, ?, ?, ${besideOf(parts[0]!.vector).asked})`
      const values = parts.flatMap(({ id, document, number, since, until, readers, vector }) => [id, document, number, since, until, JSON.stringify([...readers]), besideOf(vector).value])
      const others = columns.slice(1).map((one) => `${one} = values(${one})`)
      await line.rows(`insert into ${tableOf(index)} (${columns.join(', ')}) values ${parts.map(() => row).join(', ')} on duplicate key update ${others.join(', ')}`, values, signal, true)
    },
    async remove(line, index, ids, signal) {
      if (ids.length > 0) await line.rows(`delete from ${tableOf(index)} where id in (${ids.map(() => '?').join(', ')})`, ids, signal, true)
    },
    async drop(line, index, signal) {
      await line.rows(`drop table if exists ${tableOf(index)}`, [], signal, true)
    },
    async near(line, index, { vector, most, version, readers, documents, signal }) {
      const reader = mayRead(readers)
      if (documents?.length === 0) return []
      const where = ['since <= ?', 'until > ?', ...(reader ? [`(${reader.map(() => 'json_array_contains_string(readers, ?)').join(' or ')})`] : []), ...(documents ? [`document in (${documents.map(() => '?').join(', ')})`] : [])]
      const { asked, value } = besideOf(vector)
      const values = [value, version, version, ...(reader ?? []), ...(documents ?? [])]
      const rows = await nearest(most, FAR.hnsw, (how) => line.rows(`select document, number, vector <*> ${asked} as likeness from ${tableOf(index)} where ${where.join(' and ')} order by likeness ${how} desc limit ${most}`, values, signal))
      return rows.map(({ document, number, likeness }) => ({ document: String(document), number: Number(number), likeness: numberOf(likeness) ?? 0 }))
    },
  }
}
