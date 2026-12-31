/** A made-up Weaviate: https://docs.weaviate.io/weaviate/api/rest, as version 1.41 answers. `isOld`: one that knows only GraphQL for a search. */
import type { Reply } from '../fake-warehouses/core.ts'
import { type Asked, No, startStore } from './http.ts'
import { byWords, compared, type Fields, isObject, isVector, listOf, moment, nearest, otherThan, piecesOf, Reader, type Row, valueAt, type Way } from './shelf.ts'

interface Collection { definition: Fields; tenants: Map<string, Map<string, Row>> }
const VALUES: Record<string, string> = { text: 'valueText', int: 'valueInt', number: 'valueNumber', date: 'valueDate', boolean: 'valueBoolean', uuid: 'valueText' }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const no = (status: number, message: string): No => new No({ status, body: { error: [{ message }] } })
const only = (value: unknown, known: readonly string[]): Fields => {
  if (!isObject(value)) throw no(422, 'an object is missing')
  const other = otherThan(value, known)
  if (other !== undefined) throw no(422, `json: unknown field "${other}"`)
  return value
}

function propertyOf(collection: Collection, path: unknown): { name: string; type: string } {
  if (!Array.isArray(path) || path.length !== 1) throw no(422, 'invalid where filter: path must have one element')
  if (path[0] === 'id') return { name: 'id', type: 'uuid' }
  const found = listOf(collection.definition.properties).find((one) => (one as Fields).name === path[0]) as Fields | undefined
  if (!found) throw no(422, `invalid where filter: no such prop with name '${path[0]}' found in class '${collection.definition.class}'`)
  if (found.indexFilterable === false) throw no(422, `invalid where filter: property '${path[0]}' is not filterable`)
  return { name: path[0], type: String(found.dataType[0]).replace('[]', '') }
}

function fits(collection: Collection, where: unknown): (row: Row) => boolean {
  if (where === undefined) return () => true
  const { operator, operands, path, ...values } = only(where, ['operator', 'operands', 'path', ...Object.values(VALUES), ...Object.values(VALUES).map((one) => `${one}Array`)])
  if (operator === 'And' || operator === 'Or' || operator === 'Not') {
    const each = listOf(operands).map((one) => fits(collection, one))
    if (each.length === 0) throw no(422, 'invalid where filter: empty operands')
    return (row) => (operator === 'And' ? each.every((one) => one(row)) : operator === 'Or' ? each.some((one) => one(row)) : !each[0]!(row))
  }
  const { name, type } = propertyOf(collection, path)
  const [given, ...others] = Object.entries(values)
  if (!given || others.length > 0) throw no(422, `invalid where filter: got operator '${operator}', but no value`)
  const [kind, value] = given
  const has = (row: Row): unknown[] => (name === 'id' ? [row.id] : listOf(row.values[name]))
  if (operator === 'IsNull') {
    if (kind !== 'valueBoolean') throw no(422, `invalid where filter: operator IsNull requires a booleanValue, got ${kind}`)
    if (collection.definition.invertedIndexConfig?.indexNullState !== true) throw no(422, 'invalid where filter: Nullstate must be indexed to be filterable! Add `IndexNullState: true` to the invertedIndexConfig')
    return (row) => (has(row).length === 0) === value
  }
  if (kind !== (operator === 'ContainsAny' ? `${VALUES[type]}Array` : VALUES[type])) throw no(422, `invalid where filter: data type filter cannot use "${kind}" on type "${type}"`)
  for (const one of listOf(value)) if (type === 'int' && !Number.isInteger(one)) throw no(400, `invalid request body: json: cannot unmarshal number ${String(one)} into Go struct field of type int64`)
  if (operator === 'ContainsAny') return (row) => has(row).some((one) => (value as unknown[]).includes(one))
  if (type === 'date' && !/T.*(Z|[+-]\d\d:\d\d)$/.test(String(value))) throw no(422, `invalid where filter: parsing time "${String(value)}" as RFC3339`)
  const way = (one: unknown) => (type === 'date' ? compared(moment(one), moment(value)) : compared(one, value))
  if (operator === 'Equal') return (row) => has(row).some((one) => (type === 'date' ? way(one) === 0 : one === value))
  const ways: Record<string, (way: number) => boolean> = { LessThan: (w) => w < 0, LessThanEqual: (w) => w <= 0, GreaterThan: (w) => w > 0, GreaterThanEqual: (w) => w >= 0 }
  if (!ways[operator]) throw no(422, `invalid where filter: unrecognized operator: ${String(operator)}`)
  return (row) => has(row).some((one) => { const found = way(one); return found !== undefined && ways[operator]!(found) })
}

