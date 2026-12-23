/**
 * The files of an import, wherever they are kept: a database's in the row of the object (DBR-1.2), an archive's in a
 * segment in object storage (RPO-17), where each stands as in a Git pack: its head, then its content packed with zlib.
 */
import { constants, createInflate } from 'node:zlib'
import type { OrgTx } from '@nexgile/db'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { packEntryHead, unpackObject } from './git-objects.ts'
import { blobPlace } from './store.ts'

export type SegmentReader = Pick<ObjectsService, 'read'>

/** A blob's content, or its size alone when that is over `maxBytes`; null when the import has no such file. */
export async function readBlob(tx: OrgTx, objects: SegmentReader, importId: string, sha: string, maxBytes = Number.POSITIVE_INFINITY): Promise<{ size: number; content: Uint8Array | null } | null> {
  const place = await blobPlace(tx, importId, sha)
  if (!place) return null
  if (place.size > maxBytes) return { size: place.size, content: null }
  if (place.data) return { size: place.size, content: unpackObject(place.data) }
  const entry = new Uint8Array(await new Response(await objects.read(tx.orgId, place.objectId!, { range: { offset: place.at!, length: place.length! } })).arrayBuffer())
  const content = unpackObject(entry.subarray(packEntryHead('blob', place.size).byteLength))
  if (content.byteLength !== place.size) throw new Error('a file of an import is not what was kept')
  return { size: place.size, content }
}

/** The first `bytes` bytes of a blob, or all of it; a large file is neither read nor unpacked to its end for them. */
export async function readBlobStart(tx: OrgTx, objects: SegmentReader, importId: string, sha: string, bytes: number): Promise<{ size: number; content: Uint8Array } | null> {
  const place = await blobPlace(tx, importId, sha)
  if (!place) return null
  let packed = place.data
  if (!packed) {
    const head = packEntryHead('blob', place.size).byteLength
    // packed bytes that cannot be made smaller unpack to a little less than they are
    const length = Math.min(place.length! - head, bytes + Math.ceil(bytes / 1_000) + 1_024)
    packed = new Uint8Array(await new Response(await objects.read(tx.orgId, place.objectId!, { range: { offset: place.at! + head, length } })).arrayBuffer())
  }
  const unpacking = createInflate({ finishFlush: constants.Z_SYNC_FLUSH })
  unpacking.end(packed)
  const pieces: Uint8Array[] = []
  let size = 0
  for await (const piece of unpacking as AsyncIterable<Uint8Array>) {
    pieces.push(piece)
    size += piece.byteLength
    if (size >= bytes) break
  }
  return { size: place.size, content: new Uint8Array(Buffer.concat(pieces).subarray(0, bytes)) }
}
