/**
 * The request of one call, from the description of the system and the values of the call. It is only made here: who sends it, with which
 * sign-in and within which limits, is the business of the Runtime.
 */
import { asXml, elementOf, XmlValueError } from '@nexgile/agent-spec/xml'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { type ActionDescription, type AppDescription, type AppRequest, type BodyForm, isFilePart } from '../schema/index.ts'
import { BadInput, filled, filledLine, type CallValues } from './fill.ts'

/** What is sent when files are in it. They stand here with their numbers: only the Runtime has their bytes, and says their types. */
export type BodyWithFiles = { file: string } | { form: FormPart[] }
/** What stands inside of the body of a SOAP message. The Runtime writes the envelope, because the token stands in it. */
export interface SoapCall { soap: string; space: string; session: readonly [string, string] }
export type FormPart = { name: string; text: string } | { name: string; file: string }

export interface MadeRequest {
  method: string
  /** The name of the address in `addresses`. */
  at: string
  /** Behind that address, with percent signs where they belong. */
  path: string
  query: Array<[string, string]>
  /** What stands behind the "?", for a system that has signs of its own there (`address_signs`). Without it, whoever sends the request writes `query` as every address has it. */
  search?: string
  headers: Record<string, string>
  /** As it goes over the line. Null: nothing is sent. */
  body: string | BodyWithFiles | SoapCall | null
}

/** The words of ours become the signs of the system. */
export function withCodes(codes: ActionDescription['codes'], input: JsonObject): JsonObject {
  if (codes === undefined) return input
  return Object.fromEntries(Object.entries(input).map(([name, value]) => {
    const own = Object.hasOwn(codes, name) ? codes[name]! : null
    return [name, own !== null && typeof value === 'string' && Object.hasOwn(own, value) ? own[value]! : value]
  }))
}

/** Throws `BadInput` when the input does not make a request. `app`: what the system wants in every request. `more`: names behind "?" or in the body that ask for a page. */
export function requestOf({ headers: always, soap, address_signs: signs }: Pick<AppDescription, 'headers' | 'soap' | 'address_signs'>, request: AppRequest, values: CallValues, more: PageAsk = {}): MadeRequest {
  const { method, at = 'api', path, query = {}, headers_else = {}, body, as = 'json' } = request
  const headers = { ...always, ...request.headers }
  const asked = { ...(filled(query, signs ? inSigns(values) : values) as JsonObject | undefined), ...(signs ? signsOf(more.query ?? {}) : more.query) }
  const pairs = Object.entries(asked).flatMap(([name, value]) => pairsOf(name, value))
  const made = body === undefined && more.body === undefined ? undefined : withPage(filled(body ?? {}, values), more.body)
  const written = made === undefined ? null : as === 'soap' ? soapCall(made as JsonObject, soap) : bodyOf(made, as)
  return {
    method,
    at,
    path: pathOf(path, values.input, signs ? escaped : encodeURIComponent),
    query: signs ? pairs.map(([name, value]) => [name, decodeURIComponent(value)]) : pairs,
    ...(signs && pairs.length > 0 && { search: pairs.map(([name, value]) => `${escaped(name)}=${value}`).join('&') }),
    headers: {
      accept: as === 'soap' ? 'text/xml' : 'application/json',
      ...(typeof written === 'string' && as !== 'file' && as !== 'multipart' && as !== 'soap' && { 'content-type': TYPES[as] }),
      ...Object.fromEntries(Object.entries(headers).flatMap(([name, value]) => {
        const said = filled(value, values) ?? (Object.hasOwn(headers_else, name) ? headers_else[name] : undefined)
        return said === undefined ? [] : [[name.toLowerCase(), String(said)]]
      })),
    },
    body: written,
  }
}

/** Rest.li 2.0 has brackets, commas and colons for lists and objects in an address. So in a value they are written with percent signs, and the quote too. */
const escaped = (text: string): string => encodeURIComponent(text.toWellFormed()).replace(/[()'*!]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)
const signOf = (value: Json): Json => (Array.isArray(value) ? value.map((one) => String(signOf(one))).join(',') : isObject(value) ? signsOf(value) : typeof value === 'string' ? escaped(value) : value)
/** The values as they stand between the signs of such an address: a list has commas between its entries. */
const signsOf = (values: Readonly<Record<string, Json>>): JsonObject => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, signOf(value)]))
const inSigns = ({ input, run = {}, settings = {}, made = {} }: CallValues): CallValues => ({ input: signsOf(input), run: signsOf(run as JsonObject) as CallValues['run'] & object, settings: signsOf(settings) as Record<string, string>, made: signsOf(made) })

/** What a next page asks for beside the first one. */
export interface PageAsk {
  query?: Record<string, Json>
  body?: Record<string, Json>
}

