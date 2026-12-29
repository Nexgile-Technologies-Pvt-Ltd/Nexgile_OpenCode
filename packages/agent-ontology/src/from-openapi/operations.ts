/** The operations of an OpenAPI file, so that a person can choose, and how one is called: its path, its inputs and its answer. */
import { fieldNameProblem, HeaderNameSchema, PACKAGE_LIMITS, PathSchema, type DataSchema, type ObjectData } from '@nexgile/agent-spec/schema'
import { secretPlaces } from '@nexgile/agent-spec/secrets'
import { asXml } from '@nexgile/agent-spec/xml'
import { speaksToModel } from '../orders.ts'
import { field, fieldsOf, listOf, partOf, sayMissing, textOf, type ApiFile, type Fields, type Value } from './file.ts'
import { fileField, heldBy, isFile, isKindOfFile, kindsOf, sentIn, USUAL_MOST, type Sent } from './files.ts'
import { flatSchema, shapeOf, type Files, type Note, type Shape, type Use } from './shapes.ts'
import { holdsSecret, isSecretName } from './keep-out.ts'
import { IDEMPOTENT } from './signs.ts'
import { soapBody } from './soap-body.ts'
import type { SoapOperation } from './wsdl.ts'
import type { XmlTypes } from './xsd.ts'
import { cleanLine, cleanText, inputName, singular, titleOf, wordsOf } from './words.ts'

const METHODS = ['get', 'head', 'post', 'put', 'patch', 'delete', 'options', 'trace'] as const

/** One operation of the file, for a list in which a person chooses. */
export interface Operation {
  /** Its name in the drafts and in the choice: `POST /refunds`. */
  place: string
  method: string
  path: string
  title: string
  /** The first tag, or the first word of the path. */
  group: string
  /** `GET` and `HEAD` read. Everything else is an action, also when its name sounds harmless. `OPTIONS` and `TRACE` are neither. */
  becomes: 'read' | 'action' | null
  /** The file says that it goes away. */
  deprecated: boolean
}

export interface ApiOperation extends Operation {
  /** `operationId`, as it stands in the file. */
  name: string | null
  raw: Fields
  /** Parameters of the path and of the operation. The operation's own come first and count. */
  parameters: Value[]
  /** Of a WSDL file: how it is called. */
  soap?: SoapOperation
}

/** `/refunds/{refundId}/cancel` becomes `/refunds/{}/cancel`: the same route, whatever its parameters are called. */
export const routeOf = (path: string): string => path.replace(/\{[^{}]*\}/g, '{}')
const isParameter = (part: string): boolean => part.includes('{')
export const partsOf = (path: string): string[] => path.split('/').filter((part) => part !== '')
/** Words that stand in front of the things of a service: `/api/v2/invoices`. */
const IN_FRONT = /^(?:api|apis|rest|v\d+(?:[._]\d+)*(?:alpha|beta)?\d*|latest|public)$/i

function nameFrom(method: string, path: string): string {
  const parts = partsOf(path).filter((part) => !IN_FRONT.test(part))
  const words = parts.filter((part) => !isParameter(part))
  const thing = words.at(-1) ?? 'service'
  const onOne = parts.length > 0 && isParameter(parts.at(-1)!)
  if (method === 'GET' || method === 'HEAD') return onOne ? `get ${singular(thing)}` : `list ${thing}`
  if (method === 'DELETE') return `delete ${onOne ? singular(thing) : thing}`
  if (method === 'PUT' || method === 'PATCH') return `change ${onOne ? singular(thing) : thing}`
  // `/orders/{id}/cancel`: the last word says what is done to the thing in front of it.
  if (parts.length > 2 && isParameter(parts.at(-2)!) && singular(thing) === thing) return `${thing} ${singular(words.at(-2) ?? '')}`
  return onOne ? `change ${singular(thing)}` : `create ${singular(thing)}`
}

export interface OperationList {
  operations: ApiOperation[]
  /** Paths whose description is not in this file. */
  missing: { path: string; text: string }[]
}

