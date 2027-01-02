/** What stands in a line of a list, encrypted while it waits: each line with the key of its list, and that one with the key of the Runtime. */
import { randomBytes } from 'node:crypto'
import type { JsonObject } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { decrypt, encrypt, type RuntimeKeys } from '../record/case-keys.ts'
import { openSecret, sealSecret, type SealedSecret } from '../secrets/stored.ts'

const placeOf = (areaId: string, list: string, line: number): string => `start-list-line ${canonicalJson([areaId, list, line])}`

/** The key of a new list: as it is used now, and as it is kept. */
export function newListKey(keys: RuntimeKeys, areaId: string, list: string): { key: Uint8Array; sealed: SealedSecret } {
  const key = randomBytes(32)
  return { key, sealed: sealSecret(keys, ['start_list', areaId, list], key.toString('base64')) }
}
/** Throws `SecretUnreadable` when this program does not have the key with which it is encrypted. */
export const openListKey = (keys: RuntimeKeys, areaId: string, list: string, sealed: SealedSecret): Uint8Array =>
  Buffer.from(openSecret(keys, ['start_list', areaId, list], sealed), 'base64')

export const sealLine = (key: Uint8Array, areaId: string, list: string, line: number, input: JsonObject): Uint8Array =>
  encrypt(key, placeOf(areaId, list, line), new TextEncoder().encode(JSON.stringify(input)))
/** Throws `CannotDecrypt` when its bytes are not those that were written. */
export const openLine = (key: Uint8Array, areaId: string, list: string, line: number, input: Uint8Array): JsonObject =>
  JSON.parse(new TextDecoder().decode(decrypt(key, placeOf(areaId, list, line), input))) as JsonObject
