/**
 * Object storage (PLT-17 step 3): one interface over the S3-compatible service (`s3`), a folder (`fs`, development and
 * test) and memory (`memory`, unit tests). Every other module goes through `ObjectsService` (M2), never through a store.
 *
 * - Two buckets by role: `objects` (lasting objects, versioned) and `exports` (short-lived objects, not versioned).
 * - `put` computes the SHA-256 while it streams; `deleteObject` and `deletePrefix` remove every version, so a delete is
 *   real in a versioned bucket; `deletePrefix` pages 1,000 keys at a time and can be run again after a crash.
 * - `presignPut` binds the content type and length into the signature (a different body or type is refused by the
 *   storage service); `presignGet` always answers as an attachment with the given name and type.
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
  readonly driver: 's3' | 'fs' | 'memory'
  put(bucket: BucketName, key: string, body: ReadableStream<Uint8Array> | Uint8Array, meta: { contentType: string; sizeBytes?: number }): Promise<PutResult>
  /** The current version's bytes, or null when the key does not exist. `versionId` reads that version. */
  get(bucket: BucketName, key: string, opts?: { versionId?: string }): Promise<ReadableStream<Uint8Array> | null>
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
   * missing key is fine and a missing bucket, a refusal or no answer is a problem naming the bucket.
   */
  check(bucket: BucketName): Promise<{ ok: true } | { ok: false; problem: string }>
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
  const clean = sanitizeFileName(downloadName)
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
