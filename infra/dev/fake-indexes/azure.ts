/** A made-up Azure AI Search: https://learn.microsoft.com/rest/api/searchservice, version 2026-04-01. There is no program of it for a machine, so this is from its pages alone. */
import type { Reply } from '../fake-warehouses/core.ts'
import { type Asked, No, startStore } from './http.ts'
import { byWords, compared, type Fields, isObject, isVector, listOf, moment, nearest, otherThan, piecesOf, Reader, type Row, valueAt, type Way } from './shelf.ts'

interface Index { definition: Fields; rows: Map<string, Row> }
const VERSION = '2026-04-01'
const TYPES = ['Edm.String', 'Edm.Int32', 'Edm.Int64', 'Edm.Double', 'Edm.Boolean', 'Edm.DateTimeOffset', 'Edm.ComplexType', 'Collection(Edm.String)', 'Collection(Edm.Single)', 'Collection(Edm.Half)', 'Collection(Edm.Int16)', 'Collection(Edm.SByte)']

const no = (status: number, message: string): No => new No({ status, body: { error: { code: status === 404 ? 'ResourceNotFound' : 'InvalidRequestParameter', message } } })
const only = (value: unknown, known: readonly string[]): Fields => {
  if (!isObject(value)) throw no(400, 'The request is invalid. Details: The input was not valid.')
  const other = otherThan(value, known)
  if (other !== undefined) throw no(400, `The request is invalid. Details: The property '${other}' does not exist on type 'Microsoft.Azure.Search.V2026_04_01.SearchRequest' or is not present in the API version '${VERSION}'.`)
  return value
}

/** `metadata/source` in a list of fields with others inside. */
function fieldAt(fields: unknown, name: string): Fields | undefined {
  let here = listOf(fields) as Fields[]
  let found: Fields | undefined
  for (const step of name.split('/')) {
    found = here.find((one) => one.name === step)
    here = listOf(found?.fields) as Fields[]
  }
  return found
}