/** All operations in the order of the file. */
export function operationsOf({ root, soap: called }: ApiFile): OperationList {
  const operations: ApiOperation[] = []
  const missing: OperationList['missing'] = []
  for (const [path, value] of Object.entries(fieldsOf(field(root, 'paths')) ?? {})) {
    if (!path.startsWith('/')) continue
    const item = partOf(root, value)
    if (!item.ok) { missing.push({ path, text: item.missing ? sayMissing(item.missing) : 'The file says nothing about this path.' }); continue }
    for (const key of METHODS) {
      const raw = fieldsOf(field(item.part, key))
      if (!raw) continue
      const method = key.toUpperCase()
      const name = textOf(field(raw, 'operationId'))
      const own = nameFrom(method, path)
      const soap = called?.operations.get(path)
      const summary = cleanLine(field(raw, 'summary'), PACKAGE_LIMITS.title)
      operations.push({
        place: `${method} ${path}`,
        method,
        path,
        name,
        // Some files write a name there, `RefundPayment`, and not words.
        title: summary !== undefined && !speaksToModel(summary) ? (/^\w+$/.test(summary) && wordsOf(summary).length > 1 ? titleOf(summary) : summary) : titleOf(name !== null && wordsOf(name).length > 0 ? name : own),
        group: cleanLine(listOf(field(raw, 'tags')).find((tag) => typeof tag === 'string'), 100) ?? partsOf(path).find((part) => !isParameter(part) && !IN_FRONT.test(part)) ?? '/',
        becomes: soap ? (soap.isRead ? 'read' : 'action') : method === 'GET' || method === 'HEAD' ? 'read' : method === 'OPTIONS' || method === 'TRACE' ? null : 'action',
        deprecated: field(raw, 'deprecated') === true,
        raw,
        parameters: [...listOf(field(raw, 'parameters')), ...listOf(field(item.part, 'parameters'))],
        ...(soap ? { soap } : {}),
      })
    }
  }
  return { operations, missing }
}

/** A name for an operation that has none in the file: `cancel order`. */
export const ownNameOf = (operation: ApiOperation): string => (operation.name !== null && wordsOf(operation.name).length > 0 ? operation.name : nameFrom(operation.method, operation.path))

/** What is known about a call beside its shape. The draft turns each into a sentence. */
export type CallNote =
  | { code: 'parameter_missing'; text: string }
  /** It cannot be sent in an address in the way that the file wants. */
  | { code: 'not_in_address'; names: string[]; needed: boolean }
  | { code: 'header'; names: string[]; needed: boolean }
  | { code: 'cookie'; names: string[] }
  | { code: 'body_unknown'; needed: boolean }
  | { code: 'body_ignored' }
  | { code: 'too_many_inputs'; names: string[] }
  | { code: 'answer_unknown' }
  | { code: 'answer_is_no_group' }
  | { code: 'later' }
  | { code: 'renamed'; names: string[] }
  /** The file has no description of this call, only what somebody sent. */
  | { code: 'from_example' }
  /** A read with SOAP: only its name says that it changes nothing. */
  | { code: 'read_by_name'; word: string }
  /** Elements in the header of a message. */
  | { code: 'soap_header'; names: string[] }
  /** The service knows a number for each message. */
  | { code: 'message_number'; needed: boolean }
  /** What it needs has a form that no draft can write. */
  | { code: 'not_in_xml'; names: string[]; needed: boolean }
  /** A group that need not be there, and that the draft always sends. */
  | { code: 'always_sent'; names: string[]; because?: 'file' }
  /** Files whose kinds the file does not name. */
  | { code: 'any_file'; names: string[] }
  /** A form with one file, and nothing that says how its part is called. */
  | { code: 'part_name'; name: string }
  /** Parts of a form that go as JSON, because they hold more than one value. */
  | { code: 'json_parts'; names: string[] }
  /** It answers with a file. `types`: those that the file names. */
  | { code: 'answer_is_file'; types: string[] }
  | { code: 'no_address' }

export interface HttpCall {
  method: string
  path: string
  query?: Record<string, string>
  headers?: Record<string, string>
  /** How a body with a file is sent (docs/agents/http.md#files). */
  as?: 'multipart' | 'file'
  body?: Sent | Record<string, Sent | string[] | { file: string } | { json: Sent }>
  answer?: { kind: 'file' }
  soap?: { version: '1.1' | '1.2'; action?: string; header?: string; body: string }
  is_error?: string
}

export interface ReadyCall {
  call: HttpCall
  input: ObjectData
  /** For each input, where it goes: to know which one a person meant with a name of the file. */
  from: Record<string, { in: 'path' | 'query' | 'body'; name: string }>
  output: DataSchema | null
  key: { header: string } | { field: string } | null
  calls: CallNote[]
  inputNotes: Note[]
  outputNotes: Note[]
}

export type NoCall = { code: 'bad_path' | 'body_not_json' | 'answer_not_json' | 'soap_form'; text: string }

/** Shapes are made once for each schema of the file, because many operations share them. */
export class Shapes {
  private readonly made = new Map<string, Shape>()
  private readonly flats = new WeakMap<object, ReturnType<typeof flatSchema>>()
  /** `asWritten` as in `shapeOf`. `withFiles`: a file is a field, and not left out. */
  constructor(readonly root: Fields, private readonly asWritten = false, private readonly withFiles = false) {}

