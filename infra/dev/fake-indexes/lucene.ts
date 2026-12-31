/** A made-up OpenSearch and a made-up Elasticsearch: the part of their language that searches ask for, as versions 3 and 9 answer. */
import type { Reply } from '../fake-warehouses/core.ts'
import { type Asked, No, startStore } from './http.ts'
import { byWords, compared, type Fields, isObject, isVector, listOf, moment, nearest, otherThan, type Row, valueAt, type Way, wordsOf } from './shelf.ts'

type Name = 'opensearch' | 'elasticsearch'
interface Index { mappings: Fields; settings: Fields; rows: Map<string, Row> }
const TYPES = ['text', 'match_only_text', 'keyword', 'constant_keyword', 'integer', 'long', 'double', 'float', 'date', 'boolean', 'knn_vector', 'dense_vector', 'object']

const no = (status: number, type: string, reason: string): No => new No({ status, body: { error: { root_cause: [{ type, reason }], type, reason }, status } })
const only = (value: unknown, known: readonly string[], where: string): Fields => {
  if (!isObject(value)) throw no(400, 'parsing_exception', `[${where}] expected an object`)
  const other = otherThan(value, known)
  if (other !== undefined) throw no(400, 'parsing_exception', `[${where}] query does not support [${other}]`)
  return value
}
/** The one field that a piece of a question is about, with what it says about it. */
const about = (value: unknown, where: string): [string, any] => {
  const [first, ...others] = Object.entries(only(value, Object.keys(value as object), where))
  if (!first || others.length > 0) throw no(400, 'parsing_exception', `[${where}] malformed query, expected one field`)
  return first
}

function mappingOf(mappings: Fields, name: string): Fields | undefined {
  let here: Fields | undefined = mappings
  const steps = name.split('.')
  for (const [at, step] of steps.entries()) {
    const found: Fields | undefined = here?.properties?.[step]
    if (!found && at === steps.length - 1) return here?.fields?.[step]
    here = found
  }
  return here
}

class Searching {
  constructor(private readonly name: Name, private readonly index: Index) {}

  /** What a field of a row has, as the index knows it: a text as its words, a keyword as it is. */
  private terms(field: string, row: Row): unknown[] {
    const mapping = mappingOf(this.index.mappings, field)
    if (!mapping || mapping.index === false) return []
    const isInside = mappingOf(this.index.mappings, field.split('.').slice(0, -1).join('.'))?.fields !== undefined
    const values = listOf(valueAt(row.values, isInside ? field.split('.').slice(0, -1).join('.') : field))
    return mapping.type === 'text' ? values.flatMap(wordsOf) : values
  }

  /** A piece of a question. `near`: those that a search for vectors has found. */
  read(query: unknown): (row: Row) => boolean {
    const [kind, body] = about(query, 'query')
    switch (kind) {
      case 'match_all': return () => true
      case 'ids': return ({ id }) => listOf(only(body, ['values'], 'ids').values).includes(id)
      case 'bool': {
        const { must, filter, should, must_not: mustNot, minimum_should_match: least } = only(body, ['must', 'filter', 'should', 'must_not', 'minimum_should_match', 'boost'], 'bool')
        const [all, any, none] = [[...listOf(must), ...listOf(filter)], listOf(should), listOf(mustNot)].map((some) => some.map((one) => this.read(one)))
        const needed = least ?? (any!.length > 0 && all!.length === 0 ? 1 : 0)
        return (row) => all!.every((one) => one(row)) && any!.filter((one) => one(row)).length >= needed && !none!.some((one) => one(row))
      }
      case 'terms': {
        const [field, values] = about(body, 'terms')
        if (!Array.isArray(values)) throw no(400, 'parsing_exception', '[terms] query does not support a single value')
        return (row) => this.terms(field, row).some((one) => values.some((value) => value === one || String(value) === String(one)))
      }
      case 'prefix': {
        const [field, one] = about(body, 'prefix')
        const { value } = only(one, ['value', 'case_insensitive'], 'prefix')
        return (row) => this.terms(field, row).some((has) => String(has).startsWith(value))
      }
      case 'exists': {
        const { field } = only(body, ['field'], 'exists')
        return ({ values }) => listOf(valueAt(values, field)).length > 0
      }
      case 'range': {
        const [field, signs] = about(body, 'range')
        const { format: _, ...ways } = only(signs, ['lt', 'lte', 'gt', 'gte', 'format'], 'range')
        const isDay = mappingOf(this.index.mappings, field)?.type === 'date'
        for (const value of Object.values(ways)) if (isDay && Number.isNaN(moment(value))) throw no(400, 'parse_exception', `failed to parse date field [${String(value)}]`)
        return (row) => this.terms(field, row).some((has) => Object.entries(ways).every(([sign, value]) => {
          const way = isDay ? compared(moment(has), moment(value)) : compared(has, value)
          return way !== undefined && { lt: way < 0, lte: way <= 0, gt: way > 0, gte: way >= 0 }[sign]
        }))
      }
      case 'multi_match': {
        const { fields, query: words } = only(body, ['query', 'fields', 'operator', 'type'], 'multi_match')
        return (row) => wordsOf(words).some((word) => listOf(fields).some((field) => this.terms(String(field), row).includes(word)))
      }
    }
    throw no(400, 'parsing_exception', `unknown query [${kind}]`)
  }

