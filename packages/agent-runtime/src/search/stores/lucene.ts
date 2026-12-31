/**
 * What OpenSearch and Elasticsearch have in common: the language of their questions and answers. Where the two differ, in their vectors, in what a
 * score means and in how an index is made, each one has its own file.
 */
import type { JsonObject } from '../../contracts/index.ts'
import { type Filter, type Writer, written } from './filter.ts'
import { type FieldKind, flat, type HttpLine, type IndexField, type IndexHit, type IndexLook, type IndexPlace, type IndexStore, loose, mayRead, numberOf, numbers, type OwnPart, StoreProblem, textOf, theList, wanted } from './store.ts'

export interface Dialect {
  title: string
  /** What the mapping says about a field with vectors. Null: it is none. */
  vectorOf(mapping: Record<string, unknown>): Pick<IndexField, 'size' | 'measure' | 'element'> | null
  /** The part of a question that finds the nearest ones among those that the filter lets through. */
  nearest(field: string, vector: number[], most: number, filter: JsonObject | null): JsonObject
  likeness(score: number, field: Pick<IndexField, 'measure' | 'element' | 'size'>): number | null
  own: { settings?: JsonObject; vector(size: number): JsonObject; field: Pick<IndexField, 'measure' | 'element'> }
}

const at = (index: string): string => `/${encodeURIComponent(index)}`
const KINDS: Readonly<Record<string, FieldKind>> = {
  text: 'text', match_only_text: 'text', semantic_text: 'text', keyword: 'texts', constant_keyword: 'texts', wildcard: 'texts',
  long: 'number', integer: 'number', short: 'number', byte: 'number', double: 'number', float: 'number', half_float: 'number', scaled_float: 'number', unsigned_long: 'number', date: 'day', date_nanos: 'day', boolean: 'yes',
}

const exact = ({ name, whole }: IndexField): string => whole ?? name

export function fieldsIn(mappings: unknown, dialect: Dialect, before = ''): IndexField[] {
  return Object.entries(loose(loose(mappings).properties)).flatMap(([name, one]): IndexField[] => {
    const mapping = loose(one)
    const long = before + name
    if (mapping.properties !== undefined) return fieldsIn(mapping, dialect, `${long}.`)
    const vector = dialect.vectorOf(mapping)
    if (vector) return [{ name: long, kind: 'vector', filters: false, words: false, shows: false, ...vector }]
    const type = String(mapping.type)
    const isText = type === 'text' || type === 'match_only_text' || type === 'semantic_text'
    const whole = Object.entries(loose(mapping.fields)).find(([, own]) => ['keyword', 'wildcard'].includes(String(loose(own).type)))?.[0]
    const isThere = mapping.index !== false
    return [{ name: long, kind: KINDS[type] ?? 'other', filters: isThere && (!isText || whole !== undefined), words: isText && isThere, shows: true, ...(isText && whole !== undefined && { whole: `${long}.${whole}` }) }]
  })
}

/** The fields that all of these indexes have. What only one of them can do, their common field cannot. */
function inAll([first = [], ...others]: ReadonlyArray<readonly IndexField[]>): IndexField[] {
  return first.flatMap((field) => {
    const same = others.map((fields) => fields.find(({ name, kind, size, measure }) => name === field.name && kind === field.kind && size === field.size && measure === field.measure))
    if (same.some((one) => one === undefined)) return []
    const all = [field, ...(same as IndexField[])]
    return [{ ...field, filters: all.every(({ filters, whole }) => filters && whole === field.whole), words: all.every(({ words }) => words) }]
  })
}

const FILTER: Writer<JsonObject> = {
  all: (filter) => ({ bool: { filter } }),
  any: (should) => ({ bool: { should, minimum_should_match: 1 } }),
  not: (one) => ({ bool: { must_not: [one] } }),
  in: (field, values) => ({ terms: { [exact(field)]: [...values] } }),
  is: (field, sign, value) => ({ range: { [exact(field)]: { [{ less: 'lt', at_most: 'lte', more: 'gt', at_least: 'gte' }[sign]]: value, ...(field.kind === 'day' && { format: 'strict_date_optional_time' }) } } }),
  begins: (field, value) => ({ prefix: { [exact(field)]: { value } } }),
  isThere: (field) => ({ exists: { field: field.name } }),
}

const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null

