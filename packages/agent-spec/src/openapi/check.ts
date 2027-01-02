/**
 * The objects of an OpenAPI document, one after the other: the fields of each (`shapes.ts`), and what the standard asks for beside them, sentence by sentence
 * where it says MUST: a reference leads to an object of the right kind, each part of a path in braces has its parameter, an operation id stands there once.
 */
import { startOf } from '../cut/index.ts'
import { unknownField } from '../schema/unknown-field.ts'
import { type Field, fieldsOfObject, type Version } from './shapes.ts'
import { isBrokenPattern, isEmail, nameOfPart, partsInBraces } from './single-texts.ts'

export type Json = null | boolean | number | string | Json[] | { [name: string]: Json }
export type Group = { [name: string]: Json }

const MOST_LEVELS = 100
/** As many as somebody repairs at once. */
export const MOST_PROBLEMS = 5
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'] as const
const TYPES = ['array', 'boolean', 'integer', 'number', 'object', 'string']
const NAME = /^[\w.-]+$/
const STATUS = /^(?:default|[1-5](?:\d\d|XX))$/
const STYLES: Readonly<Record<string, readonly string[]>> = { path: ['matrix', 'label', 'simple'], query: ['form', 'spaceDelimited', 'pipeDelimited', 'deepObject'], header: ['simple'], cookie: ['form', 'cookie'], form: ['form', 'spaceDelimited', 'pipeDelimited', 'deepObject'] }
const FLOW_NEEDS: Readonly<Record<string, readonly string[]>> = {
  implicit: ['authorizationUrl'], password: ['tokenUrl'], clientCredentials: ['tokenUrl'], authorizationCode: ['authorizationUrl', 'tokenUrl'], deviceAuthorization: ['deviceAuthorizationUrl', 'tokenUrl'],
}
const SCHEME_NEEDS: Readonly<Record<string, readonly string[]>> = { apiKey: ['name', 'in'], http: ['scheme'], oauth2: ['flows'], openIdConnect: ['openIdConnectUrl'], mutualTLS: [] }

/** The kinds of JSON Schema that this check knows. A schema in another one is not looked at, only its references are. */
const OWN_DIALECT = /^https:\/\/(?:spec\.openapis\.org\/oas\/3\.[12]\/dialect\/|json-schema\.org\/draft\/2020-12\/schema)/
/** What a reference leads to, in words. */
const CALLED: Readonly<Record<string, string>> = {
  schema: 'a schema', response: 'a response', parameter: 'a parameter', example: 'an example', body: 'a request body', header: 'a header', scheme: 'a way to sign in', link: 'a link', callback: 'a callback', path: 'a path',
  media: 'a kind of media', operation: 'an operation',
}
const WHAT_A_DEFAULT_IS: Readonly<Record<string, (value: Json) => boolean>> = {
  string: (value) => typeof value === 'string', boolean: (value) => typeof value === 'boolean', number: (value) => typeof value === 'number', integer: (value) => Number.isInteger(value),
  array: (value) => Array.isArray(value), object: (value) => isGroup(value),
}

export const isGroup = (value: Json | undefined): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)
export const own = (group: Group, name: string): Json | undefined => (Object.hasOwn(group, name) ? group[name] : undefined)
export const kindOf = (value: Json): string => (value === null ? 'nothing (null)' : Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'a group of fields' : typeof value === 'string' ? 'a text' : typeof value === 'number' ? 'a number' : 'true or false')

/** A part of a reference as the document writes it: `~1users~1%7Bid%7D` is `/users/{id}`. */
function plainPart(part: string): string {
  let name = part
  try {
    name = decodeURIComponent(part)
  } catch {
    // a "%" that stands for itself
  }
  return name.replaceAll('~1', '/').replaceAll('~0', '~')
}

/** Ends the reading: more problems help nobody. */
export class Enough extends Error {}

