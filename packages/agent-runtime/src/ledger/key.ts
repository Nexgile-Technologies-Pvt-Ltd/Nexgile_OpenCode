/**
 * The key of an attempt (GTW-3): area, action and the key fields of the package. The same key means the same piece of
 * work, so it is done once. The input is not part of it: the same key with another input is a mistake that is refused.
 */
import { createHash } from 'node:crypto'
import { inTurns, type Turns } from '../clock/index.ts'
import { notJson, type Json } from '../contracts/index.ts'

const written = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(written).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  return `{${Object.keys(value)
    .sort()
    .map((name) => `${JSON.stringify(name)}:${written(value[name]!)}`)
    .join(',')}}`
}

/** The same text, with a place to rest before each list and each object. */
function* writing(value: Json): Generator<void, string> {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  yield
  const parts: string[] = []
  if (Array.isArray(value)) {
    for (const item of value) parts.push(yield* writing(item))
    return `[${parts.join(',')}]`
  }
  for (const name of Object.keys(value).sort()) parts.push(`${JSON.stringify(name)}:${yield* writing(value[name]!)}`)
  return `{${parts.join(',')}}`
}

/**
 * One text for one value: the names of an object in the order of their code units. Refuses what JSON does not have: two
 * values that differ only in that would look the same.
 */
export function canonicalJson(value: Json): string {
  const problem = notJson(value)
  if (problem) throw new TypeError(`this is not JSON: ${problem}`)
  return written(value)
}

/** The same for a value that can be a large answer of a business system. */
export async function canonicalInTurns(value: Json, turns: Turns): Promise<string> {
  const problem = notJson(value)
  if (problem) throw new TypeError(`this is not JSON: ${problem}`)
  await turns.rest()
  const text = await inTurns(writing(value), turns)
  await turns.rest()
  return text
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

export const inputDigest = (input: Json): string => sha256(canonicalJson(input))
/** `inputDigest` of a value that can be large. */
export const largeDigest = async (value: Json, turns: Turns): Promise<string> => sha256(await canonicalInTurns(value, turns))

/**
 * One spelling of a key field. A model, a scan or a letter writes the same number with a space more, a sign that nobody sees or letters of
 * full width, and most systems take that as the same number: then it has to be the same key here, or the work is done twice. Capital
 * letters and signs that only look alike stay different, because to some systems they are.
 */
export const spelled = (part: string): string =>
  part
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
    .normalize('NFKC')
    .replace(/\s+/gu, ' ')
    .trim()

/** A key is read by people beside its attempt, so a long list stands there as a digest. */
const READABLE = 200
const known = (value: Json): Json => {
  if (typeof value === 'string') return spelled(value)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const items = value.map(known)
    return items.every((item) => item === null) ? null : items
  }
  const fields = Object.entries(value).map(([name, one]) => [name, known(one)] as const).filter(([, one]) => one !== null)
  return fields.length > 0 ? Object.fromEntries(fields) : null
}
/**
 * One field of a key as text. A list or a group is the same when the same values stand in it in the same order, and a field that is null says as
 * much as one that is missing. Without any value it is an empty text, which no key takes.
 */
export function keyPart(value: Json): string {
  if (value === null || typeof value !== 'object') return String(value)
  const text = known(value)
  if (text === null) return ''
  const all = canonicalJson(text)
  return all.length <= READABLE ? all : `sha256:${sha256(all)}`
}

/** A key without a value would make different work look the same, and a null byte or half a character cannot be kept. */
export const isUsableKey = (parts: readonly string[]): boolean =>
  parts.length > 0 && parts.every((part) => typeof part === 'string' && spelled(part) !== '' && part.isWellFormed() && !part.includes('\0'))

/** The digest of a key, however its fields are spelled. As a JSON list, so that `["a", "bc"]` and `["ab", "c"]` are two keys. */
export function keyDigest(areaId: string, actionId: string, parts: readonly string[]): string {
  if (!isUsableKey(parts)) throw new TypeError('ledger: a key field has no value that can be used')
  return sha256(canonicalJson([areaId, actionId, ...parts.map(spelled)]))
}

/**
 * What the business system gets as the key, for example in the header Idempotency-Key. It is the same for every call of
 * one key, also after a proven failure: if the failure was none after all, the system still knows the key. It says
 * nothing about the case or the customer.
 */
export const sentKey = (digest: string): string => `nxg-${digest.slice(0, 40)}`
