/**
 * The key of an attempt (GTW-3): area, action and the key fields of the package. The same key means the same piece of
 * work, so it is done once. The input is not part of it: the same key with another input is a mistake that is refused.
 */
import { createHash } from 'node:crypto'
import { notJson, type Json } from '../contracts/index.ts'

const written = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(written).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  return `{${Object.keys(value)
    .sort()
    .map((name) => `${JSON.stringify(name)}:${written(value[name]!)}`)
    .join(',')}}`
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

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

export const inputDigest = (input: Json): string => sha256(canonicalJson(input))

/** A key without a value would make different work look the same, and a null byte or half a character cannot be kept. */
export const isUsableKey = (parts: readonly string[]): boolean =>
  parts.length > 0 && parts.every((part) => typeof part === 'string' && part.trim() !== '' && part.isWellFormed() && !part.includes('\0'))

/** The digest of a key. As a JSON list, so that `["a", "bc"]` and `["ab", "c"]` are two keys. */
export function keyDigest(areaId: string, actionId: string, parts: readonly string[]): string {
  if (!isUsableKey(parts)) throw new TypeError('ledger: a key field has no value that can be used')
  return sha256(canonicalJson([areaId, actionId, ...parts]))
}

/**
 * What the business system gets as the key, for example in the header Idempotency-Key. It is the same for every call of
 * one key, also after a proven failure: if the failure was none after all, the system still knows the key. It says
 * nothing about the case or the customer.
 */
export const sentKey = (digest: string): string => `nxg-${digest.slice(0, 40)}`
