/**
 * The key of an attempt (GTW-3): area, action and the key fields of the package. The same key means the same piece of
 * work, so it is done once. The input is not part of it: the same key with another input is a mistake that is refused.
 */
import { createHash } from 'node:crypto'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** One text for one value: the names of an object in the order of their code units, and nothing that JSON does not have. */
export function canonicalJson(value: Json): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('ledger: a number of the input is not finite')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value !== 'object' || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`ledger: the input holds a value that JSON does not have (${typeof value})`)
  }
  return `{${Object.keys(value)
    .sort()
    .map((name) => `${JSON.stringify(name)}:${canonicalJson(value[name]!)}`)
    .join(',')}}`
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

export const inputDigest = (input: Json): string => sha256(canonicalJson(input))

/** A key without a value would make different work look the same, so the ledger refuses one. */
export const isUsableKey = (parts: readonly string[]): boolean => parts.length > 0 && parts.every((part) => typeof part === 'string' && part.trim() !== '')

/** The digest of a key. As a JSON list, so that `["a", "bc"]` and `["ab", "c"]` are two keys. */
export function keyDigest(areaId: string, actionId: string, parts: readonly string[]): string {
  if (!isUsableKey(parts)) throw new TypeError('ledger: a key field is empty')
  return sha256(canonicalJson([areaId, actionId, ...parts]))
}

/**
 * What the business system gets as the key, for example in the header Idempotency-Key. It is the same for every call of
 * one key, also after a proven failure: if the failure was none after all, the system still knows the key. It says
 * nothing about the case or the customer.
 */
export const sentKey = (digest: string): string => `nxg-${digest.slice(0, 40)}`