  private near(body: Fields): Array<{ row: Row; score: number }> {
    const isOpen = this.name === 'opensearch'
    const [field, { vector, k, filter }] = isOpen ? ((([name, one]) => [name, only(one, ['vector', 'k', 'filter', 'min_score', 'method_parameters'], 'knn')])(about(body, 'knn')) as [string, Fields]) : ((({ field: name, query_vector: vector, k, filter, num_candidates: many }) => {
      if (many !== undefined && (many < k || many > 10_000)) throw no(400, 'illegal_argument_exception', `[num_candidates] cannot be less than [k] or exceed [10000]`)
      return [name, { vector, k, filter }]
    })(only(body, ['field', 'query_vector', 'k', 'num_candidates', 'filter', 'similarity', 'boost'], 'knn')) as [string, Fields])
    const mapping = mappingOf(this.index.mappings, field)
    if (mapping?.type !== (isOpen ? 'knn_vector' : 'dense_vector')) throw no(400, 'query_shard_exception', `failed to create query: [${field}] is not a vector field`)
    const size = mapping.dimension ?? mapping.dims
    if (!isVector(vector, size)) throw no(400, 'query_shard_exception', `failed to create query: the query vector has a different dimension [${listOf(vector).length}] than the index vectors [${size}]`)
    const said = String(isOpen ? (mapping.method?.space_type ?? mapping.space_type ?? 'l2') : (mapping.similarity ?? 'cosine'))
    const way: Way = said.startsWith('cos') ? 'cosine' : said.startsWith('l2') ? 'euclid' : 'dot'
    const those = listOf(filter).map((one) => this.read(one))
    return nearest(this.index.rows.values(), { name: field, vector, most: k, way, fits: (row) => those.every((one) => one(row)) })
      .map(({ row, near }) => ({ row, score: way === 'euclid' ? 1 / (1 + near) : way === 'cosine' || !isOpen ? (1 + near) / 2 : near >= 0 ? near + 1 : 1 / (1 - near) }))
  }

  search(body: Fields): Array<{ row: Row; score: number | null }> {
    const { query = { match_all: {} }, size = 10 } = only(body, ['query', 'size', '_source', 'timeout', 'track_total_hits'], 'search')
    const [kind, inside] = about(query, 'query')
    if (kind === 'knn') return this.near(inside).slice(0, size)
    const fits = this.read(query)
    const words = kind === 'bool' ? listOf(inside.must).find((one) => isObject(one) && 'multi_match' in one) : undefined
    if (words) {
      const { multi_match: match } = words as Fields
      return byWords(this.index.rows.values(), { fields: match.fields, query: match.query, most: size, fits })
    }
    return [...this.index.rows.values()].filter(fits).slice(0, size).map((row) => ({ row, score: 1 }))
  }
}

/** Only the wanted fields, still one in the other. */
function chosen(values: Fields, names: readonly string[] | null): Fields {
  if (names === null) return values
  const result: Fields = {}
  for (const name of names) {
    const value = valueAt(values, name)
    if (value === undefined) continue
    const steps = name.split('.')
    let here = result
    for (const step of steps.slice(0, -1)) here = here[step] ??= {}
    here[steps.at(-1)!] = value
  }
  return result
}