/** A point in a name leads inside: "pagination.per_page" is the field "per_page" of "pagination". */
export function withPage(body: Json | undefined, page: Record<string, Json> = {}): Json | undefined {
  if (Object.keys(page).length === 0) return body
  const put = (place: Json | undefined, [name, ...inner]: string[], value: Json): JsonObject => {
    const there = isObject(place) ? place : {}
    return { ...there, [name!]: inner.length === 0 ? value : put(Object.hasOwn(there, name!) ? there[name!] : undefined, inner, value) }
  }
  return Object.entries(page).reduce<Json | undefined>((made, [name, value]) => put(made, name.split('.'), value), body)
}

const TYPES = { json: 'application/json', form: 'application/x-www-form-urlencoded', form_with_json: 'application/x-www-form-urlencoded', text: 'text/plain; charset=utf-8' } as const

function soapCall(made: JsonObject, soap: AppDescription['soap']): SoapCall {
  if (!soap) throw new TypeError('The app does not say in "soap" how its messages look.')
  const [[call, value]] = Object.entries(made) as [[string, Json]]
  try {
    return { soap: elementOf(call, value, ` xmlns="${asXml(soap.space)}"`), space: soap.space, session: soap.session }
  } catch (error) {
    if (error instanceof XmlValueError) throw new BadInput(error.message)
    throw error
  }
}

function bodyOf(value: Json, as: Exclude<BodyForm, 'soap'>): string | BodyWithFiles {
  if (as === 'json') return JSON.stringify(value)
  if (as === 'text') return String(value)
  if (as === 'file') return { file: String(value) }
  const fields = Object.entries(value as JsonObject)
  if (as === 'multipart') return { form: fields.flatMap(([name, one]) => partsOf(name, one)) }
  const pairs = as === 'form' ? fields.flatMap(([name, one]) => bracketsOf(name, one)) : fields.flatMap(([name, one]): Array<[string, string]> => (one === null ? [] : [[name, typeof one === 'object' ? JSON.stringify(one) : String(one)]]))
  return new URLSearchParams(pairs).toString()
}

/** Several files, or several values, are the same name several times. */
function partsOf(name: string, value: Json): FormPart[] {
  if (value === null) return []
  if (isFilePart(value)) return (Array.isArray(value.file) ? value.file : [value.file]).map((file) => ({ name, file: String(file) }))
  if (Array.isArray(value)) return value.flatMap((one) => partsOf(name, one))
  return [{ name, text: typeof value === 'object' ? JSON.stringify(value) : String(value) }]
}

/** `address[city]=Cologne&items[0][price]=p1` */
function bracketsOf(name: string, value: Json): Array<[string, string]> {
  if (value === null) return []
  if (typeof value !== 'object') return [[name, String(value)]]
  return Object.entries(value).flatMap(([inner, one]) => bracketsOf(`${name}[${inner}]`, one))
}

/** A list is the same name several times. */
function pairsOf(name: string, value: Json): Array<[string, string]> {
  return (Array.isArray(value) ? value : [value]).flatMap((one): Array<[string, string]> => {
    if (one === null) return []
    if (typeof one === 'object') throw new BadInput(`"${name}" cannot stand behind "?", because it is a list or an object.`)
    return [[name, String(one)]]
  })
}

function pathOf(path: string, input: Readonly<Record<string, Json>>, write: (text: string) => string): string {
  return path.replace(/\{([^{}]*)\}/g, (_, name: string) => {
    const value = Object.hasOwn(input, name) ? input[name] : undefined
    if (value === undefined || value === null || value === '') throw new BadInput(`"${name}" is empty, and it is a part of the address. Without it the call would mean something else.`)
    if (typeof value === 'object') throw new BadInput(`"${name}" is a list or an object, and it is a part of the address.`)
    const text = String(value)
    // a server may decode "%2F" before it looks at the way, and then ".." would climb
    if (text.split(/[/\\]/).some((part) => /^\.{1,2}$/.test(part))) throw new BadInput(`"${name}" has "." or ".." as a part, and it stands in the address.`)
    if (!text.isWellFormed()) throw new BadInput(`"${name}" holds half of a sign, and it stands in the address.`)
    return write(text)
  })
}

/** The addresses of a system with the settings of the area: `{ api: "https://acme.example.com/api" }`. */
export const addressesOf = (addresses: Readonly<Record<string, string>>, settings: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(Object.entries(addresses).map(([name, address]) => [name, filledLine(address, { settings }).replace(/\/+$/, '')]))

/** The name of the record that a call is about, or null when nobody can say it. */
export function recordOf({ record }: Pick<ActionDescription, 'record'>, input: Readonly<Record<string, Json>>): string | null {
  if (record === undefined) return null
  let isWhole = true
  const name = record.replace(/\{([^{}]*)\}/g, (_, field: string) => {
    const value = Object.hasOwn(input, field) ? input[field] : undefined
    if (value === undefined || value === null || value === '' || typeof value === 'object') isWhole = false
    return JSON.stringify(value ?? null)
  })
  return isWhole ? name : null
}
