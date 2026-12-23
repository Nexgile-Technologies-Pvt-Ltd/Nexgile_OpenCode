/**
 * SRC-10 (#913): the access list of a file as Windows keeps it: a self-relative security descriptor ([MS-DTYP] 2.4.6), of which
 * the list of who may do what (DACL) is read. `access.ts` says who can read the file by it.
 *
 * Bytes come from a file server: every offset and length is checked, and what does not add up is no list at all (`null`), which
 * closes the file.
 */
import { sidOf } from '../directory.ts'

export interface Entry {
  /** `other`: a kind that has a condition or that we do not know. */
  kind: 'allow' | 'deny' | 'other'
  sid: string
  /** Windows' number of the kind, for the log. */
  type: number
}

const DACL_PRESENT = 0x0004
const INHERIT_ONLY = 0x08
/** To read what is in a file: FILE_READ_DATA, or a right that holds it. */
const READS = 0x0000_0001 | 0x1000_0000
const GENERIC_READ = 0x8000_0000

/** The entries that say who may read what is in the file, in their order; null: there is no list to go by. */
export function readEntries(bytes: Uint8Array): Entry[] | null {
  if (bytes.length < 20 || bytes[0] !== 1) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const at = view.getUint32(16, true)
  // a file without a list lets everybody do everything; that is not taken for a decision of anybody's
  if ((view.getUint16(2, true) & DACL_PRESENT) === 0 || at === 0 || at + 8 > bytes.length) return null
  const [size, count] = [view.getUint16(at + 2, true), view.getUint16(at + 4, true)]
  const end = at + size
  if (end > bytes.length) return null
  const entries: Entry[] = []
  let next = at + 8
  for (let i = 0; i < count; i++) {
    if (next + 8 > end) return null
    const [type, flags, length] = [view.getUint8(next), view.getUint8(next + 1), view.getUint16(next + 2, true)]
    if (length < 8 || next + length > end) return null
    const mask = view.getUint32(next + 4, true)
    const reads = (mask & READS) !== 0 || mask >= GENERIC_READ
    // one that only what is below inherits says nothing of this file
    if ((flags & INHERIT_ONLY) === 0 && reads) {
      const plain = type === 0 || type === 1
      const sid = plain ? sidOf(bytes.subarray(next + 8, next + length)) : ''
      if (sid === null) return null
      entries.push({ kind: type === 0 ? 'allow' : type === 1 ? 'deny' : 'other', sid, type })
    }
    next += length
  }
  return entries
}