export function startLucene(name: Name, { port, authorization }: { port?: number; authorization?: string | null } = {}) {
  const indexes = new Map<string, Index>()
  const vectorType = name === 'opensearch' ? 'knn_vector' : 'dense_vector'
  const checked = (properties: Fields): void => {
    for (const [field, one] of Object.entries(properties)) {
      if (one.properties) checked(one.properties)
      else if (!TYPES.includes(one.type) || (/vector$/.test(one.type) && one.type !== vectorType)) throw no(400, 'mapper_parsing_exception', `No handler for type [${one.type}] declared on field [${field}]`)
    }
  }
  const put = (index: Index, id: string, values: Fields): Fields | null => {
    const vectors: Record<string, number[]> = {}
    const walk = (properties: Fields = {}, before = ''): Fields | null => {
      for (const [field, one] of Object.entries(properties)) {
        const value = valueAt(values, before + field)
        if (one.properties) {
          const problem = walk(one.properties, `${before}${field}.`)
          if (problem) return problem
        } else if (one.type === vectorType && value !== undefined && value !== null) {
          if (!isVector(value, one.dimension ?? one.dims)) return { type: 'document_parsing_exception', reason: `[1:1] failed to parse: Vector dimension mismatch. Expected: ${one.dimension ?? one.dims}, Given: ${listOf(value).length}` }
          vectors[before + field] = value
        } else if (one.type === 'date' && value !== undefined && value !== null && Number.isNaN(moment(value))) return { type: 'document_parsing_exception', reason: `failed to parse field [${field}] of type [date]` }
      }
      return null
    }
    const problem = walk(index.mappings.properties)
    if (!problem) index.rows.set(id, { id, values, vectors })
    return problem
  }
  const answer = (asked: Asked): Reply => {
    if (asked.steps.length === 1 && asked.steps[0] === '' && asked.method === 'GET') return { status: 200, body: { cluster_name: 'made-up', version: { number: '9.2.0' } } }
    const { method, steps, body, lines, query } = asked
    const [at = '', what = ''] = steps
    const found = indexes.get(at)
    const route = `${method} ${what}`
    if (route === 'PUT ') {
      if (found) throw no(400, 'resource_already_exists_exception', `index [${at}/x] already exists`)
      const { settings = {}, mappings = {} } = only(body ?? {}, ['settings', 'mappings', 'aliases'], 'create index')
      if (!/^[a-z0-9][a-z0-9._-]*$/.test(at)) throw no(400, 'invalid_index_name_exception', `Invalid index name [${at}], must be lowercase`)
      checked(mappings.properties ?? {})
      indexes.set(at, { mappings, settings, rows: new Map() })
      return { status: 200, body: { acknowledged: true, shards_acknowledged: true, index: at } }
    }
    if (!found && route === 'POST _bulk') {
      // to write makes the index, without a word, and lists of numbers are only numbers there
      indexes.set(at, { mappings: { properties: {} }, settings: {}, rows: new Map() })
      return answer(asked)
    }
    if (!found) throw no(404, 'index_not_found_exception', `no such index [${at}]`)
    switch (route) {
      case 'DELETE ':
        indexes.delete(at)
        return { status: 200, body: { acknowledged: true } }
      case 'GET _mapping': return { status: 200, body: { [at]: { mappings: found.mappings } } }
      case 'GET _field_caps': {
        const names = String(query.get('fields')).split(',')
        return { status: 200, body: { indices: [at], fields: Object.fromEntries(names.filter((one) => found.mappings.properties?.[one]).map((one) => { const { type } = found.mappings.properties[one]; return [one, { [type]: { type, metadata_field: false, searchable: true, aggregatable: !/vector$/.test(type) } }] })) } }
      }
      case 'GET _count': return { status: 200, body: { count: found.rows.size, _shards: { total: 1, successful: 1, skipped: 0, failed: 0 } } }
      case 'POST _search': {
        const hits = new Searching(name, found).search(body)
        const { includes } = isObject(body._source) ? body._source : { includes: Array.isArray(body._source) ? body._source : null }
        return { status: 200, body: { took: 3, timed_out: false, _shards: { total: 1, successful: 1, skipped: 0, failed: 0 }, hits: { total: { value: hits.length, relation: 'eq' }, max_score: hits[0]?.score ?? null, hits: hits.map(({ row, score }) => ({ _index: at, _id: row.id, _score: score, _source: chosen(row.values, includes) })) } } }
      }
      case 'POST _bulk': {
        const items: Fields[] = []
        for (let line = 0; line < lines.length; line++) {
          const [action, { _id: id }] = about(lines[line], 'bulk') as [string, Fields]
          if (action === 'delete') items.push({ delete: { _index: at, _id: id, ...(found.rows.delete(id) ? { result: 'deleted', status: 200 } : { result: 'not_found', status: 404 }) } })
          else if (action === 'index') {
            const error = put(found, id, lines[++line]!)
            items.push({ index: { _index: at, _id: id, ...(error ? { status: 400, error } : { result: 'created', status: 201 }) } })
          } else throw no(400, 'illegal_argument_exception', `Malformed action/metadata line [${line + 1}]`)
        }
        return { status: 200, body: { took: 5, errors: items.some((one) => Object.values(one)[0].error), items } }
      }
    }
    return { status: 405, body: { error: `Incorrect HTTP method for uri [/${steps.join('/')}] and method [${method}]`, status: 405 } }
  }
  return startStore({
    signIn: authorization === null ? null : { header: 'authorization', value: authorization ?? (name === 'elasticsearch' ? 'ApiKey bWFkZTp1cC1rZXk=' : `Basic ${btoa('reader:made-up-word')}`) },
    noSignIn: { status: 401, body: { error: { type: 'security_exception', reason: 'unable to authenticate' }, status: 401 }, headers: { 'www-authenticate': 'Basic realm="security"' } },
    failure: (status) => ({ status, body: { error: { type: status === 429 ? 'es_rejected_execution_exception' : 'exception', reason: 'ordered' }, status } }),
    notJson: { status: 400, body: { error: { type: 'x_content_parse_exception', reason: 'Unexpected character' }, status: 400 } },
    answer,
  }, port)
}
