/**
 * Files inside of an answer in JSON or XML: a field that the package calls a file (`format: file`) holds all of it as Base64, or, in an answer with
 * several parts, names the part that is the file (MTOM: https://www.w3.org/TR/soap12-mtom/). What the file is called stands in a field beside it.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { XmlElement } from '@nexgile/agent-spec/xml'
import { type CameAlong, type Json, placeOfFile } from '../../contracts/index.ts'
import { FILE_ID } from '../../files/in-input.ts'
import { mostFor, USUAL_MOST_OF_AN_AREA } from '../../files/rules.ts'
import { CallFailure } from '../failure.ts'
import type { PartBeside } from './parts.ts'

const XOP = 'http://www.w3.org/2004/08/xop/include'
const CID = 'cid:'

/** The message with the name of its part where an element holds one, as a text such as "cid:1@bank.example". */
export function withParts(root: XmlElement): XmlElement {
  const [only, second] = root.children
  if (only && !second && only.name === 'Include' && only.space === XOP) {
    const href = only.attributes.find(({ name }) => name === 'href')?.value ?? ''
    return { ...root, children: [], text: href }
  }
  return root.children.length === 0 ? root : { ...root, children: root.children.map(withParts) }
}

/** The names that systems have for it, in small letters and without the signs between the words. */
const CALLED = ['filename', 'name', 'documentname', 'title', 'label']
const OF_TYPE = ['mediatype', 'mimetype', 'contenttype', 'type', 'filetype']

export interface FoundInValue {
  value: Json
  files?: CameAlong[]
  notes: string[]
  /** How many of the parts are files of the value now. */
  taken?: number
}

/** The value with the place of each file where its Base64 stood. A number of a file of ours, which the system only kept, stays as it is. */
export function filesInValue(schema: DataSchema | null, value: Json, { system, parts = [] }: { system: string; parts?: readonly PartBeside[] }): FoundInValue {
  const files: CameAlong[] = []
  const used = new Set<PartBeside>()

  const one = (text: string, field: Extract<DataSchema, { type: 'string' }>, name: string, beside: Readonly<Record<string, Json>>): string => {
    if (FILE_ID.test(text)) return text
    const said = (names: readonly string[]): string | null => {
      const all = Object.entries(beside)
      for (const wanted of names) {
        const found = all.find(([own, inside]) => own.toLowerCase().replaceAll(/[^a-z]/g, '') === wanted && typeof inside === 'string' && inside.trim() !== '')
        if (found) return found[1] as string
      }
      return null
    }
    const part = text.startsWith(CID) ? parts.find(({ id }) => id !== null && (id === text.slice(CID.length) || id === decoded(text.slice(CID.length)))) : undefined
    const whole = part ? { bytes: part.bytes, type: part.type } : bytesOf(text)
    if (whole === null) throw new CallFailure('unusable', 'bad_answer', `The answer of ${system} has no file in "${name}": all of it as Base64 is expected there.`)
    if (whole.bytes.length > mostFor(field.max_bytes, USUAL_MOST_OF_AN_AREA)) throw new CallFailure('unusable', 'too_large', `The file in "${name}" of the answer of ${system} is larger than the package takes ("max_bytes").`)
    if (part) used.add(part)
    const type = said(OF_TYPE)
    files.push({ name: said(CALLED) ?? part?.name ?? null, mediaType: (type?.includes('/') ? type : null) ?? whole.type, bytes: whole.bytes })
    return placeOfFile(files.length - 1)
  }

  const at = (inner: DataSchema, json: Json, name: string, beside: Readonly<Record<string, Json>>): Json => {
    if (inner.type === 'string') return inner.format === 'file' && typeof json === 'string' && json !== '' ? one(json, inner, name, beside) : json
    if (inner.type === 'array') return Array.isArray(json) ? json.map((item) => at(inner.items, item, name, {})) : json
    if (inner.type !== 'object' || typeof json !== 'object' || json === null || Array.isArray(json)) return json
    return Object.fromEntries(Object.entries(json).map(([own, inside]) => [own, Object.hasOwn(inner.properties, own) ? at(inner.properties[own]!, inside, own, json) : inside]))
  }

  const found = schema === null ? value : at(schema, value, 'the answer', {})
  return { value: found, notes: [], ...(files.length > 0 && { files }), taken: used.size }
}

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Base64 in either alphabet, with line breaks in it (RFC 2045), or a whole "data:" address. */
export const bytesOfBase64 = (text: string): Uint8Array | null => bytesOf(text)?.bytes ?? null
function bytesOf(text: string): { bytes: Uint8Array; type: string | null } | null {
  const [, type = null, rest] = /^\s*data:([^;,]*)?(?:;[^,;]*)*;base64,([\s\S]*)$/i.exec(text) ?? []
  const plain = (rest ?? text).replaceAll(/\s+/g, '')
  if (plain.length < 4 || plain.length % 4 === 1 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(plain)) return null
  const bytes = new Uint8Array(Buffer.from(plain, 'base64'))
  // Node reads what it can and says nothing about the rest
  return bytes.length === Math.floor((plain.replace(/=+$/, '').length * 3) / 4) ? { bytes, type: type || null } : null
}
