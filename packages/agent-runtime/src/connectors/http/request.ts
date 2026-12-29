/**
 * The request of one call: the address of the connection, the operation of the package, and the input in the places that the operation
 * names. A value of the input can become a part of the path, a value behind "?" or a value of the body, and nothing else. (docs/agents/http.md)
 *
 * A file that the package sends is first a mark in the text, which nobody can guess, and becomes its bytes while the request leaves.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { type BesideInput, type FieldOfFile, fillFromInput } from '@nexgile/agent-spec/expr'
import { sentAs } from '@nexgile/agent-spec/places'
import { answerOf, formPartOf, HttpActionCallSchema, HttpReadCallSchema, KeyPlaceSchema, pathFields, placeInPath } from '@nexgile/agent-spec/schema'
import { emptyElements, fillTemplate, readTemplate, type TemplateElement, XmlValueError } from '@nexgile/agent-spec/xml'
import { isHeaderValue, type Json, type JsonObject, type SentFile, type ToolCall } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { type BodyPiece, FileBody, inQuotes } from './file-body.ts'
import { envelopeOf, soapHeaders, type SoapMessage, withAddressing, XML_HEAD } from './soap.ts'

const WriteOperationSchema = z.strictObject({ ...HttpActionCallSchema.shape, key_sent_as: KeyPlaceSchema.optional() })
export type Operation = z.infer<typeof HttpReadCallSchema> | z.infer<typeof WriteOperationSchema>

export function operationOf(way: 'read' | 'write', operation: JsonObject): Operation {
  const result = (way === 'read' ? HttpReadCallSchema : WriteOperationSchema).safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no ${way} over HTTP: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

export interface HttpRequest {
  method: string
  url: string
  headers: Headers
  /** `FileBody` or bytes, when a file is in it. */
  body: string | Uint8Array | FileBody | null
  /** What the body was made of, for a sign-in that writes into the header of the message. */
  soap?: SoapMessage
  /** For a text that was made anew from `soap`: puts the files into it. */
  withFiles?(text: string): string | FileBody
}

type Bad = (message: string, code?: string) => CallFailure

/** Gives a file by its number. */
export interface FilesForRequest {
  /** What is in it leaves with this request. */
  opened(id: string): SentFile
  /** Only what is known about it leaves: its name, its kind, its size or its digest. */
  named(id: string): Omit<SentFile, 'read'>
  /** An address where the system gets it. */
  linked(id: string): string
}