  flat(schema: Value | undefined): ReturnType<typeof flatSchema> {
    const key = fieldsOf(schema)
    if (!key) return null
    let flat = this.flats.get(key)
    if (flat === undefined) this.flats.set(key, (flat = flatSchema(this.root, schema)))
    return flat
  }

  /** `isForm`: each field on top is a part of a form, which can be a file. */
  of(schema: Value | undefined, use: Use, anyNameOnTop = false, isForm = false): Shape {
    const files: Files = !this.withFiles ? null : isForm ? 'parts' : 'json'
    const ref = fieldsOf(schema) && Object.keys(schema as Fields).length === 1 ? textOf(field(schema, '$ref')) : null
    if (ref === null) return shapeOf(this.root, schema, use, { anyNameOnTop, asWritten: this.asWritten, files })
    const key = `${use} ${anyNameOnTop} ${files} ${ref}`
    let shape = this.made.get(key)
    if (!shape) this.made.set(key, (shape = shapeOf(this.root, schema, use, { anyNameOnTop, asWritten: this.asWritten, files })))
    return shape
  }
}

const JSON_TYPE = /^(?:application|text)\/(?:[\w.+-]*\+)?json$/i
/** The entry of `content` that is JSON, plain `application/json` first. `files`: those that are a file, whatever their kind is called. */
export function jsonOf(content: Value | undefined, files: readonly Media[] = []): { type: string; schema: Value | undefined } | null {
  // "*/*" that says nothing stands beside a picture in many files, and means the picture
  const isNothing = ({ type, schema }: Media) => files.length > 0 && type.includes('*') && Object.keys(fieldsOf(schema) ?? {}).length === 0
  const all = mediaIn(content).filter((media) => !files.some((one) => one.type === media.type) && !isNothing(media)).map(({ type, schema }) => ({ type, schema }))
  return all.find(({ type }) => type === 'application/json') ?? all.find(({ type }) => JSON_TYPE.test(type)) ?? all.find(({ type }) => type === '*/*' || type === 'application/*') ?? null
}
/** A way in which a body or an answer can stand there, with the kind in small letters and without what is behind ";". */
interface Media { type: string; schema: Value | undefined; raw: Fields }
const mediaIn = (content: Value | undefined): Media[] =>
  Object.entries(fieldsOf(content) ?? {}).map(([type, media]) => ({ type: type.split(';')[0]!.trim().toLowerCase(), schema: field(media, 'schema'), raw: fieldsOf(media) ?? {} }))

/** Whether this whole body, or this whole answer, is a file: the description says so, or it has a kind of which no value can be read. */
function isWholeFile({ type, schema }: Media, shapes: Shapes): boolean {
  const flat = shapes.flat(schema)?.schema ?? {}
  if (type.startsWith('multipart/')) return false
  if (heldBy(flat, '')?.as === 'bytes') return true
  const said = field(flat, 'type')
  return isKindOfFile(type) && (said === undefined || said === 'string') && ['properties', 'items', 'oneOf', 'anyOf', 'allOf'].every((name) => field(flat, name) === undefined)
}
const typesOf = (content: Value | undefined): string[] => Object.keys(fieldsOf(content) ?? {}).map((type) => cleanLine(type, 100) ?? '').slice(0, 5)
const ownType = (type: string): boolean => type !== 'application/json' && !type.includes('*')

/** Set by the connection or by the program, whatever the file says. */
export const NOT_ASKED = /^(?:accept|accept-encoding|authorization|connection|content-length|content-type|cookie|host|if-match|if-none-match|proxy-authorization|transfer-encoding|user-agent)$/i

/** The names of keys and tokens that the file describes as a sign-in. They belong to the connection. */
export function signInNames(root: Fields): Set<string> {
  const names = new Set<string>()
  for (const scheme of Object.values(fieldsOf(field(field(root, 'components'), 'securitySchemes')) ?? {})) {
    const part = partOf(root, scheme)
    const name = part.ok ? textOf(field(part.part, 'name')) : null
    if (name !== null) names.add(name.toLowerCase())
  }
  return names
}

/** How most services call the part of a form that is the file. */
const USUAL_PART = 'file'
/** What an operation takes. `type`: a header says it. `as`: a form with parts, or the bytes of one file. */
interface Body { as?: 'multipart' | 'file'; type: string | null; types: string[]; schema: Value | undefined; raw: Fields; needed: boolean; says?: string }

