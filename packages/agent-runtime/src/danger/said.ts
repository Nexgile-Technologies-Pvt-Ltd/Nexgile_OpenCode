import { CannotDecrypt, decrypt } from '../record/index.ts'

/** What lies encrypted with the key of its case. */
export interface SaidOfDanger { sentences: string[]; name: string | null; contact: string | null }
/** Bytes that somebody moved to another row do not open there. */
export const placeOfDanger = (areaId: string, id: string): string => JSON.stringify(['danger_report', areaId, id])

export function openSaid(key: Uint8Array, place: string, said: Uint8Array): SaidOfDanger | null {
  try {
    return JSON.parse(new TextDecoder().decode(decrypt(key, place, said))) as SaidOfDanger
  } catch (err) {
    if (err instanceof CannotDecrypt) return null
    throw err
  }
}