/** Without the sign-in, which is only known right before the call. */
export function requestOf(way: 'read' | 'write', operation: Operation, { input, key, expectVersion, files, person }: Pick<ToolCall, 'input' | 'key' | 'expectVersion' | 'files' | 'person'>, base: string, given?: FilesForRequest): HttpRequest {
  // nothing has left. A system that was only to be read is as unchanged as after a no
  const bad = (message: string, code = 'bad_input') => new CallFailure(way === 'read' ? 'refused' : 'not_sent', code, message)
  const file = (id: string): SentFile => {
    const found = files?.get(id)
    if (!found) throw bad('The file that the input names is not here, or it may not leave.')
    return found
  }
  const linked = (id: string): string => {
    const { link } = file(id)
    if (link === undefined) throw bad('Nobody has made a link to this file.', 'no_links')
    return link
  }
  const from: FilesForRequest = given ?? { opened: file, named: file, linked }
  const type = Object.entries(operation.headers ?? {}).find(([name]) => /^content-type$/i.test(name))?.[1]
  const marks = new Marks(operation, input, operation.as === undefined && operation.xml === undefined && operation.soap === undefined && sentAs(type) === 'form')
  const fieldOfFile: FieldOfFile = (id, name) => {
    if (name === 'base64') return marks.of(from.opened(id), 'text')
    if (name === 'link') return from.linked(id)
    const { name: called, mediaType, size, digest } = from.named(id)
    return { name: called, type: mediaType, size, sha256: digest }[name]
  }
  const filled = (what: string, value: Json): Json => {
    const result = fillFromInput(value, input, { fieldOfFile, person })
    if (result.ok) return result.value
    throw bad(`${what} cannot be made from this input: ${result.path.length > 0 ? `"${result.path.join('.')}": ` : ''}${result.message}`)
  }

  const inPath = pathFields(operation.path)
  const others = (): JsonObject => Object.fromEntries(Object.entries(input).filter(([name]) => !inPath.includes(name)))
  // where one of the two is written, it is the whole truth
  const isXml = operation.xml !== undefined || operation.soap !== undefined
  const isWritten = operation.query !== undefined || operation.body !== undefined || isXml
  const query = operation.query !== undefined ? (filled('What stands behind "?"', operation.query) as JsonObject) : way === 'read' && !isWritten ? others() : {}
  let body = operation.as !== undefined ? null : operation.body !== undefined ? filled('What is sent', operation.body) : way === 'write' && !isWritten ? others() : null
  // an action without anything to say sends nothing: some systems refuse an empty object
  if (operation.body === undefined && body !== null && Object.keys(body).length === 0) body = null

  const headers = new Headers({ accept: acceptOf(operation), 'user-agent': 'Nexgile-Agents', ...(operation.answer?.kind === 'file' && { 'accept-encoding': 'identity' }) })
  for (const [name, value] of Object.entries(operation.headers ?? {})) headers.set(name, value)
  const place = 'key_sent_as' in operation ? operation.key_sent_as : undefined
  const field = key !== null && typeof place === 'object' && 'field' in place ? { name: place.field, value: key } : undefined
  if (key !== null && place !== undefined && place !== 'none') {
    if ('header' in place) {
      if (!isHeaderValue(key)) throw new TypeError('The key has a sign in it that no header can hold.')
      headers.set(place.header, key)
    } else if (!isXml && operation.as === undefined) {
      if (body !== null && (typeof body !== 'object' || Array.isArray(body))) throw bad(`The key belongs into the field "${place.field}", and what the package sends has no fields.`, 'bad_operation')
      body = { ...body, [place.field]: key }
    }
  }
  if (expectVersion !== null) headers.set('if-match', expectVersion)

  const search = searchOf(query, (name, what) => bad(`"${name}" cannot stand behind "?", because it is ${what}.`))
  const url = `${base.replace(/\/+$/, '')}${pathOf(operation.path, input, fieldOfFile, bad)}${search === '' ? '' : `?${search}`}`
  if (marks.areIn(url)) throw bad('A whole file has no place in an address.')
  const request = { method: operation.method, url: checked(url, base), headers }
  if (operation.as === 'file') {
    const id = filled('What is sent', operation.body!)
    if (typeof id !== 'string') throw bad('What is sent is one file, and this input gives none.')
    const one = from.opened(id)
    if (!headers.has('content-type')) headers.set('content-type', one.mediaType)
    return { ...request, body: new FileBody([{ file: one, as: 'bytes' }]) }
  }
  if (operation.as === 'multipart') {
    const { text, boundary } = partsOf(operation.body as JsonObject, field, { filled, opened: (id) => from.opened(id), marks, bad })
    headers.set('content-type', `multipart/form-data; boundary=${boundary}`)
    return { ...request, body: marks.replaced(text) }
  }
  if (!isXml) return { ...request, body: body === null ? null : marks.replaced(written(body, headers, bad)) }

  const { xml, soap } = operation
  if (soap === undefined) {
    if (!headers.has('content-type')) headers.set('content-type', 'application/xml; charset=utf-8')
    const [text] = xmlOf([elementsOf(xml!)], input, field, { fieldOfFile, person }, bad)
    if (text === '') throw bad('What is sent cannot be made from this input: its only element has no value.')
    return { ...request, body: marks.replaced(XML_HEAD + text) }
  }
  for (const [name, value] of Object.entries(soapHeaders(soap))) headers.set(name, value)
  const ofHeader = withAddressing(elementsOf(soap.header ?? ''), { to: request.url, keyIn: field?.name })
  const [header = '', inside = ''] = xmlOf([ofHeader, elementsOf(soap.body)], input, field, { fieldOfFile, person }, bad)
  const message: SoapMessage = { version: soap.version, header, body: inside }
  const withFiles = (text: string) => marks.replaced(text)
  return { ...request, body: withFiles(envelopeOf(message)), soap: message, withFiles }
}

/** Where a file stands in a text that is still made. The sign of a mark comes from the numbers of the files, so no text of anybody holds one. */
class Marks {
  private readonly pieces = new Map<string, Exclude<BodyPiece, string>>()
  readonly sign: string

  constructor(operation: Operation, input: JsonObject, private readonly isForm: boolean) {
    // the same call sends the same bytes
    this.sign = createHash('sha256').update(JSON.stringify([operation, input])).digest('hex').slice(0, 40)
  }

  /** `text`: all of it as Base64. */
  of(file: SentFile, as: 'bytes' | 'text'): string {
    const mark = `nexgile-file-${this.sign}-${this.pieces.size}.`
    this.pieces.set(mark, { file, as: as === 'bytes' ? 'bytes' : this.isForm ? 'escaped' : 'base64' })
    return mark
  }

  areIn(text: string): boolean {
    return this.pieces.size > 0 && text.includes(this.sign)
  }

