/**
 * The same description in OpenAPI 3.0 and in OpenAPI 2.0 (Swagger), for programs that know no newer one. 3.0 says nearly everything that 3.1 says. 2.0 has no
 * choice between several forms, so there one form has the fields of all of them. What a version cannot say is left out: the file then allows more than the
 * service, and never less.
 */
import { keyNames, type Security, securityForPrograms } from './keys.ts'
import { type ApiFile, eachSchema, everySchema, type Group, isGroup, type Json } from './shapes.ts'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const unique = (values: readonly Json[]): Json[] => values.filter((value, at) => values.findIndex((other) => same(other, value)) === at)
const isNullAlone = (schema: Json): boolean => isGroup(schema) && schema.type === 'null'

const inWords = (schema: Group, words: string): Group => ({ ...schema, description: [schema.description, words].filter((part) => part !== undefined).join(' ') })

/** One fixed value, as a list of one. A list of "true" alone is right, and some generators write a program from it that no compiler takes. */
const fixedTo = (schema: Group, value: Json): Group =>
  typeof value === 'boolean' ? inWords({ ...schema, type: 'boolean' }, `Always ${value}.`) : { ...schema, ...(typeof value === 'string' && { type: 'string' }), enum: [value] }

/** One of some choices: fixed texts beside another form have no name there, and a program for .NET cannot be made of them then. */
function withoutWords(choice: Json): Json {
  if (!isGroup(choice)) return choice
  if (isGroup(choice.items)) return { ...choice, items: withoutWords(choice.items) }
  if (!Array.isArray(choice.enum)) return choice
  const { enum: values, ...rest } = choice
  return inWords(rest, `${values.length === 1 ? 'Always' : 'One of'} ${values.map((value) => JSON.stringify(value)).join(', ')}.`)
}

type Named = { [name: string]: Group }
const nameOf = ($ref: Json): string => ($ref as string).slice(($ref as string).lastIndexOf('/') + 1)

/** The schema, which takes null too. `nullable` counts only beside a type, so a choice of several types says it for each. */
function orNull(schema: Group, named: Named): Group {
  const { $ref, ...beside } = schema
  if ($ref !== undefined) return { type: named[nameOf($ref)]?.type ?? 'object', nullable: true, allOf: [{ $ref }], ...beside }
  if (schema.type !== undefined) return { ...schema, nullable: true, ...(Array.isArray(schema.enum) && { enum: unique([...schema.enum, null]) }) }
  const word = 'oneOf' in schema ? 'oneOf' : 'anyOf'
  const choices = schema[word]
  return Array.isArray(choices) ? { ...schema, [word]: choices.map((one) => orNull(one as Group, named)) } : schema
}

/** One schema of 3.1 in 3.0; the schemas in it are in 3.0 already. */
function in30(schema: Group, named: Named): Group {
  const { const: fixed, prefixItems, propertyNames: _names, contentEncoding, contentMediaType, ...rest } = schema
  const made = fixed === undefined ? rest : fixedTo(rest, fixed)
  if (Array.isArray(prefixItems)) {
    const kinds = unique(prefixItems)
    Object.assign(made, { items: kinds.length === 1 ? kinds[0]! : { anyOf: kinds } })
  }
  if (contentEncoding !== undefined) made.format = 'byte'
  else if (contentMediaType !== undefined) made.format = 'binary'
  if (typeof made.exclusiveMinimum === 'number') Object.assign(made, { minimum: made.exclusiveMinimum, exclusiveMinimum: true })
  if (typeof made.exclusiveMaximum === 'number') Object.assign(made, { maximum: made.exclusiveMaximum, exclusiveMaximum: true })
  if (Array.isArray(made.type)) {
    const types = made.type.filter((type) => type !== 'null')
    if (types.length < made.type.length) made.nullable = true
    if (types.length === 1) made.type = types[0]!
    else {
      delete made.type
      made.anyOf = types.map((type) => ({ type }))
    }
  }
  for (const word of ['anyOf', 'oneOf'] as const) {
    const choices = made[word]
    if (!Array.isArray(choices)) continue
    const others = choices.filter((one): one is Group => isGroup(one) && !isNullAlone(one))
    const left = others.length > 1 ? (others.map(withoutWords) as Group[]) : others
    if (left.length === choices.length) {
      made[word] = left
      continue
    }
    if (left.length > 1) return orNull({ ...made, [word]: left }, named)
    delete made[word]
    return orNull({ ...left[0], ...made }, named)
  }
  if (Array.isArray(made.required) && made.required.length === 0) delete made.required
  if (typeof made.$ref !== 'string' || Object.keys(made).length === 1) return made
  // beside a reference nothing counts there
  const { $ref, ...beside } = made
  return { allOf: [{ $ref }], ...beside }
}

