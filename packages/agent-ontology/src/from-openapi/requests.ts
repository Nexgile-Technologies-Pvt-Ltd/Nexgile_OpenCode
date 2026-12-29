/**
 * From examples of calls to a description of the service: what a cURL command or a Postman collection shows becomes the same plain values as
 * an OpenAPI file has, so that the same code drafts from both. An example says less than a description. What it cannot say, such as which
 * fields can be left out, is asked beside the draft (`from_example`).
 */
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import { looksPersonal } from '../from-sql/personal.ts'
import { speaksToModel } from '../orders.ts'
import { fieldsOf, type Fields, type Value } from './file.ts'
import { chancePlaces, HIDDEN, holdsSecret, isSecretName } from './keep-out.ts'
import { isMoneyName } from './shapes.ts'
import { singular, wordsOf } from './words.ts'

/** A name and its value. Null: the example shows only a variable, such as `{{customer}}`. */
export type Pair = readonly [name: string, value: string | null]

export type ExampleBody =
  | { kind: 'json'; type: string; value: Value }
  /** Fields of a form. `parts`: each one is sent as a part of its own. `files`: the names of those that are files. */
  | { kind: 'form' | 'parts'; fields: readonly Pair[]; files?: readonly string[] }
  /** A file, or a text that is no JSON. The example does not show what is in it, or it is nothing that can be sent here. */
  | { kind: 'other'; type: string; isFile?: true }

export interface ExampleRequest {
  title?: string
  description?: string
  group?: string
  method: string
  /** `https://ledger.acme.test/api`. Null when the example does not say it. */
  server: string | null
  /** `/invoices/{invoiceId}/refund`, with what the example has in the place of each name. */
  path: string
  inPath: Readonly<Record<string, string | null>>
  query: readonly Pair[]
  headers: readonly Pair[]
  body: ExampleBody | null
  /** Good answers that the example shows. */
  answers: readonly Value[]
  /** What the example says about a parameter, by its name. */
  about?: Readonly<Record<string, string>>
}

/** A text without a key or a password in it. `isOfExample`: somebody wrote it beside a call that they really made, so what only looks like a key goes too. */
export function cleanProse(text: string, isOfExample = false): string {
  const places = [...secretsInWords(text), ...(isOfExample ? chancePlaces(text) : [])].sort(([a], [b]) => a - b)
  let result = ''
  let done = 0
  for (const [from, to] of places) { if (from < done) { done = Math.max(done, to); continue } result += text.slice(done, from) + HIDDEN; done = to }
  return result + text.slice(done)
}

/** Where a secret stood, and what its header, parameter or field is called. Never the secret. */
export interface TakenOut {
  where: 'header' | 'query' | 'path' | 'body' | 'account' | 'cookie' | 'address'
  name: string
}

/** Sent by every browser and every program. They say nothing about what is done. */
const NOISE = /^(?:accept|accept-encoding|accept-language|alt-used|cache-control|connection|content-length|content-type|dnt|expect|host|if-.*|keep-alive|origin|postman-token|pragma|priority|proxy-connection|referer|save-data|sec-.*|te|traceparent|tracestate|transfer-encoding|upgrade|upgrade-insecure-requests|user-agent|via|x-(?:amzn?-trace-id|b3-.*|correlation-id|forwarded-.*|real-ip|request-id|requested-with|trace-id))$/i
/** Another one in every call. */
const VARIES = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$|^\d{10,}$|^\d{4}-\d{2}-\d{2}T/i
const JSON_TYPE = /^(?:application|text)\/(?:[\w.+-]*\+)?json$/i

const plainType = (value: string | null | undefined): string => value?.split(/[;,]/)[0]!.trim().toLowerCase() ?? ''
export const headerOf = (headers: readonly Pair[], name: string): string | null | undefined => headers.find(([one]) => one.toLowerCase() === name)?.[1]
export const isJsonType = (type: string): boolean => JSON_TYPE.test(plainType(type))

// --- Without secrets ------------------------------------------------------------------------------------------------------------------------

/** The value of a JSON body without the secrets in it. */
function cleanValue(value: Value, name: string, took: (name: string) => void, level = 0): Value {
  if (value === null || typeof value === 'boolean') return value
  if (level > 40) return null
  if (Array.isArray(value)) return value.map((one) => cleanValue(one, name, took, level + 1))
  if (typeof value === 'object') {
    const result: Fields = {}
    for (const [inner, one] of Object.entries(value)) if (inner !== '__proto__') result[inner] = cleanValue(one, inner, took, level + 1)
    return result
  }
  if (value === HIDDEN || value === '') return value
  if (!isSecretName(name) && !(typeof value === 'string' && holdsSecret(value))) return value
  took(name)
  return HIDDEN
}