export class Check {
  readonly problems: string[] = []
  private readonly operationIds = new Set<string>()
  private readonly links: Array<{ id: string; path: readonly string[] }> = []
  /** Every object that was looked at, as what. One that stands at several places, as an alias of YAML does, may be several. */
  private readonly seen = new Map<Json, Set<string>>()
  private readonly references: Array<{ from: Group | null; target: Json; kind: string; path: readonly string[]; place: string }> = []

  private readonly root: Group
  private readonly version: Version

  /** Where "#" leads to: the document, or the schema with an "$id" of its own around it. */
  private base: Group
  private isOwnDialect: boolean

  constructor(root: Group, version: Version) {
    this.root = root
    this.version = version
    this.base = root
    this.isOwnDialect = this.isKnownDialect(own(root, 'jsonSchemaDialect'))
  }

  private isKnownDialect(dialect: Json | undefined): boolean {
    return this.version === '3.0' || typeof dialect !== 'string' || OWN_DIALECT.test(dialect)
  }

  private say(path: readonly string[], message: string): void {
    // the names in the path are those of the document, and a long one says no more than its beginning
    const place = path.map((part) => (/^[\w$.-]+$/.test(part) ? part : JSON.stringify(startOf(part, 80)))).join(' > ')
    this.problems.push(`${place === '' ? 'At the top' : place}: ${message}`)
    if (this.problems.length >= MOST_PROBLEMS) throw new Enough()
  }

  document(): void {
    this.object('document', this.root, [])
    if (this.version === '3.0' && own(this.root, 'paths') === undefined) this.say([], 'The field "paths" is missing.')
    if (this.version !== '3.0' && ['paths', 'components', 'webhooks'].every((name) => own(this.root, name) === undefined)) this.say([], 'One of the fields "paths", "components" and "webhooks" has to be there.')
    for (const { id, path } of this.links) if (!this.operationIds.has(id)) this.say(path, 'There is no operation with this id.')
    this.tags(own(this.root, 'tags'))
    // not in the order of the document: what a reference leads to has to be known first. New ones may come while these are looked at
    for (const one of this.references) this.whereItLeads(one)
  }

  private tags(tags: Json | undefined): void {
    const parents = new Map<string, Json | undefined>()
    for (const [index, tag] of (Array.isArray(tags) ? tags : []).entries()) {
      const name = isGroup(tag) ? own(tag, 'name') : undefined
      if (typeof name !== 'string') continue
      if (parents.has(name)) this.say(['tags', String(index), 'name'], 'Another tag has the same name.')
      parents.set(name, own(tag as Group, 'parent'))
    }
    if (this.version !== '3.2') return
    for (const [name, parent] of parents) {
      if (typeof parent !== 'string') continue
      const at = ['tags', String([...parents.keys()].indexOf(name)), 'parent']
      if (!parents.has(parent)) this.say(at, 'There is no tag with this name.')
      let above: Json | undefined = parent
      for (let steps = 0; steps < parents.size && typeof above === 'string' && above !== name; steps++) above = parents.get(above)
      if (above === name) this.say(at, 'A tag cannot stand below itself.')
    }
  }

  private field({ kind, holds, mayRefer }: Field, value: Json, path: readonly string[]): void {
    if (holds === 'list') {
      if (!Array.isArray(value)) return this.say(path, `Here has to be a list, not ${kindOf(value)}.`)
      value.forEach((item, index) => this.one(kind, mayRefer, item, [...path, String(index)]))
      if (kind === 'parameter') this.twice(value, path)
      return
    }
    if (holds === 'one') return this.one(kind, mayRefer, value, path)
    if (!isGroup(value)) return this.say(path, `Here has to be a group of fields, not ${kindOf(value)}.`)
    for (const [name, item] of Object.entries(value)) {
      if (path[0] === 'components' && path.length === 2) {
        if (!NAME.test(name)) this.say([...path, name], 'This name may only have letters, digits, ".", "-" and "_".')
      }
      if (kind === 'operation' && METHODS.includes(name.toLowerCase() as (typeof METHODS)[number])) this.say([...path, name], `This one has a field of its own beside "additionalOperations": ${name.toLowerCase()}.`)
      this.one(kind, mayRefer, item, [...path, name])
    }
  }

