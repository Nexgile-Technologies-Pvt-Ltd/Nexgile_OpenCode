/**
 * Secrets that lie in the database, encrypted with a key of the settings. That key is never in the database, so a copy of the
 * database alone opens nothing.
 */
import { hkdfSync } from 'node:crypto'
import { canonicalJson } from '../ledger/key.ts'
import { CannotDecrypt, decrypt, encrypt, type RuntimeKeys } from '../record/case-keys.ts'
import { SecretUnreadable } from './unreadable.ts'

/** Whose secret it is. Bytes that somebody copied to another place do not open there. */
export type SealedPlace = readonly ['secret', areaId: string, name: string] | readonly ['guard_map', areaId: string, id: string] | readonly ['public_proof', areaId: string, id: string] | readonly ['person_request', areaId: string, number: string] | readonly ['person_request', areaId: string, number: string, place: string, id: string] | readonly ['access', areaId: string, connection: string, personId: string] | readonly ['area_access' | 'connection_check', areaId: string, connection: string] | readonly ['studio', runtimeId: string] | readonly ['worker_call', areaId: string, callId: string, part: 'input' | 'output' | 'secrets'] | readonly ['channel_event' | 'channel_message' | 'outside_link' | 'run_question' | 'run_file' | 'start_list', areaId: string, id: string] | readonly ['channel_secret', areaId: string, channel: string, name: string] | readonly ['alert', areaId: string, alert: string, way: string, number: string] | readonly ['file', areaId: string, fileId: string] | readonly ['webhook', areaId: string, webhookId: string, number: string] | readonly ['task_call_back', areaId: string, runId: string, id: string] | readonly ['event_secret', areaId: string, triggerId: string, number: string] | readonly ['event_message', areaId: string, id: string] | readonly ['outside_act', areaId: string, computer: string, key: string, part: 'ask' | 'answer'] | readonly ['done_since', areaId: '', after: string] | readonly ['changes_since', areaId: string, name: string]

export interface SealedSecret {
  ciphertext: Uint8Array
  keyId: string
}

// a key of its own, so that nothing of it says anything about other things that the same key protects
const keyOf = (keys: RuntimeKeys, id: string): Uint8Array | null => {
  const key = keys.keys.get(id)
  return key ? new Uint8Array(hkdfSync('sha256', key, new Uint8Array(0), 'secrets of areas: encrypt', 32)) : null
}

export function sealSecret(keys: RuntimeKeys, place: SealedPlace, value: string): SealedSecret {
  return { ciphertext: encrypt(keyOf(keys, keys.current)!, canonicalJson([...place]), new TextEncoder().encode(value)), keyId: keys.current }
}

export function openSecret(keys: RuntimeKeys, place: SealedPlace, { ciphertext, keyId }: SealedSecret): string {
  const key = keyOf(keys, keyId)
  if (!key && keys.lost?.includes(keyId)) throw new SecretUnreadable('not_usable', `It was encrypted with the key "${keyId}", and nobody has that any more. Store it again.`, keyId)
  if (!key) throw new SecretUnreadable('away', `It is encrypted with the key "${keyId}", which is not in the settings of this program ("encryptionKeys"). Put the key in, and start the program again.`, keyId)
  try {
    return new TextDecoder().decode(decrypt(key, canonicalJson([...place]), ciphertext))
  } catch (error) {
    if (!(error instanceof CannotDecrypt)) throw error
    throw new SecretUnreadable('not_usable', 'Its bytes in the database were changed or belong to another place. Store it again.')
  }
}
