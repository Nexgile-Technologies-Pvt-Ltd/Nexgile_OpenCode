/**
 * Object storage (PLT-17 step 3): one interface over the S3-compatible service (`s3`), Google Cloud Storage (`gcs`,
 * PLT-19), Azure Blob Storage (`azure-blob`, PLT-19), a folder (`fs`, development and test) and memory (`memory`, unit
 * tests). Every other module goes through
 * `ObjectsService` (M2), never through a store.
 *
 * - Two buckets by role: `objects` (lasting objects, versioned) and `exports` (short-lived objects, not versioned).
 * - `put` computes the SHA-256 while it streams; `deleteObject` and `deletePrefix` remove every version, so a delete is
 *   real in a versioned bucket; `deletePrefix` pages 1,000 keys at a time and can be run again after a crash.
 * - `presignPut` binds the content type and length into the signature where the service can (`s3`, `gcs`, the local
 *   drivers: a different body or type is refused by the storage service; an Azure SAS cannot bind request headers,
 *   and ObjectsService's `storage.verify` rejects what does not match for every driver); `presignGet` always answers
 *   as an attachment with the given name and type.
 * - Every call has a time limit and fails with `ObjectStoreUnavailableError` (routes answer 503, jobs retry).
 * Store errors never carry a signed URL or a credential.
 */

export type BucketName = 'objects' | 'exports'

export const BUCKET_NAMES: readonly BucketName[] = ['objects', 'exports']

export interface ObjectHead {
  sizeBytes: number
  contentType: string | null
  etag: string
  versionId?: string
}

export interface PutResult {
  sizeBytes: number
  /** Lower-case hex SHA-256 of the bytes stored. */
  sha256: string
  versionId?: string
}

export interface ObjectStore {
  readonly driver: 's3' | 'gcs' | 'azure-blob' | 'fs' | 'memory'
  put(bucket: BucketName, key: string, body: ReadableStream<Uint8Array> | Uint8Array, meta: { contentType: string; sizeBytes?: number }): Promise<PutResult>
  /**
   * The current version's bytes, or null when the key does not exist. `versionId` reads that version; `range` reads
   * `length` bytes from `offset` (fewer at the end of the object; WEB-14 reads a large object in bounded pieces).
   */
  get(bucket: BucketName, key: string, opts?: { versionId?: string; range?: ByteRange }): Promise<ReadableStream<Uint8Array> | null>
  head(bucket: BucketName, key: string): Promise<ObjectHead | null>
  /** Remove the key with every version (and delete marker). */
  deleteObject(bucket: BucketName, key: string): Promise<{ deletedVersions: number }>
  /** `deleteObject` for many keys at once (storage.sweep): every version of each; throws when any delete is refused. */
  deleteKeys(bucket: BucketName, keys: readonly string[]): Promise<{ deletedVersions: number }>
  /** Remove every key under `prefix` with every version, in pages. */
  deletePrefix(bucket: BucketName, prefix: string): Promise<{ deletedObjects: number; deletedVersions: number }>
  /** Keys under `prefix` (current versions), at most `limit` (default 1,000). */
  list(bucket: BucketName, prefix: string, opts?: { limit?: number }): Promise<string[]>
  presignPut(bucket: BucketName, key: string, opts: { expiresInSeconds: number; contentType: string; sizeBytes: number }): Promise<{ url: string; headers: Record<string, string> }>
  presignGet(bucket: BucketName, key: string, opts: { expiresInSeconds: number; downloadName: string; contentType: string; versionId?: string }): Promise<{ url: string }>
  /**
   * Whether the bucket answers (startup and the `object_storage` readiness check): a read of `MARKER_KEY`, where a
   * missing key is fine and a missing bucket, a refusal or no answer is a problem naming the bucket. `isAway`: the store itself answered that it has
   * trouble or too much to do (5xx, 429), so nothing here is set wrong and it comes back by itself.
   */
  check(bucket: BucketName): Promise<{ ok: true } | { ok: false; problem: string; isAway?: true }>
  /**
   * A write in parts (WEB-14): each part arrives in its own request, so no request holds more than one part. Parts
   * are numbered from 1 and every part but the last has at least `MULTIPART_MIN_PART_BYTES` (the S3 rule); writing a
   * part again replaces it. Nothing is visible under `key` until `completeMultipart`; `abortMultipart` drops the parts
   * (S3's lifecycle rule also aborts an upload left incomplete for a day, `bucket-check.ts`).
   */
  createMultipart(bucket: BucketName, key: string, meta: { contentType: string }): Promise<{ uploadId: string }>
  /**
   * Stores part `partNumber` (at most `MULTIPART_MAX_PART_BYTES`): `body` must have exactly `sizeBytes` bytes, or the
   * call throws `PartLengthError` and keeps nothing of it (the part's earlier copy, if any, may be gone too). The
   * local drivers stream it to the part; `s3` gathers it first (`s3-store.ts` says why).
   */
  uploadPart(bucket: BucketName, key: string, uploadId: string, partNumber: number, body: ReadableStream<Uint8Array> | Uint8Array, sizeBytes: number): Promise<void>
  /** Joins parts 1..`partCount` into the object; `MultipartIncompleteError` when one is missing or the upload is gone. */
  completeMultipart(bucket: BucketName, key: string, uploadId: string, partCount: number): Promise<{ sizeBytes: number; versionId?: string }>
  /** Drops the parts of an upload; an upload that is already gone is fine. */
  abortMultipart(bucket: BucketName, key: string, uploadId: string): Promise<void>
}

