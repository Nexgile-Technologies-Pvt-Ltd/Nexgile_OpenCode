/**
 * The description of a service as it was handed in: its text becomes plain values, and a `$ref` is followed inside this one file. Nothing is
 * ever fetched: a reference to another file or to an address is said to be missing.
 *
 * OpenAPI 2.0, a Postman collection, a cURL command and a WSDL file get the form of OpenAPI 3 here, so that all of them are drafted by the same
 * code.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { parseDocument } from 'yaml'
import { looksLikeCurl, readCurl, type CurlRefusal } from './curl.ts'
import { postmanVersion, requestsOfPostman } from './postman.ts'
import { apiOfRequests, type TakenOut } from './requests.ts'
import { fromSwagger } from './swagger.ts'
import { looksLikeXml, readWsdl, type Wsdl } from './wsdl.ts'

export type Value = null | boolean | number | string | Value[] | Fields
export interface Fields {
  [name: string]: Value
}

export const fieldsOf = (value: unknown): Fields | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null)
export const listOf = (value: unknown): Value[] => (Array.isArray(value) ? (value as Value[]) : [])
export const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)
/** A field of its own, never one that every JavaScript object has. */
export const field = (value: unknown, name: string): Value | undefined => { const fields = fieldsOf(value); return fields && Object.hasOwn(fields, name) ? fields[name] : undefined }

/** The most characters of a file. The largest public ones have 20 million. */
export const MOST_CHARACTERS = 40_000_000
/** YAML takes a hundred times longer to read than JSON. */
export const MOST_CHARACTERS_OF_YAML = 8_000_000

export type FileRefusal = 'empty' | 'too_large' | 'not_readable' | 'not_openapi' | 'only_types' | 'other_version' | CurlRefusal
/** What a service can be described with. */
export type FileForm = 'openapi' | 'postman' | 'curl' | 'wsdl'

/** What the drafts call a file: its name without the folders and without `.json`. The same for the commands and for Studio, because each entry holds it. */
export const nameOfFile = (path: string): string => path.split(/[/\\]/).at(-1)!.replace(/\.(?:json|ya?ml|wsdl|xml|asmx|svc)$/i, '')

/**
 * The text in the bytes of a file, or null when they are none, such as a picture. Most files are UTF-8. A program on Windows can write UTF-16,
 * and an old one the letters of Western Europe.
 */