  private one(kind: string, mayRefer: boolean, value: Json, path: readonly string[]): void {
    if (path.length > MOST_LEVELS) return this.say(path.slice(0, 5), 'This is too deep.')
    const wrong = (wanted: string, hint = '') => this.say(path, `Here has to be ${wanted}, not ${kindOf(value)}.${hint}`)
    switch (kind) {
      case 'any':
        return
      case 'text':
        return typeof value === 'string' ? undefined : wrong('a text', typeof value === 'number' || typeof value === 'boolean' ? ' Put it in quotes.' : '')
      case 'address':
        if (typeof value !== 'string') return wrong('a text')
        return /[\s{}<>"\\^`|]/.test(value) ? this.say(path, 'This is no address: it has a sign that an address writes in another way, such as %7B for {.') : undefined
      case 'yes_no':
        return typeof value === 'boolean' ? undefined : wrong('true or false')
      case 'number':
        return typeof value === 'number' ? undefined : wrong('a number')
      case 'whole':
        return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? undefined : wrong('a whole number that is not below 0')
      default:
    }
    // a schema of JSON Schema may be true or false, and so may "additionalProperties" always
    if (kind === 'schema' && typeof value === 'boolean' && (this.version !== '3.0' || path.at(-1) === 'additionalProperties')) return
    if (!isGroup(value)) return wrong('a group of fields')
    this.seen.set(value, (this.seen.get(value) ?? new Set()).add(kind))
    if (kind !== 'schema' || this.version === '3.0') return this.group(kind, mayRefer, value, path)
    const { base, isOwnDialect } = this
    if (typeof own(value, '$id') === 'string') this.base = value
    if (own(value, '$schema') !== undefined) this.isOwnDialect = this.isKnownDialect(own(value, '$schema'))
    if (this.isOwnDialect) this.group(kind, mayRefer, value, path)
    else this.inOtherDialect(value, path)
    this.base = base
    this.isOwnDialect = isOwnDialect
  }

  /** A schema whose words this check does not know: only its references are followed. */
  private inOtherDialect(value: Json, path: readonly string[]): void {
    if (path.length > MOST_LEVELS) return this.say(path.slice(0, 5), 'This is too deep.')
    if (Array.isArray(value)) return value.forEach((one, index) => this.inOtherDialect(one, [...path, String(index)]))
    if (!isGroup(value)) return
    for (const [name, inner] of Object.entries(value)) {
      if (name === '$ref' && typeof inner === 'string') this.reference(inner, 'schema', null, path)
      else this.inOtherDialect(inner, [...path, name])
    }
  }

  private group(kind: string, mayRefer: boolean, value: Group, path: readonly string[]): void {
    const ref = own(value, '$ref')
    if (ref !== undefined && (mayRefer || kind === 'schema' || kind === 'path')) {
      this.reference(ref, kind, value, path)
      if (kind !== 'path' && kind !== 'schema') {
        // before 3.1 nothing beside a reference is read
        if (this.version !== '3.0') for (const name of ['summary', 'description']) if (own(value, name) !== undefined) this.one('text', false, own(value, name)!, [...path, name])
        return
      }
      if (this.version === '3.0' && kind === 'schema') return
    }
    if (kind === 'paths') return this.paths(value, path)
    if (kind === 'responses') return this.responses(value, path)
    if (kind === 'callback') return this.callback(value, path)
    if (kind === 'needs') return this.needs(value, path)
    this.object(kind, value, path)
    this.beside(kind, value, path)
  }

  /** The fields of one object: each has its kind, none is missing, and nothing else is there but what begins with "x-". */
  private object(name: string, value: Group, path: readonly string[]): void {
    const fields = fieldsOfObject(name, this.version)!
    for (const [field, { isNeeded }] of fields) if (isNeeded && own(value, field) === undefined) this.say(path, `The field "${field}" is missing.`)
    for (const [key, inner] of Object.entries(value)) {
      const field = fields.get(key)
      if (field) this.field(field, inner, [...path, key])
      else if (!key.startsWith('x-') && !(name === 'schema' && this.version !== '3.0')) this.say(path, unknownField(key, [...fields.keys()], isGroup(inner) && key === 'definitions' ? 'Schemas stand under "components".' : undefined))
    }
  }

  /** What the standard asks for beside the kinds of the fields. */
  private beside(kind: string, value: Group, path: readonly string[]): void {
    const has = (name: string) => own(value, name) !== undefined
    if (kind === 'parameter' || kind === 'header') {
      if (has('schema') === has('content')) this.say(path, has('schema') ? 'Write "schema" or "content", not both.' : 'The field "schema" is missing.')
      const content = own(value, 'content')
      if (isGroup(content) && Object.keys(content).length !== 1) this.say([...path, 'content'], 'Here has to be exactly one kind of media.')
    }
    if (['parameter', 'header', 'media'].includes(kind) && has('example') && has('examples')) this.say(path, 'Write "example" or "examples", not both.')
    if (kind === 'example') for (const [one, other] of [['value', 'externalValue'], ['value', 'dataValue'], ['value', 'serializedValue'], ['externalValue', 'serializedValue']] as const) if (has(one) && has(other)) this.say(path, `Write "${one}" or "${other}", not both.`)
    if (kind === 'media' && has('encoding') && (has('prefixEncoding') || has('itemEncoding'))) this.say(path, 'Write "encoding", or "prefixEncoding" and "itemEncoding", not both.')
    if (kind === 'contact' && typeof own(value, 'email') === 'string' && !isEmail(own(value, 'email') as string)) this.say([...path, 'email'], 'This is no email address.')
    if (kind === 'server') this.server(value, path)
    if (kind === 'header') this.style('header', value, path)
    // the parts of a form are written like those of a query
    if (kind === 'encoding') this.style('form', value, path)
    if (kind === 'discriminator') this.mapping(own(value, 'mapping'), [...path, 'mapping'])
    if (kind === 'license' && has('identifier') && has('url')) this.say(path, 'Write "identifier" or "url", not both.')
    if (kind === 'parameter') this.parameter(value, path)
    if (kind === 'response' && this.version !== '3.2' && !has('description')) this.say(path, 'The field "description" is missing.')
    if (kind === 'operation') this.operation(value, path)
    if (kind === 'schema') this.schema(value, path)
    if (kind === 'scheme') this.scheme(value, path)
    if (kind === 'flows') for (const [name, needed] of Object.entries(FLOW_NEEDS)) {
      const flow = own(value, name)
      if (isGroup(flow)) for (const field of needed) if (own(flow, field) === undefined) this.say([...path, name], `The field "${field}" is missing.`)
    }
    if (kind === 'link') {
      if (has('operationRef') === has('operationId')) this.say(path, 'Write "operationRef" or "operationId", one of the two.')
      const id = own(value, 'operationId')
      if (typeof id === 'string') this.links.push({ id, path: [...path, 'operationId'] })
      if (typeof own(value, 'operationRef') === 'string') this.reference(own(value, 'operationRef')!, 'operation', null, path, 'operationRef')
    }
    const chosen = own(value, 'default')
    const choices = own(value, 'enum')
    if (kind === 'variable' && Array.isArray(choices)) {
      if (choices.length === 0) this.say([...path, 'enum'], 'This list is empty.')
      else if (typeof chosen === 'string' && !choices.includes(chosen)) this.say([...path, 'default'], 'This is not one of the values in "enum".')
    }
  }

  private parameter(value: Group, path: readonly string[]): void {
    const where = own(value, 'in')
    const places = ['query', 'header', 'path', 'cookie', ...(this.version === '3.2' ? ['querystring'] : [])]
    if (typeof where !== 'string') return
    if (!places.includes(where)) return this.say([...path, 'in'], `Here has to be one of ${places.join(', ')}.`)
    if (where === 'path' && own(value, 'required') !== true) this.say(path, 'A part of the path always has to be there: write "required: true".')
    this.style(where, value, path)
    if (where !== 'querystring') return
    if (own(value, 'content') === undefined) this.say(path, 'With "in: querystring" write "content" and not "schema", such as "application/x-www-form-urlencoded".')
    for (const name of ['style', 'explode', 'allowReserved']) if (own(value, name) !== undefined) this.say([...path, name], 'This field is not for "in: querystring".')
  }

  private style(where: string, value: Group, path: readonly string[]): void {
    const style = own(value, 'style')
    const styles = STYLES[where]
    if (typeof style === 'string' && styles && !styles.includes(style)) this.say([...path, 'style'], where === 'form' ? `Here has to be one of ${styles.join(', ')}.` : styles.length === 1 ? `In "${where}" it is always ${styles[0]}.` : `In "${where}" it is one of ${styles.join(', ')}.`)
  }

  /** `https://{region}.example.com`: each part in braces has its values. */
  private server(value: Group, path: readonly string[]): void {
    const url = own(value, 'url')
    if (typeof url !== 'string') return
    const variables = own(value, 'variables')
    const parts = partsInBraces(url)
    if (parts === null) return this.say([...path, 'url'], 'A brace is open here, or empty. A variable is written as {region}.')
    for (const [index, part] of parts.entries()) {
      if (parts.indexOf(part) !== index) {
        if (this.version === '3.2') this.say([...path, 'url'], `The variable {${nameOfPart(part)}} stands here twice.`)
      } else if (!(isGroup(variables) && Object.hasOwn(variables, part))) this.say([...path, 'url'], `{${nameOfPart(part)}} has no entry under "variables".`)
    }
    if (this.version === '3.2' && /[?#]/.test(url.replace(/\{[^{}]*\}/g, ''))) this.say([...path, 'url'], 'The address of a server has no "?" and no "#".')
  }

  private mapping(mapping: Json | undefined, path: readonly string[]): void {
    for (const [name, ref] of isGroup(mapping) ? Object.entries(mapping) : []) if (typeof ref === 'string' && ref.startsWith('#/')) this.reference(ref, 'schema', null, path, name)
  }

  private operation(value: Group, path: readonly string[]): void {
    if (this.version === '3.0' && own(value, 'responses') === undefined) this.say(path, 'The field "responses" is missing.')
    const id = own(value, 'operationId')
    if (typeof id !== 'string') return
    if (this.operationIds.has(id)) this.say([...path, 'operationId'], 'Another operation has the same id.')
    this.operationIds.add(id)
  }

  private schema(value: Group, path: readonly string[]): void {
    const type = own(value, 'type')
    const say = (message: string) => this.say([...path, 'type'], message)
    const types = this.version === '3.0' ? TYPES : [...TYPES, 'null']
    if (Array.isArray(type)) {
      if (this.version === '3.0') say('In 3.0 this is one type, not a list. Write "nullable: true" for a value that may be missing.')
      else if (type.length === 0 || !type.every((one) => typeof one === 'string' && types.includes(one))) say(`Each has to be one of ${types.join(', ')}.`)
    } else if (type !== undefined && !(typeof type === 'string' && types.includes(type))) say(`Here has to be one of ${types.join(', ')}.`)
    if (type === 'array' && this.version === '3.0' && own(value, 'items') === undefined) this.say(path, 'A list needs "items", the schema of what is in it.')
    const required = own(value, 'required')
    if (Array.isArray(required) && new Set(required).size !== required.length) this.say([...path, 'required'], 'One name stands here twice.')
    if (this.version === '3.0' && Array.isArray(required) && required.length === 0) this.say([...path, 'required'], 'This list is empty: take it out.')
    const choices = own(value, 'enum')
    if (this.version === '3.0' && Array.isArray(choices) && choices.length === 0) this.say([...path, 'enum'], 'This list is empty: take it out.')
    for (const list of ['allOf', 'anyOf', 'oneOf']) {
      const inner = own(value, list)
      if (this.version !== '3.0' && Array.isArray(inner) && inner.length === 0) this.say([...path, list], 'This list is empty: take it out.')
    }
    const pattern = own(value, 'pattern')
    if (typeof pattern === 'string' && isBrokenPattern(pattern)) this.say([...path, 'pattern'], 'This is no regular expression: a bracket is open, or a sign such as * has nothing before it.')
    if (this.version === '3.0') {
      if (own(value, 'readOnly') === true && own(value, 'writeOnly') === true) this.say(path, 'Write "readOnly" or "writeOnly", not both.')
      const chosen = own(value, 'default')
      const isOne = typeof type === 'string' && Object.hasOwn(WHAT_A_DEFAULT_IS, type) ? WHAT_A_DEFAULT_IS[type]! : null
      if (chosen !== undefined && chosen !== null && isOne && !isOne(chosen)) this.say([...path, 'default'], `This is ${kindOf(chosen)}, and the type is ${type as string}.${type === 'string' && typeof chosen !== 'object' ? ' Put it in quotes.' : ''}`)
    }
    const multiple = own(value, 'multipleOf')
    if (typeof multiple === 'number' && multiple <= 0) this.say([...path, 'multipleOf'], 'Here has to be a number above 0.')
  }

  private scheme(value: Group, path: readonly string[]): void {
    const type = own(value, 'type')
    if (typeof type !== 'string') return
    if (!Object.hasOwn(SCHEME_NEEDS, type) || (type === 'mutualTLS' && this.version === '3.0')) return this.say([...path, 'type'], `Here has to be one of ${Object.keys(SCHEME_NEEDS).filter((one) => one !== 'mutualTLS' || this.version !== '3.0').join(', ')}.`)
    for (const field of SCHEME_NEEDS[type]!) if (own(value, field) === undefined) this.say(path, `The field "${field}" is missing.`)
    const where = own(value, 'in')
    if (type === 'apiKey' && typeof where === 'string' && !['query', 'header', 'cookie'].includes(where)) this.say([...path, 'in'], 'Here has to be one of query, header, cookie.')
  }

  private paths(value: Group, path: readonly string[]): void {
    const seen = new Set<string>()
    for (const [name, item] of Object.entries(value)) {
      if (name.startsWith('x-')) continue
      const at = [...path, name]
      if (!name.startsWith('/')) this.say(at, 'A path begins with "/".')
      const words = name.replace(/\{[^{}]*\}/g, '')
      if (partsInBraces(name) === null) this.say(at, 'A brace is open here, or empty. A part that changes is written as {id}.')
      else if (words.includes('?')) this.say(at, 'A path ends before "?". Write what comes behind it as parameters with "in: query".')
      else if (this.version === '3.2' && /[^\w\-.~!$&'()*+,;=:@%/]|%(?![\da-f]{2})/i.test(words)) this.say(at, 'A path has only letters without accents, digits and signs of an address. Write others as in an address, such as %20 for a space.')
      const form = name.replace(/\{[^{}]*\}/g, '{}')
      if (seen.has(form)) this.say(at, 'Another path is the same but for the names in braces.')
      seen.add(form)
      this.one('path', false, item, at)
      if (isGroup(item)) this.partsOfPath(name, item, at)
    }
  }

  /** Each `{name}` of the path has its parameter in every operation, and no parameter of the path is without its place in it. */
  private partsOfPath(name: string, item: Group, path: readonly string[]): void {
    const inPath = partsInBraces(name) ?? []
    const said = new Set<string>()
    for (const part of inPath) {
      if (said.has(part)) this.say(path, 'Two parts of this path have the same name.')
      said.add(part)
    }
    if (own(item, '$ref') !== undefined) return
    const shared = this.pathParameters(own(item, 'parameters'))
    const more = own(item, 'additionalOperations')
    const operations = [...METHODS.map((method) => [[method], own(item, method)] as const), ...(isGroup(more) && this.version === '3.2' ? Object.entries(more).map(([method, one]) => [['additionalOperations', method], one] as const) : [])]
    for (const [method, operation] of operations) {
      if (!isGroup(operation)) continue
      if (this.version === '3.2') this.wholeQuery([own(item, 'parameters'), own(operation, 'parameters')], [...path, ...method])
      const inner = this.pathParameters(own(operation, 'parameters'))
      // one that cannot be read here may be the one
      if (shared === null || inner === null) continue
      const names = new Set([...shared, ...inner])
      for (const part of said) if (!names.has(part)) this.say([...path, ...method], `The part {${nameOfPart(part)}} of the path has no parameter with "in: path".`)
      for (const one of names) if (!said.has(one)) this.say([...path, ...method], `The parameter "${nameOfPart(one)}" is in the path, and the path has no {${nameOfPart(one)}}.`)
    }
  }

  /** One parameter may hold the whole query of the address, and then no other one holds a part of it. */
  private wholeQuery(lists: ReadonlyArray<Json | undefined>, path: readonly string[]): void {
    const places = lists.flatMap((list) => (Array.isArray(list) ? list : [])).map((one) => this.behind(one)).map((one) => (isGroup(one) ? own(one, 'in') : undefined))
    const whole = places.filter((where) => where === 'querystring').length
    if (whole > 1) this.say(path, 'Only one parameter can have "in: querystring".')
    else if (whole === 1 && places.includes('query')) this.say(path, 'Beside a parameter with "in: querystring" there can be none with "in: query".')
  }

  /** Null: one of them stands in another file. */
  private pathParameters(list: Json | undefined): string[] | null {
    const names: string[] = []
    for (const one of Array.isArray(list) ? list : []) {
      const parameter = this.behind(one)
      if (!isGroup(parameter)) return null
      if (own(parameter, 'in') === 'path' && typeof own(parameter, 'name') === 'string') names.push(own(parameter, 'name') as string)
    }
    return names
  }

  private twice(list: readonly Json[], path: readonly string[]): void {
    const seen = new Set<string>()
    list.forEach((one, index) => {
      const parameter = this.behind(one)
      if (!isGroup(parameter)) return
      const id = JSON.stringify([own(parameter, 'in') ?? null, own(parameter, 'name') ?? null])
      if (seen.has(id)) this.say([...path, String(index)], 'The same parameter stands in this list before.')
      seen.add(id)
    })
  }

  private responses(value: Group, path: readonly string[]): void {
    const answers = Object.entries(value).filter(([name]) => !name.startsWith('x-'))
    if (answers.length === 0) this.say(path, 'There is no answer. Write at least one, such as "200".')
    for (const [status, answer] of answers) {
      const at = [...path, status]
      if (STATUS.test(status)) this.one('response', true, answer, at)
      else this.say(at, 'Here has to be the code of an answer, such as "200", "4XX" or "default".')
    }
  }

  private callback(value: Group, path: readonly string[]): void {
    for (const [name, item] of Object.entries(value)) if (!name.startsWith('x-')) this.one('path', this.version !== '3.0', item, [...path, name])
  }

  private needs(value: Group, path: readonly string[]): void {
    const components = own(this.root, 'components')
    const schemes = isGroup(components) ? own(components, 'securitySchemes') : undefined
    for (const [name, scopes] of Object.entries(value)) {
      if (!Array.isArray(scopes) || !scopes.every((scope) => typeof scope === 'string')) this.say([...path, name], 'Here has to be a list of texts, or an empty list.')
      const scheme = isGroup(schemes) && Object.hasOwn(schemes, name) ? this.behind(schemes[name]!) : undefined
      if (this.version === '3.0' && Array.isArray(scopes) && scopes.length > 0 && isGroup(scheme) && ['apiKey', 'http'].includes(String(own(scheme, 'type')))) this.say([...path, name], 'In 3.0 this list is empty: only "oauth2" and "openIdConnect" have scopes.')
      // 3.2 also takes the address of a scheme
      if (!(isGroup(schemes) && Object.hasOwn(schemes, name)) && !(this.version === '3.2' && /[/#:]/.test(name))) this.say([...path, name], 'There is no such way to sign in under "components > securitySchemes".')
    }
  }

  /** `from`: the object that has the reference in place of everything else. */
  private reference(ref: Json, kind: string, from: Group | null, path: readonly string[], field = '$ref'): void {
    const at = [...path, field]
    if (typeof ref !== 'string') return this.say(at, `Here has to be a text, not ${kindOf(ref)}.`)
    // what stands in another file, or has a name of its own ($anchor), nobody can look up here
    if (/[\s{}<>"\\^`|]/.test(ref)) return this.say(at, 'This is no address: it has a sign that an address writes in another way, such as %7B for {.')
    if (ref === '#' || !ref.startsWith('#')) return
    if (!ref.startsWith('#/')) return this.version === '3.0' ? this.say(at, 'A place in this document begins with "#/".') : undefined
    const target = this.lookup(ref)
    if (target === undefined) return this.say(at, 'It leads nowhere: there is no such place in this document.')
    // from 3.1 on a schema may have more beside its reference
    const isAlone = from !== null && (kind !== 'schema' || this.version === '3.0' || Object.keys(from).length === 1)
    this.references.push({ from: isAlone ? from : null, target, kind, path: at, place: ref })
  }

  private whereItLeads({ from, target, kind, path, place }: (typeof this.references)[number]): void {
    if (kind === 'schema' && typeof target === 'boolean' && this.version !== '3.0') return
    const wanted = `and here has to be ${CALLED[kind]}`
    if (!isGroup(target)) return this.say(path, `It leads to ${kindOf(target)}, ${wanted}.`)
    const kinds = this.seen.get(target)
    if (kinds === undefined) {
      // nobody has looked at it: it stands in a field with "x-", or in one that no version knows
      const parts = place.slice(2).split('/').map(plainPart)
      return this.one(kind, true, target, parts)
    }
    if (!kinds.has(kind)) {
      const other = [...kinds].map((one) => CALLED[one]).find((one) => one !== undefined)
      return this.say(path, `It leads to ${other ?? 'something else'}, ${wanted}.`)
    }
    if (from !== null && this.isCircle(from)) this.say(path, 'It leads back to itself, and nothing says what it is.')
  }

  /** `a: { $ref: a }`, also over others that are nothing but a reference. */
  private isCircle(from: Group): boolean {
    const passed = new Set<Json>()
    let one: Json | undefined = from
    while (isGroup(one) && !passed.has(one)) {
      const ref = own(one, '$ref')
      const isAlone = this.version === '3.0' || !this.seen.get(one)?.has('schema') || Object.keys(one).length === 1
      if (typeof ref !== 'string' || !ref.startsWith('#/') || !isAlone) return false
      passed.add(one)
      one = this.lookup(ref)
    }
    return one === from
  }

  /** From the schema with an "$id" around it. Many programs, and documents that people know, take the document in any case. */
  private lookup(ref: string): Json | undefined {
    return this.placeIn(this.base, ref) ?? this.placeIn(this.root, ref)
  }

  private placeIn(top: Group, ref: string): Json | undefined {
    let value: Json | undefined = top
    for (const part of ref.slice(2).split('/')) {
      const name = plainPart(part)
      if (Array.isArray(value)) value = value[Number(name)]
      else if (isGroup(value)) value = own(value, name)
      else return undefined
    }
    return value
  }

  /** What stands behind a chain of references. Undefined: in another file, or nowhere. */
  private behind(value: Json): Json | undefined {
    let one: Json | undefined = value
    for (let steps = 0; steps < 10 && isGroup(one); steps++) {
      const ref = own(one, '$ref')
      if (typeof ref !== 'string') return one
      one = ref.startsWith('#/') ? this.lookup(ref) : undefined
    }
    return undefined
  }
}
