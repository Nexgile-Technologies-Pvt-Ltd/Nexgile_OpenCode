import { CannotDecrypt, decrypt, encrypt } from '../record/index.ts'

/** What lies encrypted with the key of its case. */
export interface SaidOfDanger { sentences: string[]; name: string | null; contact: string | null }
/** Bytes that somebody moved to another row do not open there. */
export const placeOfDanger = (areaId: string, id: string): string => JSON.stringify(['danger_report', areaId, id])

export const placeOfNote = (areaId: string, id: string): string => JSON.stringify(['danger_report', areaId, id, 'note'])

export const closeWords = (key: Uint8Array, place: string, words: SaidOfDanger | string): Uint8Array => encrypt(key, place, new TextEncoder().encode(JSON.stringify(words)))
/** Null: the data of its case is deleted, or nobody can open it. */
export function openWords<Words extends SaidOfDanger | string>(key: Uint8Array | null | undefined, place: string, said: Uint8Array | null): Words | null {
  if (!key || !said) return null
  try {
    return JSON.parse(new TextDecoder().decode(decrypt(key, place, said))) as Words
  } catch (err) {
    if (err instanceof CannotDecrypt) return null
    throw err
  }
}
