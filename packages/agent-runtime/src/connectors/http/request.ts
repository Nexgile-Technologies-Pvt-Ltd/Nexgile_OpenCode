/**
 * The request of one call: the address of the connection, the operation of the package, and the input in the places that the operation
 * names. A value of the input can become a part of the path, a value behind "?" or a value of the body, and nothing else. (docs/agents/http.md)
 */
import { z } from 'zod'
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { sentAs } from '@nexgile/agent-spec/places'
import { answerOf, HttpActionCallSchema, HttpReadCallSchema, KeyPlaceSchema, pathFields } from '@nexgile/agent-spec/schema'
import { emptyElements, fillTemplate, readTemplate, type TemplateElement, XmlValueError } from '@nexgile/agent-spec/xml'
import { isHeaderValue, type Json, type JsonObject, type ToolCall } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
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
  /** Bytes, when a file is in it. */
  body: string | Uint8Array | null
  /** What the body was made of, for a sign-in that writes into the header of the message. */
  soap?: SoapMessage
}

type Bad = (message: string, code?: string) => CallFailure

/** Without the sign-in, which is only known right before the call. */
export function requestOf(way: 'read' | 'write', operation: Operation, { input, key, expectVersion }: Pick<ToolCall, 'input' | 'key' | 'expectVersion'>, base: string): HttpRequest {
  // nothing has left. A system that was only to be read is as unchanged as after a no
  const bad = (message: string, code = 'bad_input') => new CallFailure(way === 'read' ? 'refused' : 'not_sent', code, message)
  const filled = (what: string, value: Json): Json => {
    const result = fillFromInput(value, input)
    if (result.ok) return result.value
    throw bad(`${what} cannot be made from this input: ${result.path.length > 0 ? `"${result.path.join('.')}": ` : ''}${result.message}`)
  }

  const inPath = pathFields(operation.path)
  const others = (): JsonObject => Object.fromEntries(Object.entries(input).filter(([name]) => !inPath.includes(name)))
  // where one of the two is written, it is the whole truth
  const isXml = operation.xml !== undefined || operation.soap !== undefined
  const isWritten = operation.query !== undefined || operation.body !== undefined || isXml
  const query = operation.query !== undefined ? (filled('What stands behind "?"', operation.query) as JsonObject) : way === 'read' && !isWritten ? others() : {}
  let body = operation.body !== undefined ? filled('What is sent', operation.body) : way === 'write' && !isWritten ? others() : null
  // an action without anything to say sends nothing: some systems refuse an empty object
  if (operation.body === undefined && body !== null && Object.keys(body).length === 0) body = null

  const headers = new Headers({ accept: acceptOf(operation), 'user-agent': 'Nexgile-Agents' })
  for (const [name, value] of Object.entries(operation.headers ?? {})) headers.set(name, value)
  const place = 'key_sent_as' in operation ? operation.key_sent_as : undefined
  const field = key !== null && typeof place === 'object' && 'field' in place ? { name: place.field, value: key } : undefined
  if (key !== null && place !== undefined && place !== 'none') {
    if ('header' in place) {
      if (!isHeaderValue(key)) throw new TypeError('The key has a sign in it that no header can hold.')
      headers.set(place.header, key)
    } else if (!isXml) {
      if (body !== null && (typeof body !== 'object' || Array.isArray(body))) throw bad(`The key belongs into the field "${place.field}", and what the package sends has no fields.`, 'bad_operation')
      body = { ...body, [place.field]: key }
    }
  }
  if (expectVersion !== null) headers.set('if-match', expectVersion)

  const search = searchOf(query, (name, what) => bad(`"${name}" cannot stand behind "?", because it is ${what}.`))
  const url = `${base.replace(/\/+$/, '')}${pathOf(operation.path, input, bad)}${search === '' ? '' : `?${search}`}`
  const request = { method: operation.method, url: checked(url, base), headers }
  if (!isXml) return { ...request, body: body === null ? null : written(body, headers, bad) }

  const { xml, soap } = operation
  if (soap === undefined) {
    if (!headers.has('content-type')) headers.set('content-type', 'application/xml; charset=utf-8')
    const [text] = xmlOf([elementsOf(xml!)], input, field, bad)
    if (text === '') throw bad('What is sent cannot be made from this input: its only element has no value.')
    return { ...request, body: XML_HEAD + text }
  }
  for (const [name, value] of Object.entries(soapHeaders(soap))) headers.set(name, value)
  const ofHeader = withAddressing(elementsOf(soap.header ?? ''), { to: request.url, keyIn: field?.name })
  const [header = '', inside = ''] = xmlOf([ofHeader, elementsOf(soap.body)], input, field, bad)
  const message: SoapMessage = { version: soap.version, header, body: inside }
  return { ...request, body: envelopeOf(message), soap: message }
}

function elementsOf(text: string): TemplateElement[] {
  if (text === '') return []
  const read = readTemplate(text)
  if (!read.ok) throw new TypeError(`The operation has no XML that can be sent: ${read.problem.message}`)
  return read.elements
}

/** The elements of a package with the values of the input in them. Our key stands once in all of them together. */
function xmlOf(templates: readonly TemplateElement[][], input: JsonObject, key: { name: string; value: string } | undefined, bad: Bad): string[] {
  const places = key === undefined ? [] : templates.map((elements) => emptyElements(elements, key.name).length)
  if (key !== undefined && places.reduce((all, one) => all + one, 0) !== 1) throw bad(`The key belongs into the one empty element "${key.name}", and what the package sends has ${places.every((one) => one === 0) ? 'none' : 'more than one'}.`, 'bad_operation')
  try {
    return templates.map((elements, index) => fillTemplate(elements, input, key !== undefined && places[index] === 1 ? { key } : {}))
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
  }
}

/** Both go to the same address: only then the `ETag` of the read says something in the `If-Match` of the write. */
export function isSameAddress(read: Pick<ToolCall, 'operation' | 'input'>, write: Pick<ToolCall, 'operation' | 'input'>): boolean {
  const addressOf = (way: 'read' | 'write', { operation, input }: Pick<ToolCall, 'operation' | 'input'>) => requestOf(way, operationOf(way, operation), { input, key: null, expectVersion: null }, 'https://system.invalid').url
  try {
    return addressOf('read', read) === addressOf('write', write)
  } catch (error) {
    // one that cannot be made is told by the call itself
    if (error instanceof CallFailure) return false
    throw error
  }
}

function pathOf(path: string, input: JsonObject, bad: Bad): string {
  const made = path.replace(/\{([^{}]*)\}/g, (_, name: string) => {
    const value = Object.hasOwn(input, name) ? input[name] : undefined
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