/** `length` bytes from `offset` (both whole numbers; `length` at least 1). */
export interface ByteRange {
  offset: number
  length: number
}

/** S3's smallest part (all but the last); the stores check the same rule so a test on `fs` fails like S3 would. */
export const MULTIPART_MIN_PART_BYTES = 5 * 1024 * 1024
/** S3's largest part number. */
export const MULTIPART_MAX_PARTS = 10_000
/** The largest part this service writes: the `s3` driver holds a part in memory while it sends it (WEB-14 sends 5 MiB). */
export const MULTIPART_MAX_PART_BYTES = 64 * 1024 * 1024

/** A multipart upload cannot be completed: a part is missing (or too small), or the upload is gone. */
export class MultipartIncompleteError extends Error {
  constructor(readonly reason: 'part_missing' | 'part_too_small' | 'upload_gone') {
    super(`multipart upload cannot be completed: ${reason}`)
    this.name = 'MultipartIncompleteError'
  }
}

/** A part's body had another length than the caller said. */
export class PartLengthError extends Error {
  constructor(readonly expectedBytes: number) {
    super(`a part must be ${expectedBytes} bytes long`)
    this.name = 'PartLengthError'
  }
}

/** Checks a part number, and an upload id as a driver hands them out (no path or URL characters). */
/** What `check` adds to a problem when the store answered that it has trouble of its own, or too much to do. */
export const awayOf = (status: number): { isAway?: true } => (status >= 500 || status === 429 ? { isAway: true } : {})

export function assertPart(uploadId: string, partNumber: number): void {
  if (!/^[A-Za-z0-9._~=+/-]{1,1024}$/.test(uploadId) || uploadId.includes('..')) throw new TypeError('object store: an upload id is a driver token')
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MULTIPART_MAX_PARTS) throw new TypeError('object store: a part number is 1 to 10,000')
}

/** Checks a part's declared length: a whole number from 0 to `MULTIPART_MAX_PART_BYTES`. */
export function assertPartSize(sizeBytes: number): void {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0 || sizeBytes > MULTIPART_MAX_PART_BYTES) throw new TypeError('object store: a part is 0 to 64 MiB long')
}

export function assertRange(range: ByteRange | undefined): void {
  if (range === undefined) return
  if (!Number.isSafeInteger(range.offset) || range.offset < 0 || !Number.isSafeInteger(range.length) || range.length < 1) {
    throw new TypeError('object store: a range is a whole offset of 0 or more and a length of 1 or more')
  }
}

/** The storage service could not be reached in time, or answered an error that is not about the request. */
export class ObjectStoreUnavailableError extends Error {
  constructor(
    readonly op: string,
    readonly bucket: BucketName,
    /** The S3 error code or a short reason, never a URL or a credential. */
    readonly reason: string,
    options?: { cause?: unknown },
  ) {
    super(`object storage ${op} on the ${bucket} bucket failed: ${reason}`, options)
    this.name = 'ObjectStoreUnavailableError'
  }
}

/** Time limits of store calls (PLT-17 step 3, Proposed): metadata calls 30 s; a stream that moves no byte for 60 s. */
export const STORE_CALL_TIMEOUT_MS = 30_000
export const STORE_STREAM_IDLE_MS = 60_000

/** Keys this service writes: `orgs/<uuid>/<class>/<uuid>`, `users/<uuid>/personal_export/<uuid>`, or the marker. */
export const OBJECT_KEY = /^(?:orgs|users)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[a-z_]{1,40}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A key every startup check reads (a missing key still proves the bucket answers). */
export const MARKER_KEY = '.nexgile-marker'

/** Keys and prefixes are built by this service from ids only; anything else is a programming error. */
export function assertKey(key: string): void {
  if (key !== MARKER_KEY && !/^[a-z0-9_./-]{1,512}$/.test(key)) throw new TypeError('object store: a key holds only a-z, 0-9, _ . / -')
  if (key.split('/').some((part) => part === '..' || part === '.')) throw new TypeError('object store: a key has no . or .. segments')
}

export function assertPrefix(prefix: string): void {
  assertKey(prefix.replace(/\/$/, '') || 'x')
  if (!prefix.endsWith('/')) throw new TypeError('object store: a prefix ends with /')
  if (prefix.split('/').filter(Boolean).length < 2) throw new TypeError('object store: a prefix names an owner (orgs/<id>/ or deeper)')
}

/** `attachment; filename="<ascii>"; filename*=UTF-8''<encoded>` for a download name (control characters removed). */
export function contentDisposition(downloadName: string): string {
  const clean = sanitizeFileName(downloadName.toWellFormed())
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
}

/**
 * A person's file name as it may be shown and offered for download: no path (the part after the last / or \), no
 * control or bidirectional-override characters, at most 255 characters, `download` when nothing is left.
 */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\u0000-\u001f\u007f\u0080-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()
  const cut = [...cleaned].slice(0, 255).join('')
  return cut === '' || cut === '.' || cut === '..' ? 'download' : cut
}
