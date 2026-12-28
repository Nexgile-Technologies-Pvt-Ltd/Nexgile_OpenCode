/** The unpacked bytes of a gzip file, piece by piece, with its sums checked. What the head of the file may say is for the caller. */
import { Inflate } from 'fflate'
import { CRC_START, crcEnd, crcOn } from './crc.ts'

/** How much of the archive is unpacked in one go: at most about 16 MB can come out of it. */
const PIECE = 16 * 1024
/** So many pieces can give nothing: data that cannot be made smaller stand in blocks of 64 KB, and the library gives such a block as a whole. */
const SILENT_PIECES = 4
const TAIL = 8

/** The packed data are damaged, a part of them is missing, or something stands behind their end. */
export class DamagedGzip extends Error {}

/**
 * The next piece is made when somebody asks for it: `DecompressionStream` does not promise this, and in Node.js 22 it reads the whole file at
 * once. `head`: how many bytes stand before the packed data.
 */
export function* gunzip(archive: Uint8Array, head: number): Generator<Uint8Array> {
  const end = archive.length - TAIL
  if (end <= head) throw new DamagedGzip()
  const made: Uint8Array[] = []
  const inflate = new Inflate((bytes) => made.push(bytes))
  let sum = CRC_START
  let size = 0
  let silent = 0
  for (let at = head; at < end; at += PIECE) {
    const isLast = at + PIECE >= end
    try {
      inflate.push(archive.subarray(at, Math.min(at + PIECE, end)), isLast)
    } catch {
      throw new DamagedGzip()
    }
    const before = size
    for (const bytes of made.splice(0)) {
      sum = crcOn(sum, bytes)
      size += bytes.length
      yield bytes
    }
    // What gives nothing for longer stands behind the end
    silent = size === before ? silent + 1 : 0
    if (silent > SILENT_PIECES) throw new DamagedGzip()
  }
  const tail = new DataView(archive.buffer, archive.byteOffset + end, TAIL)
  if (tail.getUint32(0, true) !== crcEnd(sum) || tail.getUint32(4, true) !== size % 2 ** 32 || !needsAll(archive.subarray(head, end))) throw new DamagedGzip()
}

/**
 * Whether the packed data go up to their last byte. The library passes over what stands behind their end and does not say so. But without
 * its last byte, data that need it have no end. Only for data that were unpacked before: then their size is known.
 */
function needsAll(packed: Uint8Array): boolean {
  const inflate = new Inflate(() => {})
  const end = packed.length - 1
  try {
    for (let at = 0; at < end; at += PIECE) inflate.push(packed.subarray(at, Math.min(at + PIECE, end)), at + PIECE >= end)
    return false
  } catch {
    return true
  }
}
