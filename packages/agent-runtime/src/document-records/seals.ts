/**
 * What the database holds of the records that documents name: the keys and the words encrypted, and marks by which the same key and the same words are found again. Whoever has a
 * copy of the database reads neither, and cannot try out numbers: the marks are made with the keys of the Runtime.
 */
import { createHash } from 'node:crypto'
import type { Sealed, Sealer } from '../content-checks/seal.ts'

/** What a document says at a place: the keys of the records that fit, the likeliest first, and its words. */
export interface SaidOfRecord { keys: string[]; said: string }

const wordsOf = (said: string): string => said.normalize('NFKC').toLowerCase().replaceAll(/\s+/gu, ' ').trim()

export class RecordSeals {
  constructor(private readonly sealer: Sealer) {}

  /** One for each key of the Runtime, that of the first one first. `space`: the same key in another list is another record. */
  marksOf(areaId: string, space: string, key: string): string[] {
    return this.sealer.digests(key, ['record', areaId, space])
  }
  markOf(areaId: string, space: string, key: string): string {
    return this.marksOf(areaId, space, key)[0]!
  }
  saidMarkOf(areaId: string, kind: string, said: string): string {
    return this.sealer.digests(wordsOf(said), ['record words', areaId, kind])[0]!
  }
  /** Says whether a list is the one from before. */
  listMarkOf(areaId: string, kind: string, parts: readonly string[]): string {
    const hash = createHash('sha256')
    for (const part of parts) hash.update(part).update('\n')
    return this.sealer.digests(hash.digest('hex'), ['record list', areaId, kind])[0]!
  }
  seal(areaId: string, kind: string, { keys, said }: SaidOfRecord): Sealed {
    return this.sealer.seal(JSON.stringify({ keys, said }), ['record of a document', areaId, kind])
  }
  open(areaId: string, kind: string, { ciphertext, keyId }: { ciphertext: Uint8Array; keyId: string }): SaidOfRecord {
    return JSON.parse(this.sealer.open({ bytes: ciphertext, keyId }, ['record of a document', areaId, kind])) as SaidOfRecord
  }
}
