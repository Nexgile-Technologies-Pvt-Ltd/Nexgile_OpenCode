/**
 * Values of a run: inputs, outputs, answers. A small one is a `jsonb` in its row. One over 64 KB lies in the object store, and
 * the row keeps its digest and its size. So does a small one that PostgreSQL cannot hold in `jsonb`: a text with a null byte
 * or half a character of two, and lists in lists that are too deep. It comes back exactly as it was.
 *
 * `keep` writes the bytes BEFORE the transaction that names them, so that no connection waits for a bucket, and a row
 * never names bytes that are not there. When the transaction fails, the bytes stay until their run is deleted.
 */
import { notJson, type Json } from '../contracts/json.ts'
import { StoreError } from './errors.ts'
import { assertKey, sha256, type ObjectStore } from './objects.ts'

/** The largest value in a row, in bytes of its JSON. */
export const INLINE_BYTES = 64 * 1024
/** As long as the program runs, this is `INLINE_BYTES`. A test makes it smaller, so that what stands in a row otherwise lies in the object store. */
export const inRow = { mostBytes: INLINE_BYTES }
/** PostgreSQL reads nested lists with its stack. */
const INLINE_DEPTH = 500

/** To whom the bytes belong: they are deleted with it. `records` are the events of a run, which stay when its values go. */
export type Owner = `runs/${string}` | `records/${string}`

/** A value that was kept. It is JSON itself, so an engine can hold it in place of the value. */
export type Kept = { readonly inline: Json } | { readonly owner: Owner; readonly digest: string; readonly size: number }

/** The three columns of a value. */
export interface ValueColumns {
  json: string | null
  digest: string | null
  size: number | null
}

/** False for a text of JSON that PostgreSQL refuses in `jsonb`. It may say so of a harmless text, never the other way round. */
export function fitsJsonb(text: string): boolean {
  if (/\\u(?:0000|d[89a-f])/i.test(text)) return false
  let depth = 0
  let deepest = 0
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (inString) {
      if (c === 92) i++
      else if (c === 34) inString = false
    } else if (c === 34) inString = true
    else if (c === 91 || c === 123) deepest = Math.max(deepest, ++depth)
    else if (c === 93 || c === 125) depth--
  }
  return deepest <= INLINE_DEPTH
}

const MOST_FIELDS = 2000
/** So long is no number (`number_in`, 0286_action_numbers). */
const MOST_LETTERS = 200

/** The numbers and short texts in the first two levels of a value that is too large for its row, or has what `jsonb` cannot hold: enough to find it by one of its numbers. */
export function headOf(value: Json): Json {
  let left = MOST_FIELDS
  const isShort = (one: Json): boolean => typeof one === 'number' || (typeof one === 'string' && one.length <= MOST_LETTERS && !hasBadSign(one))
  const shown = (one: Json, levels: number): Json => {
    if (isShort(one)) return one
    if (levels === 0 || one === null || typeof one !== 'object') return null
    if (Array.isArray(one)) return one.slice(0, Math.max(0, left)).map((each) => (--left < 0 ? null : shown(each, Array.isArray(each) ? levels - 1 : levels)))
    const fields: Array<[string, Json]> = []
    // its own numbers before those of a thing in it, and a list, which can be very long, at the end
    for (const [name, each] of Object.entries(one).sort(([, a], [, b]) => placeOf(a) - placeOf(b))) {
      if (--left < 0) break
      if (isShort(name)) fields.push([name, shown(each, levels - 1)])
    }
    return Object.fromEntries(fields)
  }
  return shown(value, 2)
}
const placeOf = (value: Json): number => (Array.isArray(value) ? 2 : value !== null && typeof value === 'object' ? 1 : 0)
const hasBadSign = (text: string): boolean => text.includes('\0') || !text.isWellFormed()

const keyOf = (area: string, owner: Owner, digest: string): string => assertKey(`${area}/${owner}/${digest}`)

export async function keepValue(objects: ObjectStore, area: string, owner: Owner, value: Json): Promise<Kept> {
  const problem = notJson(value)
  if (problem) throw new TypeError(`this value cannot be kept, it is not JSON: ${problem}`)
  const text = JSON.stringify(value)
  // no text needs less than a byte for a character
  if (text.length <= inRow.mostBytes && Buffer.byteLength(text) <= inRow.mostBytes && fitsJsonb(text)) return { inline: value }
  const bytes = new TextEncoder().encode(text)
  const digest = sha256(bytes)
  await objects.put(keyOf(area, owner, digest), bytes)
  return { owner, digest, size: bytes.length }
}

export async function loadValue(objects: ObjectStore, area: string, kept: Kept): Promise<Json> {
  if ('inline' in kept) return kept.inline
  const bytes = await objects.get(keyOf(area, kept.owner, kept.digest))
  if (bytes === null) throw new StoreError('value_lost', `The object store has no bytes for the value ${kept.digest} of ${kept.owner}.`)
  if (bytes.length !== kept.size || sha256(bytes) !== kept.digest) throw new StoreError('value_lost', `The bytes of the value ${kept.digest} of ${kept.owner} were changed in the object store.`)
  return JSON.parse(new TextDecoder().decode(bytes)) as Json
}

/** The bytes of a file that a person gave with an answer. They lie beside the values of its run. Null: they are gone, or were changed. */
export async function loadFile(objects: ObjectStore, area: string, { runId, digest }: { runId: string; digest: string }): Promise<Uint8Array | null> {
  const bytes = await objects.get(keyOf(area, `runs/${runId}`, digest))
  return bytes !== null && sha256(bytes) === digest ? bytes : null
}

/** For an insert or an update: `${columns.json}::text::jsonb, ${columns.digest}, ${columns.size}`. */
export function toColumns(kept: Kept | undefined, owner?: Owner): ValueColumns {
  if (kept === undefined) return { json: null, digest: null, size: null }
  if ('inline' in kept) return { json: JSON.stringify(kept.inline), digest: null, size: null }
  if (owner !== undefined && kept.owner !== owner) throw new TypeError(`this value belongs to ${kept.owner}, not to ${owner}`)
  return { json: null, digest: kept.digest, size: kept.size }
}

/** The reverse. `json` is read as text (`input::text`), because a driver gives `null` for JSON's null and for no value. */
export function fromColumns(owner: Owner, json: string | null, digest: string | null, size: number | string | null): Kept | undefined {
  if (json !== null) return { inline: JSON.parse(json) as Json }
  if (digest !== null && size !== null) return { owner, digest, size: Number(size) }
  return undefined
}

/** The headers of a start, as `runs.passed_on` holds them. */
export const readPassedOn = (passedOn: string | null): Record<string, string> | null => (passedOn === null ? null : (JSON.parse(passedOn) as Record<string, string>))
