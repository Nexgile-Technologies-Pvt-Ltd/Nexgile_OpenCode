/** What somebody chose on this computer, as the one file that the service reads (USE-9): a zip or tar.gz as it is, and a folder or single files packed here. Only what belongs to a map leaves the computer. */
import { archiveOf } from '@nexgile/agent-spec/as-file'
import { COMPANY_MAP_FILE_LIMITS as L } from '@nexgile/platform-client'
import type { Pick } from '../../specs/knowledge/adding/pick'

export interface Packed {
  bytes: Uint8Array
  contentType: 'application/zip' | 'application/gzip'
  /** What the person called it. */
  name: string
  /** Files of the folder that are none of the map, so they stayed here. */
  others: number
}
/** `no_map`: nothing in it is a file of a map. */
export type NotPacked = 'no_map' | 'too_large' | 'not_readable'

const PACKED = /\.(?:zip|tar\.gz|tgz|gz)$/i
/** As the service finds the map in a zip: what lies in a folder `ontology`, and the head beside it. */
const OF_A_MAP = /(?:^|\/)(?:ontology\/.+|company-map\.ya?ml)$/i

export async function packed({ files }: Pick): Promise<Packed | { why: NotPacked }> {
  const [only] = files
  if (only === undefined) return { why: 'no_map' }
  if (files.length === 1 && PACKED.test(only.file.name)) {
    if (only.file.size > L.archiveBytes) return { why: 'too_large' }
    try {
      const bytes = new Uint8Array(await only.file.slice(0, only.file.size).arrayBuffer())
      // by what it is, and not by what somebody called it
      return { bytes, contentType: bytes[0] === 0x1f && bytes[1] === 0x8b ? 'application/gzip' : 'application/zip', name: only.file.name, others: 0 }
    } catch { return { why: 'not_readable' } }
  }
  const ofMap = files.map(({ file, path }) => ({ file, path: [...(path ?? []), file.name].join('/') })).filter(({ path }) => OF_A_MAP.test(path))
  if (ofMap.length === 0) return { why: 'no_map' }
  if (ofMap.length > L.archiveEntries || ofMap.reduce((sum, { file }) => sum + file.size, 0) > L.unpackedBytes) return { why: 'too_large' }
  try {
    const read = new Map(await Promise.all(ofMap.map(async ({ file, path }) => [path, new Uint8Array(await file.slice(0, file.size).arrayBuffer())] as const)))
    const bytes = archiveOf(read, 'zip')
    return bytes.byteLength > L.archiveBytes ? { why: 'too_large' } : { bytes, contentType: 'application/zip', name: only.path?.[0] ?? only.file.name, others: files.length - ofMap.length }
  } catch { return { why: 'not_readable' } }
}
