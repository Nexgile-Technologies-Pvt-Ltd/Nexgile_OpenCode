/**
 * Whether a text is an OpenAPI document (docs/agents/package-format.md, "What the text holds"): the form of every object in 3.0, 3.1 and 3.2, and what the
 * standard asks for beside it: a reference that leads somewhere, a parameter for each part of a path in braces, an operation id that stands there once.
 *
 * Pure, and small enough for a page of a browser: the published schemas are 400 KB. `openapi.test.ts` compares both.
 */
import { parseDocument } from 'yaml'
import { unknownField } from '../schema/unknown-field.ts'
import { type Field, fieldsOfObject, type Version } from './shapes.ts'

type Json = null | boolean | number | string | Json[] | { [name: string]: Json }
type Group = { [name: string]: Json }

/** Reading YAML takes a second for a million of them. */
const MOST_CHARACTERS = { yaml: 500_000, json: 5_000_000 }
const MOST_LEVELS = 100
/** As many as somebody repairs at once. */
const MOST_PROBLEMS = 5
const VERSION = /^(3\.[012])\.\d+(?:-[\w.-]+)?$/
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'] as const
const TYPES = ['array', 'boolean', 'integer', 'number', 'object', 'string']
const NAME = /^[\w.-]+$/
const STATUS = /^(?:default|[1-5](?:\d\d|XX))$/
const STYLES: Readonly<Record<string, readonly string[]>> = { path: ['matrix', 'label', 'simple'], query: ['form', 'spaceDelimited', 'pipeDelimited', 'deepObject'], header: ['simple'], cookie: ['form', 'cookie'] }
const FLOW_NEEDS: Readonly<Record<string, readonly string[]>> = {
  implicit: ['authorizationUrl'], password: ['tokenUrl'], clientCredentials: ['tokenUrl'], authorizationCode: ['authorizationUrl', 'tokenUrl'], deviceAuthorization: ['deviceAuthorizationUrl', 'tokenUrl'],
}
const SCHEME_NEEDS: Readonly<Record<string, readonly string[]>> = { apiKey: ['name', 'in'], http: ['scheme'], oauth2: ['flows'], openIdConnect: ['openIdConnectUrl'], mutualTLS: [] }

const isGroup = (value: Json | undefined): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)
const own = (group: Group, name: string): Json | undefined => (Object.hasOwn(group, name) ? group[name] : undefined)
const kindOf = (value: Json): string => (value === null ? 'nothing (null)' : Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'a group of fields' : typeof value === 'string' ? 'a text' : typeof value === 'number' ? 'a number' : 'true or false')

/** Ends the reading: more problems help nobody. */
class Enough extends Error {}

class Check {
  readonly problems: string[] = []
  private readonly operationIds = new Set<string>()
  private readonly links: Array<{ id: string; path: readonly string[] }> = []

  private readonly root: Group
  private readonly version: Version

  constructor(root: Group, version: Version) {
    this.root = root
    this.version = version
  }

  private say(path: readonly string[], message: string): void {
    // the names in the path are those of the document, and a long one says no more than its beginning
    const place = path.map((part) => (/^[\w$.-]+$/.test(part) ? part : JSON.stringify(part.slice(0, 80)))).join(' > ')
    this.problems.push(`${place === '' ? 'At the top' : place}: ${message}`)
    if (this.problems.length >= MOST_PROBLEMS) throw new Enough()
  }

  document(): void {
    this.object('document', this.root, [])
    if (this.version === '3.0' && own(this.root, 'paths') === undefined) this.say([], 'The field "paths" is missing.')
    if (this.version !== '3.0' && ['paths', 'components', 'webhooks'].every((name) => own(this.root, name) === undefined)) this.say([], 'One of the fields "paths", "components" and "webhooks" has to be there.')
    for (const { id, path } of this.links) if (!this.operationIds.has(id)) this.say(path, 'There is no operation with this id.')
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
    const ref = own(value, '$ref')
    if (ref !== undefined && (mayRefer || kind === 'schema' || kind === 'path')) {
      this.reference(ref, path)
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
    if (kind === 'example' && has('value') && has('externalValue')) this.say(path, 'Write "value" or "externalValue", not both.')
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
    const style = own(value, 'style')
    if (typeof style === 'string' && STYLES[where] && !STYLES[where].includes(style)) this.say([...path, 'style'], `In "${where}" it is one of ${STYLES[where].join(', ')}.`)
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
      const form = name.replace(/\{[^{}]*\}/g, '{}')
      if (seen.has(form)) this.say(at, 'Another path is the same but for the names in braces.')
      seen.add(form)
      this.one('path', false, item, at)
      if (isGroup(item)) this.partsOfPath(name, item, at)
    }
  }

