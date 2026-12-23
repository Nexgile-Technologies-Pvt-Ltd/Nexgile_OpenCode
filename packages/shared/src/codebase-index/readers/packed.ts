/**
 * What is packed in a file of a repository: the parts of a package (`.xlsx`, a solution of Power Platform) and a value that is
 * packed with gzip. Whoever made the file can write any size into it, so the size that it says is only the first check: what
 * comes out is counted, and nothing more is unpacked once it is over the limit. Browser-safe and free of Node imports.
 */
import { Gunzip, Inflate, strFromU8 } from 'fflate'

/** Packed bytes that are taken at a time: they become 4 MB at the most, so a limit is passed by no more than that. */
const STEP_BYTES = 4 * 1024
/** The largest part that is unpacked. */
const PART_BYTES = 32 * 1024 * 1024
/** What is unpacked of one file, in all its parts. */
const FILE_BYTES = 64 * 1024 * 1024
/** Entries of a package that are looked at. */
const ENTRIES_MAX = 20_000

class TooLong extends Error {}

/** What `packed` becomes, or null when that is longer than `most`. Throws for what is damaged. */
function unpack(packed: Uint8Array, stream: Inflate | Gunzip, most: number): Uint8Array | null {
  const chunks: Uint8Array[] = []
  let length = 0
  stream.ondata = chunk => {
    length += chunk.length
    if (length > most) throw new TooLong()
    chunks.push(chunk)
  }
  try {
    for (let at = 0; at < packed.length || at === 0; at += STEP_BYTES) stream.push(packed.subarray(at, at + STEP_BYTES), at + STEP_BYTES >= packed.length)
  } catch (error) {
    if (error instanceof TooLong) return null
    throw error
  }
  const out = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/** The text that is packed with gzip in `bytes`; null when it is longer than `most` bytes. Throws for what is damaged. */
export function gunzipText(bytes: Uint8Array, most: number): string | null {
  const text = unpack(bytes, new Gunzip(), most)
  return text && strFromU8(text)
}

/** A part of a package, by its entry in the list at the end. */
interface Entry {
  name: string
  method: number
  packed: number
  size: number
  at: number
}

/** The list of a package's parts. Throws when `bytes` is no package. */
function entriesOf(bytes: Uint8Array): Entry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // the end of a package is 22 bytes long, with a comment of up to 65,535 behind it
  let end = bytes.length - 22
  while (end >= 0 && end >= bytes.length - 22 - 65_535 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error('no package')
  const entries: Entry[] = []
  let at = view.getUint32(end + 16, true)
  for (let n = Math.min(view.getUint16(end + 10, true), ENTRIES_MAX); n > 0 && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; n--) {
    const [name, extra, comment] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true)]
    entries.push({
      name: strFromU8(bytes.subarray(at + 46, at + 46 + name)),
      method: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), at: view.getUint32(at + 42, true),
    })
    at += 46 + name + extra + comment
  }
  return entries
}

/**
 * The parts of the package `bytes` that are asked for, as text. A part that is too large is left out, and so is every one
 * behind it once the package has given all that it may. Throws when `bytes` is no package, or one that is damaged.
 */
export function partsOf(bytes: Uint8Array, wanted: (name: string) => boolean): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Map<string, string>()
  let left = FILE_BYTES
  for (const entry of entriesOf(bytes)) {
    if (entry.size > Math.min(PART_BYTES, left) || !wanted(entry.name)) continue
    const at = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true)
    if (at + entry.packed > bytes.length) throw new Error('the package ends before it should')
    const packed = bytes.subarray(at, at + entry.packed)
    const most = Math.min(PART_BYTES, left)
    const part = entry.method === 0 ? packed : entry.method === 8 ? unpack(packed, new Inflate(), most) : new Uint8Array()
    // one that is longer than it says has cost as much as the largest
    left -= part?.length ?? most
    if (part === null) continue
    out.set(entry.name, strFromU8(part))
  }
  return out
}