  replaced(text: string): string | FileBody {
    if (this.pieces.size === 0) return text
    return new FileBody(text.split(new RegExp(String.raw`(nexgile-file-${this.sign}-\d+\.)`)).flatMap((piece) => (piece === '' ? [] : [this.pieces.get(piece) ?? piece])))
  }
}

interface Making {
  filled(what: string, value: Json): Json
  opened(id: string): SentFile
  marks: Marks
  bad: Bad
}

/** A form with parts, as RFC 7578 and the pages of a browser write it. What has no value is left out. */
function partsOf(body: JsonObject, key: { name: string; value: string } | undefined, { filled, opened, marks, bad }: Making): { text: string; boundary: string } {
  const boundary = `nexgile-${marks.sign}`
  let text = ''
  const add = (name: string, value: string, more = '') => (text += `--${boundary}\r\nContent-Disposition: form-data; name="${inQuotes(name)}"${more}\r\n\r\n${value}\r\n`)
  for (const [name, written] of Object.entries(body)) {
    const part = formPartOf(written)
    if (part === null) throw new TypeError(`The part "${name}" of the operation is nothing that can be sent.`)
    const { value } = filled(`The part "${name}"`, { value: 'file' in part ? part.file.file : 'json' in part ? part.json : written }) as { value?: Json }
    if (value === undefined || value === null) continue
    if ('json' in part) add(name, JSON.stringify(value), '\r\nContent-Type: application/json')
    else for (const one of Array.isArray(value) ? value : [value]) {
      if (one === null) continue
      if (typeof one === 'object') throw bad(`"${name}" cannot stand in a part, because it is ${Array.isArray(one) ? 'a list of lists' : 'an object'}.`)
      if (!('file' in part)) {
        add(name, String(one))
        continue
      }
      const file = opened(String(one))
      const { called } = part.file.name === undefined ? {} : (filled(`The name of the file in "${name}"`, { called: part.file.name }) as { called?: Json })
      add(name, marks.of(file, 'bytes'), `; filename="${inQuotes(called === undefined || called === null || called === '' ? file.name : String(called))}"\r\nContent-Type: ${part.file.type ?? file.mediaType}`)
    }
  }
  if (key) add(key.name, key.value)
  if (text === '') throw bad('What is sent cannot be made from this input: no part has a value.')
  return { text: `${text}--${boundary}--\r\n`, boundary }
}

function elementsOf(text: string): TemplateElement[] {
  if (text === '') return []
  const read = readTemplate(text)
  if (!read.ok) throw new TypeError(`The operation has no XML that can be sent: ${read.problem.message}`)
  return read.elements
}

/** The elements of a package with the values of the input in them. Our key stands once in all of them together. */
function xmlOf(templates: readonly TemplateElement[][], input: JsonObject, key: { name: string; value: string } | undefined, beside: BesideInput, bad: Bad): string[] {
  const places = key === undefined ? [] : templates.map((elements) => emptyElements(elements, key.name).length)
  if (key !== undefined && places.reduce((all, one) => all + one, 0) !== 1) throw bad(`The key belongs into the one empty element "${key.name}", and what the package sends has ${places.every((one) => one === 0) ? 'none' : 'more than one'}.`, 'bad_operation')
  try {
    return templates.map((elements, index) => fillTemplate(elements, input, { ...beside, ...(key !== undefined && places[index] === 1 && { key }) }))
  } catch (error) {
    if (error instanceof XmlValueError) throw bad(`What is sent cannot be made from this input: ${error.message}`)
    throw error
  }
}

/** Some systems answer in another form when nobody says which one is wanted. */
function acceptOf(operation: Operation): string {
  const { soap, xml } = operation
  if (soap !== undefined) return soap.version === '1.1' ? 'text/xml, multipart/related' : 'application/soap+xml, multipart/related'
  switch (answerOf({ ...(xml !== undefined && { xml }), ...(operation.answer && { answer: operation.answer }) }).kind) {
    case 'json': return 'application/json'
    case 'xml': return 'application/xml, text/xml'
    case 'text': return 'text/plain, */*;q=0.5'
    case 'csv': return 'text/csv, text/plain;q=0.9, */*;q=0.5'
    case 'file': return '*/*'
  }
}

type Written = Pick<ToolCall, 'operation' | 'input' | 'person'>

/** Both go to the same address: only then the `ETag` of the read says something in the `If-Match` of the write. */
export function isSameAddress(read: Written, write: Written): boolean {
  const addressOf = (way: 'read' | 'write', { operation, input, person }: Written) => requestOf(way, operationOf(way, operation), { input, person, key: null, expectVersion: null }, NOWHERE, anyFile(() => {})).url
  try {
    return addressOf('read', read) === addressOf('write', write)
  } catch (error) {
    // one that cannot be made is told by the call itself
    if (error instanceof CallFailure) return false
    throw error
  }
}

