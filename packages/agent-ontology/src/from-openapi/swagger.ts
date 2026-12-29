/**
 * OpenAPI 2.0 ("Swagger") as 3.0 has it, so that everything behind it knows one form. Only the parts around the schemas have other places:
 * the schemas themselves stay where they are, and a reference into `definitions` is followed like any other.
 *
 * https://spec.openapis.org/oas/v2.0.html, read on 28 December 2026.
 */
import { field, fieldsOf, listOf, partOf, textOf, type Fields, type Value } from './file.ts'

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch'] as const
const AROUND: ReadonlySet<string> = new Set(['name', 'in', 'description', 'required', 'collectionFormat', 'allowEmptyValue', 'schema'])
/** How several values stand in one: with a comma when nothing else is said. */
const STYLES: Readonly<Record<string, Fields>> = { multi: { style: 'form', explode: true }, csv: { style: 'form', explode: false }, ssv: { style: 'spaceDelimited' }, tsv: { style: 'tabDelimited' }, pipes: { style: 'pipeDelimited' } }

const typesOf = (...lists: (Value | undefined)[]): string[] => { const all = lists.map((list) => listOf(list).filter((one): one is string => typeof one === 'string')); return all.find((one) => one.length > 0) ?? [] }

/** The words of a parameter that say what it can hold: in 2.0 they stand beside its name. */
const schemaIn = (parameter: Fields): Fields => Object.fromEntries(Object.entries(parameter).filter(([name]) => !AROUND.has(name)))

function parameterOf(parameter: Fields): Fields {
  const { name = null, in: place = null, description, required } = parameter
  const isList = field(parameter, 'type') === 'array'
  const style = STYLES[textOf(field(parameter, 'collectionFormat')) ?? 'csv'] ?? STYLES['csv']
  return { name, in: place, ...(description === undefined ? {} : { description }), ...(required === undefined ? {} : { required }), ...(isList && place === 'query' ? style : {}), schema: schemaIn(parameter) }
}

const BYTES: Fields = { type: 'string', format: 'binary' }

function responseOf(root: Fields, value: Value, produces: readonly string[], withFiles: boolean): Value {
  const part = partOf(root, value)
  if (!part.ok) return value
  const { schema, ...rest } = part.part
  if (schema === undefined) return rest
  const isFile = field(schema, 'type') === 'file'
  const types = produces.length > 0 ? produces : [isFile ? 'application/octet-stream' : 'application/json']
  return { ...rest, content: Object.fromEntries(types.map((type): [string, Fields] => [type, isFile ? (withFiles ? { schema: BYTES } : {}) : { schema }])) }
}

function operationOf(root: Fields, raw: Fields, shared: readonly Value[], withFiles: boolean): Fields {
  const { parameters, responses, consumes, produces, schemes: _schemes, ...rest } = raw
  const others: Value[] = []
  let body: Fields | null = null
  const form: Fields = {}
  const needed: string[] = []
  let hasFile = false
  const seen = new Set<string>()
  for (const value of [...listOf(parameters), ...shared]) {
    const part = partOf(root, value)
    // said by whoever looks at the parameters
    if (!part.ok) { others.push(value); continue }
    const { part: one } = part
    const [name, place] = [textOf(field(one, 'name')), textOf(field(one, 'in'))]
    const key = place === 'body' ? 'body' : `${place} ${name}`
    // that of the operation comes first and counts
    if (seen.has(key)) continue
    seen.add(key)
    if (place === 'body') body = one
    else if (place === 'formData' && name !== null && name !== '__proto__') {
      if (field(one, 'type') === 'file') hasFile = true
      form[name] = { ...(field(one, 'type') === 'file' ? BYTES : schemaIn(one)), ...(typeof field(one, 'description') === 'string' ? { description: field(one, 'description')! } : {}) }
      if (field(one, 'required') === true) needed.push(name)
    } else others.push(parameterOf(one))
  }
  const takes = typesOf(consumes, field(root, 'consumes'))
  const formTypes = takes.filter((type) => /form/i.test(type))
  const content = body ? Object.fromEntries((takes.length > 0 ? takes : ['application/json']).map((type) => [type, { schema: field(body, 'schema') ?? {} }]))
    : Object.keys(form).length > 0 ? Object.fromEntries((hasFile ? ['multipart/form-data'] : formTypes.length > 0 ? formTypes : ['application/x-www-form-urlencoded']).map((type) => [type, { schema: { type: 'object', properties: form, ...(needed.length > 0 ? { required: needed } : {}) } }]))
    : null
  const gives = typesOf(produces, field(root, 'produces'))
  return {
    ...rest,
    parameters: others,
    ...(content === null ? {} : { requestBody: { required: body ? field(body, 'required') === true : needed.length > 0, content } }),
    responses: Object.fromEntries(Object.entries(fieldsOf(responses) ?? {}).map(([code, one]) => [code, responseOf(root, one, gives, withFiles)])),
  }
}

/** How OpenAPI 3 names the ways of OAuth 2 that have another name there. */
const NEW_FLOWS: ReadonlyMap<string, string> = new Map([['accessCode', 'authorizationCode'], ['application', 'clientCredentials']])

/** The same service in the form of 3.0. `withFiles`: an answer with `type: file` says so. Without it, only its kinds stand there. */
export function fromSwagger(root: Fields, withFiles = false): Fields {
  const paths: Record<string, Value> = Object.create(null) as Record<string, Value>
  for (const [path, value] of Object.entries(fieldsOf(field(root, 'paths')) ?? {})) {
    const item = partOf(root, value)
    if (!item.ok) { paths[path] = value; continue }
    const shared = listOf(field(item.part, 'parameters'))
    paths[path] = Object.fromEntries(METHODS.flatMap((method) => { const raw = fieldsOf(field(item.part, method)); return raw ? [[method, operationOf(root, raw, shared, withFiles)]] : [] }))
  }
  const schemes: Fields = {}
  for (const [name, value] of Object.entries(fieldsOf(field(root, 'securityDefinitions')) ?? {})) {
    if (name === '__proto__') continue
    const type = field(value, 'type')
    const { flow, tokenUrl } = (fieldsOf(value) ?? {}) as { flow?: Value; tokenUrl?: Value }
    schemes[name] = type === 'basic' ? { type: 'http', scheme: 'basic' } : type === 'oauth2' ? { type, flows: { [typeof flow === 'string' ? (NEW_FLOWS.get(flow) ?? flow) : 'other']: tokenUrl === undefined ? {} : { tokenUrl } } } : value
  }
  const [host, base, scheme] = [textOf(field(root, 'host')), textOf(field(root, 'basePath')) ?? '', typesOf(field(root, 'schemes'))]
  const url = `${host === null ? '' : `${scheme.includes('https') || scheme.length === 0 ? 'https' : scheme[0]}://${host}`}${base === '/' ? '' : base.replace(/\/$/, '')}`
  const { host: _host, basePath: _base, schemes: _schemes, securityDefinitions: _security, swagger: _version, ...rest } = root
  return { ...rest, openapi: '3.0.3', ...(url === '' ? {} : { servers: [{ url }] }), components: { securitySchemes: schemes }, paths: { ...paths } }
}
