/**
 * The `gcs` driver (PLT-19 step 2): Google Cloud Storage through its JSON API, with workload identity and no static
 * key. `NEXGILE_CLOUD=gcp` makes it the default.
 *
 * - Credentials (`metadataCredentials`): an access token from the GKE metadata server (the Kubernetes service
 *   account's Google service account), kept until five minutes before it expires; signed URLs are signed by that
 *   service account through the IAM Credentials `signBlob` call (it needs `iam.serviceAccounts.signBlob` on itself).
 * - `put`: an array in one media upload; a stream as a resumable upload in chunks of `UPLOAD_CHUNK_BYTES` (a multiple of
 *   256 KiB, as GCS wants), so no more than about one chunk is held; the SHA-256 is computed while it streams.
 *   `versionId` is the object's generation.
 * - `get`: `alt=media`, a range or a whole object as ranges pinned to the first answer's generation (`store-http.ts`).
 * - `deleteObject`, `deleteKeys`, `deletePrefix`: every generation is listed (`versions=true`) and deleted by its
 *   generation, which deletes it for good in a versioned bucket.
 * - Multipart (WEB-14): GCS has no S3-style parts in its JSON API, and a resumable upload takes its bytes in order
 *   only, while parts arrive in any order and may be written again. So each part is an object under
 *   `.uploads/<upload id>/`, next to the upload's `meta` object (its key and type), and `completeMultipart` joins them
 *   with `compose` (32 objects at a time, in a tree) and then deletes the folder. `bucket-check.ts` expects a lifecycle
 *   rule that deletes what an upload left under `.uploads/` after a day.
 * - `presignPut` and `presignGet`: V4 signed URLs on the XML API (`gcs-sign.ts`). A PUT signs its content type and
 *   `x-goog-content-length-range: <n>,<n>`, so another type or length is refused; the browser sends both headers,
 *   which the bucket's CORS rule must allow.
 *
 * Every call has a time limit and fails with `ObjectStoreUnavailableError`, whose reason is a GCS error reason or a
 * short code: never a URL (a resumable session or a signed URL), a token or a signature.
 */
import { createHash, randomUUID } from 'node:crypto'
import {
  assertKey,
  awayOf,
  assertPart,
  assertPartSize,
  assertPrefix,
  assertRange,
  contentDisposition,
  MARKER_KEY,
  MULTIPART_MIN_PART_BYTES,
  MultipartIncompleteError,
  ObjectStoreUnavailableError,
  PartLengthError,
  STORE_CALL_TIMEOUT_MS,
  STORE_STREAM_IDLE_MS,
  type BucketName,
  type ObjectHead,
  type ObjectStore,
} from './object-store.ts'
import { signV4 } from './gcs-sign.ts'
import { GET_RANGE_BYTES, emptyStream, fetchReasonOf, guardedBody, partBytes, readWhole, readWithin } from './store-http.ts'

export const GCS_ENDPOINT = 'https://storage.googleapis.com'
export const GCE_METADATA_ORIGIN = 'http://metadata.google.internal'
export const IAM_CREDENTIALS_ENDPOINT = 'https://iamcredentials.googleapis.com'

/** The chunk of a resumable upload (a multiple of 256 KiB): the most a streamed `put` holds at a time. */
export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024
const QUARTER_MIB = 256 * 1024
/** Where multipart uploads keep their parts until they are joined (`bucket-check.ts` checks its lifecycle rule). */
export const GCS_UPLOADS_PREFIX = '.uploads/'
/** The most objects one `compose` joins. */
const COMPOSE_MAX_SOURCES = 32
/** Deletes sent at once. */
const DELETE_CONCURRENCY = 8

/** Where the driver's token and signatures come from. Implementations throw `GcsCredentialError`. */
export interface GcsCredentials {
  /** An OAuth access token for Cloud Storage. */
  token(): Promise<string>
  /** The service account that signs URLs. */
  email(): Promise<string>
  /** That service account's RSA-SHA256 signature over `payload`. */
  sign(payload: string): Promise<Uint8Array>
}

/** A token or signature could not be had; `reason` is a short code (never a token, URL or response body). */
export class GcsCredentialError extends Error {
  constructor(readonly reason: string) {
    super(`gcs credentials: ${reason}`)
    this.name = 'GcsCredentialError'
  }
}