export function asOpenApi30(file: ApiFile): ApiFile {
  const made = everySchema(file, (schema) => eachSchema(schema, (one) => in30(one, file.components.schemas)))
  // the rights of a key have no place there: only OAuth and OpenID Connect have such a list
  const paths = Object.fromEntries(Object.entries(made.paths).map(([path, methods]) => [path, Object.fromEntries(Object.entries(methods).map(([method, operation]) => {
    const security = (operation.security as Security).map((one) => Object.fromEntries(Object.keys(one).map((name) => [name, [] as string[]])))
    return [method, { ...operation, security }]
  }))]))
  return { ...made, paths, openapi: '3.0.3' }
}

/** One schema that takes what any of these takes, so far as 2.0 can say it. */
function united(schemas: readonly Group[], named: Named, open: ReadonlySet<string>): Group {
  const different = unique(schemas) as Group[]
  if (different.length === 1) return different[0]!
  const passed = new Set(open)
  const whole: Group[] = []
  for (const one of different) {
    if (typeof one.$ref !== 'string') whole.push(one)
    else {
      const name = nameOf(one.$ref)
      // a form that holds itself has no end when it is written out
      if (open.has(name) || !named[name]) return {}
      passed.add(name)
      whole.push(in20(named[name], named, passed))
    }
  }
  const isNullable = whole.some((one) => one['x-nullable'] === true)
  const beside: Group = isNullable ? { 'x-nullable': true } : {}
  const [{ type } = {} as Group] = whole
  if (type === undefined || whole.some((one) => one.type !== type)) return beside
  if (type === 'object') {
    const isOpen = whole.some(({ additionalProperties }) => additionalProperties === true || isGroup(additionalProperties))
    const names = [...new Set(whole.flatMap(({ properties }) => Object.keys((properties ?? {}) as Group)))]
    const properties = names.map((name) => [name, united(whole.flatMap((one) => (isGroup(one.properties) && isGroup(one.properties[name]) ? [one.properties[name]] : [])), named, passed)])
    const required = names.filter((name) => whole.every((one) => Array.isArray(one.required) && one.required.includes(name)))
    return { type, ...(names.length > 0 && { properties: Object.fromEntries(properties) as Group }), ...(required.length > 0 && { required }), ...(isOpen && { additionalProperties: true }), ...beside }
  }
  if (type === 'array') return { type, items: united(whole.map(({ items }) => (isGroup(items) ? items : {})), named, passed), ...beside }
  if (whole.every((one) => Array.isArray(one.enum))) return { type, enum: unique(whole.flatMap((one) => one.enum as Json[])), ...beside }
  const [{ format } = {} as Group] = whole
  return { type, ...(format !== undefined && whole.every((one) => one.format === format) && { format }), ...beside }
}

/** One schema of 3.0 in 2.0. `open`: the named schemas that it stands in, when one is written out. */
function in20(schema: Group, named: Named, open: ReadonlySet<string> = new Set()): Group {
  return eachSchema(schema, ({ nullable, not: _not, discriminator: _by, writeOnly: _write, oneOf, anyOf, ...made }) => {
    const choices = (oneOf ?? anyOf) as Group[] | undefined
    if (made.default === null) delete made.default
    if (nullable === true) {
      made['x-nullable'] = true
      if (Array.isArray(made.enum)) made.enum = made.enum.filter((value) => value !== null)
    }
    return choices ? { ...united(choices, named, open), ...made } : made
  })
}

/** What a parameter of 2.0 says itself, where 3.0 has a schema for it. */
function plainParameter(schema: Group): Group {
  const { type, format, enum: values, default: preset, minimum, maximum, exclusiveMinimum, exclusiveMaximum, minLength, maxLength, pattern, minItems, maxItems, items, multipleOf } = schema
  const says: Group = { format, enum: values, default: preset, minimum, maximum, exclusiveMinimum, exclusiveMaximum, minLength, maxLength, pattern, minItems, maxItems, multipleOf } as Group
  const isPlain = typeof type === 'string' && type !== 'object'
  return JSON.parse(JSON.stringify({ type: isPlain ? type : 'string', ...(isPlain && says), ...(type === 'array' && { items: plainParameter(isGroup(items) ? items : {}), collectionFormat: 'multi' }) })) as Group
}

