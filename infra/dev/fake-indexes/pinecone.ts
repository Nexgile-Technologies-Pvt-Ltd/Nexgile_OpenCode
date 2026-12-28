/**
 * A made-up Pinecone, with one index of vectors or one with documents: https://docs.pinecone.io/reference/api/2026-10/data-plane. The program for
 * tests of its maker knows only vectors; what is said about documents is from the pages alone.
 */
import type { Reply } from '../fake-warehouses/core.ts'
import { type Asked, No, startStore } from './http.ts'
import { byWords, compared, type Fields, isObject, isVector, listOf, nearest, otherThan, type Row, type Way } from './shelf.ts'

const no = (status: number, message: string): No => new No({ status, body: { code: status === 404 ? 5 : 3, message, details: [] } })
const only = (value: unknown, known: readonly string[]): Fields => {
  if (!isObject(value)) throw no(400, 'Request body must be a JSON object')
  const other = otherThan(value, known)
  if (other !== undefined) throw no(400, `Invalid JSON payload received. Unknown name "${other}": Cannot find field.`)
  return value
}

function fits(filter: unknown): (row: Row) => boolean {
  if (filter === undefined) return () => true
  if (!isObject(filter) || Object.keys(filter).length === 0) throw no(400, 'illegal condition for filter')
  const each = Object.entries(filter).map(([name, one]): ((row: Row) => boolean) => {
    if (name === '$and' || name === '$or') {
      if (!Array.isArray(one) || one.length === 0) throw no(400, `the value of ${name} must be a non-empty list`)
      const all = one.map(fits)
      return (row) => (name === '$and' ? all.every((is) => is(row)) : all.some((is) => is(row)))
    }
    if (name.startsWith('$')) throw no(400, `${name} is not a valid operator`)
    const [first, ...others] = Object.entries(isObject(one) ? one : { $eq: one })
    if (!first || others.length > 0) throw no(400, 'only one operator for a field')
    const [sign, value] = first
    const has = ({ values }: Row): unknown[] => listOf(values[name])
    switch (sign) {
      case '$eq':
      case '$ne':
        if (Array.isArray(value) || isObject(value)) throw no(400, `the ${sign} operator must be followed by a string, boolean or number, got ${JSON.stringify(value)}`)
        return (row) => has(row).includes(value) === (sign === '$eq')
      case '$in':
      case '$nin':
        if (!Array.isArray(value) || !value.every((is) => typeof is === 'string' || typeof is === 'number') || value.length > 10_000) throw no(400, `the ${sign} operator must be followed by a list of strings or numbers`)
        return (row) => has(row).some((is) => value.includes(is as never)) === (sign === '$in')
      case '$exists':
        if (typeof value !== 'boolean') throw no(400, 'the $exists operator must be followed by a boolean')
        return ({ values }) => (values[name] !== undefined) === value
      case '$lt':
      case '$lte':
      case '$gt':
      case '$gte':
        if (typeof value !== 'number') throw no(400, `the ${sign} operator must be followed by a number, got ${JSON.stringify(value)} instead`)
        return (row) => has(row).some((is) => { const way = compared(is, value); return way !== undefined && { $lt: way < 0, $lte: way <= 0, $gt: way > 0, $gte: way >= 0 }[sign] })
    }
    throw no(400, `${sign} is not a valid operator`)
  })
  return (row) => each.every((one) => one(row))
}