/**
 * Workload identity (GKE): tokens and the service account's email from the metadata server, signatures from IAM
 * Credentials `signBlob`. `serviceAccount` names the signing account when it is not the metadata server's default one.
 */
export function metadataCredentials(opts: { metadataOrigin?: string; iamEndpoint?: string; serviceAccount?: string | null; timeoutMs?: number; now?: () => number }): GcsCredentials {
  const metadata = (opts.metadataOrigin ?? GCE_METADATA_ORIGIN).replace(/\/+$/, '')
  const iam = (opts.iamEndpoint ?? IAM_CREDENTIALS_ENDPOINT).replace(/\/+$/, '')
  const timeoutMs = opts.timeoutMs ?? STORE_CALL_TIMEOUT_MS
  const now = opts.now ?? Date.now
  let cached: { token: string; until: number } | null = null
  let pending: Promise<string> | null = null
  let email: string | null = opts.serviceAccount ?? null

  const get = async (what: string, path: string): Promise<Response> => {
    try {
      return await fetch(`${metadata}/computeMetadata/v1/instance/service-accounts/default/${path}`, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(timeoutMs) })
    } catch (err) {
      throw new GcsCredentialError(`${what}_${fetchReasonOf(err)}`)
    }
  }
  const fetchToken = async (): Promise<string> => {
    const res = await get('metadata_token', 'token')
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined)
      throw new GcsCredentialError(`metadata_token_status_${res.status}`)
    }
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null
    if (typeof body?.access_token !== 'string' || body.access_token === '' || typeof body.expires_in !== 'number') throw new GcsCredentialError('metadata_token_malformed')
    // Kept until five minutes before it expires (half its life when it lives less than ten).
    const keepSeconds = body.expires_in > 600 ? body.expires_in - 300 : body.expires_in / 2
    cached = { token: body.access_token, until: now() + keepSeconds * 1000 }
    return body.access_token
  }
  const token = async (): Promise<string> => {
    if (cached && now() < cached.until) return cached.token
    pending ??= fetchToken().finally(() => {
      pending = null
    })
    return pending
  }
  return {
    token,
    async email() {
      if (email) return email
      const res = await get('metadata_email', 'email')
      const text = res.status === 200 ? (await res.text()).trim() : ''
      if (res.status !== 200) await res.body?.cancel().catch(() => undefined)
      if (!/^[^\s@/]{1,128}@[A-Za-z0-9.-]{1,253}$/.test(text)) throw new GcsCredentialError(res.status === 200 ? 'metadata_email_malformed' : `metadata_email_status_${res.status}`)
      email = text
      return email
    },
    async sign(payload) {
      const account = await this.email()
      const bearer = await token()
      let res: Response
      try {
        res = await fetch(`${iam}/v1/projects/-/serviceAccounts/${encodeURIComponent(account)}:signBlob`, {
          method: 'POST',
          headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
          body: JSON.stringify({ payload: Buffer.from(payload).toString('base64') }),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (err) {
        throw new GcsCredentialError(`sign_${fetchReasonOf(err)}`)
      }
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => undefined)
        throw new GcsCredentialError(`sign_status_${res.status}`)
      }
      const body = (await res.json().catch(() => null)) as { signedBlob?: unknown } | null
      if (typeof body?.signedBlob !== 'string' || body.signedBlob === '') throw new GcsCredentialError('sign_malformed')
      return new Uint8Array(Buffer.from(body.signedBlob, 'base64'))
    },
  }
}

export interface GcsStoreConfig {
  /** The JSON and XML API origin (default `GCS_ENDPOINT`; fake-gcs-server in tests). */
  endpoint: string | null
  /** The origin of signed URLs, reachable from browsers (default: `endpoint`). */
  publicEndpoint: string | null
  buckets: Readonly<Record<BucketName, string>>
  credentials: GcsCredentials
  /** Time limits (tests lower them). */
  callTimeoutMs?: number
  streamIdleMs?: number
  /** The size of each range a whole read is made of (`GET_RANGE_BYTES`). */
  getRangeBytes?: number
  /** The chunk of a resumable upload (`UPLOAD_CHUNK_BYTES`; a multiple of 256 KiB). */
  uploadChunkBytes?: number
  /** The clock of signed URLs (tests). */
  now?: () => Date
  /** The most objects one `compose` joins (32, GCS's limit; tests lower it to build a tree from few parts). */
  composeMaxSources?: number
}

