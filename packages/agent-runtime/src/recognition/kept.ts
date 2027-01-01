/** The words of a page as they lie in the database: encrypted with the key of the case, and bound to their place. */
import { canonicalJson } from '../ledger/key.ts'
import { decrypt, encrypt } from '../record/case-keys.ts'
import type { ReadPageRow } from '../store/index.ts'
import type { PageOfFile } from './text.ts'
import type { KeptPage } from './words.ts'

type Place = Pick<ReadPageRow, 'fileId' | 'page'> & { areaId: string }
/** Bytes that were copied to another page do not open there. */
const sealOf = ({ areaId, fileId, page }: Place): string => `read-page ${canonicalJson([areaId, fileId, page])}`

export const sealPage = (key: Uint8Array, place: Place, content: KeptPage): Uint8Array => encrypt(key, sealOf(place), new TextEncoder().encode(JSON.stringify(content)))

/** `key`: null when the personal data of the case is deleted. */
export function openPage(areaId: string, { fileId, page, state, why, words, unsure, certainty, content, version }: ReadPageRow, key: Uint8Array | null): PageOfFile {
  const opened = content === null || key === null ? null : (JSON.parse(new TextDecoder().decode(decrypt(key, sealOf({ areaId, fileId, page }), content))) as KeptPage)
  return { page, state: state as PageOfFile['state'], why, words, unsure, certainty, content: opened, ...(version > 1 && { corrections: version - 1 }) }
}