export interface PineconeOptions {
  port?: number
  key?: string
  size?: number
  metric?: 'cosine' | 'dotproduct' | 'euclidean'
  /** The fields of an index with documents: those with words, and the one with vectors. */
  documents?: { words: string[]; vector: string }
}
export function startPinecone({ port, key = 'made-up-pinecone-key', size = 16, metric = 'cosine', documents }: PineconeOptions = {}) {
  const namespaces = new Map<string, Map<string, Row>>()
  const rowsOf = (name: unknown): Map<string, Row> => {
    if (typeof name !== 'string') throw no(400, 'namespace is missing')
    return namespaces.get(name) ?? new Map()
  }
  const put = (namespace: string, { id, values, vectors }: Row): void => {
    if (typeof id !== 'string' || id === '' || id.length > 512) throw no(400, 'Vector ID must be a string of at most 512 characters')
    for (const vector of Object.values(vectors)) if (!isVector(vector, size)) throw no(400, `Vector dimension ${listOf(vector).length} does not match the dimension of the index ${size}`)
    for (const [name, value] of Object.entries(values)) if (value === null || isObject(value) || (Array.isArray(value) && !vectors[name] && !value.every((one) => typeof one === 'string'))) throw no(400, `Metadata value must be a string, number, boolean or list of strings, got '${JSON.stringify(value)}' for field '${name}'`)
    if (JSON.stringify(values).length > 40_960 && !documents) throw no(400, 'metadata size is larger than the limit of 40960 bytes per vector')
    if (!namespaces.has(namespace)) namespaces.set(namespace, new Map())
    namespaces.get(namespace)!.set(id, { id, values, vectors })
  }
  const way = ({ cosine: 'cosine', dotproduct: 'dot', euclidean: 'euclid' } as Record<string, Way>)[metric]!
  const vectorOf = (value: unknown): number[] => {
    if (!isVector(value, size)) throw no(400, `Query vector dimension ${listOf(value).length} does not match the dimension of the index ${size}`)
    return value
  }
  const answer = ({ method, steps, query, body, headers }: Asked): Reply => {
    const ok = (value: unknown): Reply => ({ status: 200, body: value })
    if (headers['x-pinecone-api-version'] === undefined) throw no(400, 'X-Pinecone-Api-Version is missing')
    const route = `${method} ${steps.join('/')}`
    if (route === 'POST describe_index_stats') return ok({ dimension: size, metric, indexFullness: 0, totalVectorCount: [...namespaces.values()].reduce((sum, { size: many }) => sum + many, 0), vectorType: 'dense', namespaces: Object.fromEntries([...namespaces].filter(([, { size: many }]) => many > 0).map(([name, { size: many }]) => [name, { vectorCount: many }])) })
    if (steps[0] === 'namespaces' && steps[2] === 'documents') {
      if (!documents) throw no(400, 'This operation is not supported for an index without a schema. Use the vector operations.')
      const namespace = steps[1]!
      const rows = rowsOf(namespace)
      const shown = ({ id, values }: Row, names: unknown, more: Fields = {}): Fields => ({ _id: id, ...more, ...Object.fromEntries(Object.entries(values).filter(([name]) => listOf(names).length === 0 || listOf(names).includes(name))) })
      switch (steps[3]) {
        case 'upsert': {
          for (const { _id: id, ...values } of listOf(only(body, ['documents']).documents) as Fields[]) put(namespace, { id, values, vectors: { [documents.vector]: values[documents.vector] } })
          return ok({ upsertedCount: body.documents.length })
        }
        case 'list': return ok({ documents: [...rows.keys()].slice(0, only(body, ['limit', 'prefix', 'pagination_token']).limit ?? 100).map((id) => ({ _id: id })), namespace, usage: { read_units: 1 } })
        case 'fetch': {
          const { ids, include_fields: names } = only(body, ['ids', 'include_fields'])
          return ok({ documents: Object.fromEntries(listOf(ids).flatMap((id) => (rows.has(String(id)) ? [[id, shown(rows.get(String(id))!, names)]] : []))), namespace, usage: { read_units: 1 } })
        }
        case 'search': {
          const { score_by: by, top_k: most, include_fields: names = ['_id'], filter } = only(body, ['score_by', 'top_k', 'include_fields', 'filter'])
          const [{ type, field, query: words, values }] = by as [Fields]
          const is = fits(filter)
          if (type === 'dense_vector') {
            if (field !== documents.vector) throw no(400, `field "${field}" is not a dense vector field`)
            return ok({ matches: nearest(rows.values(), { name: field, vector: vectorOf(values), most, way, fits: is }).map(({ row, near }) => shown(row, names, { _score: near })), namespace })
          }
          if (type !== 'text' || !documents.words.includes(field)) throw no(400, `field "${field}" is not enabled for full-text search`)
          return ok({ matches: byWords(rows.values(), { fields: [field], query: words, most, fits: is }).map(({ row, score }) => shown(row, names, { _score: score })), namespace })
        }
      }
      return { status: 404, body: '' }
    }
    if (documents) throw no(400, 'This operation is not supported for an index with a schema. Use the document operations.')
    switch (route) {
      case 'POST vectors/upsert': {
        const { namespace = '', vectors } = only(body, ['namespace', 'vectors'])
        if (listOf(vectors).length > 1000) throw no(400, 'Batch size exceeds 1000')
        for (const one of listOf(vectors)) {
          const { id, values, metadata = {} } = only(one, ['id', 'values', 'metadata', 'sparseValues'])
          put(namespace, { id, values: metadata, vectors: { '': values } })
        }
        return ok({ upsertedCount: listOf(vectors).length })
      }
      case 'POST vectors/delete': {
        const { namespace = '', ids, deleteAll } = only(body, ['namespace', 'ids', 'deleteAll', 'filter'])
        if (!namespaces.has(namespace)) throw no(404, 'Namespace not found')
        if (deleteAll === true) namespaces.delete(namespace)
        else for (const id of listOf(ids)) rowsOf(namespace).delete(String(id))
        return ok({})
      }
      case 'GET vectors/list': return ok({ vectors: [...rowsOf(query.get('namespace') ?? '').keys()].slice(0, Number(query.get('limit') ?? 100)).map((id) => ({ id })), namespace: query.get('namespace'), usage: { readUnits: 1 } })
      case 'GET vectors/fetch': {
        const rows = rowsOf(query.get('namespace') ?? '')
        return ok({ vectors: Object.fromEntries(query.getAll('ids').flatMap((id) => (rows.has(id) ? [[id, { id, values: rows.get(id)!.vectors[''], metadata: rows.get(id)!.values }]] : []))), namespace: query.get('namespace'), usage: { readUnits: 1 } })
      }
      case 'POST query': {
        const { namespace = '', topK, vector, includeMetadata = false, filter } = only(body, ['namespace', 'topK', 'vector', 'includeMetadata', 'includeValues', 'filter', 'id'])
        if (!Number.isInteger(topK) || topK < 1 || topK > 10_000) throw no(400, 'topK must be between 1 and 10000')
        return ok({ matches: nearest(rowsOf(namespace).values(), { name: '', vector: vectorOf(vector), most: topK, way, fits: fits(filter) }).map(({ row, near }) => ({ id: row.id, score: near, values: [], ...(includeMetadata && { metadata: row.values }) })), namespace, usage: { readUnits: 6 } })
      }
    }
    return { status: 404, body: '' }
  }
  return startStore({
    signIn: { header: 'api-key', value: key },
    noSignIn: { status: 401, body: 'Invalid API Key' },
    failure: (status) => ({ status, body: { code: 8, message: 'ordered', details: [] }, ...(status === 429 && { headers: { 'retry-after': '1' } }) }),
    notJson: { status: 400, body: { code: 3, message: 'Invalid JSON payload received.', details: [] } },
    answer,
  }, port)
}