/** The fields of a GCS object resource this driver reads. */
interface GcsObject {
  name?: string
  generation?: string
  size?: string
  contentType?: string
  etag?: string
}

/** The GCS error reason of a failed JSON API answer (`error.errors[0].reason`), else `status_<n>`. */
async function errorCodeOf(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  let reason: unknown
  try {
    reason = (JSON.parse(text.slice(0, 8192)) as { error?: { errors?: Array<{ reason?: unknown }> } })?.error?.errors?.[0]?.reason
  } catch {
    reason = undefined
  }
  return typeof reason === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(reason) ? reason : `status_${res.status}`
}

const credentialReason = (err: unknown) => (err instanceof GcsCredentialError ? `credentials_${err.reason}` : 'credentials_error')

/** `?a=b&c=d` from the defined entries, or nothing. */
function qs(query: Record<string, string | undefined> = {}): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) if (v !== undefined) p.set(k, v)
  const s = p.toString()
  return s ? `?${s}` : ''
}

async function eachLimited<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length) await fn(items[next++] as T)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

export function createGcsStore(config: GcsStoreConfig): ObjectStore {
  const callTimeout = config.callTimeoutMs ?? STORE_CALL_TIMEOUT_MS
  const idleMs = config.streamIdleMs ?? STORE_STREAM_IDLE_MS
  const rangeBytes = config.getRangeBytes ?? GET_RANGE_BYTES
  const chunkBytes = config.uploadChunkBytes ?? UPLOAD_CHUNK_BYTES
  if (!Number.isInteger(chunkBytes) || chunkBytes < QUARTER_MIB || chunkBytes % QUARTER_MIB !== 0) throw new RangeError('gcs: the upload chunk is a multiple of 256 KiB')
  const endpoint = (config.endpoint ?? GCS_ENDPOINT).replace(/\/+$/, '')
  const endpointOrigin = new URL(endpoint).origin
  const publicOrigin = (config.publicEndpoint ?? endpoint).replace(/\/+$/, '')
  const creds = config.credentials
  const now = config.now ?? (() => new Date())
  const composeMax = Math.min(COMPOSE_MAX_SOURCES, config.composeMaxSources ?? COMPOSE_MAX_SOURCES)
  const name = (bucket: BucketName) => config.buckets[bucket]
  const objectUrl = (bucket: BucketName, object: string, query?: Record<string, string | undefined>) =>
    `${endpoint}/storage/v1/b/${encodeURIComponent(name(bucket))}/o/${encodeURIComponent(object)}${qs(query)}`
  const listUrl = (bucket: BucketName, query: Record<string, string | undefined>) => `${endpoint}/storage/v1/b/${encodeURIComponent(name(bucket))}/o${qs(query)}`
  const uploadUrl = (bucket: BucketName, query: Record<string, string | undefined>) => `${endpoint}/upload/storage/v1/b/${encodeURIComponent(name(bucket))}/o${qs(query)}`

  /**
   * One authorised request; `read` takes the answer inside the time limit (`callTimeout`, which also covers reading
   * it). Failures carry a reason only: no cause, since Bun's fetch errors carry the URL.
   */
  async function request<T>(op: string, bucket: BucketName, url: string, init: { method?: string; headers?: Record<string, string>; body?: Uint8Array | string }, read: (res: Response) => Promise<T>): Promise<T> {
    let token: string
    try {
      token = await creds.token()
    } catch (err) {
      throw new ObjectStoreUnavailableError(op, bucket, credentialReason(err))
    }
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), callTimeout)
    try {
      const res = await fetch(url, { method: init.method ?? 'GET', headers: { ...init.headers, authorization: `Bearer ${token}` }, ...(init.body !== undefined ? { body: init.body } : {}), signal: ctrl.signal })
      return await read(res)
    } catch (err) {
      if (err instanceof ObjectStoreUnavailableError || err instanceof MultipartIncompleteError) throw err
      throw new ObjectStoreUnavailableError(op, bucket, ctrl.signal.aborted ? 'timeout' : fetchReasonOf(err))
    } finally {
      clearTimeout(timer)
    }
  }

  /** The answer's JSON when its status is `ok` (200 by default), else the GCS reason as an error. */
  const json =
    <T>(op: string, bucket: BucketName, ok: readonly number[] = [200]) =>
    async (res: Response): Promise<T> => {
      if (!ok.includes(res.status)) throw new ObjectStoreUnavailableError(op, bucket, await errorCodeOf(res))
      return (await res.json()) as T
    }

  /** A media GET whose body is left to the caller (`guardedBody` guards it); `callTimeout` bounds the wait for headers. */
  async function fetchMedia(op: string, bucket: BucketName, object: string, opts: { generation?: string; range?: { offset: number; length: number } }): Promise<Response> {
    let token: string
    try {
      token = await creds.token()
    } catch (err) {
      throw new ObjectStoreUnavailableError(op, bucket, credentialReason(err))
    }
    const headers: Record<string, string> = { authorization: `Bearer ${token}` }
    if (opts.range) headers.range = `bytes=${opts.range.offset}-${opts.range.offset + opts.range.length - 1}`
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), callTimeout)
    try {
      return await fetch(objectUrl(bucket, object, { alt: 'media', generation: opts.generation }), { headers, signal: ctrl.signal })
    } catch (err) {
      throw new ObjectStoreUnavailableError(op, bucket, ctrl.signal.aborted ? 'timeout' : fetchReasonOf(err))
    } finally {
      clearTimeout(timer)
    }
  }

  /** An object written in one request (`uploadType=media`). */
  const uploadMedia = (op: string, bucket: BucketName, object: string, bytes: Uint8Array | string, contentType: string) =>
    request(op, bucket, uploadUrl(bucket, { uploadType: 'media', name: object }), { method: 'POST', headers: { 'content-type': contentType }, body: bytes }, json<GcsObject>(op, bucket))

  /**
   * A stream as a resumable upload: chunks of `chunkBytes` with `Content-Range: bytes a-b/*`, the last with the total.
   * The service says how much it kept (308 and `Range`); what it did not keep is sent again. A failure cancels the
   * session (its URL is a credential: it is in no error).
   */
  async function uploadResumable(bucket: BucketName, key: string, body: ReadableStream<Uint8Array>, contentType: string, hash: ReturnType<typeof createHash>): Promise<{ object: GcsObject; size: number }> {
    const reader = body.getReader()
    let session: string | null = null
    try {
      session = await request(
        'put',
        bucket,
        uploadUrl(bucket, { uploadType: 'resumable', name: key }),
        { method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': contentType }, body: JSON.stringify({ name: key, contentType }) },
        async (res) => {
          if (res.status !== 200) throw new ObjectStoreUnavailableError('put', bucket, await errorCodeOf(res))
          await res.body?.cancel().catch(() => undefined)
          const location = res.headers.get('location') ?? ''
          let origin = ''
          try {
            origin = new URL(location).origin
          } catch {
            origin = ''
          }
          // The session must be on the service this driver talks to: bytes and the token go nowhere else.
          if (origin !== endpointOrigin) throw new ObjectStoreUnavailableError('put', bucket, 'session_elsewhere')
          return location
        },
      )
      const url = session
      const queue: Uint8Array[] = []
      let queued = 0
      let acked = 0
      let total = 0
      const take = (n: number): Uint8Array => {
        const out = new Uint8Array(n)
        let at = 0
        while (at < n) {
          const head = queue[0] as Uint8Array
          const k = Math.min(head.byteLength, n - at)
          out.set(head.subarray(0, k), at)
          at += k
          if (k === head.byteLength) queue.shift()
          else queue[0] = head.subarray(k)
        }
        queued -= n
        return out
      }
      /** Sends `bytes` from `acked`; null until the last chunk, then the object. */
      const send = async (bytes: Uint8Array, last: boolean): Promise<GcsObject | null> => {
        const range = bytes.byteLength > 0 ? `bytes ${acked}-${acked + bytes.byteLength - 1}/${last ? total : '*'}` : `bytes */${total}`
        const answer = await request('put', bucket, url, { method: 'PUT', headers: { 'content-range': range }, body: bytes }, async (res) => {
          if (res.status === 200 || res.status === 201) return { object: (await res.json()) as GcsObject, kept: acked + bytes.byteLength }
          if (res.status !== 308) throw new ObjectStoreUnavailableError('put', bucket, await errorCodeOf(res))
          await res.body?.cancel().catch(() => undefined)
          const m = /^bytes=0-(\d+)$/.exec(res.headers.get('range') ?? '')
          return { object: null, kept: m ? Number(m[1]) + 1 : 0 }
        })
        if (answer.object) return answer.object
        if (answer.kept < acked || answer.kept > acked + bytes.byteLength) throw new ObjectStoreUnavailableError('put', bucket, 'bad_range')
        // What the service did not keep goes first in the next chunk.
        if (answer.kept < acked + bytes.byteLength) {
          const rest = bytes.subarray(answer.kept - acked)
          queue.unshift(rest)
          queued += rest.byteLength
        }
        if (answer.kept === acked && bytes.byteLength > 0 && !last) throw new ObjectStoreUnavailableError('put', bucket, 'no_progress')
        acked = answer.kept
        return null
      }
      for (;;) {
        const chunk = await readWithin(reader, 'put', bucket, idleMs)
        if (chunk.done) break
        hash.update(chunk.value)
        total += chunk.value.byteLength
        queue.push(chunk.value)
        queued += chunk.value.byteLength
        while (queued >= chunkBytes) await send(take(chunkBytes), false)
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        const object = await send(take(queued), true)
        if (object) return { object, size: total }
      }
      throw new ObjectStoreUnavailableError('put', bucket, 'no_progress')
    } catch (err) {
      await reader.cancel().catch(() => undefined)
      if (session) {
        const url = session
        // GCS answers 499 to a cancelled session.
        await request('put', bucket, url, { method: 'DELETE' }, async (res) => res.body?.cancel()).catch(() => undefined)
      }
      if (err instanceof ObjectStoreUnavailableError) throw err
      throw new ObjectStoreUnavailableError('put', bucket, fetchReasonOf(err))
    }
  }

  type Listed = { items?: GcsObject[]; nextPageToken?: string }
  const listPage = (op: string, bucket: BucketName, query: Record<string, string | undefined>) => request(op, bucket, listUrl(bucket, query), {}, json<Listed>(op, bucket))

  /** Deletes one generation for good; false when it was already gone. */
  const deleteGeneration = (bucket: BucketName, object: string, generation: string) =>
    request('delete_versions', bucket, objectUrl(bucket, object, { generation }), { method: 'DELETE' }, async (res) => {
      if (res.status === 204 || res.status === 200) {
        await res.body?.cancel().catch(() => undefined)
        return true
      }
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined)
        return false
      }
      throw new ObjectStoreUnavailableError('delete_versions', bucket, await errorCodeOf(res))
    })

  /**
   * Every generation of the objects under `prefix` (exactly `prefix` when `exact`; those in `wanted` when given), page
   * by page; `stopAfter` ends the listing once a page goes past that name (listings are in name order).
   */
  async function deleteVersions(bucket: BucketName, prefix: string, opts: { exact?: boolean; wanted?: ReadonlySet<string>; stopAfter?: string } = {}): Promise<{ keys: number; versions: number }> {
    const keys = new Set<string>()
    let versions = 0
    let pageToken: string | undefined
    for (;;) {
      const page = await listPage('list_versions', bucket, { prefix, versions: 'true', maxResults: '1000', pageToken })
      const items = page.items ?? []
      const doomed = items.filter((o) => o.name && o.generation && (opts.exact ? o.name === prefix : true) && (!opts.wanted || opts.wanted.has(o.name)))
      await eachLimited(doomed, DELETE_CONCURRENCY, async (o) => {
        if (await deleteGeneration(bucket, o.name as string, o.generation as string)) {
          keys.add(o.name as string)
          versions++
        }
      })
      if (!page.nextPageToken || (opts.stopAfter !== undefined && items.some((o) => (o.name ?? '') > (opts.stopAfter as string)))) break
      pageToken = page.nextPageToken
    }
    return { keys: keys.size, versions }
  }

  /** The `meta` object of a multipart upload, or `upload_gone` (also when it belongs to another key). */
  const uploadDir = (uploadId: string) => `${GCS_UPLOADS_PREFIX}${uploadId}/`
  const partName = (uploadId: string, n: number) => `${uploadDir(uploadId)}p${String(n).padStart(5, '0')}`
  async function uploadMeta(op: string, bucket: BucketName, uploadId: string, key: string): Promise<{ key: string; contentType: string } | null> {
    const res = await fetchMedia(op, bucket, `${uploadDir(uploadId)}meta`, {})
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined)
      return null
    }
    if (res.status !== 200) throw new ObjectStoreUnavailableError(op, bucket, await errorCodeOf(res))
    const meta = (await res.json().catch(() => null)) as { key?: unknown; contentType?: unknown } | null
    if (typeof meta?.key !== 'string' || typeof meta.contentType !== 'string') throw new ObjectStoreUnavailableError(op, bucket, 'upload_meta_malformed')
    return meta.key === key ? { key: meta.key, contentType: meta.contentType } : null
  }

  /** Joins `sources` (at most 32, in order) into `object`. */
  const compose = (bucket: BucketName, object: string, sources: readonly GcsObject[], contentType: string) =>
    request(
      'multipart_complete',
      bucket,
      `${objectUrl(bucket, object)}/compose`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceObjects: sources.map((s) => ({ name: s.name, generation: s.generation })), destination: { contentType } }) },
      async (res) => {
        // A source that is gone: the upload was aborted meanwhile.
        if (res.status === 404) {
          await res.body?.cancel().catch(() => undefined)
          throw new MultipartIncompleteError('upload_gone')
        }
        return json<GcsObject>('multipart_complete', bucket)(res)
      },
    )

  return {
    driver: 'gcs',

    async put(bucket, key, body, meta) {
      assertKey(key)
      const hash = createHash('sha256')
      if (body instanceof Uint8Array) {
        hash.update(body)
        const object = await uploadMedia('put', bucket, key, body, meta.contentType)
        return { sizeBytes: body.byteLength, sha256: hash.digest('hex'), ...(object.generation ? { versionId: object.generation } : {}) }
      }
      const { object, size } = await uploadResumable(bucket, key, body, meta.contentType, hash)
      return { sizeBytes: size, sha256: hash.digest('hex'), ...(object.generation ? { versionId: object.generation } : {}) }
    },

    async get(bucket, key, opts = {}) {
      assertKey(key)
      assertRange(opts.range)
      if (!opts.range) {
        const versionId = opts.versionId
        return readWhole({
          bucket,
          idleMs,
          rangeBytes,
          ask: (offset, length, generation) => fetchMedia('get', bucket, key, { generation: generation ?? versionId, range: { offset, length } }),
          pinOf: (res) => res.headers.get('x-goog-generation') ?? undefined,
          // A pinned generation that is gone (written again in a bucket without versions, or deleted).
          changedStatuses: [404, 412],
          errorCodeOf,
        })
      }
      const res = await fetchMedia('get', bucket, key, { generation: opts.versionId, range: opts.range })
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined)
        return null
      }
      // A range that starts at or past the end: nothing to read.
      if (res.status === 416) {
        await res.body?.cancel().catch(() => undefined)
        return emptyStream()
      }
      // A whole answer only when it is no longer than the range asked for from 0 (an object shorter than the range).
      const length = Number(res.headers.get('content-length') ?? Number.NaN)
      if (res.status === 200 && opts.range.offset === 0 && length <= opts.range.length) return res.body ? guardedBody(res.body, bucket, idleMs) : emptyStream()
      if (res.status !== 206) throw new ObjectStoreUnavailableError('get', bucket, await errorCodeOf(res))
      return res.body ? guardedBody(res.body, bucket, idleMs) : emptyStream()
    },

    async head(bucket, key) {
      assertKey(key)
      return request('head', bucket, objectUrl(bucket, key), {}, async (res) => {
        if (res.status === 404) {
          await res.body?.cancel().catch(() => undefined)
          return null
        }
        const o = await json<GcsObject>('head', bucket)(res)
        return {
          sizeBytes: Number(o.size ?? 0),
          contentType: o.contentType ?? null,
          etag: o.etag ?? '',
          ...(o.generation ? { versionId: o.generation } : {}),
        } satisfies ObjectHead
      })
    },

    async deleteObject(bucket, key) {
      assertKey(key)
      const r = await deleteVersions(bucket, key, { exact: true })
      return { deletedVersions: r.versions }
    },

    async deleteKeys(bucket, keys) {
      for (const key of keys) assertKey(key)
      // As the s3 driver: keys of one folder are listed together over their common prefix, a folder of few key by key.
      const folders = new Map<string, string[]>()
      for (const key of new Set(keys)) {
        const folder = key.slice(0, key.lastIndexOf('/') + 1)
        folders.set(folder, [...(folders.get(folder) ?? []), key])
      }
      let versions = 0
      for (const list of folders.values()) {
        list.sort()
        if (list.length < 8) {
          for (const key of list) versions += (await deleteVersions(bucket, key, { exact: true })).versions
          continue
        }
        const first = list[0] as string
        const last = list[list.length - 1] as string
        let common = 0
        while (common < first.length && first[common] === last[common]) common++
        versions += (await deleteVersions(bucket, first.slice(0, common), { wanted: new Set(list), stopAfter: last })).versions
      }
      return { deletedVersions: versions }
    },

    async deletePrefix(bucket, prefix) {
      assertPrefix(prefix)
      const r = await deleteVersions(bucket, prefix)
      return { deletedObjects: r.keys, deletedVersions: r.versions }
    },

    async list(bucket, prefix, opts = {}) {
      assertPrefix(prefix)
      const page = await listPage('list', bucket, { prefix, maxResults: String(Math.min(1000, opts.limit ?? 1000)) })
      return (page.items ?? []).map((o) => o.name as string)
    },

    async presignPut(bucket, key, opts) {
      assertKey(key)
      const headers = { 'Content-Type': opts.contentType, 'x-goog-content-length-range': `${opts.sizeBytes},${opts.sizeBytes}` }
      try {
        const email = await creds.email()
        const url = await signV4({ method: 'PUT', origin: publicOrigin, bucket: name(bucket), object: key, email, now: now(), expiresInSeconds: opts.expiresInSeconds, headers }, (s) => creds.sign(s))
        return { url, headers }
      } catch (err) {
        if (err instanceof RangeError) throw err
        throw new ObjectStoreUnavailableError('presign_put', bucket, credentialReason(err))
      }
    },

    async presignGet(bucket, key, opts) {
      assertKey(key)
      try {
        const email = await creds.email()
        const query: Record<string, string> = { 'response-content-disposition': contentDisposition(opts.downloadName), 'response-content-type': opts.contentType }
        if (opts.versionId) query.generation = opts.versionId
        const url = await signV4({ method: 'GET', origin: publicOrigin, bucket: name(bucket), object: key, email, now: now(), expiresInSeconds: opts.expiresInSeconds, query }, (s) => creds.sign(s))
        return { url }
      } catch (err) {
        if (err instanceof RangeError) throw err
        throw new ObjectStoreUnavailableError('presign_get', bucket, credentialReason(err))
      }
    },

    async createMultipart(bucket, key, meta) {
      assertKey(key)
      const uploadId = randomUUID()
      await uploadMedia('multipart_create', bucket, `${uploadDir(uploadId)}meta`, JSON.stringify({ key, contentType: meta.contentType }), 'application/json')
      return { uploadId }
    },

    async uploadPart(bucket, key, uploadId, partNumber, body, sizeBytes) {
      assertKey(key)
      assertPart(uploadId, partNumber)
      assertPartSize(sizeBytes)
      if (body instanceof Uint8Array && body.byteLength !== sizeBytes) throw new PartLengthError(sizeBytes)
      if (!(await uploadMeta('multipart_part', bucket, uploadId, key))) {
        if (!(body instanceof Uint8Array)) await body.cancel().catch(() => undefined)
        throw new MultipartIncompleteError('upload_gone')
      }
      // Gathered first (at most `MULTIPART_MAX_PART_BYTES`, as the s3 driver), so a body of another length stores nothing.
      const bytes = await partBytes(body, sizeBytes)
      await uploadMedia('multipart_part', bucket, partName(uploadId, partNumber), bytes, 'application/octet-stream')
    },

    async completeMultipart(bucket, key, uploadId, partCount) {
      assertKey(key)
      assertPart(uploadId, partCount)
      const meta = await uploadMeta('multipart_complete', bucket, uploadId, key)
      if (!meta) throw new MultipartIncompleteError('upload_gone')
      const parts = new Map<number, GcsObject>()
      let pageToken: string | undefined
      for (;;) {
        const page = await listPage('multipart_list', bucket, { prefix: `${uploadDir(uploadId)}p`, maxResults: '1000', pageToken })
        for (const o of page.items ?? []) {
          const n = Number(/\/p(\d{5})$/.exec(o.name ?? '')?.[1])
          if (Number.isInteger(n) && n >= 1) parts.set(n, o)
        }
        if (!page.nextPageToken) break
        pageToken = page.nextPageToken
      }
      let sizeBytes = 0
      let sources: GcsObject[] = []
      for (let n = 1; n <= partCount; n++) {
        const p = parts.get(n)
        if (!p) throw new MultipartIncompleteError('part_missing')
        const size = Number(p.size ?? 0)
        if (n < partCount && size < MULTIPART_MIN_PART_BYTES) throw new MultipartIncompleteError('part_too_small')
        sizeBytes += size
        sources.push(p)
      }
      // 32 at a time into intermediate objects, until one compose joins what is left into the key.
      for (let level = 1; sources.length > composeMax; level++) {
        const joined: GcsObject[] = []
        for (let i = 0; i < sources.length; i += composeMax) {
          joined.push(await compose(bucket, `${uploadDir(uploadId)}c${level}-${String(i / composeMax).padStart(5, '0')}`, sources.slice(i, i + composeMax), meta.contentType))
        }
        sources = joined
      }
      const done = await compose(bucket, key, sources, meta.contentType)
      // The upload is gone once its meta object is; what else is left the lifecycle rule removes within a day.
      await deleteVersions(bucket, uploadDir(uploadId)).catch(() => undefined)
      return { sizeBytes, ...(done.generation ? { versionId: done.generation } : {}) }
    },

    async abortMultipart(bucket, key, uploadId) {
      assertKey(key)
      assertPart(uploadId, 1)
      const meta = await uploadMeta('multipart_abort', bucket, uploadId, key)
      // Another key's upload is not this call's to drop; a gone one may still have parts written after it went.
      if (!meta) {
        const probe = await listPage('multipart_abort', bucket, { prefix: `${uploadDir(uploadId)}meta`, maxResults: '1' })
        if ((probe.items ?? []).length > 0) return
      }
      await deleteVersions(bucket, uploadDir(uploadId))
    },

    async check(bucket) {
      const problem = (detail: string, status = 0) => ({ ok: false as const, problem: `the ${bucket} bucket "${name(bucket)}" ${detail}`, ...awayOf(status) })
      try {
        const marker = await request('check', bucket, objectUrl(bucket, MARKER_KEY), {}, async (res) => ({ status: res.status, code: res.ok ? 'ok' : await errorCodeOf(res) }))
        if (marker.status === 200) return { ok: true }
        if (marker.status !== 404) return problem(`is not reachable (${marker.code})`, marker.status)
        // A 404 is a missing marker or a missing bucket: a listing tells them apart.
        const listing = await request('check', bucket, listUrl(bucket, { prefix: MARKER_KEY, maxResults: '1' }), {}, async (res) => ({ status: res.status, code: res.ok ? 'ok' : await errorCodeOf(res) }))
        if (listing.status === 200) return { ok: true }
        return problem(listing.status === 404 ? 'does not exist' : `is not reachable (${listing.code})`, listing.status)
      } catch (err) {
        return problem(`is not reachable (${err instanceof ObjectStoreUnavailableError ? err.reason : 'error'})`)
      }
    },
  }
}
