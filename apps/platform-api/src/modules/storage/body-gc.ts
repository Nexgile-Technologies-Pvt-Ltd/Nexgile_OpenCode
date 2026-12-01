/**
 * Bun 1.3.10 frees the buffers of request and response bodies only when its collector runs, and with a heap the size
 * of platform-api's it lets hundreds of MB of finished pieces wait for it; a collection it only schedules
 * (`Bun.gc(false)`) does not free them in time. After every `GC_EVERY_BYTES` of large bodies the process moves (WEB-14's
 * transfer routes, and `storage.verify` reading an upload whole), it runs a full collection (`Bun.gc(true)`, about
 * 25 ms, at most about 50 ms, measured with four imports and four exports at once), which keeps what those eight
 * transfers add to the process near 30 MB above an idle process that has moved files before, and near 50 MB above a
 * fresh one (file-transfers.integration.ts measures it; a scheduled collection every 4 MiB left about 90 MB). Without
 * it, the check of one 300 MB upload through the s3 driver grew the process by about 100 MB. The pause is the price:
 * about 1.5 ms per MB moved, paid only while files move.
 */
export const GC_EVERY_BYTES = 16 * 1024 * 1024

let movedSinceGc = 0

/** Counts body bytes moved; every `GC_EVERY_BYTES` runs a full collection. */
export function bodyBytesMoved(bytes: number): void {
  movedSinceGc += bytes
  if (movedSinceGc < GC_EVERY_BYTES) return
  movedSinceGc = 0
  Bun.gc(true)
}