/** The words of GraphQL as far as a search needs them: `{ a(b: {c: [1 "d"] e: And}) { f g } }`. */
function graphql(text: string): Fields {
  const refuse = (what: string) => new No({ status: 200, body: { data: null, errors: [{ message: `Syntax Error GraphQL request (1:1) ${what}` }] } })
  const reader = new Reader(piecesOf(text, [['', /[\s,]+/], ['text', /"(?:[^"\\\n]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/], ['number', /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/], ['name', /[_A-Za-z]\w*/], ['sign', /[{}()[\]:]/]], (at) => refuse(`Unexpected character at ${at}`)), refuse)
  const value = (): unknown => {
    if (reader.take('[')) {
      const all: unknown[] = []
      while (!reader.take(']')) all.push(value())
      return all
    }
    if (reader.take('{')) return pairs('}')
    const { kind } = reader.next ?? {}
    if (kind === 'text') return JSON.parse(reader.kind('text')) as string
    if (kind === 'number') return Number(reader.kind('number'))
    const word = reader.kind('name')
    return word === 'true' ? true : word === 'false' ? false : { word }
  }
  const pairs = (end: string): Fields => {
    const all: Fields = {}
    while (!reader.take(end)) {
      const name = reader.kind('name')
      reader.need(':')
      all[name] = value()
    }
    return all
  }
  const fields = (): Fields => {
    const all: Fields = {}
    reader.need('{')
    while (!reader.take('}')) {
      const name = reader.kind('name')
      all[name] = { ...(reader.take('(') && { asked: pairs(')') }), ...(reader.is('{') && { fields: fields() }) }
    }
    return all
  }
  const all = fields()
  reader.end()
  return all
}
/** There, a list stands under the name of one value, and the operator is a word. */
const asRest = (where: Fields | undefined): Fields | undefined =>
  where && Object.fromEntries(Object.entries(where).map(([name, one]) => (name === 'operator' ? [name, one.word] : name === 'operands' ? [name, (one as Fields[]).map(asRest)] : name.startsWith('value') && Array.isArray(one) ? [`${name}Array`, one] : [name, one])))