/**
 * The same example without its secrets, and where they were. The sign-in goes with its name, because the connection has it. A field of the
 * body keeps its name. What was taken out before is found again, so that the same example, cleaned or not, gives the same.
 */
export function withoutSecrets(request: ExampleRequest): { request: ExampleRequest; taken: TakenOut[] } {
  const taken: TakenOut[] = []
  const take = (where: TakenOut['where'], name: string): void => { if (!taken.some((one) => one.where === where && one.name === name)) taken.push({ where, name }) }
  const pairs = (where: 'header' | 'query' | 'body', all: readonly Pair[]): Pair[] => all.map(([name, value]) => {
    const isOne = value === HIDDEN || (value !== null && value !== '' && (isSecretName(name) || holdsSecret(value)))
    if (!isOne) return [name, value]
    take(where === 'header' && name.toLowerCase() === 'cookie' ? 'cookie' : where, name)
    return [name, HIDDEN]
  })
  const inPath: Record<string, string | null> = {}
  for (const [name, value] of Object.entries(request.inPath)) {
    const isOne = value === HIDDEN || (value !== null && holdsSecret(value))
    if (isOne) take('path', name)
    inPath[name] = isOne ? HIDDEN : value
  }
  const { body } = request
  const clean: ExampleBody | null = body === null || body.kind === 'other' ? body
    : body.kind === 'json' ? { ...body, value: cleanValue(body.value, '', (name) => take('body', name)) }
    : { ...body, fields: pairs('body', body.fields) }
  if (clean?.kind === 'json') hiddenIn(clean.value, '', (name) => take('body', name))
  return { request: { ...request, inPath, query: pairs('query', request.query), headers: pairs('header', request.headers), body: clean, answers: request.answers.map((one) => cleanValue(one, '', () => {})) }, taken }
}

function hiddenIn(value: Value, name: string, found: (name: string) => void): void {
  if (value === HIDDEN) found(name)
  else if (Array.isArray(value)) for (const one of value) hiddenIn(one, name, found)
  else if (value !== null && typeof value === 'object') for (const [inner, one] of Object.entries(value)) hiddenIn(one, inner, found)
}

// --- What a value looks like ----------------------------------------------------------------------------------------------------------------

const DAY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/
const MOST_LEVELS = 8
const MOST_ITEMS = 200

/** A sentence with the value of the example, when it can be shown: no words about a person, no long text, and nothing that speaks to a model. */
function sayExample(name: string, values: readonly Value[]): { description?: string } {
  const value = values.find((one) => one !== null && one !== HIDDEN && one !== '')
  const words = wordsOf(name)
  if (value === undefined || typeof value === 'object' || typeof value === 'boolean' || words.includes('name')) return {}
  if (looksPersonal({ name: '' }, { name })) return {}
  const text = String(value)
  if (text.length > 60 || !/^[\p{L}\p{N}][\p{L}\p{N} _.,:/+-]*$/u.test(text) || text.split(' ').length > 4 || speaksToModel(text)) return {}
  return { description: `For example: ${text}` }
}

/** The shape that fits all of these values. `needed`: a field that every one has is needed. */
export function schemaOf(values: readonly Value[], name = '', needed = true, level = 0): Fields {
  const there = values.filter((one) => one !== null)
  const nullable: Fields = there.length < values.length ? { nullable: true } : {}
  if (there.length === 0 || level > MOST_LEVELS) return nullable
  const lists = there.filter((one): one is Value[] => Array.isArray(one))
  const groups = there.flatMap((one): Fields[] => { const fields = fieldsOf(one); return fields ? [fields] : [] })
  const texts = there.filter((one): one is string => typeof one === 'string')
  const numbers = there.filter((one): one is number => typeof one === 'number')
  const flags = there.filter((one) => typeof one === 'boolean')
  const shapes: Fields[] = []
  if (texts.length > 0) shapes.push(textOf(texts, name))
  if (numbers.length > 0) shapes.push(numbers.every((one) => Number.isInteger(one)) ? { type: 'integer', ...(numbers.some((one) => !Number.isSafeInteger(one)) ? { format: 'int64', example: numbers[0]! } : sayExample(name, numbers)) } : { type: 'number', ...sayExample(name, numbers) })
  if (flags.length > 0) shapes.push({ type: 'boolean' })
  if (lists.length > 0) shapes.push({ type: 'array', items: schemaOf(lists.flat().slice(0, MOST_ITEMS), singular(name), needed, level + 1) })
  if (groups.length > 0) shapes.push(groupOf(groups, needed, level))
  return { ...(shapes.length === 1 ? shapes[0] : { anyOf: shapes }), ...nullable }
}