const isBase64 = (notes: readonly Note[], name: string): boolean => notes.some(({ code, field: at }) => code === 'base64_file' && at === name)
/** One value, or a list of single ones, which a form sends as several parts with one name. */
const isOneValue = (schema: DataSchema): boolean => (schema.type === 'array' ? schema.items.type !== 'array' && schema.items.type !== 'object' : schema.type !== 'object')
const goesAsJson = (media: Fields, name: string): boolean => JSON_TYPE.test(textOf(field(field(field(media, 'encoding'), name), 'contentType')) ?? '')
/** A file of a form with the kinds that stand beside the form: `encoding: { photo: { contentType: "image/png, image/jpeg" } }`. */
function withKinds(schema: DataSchema, encoding: Value | undefined): DataSchema {
  if (schema.type === 'array') return { ...schema, items: withKinds(schema.items, encoding) }
  return isFile(schema) && schema.types === undefined ? { ...schema, ...kindsOf((textOf(field(encoding, 'contentType')) ?? '').split(',')) } : schema
}
/** The files in it that can be of every kind, by their places. */
const filesOfAnyKind = (schema: DataSchema, at: string): string[] =>
  isFile(schema) ? (schema.types === undefined ? [at] : []) : schema.type === 'array' ? filesOfAnyKind(schema.items, at) : schema.type === 'object' ? Object.entries(schema.properties).flatMap(([name, inner]) => filesOfAnyKind(inner, `${at}.${name}`)) : []

interface Parameter { name: string; needed: boolean; schema: Value | undefined; raw: Fields }

/** The answer of an operation that went well: the first code of 200 to 299 that has JSON. */
export function answerOf(root: Fields, raw: Fields, shapes: Shapes | null = null): { json: { type: string; schema: Value | undefined } | null; file: Media[] | null; other: string[]; later: boolean } {
  const responses = fieldsOf(field(raw, 'responses')) ?? {}
  const codes = Object.keys(responses).filter((code) => /^2(?:\d\d|XX)$/i.test(code)).sort()
  if (codes.length === 0 && field(responses, 'default') !== undefined) codes.push('default')
  const other: string[] = []
  const files: Media[] = []
  let json: ReturnType<typeof jsonOf> = null
  for (const code of codes) {
    const response = partOf(root, responses[code])
    if (!response.ok) continue
    const content = field(response.part, 'content')
    const found = shapes === null ? [] : mediaIn(content).filter((media) => isWholeFile(media, shapes))
    files.push(...found)
    json ??= jsonOf(content, found)
    other.push(...typesOf(content))
  }
  return { json, file: json || files.length === 0 ? null : files, other: json ? [] : other, later: codes.length > 0 && codes.every((code) => code === '202') }
}

/** What WS-Addressing wants in each message. The program fills the number and the address when it sends one (docs/agents/xml.md). */
const addressingOf = (action: string | undefined): string => {
  const space = 'xmlns:a="http://www.w3.org/2005/08/addressing"'
  return [...(action === undefined ? [] : [`<a:Action ${space}>${asXml(action)}</a:Action>`]), `<a:MessageID ${space}/>`, `<a:To ${space}/>`].join('\n')
}
const MOST_CHARACTERS_OF_PATH = 10_000
const BAD_PATH: NoCall = { code: 'bad_path', text: 'Its path has a form that a call cannot have.' }

export class Calls {
  readonly shapes: Shapes
  private readonly signIn: ReadonlySet<string>
  /** `fromExamples`: the file shows calls and describes none. `withFiles`: a call can take a file and give one. */
  constructor(private readonly root: Fields, private readonly fromExamples = false, private readonly types: XmlTypes | null = null, private readonly withFiles = false) {
    this.shapes = new Shapes(root, false, withFiles)
    this.signIn = signInNames(root)
  }

