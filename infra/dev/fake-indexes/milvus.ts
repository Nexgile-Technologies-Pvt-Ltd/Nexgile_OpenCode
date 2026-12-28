/** A made-up Milvus: https://milvus.io/api-reference/restful/v2.6.x/About.md, as version 2.6.8 answers. A mistake comes with the status 200. */
import type { Reply } from '../fake-warehouses/core.ts'
import { type Asked, No, startStore } from './http.ts'
import { byWords, compared, type Fields, isObject, isVector, listOf, nearest, otherThan, piecesOf, Reader, type Row, type Way } from './shelf.ts'

interface Collection { schema: Fields; indexes: Fields[]; rows: Map<string, Row> }
const say = (code: number, message: string): No => new No({ status: 200, body: { code, message } })
const wrong = (message: string): No => say(1100, `${message}: invalid parameter`)
const inside = (message: string): No => say(65535, `fail to Query on QueryNode 2: worker(2) query failed: ${message}`)
const only = (value: unknown, known: readonly string[]): Fields => {
  if (!isObject(value)) throw say(1801, 'can only accept json format request')
  const other = otherThan(value, known)
  // it says nothing about a name that it does not know, and a test should not depend on that
  if (other !== undefined) throw say(1801, `the made-up service does not know "${other}"`)
  return value
}
const TYPES = ['VarChar', 'Bool', 'Int8', 'Int16', 'Int32', 'Int64', 'Float', 'Double', 'JSON', 'Array', 'FloatVector', 'Float16Vector', 'BFloat16Vector', 'SparseFloatVector']

/** True, false, or nothing, when a field has no value: "not nothing" is nothing, too. */
type Answer = boolean | null
type Expression = ((row: Row) => Answer) & { isBool: true; list?: { name: string; kind: string } }
const made = (one: (row: Row) => Answer, list?: { name: string; kind: string }): Expression => Object.assign(one, { isBool: true as const, ...(list && { list }) })