function textOf(texts: readonly string[], name: string): Fields {
  const shown = texts.filter((one) => one !== '' && one !== HIDDEN)
  const all = (pattern: RegExp) => shown.length > 0 && shown.every((one) => pattern.test(one))
  if (all(DAY)) return { type: 'string', format: 'date' }
  if (all(MOMENT)) return { type: 'string', format: 'date-time' }
  if (isMoneyName(name) && all(/^-?\d{1,15}\.\d{1,6}$/)) return { type: 'string', pattern: '^-?[0-9]+\\.[0-9]+$', ...sayExample(name, shown) }
  return { type: 'string', ...sayExample(name, shown) }
}

function groupOf(groups: readonly Fields[], needed: boolean, level: number): Fields {
  const names = [...new Set(groups.flatMap((one) => Object.keys(one)))].filter((one) => one !== '__proto__')
  const properties: Fields = {}
  for (const name of names) properties[name] = schemaOf(groups.flatMap((one) => (Object.hasOwn(one, name) ? [one[name]!] : [])), name, needed, level + 1)
  const always = needed ? names.filter((name) => groups.every((one) => Object.hasOwn(one, name))) : []
  return { type: 'object', properties, ...(always.length > 0 ? { required: always } : {}) }
}

/** What a parameter of an address can hold: there everything is a text, so a number is one only when it looks like it. */
function schemaOfText(values: readonly (string | null)[], name: string): Fields {
  const shown = values.filter((one): one is string => one !== null && one !== '' && one !== HIDDEN)
  if (shown.length === 0) return { type: 'string' }
  if (shown.every((one) => /^(?:0|[1-9]\d{0,14})$/.test(one))) return { type: 'integer', ...sayExample(name, shown) }
  if (shown.every((one) => one === 'true' || one === 'false')) return { type: 'boolean' }
  return textOf(shown, name)
}

// --- The description ------------------------------------------------------------------------------------------------------------------------

const mergedPairs = (all: readonly (readonly Pair[])[]): Map<string, (string | null)[]> => {
  const found = new Map<string, (string | null)[]>()
  for (const pairs of all) for (const [name, value] of pairs) { const before = found.get(name); if (before) before.push(value); else found.set(name, [value]) }
  return found
}

function parametersOf(requests: readonly ExampleRequest[]): Value[] {
  const [first] = requests
  const about = (name: string): Fields => { const words = requests.find((one) => one.about && Object.hasOwn(one.about, name))?.about![name]; return words === undefined ? {} : { description: words } }
  const inPath = Object.keys(first!.inPath).map((name): Value => ({ name, in: 'path', required: true, ...about(name), schema: schemaOfText(requests.map((one) => one.inPath[name] ?? null), name) }))
  const repeated = new Set(requests.flatMap((one) => { const seen = new Set<string>(); return one.query.flatMap(([name]) => { if (seen.has(name)) return [name]; seen.add(name); return [] }) }))
  const query = [...mergedPairs(requests.map((one) => one.query))].filter(([, values]) => !values.includes(HIDDEN)).map(([name, values]): Value => {
    const schema = schemaOfText(values, name)
    return { name, in: 'query', ...about(name), schema: repeated.has(name) ? { type: 'array', items: schema } : schema }
  })
  const headers = [...mergedPairs(requests.map((one) => one.headers))].filter(([name, values]) => !NOISE.test(name) && !values.includes(HIDDEN)).map(([name, values]): Value => {
    const only = new Set(values).size === 1 ? values[0]! : null
    return { name, in: 'header', required: true, ...about(name), schema: { type: 'string', ...(only === null || VARIES.test(only) ? {} : { enum: [only] }) } }
  })
  return [...inPath, ...query, ...headers]
}

const BYTES: Fields = { type: 'string', format: 'binary' }
/** The parts of a form. A name that is there several times is a list. */
function partsOf({ fields, files = [] }: Extract<ExampleBody, { kind: 'form' | 'parts' }>): Fields {
  return Object.fromEntries([...mergedPairs([fields])].map(([name, values]): [string, Fields] => {
    const one = files.includes(name) ? BYTES : schemaOfText(values, name)
    return [name, values.length > 1 ? { type: 'array', items: one } : one]
  }))
}