  /** Each `{name}` of the path has its parameter in every operation, and no parameter of the path is without its place in it. */
  private partsOfPath(name: string, item: Group, path: readonly string[]): void {
    const inPath = [...name.matchAll(/\{([^{}]*)\}/g)].map(([, part]) => part!)
    const said = new Set<string>()
    for (const part of inPath) {
      if (said.has(part)) this.say(path, 'Two parts of this path have the same name.')
      said.add(part)
    }
    if (own(item, '$ref') !== undefined) return
    const shared = this.pathParameters(own(item, 'parameters'))
    for (const method of METHODS) {
      const operation = own(item, method)
      if (!isGroup(operation)) continue
      const inner = this.pathParameters(own(operation, 'parameters'))
      // one that cannot be read here may be the one
      if (shared === null || inner === null) continue
      const names = new Set([...shared, ...inner])
      for (const part of said) if (!names.has(part)) this.say([...path, method], `The part {${part.slice(0, 60)}} of the path has no parameter with "in: path".`)
      for (const one of names) if (!said.has(one)) this.say([...path, method], `The parameter "${one.slice(0, 60)}" is in the path, and the path has no {${one.slice(0, 60)}}.`)
    }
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
      // 3.2 also takes the address of a scheme
      if (!(isGroup(schemes) && Object.hasOwn(schemes, name)) && !(this.version === '3.2' && /[/#:]/.test(name))) this.say([...path, name], 'There is no such way to sign in under "components > securitySchemes".')
    }
  }

  private reference(ref: Json, path: readonly string[]): void {
    const at = [...path, '$ref']
    if (typeof ref !== 'string') return this.say(at, `Here has to be a text, not ${kindOf(ref)}.`)
    // what stands in another file, or has a name of its own ($anchor), nobody can look up here
    if (/[\s{}<>"\\^`|]/.test(ref)) return this.say(at, 'This is no address: it has a sign that an address writes in another way, such as %7B for {.')
    if (ref === '#' || !ref.startsWith('#')) return
    if (!ref.startsWith('#/')) return this.version === '3.0' ? this.say(at, 'A place in this document begins with "#/".') : undefined
    if (this.lookup(ref) === undefined) this.say(at, 'It leads nowhere: there is no such place in this document.')
  }

  private lookup(ref: string): Json | undefined {
    let value: Json | undefined = this.root
    for (const part of ref.slice(2).split('/')) {
      let name = part
      try {
        name = decodeURIComponent(part)
      } catch {
        // a "%" that stands for itself
      }
      name = name.replaceAll('~1', '/').replaceAll('~0', '~')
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

/** The value of the text, or what is wrong with it. */
function read(text: string): { value: Json } | { problem: string } {
  if (/^\s*\{/.test(text)) {
    try {
      return { value: JSON.parse(text) as Json }
    } catch {
      // it may be YAML with braces, and that reader also says where it ends
      if (text.length > MOST_CHARACTERS.yaml) return { problem: 'This is no JSON.' }
    }
  }
  const where = (position?: { line: number; col: number }) => (position ? `Line ${position.line}, place ${position.col}: ` : '')
  try {
    const document = parseDocument(text, { prettyErrors: true, logLevel: 'error' })
    const [error] = document.errors
    if (error) return { problem: `${where(error.linePos?.[0])}this is neither YAML nor JSON. ${error.message.split(' at line ')[0]!.split('\n')[0]!}.` }
    return { value: document.toJS({ maxAliasCount: 100 }) as Json }
  } catch {
    return { problem: 'This text is too deep, or refers to its own parts too often.' }
  }
}

/** What is wrong with it, with the places, for a person or a model that writes it again. Null: it is right. */
export function openApiProblem(text: string): string | null {
  const most = MOST_CHARACTERS[/^\s*\{/.test(text) ? 'json' : 'yaml']
  if (text.length > most) return `This text has more than ${most.toLocaleString('en-US')} characters.`
  if (/^\s*```/.test(text)) return 'Write the document alone, without the marks ``` around it.'
  const found = read(text)
  if ('problem' in found) return found.problem
  const { value } = found
  if (!isGroup(value)) return `This is no OpenAPI document: at the top has to be a group of fields, not ${kindOf(value ?? null)}.`
  if (own(value, 'openapi') === undefined && own(value, 'swagger') !== undefined) return 'This is OpenAPI 2.0 (Swagger). Write 3.0, 3.1 or 3.2, such as "openapi: 3.1.0".'
  const version = own(value, 'openapi')
  const known = typeof version === 'string' ? VERSION.exec(version)?.[1] : undefined
  if (known === undefined) return `${version === undefined ? 'The field "openapi" with the version is missing' : 'The version in "openapi" is not known'}. Write 3.0, 3.1 or 3.2 with its last number, such as "openapi: 3.1.0".`
  const check = new Check(value, known as Version)
  try {
    check.document()
  } catch (error) {
    if (!(error instanceof Enough)) throw error
  }
  const { problems } = check
  return problems.length === 0 ? null : `${problems.join('\n')}${problems.length >= MOST_PROBLEMS ? '\nThere may be more.' : ''}`
}