export function luceneStore(dialect: Dialect): IndexStore<HttpLine> {
  const { title } = dialect
  const filterFor = (filter: Filter | null): JsonObject | null => (filter ? written(filter, title, FILTER) : null)
  const search = async (line: HttpLine, place: Pick<IndexPlace, 'index'>, body: JsonObject, signal: AbortSignal): Promise<Array<Record<string, unknown>>> => {
    const { answer } = await line.ask({ method: 'POST', path: `${at(place.index)}/_search`, body }, signal)
    const { hits, timed_out: late, _shards: shards } = loose(answer)
    // some of the machines have answered: what the others have would be missing without a word
    if (late === true || (numberOf(loose(shards).failed) ?? 0) > 0) throw new StoreProblem('strange', `${title} answered with only a part of the index. Whoever looks after it can see why in its log.`)
    return theList(loose(hits).hits, title, 'hits').map(loose)
  }
  const hitsOf = (rows: Array<Record<string, unknown>>, likeness: (score: number) => number | null): IndexHit[] =>
    rows.map(({ _id: id, _score: score, _source: source }) => ({ id: textOf(id) ?? '', likeness: numberOf(score) === null ? null : likeness(numberOf(score)!), values: flat(source) }))
  const back = (place: IndexPlace) => ({ _source: { includes: wanted(place) } })
  const NONE = () => null

  return {
    title,
    can: (place) => ({ words: place.look.fields.some(({ name, words }) => name === place.fields.text && words) ? 'ranked' : null, meaning: vectorField(place) !== null, write: true }),
    version: async (line, signal) => loose(loose((await line.ask({ method: 'GET', path: '/' }, signal)).answer).version).number,
    async look(line, index, signal) {
      const [mapping, count] = await Promise.all([
        line.ask({ method: 'GET', path: `${at(index)}/_mapping` }, signal),
        line.ask({ method: 'GET', path: `${at(index)}/_count` }, signal),
      ])
      // behind another name there can be several indexes. All of them are asked, so a field has to be in each one
      const each = Object.values(loose(mapping.answer)).map((one) => fieldsIn(loose(one).mappings, dialect))
      if (each.length === 0) throw new StoreProblem('no_index', `${title} has no index with the name "${index}".`)
      const fields = inAll(each)
      return { parts: numberOf(loose(count.answer).count), fields, isWhole: true } satisfies IndexLook
    },
    some: async (line, place, most, signal) => hitsOf(await search(line, place, { size: most, query: { match_all: {} }, ...back(place) }, signal), NONE),
    async byWords(line, place, { words, most, filter, signal }) {
      const only = filterFor(filter)
      const names = [place.fields.text, place.fields.title].filter((name) => place.look.fields.some((one) => one.name === name && one.words)) as string[]
      // the words are a value here, and none of their signs means anything
      const query = { bool: { must: [{ multi_match: { query: words.join(' '), fields: names, operator: 'or' } }], ...(only && { filter: [only] }) } }
      return hitsOf(await search(line, place, { size: most, query, ...back(place) }, signal), NONE)
    },
    async byMeaning(line, place, { vector, most, filter, signal }) {
      const field = vectorField(place)!
      return hitsOf(await search(line, place, { size: most, query: dialect.nearest(field.name, numbers(vector), most, filterFor(filter)), ...back(place) }, signal), (score) => dialect.likeness(score, field))
    },
    async one(line, place, id, signal) {
      const rows = await search(line, place, { size: 1, query: { ids: { values: [id] } }, ...back(place) }, signal)
      return hitsOf(rows, NONE)[0] ?? null
    },
    own: {
      atOnce: 500,
      names: { begins: 'nexgile', between: '-' },
      async make(line, index, size, signal) {
        const keyword = { type: 'keyword' }
        const whole = { type: 'integer' }
        const { status, answer } = await line.ask({
          method: 'PUT', path: at(index), writes: true, takes: [400],
          body: { ...(dialect.own.settings && { settings: dialect.own.settings }), mappings: { dynamic: false, properties: { document: keyword, readers: keyword, number: whole, since: whole, until: whole, vector: dialect.own.vector(size) } } },
        }, signal)
        if (status !== 400) return 'made'
        const { type } = loose(loose(answer).error)
        if (type === 'resource_already_exists_exception') return 'there'
        throw new StoreProblem('strange', `${title} did not make the index "${index}" (${/^\w{1,80}$/.test(String(type)) ? String(type) : 'HTTP 400'}).`)
      },
      async put(line, index, parts, signal) {
        if (parts.length === 0) return
        // to write into an index that is not there makes one, which knows no vectors: when somebody has taken ours away, the parts of before would be missing without a word
        const { answer } = await line.ask({ method: 'GET', path: `${at(index)}/_field_caps`, query: { fields: 'vector' }, writes: true }, signal)
        if (loose(loose(loose(answer).fields).vector)[String(dialect.own.vector(1).type)] === undefined) throw new StoreProblem('no_index', `${title} has no index "${index}" for vectors any more, or this account may not see it.`)
        await bulk(line, title, index, parts.flatMap(({ id, vector, ...part }: OwnPart) => [{ index: { _id: id } }, { ...part, vector: numbers(vector) }]), signal)
      },
      remove: (line, index, ids, signal) => bulk(line, title, index, ids.map((id) => ({ delete: { _id: id } })), signal),
      async drop(line, index, signal) {
        await line.ask({ method: 'DELETE', path: at(index), writes: true, takes: [404] }, signal)
      },
      async near(line, index, { vector, most, version, readers, documents, signal }) {
        const reader = mayRead(readers)
        const filter: JsonObject[] = [{ range: { since: { lte: version } } }, { range: { until: { gt: version } } }, ...(reader ? [{ terms: { readers: reader } }] : []), ...(documents ? [{ terms: { document: [...documents] } }] : [])]
        const rows = await search(line, { index }, { size: most, query: dialect.nearest('vector', numbers(vector), most, { bool: { filter } }), _source: ['document', 'number'] }, signal)
        return hitsOf(rows, (score) => dialect.likeness(score, dialect.own.field)).map(({ likeness, values }) => ({ document: String(values.document), number: Number(values.number), likeness: likeness ?? 0 }))
      },
    },
  }
}

/** Each line has a word of its own about how it went, also when the whole request was taken. */
async function bulk(line: HttpLine, title: string, index: string, lines: readonly unknown[], signal: AbortSignal): Promise<void> {
  if (lines.length === 0) return
  const { answer } = await line.ask({ method: 'POST', path: `${at(index)}/_bulk`, query: { refresh: 'true' }, writes: true, lines }, signal)
  const wrong = theList(loose(answer).items, title, 'items').flatMap((one) => Object.values(loose(one)).map(loose)).find(({ status, error }) => error !== undefined && status !== 404)
  if (wrong) throw new StoreProblem('strange', `${title} did not take a part that the Runtime wrote (HTTP ${numberOf(wrong.status) ?? 0}).`)
}

