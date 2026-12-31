/** A made-up Qdrant: https://api.qdrant.tech/api-reference, as version 1.21 answers. */
import type { Reply } from '../fake-warehouses/core.ts'
import { type Asked, No, startStore } from './http.ts'
import { compared, type Fields, isObject, isVector, listOf, moment, nearest, otherThan, type Row, valueAt, type Way, wordsOf } from './shelf.ts'

interface Vector { size: number; distance: 'Cosine' | 'Dot' | 'Euclid' | 'Manhattan'; datatype?: string }
interface Collection { vectors: Record<string, Vector>; isNamed: boolean; schema: Record<string, Fields>; rows: Map<string, Row> }
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
const SCHEMAS = ['keyword', 'integer', 'float', 'geo', 'text', 'bool', 'datetime', 'uuid']

const no = (status: number, error: string): No => new No({ status, body: { status: { error }, time: 0.0001 } })
const ok = (result: unknown): Reply => ({ status: 200, body: { result, status: 'ok', time: 0.0004 } })
const wrong = (what: string): No => no(400, `Format error in JSON body: ${what}`)
const only = (value: unknown, known: readonly string[]): Fields => {
  if (!isObject(value)) throw wrong('expected a map')
  const other = otherThan(value, known)
  if (other !== undefined) throw wrong(`unknown field \`${other}\``)
  return value
}
const idOf = (id: unknown): string => {
  if ((typeof id === 'number' && Number.isInteger(id) && id >= 0) || (typeof id === 'string' && UUID.test(id))) return String(id)
  throw wrong(`value ${JSON.stringify(id)} is not a valid point ID, valid values are either an unsigned integer or a UUID`)
}

/** What a filter lets through. */
function fits(filter: unknown): (row: Row) => boolean {
  if (filter === undefined || filter === null) return () => true
  const { must, should, must_not: mustNot } = only(filter, ['must', 'should', 'must_not', 'min_should'])
  const each = (some: unknown) => listOf(some).map(condition)
  const [all, any, none] = [each(must), each(should), each(mustNot)]
  return (row) => all.every((one) => one(row)) && (any.length === 0 || any.some((one) => one(row))) && !none.some((one) => one(row))
}
function condition(one: unknown): (row: Row) => boolean {
  if (!isObject(one)) throw wrong('data did not match any variant of untagged enum Condition')
  if ('must' in one || 'should' in one || 'must_not' in one) return fits(one)
  if ('is_empty' in one) {
    const { key } = only(only(one, ['is_empty']).is_empty, ['key'])
    return ({ values }) => listOf(valueAt(values, key)).length === 0
  }
  const { key, match, range } = only(one, ['key', 'match', 'range'])
  if (typeof key !== 'string' || (match === undefined) === (range === undefined)) throw wrong('data did not match any variant of untagged enum Condition')
  const having = (is: (value: unknown) => boolean) => ({ values }: Row) => listOf(valueAt(values, key)).some(is)
  if (match !== undefined) {
    const { value, any, text_any: words } = only(match, ['value', 'any', 'text_any'])
    if (any !== undefined) {
      if (!Array.isArray(any) || !(any.every((one) => typeof one === 'string') || any.every((one) => Number.isInteger(one)))) throw wrong('data did not match any variant of untagged enum MatchInterface')
      return having((has) => any.includes(has))
    }
    if (words !== undefined) {
      const wanted = wordsOf(words)
      return having((has) => wordsOf(has).some((word) => wanted.includes(word)))
    }
    if (typeof value === 'number' && !Number.isInteger(value)) throw wrong('data did not match any variant of untagged enum MatchInterface')
    return having((has) => has === value)
  }
  const signs = Object.entries(only(range, ['lt', 'lte', 'gt', 'gte']))
  const isDay = signs.every(([, value]) => typeof value === 'string')
  if (!isDay && !signs.every(([, value]) => typeof value === 'number')) throw wrong('data did not match any variant of untagged enum RangeInterface')
  if (isDay && signs.some(([, value]) => Number.isNaN(moment(value)) || !/T\d\d:\d\d/.test(value))) throw wrong('data did not match any variant of untagged enum RangeInterface')
  return having((has) => signs.every(([sign, value]) => {
    const way = isDay ? compared(moment(has), moment(value)) : compared(has, value)
    return way !== undefined && !Number.isNaN(way) && { lt: way < 0, lte: way <= 0, gt: way > 0, gte: way >= 0 }[sign]
  }))
}

const WAYS: Record<string, Way> = { Cosine: 'cosine', Dot: 'dot', Euclid: 'euclid' }
const shown = ({ id, values }: Row, names: unknown): Fields => {
  const payload = names === true ? values : names === false || names === undefined ? undefined : Object.fromEntries(listOf(names).map(String).filter((name) => valueAt(values, name) !== undefined).map((name) => [name.split('.')[0]!, valueAt(values, name.split('.')[0]!)]))
  return { id: /^\d+$/.test(id) ? Number(id) : id, ...(payload && { payload }) }
}