function filterOf({ schema }: Collection, text: string): (row: Row) => boolean {
  if (text === '') return () => true
  const refuse = (what: string) => wrong(`failed to create query plan: cannot parse expression: ${text.slice(0, 200)}, error: ${what}`)
  const reader = new Reader(piecesOf(text, [['', /\s+/], ['text', /"(?:[^"\\\n]|\\(?:["\\'nrt]|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}))*"/], ['number', /-?\d+(?:\.\d+)?/], ['word', /[A-Za-z_]\w*/], ['sign', /<=|>=|==|!=|[<>()[\],]/]], (at) => refuse(`token recognition error at ${at}`)), refuse)
  const field = (): { name: string; type: string; value(row: Row): unknown } => {
    const name = reader.kind('word')
    const found = listOf(schema.fields).find((one) => (one as Fields).fieldName === name) as Fields | undefined
    if (!found && schema.enableDynamicField !== true) throw refuse(`field ${name} not exist`)
    const steps: string[] = []
    while (reader.take('[')) {
      steps.push(textIn(reader.kind('text')))
      reader.need(']')
    }
    if (steps.length > 0 && found && found.dataType !== 'JSON') throw refuse(`${name} is no JSON field`)
    return { name: [name, ...steps].join('.'), type: found?.dataType ?? 'JSON', value: ({ values }) => steps.reduce<unknown>((one, step) => (isObject(one) ? one[step] : undefined), values[name]) }
  }
  const textIn = (written: string): string => JSON.parse(written.replace(/\\U([0-9a-fA-F]{8})/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16))).replaceAll("\\'", "'")) as string
  const value = (): string | number | boolean => {
    const { kind, text: next } = reader.next ?? {}
    if (kind === 'text') return textIn(reader.kind('text'))
    if (kind === 'number') return Number(reader.kind('number'))
    if (/^(true|false)$/i.test(next ?? '')) return reader.kind('word').toLowerCase() === 'true'
    throw refuse(`a value is missing before ${next}`)
  }
  const suits = ({ name, type }: { name: string; type: string }, one: unknown): void => {
    if (type.startsWith('Int') && !Number.isInteger(one)) throw refuse(`cannot cast value to ${type}, value: ${String(one)}`)
    if (type !== 'JSON' && type !== 'Array' && (typeof one === 'string') !== (type === 'VarChar')) throw refuse(`cannot compare ${name} with ${typeof one}`)
  }
  const list = (): unknown[] => {
    const all: unknown[] = []
    reader.need('[')
    while (!reader.take(']')) {
      all.push(value())
      if (!reader.is(']')) reader.need(',')
    }
    return all
  }
  const oneKind = (all: unknown[]): string => {
    const kinds = new Set(all.map((one) => typeof one))
    if (kinds.size > 1) throw inside('N6milvus21ExecOperatorExceptionE :Operator::GetOutput failed')
    return [...kinds][0] ?? 'none'
  }
  const single = (): Expression => {
    if (reader.take('(')) {
      const one = either()
      reader.need(')')
      return one
    }
    if (reader.take('not')) {
      const from = reader.next?.text
      const one = single()
      // "not x in [1]" is "(not x) in [1]" there
      if (one.list && from !== '(' ) throw refuse('not op can only be applied on boolean expression')
      return made((row) => { const is = one(row); return is === null ? null : !is })
    }
    if (reader.take('exists')) {
      const { value: of } = field()
      return made((row) => of(row) !== undefined && of(row) !== null)
    }
    const call = /^(array_contains_any|json_contains_any)$/i.exec(reader.next?.text ?? '')?.[0]
    if (call) {
      reader.kind('word')
      reader.need('(')
      const { value: of, type } = field()
      reader.need(',')
      const all = list()
      oneKind(all)
      reader.need(')')
      if ((type === 'Array') !== /^array/i.test(call)) throw refuse(`${call} is not for ${type}`)
      return made((row) => { const has = of(row); return has === undefined || has === null ? null : Array.isArray(has) && has.some((one) => all.includes(one)) })
    }
    const at = field()
    if (reader.take('is')) {
      const isNot = reader.take('not')
      reader.need('null')
      return made((row) => { const is = at.value(row) === undefined || at.value(row) === null; return isNot ? (is ? null : true) : is })
    }
    const isNot = reader.take('not')
    if (isNot || reader.is('in')) {
      reader.need('in')
      const all = list()
      for (const one of all) suits(at, one)
      const kind = oneKind(all)
      return made((row) => {
        const has = at.value(row)
        if (has === undefined || has === null) return at.type === 'JSON' && isNot ? true : null
        return all.includes(has) !== isNot
      }, { name: at.name, kind: at.type === 'JSON' && !isNot ? kind : '' })
    }
    const sign = reader.kind('sign')
    const other = value()
    suits(at, other)
    const ways: Record<string, (way: number) => boolean> = { '<': (w) => w < 0, '<=': (w) => w <= 0, '>': (w) => w > 0, '>=': (w) => w >= 0, '==': (w) => w === 0, '!=': (w) => w !== 0 }
    if (!ways[sign]) throw refuse(`${sign} compares nothing`)
    return made((row) => { const way = compared(at.value(row), other); return way === undefined ? null : ways[sign]!(way) })
  }
  const both = (): Expression => {
    const all = [single()]
    while (reader.take('and')) all.push(single())
    return all.length === 1 ? all[0]! : made((row) => { const each = all.map((one) => one(row)); return each.includes(false) ? false : each.includes(null) ? null : true })
  }
  const either = (): Expression => {
    const all = [both()]
    while (reader.take('or')) all.push(both())
    if (all.length === 1) return all[0]!
    // two lists for one field become one, and that has values of two kinds then
    const lists = all.flatMap(({ list: one }) => (one && one.kind !== '' ? [one] : []))
    if (lists.some((one) => lists.some((other) => one.name === other.name && one.kind !== other.kind))) throw inside('N6milvus21ExecOperatorExceptionE :Operator::GetOutput failed')
    return made((row) => { const each = all.map((one) => one(row)); return each.includes(true) ? true : each.includes(null) ? null : false })
  }
  const whole = either()
  reader.end()
  return (row) => whole(row) === true
}