function bodyOf(requests: readonly ExampleRequest[]): Fields {
  const content: Fields = {}
  const json = requests.flatMap(({ body }) => (body?.kind === 'json' ? [body] : []))
  if (json.length > 0) content[json[0]!.type] = { schema: schemaOf(json.map(({ value }) => value)) }
  for (const { body } of requests) {
    if (body === null || body.kind === 'json') continue
    if (body.kind === 'other') { content[body.type] ??= body.isFile && !isJsonType(body.type) && !body.type.includes('form') ? { schema: BYTES } : {}; continue }
    const type = body.kind === 'form' ? 'application/x-www-form-urlencoded' : 'multipart/form-data'
    content[type] ??= { schema: { type: 'object', properties: partsOf(body) } }
  }
  return Object.keys(content).length > 0 ? { requestBody: { required: requests.every(({ body }) => body !== null), content } } : {}
}

/** One call begins with `{{baseUrl}}`, which is `https://ledger.acme.test/api`, and the next one has the same written out: both have the same address. */
function withOneBase(requests: readonly ExampleRequest[]): readonly ExampleRequest[] {
  const bases = [...new Set(requests.flatMap(({ server }) => (server !== null && /^https?:\/\/[^/]+\/./.test(server) ? [server] : [])))].sort((a, b) => b.length - a.length)
  if (bases.length === 0) return requests
  return requests.map((one) => {
    const whole = `${one.server ?? ''}${one.path}`
    const base = bases.find((other) => whole.startsWith(`${other}/`))
    return base === undefined || base === one.server ? one : { ...one, server: base, path: whole.slice(base.length) }
  })
}

/** Several examples of the same call become one operation: `POST /refunds` with an amount, and without one. */
export function apiOfRequests(title: string, given: readonly ExampleRequest[]): Fields {
  const requests = withOneBase(given)
  const same = new Map<string, ExampleRequest[]>()
  for (const one of requests) {
    // `/invoices/{id}` and `/invoices/{invoiceId}` are the same route, and the first name counts
    const key = `${one.method} ${one.path.replace(/\{[^{}]*\}/g, '{}')}`
    const before = same.get(key)
    if (!before) { same.set(key, [one]); continue }
    const values = Object.values(one.inPath)
    before.push({ ...one, path: before[0]!.path, inPath: Object.fromEntries(Object.keys(before[0]!.inPath).map((name, index) => [name, values[index] ?? null])) })
  }
  // one that is only a variable is no address
  const addressOf = ({ server }: ExampleRequest): string | null => (server === null || server.includes('{{') || server.includes(HIDDEN) ? null : server)
  const servers = [...new Set(requests.flatMap((one) => addressOf(one) ?? []))]
  const paths: Record<string, Fields> = Object.create(null) as Record<string, Fields>
  for (const all of same.values()) {
    const [first] = all as [ExampleRequest]
    const answers = all.flatMap((one) => one.answers)
    const accepts = plainType(headerOf(first.headers, 'accept'))
    const words = all.find((one) => one.description !== undefined)?.description
    const operation: Fields = {
      ...(first.title === undefined ? {} : { summary: first.title }),
      ...(words === undefined ? {} : { description: words }),
      ...(first.group === undefined ? {} : { tags: [first.group] }),
      ...(addressOf(first) !== null && addressOf(first) !== servers[0] ? { servers: [{ url: addressOf(first) }] } : {}),
      parameters: parametersOf(all),
      ...bodyOf(all),
      responses: { 200: { description: '', ...(answers.length > 0 ? { content: { [isJsonType(accepts) ? accepts : 'application/json']: { schema: schemaOf(answers) } } } : {}) } },
    }
    ;(paths[first.path] ??= {})[first.method.toLowerCase()] = operation
  }
  return { openapi: '3.0.3', info: { title }, servers: servers.slice(0, 1).map((url) => ({ url })), paths: { ...paths } }
}

// --- Addresses ------------------------------------------------------------------------------------------------------------------------------

/** `{{customer}}`, `<customer>`, `:customer`, `{customer}`: a part of an address that somebody fills in. A command line has its variables in the first form (`shell.ts`). */
const VARIABLE = /\{\{\s*(?!\s)([^{}]*[^{}\s])\s*\}\}|<([^<>/]+)>|\{([^{}]+)\}/g
const wholeVariable = (text: string): string | null => {
  const colon = /^:([A-Za-z_][\w-]*)$/.exec(text)
  if (colon) return colon[1]!
  const [match] = text.matchAll(VARIABLE)
  return match && match[0] === text ? match.slice(1).find((one) => one !== undefined)! : null
}
/** A value that is only a variable says nothing about itself. */
export const valueOrVariable = (text: string): string | null => (wholeVariable(text) === null ? text : null)