type Test = (row: Row, one: unknown) => boolean
/** The language of its filters: https://learn.microsoft.com/azure/search/search-query-odata-filter */
function filterOf(definition: Fields, text: string | undefined): (row: Row) => boolean {
  if (text === undefined) return () => true
  const refuse = (what: string) => no(400, `Invalid expression: ${what} in '${text.slice(0, 300)}'. Parameter name: $filter`)
  const reader = new Reader(piecesOf(text, [['', /[ \t\r\n]+/], ['text', /'(?:[^']|'')*'/], ['day', /\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d\d:\d\d)/], ['number', /-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i], ['word', /[A-Za-z_][\w]*(?:[/.][A-Za-z_]\w*)*/], ['sign', /[(),:]/]], (at) => refuse(`Syntax error at position ${at}`)), refuse)
  const words = (written: string): string => written.slice(1, -1).replaceAll("''", "'")
  /** The variable of the innermost `any`. */
  const compare = (variable: string | null, of: Fields | null): Test => {
    const name = reader.kind('word')
    const isIt = name === variable
    const field = isIt ? of : fieldAt(definition.fields, name)
    if (!field) throw refuse(`Could not find a property named '${name}' on type 'search.document'.`)
    if (field.filterable !== true) throw refuse(`'${name}' is not a filterable field. Only filterable fields can be used in filter expressions.`)
    if (!isIt && String(field.type).startsWith('Collection')) throw refuse(`A binary operator with incompatible types was detected. Found operand types '${field.type}' and 'Edm.String'`)
    const type = String(field.type).replace(/^Collection\((.*)\)$/, '$1')
    const has = (row: Row, one: unknown): unknown => (isIt ? one : valueAt(row.values, name.replaceAll('/', '.')))
    const sign = reader.kind('word')
    if (!['eq', 'ne', 'lt', 'le', 'gt', 'ge'].includes(sign)) throw refuse(`'${sign}' is no operator`)
    const { kind, text: next } = reader.next ?? {}
    let value: unknown
    if (kind === 'text') value = words(reader.kind('text'))
    else if (kind === 'number') value = Number(reader.kind('number'))
    else if (kind === 'day') value = reader.kind('day')
    else if (next === 'true' || next === 'false') value = reader.kind('word') === 'true'
    else if (next === 'null') {
      reader.kind('word')
      if (sign !== 'eq' && sign !== 'ne') throw refuse('null can only be compared with eq and ne')
      return (row, one) => (has(row, one) === undefined || has(row, one) === null) === (sign === 'eq')
    } else throw refuse(`a value is missing before '${next}'`)
    const wanted = type === 'Edm.String' ? 'text' : type === 'Edm.DateTimeOffset' ? 'day' : type === 'Edm.Boolean' ? 'word' : 'number'
    if (kind !== wanted) throw refuse(`A binary operator with incompatible types was detected. Found operand types '${type}' and '${kind}'`)
    return (row, one) => {
      const own = has(row, one)
      if (own === undefined || own === null) return sign === 'ne'
      const way = type === 'Edm.Boolean' ? (own === value ? 0 : 1) : type === 'Edm.DateTimeOffset' ? compared(moment(own), moment(value))! : compared(own, value)!
      return { eq: way === 0, ne: way !== 0, lt: way < 0, le: way <= 0, gt: way > 0, ge: way >= 0 }[sign]!
    }
  }
  const single = (variable: string | null, of: Fields | null): Test => {
    if (reader.take('not')) {
      const one = single(variable, of)
      return (row, each) => !one(row, each)
    }
    if (reader.take('(')) {
      const one = either(variable, of)
      reader.need(')')
      return one
    }
    if (reader.take('false')) return () => false
    if (reader.take('search.in')) {
      reader.need('(')
      const name = reader.kind('word')
      const isIt = name === variable
      const field = isIt ? of : fieldAt(definition.fields, name)
      if (field?.filterable !== true || !/String/.test(field.type) || (!isIt && field.type !== 'Edm.String')) throw refuse(`search.in cannot be used with '${name}'`)
      reader.need(',')
      const list = words(reader.kind('text'))
      const signs = reader.take(',') ? words(reader.kind('text')) : ' ,'
      reader.need(')')
      const all = list.split(new RegExp(`[${signs.replace(/[\\\]^-]/g, '\\$&')}]`)).map((one) => one.trim()).filter((one) => one !== '')
      return (row, one) => all.includes(String(isIt ? one : valueAt(row.values, name.replaceAll('/', '.'))).trim())
    }
    const next = reader.next?.text ?? ''
    if (/\/any$/.test(next)) {
      reader.kind('word')
      const name = next.slice(0, -4)
      const field = fieldAt(definition.fields, name)
      if (!field || field.filterable !== true || !String(field.type).startsWith('Collection')) throw refuse(`'${name}' is no filterable collection`)
      reader.need('(')
      const has = ({ values }: Row): unknown[] => listOf(valueAt(values, name.replaceAll('/', '.')))
      if (reader.take(')')) return (row) => has(row).length > 0
      const own = reader.kind('word')
      reader.need(':')
      const inside = either(own, field)
      reader.need(')')
      return (row) => has(row).some((one) => inside(row, one))
    }
    return compare(variable, of)
  }
  const both = (variable: string | null, of: Fields | null): Test => {
    const all = [single(variable, of)]
    while (reader.take('and')) all.push(single(variable, of))
    return (row, one) => all.every((each) => each(row, one))
  }
  const either = (variable: string | null, of: Fields | null): Test => {
    const all = [both(variable, of)]
    while (reader.take('or')) all.push(both(variable, of))
    return (row, one) => all.some((each) => each(row, one))
  }
  const whole = either(null, null)
  reader.end()
  return (row) => whole(row, undefined)
}

/** `bearer`: it takes this token of a machine in place of a key. `readKey`: the key may only ask. */
export function startAzure({ port, key = 'made-up-search-key', bearer, readKey }: { port?: number; key?: string; bearer?: string; readKey?: boolean } = {}) {
  const indexes = new Map<string, Index>()
  const chosen = ({ definition }: Index, { values }: Row, select: string[] | null): Fields => {
    const result: Fields = {}
    const names = select ?? (listOf(definition.fields) as Fields[]).filter(({ retrievable }) => retrievable !== false).map(({ name }) => String(name))
    for (const name of names) {
      const field = fieldAt(definition.fields, name)
      if (!field) throw no(400, `Invalid expression: Could not find a property named '${name}' on type 'search.document'. Parameter name: $select`)
      if (field.retrievable === false) throw no(400, `Invalid expression: The field '${name}' is not retrievable. Parameter name: $select`)
      const steps = name.split('/')
      let here = result
      for (const step of steps.slice(0, -1)) here = here[step] ??= {}
      here[steps.at(-1)!] = valueAt(values, steps.join('.')) ?? null
    }
    return result
  }
  const listIn = (text: unknown): string[] | null => (typeof text === 'string' ? text.split(',').map((one) => one.trim()) : null)
  const answer = ({ method, steps, query, headers, body }: Asked): Reply => {
    if (query.get('api-version') !== VERSION) throw no(400, `The api-version '${query.get('api-version')}' is not supported.`)
    const [area, name = '', ...rest] = steps
    if (area !== 'indexes') return { status: 404, body: '' }
    const route = `${method} ${rest.join('/')}`
    const ok = (value: unknown, status = 200): Reply => ({ status, body: value })
    const found = indexes.get(name)
    const mayWrite = readKey !== true || route === 'POST docs/search' || route.startsWith('GET docs')
    if (!mayWrite) return { status: 403, body: '' }
    if (route === 'PUT ') {
      if (found && headers['if-none-match'] === '*') return { status: 412, body: { error: { code: '', message: 'The precondition given in one of the request headers evaluated to false.' } } }
      if (!/^[a-z0-9](?:-?[a-z0-9])*$/.test(name) || name.length < 2 || name.length > 128) throw no(400, `Invalid index name: ${name}. Index name must only contain lowercase letters, digits or dashes, cannot start or end with dashes and is limited to 128 characters.`)
      const { fields, vectorSearch } = only(body, ['name', 'fields', 'vectorSearch', 'semantic', 'suggesters', 'corsOptions'])
      const all = listOf(fields) as Fields[]
      if (all.filter(({ key: isKey }) => isKey === true).length !== 1) throw no(400, 'The request is invalid. Details: definition : The index must have exactly one key field.')
      for (const one of all) {
        if (!TYPES.includes(one.type)) throw no(400, `The request is invalid. Details: The type '${one.type}' is unknown.`)
        if (one.vectorSearchProfile !== undefined && !(listOf(vectorSearch?.profiles) as Fields[]).some((profile) => profile.name === one.vectorSearchProfile)) throw no(400, `The request is invalid. Details: The vector field '${one.name}' must have a vectorSearchProfile.`)
      }
      indexes.set(name, { definition: body, rows: found?.rows ?? new Map() })
      return ok(body, found ? 204 : 201)
    }
    if (!found) throw no(404, `No index with the name '${name}' was found in the service 'made-up'.`)
    const { definition, rows } = found
    const fields = listOf(definition.fields) as Fields[]
    const keyName = fields.find(({ key: isKey }) => isKey === true)!.name as string
    if (route === 'DELETE ') {
      indexes.delete(name)
      return { status: 204, body: '' }
    }
    if (route === 'GET ') return ok({ '@odata.context': `https://made-up.search.windows.net/$metadata#indexes/$entity`, ...definition })
    if (route === 'GET stats') return ok({ documentCount: rows.size, storageSize: 1024, vectorIndexSize: 512 })
    if (method === 'GET' && rest[0] === 'docs' && rest[1] !== undefined) {
      const row = rows.get(rest[1])
      return row ? ok({ '@odata.context': '', ...chosen(found, row, listIn(query.get('$select'))) }) : { status: 404, body: '' }
    }
    if (route === 'POST docs/index') {
      const value = (listOf(only(body, ['value']).value) as Fields[]).map((one) => {
        const { '@search.action': action = 'upload', ...values } = one
        const id = values[keyName]
        const say = (statusCode: number, errorMessage: string | null) => ({ key: id, status: errorMessage === null, errorMessage, statusCode })
        if (typeof id !== 'string' || !/^[\w=-]+$/.test(id)) throw no(400, `Invalid document key: '${String(id)}'. Keys can only contain letters, digits, underscore (_), dash (-), or equal sign (=).`)
        if (action === 'delete') {
          rows.delete(id)
          return say(200, null)
        }
        if (!['upload', 'mergeOrUpload'].includes(action)) throw no(400, `The value '${String(action)}' is no action`)
        const vectors: Record<string, number[]> = {}
        for (const [field, given] of Object.entries(values)) {
          const about = fields.find((each) => each.name === field)
          if (!about) throw no(400, `The request is invalid. Details: The property '${field}' does not exist on type 'search.documentFields'.`)
          if (about.dimensions === undefined) continue
          if (!isVector(given, about.dimensions)) return say(400, `The vector field '${field}' must have ${about.dimensions} dimensions.`)
          vectors[field] = given
        }
        rows.set(id, { id, values: { ...(action === 'mergeOrUpload' ? rows.get(id)?.values : {}), ...values }, vectors: { ...(action === 'mergeOrUpload' ? rows.get(id)?.vectors : {}), ...vectors } })
        return say(201, null)
      })
      return ok({ value }, value.every(({ status }) => status) ? 200 : 207)
    }
    if (route === 'POST docs/search') {
      const { search, searchMode = 'any', searchFields, queryType = 'simple', select, top = 50, filter, vectorQueries, vectorFilterMode = 'preFilter', count } = only(body, ['search', 'searchMode', 'searchFields', 'queryType', 'select', 'top', 'skip', 'filter', 'vectorQueries', 'vectorFilterMode', 'count', 'orderby'])
      if (searchMode !== 'any' || queryType !== 'simple' || vectorFilterMode !== 'preFilter') throw no(400, 'the made-up service knows only "any", "simple" and "preFilter"')
      const fits = filterOf(definition, filter)
      const names = listIn(select)
      const back = (some: Array<{ row: Row; score: number }>): Reply => ok({ '@odata.context': '', ...(count === true && { '@odata.count': some.length }), value: some.slice(0, top).map(({ row, score }) => ({ '@search.score': score, ...chosen(found, row, names) })) })
      if (vectorQueries !== undefined) {
        const { kind, vector, fields: at, k } = only(listOf(vectorQueries)[0], ['kind', 'vector', 'fields', 'k', 'exhaustive', 'weight'])
        const field = fieldAt(fields, at)
        if (kind !== 'vector' || field?.dimensions === undefined) throw no(400, `The field '${at}' in the vector field list is not a vector field.`)
        if (!isVector(vector, field.dimensions)) throw no(400, `The vector query's dimension must be equal to the index dimension: ${listOf(vector).length} != ${field.dimensions}`)
        const profile = (listOf(definition.vectorSearch.profiles) as Fields[]).find((one) => one.name === field.vectorSearchProfile)!
        const { metric = 'cosine' } = (listOf(definition.vectorSearch.algorithms) as Fields[]).find((one) => one.name === profile.algorithm)?.hnswParameters ?? {}
        const way = ({ cosine: 'cosine', dotProduct: 'dot', euclidean: 'euclid' } as Record<string, Way>)[metric]!
        return back(nearest(rows.values(), { name: at, vector, most: k, way, fits }).map(({ row, near }) => ({ row, score: way === 'cosine' ? 1 / (2 - near) : way === 'euclid' ? 1 / (1 + Math.sqrt(near)) : near })))
      }
      if (search === '*' || search === undefined) return back([...rows.values()].filter(fits).map((row) => ({ row, score: 1 })))
      const those = listIn(searchFields) ?? fields.filter(({ searchable, dimensions }) => searchable === true && dimensions === undefined).map(({ name: own }) => String(own))
      for (const one of those) if (fieldAt(fields, one)?.searchable !== true) throw no(400, `The field '${one}' in the search field list is not searchable. Parameter name: searchFields`)
      return back(byWords(rows.values(), { fields: those, query: search, most: top, fits }))
    }
    return { status: 405, body: '' }
  }
  return startStore({
    signIn: bearer === undefined ? { header: 'api-key', value: key } : { header: 'authorization', value: `Bearer ${bearer}` },
    noSignIn: { status: 401, body: '' },
    failure: (status) => ({ status, body: status === 429 ? '' : { error: { code: 'ServiceUnavailable', message: 'ordered' } }, ...(status === 429 && { headers: { 'retry-after': '1' } }) }),
    notJson: { status: 400, body: { error: { code: '', message: 'The request is invalid. Details: parameters : Unexpected character.' } } },
    answer,
  }, port)
}
