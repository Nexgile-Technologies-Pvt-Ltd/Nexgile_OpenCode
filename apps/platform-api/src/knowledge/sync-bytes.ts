/**
 * The bytes of one original on their way from a connector to the object store (SRC-5 step 3). At most one part is in
 * memory: an original that fits in it is stored only when its SHA-256 is not the one we hold, and a larger one goes to the
 * store part by part while it is read, and is dropped again when it turns out to be the same.
 */
import { createHash } from 'node:crypto'
import { bodyBytesMoved } from '../modules/storage/body-gc.ts'
import type { ObjectsService, ServerUploadRef } from '../modules/storage/objects-service.ts'
import { ConnectorError } from './connectors/connector.ts'

/** Above the store's smallest part (5 MiB). */
export const SYNC_PART_BYTES = 8 * 1024 * 1024

export type SyncObjects = Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload'>

export interface Received {
  sizeBytes: number
  sha256: string
  /** Everything after the parts that are stored already; empty when they are all of it. */
  rest: Uint8Array
  upload: { ref: ServerUploadRef; parts: number } | null
}

/** Settles with `promise`, or fails as soon as `signal` is aborted, also when a connector does not listen to it. */
export async function orAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let onAbort: () => void = () => undefined
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([promise, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

export interface ReceiveOptions {
  orgId: string
  contentType: string
  /** More bytes than this: `too_large`. */
  maxBytes: number
  signal: AbortSignal
  partBytes?: number
}

/** Reads the whole body. Whatever fails, nothing of it stays in the store. */
export async function receive(objects: SyncObjects, body: ReadableStream<Uint8Array>, opts: ReceiveOptions): Promise<Received> {
  const partBytes = opts.partBytes ?? SYNC_PART_BYTES
  const hash = createHash('sha256')
  const reader = body.getReader()
  let buffered: Uint8Array[] = []
  let size = 0
  let total = 0
  let upload: Received['upload'] = null
  try {
    for (;;) {
      const { value, done } = await orAborted(reader.read(), opts.signal)
      if (done) break
      if (value.byteLength === 0) continue
      total += value.byteLength
      if (total > opts.maxBytes) throw new ConnectorError('too_large')
      hash.update(value)
      bodyBytesMoved(value.byteLength)
      buffered.push(value)
      size += value.byteLength
      if (size < partBytes) continue
      upload ??= { ref: await objects.beginServerUpload({ orgId: opts.orgId, class: 'knowledge', contentType: opts.contentType }), parts: 0 }
      await objects.putServerPart(upload.ref, upload.parts + 1, Buffer.concat(buffered), size)
      upload.parts++
      buffered = []
      size = 0
    }
    return { sizeBytes: total, sha256: hash.digest('hex'), rest: Buffer.concat(buffered), upload }
  } catch (err) {
    await reader.cancel().catch(() => undefined)
    if (upload) await objects.abortServerUpload(upload.ref).catch(() => undefined)
    throw err
  }
}

/** Sends what `receive` still holds, so that `finishServerUpload` can join the parts. */
export async function storeRest(objects: SyncObjects, got: Received, opts: { orgId: string; contentType: string }): Promise<{ ref: ServerUploadRef; parts: number }> {
  const upload = got.upload ?? { ref: await objects.beginServerUpload({ orgId: opts.orgId, class: 'knowledge', contentType: opts.contentType }), parts: 0 }
  got.upload = upload
  if (got.rest.byteLength > 0) {
    await objects.putServerPart(upload.ref, upload.parts + 1, got.rest, got.rest.byteLength)
    upload.parts++
  }
  return upload
}