export function startQdrant({ port, key = 'made-up-qdrant-key' }: { port?: number; key?: string } = {}) {
  const collections = new Map<string, Collection>()
  const answer = ({ method, steps, body }: Asked): Reply => {
    const [first, name, what, more] = steps
    if (first === '' && method === 'GET') return { status: 200, body: { title: 'qdrant - vector search engine', version: '1.17.0' } }
    if (first === 'collections' && name === undefined && method === 'GET') return ok({ collections: [...collections.keys()].map((name) => ({ name })) })
    if (first !== 'collections' || name === undefined) return { status: 404, body: '' }
    const there = (): Collection => {
      const found = collections.get(name)
      if (!found) throw no(404, `Not found: Collection \`${name}\` doesn't exist!`)
      return found
    }
    const route = `${method} ${[what, more].filter((one) => one !== undefined).join('/')}`
    if (route === 'PUT ') {
      const { vectors } = only(body, ['vectors', 'hnsw_config', 'quantization_config', 'on_disk_payload'])
      if (collections.has(name)) throw no(409, `Wrong input: Collection \`${name}\` already exists!`)
      const isNamed = !('size' in vectors)
      for (const one of Object.values(isNamed ? vectors : { '': vectors })) if (!Number.isInteger(only(one, ['size', 'distance', 'datatype', 'hnsw_config', 'on_disk', 'multivector_config']).size) || !['Cosine', 'Dot', 'Euclid', 'Manhattan'].includes((one as Vector).distance)) throw wrong('data did not match any variant of untagged enum VectorsConfig')
      collections.set(name, { vectors: isNamed ? vectors : { '': vectors }, isNamed, schema: {}, rows: new Map() })
      return ok(true)
    }
    if (route === 'DELETE ') return ok(collections.delete(name))
    const collection = there()
    const { rows, vectors, isNamed } = collection
    const pointsOf = (some: Array<{ row: Row; near?: number }>, payload: unknown) => some.map(({ row, near }) => ({ ...shown(row, payload), ...(near !== undefined && { score: near, version: 1 }) }))
    switch (route) {
      case 'GET ':
        return ok({ status: 'green', points_count: rows.size, indexed_vectors_count: 0, segments_count: 2, config: { params: { vectors: isNamed ? vectors : vectors[''], shard_number: 1 } }, payload_schema: Object.fromEntries(Object.entries(collection.schema).map(([field, one]) => [field, { data_type: one.type, points: rows.size }])) })
      case 'PUT index': {
        const { field_name: field, field_schema: schema } = only(body, ['field_name', 'field_schema'])
        const type = isObject(schema) ? schema.type : schema
        if (typeof field !== 'string' || !SCHEMAS.includes(type)) throw wrong('data did not match any variant of untagged enum PayloadFieldSchema')
        collection.schema[field] = { type }
        return ok({ operation_id: 1, status: 'completed' })
      }
      case 'PUT points': {
        const { points } = only(body, ['points'])
        for (const point of listOf(points)) {
          const { id, vector, payload = {} } = only(point, ['id', 'vector', 'payload'])
          const given: Fields = isNamed ? vector : { '': vector }
          for (const [which, one] of Object.entries(given)) {
            if (!vectors[which]) throw no(400, `Wrong input: Not existing vector name error: ${which}`)
            if (!isVector(one, vectors[which].size)) throw no(400, `Wrong input: Vector dimension error: expected dim: ${vectors[which].size}, got ${listOf(one).length}`)
          }
          rows.set(idOf(id), { id: idOf(id), values: payload, vectors: given })
        }
        return ok({ operation_id: 2, status: 'completed' })
      }
      case 'POST points/delete': {
        for (const id of listOf(only(body, ['points']).points)) rows.delete(idOf(id))
        return ok({ operation_id: 3, status: 'completed' })
      }
      case 'POST points': {
        const { ids, with_payload: payload = true } = only(body, ['ids', 'with_payload', 'with_vector'])
        return ok(pointsOf(listOf(ids).flatMap((id) => (rows.has(idOf(id)) ? [{ row: rows.get(idOf(id))! }] : [])), payload))
      }
      case 'POST points/scroll': {
        const { limit = 10, filter, with_payload: payload = true } = only(body, ['limit', 'filter', 'with_payload', 'with_vector', 'offset', 'order_by'])
        return ok({ points: pointsOf([...rows.values()].filter(fits(filter)).slice(0, limit).map((row) => ({ row })), payload), next_page_offset: null })
      }
      case 'POST points/query': {
        const { query, using = '', limit = 10, filter, with_payload: payload } = only(body, ['query', 'using', 'limit', 'filter', 'with_payload', 'with_vector', 'params', 'score_threshold'])
        const about = vectors[using]
        if (!about) throw no(400, `Wrong input: Not existing vector name error: ${using}`)
        if (!isVector(query, about.size)) throw no(400, `Wrong input: Vector dimension error: expected dim: ${about.size}, got ${listOf(query).length}`)
        const found = nearest(rows.values(), { name: using, vector: query, most: limit, way: WAYS[about.distance]!, fits: fits(filter) })
        return ok({ points: pointsOf(found.map(({ row, near }) => ({ row, near: about.distance === 'Euclid' ? Math.sqrt(near) : near })), payload) })
      }
    }
    return { status: 404, body: '' }
  }
  return startStore({
    signIn: { header: 'api-key', value: key },
    noSignIn: { status: 401, body: 'Must provide an API key or an Authorization bearer token' },
    failure: (status) => ({ status, body: { status: { error: status === 429 ? 'Too many requests' : 'Service internal error: ordered' }, time: 0 }, ...(status === 429 && { headers: { 'retry-after': '1' } }) }),
    notJson: { status: 400, body: { status: { error: 'Format error in JSON body: expected value at line 1 column 1' }, time: 0 } },
    answer,
  }, port)
}