export function startWeaviate({ port, key = 'made-up-weaviate-key', isOld = false }: { port?: number; key?: string; isOld?: boolean } = {}) {
  const collections = new Map<string, Collection>()
  const there = (name: string): Collection => {
    const found = collections.get(name)
    if (!found) throw no(422, `could not find class ${name} in schema`)
    return found
  }
  const isParted = ({ definition }: Collection): boolean => definition.multiTenancyConfig?.enabled === true
  const rowsOf = (collection: Collection, tenant: string | null | undefined): Map<string, Row> => {
    if (isParted(collection) !== (typeof tenant === 'string' && tenant !== '')) throw no(422, isParted(collection) ? `class ${collection.definition.class} has multi-tenancy enabled, but request was without tenant` : `class ${collection.definition.class} has multi-tenancy disabled, but request was with tenant`)
    const rows = collection.tenants.get(tenant ?? '')
    if (!rows) throw no(422, `tenant not found: "${tenant}"`)
    return rows
  }
  const vectorsOf = ({ definition }: Collection): Record<string, Fields> => definition.vectorConfig ?? { default: { vectorIndexConfig: definition.vectorIndexConfig } }
  const wayOf = (collection: Collection, name: string): Way => ({ cosine: 'cosine', dot: 'dot', 'l2-squared': 'euclid' } as Record<string, Way>)[vectorsOf(collection)[name]?.vectorIndexConfig?.distance ?? 'cosine']!

  const search = (collection: Collection, how: string, body: Fields): Array<{ row: Row; metadata: Fields }> => {
    const common = ['limit', 'where', 'tenant', 'returnProperties', 'returnMetadata']
    const rows = rowsOf(collection, body.tenant)
    if (how === 'near-vector') {
      const { vector, targetVector, limit = 10, where } = only(body, [...common, 'vector', 'targetVector', 'distance', 'certainty'])
      const names = Object.keys(vectorsOf(collection))
      const name = targetVector ?? (names.length === 1 ? names[0] : undefined)
      if (name === undefined || !names.includes(name)) throw no(422, `class ${collection.definition.class} does not have named vector ${String(name)} configured`)
      const [one] = rows.values()
      if (!isVector(vector, one?.vectors[name]?.length)) throw no(422, `vector lengths don't match: ${one?.vectors[name]?.length} vs ${listOf(vector).length}`)
      const way = wayOf(collection, name)
      return nearest(rows.values(), { name, vector, most: limit, way, fits: fits(collection, where) }).map(({ row, near }) => ({ row, metadata: { distance: way === 'cosine' ? 1 - near : way === 'dot' ? -near : near } }))
    }
    if (how !== 'bm25') throw new No({ status: 404, body: '' })
    const { query, queryProperties, limit = 10, where } = only(body, [...common, 'query', 'queryProperties'])
    for (const name of listOf(queryProperties)) if (!listOf(collection.definition.properties).some((one) => (one as Fields).name === name && (one as Fields).indexSearchable !== false && /^text/.test((one as Fields).dataType[0]))) throw no(422, `inverted index is not searchable: ${String(name)}`)
    return byWords(rows.values(), { fields: listOf(queryProperties).map(String), query, most: limit, fits: fits(collection, where) }).map(({ row, score }) => ({ row, metadata: { score } }))
  }
  const put = (one: Fields): string | null => {
    const { class: name, id, vector, vectors, tenant, properties = {} } = one
    // to write makes the collection, without a word
    if (!collections.has(name)) collections.set(name, { definition: { class: name, properties: [], vectorizer: 'none', vectorIndexConfig: { distance: 'cosine' } }, tenants: new Map([['', new Map()]]) })
    const collection = there(name)
    if (!UUID.test(id)) return `invalid UUID ${String(id)}`
    const names = Object.keys(vectorsOf(collection))
    const given: Record<string, number[]> = vectors ?? (vector === undefined ? {} : { default: vector })
    if (Object.keys(given).some((each) => !names.includes(each))) return 'collection is configured without this vector'
    const known = listOf(collection.definition.properties) as Fields[]
    for (const [property, value] of Object.entries(properties as Fields)) {
      const found = known.find((each) => each.name === property)
      if (!found) known.push({ name: property, dataType: [Array.isArray(value) ? 'text[]' : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'text'] })
      else if (/^date/.test(found.dataType[0]) && Number.isNaN(moment(value))) return `invalid date property '${property}' on class '${name}'`
      else if (found.dataType[0] === 'int' && !Number.isInteger(value)) return `invalid integer property '${property}' on class '${name}'`
    }
    const rows = rowsOf(collection, tenant)
    const [other] = rows.values()
    for (const [each, own] of Object.entries(given)) if (other && other.id !== id && own.length !== other.vectors[each]?.length) return `vector lengths don't match: ${other.vectors[each]?.length} vs ${own.length}`
    rows.set(id, { id, values: properties, vectors: given })
    return null
  }

  const answer = ({ method, steps, query, body }: Asked): Reply => {
    if (steps[1] === 'meta' && method === 'GET') return { status: 200, body: { hostname: 'http://[::]:8080', modules: {}, version: '1.34.0' } }
    const [, area, name = '', how = ''] = steps
    const ok = (value: unknown): Reply => ({ status: 200, body: value })
    switch (`${method} ${area}`) {
      case 'POST schema': {
        if (how === 'tenants') {
          if (!isParted(there(name))) throw no(422, `multi-tenancy is not enabled for class "${name}"`)
          for (const one of listOf(body)) there(name).tenants.set((one as Fields).name, new Map())
          return ok(body)
        }
        const definition = only(body, ['class', 'vectorizer', 'vectorConfig', 'vectorIndexConfig', 'vectorIndexType', 'properties', 'invertedIndexConfig', 'multiTenancyConfig'])
        if (!/^[A-Z]\w*$/.test(definition.class)) throw no(422, `'${definition.class}' is not a valid class name`)
        if (collections.has(definition.class)) throw no(422, `class name ${definition.class} already exists`)
        collections.set(definition.class, { definition: { ...definition, properties: listOf(definition.properties).map((one) => ({ indexFilterable: true, indexSearchable: /^text/.test((one as Fields).dataType[0]), ...(one as Fields) })) }, tenants: new Map([['', new Map()]]) })
        return ok(definition)
      }
      case 'GET schema': {
        const found = collections.get(name)
        return found ? ok(found.definition) : { status: 404, body: '' }
      }
      case 'DELETE schema':
        collections.delete(name)
        return ok('')
      case 'POST batch': return ok(listOf(body.objects).map((one) => { const message = put(one as Fields); return { ...(one as Fields), result: message === null ? { status: 'SUCCESS' } : { status: 'FAILED', errors: { error: [{ message }] } } } }))
      case 'DELETE batch': {
        const { class: collection, where } = only(only(body, ['match', 'output', 'dryRun']).match, ['class', 'where'])
        const [found, fitting] = [there(collection), fits(there(collection), where)]
        let matches = 0
        for (const rows of found.tenants.values()) for (const row of [...rows.values()]) if (fitting(row) && rows.delete(row.id)) matches++
        return ok({ match: body.match, results: { matches, successful: matches, failed: 0 } })
      }
      case 'GET objects': {
        if (name === '') {
          const found = collections.get(query.get('class') ?? '')
          const rows = found ? [...rowsOf(found, query.get('tenant')).values()].slice(0, Number(query.get('limit') ?? 25)) : []
          const isWith = query.get('include') === 'vector'
          return ok({ objects: rows.map(({ id, values, vectors }) => ({ class: query.get('class'), id, properties: values, ...(isWith && (vectors.default ? { vector: vectors.default } : { vectors })) })), totalResults: rows.length })
        }
        const found = collections.get(name) && rowsOf(there(name), query.get('tenant')).get(how)
        return found ? ok({ class: name, id: how, properties: found.values }) : { status: 404, body: '' }
      }
      case 'POST search': {
        if (isOld) return { status: 404, body: { code: 404, message: `path ${steps.join('/')} was not found` } }
        const collection = there(name)
        const properties = listOf(body?.returnProperties).map(String)
        for (const one of properties) if (!listOf(collection.definition.properties).some((each) => (each as Fields).name === one)) throw no(422, `property "${one}" does not exist on collection`)
        return ok({ results: search(collection, how, body).map(({ row, metadata }) => ({ id: row.id, properties: Object.fromEntries(properties.map((one) => [one, row.values[one] ?? null])), metadata })), tookMs: 2 })
      }
      case 'POST graphql': {
        const bad = (message: string): Reply => ok({ data: { Get: null }, errors: [{ locations: [], message, path: ['Get'] }] })
        const { Get: get, Aggregate: aggregate } = graphql(body.query)
        const [[which, { asked = {}, fields = {} }]] = Object.entries((get ?? aggregate).fields) as [[string, Fields]]
        const collection = collections.get(which)
        if (!collection) return bad(`Cannot query field "${which}" on type "${get ? 'GetObjectsObj' : 'AggregateObjectsObj'}".`)
        try {
          if (aggregate) return ok({ data: { Aggregate: { [which]: [{ meta: { count: rowsOf(collection, asked.tenant).size } }] } } })
          const { limit, tenant, where, nearVector, bm25 } = only(asked, ['limit', 'tenant', 'where', 'nearVector', 'bm25'])
          const common = { limit, where: asRest(where), ...(tenant !== undefined && { tenant }) }
          const found = nearVector ? search(collection, 'near-vector', { ...common, vector: nearVector.vector, ...(nearVector.targetVectors && { targetVector: nearVector.targetVectors[0] }) }) : search(collection, 'bm25', { ...common, query: bm25.query, queryProperties: bm25.properties })
          const { _additional: more, ...own } = fields
          const taken = (values: unknown, names: Fields): Fields => Object.fromEntries(Object.entries(names).map(([one, inside]) => [one, (inside as Fields).fields ? taken(valueAt(values, one), (inside as Fields).fields) : (valueAt(values, one) ?? null)]))
          return ok({ data: { Get: { [which]: found.map(({ row, metadata }) => ({ ...taken(row.values, own), _additional: Object.fromEntries(Object.keys(more.fields).map((one) => [one, one === 'id' ? row.id : metadata[one]])) })) } } })
        } catch (error) {
          if (error instanceof No) return bad((error.reply.body as Fields).error?.[0]?.message ?? 'refused')
          throw error
        }
      }
    }
    return { status: 404, body: { code: 404, message: `path /${steps.join('/')} was not found` } }
  }
  return startStore({
    signIn: { header: 'authorization', value: `Bearer ${key}` },
    noSignIn: { status: 401, body: { code: 401, message: 'unauthorized: invalid api key' } },
    failure: (status) => ({ status, body: { error: [{ message: 'ordered' }] } }),
    notJson: { status: 400, body: { code: 400, message: 'parsing body body from "" failed, because invalid character' } },
    answer: (asked) => (asked.steps[0] === 'v1' ? answer(asked) : { status: 404, body: '' }),
  }, port)
}