  /** How one operation is called, or why no draft can call it. */
  of(operation: ApiOperation): ReadyCall | NoCall {
    const { raw, method, path } = operation
    if (operation.soap) return this.soap(operation, operation.soap)
    // no real path is so long, and each of its parts would be read
    if (path.length > MOST_CHARACTERS_OF_PATH || secretPlaces(path).length > 0) return BAD_PATH
    const calls: CallNote[] = []
    const inputNotes: Note[] = []
    const properties: Record<string, DataSchema> = {}
    const required: string[] = []
    const from: ReadyCall['from'] = {}
    const names = new Set<string>()
    const counted = new Map<string, number>()
    const renamed: string[] = []
    const add = (place: 'path' | 'query' | 'body', name: string, schema: DataSchema, needed: boolean): string => {
      const own = fieldNameProblem(name) === null && !names.has(name) ? name : inputName(name, names, counted)
      if (own !== name) renamed.push(name)
      names.add(own)
      properties[own] = schema
      if (needed) required.push(own)
      from[own] = { in: place, name }
      return own
    }
    const parameters = this.parameters(operation, calls)

    // The path: each name in braces is an input that has to be there and is not empty.
    const known = new Map<string, string>()
    const literal = (part: string) => part.replace(/[^!-~]|\\/gu, (letter) => encodeURIComponent(letter))
    const callPath = path.split(/(\{[^{}]*\})/).map((part) => {
      if (!/^\{[^{}]*\}$/.test(part)) return literal(part)
      const name = part.slice(1, -1).replace(/^[+#./;?&]|\*$/g, '')
      let own = known.get(name)
      if (own === undefined) {
        const described = parameters.path.find((one) => one.name === name)
        known.set(name, (own = add('path', name, this.pathInput(described, name, inputNotes), true)))
      }
      return `{${own}}`
    }).join('')
    if (!PathSchema.safeParse(callPath).success) return BAD_PATH

    const answer = answerOf(this.root, raw, this.withFiles ? this.shapes : null)
    if (operation.becomes === 'read' && method !== 'HEAD' && !answer.json && !answer.file && answer.other.length > 0) return { code: 'answer_not_json', text: `It answers with ${answer.other.join(', ')}. A draft can only read JSON${this.withFiles ? ' and files' : ''}.` }
    const body = this.body(raw, method, calls)
    if (body && 'code' in body) return body

    // What stands behind "?".
    const query: Record<string, string> = {}
    const notInAddress: Parameter[] = []
    for (const one of parameters.query) {
      const { schema, notes } = this.shapes.of(one.schema, 'input')
      const style = textOf(field(one.raw, 'style')) ?? 'form'
      const simple = schema?.type === 'array' ? schema.items.type !== 'array' && schema.items.type !== 'object' : schema !== null && schema.type !== 'object'
      if (!schema || !simple || (style !== 'form' && schema.type === 'array')) { notInAddress.push(one); continue }
      inputNotes.push(...notes.map((note) => ({ ...note, field: one.name })))
      const joined = schema.type === 'array' && field(one.raw, 'explode') === false
      const own = add('query', one.name, this.described(joined ? { type: 'string', description: 'One value, or several with a comma between them.' } : schema, one, inputNotes), one.needed)
      query[one.name] = `\${input.${own}}`
    }

    const bodyFields: Exclude<HttpCall['body'], string | undefined> = {}
    let whole: string | undefined
    if (body?.as === 'file') whole = `\${input.${add('body', 'file', { type: 'string', ...(body.says === undefined ? {} : { description: body.says }), format: 'file', ...kindsOf(body.types) }, true)}}`
    else if (body) {
      const { schema, notes } = this.shapes.of(body.schema, 'input', true, body.as === 'multipart')
      inputNotes.push(...notes)
      if (!schema) calls.push({ code: 'body_unknown', needed: body.needed })
      else if (schema.type === 'object') {
        const groups: string[] = []
        const asJson: string[] = []
        for (const [name, given] of Object.entries(schema.properties)) {
          const isNeeded = schema.required?.includes(name) ?? false
          const inner = body.as === 'multipart' ? withKinds(given, field(field(body.raw, 'encoding'), name)) : given
          const own = add('body', name, inner, isNeeded)
          const sent = sentIn(inner, `input.${own}`)
          if (typeof sent !== 'string' && !isNeeded) groups.push(name)
          bodyFields[name] = body.as !== 'multipart' ? sent : isFile(given) && !isBase64(notes, name) || (given.type === 'array' && isFile(given.items)) ? { file: `\${input.${own}}` } : isOneValue(given) && !goesAsJson(body.raw, name) ? sent : { json: sent }
          if (body.as === 'multipart' && !isOneValue(given)) asJson.push(name)
        }
        if (groups.length > 0) calls.push({ code: 'always_sent', names: groups, because: 'file' })
        if (asJson.length > 0) calls.push({ code: 'json_parts', names: asJson })
      } else {
        // a call that sends one value as a whole cannot leave it out, also when the service could do without it
        const { nullable: _, ...there } = schema
        whole = sentIn(there, `input.${add('body', 'body', there, true)}`) as string
      }
    }

    // An action says itself what goes into the address, because its other inputs are the body.
    const says = operation.becomes === 'action' ? Object.keys(query).length > 0 : Object.entries(query).some(([name, value]) => value !== `\${input.${name}}`)
    if (notInAddress.length > 0) calls.push({ code: 'not_in_address', names: notInAddress.map(({ name }) => cleanLine(name, 100) ?? '?'), needed: notInAddress.some(({ needed }) => needed) })
    const bodyRenamed = Object.entries(bodyFields).some(([name, value]) => value !== `\${input.${name}}`)
    if (renamed.length > 0) calls.push({ code: 'renamed', names: renamed.map((name) => cleanLine(name, 100) ?? '?') })

    const isNeeded = new Set(required)
    const tooMany = Object.keys(properties).filter((name) => !isNeeded.has(name)).slice(Math.max(0, PACKAGE_LIMITS.fields - required.length))
    if (tooMany.length > 0) {
      for (const own of tooMany) { delete query[from[own]!.name]; delete bodyFields[from[own]!.name]; delete properties[own]; delete from[own] }
      calls.push({ code: 'too_many_inputs', names: tooMany })
    }

    const file = answer.file && method !== 'HEAD' ? kindsOf(answer.file.map(({ type }) => type)) : null
    const anyFile = Object.entries(properties).flatMap(([name, schema]) => filesOfAnyKind(schema, name))
    if (anyFile.length > 0) calls.push({ code: 'any_file', names: anyFile })
    const key = this.key(parameters.header, body && body.as !== 'file' ? this.shapes.of(body.schema, 'input', true, body.as === 'multipart').schema : null)
    const headers = { ...this.headers(parameters.header, key, calls), ...(body && body.type !== null && ownType(body.type) ? { 'Content-Type': body.type } : {}), ...(answer.json && ownType(answer.json.type) ? { Accept: answer.json.type } : {}), ...(file !== null && file.types?.length === 1 && !file.types[0]!.includes('*') ? { Accept: file.types[0]! } : {}) }
    if (key && 'field' in key) {
      const own = Object.keys(from).find((name) => from[name]!.in === 'body' && from[name]!.name === key.field)
      if (own !== undefined) { delete properties[own]; delete from[own]; delete bodyFields[key.field]; if (required.includes(own)) required.splice(required.indexOf(own), 1) }
    }
    if (parameters.cookie.some(({ needed }) => needed)) calls.push({ code: 'cookie', names: parameters.cookie.filter(({ needed }) => needed).map(({ name }) => name) })
    if (answer.later) calls.push({ code: 'later' })
    if (this.fromExamples && Object.keys(properties).length > 0) calls.push({ code: 'from_example' })

    const { output, notes: outputNotes } = file ? this.fileOutput(answer.file!, file, calls) : this.output(operation, answer.json, calls)
    const as = body?.as !== undefined && (whole !== undefined || Object.keys(bodyFields).length > 0) ? { as: body.as } : {}
    const call: HttpCall = {
      method,
      path: callPath,
      ...(says && Object.keys(query).length > 0 ? { query } : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      ...as,
      ...(whole !== undefined ? { body: whole } : Object.keys(bodyFields).length > 0 && (bodyRenamed || says || 'as' in as) ? { body: bodyFields } : {}),
      ...(file ? { answer: { kind: 'file' } as const } : {}),
    }
    return { call, input: { type: 'object', properties, ...(required.length > 0 ? { required } : {}) }, from, output, key, calls, inputNotes, outputNotes }
  }

  /** The same for SOAP: all inputs stand in the body, and one address belongs to all operations. */
  private soap(operation: ApiOperation, soap: SoapOperation): ReadyCall | NoCall {
    if ('cannot' in soap.body) return { code: 'soap_form', text: soap.body.cannot }
    const path = soap.path.replace(/[^!-~]|\\/gu, (letter) => encodeURIComponent(letter))
    if (!PathSchema.safeParse(path).success || /[{}]/.test(path) || secretPlaces(path).length > 0) return BAD_PATH
    const body = soapBody(soap.body, this.types!, this.shapes)
    if ('cannot' in body) return { code: 'soap_form', text: body.cannot }
    const calls: CallNote[] = [...body.calls]
    if (operation.becomes === 'read') calls.push({ code: 'read_by_name', word: wordsOf(operation.name ?? '')[0] ?? '' })
    if (soap.hasNoAddress) calls.push({ code: 'no_address' })
    if (soap.headers.length > 0) calls.push({ code: 'soap_header', names: soap.headers.map((name) => cleanLine(name, 100) ?? '?') })
    if (soap.addressing !== null && operation.becomes === 'action') calls.push({ code: 'message_number', needed: soap.addressing === 'needed' })
    const action = soap.action !== null && soap.action.length <= PACKAGE_LIMITS.value && /^[!#-[\]-~]+$/.test(soap.action) && !soap.action.includes('${') ? soap.action : undefined
    const { output, notes: outputNotes } = this.output(operation, answerOf(this.root, operation.raw).json, calls)
    const call: HttpCall = {
      method: 'POST',
      path,
      ...(Object.keys(soap.query).length > 0 ? { query: soap.query } : {}),
      soap: { version: soap.version, ...(action === undefined ? {} : { action }), ...(soap.addressing === 'needed' ? { header: addressingOf(action) } : {}), body: body.text },
    }
    return { call, input: body.input, from: body.from, output, key: body.key, calls, inputNotes: body.notes, outputNotes }
  }

  private parameters({ parameters }: ApiOperation, calls: CallNote[]): Record<'path' | 'query' | 'header' | 'cookie', Parameter[]> {
    const result: Record<'path' | 'query' | 'header' | 'cookie', Parameter[]> = { path: [], query: [], header: [], cookie: [] }
    const seen = new Set<string>()
    for (const value of parameters) {
      const part = partOf(this.root, value)
      if (!part.ok) { if (part.missing) calls.push({ code: 'parameter_missing', text: sayMissing(part.missing) }); continue }
      const { part: raw } = part
      const [name, place] = [textOf(field(raw, 'name')), textOf(field(raw, 'in'))]
      if (name === null || name === '' || (place !== 'path' && place !== 'query' && place !== 'header' && place !== 'cookie')) continue
      if (place !== 'path' && this.signIn.has(name.toLowerCase())) continue
      if (seen.has(`${place} ${name}`)) continue
      seen.add(`${place} ${name}`)
      result[place].push({ name, needed: field(raw, 'required') === true, schema: field(raw, 'schema') ?? field(Object.values(fieldsOf(field(raw, 'content')) ?? {})[0], 'schema') ?? { type: 'string' }, raw })
    }
    return result
  }

  /** The words of the parameter itself say more than those of its schema. */
  private described(schema: DataSchema, { name, raw }: Pick<Parameter, 'name' | 'raw'>, notes: Note[]): DataSchema {
    const text = cleanText(field(raw, 'description'), 500)
    if (text === undefined || speaksToModel(text)) {
      if (text !== undefined) notes.push({ code: 'orders', field: name, needed: false })
      return schema
    }
    const [usual, value = ''] = /When it is not given: (.{1,60})\.$/.exec(schema.description ?? '') ?? []
    return { ...schema, description: cleanText(usual === undefined || text.includes(value) ? text : `${text.replace(/([^.!?…])$/, '$1.')} ${usual}`, 500)! }
  }

  private pathInput(parameter: Parameter | undefined, name: string, notes: Note[]): DataSchema {
    if (!parameter) return { type: 'string', minLength: 1 }
    const { schema, notes: found } = this.shapes.of(parameter.schema, 'input')
    notes.push(...found.filter(({ code }) => code === 'long_number' || code === 'several_kinds').map((note) => ({ ...note, field: name })))
    const simple: DataSchema = !schema || schema.type === 'object' || schema.type === 'array' ? { type: 'string' } : schema
    const { nullable: _nullable, ...needed } = simple as DataSchema & { nullable?: boolean }
    const filled = needed.type === 'string' && needed.enum === undefined && needed.format === undefined ? { ...needed, minLength: Math.max(1, needed.minLength ?? 1) } : needed
    return this.described(filled as DataSchema, parameter, notes)
  }

  private body(raw: Fields, method: string, calls: CallNote[]): Body | NoCall | null {
    const given = field(raw, 'requestBody')
    if (given === undefined) return null
    const part = partOf(this.root, given)
    if (!part.ok) { calls.push({ code: 'body_unknown', needed: true }); return null }
    const content = field(part.part, 'content')
    const files = this.withFiles ? mediaIn(content).filter((media) => isWholeFile(media, this.shapes)) : []
    const json = jsonOf(content, files)
    if (method === 'GET' || method === 'HEAD') { if (json) calls.push({ code: 'body_ignored' }); return null }
    const needed = field(part.part, 'required') === true
    // the form comes first where only it has a place for the file
    const form = this.withFiles && (!json || this.leavesFileOut(json.schema)) ? this.formIn(content) : null
    if (form && !form.isNamed) calls.push({ code: 'part_name', name: USUAL_PART })
    if (form) return { as: 'multipart', type: null, types: [], schema: form.schema, raw: form.raw, needed }
    if (json) return { ...json, types: [], raw: {}, needed }
    if (files.length > 0) {
      const types = files.map(({ type }) => type)
      const says = cleanText(field(part.part, 'description'), 500)
      // a service that names only "application/octet-stream" often refuses every other kind
      return { as: 'file', type: types.length === 1 && types[0] === 'application/octet-stream' ? types[0] : null, types, schema: undefined, raw: {}, needed, ...(says === undefined || speaksToModel(says) ? {} : { says }) }
    }
    const types = typesOf(content)
    if (types.length === 0) return null
    // A form without any field is no body.
    if (types.every((type) => type.includes('form')) && Object.values(fieldsOf(content)!).every((media) => { const schema = this.shapes.of(field(media, 'schema'), 'input', true); return schema.schema === null && schema.notes.every(({ code }) => code === 'no_names') })) return null
    const what = types.some((type) => type.startsWith('multipart/') || type === 'application/octet-stream') ? (this.withFiles ? 'It takes a form with parts, and the file does not name them' : 'It takes a file or a form with parts') : types.every((type) => type === 'application/x-www-form-urlencoded') ? 'It takes a form' : 'It takes something else than JSON'
    return { code: 'body_not_json', text: `${what} (${types.join(', ')}). A draft can only send JSON${this.withFiles ? ' and files' : ''}.` }
  }

  private leavesFileOut(schema: Value | undefined): boolean {
    return this.shapes.of(schema, 'input', true).notes.some(({ code }) => code === 'file' || code === 'file_in_list')
  }

  /** The form with parts, when the file names at least one of them. */
  private formIn(content: Value | undefined): (Media & { isNamed: boolean }) | null {
    const form = mediaIn(content).find(({ type }) => type === 'multipart/form-data')
    if (!form) return null
    const flat = this.shapes.flat(form.schema)?.schema ?? {}
    if (heldBy(flat, '')?.as === 'bytes') return { ...form, schema: { type: 'object', properties: { [USUAL_PART]: flat }, required: [USUAL_PART] }, isNamed: false }
    const { schema } = this.shapes.of(form.schema, 'input', true, true)
    return schema?.type === 'object' && Object.keys(schema.properties).length > 0 ? { ...form, isNamed: true } : null
  }

  /** An answer that is a file: the file, and what is known of it. How large it may be stands there, so that a person sees it. */
  private fileOutput(files: readonly Media[], { types }: { types?: string[] }, calls: CallNote[]): { output: ObjectData; notes: Note[] } {
    calls.push({ code: 'answer_is_file', types: types ?? [] })
    const file = fileField(this.shapes.flat(files[0]!.schema)?.schema ?? {}, {}, false)
    return { output: { type: 'object', properties: { file: { type: 'string', format: 'file', ...(types ? { types } : {}), max_bytes: file.max_bytes ?? USUAL_MOST }, name: { type: 'string' }, sha256: { type: 'string' } }, required: ['file'] }, notes: [] }
  }

  private key(headers: Parameter[], body: DataSchema | null): ReadyCall['key'] {
    const header = headers.find(({ name, raw }) => (IDEMPOTENT.test(name) || IDEMPOTENT.test(textOf(field(raw, 'description')) ?? '')) && HeaderNameSchema.safeParse(name).success)
    if (header) return { header: header.name }
    const inBody = body?.type === 'object' ? Object.entries(body.properties).find(([name, schema]) => schema.type === 'string' && schema.enum === undefined && schema.format === undefined && (IDEMPOTENT.test(name) || IDEMPOTENT.test(schema.description ?? ''))) : undefined
    return inBody ? { field: inBody[0] } : null
  }

  /** Headers with one possible value are filled in. A header never takes a value from an input, so the others are said to the person. */
  private headers(headers: Parameter[], key: ReadyCall['key'], calls: CallNote[]): Record<string, string> {
    const fixed: Record<string, string> = {}
    const others: Parameter[] = []
    for (const one of headers) {
      if ((key && 'header' in key && key.header === one.name) || NOT_ASKED.test(one.name)) continue
      const { schema } = this.shapes.of(one.schema, 'input')
      const only = schema?.type === 'string' && schema.enum?.length === 1 ? schema.enum[0]! : one.needed ? textOf(field(one.schema, 'default')) : null
      if (only !== null && only !== undefined && cleanLine(only, 200) === only && !only.includes('${') && !isSecretName(one.name) && !holdsSecret(only) && HeaderNameSchema.safeParse(one.name).success) fixed[one.name] = only
      else others.push(one)
    }
    if (others.length > 0) {
      const needed = others.filter((one) => one.needed)
      calls.push({ code: 'header', names: (needed.length > 0 ? needed : others).map(({ name }) => cleanLine(name, 100) ?? '?'), needed: needed.length > 0 })
    }
    return fixed
  }

  private output(operation: ApiOperation, json: { schema: Value | undefined } | null, calls: CallNote[]): { output: DataSchema | null; notes: Note[] } {
    if (operation.method === 'HEAD') return { output: { type: 'object', properties: {} }, notes: [] }
    const shape = json ? this.shapes.of(json.schema, 'output') : null
    if (operation.becomes === 'read') {
      if (!shape?.schema) calls.push({ code: 'answer_unknown' })
      return { output: shape?.schema ?? null, notes: shape?.notes ?? [] }
    }
    if (shape?.schema && shape.schema.type !== 'object') { calls.push({ code: 'answer_is_no_group' }); return { output: null, notes: [] } }
    return { output: shape?.schema ?? null, notes: shape?.schema ? shape.notes : [] }
  }
}