export function textOfFile(bytes: Uint8Array): string | null {
  const [first, second] = bytes
  const wide = first === 0xff && second === 0xfe ? 'utf-16le' : first === 0xfe && second === 0xff ? 'utf-16be' : null
  const read = (form: 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252') => { try { return new TextDecoder(form, { fatal: true }).decode(bytes) } catch { return null } }
  const text = wide ? read(wide) : (read('utf-8') ?? read('windows-1252'))
  return text === null || /[\0-\x08\x0e-\x1a]/.test(text) ? null : text
}

export interface ApiFile {
  root: Fields
  form: FileForm
  /** Of OpenAPI: `2.0`, `3.0.3`, `3.1.0`. The others are read as 3.0. */
  version: string
  /** Keys that stood in the examples and are gone. A description has none. */
  taken: TakenOut[]
  /** Of a WSDL file: how each operation is called. */
  soap?: Pick<Wsdl, 'operations' | 'types'>
}

const refuse = (code: FileRefusal, message: string) => ({ ok: false as const, code, message })

/** Examples of calls as the file of a service. */
const fromExamples = (form: FileForm, title: string, { requests, taken }: { requests: Parameters<typeof apiOfRequests>[1]; taken: TakenOut[] }): { ok: true; file: ApiFile } => ({ ok: true, file: { root: apiOfRequests(title, requests), form, version: '3.0.3', taken } })

/** Reads the text of an OpenAPI file, JSON or YAML, of a Postman collection, of cURL commands, or of a WSDL file. It never throws. Of a name that is there twice, the last one counts, as for other readers. */
export function readApiFile(text: string, withFiles = false): { ok: true; file: ApiFile } | { ok: false; code: FileRefusal; message: string } {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  if (clean.trim() === '') return refuse('empty', 'This file is empty.')
  if (looksLikeCurl(clean)) { const read = readCurl(clean); return read.ok ? fromExamples('curl', '', read) : read }
  if (clean.length > MOST_CHARACTERS) return refuse('too_large', `This file has ${clean.length} characters. At most ${MOST_CHARACTERS} can be read.`)
  if (looksLikeXml(clean)) {
    const read = readWsdl(clean)
    return read.ok ? { ok: true, file: { root: read.root, form: 'wsdl', version: '1.1', taken: read.taken, soap: { operations: read.operations, types: read.types } } } : read
  }
  let root: unknown
  let why = ''
  try {
    root = JSON.parse(clean)
  } catch {
    if (clean.length > MOST_CHARACTERS_OF_YAML) return refuse('too_large', `This file is no JSON, and as YAML it is too large: it has ${clean.length} characters, and at most ${MOST_CHARACTERS_OF_YAML} can be read. Save it as JSON.`)
    try {
      const document = parseDocument(clean, { uniqueKeys: false, merge: true, prettyErrors: false, logLevel: 'silent' })
      const [error] = document.errors
      if (error) why = ` ${startOf(error.message.split('\n')[0]!, 200)} (at character ${error.pos[0] + 1})`
      // An alias gives the same value again and never a copy, so a small file of aliases stays small.
      else root = document.toJS({ maxAliasCount: -1 })
    } catch {
      why = ' It is too deep, or a part of it stands inside itself.'
    }
  }
  if (root === undefined) return refuse('not_readable', `This file is neither JSON nor YAML.${why}`)
  const fields = fieldsOf(root)
  const collection = fields && postmanVersion(fields)
  if (collection === 'v1') return refuse('other_version', 'This Postman collection is written in version 1. Export it again as version 2.1.')
  if (collection === 'v2') { const read = requestsOfPostman(fields!); return fromExamples('postman', read.title, read) }
  const named = field(fields, 'openapi') ?? field(fields, 'swagger')
  if (!fields || (typeof named !== 'string' && typeof named !== 'number')) return refuse('not_openapi', 'This file does not describe a service: it is no OpenAPI file, no Postman collection, no WSDL file and no cURL command.')
  const version = String(named)
  if (/^2(\.0){0,2}$/.test(version) && field(fields, 'swagger') !== undefined) return { ok: true, file: { root: fromSwagger(fields, withFiles), form: 'openapi', version: '2.0', taken: [] } }
  if (!/^3(\.\d+){0,2}(-.*)?$/.test(version)) return refuse('other_version', `This file is written in version ${startOf(version, 20)}. OpenAPI 2.0, 3.0 and 3.1 can be read. Most tools of the service can save it as 3.0, or a converter can.`)
  return { ok: true, file: { root: fields, form: 'openapi', version, taken: [] } }
}

export type MissingWhy = 'address' | 'other_file' | 'not_there' | 'circle'
export interface MissingRef {
  ref: string
  why: MissingWhy
}

/** The most references that lead to one another. */
const LONGEST_CHAIN = 50

const decoded = (part: string): string => {
  const plain = part.replaceAll('~1', '/').replaceAll('~0', '~')
  try {
    return decodeURIComponent(plain)
  } catch {
    return plain
  }
}

/** Where a `$ref` leads: the value and the last part of its address (`Invoice`), or why there is nothing. */
export function follow(root: Fields, ref: string): { ok: true; value: Value; name: string } | { ok: false; missing: MissingRef } {
  let next = ref
  for (let step = 0; step < LONGEST_CHAIN; step++) {
    const missing = (why: MissingWhy) => ({ ok: false as const, missing: { ref: startOf(next, 300), why } })
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(next)) return missing('address')
    if (!next.startsWith('#')) return missing('other_file')
    const keys = next === '#' ? [] : next.startsWith('#/') ? next.slice(2).split('/').map(decoded) : null
    if (keys === null) return missing('not_there')
    let value: Value | undefined = root
    for (const key of keys) value = Array.isArray(value) ? value[/^\d{1,9}$/.test(key) ? Number(key) : -1] : field(value, key)
    if (value === undefined) return missing('not_there')
    const further = textOf(field(value, '$ref'))
    if (further === null) return { ok: true, value, name: keys.at(-1) ?? '' }
    // Words beside a reference say more about it, so the caller has to see both.
    if (Object.keys(value as Fields).length > 1) return { ok: true, value, name: keys.at(-1) ?? '' }
    next = further
  }
  return { ok: false, missing: { ref: startOf(ref, 300), why: 'circle' } }
}

/** A part of the file that may stand behind a `$ref`, such as a parameter or an answer. Words beside the reference win. */
export function partOf(root: Fields, value: unknown): { ok: true; part: Fields } | { ok: false; missing: MissingRef | null } {
  let part = fieldsOf(value)
  for (let step = 0; part !== null && step < LONGEST_CHAIN; step++) {
    const { $ref: ref, ...beside } = part
    if (typeof ref !== 'string') return { ok: true, part }
    const target = follow(root, ref)
    if (!target.ok) return target
    const found = fieldsOf(target.value)
    part = found && { ...found, ...beside }
  }
  return { ok: false, missing: null }
}

export const sayMissing = ({ ref, why }: MissingRef): string => {
  const shown = JSON.stringify(ref)
  if (/wsdl|\.xsd|[?&]xsd=/i.test(ref) && why !== 'circle') return `${shown} is another file, and nothing is loaded. Put all parts into one file. Many systems give it at an address that ends in "?singleWsdl".`
  if (why === 'address') return `${shown} is an address. Nothing is loaded from the network: put this part into the file.`
  if (why === 'other_file') return `${shown} is in another file. Put all parts into one file; most tools for OpenAPI can do that ("bundle").`
  if (why === 'circle') return `${shown} leads back to itself, so it says nothing.`
  return `${shown} is not in this file.`
}