export function startMilvus({ port, user = 'reader', password = 'made-up-word' }: { port?: number; user?: string; password?: string } = {}) {
  const collections = new Map<string, Collection>()
  const answer = ({ method, steps, body }: Asked): Reply => {
    const [first, second, area, what] = steps
    if (method !== 'POST' || first !== 'v2' || second !== 'vectordb') return { status: 404, body: '404 page not found' }
    const ok = (data: unknown): Reply => ({ status: 200, body: { code: 0, cost: 0, data } })
    const { collectionName: name, dbName = 'default' } = body as Fields
    const key = `${dbName}.${name}`
    const there = (): Collection => {
      const found = collections.get(key)
      if (!found) throw say(100, `can't find collection[database=${dbName}][collection=${name}]`)
      return found
    }
    const fieldsOf = ({ schema }: Collection): Fields[] => listOf(schema.fields) as Fields[]
    const keyOf = (collection: Collection): string => fieldsOf(collection).find(({ isPrimary }) => isPrimary)!.fieldName
    const shown = (collection: Collection, { values }: Row, names: unknown): Fields =>
      Object.fromEntries((listOf(names).includes('*') ? [...new Set([...fieldsOf(collection).filter(({ dataType }) => dataType !== 'SparseFloatVector').map(({ fieldName }) => String(fieldName)), ...Object.keys(values)])] : listOf(names).map(String)).flatMap((one): Array<[string, unknown]> => {
        const field = fieldsOf(collection).find(({ fieldName }) => fieldName === one)
        if (!field) {
          if (collection.schema.enableDynamicField !== true) throw say(65535, `field ${one} not exist`)
          return values[one] === undefined ? [] : [[one, values[one]]]
        }
        return [[one, field.dataType === 'JSON' && values[one] !== undefined && values[one] !== null ? JSON.stringify(values[one]) : field.dataType === 'Array' && Array.isArray(values[one]) ? { Data: { StringData: { data: values[one] } } } : (values[one] ?? null)]]
      }))
    switch (`${area}/${what}`) {
      case 'collections/has': return ok({ has: collections.has(key) })
      case 'collections/drop':
        collections.delete(key)
        return ok({})
      case 'collections/create': {
        const { schema, indexParams = [] } = only(body, ['collectionName', 'dbName', 'schema', 'indexParams'])
        if (!/^[A-Za-z_]\w{0,254}$/.test(name)) throw wrong(`Invalid collection name: ${name}`)
        const { fields, enableDynamicField = false, functions = [] } = only(schema, ['fields', 'autoID', 'enableDynamicField', 'functions'])
        for (const field of listOf(fields) as Fields[]) if (!TYPES.includes(field.dataType)) throw wrong(`data type ${String(field.dataType)} is invalid`)
        if (collections.has(key)) return ok({})
        collections.set(key, { schema: { fields, enableDynamicField, functions }, indexes: indexParams, rows: new Map() })
        return ok({})
      }
      case 'collections/describe': {
        const { schema, indexes } = there()
        const params = (one: Fields) => Object.entries((one.elementTypeParams ?? {}) as Fields).map(([own, value]) => ({ key: own, value: String(value) }))
        return ok({
          collectionName: name, enableDynamicField: schema.enableDynamicField, load: 'LoadStateLoaded',
          fields: (schema.fields as Fields[]).map((one, id) => ({ autoId: false, id: 100 + id, name: one.fieldName, nullable: one.nullable === true, partitionKey: false, primaryKey: one.isPrimary === true, type: one.dataType, ...(one.elementDataType && { elementType: one.elementDataType }), ...(params(one).length > 0 && { params: params(one) }), ...((schema.functions as Fields[]).some(({ outputFieldNames }) => outputFieldNames.includes(one.fieldName)) && { isFunctionOutput: true }) })),
          functions: (schema.functions as Fields[]).map((one, id) => ({ ...one, id: 100 + id, type: 1 })),
          indexes: indexes.map(({ fieldName, indexName, metricType }) => ({ fieldName, indexName, metricType })),
        })
      }
      case 'entities/insert':
      case 'entities/upsert': {
        const collection = there()
        const data = listOf(only(body, ['collectionName', 'dbName', 'data']).data) as Fields[]
        for (const one of data) {
          const vectors: Record<string, number[]> = {}
          for (const { fieldName, dataType, elementTypeParams, nullable } of fieldsOf(collection)) {
            const value = one[fieldName]
            if (dataType === 'SparseFloatVector') continue
            if (/Vector$/.test(dataType)) {
              if (!isVector(value, Number(elementTypeParams.dim))) throw say(1804, `fail to deal the insert data, error: the dim (${listOf(value).length}) of field ${fieldName} is not equal to schema dim (${elementTypeParams.dim})`)
              vectors[fieldName] = value
            } else if (value === undefined && !nullable) throw say(1804, `fail to deal the insert data, error: field ${fieldName} is missing`)
            else if (dataType === 'VarChar' && value !== undefined && value !== null && Buffer.byteLength(String(value)) > Number(elementTypeParams.max_length)) throw wrong(`length of varchar field ${fieldName} exceeds max length`)
          }
          const id = String(one[keyOf(collection)])
          collection.rows.set(id, { id, values: one, vectors })
        }
        return ok({ [`${what}Count`]: data.length, [`${what}Ids`]: data.map((one) => one[keyOf(collection)]) })
      }
      case 'entities/delete': {
        const collection = there()
        const fits = filterOf(collection, only(body, ['collectionName', 'dbName', 'filter']).filter)
        for (const row of [...collection.rows.values()]) if (fits(row)) collection.rows.delete(row.id)
        return ok({})
      }
      case 'entities/query': {
        const collection = there()
        const { filter, limit, outputFields } = only(body, ['collectionName', 'dbName', 'filter', 'limit', 'outputFields', 'consistencyLevel'])
        const rows = [...collection.rows.values()].filter(filterOf(collection, filter))
        if (outputFields.includes('count(*)')) return ok([{ 'count(*)': rows.length }])
        if (filter === '' && limit === undefined) throw wrong('empty expression should be used with limit')
        return ok(rows.slice(0, limit ?? 100).map((row) => shown(collection, row, outputFields)))
      }
      case 'entities/search': {
        const collection = there()
        const { data, annsField, filter = '', limit = 10, outputFields } = only(body, ['collectionName', 'dbName', 'data', 'annsField', 'filter', 'limit', 'outputFields', 'consistencyLevel', 'searchParams'])
        const field = fieldsOf(collection).find(({ fieldName }) => fieldName === annsField)
        if (!field) throw wrong(`failed to create query plan: failed to get field schema by name: fieldName(${annsField}) not found`)
        const fits = filterOf(collection, filter)
        const words = (collection.schema.functions as Fields[]).find(({ outputFieldNames }) => outputFieldNames.includes(annsField))
        const back = ({ row, distance }: { row: Row; distance: number }) => ({ distance, ...shown(collection, row, outputFields) })
        if (words) return ok(byWords(collection.rows.values(), { fields: words.inputFieldNames, query: String(data[0]), most: limit, fits }).map(({ row, score }) => back({ row, distance: score })))
        const size = Number(field.elementTypeParams.dim)
        if (!isVector(data[0], size)) throw say(1801, `can only accept json format request, error: dimension: ${size}, but length of []float: ${listOf(data[0]).length}`)
        const way = ({ COSINE: 'cosine', IP: 'dot', L2: 'euclid' } as Record<string, Way>)[collection.indexes.find(({ fieldName }) => fieldName === annsField)?.metricType]
        if (!way) throw say(65535, `vector type ${annsField} has no index`)
        return ok(nearest(collection.rows.values(), { name: annsField, vector: data[0], most: limit, way, fits }).map(({ row, near }) => back({ row, distance: near })))
      }
    }
    return { status: 404, body: '404 page not found' }
  }
  return startStore({
    signIn: { header: 'authorization', value: `Bearer ${user}:${password}` },
    noSignIn: { status: 401, body: { code: 1800, message: 'user hasn\'t authenticated' } },
    failure: (status) => ({ status, body: { code: status === 429 ? 8 : 65535, message: 'ordered' } }),
    notJson: { status: 200, body: { code: 1801, message: 'can only accept json format request' } },
    answer,
  }, port)
}