type Content = { [type: string]: Group }
const isFile = (schema: Json | undefined): boolean => isGroup(schema) && schema.type === 'string' && schema.format === 'binary'

/** The parameters for a body: the fields of a form, or one that is the body. */
function bodyParameters({ required, description, content }: Group, change: (schema: Group) => Group): Group[] {
  const [[type, { schema }]] = Object.entries(content as Content) as [[string, Group]]
  const given = change(isGroup(schema) ? schema : {})
  if (type !== 'multipart/form-data' && type !== 'application/x-www-form-urlencoded') return [{ name: 'body', in: 'body', required: required === true, ...(description !== undefined && { description }), schema: given }]
  const needed = (given.required ?? []) as string[]
  return Object.entries((given.properties ?? {}) as { [name: string]: Group }).map(([name, field]) => ({ name, in: 'formData', required: needed.includes(name), ...(isFile(field) ? { type: 'file' } : plainParameter(field)) }))
}

/**
 * In 2.0. A route that only the session of a person in a browser opens is not in it: 2.0 knows no cookies, and a program has none. An access key is a field
 * of the head there.
 */
export function asOpenApi20(file: ApiFile): Group {
  const { paths, components, info, tags, servers } = asOpenApi30(file)
  const named = components.schemas
  const moved = (part: Json): Json =>
    Array.isArray(part) ? part.map(moved) : isGroup(part) ? Object.fromEntries(Object.entries(part).map(([key, value]) => [key, key === '$ref' && typeof value === 'string' ? `#/definitions/${nameOf(value)}` : moved(value)])) : part
  const change = (schema: Group): Group => moved(in20(schema, named)) as Group

  const keys = keyNames({ components })
  const made = Object.entries(paths).flatMap(([path, methods]) => {
    const operations = Object.entries(methods).flatMap(([method, { security, parameters = [], requestBody, responses, ...says }]) => {
      const opened = securityForPrograms({ security: security! }, keys)
      if (opened === null) return []
      const types = Object.values(responses as Named).flatMap(({ content }) => Object.keys((content ?? {}) as Content))
      const body = requestBody as Group | undefined
      return [[method, {
        ...says,
        ...(body && { consumes: Object.keys(body.content as Content) }),
        ...(types.length > 0 && { produces: [...new Set(types)] }),
        parameters: [
          ...(parameters as Group[]).map(({ schema, example: _, ...one }) => ({ ...one, ...plainParameter(in20(schema as Group, named)), ...(one.in === 'path' && { required: true }) })),
          ...(body ? bodyParameters(body, change) : []),
        ],
        responses: Object.fromEntries(Object.entries(responses as Named).map(([status, { description, content }]) => {
          const [[type, media] = ['', undefined]] = Object.entries((content ?? {}) as Content)
          // 2.0 has no name for a group of statuses, only one for all the others
          const name = /^\dXX$/.test(status) ? 'default' : status
          return [name, {
            description: description!,
            ...(media?.schema !== undefined && { schema: isFile(media.schema) ? { type: 'file' } : change(media.schema as Group) }),
            ...(media?.example !== undefined && { examples: { [type]: media.example } }),
          }]
        })),
        security: opened,
      } as Group]]
    })
    return operations.length === 0 ? [] : [[path, Object.fromEntries(operations) as Group]]
  })
  const address = ((servers ?? []) as Array<{ url: string }>)[0]?.url ?? '/'
  const [, scheme, host, base] = /^(https?):\/\/([^/]+)(.*)$/.exec(address) ?? [undefined, undefined, undefined, address]
  return {
    swagger: '2.0',
    info,
    ...(host && { host, schemes: [scheme!] }),
    basePath: base!.replace(/\/$/, '') || '/',
    ...(tags !== undefined && { tags }),
    paths: Object.fromEntries(made) as Group,
    definitions: Object.fromEntries(Object.entries(named).map(([name, schema]) => [name, change(schema)])),
    securityDefinitions: Object.fromEntries(keys.map((name) => [name, { type: 'apiKey', in: 'header', name: 'Authorization', description: `${components.securitySchemes[name]!.description as string} Write "Bearer", a space and the key.` }])),
  }
}
