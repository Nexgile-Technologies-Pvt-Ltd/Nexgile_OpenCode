/**
 * A made-up ArangoDB: https://docs.arango.ai/arangodb/stable/develop/http-api/. Its questions are read by `aql.ts`. What it takes and what it refuses
 * was seen at the program 3.12.15 on 30 December 2026.
 */
import type { Reply } from '../fake-warehouses/core.ts'
import { Question } from './aql.ts'
import { type Asked, No, startStore } from './http.ts'
import { type Fields, isVector, listOf, otherThan, valueAt } from './shelf.ts'

interface Index { name: string; type: string; fields: string[]; params?: Fields; more: Fields }
interface Collection { rows: Map<string, Fields>; indexes: Index[] }
interface Holds { collections: Map<string, Collection>; views: Map<string, Fields> }

const no = (status: number, number: number, message: string): No => new No({ status, body: { error: true, code: status, errorNum: number, errorMessage: message } })
const NAME = /^[A-Za-z][\w-]{0,255}$/
const KEY = /^[\w\-:.@()+,=;$!*'%]{1,254}$/
const answered = (more: Fields = {}, status = 200): Reply => ({ status, body: { error: false, code: status, ...more } })

/** `hasVectors`: whether it was started with an index over vectors. */
export function startArango({ port, authorization = `Basic ${btoa('reader:made-up-word')}`, version = '3.12.15', hasVectors = true }: { port?: number; authorization?: string; version?: string; hasVectors?: boolean } = {}) {
  const databases = new Map<string, Holds>([['_system', { collections: new Map(), views: new Map() }]])

  /** It learns how the vectors lie as soon as there is one for each group. */
  const hasLearned = ({ params }: Index, { rows }: Collection): boolean => rows.size >= (params?.nLists as number)
  const fitsAll = ({ indexes }: Collection, row: Fields): boolean => indexes.every(({ type, fields, params }) => type !== 'vector' || isVector(valueAt(row, fields[0]!), params!.dimension as number))
  const shown = (one: Index, collection: Collection): Fields => ({
    id: one.name, name: one.name, type: one.type, fields: one.fields, sparse: false, unique: false, ...one.more,
    ...(one.params && { params: one.params, trainingState: hasLearned(one, collection) ? 'ready' : 'unusable', shards: { s1: { resolvedNLists: one.params.nLists } } }),
  })

  function indexes({ method, steps, query, body }: Asked, holds: Holds): Reply {
    const collection = collectionOf(holds, method === 'DELETE' ? steps[1]! : (query.get('collection') ?? ''))
    if (method === 'GET') return answered({ indexes: [{ id: '0', name: 'primary', type: 'primary', fields: ['_key'] }, ...collection.indexes.map((one) => shown(one, collection))] })
    if (method === 'DELETE') {
      const at = collection.indexes.findIndex(({ name }) => name === steps[2])
      if (at < 0) throw no(404, 1212, 'index not found')
      collection.indexes.splice(at, 1)
      return answered()
    }
    const { type, name, fields, params, ...more } = body as Fields
    const other = otherThan(more, ['storedValues', 'inBackground', 'sparse', 'unique'])
    if (other !== undefined || !Array.isArray(fields) || !['persistent', 'vector'].includes(type)) throw no(400, 10, `bad parameter ${String(other)}`)
    if (type === 'vector') {
      if (!hasVectors) throw no(400, 10, 'vector index feature is not enabled. To enable it, start the server with --vector-index')
      if (fields.length !== 1 || !Number.isInteger(params?.dimension) || !Number.isInteger(params?.nLists) || !['cosine', 'l2', 'innerProduct'].includes(params?.metric)) throw no(400, 10, 'a vector index needs one field, and params with dimension, nLists and metric')
    }
    const made: Index = { name, type, fields, more, ...(params && { params }) }
    if (![...collection.rows.values()].every((row) => fitsAll({ rows: new Map(), indexes: [made] }, row))) throw no(400, 10, 'vector field has another dimension')
    const there = collection.indexes.find((one) => one.name === name)
    if (there && JSON.stringify([there.type, there.fields, there.params]) !== JSON.stringify([type, fields, params])) throw no(409, 1207, 'duplicate name')
    if (!there) collection.indexes.push(made)
    return answered(shown(made, collection), there ? 200 : 201)
  }

  function documents({ method, steps, query, body }: Asked, holds: Holds): Reply {
    const { rows, indexes: all } = collectionOf(holds, steps[1]!)
    if (!Array.isArray(body)) throw no(400, 600, 'a list is needed')
    const wrong: Fields[] = []
    for (const one of body as unknown[]) {
      if (method === 'DELETE') {
        if (!rows.delete(String(one))) wrong.push({ error: true, errorNum: 1202, errorMessage: 'document not found' })
        continue
      }
      const row = one as Fields
      if (typeof row._key !== 'string' || !KEY.test(row._key)) wrong.push({ error: true, errorNum: 1221, errorMessage: 'illegal document key' })
      else if (rows.has(row._key) && query.get('overwriteMode') !== 'replace') wrong.push({ error: true, errorNum: 1210, errorMessage: 'unique constraint violated' })
      else if (!fitsAll({ rows, indexes: all }, row)) wrong.push({ error: true, errorNum: 10, errorMessage: 'vector field has another dimension' })
      else rows.set(row._key, row)
    }
    return { status: 202, body: query.get('silent') === 'true' ? wrong : [...wrong, ...Array.from({ length: body.length - wrong.length }, () => ({}))] }
  }

  function views({ method, steps, body }: Asked, holds: Holds): Reply {
    const name = steps[1]
    if (method === 'POST') {
      holds.views.set(body.name, body as Fields)
      return answered(body, 201)
    }
    if (name === undefined) return answered({ result: [...holds.views.values()].map((one) => ({ name: one.name, type: one.type })) })
    const view = holds.views.get(name)
    if (!view) throw no(404, 1203, 'collection or view not found')
    if (method === 'DELETE') holds.views.delete(name)
    return answered(method === 'GET' ? view : {})
  }

  /** The analyzers that a view has for a field. */
  const cutBy = (link: Fields | undefined, path: string): unknown[] => listOf(path.split('.').reduce<Fields | undefined>((here, step) => here?.fields?.[step] as Fields | undefined, link)?.analyzers)
  function ask({ body }: Asked, holds: Holds): Reply {
    const { query, bindVars = {}, ...more } = body as Fields
    const other = otherThan(more, ['batchSize', 'options', 'count'])
    if (other !== undefined || typeof query !== 'string') throw no(400, 600, `bad parameter ${String(other)}`)
    const question = new Question(query, bindVars as Fields, {
      rows(name) {
        const view = holds.views.get(name)
        return view ? Object.keys(view.links as Fields).flatMap((one) => [...collectionOf(holds, one).rows.values()]) : collectionOf(holds, name).rows.values()
      },
      near(name, index, field, metric) {
        const collection = collectionOf(holds, name)
        const one = collection.indexes.find((each) => each.type === 'vector' && (index === null || each.name === index) && each.fields[0] === field && each.params!.metric === metric)
        if (!one || !hasLearned(one, collection)) throw no(500, 1577, 'could not use index hint to serve query')
      },
      knows: (name, field, analyzer) => Object.values((holds.views.get(name)?.links ?? {}) as Fields).some((link) => cutBy(link as Fields, field).includes(analyzer)),
    }, (number, message) => no(number === 1203 ? 404 : 400, number, message))
    return answered({ result: question.run(), hasMore: false, cached: false }, 201)
  }

  function collectionOf(holds: Holds, name: string): Collection {
    const found = holds.collections.get(name)
    if (!found) throw no(404, 1203, `collection or view not found: ${name}`)
    return found
  }
  function collections({ method, steps, body }: Asked, holds: Holds): Reply {
    if (method === 'POST') {
      if (!NAME.test(body.name)) throw no(400, 1208, 'illegal name')
      if (holds.collections.has(body.name)) throw no(409, 1207, 'duplicate name')
      holds.collections.set(body.name, { rows: new Map(), indexes: [] })
      return answered({ name: body.name })
    }
    const { rows } = collectionOf(holds, steps[1]!)
    if (method === 'DELETE') holds.collections.delete(steps[1]!)
    return answered(method === 'GET' ? { count: rows.size } : {})
  }

  const answer = (asked: Asked): Reply => {
    const [first, database, api, ...steps] = asked.steps
    const holds = databases.get(database ?? '')
    if (first !== '_db' || api !== '_api') return { status: 404, body: { error: true, code: 404, errorNum: 404, errorMessage: 'unknown path' } }
    if (!holds) throw no(404, 1228, 'database not found')
    const inner = { ...asked, steps }
    if (steps[0] === 'version') return { status: 200, body: { server: 'arango', license: 'community', version } }
    if (steps[0] === 'database' && asked.method === 'POST') {
      if (databases.has(asked.body.name)) throw no(409, 1207, 'duplicate database name')
      databases.set(asked.body.name, { collections: new Map(), views: new Map() })
      return answered({ result: true }, 201)
    }
    const way = ({ index: indexes, document: documents, view: views, cursor: ask, collection: collections } as Record<string, typeof indexes>)[steps[0] ?? '']
    if (!way) return { status: 404, body: { error: true, code: 404, errorNum: 404, errorMessage: 'unknown path' } }
    return way(inner, holds)
  }
  return startStore({
    signIn: { header: 'authorization', value: authorization },
    noSignIn: { status: 401, body: { error: true, code: 401, errorNum: 11, errorMessage: 'not authorized to execute this request' } },
    failure: (status) => ({ status, body: { error: true, code: status, errorNum: status === 503 ? 503 : 4, errorMessage: 'ordered' } }),
    notJson: { status: 400, body: { error: true, code: 400, errorNum: 600, errorMessage: 'VPackError error: Expecting digit' } },
    answer,
  }, port)
}