const NOWHERE = 'https://system.invalid'
/** For who only asks which files a request has. Each number stands for itself, so two requests with the same file are the same. */
const anyFile = (see: (what: 'opened' | 'named' | 'linked', id: string) => void): FilesForRequest => {
  const one = (what: 'opened' | 'named') => (id: string): SentFile => {
    see(what, id)
    return { id, name: id, mediaType: 'application/octet-stream', size: 0, digest: '0'.repeat(64), read: async function* () {} }
  }
  return { opened: one('opened'), named: one('named'), linked: (id) => (see('linked', id), id) }
}

/** The files of a call: those whose bytes leave, those of them that the system fetches by itself, and those of which only something is said. */
export function filesOfCall(way: 'read' | 'write', { operation, input, person }: Written): { opened: string[]; linked: string[]; named: string[] } {
  const found = { opened: new Set<string>(), linked: new Set<string>(), named: new Set<string>() }
  try {
    requestOf(way, operationOf(way, operation), { input, person, key: null, expectVersion: null }, NOWHERE, anyFile((what, id) => void found[what].add(id)))
  } catch (error) {
    // one that cannot be made is told by the call itself
    if (!(error instanceof CallFailure)) throw error
  }
  const opened = new Set([...found.opened, ...found.linked])
  return { opened: [...opened], linked: [...found.linked], named: [...found.named].filter((id) => !opened.has(id)) }
}

function pathOf(path: string, input: JsonObject, fieldOfFile: FieldOfFile, bad: Bad): string {
  const made = path.replace(/\{([^{}]*)\}/g, (_, name: string) => {
    const { field, of } = placeInPath(name)
    const own = Object.hasOwn(input, field) ? input[field] : undefined
    const value = of === null || typeof own !== 'string' ? own : fieldOfFile(own, of as Parameters<FieldOfFile>[1])
    if (value === undefined || value === null || value === '') throw bad(`"${name}" is empty, and it is a part of the address. Without it the call would mean something else.`)
    if (typeof value === 'object') throw bad(`"${name}" is a list or an object, and it is a part of the address.`)
    const text = String(value)
    // "%2F" keeps a slash inside its part. Some servers decode it all the same before they look at the way, and then ".." would climb
    if (text.split(/[/\\]/).some((part) => /^\.{1,2}$/.test(part))) throw bad(`"${name}" has "." or ".." as a part, and it stands in the address.`)
    if (!text.isWellFormed()) throw bad(`"${name}" holds half of a sign, and it stands in the address.`)
    return encodeURIComponent(text)
  })
  if (made.split('/').some((part) => /^(\.|%2e){1,2}$/i.test(part))) throw bad('This input makes "." or ".." a part of the address.')
  return made
}

function searchOf(query: JsonObject, bad: (name: string, what: string) => CallFailure): string {
  const search = new URLSearchParams()
  for (const [name, value] of Object.entries(query)) {
    // a list is the same name several times, as OpenAPI means it when it says nothing else
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === null) continue
      if (typeof item === 'object') throw bad(name, Array.isArray(value) ? 'a list of lists or objects' : 'an object')
      search.append(name, String(item))
    }
  }
  return search.toString()
}

function written(body: Json, headers: Headers, bad: Bad): string {
  if (!headers.has('content-type')) headers.set('content-type', 'application/json')
  // the check of a package asks the same function, so it knows what can be sent (docs/agents/http.md)
  const as = sentAs(headers.get('content-type'))
  if (as === 'json') return JSON.stringify(body)
  if (as === 'form' && typeof body === 'object' && body !== null && !Array.isArray(body)) return searchOf(body, (name, what) => bad(`"${name}" cannot stand in a form, because it is ${what}.`))
  if (typeof body === 'string') return body
  throw bad(`The package sends "${headers.get('content-type')!.split(';')[0]!.trim()}", and the program can write only JSON, a form or a text.`, 'bad_operation')
}

/** The last look before a request leaves: it goes to the system of the settings and nowhere else, whatever was put into it. */
export function checked(url: string, base: string): string {
  const [made, own] = [new URL(url), new URL(base)]
  const before = own.pathname.replace(/\/+$/, '')
  if (made.origin !== own.origin || made.username !== '' || made.password !== '' || made.hash !== '' || !made.pathname.startsWith(`${before}/`)) throw new TypeError('The request would leave the address of the connection.')
  return made.href
}