export interface Address {
  /** `https://ledger.acme.test`, or `{{baseUrl}}` when its beginning is a variable. */
  server: string
  path: string
  query: string
  /** A name and a password stood in front of the host. They are gone. */
  hadUser: boolean
}

/** Takes an address apart that can have variables in it, which no parser of addresses takes. */
export function addressOf(text: string): Address | 'no_address' | 'other_address' {
  const { scheme, authority = '', path = '', query = '' } = /^(?:(?<scheme>[a-z][a-z0-9+.-]*):\/\/)?(?<authority>[^/?#]*)(?<path>[^?#]*)(?:\?(?<query>[^#]*))?/is.exec(text.trim())!.groups as Record<string, string | undefined>
  if (scheme !== undefined && !/^https?$/i.test(scheme)) return 'other_address'
  const at = authority.lastIndexOf('@')
  const host = authority.slice(at + 1)
  if (host === '' || /\s/.test(host)) return 'no_address'
  const isVariable = scheme === undefined && /^\{\{[^{}]*\}\}$/.test(host)
  const written = host.split(/(\{\{[^{}]*\}\})/).map((part, index) => (index % 2 === 0 ? part.toLowerCase() : part)).join('')
  return { server: isVariable ? host : `${(scheme ?? 'http').toLowerCase()}://${holdsSecret(host) || host.includes(HIDDEN) ? HIDDEN : written}`, path, query, hadUser: at !== -1 }
}

/** What stands in an address, readable again. What cannot be read stays as it is. */
export function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}
export const partsIn = (path: string): string[] => path.replace(/^\//, '').split('/').map((part) => (part.includes('%') ? decoded(part) : part))
export const pairsIn = (text: string): Pair[] => text.split('&').filter((one) => one !== '').map((one) => {
  const at = one.indexOf('=')
  const read = (part: string) => decoded(part.replaceAll('+', ' '))
  return at === -1 ? [read(one), ''] : [read(one.slice(0, at)), valueOrVariable(read(one.slice(at + 1)))]
})

/** `/v2/`, `/2024-01/`: they stand in every address and name no thing. */
const NO_THING = /^(?:v\d+(?:[._]\d+)*(?:alpha|beta)?\d*|\d{4}-\d{2}(?:-\d{2})?)$/i
const looksLikeOne = (part: string, isLater: boolean): boolean =>
  !NO_THING.test(part) && (/^\d+$/.test(part) ? isLater : /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(part) || part.includes('@') || holdsSecret(part) || (isLater && /\d/.test(part) && /^[\w.~-]+$/.test(part) && !/^[a-z]+\d$/i.test(part)))

const nameFor = (before: string | undefined, wanted: string | null): string => {
  const words = wordsOf(wanted ?? singular(before ?? ''))
  const name = words.map((word, index) => (index === 0 ? word : word[0]!.toUpperCase() + word.slice(1))).join('')
  if (wanted !== null) return name === '' ? 'id' : name
  return name === '' ? 'id' : `${name}Id`
}

/** `/invoices/inv-1001/refund` becomes `/invoices/{invoiceId}/refund`: a part that looks like the number of one thing gets a name. */
export function pathOf(parts: readonly string[], known: Readonly<Record<string, string | null>> = {}): Pick<ExampleRequest, 'path' | 'inPath'> {
  const inPath: Record<string, string | null> = {}
  // where to go on counting, so that a path of a hundred thousand same parts does not begin at 1 for each
  const last = new Map<string, number>()
  const free = (name: string): string => { for (let number = (last.get(name) ?? 0) + 1; ; number++) { const one = number === 1 ? name : `${name}${number}`; if (!Object.hasOwn(inPath, one)) { last.set(name, number); return one } } }
  let before: string | undefined
  const path = parts.map((part, index) => {
    const variable = wholeVariable(part)
    if (variable !== null || part === HIDDEN || looksLikeOne(part, index > 0)) {
      const name = free(nameFor(before, variable))
      inPath[name] = variable === null ? part : (known[variable] ?? null)
      return `{${name}}`
    }
    before = part
    return part.replace(VARIABLE, (...found: unknown[]) => {
      const wanted = (found.slice(1, 4) as (string | undefined)[]).find((one) => one !== undefined)!
      const name = free(nameFor(undefined, wanted))
      inPath[name] = known[wanted] ?? null
      return `{${name}}`
    })
  }).join('/')
  return { path: `/${path}`, inPath }
}
