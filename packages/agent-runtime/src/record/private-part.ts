/**
 * The personal fields of an event as they are kept (RTM-8): encrypted with the key of the case. Up to 64 KB the bytes lie
 * in the row. More of them lie in the object store, and the row has their digest and size in their place.
 */

import { Turns } from '../clock/index.ts'
import type { Json, JsonObject, RunScope } from '../contracts/index.ts'
import { inRow, type ObjectStore, StoreError } from '../store/index.ts'
import { canonicalInTurns, canonicalJson } from '../ledger/key.ts'
import { decrypt, encrypt } from './case-keys.ts'
import { digestOf } from './digest.ts'

/** What the first byte of the part says. */
const HERE = 0
const IN_OBJECT_STORE = 1
/** The part was deleted, and its digest stands in its place (`forget_runs` in 0094_conversation_summaries.sql). */
const DELETED = 2
const DIGEST_BYTES = 32
const REFERENCE_BYTES = 1 + 32 + 8

type Place = Pick<RunScope, 'areaId' | 'runId'>

/** Bytes that were copied into another event, run or area do not open there. */
const placeOf = ({ areaId, runId }: Place, eventKey: string): string => `run-event ${canonicalJson([areaId, runId, eventKey])}`
/** With the values of the run and not with its record, so that they go when the case is forgotten. */
const objectOf = ({ areaId, runId }: Place, digest: string): string => `${areaId}/runs/${runId}/private-${digest}`

export async function closePrivate(objects: ObjectStore, place: Place, eventKey: string, caseKey: Uint8Array, fields: JsonObject, turns = new Turns()): Promise<Uint8Array> {
  const bytes = encrypt(caseKey, placeOf(place, eventKey), new TextEncoder().encode(await canonicalInTurns(fields, turns)))
  await turns.rest()
  if (bytes.length < inRow.mostBytes) return Buffer.concat([Buffer.from([HERE]), bytes])
  const digest = digestOf(bytes)
  await objects.put(objectOf(place, digest), bytes)
  const size = Buffer.alloc(8)
  size.writeBigUInt64BE(BigInt(bytes.length))
  return Buffer.concat([Buffer.from([IN_OBJECT_STORE]), Buffer.from(digest, 'hex'), size])
}

/** The bytes of the object store that belong to a part are gone or were changed. */
export class PrivatePartLost extends Error {
  override readonly name = 'PrivatePartLost'
}

/**
 * Whether the bytes of a value, or of the personal data of an event, are gone from the object store or were changed there. It stays so until somebody
 * brings them back from a copy. One of them is no reason to hold up anything else.
 */
export const isLostValue = (err: unknown): err is Error => err instanceof PrivatePartLost || (err instanceof StoreError && err.code === 'value_lost')

/** Whether nothing is left of the part but its digest. */
export const isDeletedPart = (part: Uint8Array): boolean => part[0] === DELETED && part.length === 1 + DIGEST_BYTES

/** The digest that counts in the chain of the run: that of the part as it was written. */
export const digestOfPart = (part: Uint8Array): string => (isDeletedPart(part) ? Buffer.from(part.subarray(1)).toString('hex') : digestOf(part))

/** How many bytes the personal fields have, without reading them from the object store. */
export function sizeOfPrivate(part: Uint8Array): number {
  if (isDeletedPart(part)) return 0
  const bytes = Buffer.from(part.buffer, part.byteOffset, part.length)
  return bytes[0] === IN_OBJECT_STORE && bytes.length === REFERENCE_BYTES ? Number(bytes.readBigUInt64BE(33)) : bytes.length
}

/** The encrypted bytes, wherever they lie, as they were written. */
export async function loadPrivate(objects: ObjectStore, place: Place, part: Uint8Array): Promise<Uint8Array> {
  const bytes = Buffer.from(part)
  if (bytes[0] === HERE) return bytes.subarray(1)
  if (bytes[0] !== IN_OBJECT_STORE || bytes.length !== REFERENCE_BYTES) throw new PrivatePartLost('its personal data is not in a form that this version knows')
  const digest = bytes.subarray(1, 33).toString('hex')
  const found = await objects.get(objectOf(place, digest))
  if (!found) throw new PrivatePartLost('the object store has no bytes for its personal data')
  if (BigInt(found.length) !== bytes.readBigUInt64BE(33) || digestOf(found) !== digest) throw new PrivatePartLost('the bytes of its personal data were changed in the object store')
  return found
}

export async function openPrivate(objects: ObjectStore, place: Place, eventKey: string, caseKey: Uint8Array, part: Uint8Array): Promise<JsonObject> {
  const turns = new Turns()
  const bytes = await loadPrivate(objects, place, part)
  await turns.rest()
  const text = new TextDecoder().decode(decrypt(caseKey, placeOf(place, eventKey), bytes))
  await turns.rest()
  const fields = JSON.parse(text) as { [name: string]: Json }
  await turns.rest()
  return fields
}
