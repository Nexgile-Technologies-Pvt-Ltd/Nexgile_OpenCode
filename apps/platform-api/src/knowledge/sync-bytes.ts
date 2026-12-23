/**
 * The bytes of one original on their way from a connector to the object store (SRC-5 step 3). At most one part is in
 * memory: an original that fits in it is stored only when its SHA-256 is not the one we hold, and a larger one goes to the
 * store part by part while it is read, and is dropped again when it turns out to be the same. Of a source that keeps the
 * text only (SRC-11) none of it goes to the store: it is read for its SHA-256, and kept in memory while it is small.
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

/** Hands the body over piece by piece; answers its size and its SHA-256. */
async function eachPiece(body: ReadableStream<Uint8Array>, opts: Pick<ReceiveOptions, 'maxBytes' | 'signal'>, take: (piece: Uint8Array) => void | Promise<void>): Promise<{ sizeBytes: number; sha256: string }> {
  const hash = createHash('sha256')
  const reader = body.getReader()
  let total = 0
  try {
    for (;;) {
      const { value, done } = await orAborted(reader.read(), opts.signal)
      if (done) break
      if (value.byteLength === 0) continue
      total += value.byteLength
      if (total > opts.maxBytes) throw new ConnectorError('too_large')
      hash.update(value)
      bodyBytesMoved(value.byteLength)
      await take(value)
    }
    return { sizeBytes: total, sha256: hash.digest('hex') }
  } catch (err) {
    await reader.cancel().catch(() => undefined)
    throw err
  }
}

/** SRC-11: reads the whole body and stores none of it. `bytes`: all of it, unless it is more than `keepBytes`. */
export async function readPast(body: ReadableStream<Uint8Array>, opts: Pick<ReceiveOptions, 'maxBytes' | 'signal'> & { keepBytes: number }): Promise<{ sizeBytes: number; sha256: string; bytes: Uint8Array | null }> {
  let kept: Uint8Array[] | null = []
  let size = 0
  const read = await eachPiece(body, opts, (piece) => {
    size += piece.byteLength
    if (size > opts.keepBytes) kept = null
    kept?.push(piece)
  })
  return { ...read, bytes: kept && Buffer.concat(kept) }
}

/** Reads the whole body. Whatever fails, nothing of it stays in the store. */
export async function receive(objects: SyncObjects, body: ReadableStream<Uint8Array>, opts: ReceiveOptions): Promise<Received> {
  const partBytes = opts.partBytes ?? SYNC_PART_BYTES
  let buffered: Uint8Array[] = []
  let size = 0
  const sent: Pick<Received, 'upload'> = { upload: null }
  try {
    const read = await eachPiece(body, opts, async (piece) => {
      buffered.push(piece)
      size += piece.byteLength
      if (size < partBytes) return
      const upload = (sent.upload ??= { ref: await objects.beginServerUpload({ orgId: opts.orgId, class: 'knowledge', contentType: opts.contentType }), parts: 0 })
      await objects.putServerPart(upload.ref, upload.parts + 1, Buffer.concat(buffered), size)
      upload.parts++
      buffered = []
      size = 0
    })
    return { ...read, rest: Buffer.concat(buffered), ...sent }
  } catch (err) {
    if (sent.upload) await objects.abortServerUpload(sent.upload.ref).catch(() => undefined)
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
