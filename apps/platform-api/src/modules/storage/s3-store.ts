/**
 * The `s3` driver (PLT-17 steps 1 and 3), for any service that speaks the S3 API with versioning and signed URLs:
 * the local stack's SeaweedFS (OPS-01) and the provider's service in staging and production.
 *
 * Which library does what (checked on Bun 1.3.10 against SeaweedFS 4.55, see #455):
 * - Bun's `S3Client`: `put`, as a streaming multipart write (`file(key).writer()`), hashing while it streams.
 * - Bun's `fetch` with a signed URL: `get` (a given version or a byte range too; a whole object as ranges, see
 *   `GET_RANGE_BYTES`), the startup check, and each part of a multipart upload (`uploadPart`). Through the SDK (its
 *   Node HTTP handler on Bun's `node:http`), one 300 MB GetObject took the process from 79 MB to 536 MB, and after
 *   some 30 to 60 ranged reads in a row an answer never came and the abort signal did not end the wait (WEB-14,
 *   measured against SeaweedFS). Bun's own `S3File.slice().stream()` answers the whole object from offset 0, so it is
 *   not used either.
 * - `@aws-sdk/client-s3`: `head`, `list`, deleting every version
 *   (`ListObjectVersions` + `DeleteObjects` with `VersionId`; Bun's delete on a versioned bucket only adds a delete
 *   marker, which is not a delete), and multipart uploads around their parts (WEB-14: `CreateMultipartUpload`,
 *   `ListParts` + `CompleteMultipartUpload`, `AbortMultipartUpload`).
 *
 * Bun 1.3.10's writer takes every chunk at once and uploads behind it, and Bun reads a request body off the socket
 * as fast as it arrives: a body piped from a request into `put` is held in memory as far as the sender is ahead of
 * the storage service (measured on WEB-14: about 300 MB for four 90 MB bodies). Large bodies from outside therefore
 * come in parts, one request per part (`uploadPart`), and large reads go out in ranges.
 * - `@aws-sdk/s3-request-presigner`: `presignPut`, signing `content-type` and `content-length` (Bun signs only `host`),
 *   on a client with `requestChecksumCalculation: 'WHEN_REQUIRED'` so no empty-body checksum lands in the URL; and
 *   `presignGet`, which also pins a version (Bun's `presign` cannot), with `response-content-disposition` and
 *   `response-content-type`. Signed URLs use the public endpoint, everything else the server-side one.
 */
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client as AwsS3,
  UploadPartCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { S3Client as BunS3 } from 'bun'
import { createHash } from 'node:crypto'
import {
  assertKey,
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
  type PutResult,
} from './object-store.ts'

export interface S3StoreConfig {
  /** Server-side endpoint; null for the provider's default. */
  endpoint: string | null
  /** Endpoint of signed URLs (reachable from browsers); the server-side one when null. */
  publicEndpoint: string | null
  region: string
  buckets: Readonly<Record<BucketName, string>>
  /** Static credentials; null for the provider's default chain. */
  accessKeyId: string | null
  secretAccessKey: string | null
  forcePathStyle: boolean
  /** Time limits (tests lower them). */
  callTimeoutMs?: number
  streamIdleMs?: number
  /** The size of each range a whole read is made of (`GET_RANGE_BYTES`; tests lower it). */
  getRangeBytes?: number
}

interface AwsLikeError {
  name?: string
  Code?: string
  $metadata?: { httpStatusCode?: number }
}

/** The upload id names no upload (completed, aborted, or expired by the lifecycle rule). */
function isNoSuchUpload(err: unknown): boolean {
  const e = err as AwsLikeError
  return e?.name === 'NoSuchUpload' || e?.Code === 'NoSuchUpload'
}

/** A range that starts at or past the end of the object (416). */
function isInvalidRange(err: unknown): boolean {
  const e = err as AwsLikeError
  return e?.name === 'InvalidRange' || e?.Code === 'InvalidRange' || e?.$metadata?.httpStatusCode === 416
}

function isNotFound(err: unknown): boolean {
  const e = err as AwsLikeError
  return e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.Code === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404
}

function reasonOf(err: unknown): string {
  const e = err as AwsLikeError & { message?: string }
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout'
  const code = e?.Code ?? e?.name ?? 'error'
  return /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'error'
}

/** A part's bytes in one array: exactly `sizeBytes`, or `PartLengthError` (a longer stream is cut off as it passes). */
async function partBytes(body: ReadableStream<Uint8Array> | Uint8Array, sizeBytes: number): Promise<Uint8Array> {
  if (body instanceof Uint8Array) {
    if (body.byteLength !== sizeBytes) throw new PartLengthError(sizeBytes)
    return body
  }
  const bytes = new Uint8Array(sizeBytes)
  const reader = body.getReader()
  let seen = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (seen + value.byteLength > sizeBytes) {
      await reader.cancel().catch(() => undefined)
      throw new PartLengthError(sizeBytes)
    }
    bytes.set(value, seen)
    seen += value.byteLength
  }
  if (seen !== sizeBytes) throw new PartLengthError(sizeBytes)
  return bytes
}

/** How long the signed URL of a GET or a part holds; it is used at once, inside this process. */
const SIGNED_CALL_SECONDS = 60

/**
 * A whole object is read as ranges of this size, the next one asked for while the reader takes the current one. Bun
 * 1.3.10 reads a response body off the socket as fast as it comes whatever its reader takes (`fetch` and `node:http`
 * alike: one GET of a 300 MB object, held after its first chunk, grew the process by 320 MB in a second), so a range
 * is the most a read holds: about two of them at a time.
 */
export const GET_RANGE_BYTES = 2 * 1024 * 1024

/** `Content-Range: bytes <first>-<last>/<size>` of a 206 answer. */
function contentRangeOf(res: Response): { first: number; last: number; size: number } | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('content-range') ?? '')
  return m ? { first: Number(m[1]), last: Number(m[2]), size: Number(m[3]) } : null
}

/** A fetch failure's code (Bun: `ConnectionRefused`, `ECONNRESET` …), never its message or URL. */
function fetchReasonOf(err: unknown): string {
  const e = err as { name?: string; code?: unknown }
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout'
  const code = typeof e?.code === 'string' ? e.code : (e?.name ?? 'error')
  return /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'error'
}

/** The S3 error code of a failed answer (`<Code>…</Code>` in its XML body), else `status_<n>`. */
async function errorCodeOf(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  const code = /<Code>([A-Za-z0-9_.-]{1,64})<\/Code>/.exec(text.slice(0, 4096))?.[1]
  return code ?? `status_${res.status}`
}

function emptyStream(): ReadableStream<Uint8Array> {
  return new Response(new Uint8Array(0)).body as ReadableStream<Uint8Array>
}

/**
 * A GET body handed on only as its reader asks (`highWaterMark: 0`; Bun still reads the socket ahead, hence ranges),
 * that fails with `stream_idle` when the storage service sends nothing for `idleMs`, and lets go of the connection
 * when the reader cancels.
 */
function guardedBody(body: ReadableStream<Uint8Array>, bucket: BucketName, idleMs: number): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          const chunk = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new ObjectStoreUnavailableError('get', bucket, 'stream_idle')), idleMs)
            }),
          ])
          if (chunk.done) controller.close()
          else controller.enqueue(chunk.value)
        } catch (err) {
          await reader.cancel().catch(() => undefined)
          controller.error(err instanceof ObjectStoreUnavailableError ? err : new ObjectStoreUnavailableError('get', bucket, fetchReasonOf(err)))
        } finally {
          clearTimeout(timer)
        }
      },
      cancel(reason) {
        return reader.cancel(reason).catch(() => undefined)
      },
    },
    { highWaterMark: 0 },
  )
}

export function createS3Store(config: S3StoreConfig): ObjectStore {
  const callTimeout = config.callTimeoutMs ?? STORE_CALL_TIMEOUT_MS
  const idleMs = config.streamIdleMs ?? STORE_STREAM_IDLE_MS
  const rangeBytes = config.getRangeBytes ?? GET_RANGE_BYTES
  const credentials = config.accessKeyId && config.secretAccessKey ? { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } : undefined
  const awsFor = (endpoint: string | null) =>
    new AwsS3({
      region: config.region,
      ...(endpoint ? { endpoint } : {}),
      forcePathStyle: config.forcePathStyle,
      ...(credentials ? { credentials } : {}),
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    })
  const aws = awsFor(config.endpoint)
  const signer = awsFor(config.publicEndpoint ?? config.endpoint)
  const bun = new Map<BucketName, BunS3>()
  for (const bucket of ['objects', 'exports'] as const) {
    bun.set(
      bucket,
      new BunS3({
        bucket: config.buckets[bucket],
        region: config.region,
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
        ...(credentials ? { accessKeyId: credentials.accessKeyId, secretAccessKey: credentials.secretAccessKey } : {}),
        virtualHostedStyle: !config.forcePathStyle,
      }),
    )
  }
  const name = (bucket: BucketName) => config.buckets[bucket]
  const send = async <T>(op: string, bucket: BucketName, command: object): Promise<T> => {
    try {
      return (await aws.send(command as never, { abortSignal: AbortSignal.timeout(callTimeout) })) as T
    } catch (err) {
      if (isNotFound(err) || isNoSuchUpload(err) || isInvalidRange(err)) throw err
      throw new ObjectStoreUnavailableError(op, bucket, reasonOf(err), { cause: err })
    }
  }

  /**
   * GETs an object through a signed URL with Bun's fetch, not through the SDK (see the header). The URL lives a
   * minute and never leaves this process: it is in no error, reason or log. `callTimeout` bounds the wait for the
   * answer's headers; `guardedBody` guards the body.
   */
  async function fetchObject(
    op: string,
    bucket: BucketName,
    key: string,
    opts: { versionId?: string; range?: { offset: number; length: number }; ifMatch?: string },
  ): Promise<Response> {
    const headers: Record<string, string> = {}
    if (opts.range) headers.range = `bytes=${opts.range.offset}-${opts.range.offset + opts.range.length - 1}`
    if (opts.ifMatch) headers['if-match'] = opts.ifMatch
    const command = new GetObjectCommand({ Bucket: name(bucket), Key: key, ...(opts.versionId ? { VersionId: opts.versionId } : {}) })
    return fetchSigned(op, bucket, () => getSignedUrl(aws, command, { expiresIn: SIGNED_CALL_SECONDS }), { headers })
  }

  /** One S3 request to the signed URL `sign` makes, with Bun's fetch; `callTimeout` bounds it until the answer's headers. */
  async function fetchSigned(op: string, bucket: BucketName, sign: () => Promise<string>, init: { method?: string; body?: Uint8Array; headers: Record<string, string> }): Promise<Response> {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), callTimeout)
    try {
      const url = await sign()
      return await fetch(url, { ...init, signal: ctrl.signal })
    } catch (err) {
      // No cause: Bun's fetch errors carry the URL (`path`), and the URL carries a signature.
      throw new ObjectStoreUnavailableError(op, bucket, ctrl.signal.aborted ? 'timeout' : fetchReasonOf(err))
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * A whole object as consecutive ranges (`GET_RANGE_BYTES`), each asked for while the reader takes the one before.
   * Every range after the first is pinned to the first one's ETag, so an object written again meanwhile ends the read
   * with `changed` instead of mixing two versions; a range that comes short ends it with `short_read`.
   */
  async function getWhole(bucket: BucketName, key: string, versionId: string | undefined): Promise<ReadableStream<Uint8Array> | null> {
    const ask = (offset: number, ifMatch?: string) => {
      const p = fetchObject('get', bucket, key, { versionId, range: { offset, length: rangeBytes }, ...(ifMatch ? { ifMatch } : {}) })
      p.catch(() => undefined) // awaited later, or dropped when the reader cancels first
      return p
    }
    const first = await ask(0)
    if (first.status === 404) {
      await first.body?.cancel().catch(() => undefined)
      return null
    }
    // An empty object has no byte 0.
    if (first.status === 416) {
      await first.body?.cancel().catch(() => undefined)
      return emptyStream()
    }
    if (first.status === 200) return first.body ? guardedBody(first.body, bucket, idleMs) : emptyStream()
    if (first.status !== 206) throw new ObjectStoreUnavailableError('get', bucket, await errorCodeOf(first))
    const firstRange = contentRangeOf(first)
    if (!firstRange || firstRange.first !== 0) {
      await first.body?.cancel().catch(() => undefined)
      throw new ObjectStoreUnavailableError('get', bucket, 'bad_range')
    }
    const etag = first.headers.get('etag') ?? undefined
    const size = firstRange.size
    let reader = guardedBody(first.body ?? emptyStream(), bucket, idleMs).getReader()
    let expected = firstRange.last + 1 // bytes read once the current range is done
    let read = 0
    let next = expected < size ? ask(expected, etag) : null
    return new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          try {
            for (;;) {
              const chunk = await reader.read()
              if (!chunk.done) {
                read += chunk.value.byteLength
                if (read > expected) throw new ObjectStoreUnavailableError('get', bucket, 'long_read')
                controller.enqueue(chunk.value)
                return
              }
              if (read !== expected) throw new ObjectStoreUnavailableError('get', bucket, 'short_read')
              if (!next) {
                controller.close()
                return
              }
              const res = await next
              next = null
              if (res.status !== 206) {
                const code = res.status === 412 ? 'changed' : await errorCodeOf(res)
                await res.body?.cancel().catch(() => undefined)
                throw new ObjectStoreUnavailableError('get', bucket, code)
              }
              const range = contentRangeOf(res)
              if (!range || range.first !== expected || range.size !== size || (etag && res.headers.get('etag') !== etag)) {
                await res.body?.cancel().catch(() => undefined)
                throw new ObjectStoreUnavailableError('get', bucket, 'changed')
              }
              reader = guardedBody(res.body ?? emptyStream(), bucket, idleMs).getReader()
              expected = range.last + 1
              if (expected < size) next = ask(expected, etag)
            }
          } catch (err) {
            await reader.cancel().catch(() => undefined)
            void next?.then((r) => r.body?.cancel()).catch(() => undefined)
            next = null
            controller.error(err instanceof ObjectStoreUnavailableError ? err : new ObjectStoreUnavailableError('get', bucket, fetchReasonOf(err)))
          }
        },
        async cancel(reason) {
          void next?.then((r) => r.body?.cancel()).catch(() => undefined)
          next = null
          await reader.cancel(reason).catch(() => undefined)
        },
      },
      { highWaterMark: 0 },
    )
  }

  /** Every version and delete marker of keys under `prefix` (exactly `key` when `exact`), page by page. */
  async function deleteVersions(bucket: BucketName, prefix: string, exact: boolean): Promise<{ keys: number; versions: number }> {
    const keys = new Set<string>()
    let versions = 0
    let keyMarker: string | undefined
    let versionMarker: string | undefined
    for (;;) {
      const page = await send<{ Versions?: Array<{ Key?: string; VersionId?: string }>; DeleteMarkers?: Array<{ Key?: string; VersionId?: string }>; IsTruncated?: boolean; NextKeyMarker?: string; NextVersionIdMarker?: string }>(
        'list_versions',
        bucket,
        new ListObjectVersionsCommand({ Bucket: name(bucket), Prefix: prefix, MaxKeys: 1000, ...(keyMarker ? { KeyMarker: keyMarker } : {}), ...(versionMarker ? { VersionIdMarker: versionMarker } : {}) }),
      )
      const entries = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].filter((v) => v.Key && (!exact || v.Key === prefix))
      for (let i = 0; i < entries.length; i += 1000) {
        const batch = entries.slice(i, i + 1000).map((v) => ({ Key: v.Key as string, ...(v.VersionId ? { VersionId: v.VersionId } : {}) }))
        const res = await send<{ Errors?: Array<{ Code?: string }> }>('delete_versions', bucket, new DeleteObjectsCommand({ Bucket: name(bucket), Delete: { Objects: batch, Quiet: true } }))
        if (res.Errors && res.Errors.length > 0) throw new ObjectStoreUnavailableError('delete_versions', bucket, res.Errors[0]?.Code ?? 'error')
        for (const v of batch) keys.add(v.Key)
        versions += batch.length
      }
      if (!page.IsTruncated) break
      keyMarker = page.NextKeyMarker
      versionMarker = page.NextVersionIdMarker
    }
    return { keys: keys.size, versions }
  }

  return {
    driver: 's3',

    async put(bucket, key, body, meta) {
      assertKey(key)
      const client = bun.get(bucket) as BunS3
      const hash = createHash('sha256')
      let size = 0
      const writer = client.file(key).writer({ type: meta.contentType })
      try {
        if (body instanceof Uint8Array) {
          hash.update(body)
          size = body.byteLength
          writer.write(body)
        } else {
          const reader = body.getReader()
          for (;;) {
            let timer: ReturnType<typeof setTimeout> | undefined
            const chunk = await Promise.race([
              reader.read(),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new ObjectStoreUnavailableError('put', bucket, 'stream_idle')), idleMs)
              }),
            ]).finally(() => clearTimeout(timer))
            if (chunk.done) break
            hash.update(chunk.value)
            size += chunk.value.byteLength
            writer.write(chunk.value)
          }
        }
        await writer.end()
      } catch (err) {
        await Promise.resolve(writer.end(new Error('aborted') as never)).catch(() => undefined)
        if (err instanceof ObjectStoreUnavailableError) throw err
        throw new ObjectStoreUnavailableError('put', bucket, reasonOf(err), { cause: err })
      }
      const head = await this.head(bucket, key)
      return { sizeBytes: size, sha256: hash.digest('hex'), ...(head?.versionId ? { versionId: head.versionId } : {}) } satisfies PutResult
    },

    async get(bucket, key, opts = {}) {
      assertKey(key)
      assertRange(opts.range)
      if (!opts.range) return getWhole(bucket, key, opts.versionId)
      const res = await fetchObject('get', bucket, key, opts)
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined)
        return null
      }
      // A range that starts at or past the end: nothing to read.
      if (res.status === 416) {
        await res.body?.cancel().catch(() => undefined)
        return emptyStream()
      }
      if (res.status !== 206) throw new ObjectStoreUnavailableError('get', bucket, await errorCodeOf(res))
      return res.body ? guardedBody(res.body, bucket, idleMs) : emptyStream()
    },

    async head(bucket, key) {
      assertKey(key)
      try {
        const res = await send<{ ContentLength?: number; ContentType?: string; ETag?: string; VersionId?: string }>('head', bucket, new HeadObjectCommand({ Bucket: name(bucket), Key: key }))
        return {
          sizeBytes: res.ContentLength ?? 0,
          contentType: res.ContentType ?? null,
          etag: (res.ETag ?? '').replace(/"/g, ''),
          ...(res.VersionId && res.VersionId !== 'null' ? { versionId: res.VersionId } : {}),
        } satisfies ObjectHead
      } catch (err) {
        if (isNotFound(err)) return null
        throw err
      }
    },

    async deleteObject(bucket, key) {
      assertKey(key)
      const r = await deleteVersions(bucket, key, true)
      return { deletedVersions: r.versions }
    },

    async deleteKeys(bucket, keys) {
      for (const key of keys) assertKey(key)
      // Keys of one folder (orgs/<org>/<class>/) are listed together over the range they span, from their common
      // prefix up to the last of them, instead of one listing per key; a folder with few keys is done key by key.
      const folders = new Map<string, string[]>()
      for (const key of new Set(keys)) {
        const folder = key.slice(0, key.lastIndexOf('/') + 1)
        folders.set(folder, [...(folders.get(folder) ?? []), key])
      }
      let versions = 0
      for (const list of folders.values()) {
        list.sort()
        if (list.length < 8) {
          for (const key of list) versions += (await deleteVersions(bucket, key, true)).versions
          continue
        }
        const first = list[0] as string
        const last = list[list.length - 1] as string
        let common = 0
        while (common < first.length && first[common] === last[common]) common++
        const wanted = new Set(list)
        let keyMarker: string | undefined
        let versionMarker: string | undefined
        for (;;) {
          const page = await send<{ Versions?: Array<{ Key?: string; VersionId?: string }>; DeleteMarkers?: Array<{ Key?: string; VersionId?: string }>; IsTruncated?: boolean; NextKeyMarker?: string; NextVersionIdMarker?: string }>(
            'list_versions',
            bucket,
            new ListObjectVersionsCommand({ Bucket: name(bucket), Prefix: first.slice(0, common), MaxKeys: 1000, ...(keyMarker ? { KeyMarker: keyMarker } : {}), ...(versionMarker ? { VersionIdMarker: versionMarker } : {}) }),
          )
          const seen = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]
          const batch = seen.filter((v) => v.Key && wanted.has(v.Key)).map((v) => ({ Key: v.Key as string, ...(v.VersionId ? { VersionId: v.VersionId } : {}) }))
          for (let i = 0; i < batch.length; i += 1000) {
            const part = batch.slice(i, i + 1000)
            const res = await send<{ Errors?: Array<{ Code?: string }> }>('delete_versions', bucket, new DeleteObjectsCommand({ Bucket: name(bucket), Delete: { Objects: part, Quiet: true } }))
            if (res.Errors && res.Errors.length > 0) throw new ObjectStoreUnavailableError('delete_versions', bucket, res.Errors[0]?.Code ?? 'error')
            versions += part.length
          }
          // Listings are in key order: once past the last wanted key, nothing more is wanted.
          if (!page.IsTruncated || seen.some((v) => (v.Key ?? '') > last)) break
          keyMarker = page.NextKeyMarker
          versionMarker = page.NextVersionIdMarker
        }
      }
      return { deletedVersions: versions }
    },

    async deletePrefix(bucket, prefix) {
      assertPrefix(prefix)
      const r = await deleteVersions(bucket, prefix, false)
      return { deletedObjects: r.keys, deletedVersions: r.versions }
    },

    async list(bucket, prefix, opts = {}) {
      assertPrefix(prefix)
      const res = await send<{ Contents?: Array<{ Key?: string }> }>('list', bucket, new ListObjectsV2Command({ Bucket: name(bucket), Prefix: prefix, MaxKeys: Math.min(1000, opts.limit ?? 1000) }))
      return (res.Contents ?? []).map((c) => c.Key as string)
    },

    async presignPut(bucket, key, opts) {
      assertKey(key)
      const url = await getSignedUrl(signer, new PutObjectCommand({ Bucket: name(bucket), Key: key, ContentType: opts.contentType, ContentLength: opts.sizeBytes }), {
        expiresIn: opts.expiresInSeconds,
        signableHeaders: new Set(['content-type', 'content-length']),
      })
      return { url, headers: { 'Content-Type': opts.contentType } }
    },

    async createMultipart(bucket, key, meta) {
      assertKey(key)
      const res = await send<{ UploadId?: string }>('multipart_create', bucket, new CreateMultipartUploadCommand({ Bucket: name(bucket), Key: key, ContentType: meta.contentType }))
      if (!res.UploadId) throw new ObjectStoreUnavailableError('multipart_create', bucket, 'no_upload_id')
      return { uploadId: res.UploadId }
    },

    async uploadPart(bucket, key, uploadId, partNumber, body, sizeBytes) {
      assertKey(key)
      assertPart(uploadId, partNumber)
      assertPartSize(sizeBytes)
      // The part is gathered into one array (S3 wants its length before its bytes; a part is at most
      // `MULTIPART_MAX_PART_BYTES`, WEB-14 sends 5 MiB) and sent with Bun's fetch to a signed URL, as `get` reads: through
      // the SDK's Node HTTP handler a part streamed in small pieces stalled, and a gathered one held more memory under
      // four exports at once.
      const bytes = await partBytes(body, sizeBytes)
      const command = new UploadPartCommand({ Bucket: name(bucket), Key: key, UploadId: uploadId, PartNumber: partNumber })
      const res = await fetchSigned('multipart_part', bucket, () => getSignedUrl(aws, command, { expiresIn: SIGNED_CALL_SECONDS }), {
        method: 'PUT',
        body: bytes,
        headers: { 'content-length': String(sizeBytes) },
      })
      if (res.ok) {
        await res.body?.cancel().catch(() => undefined)
        return
      }
      const code = await errorCodeOf(res)
      if (code === 'NoSuchUpload' || code === 'NoSuchKey' || res.status === 404) throw new MultipartIncompleteError('upload_gone')
      throw new ObjectStoreUnavailableError('multipart_part', bucket, code)
    },

    async completeMultipart(bucket, key, uploadId, partCount) {
      assertKey(key)
      assertPart(uploadId, partCount)
      const parts = new Map<number, { etag: string; size: number }>()
      try {
        let marker: string | undefined
        for (;;) {
          const page = await send<{ Parts?: Array<{ PartNumber?: number; ETag?: string; Size?: number }>; IsTruncated?: boolean; NextPartNumberMarker?: string | number }>(
            'multipart_list',
            bucket,
            new ListPartsCommand({ Bucket: name(bucket), Key: key, UploadId: uploadId, MaxParts: 1000, ...(marker ? { PartNumberMarker: marker } : {}) }),
          )
          for (const p of page.Parts ?? []) if (p.PartNumber && p.ETag) parts.set(p.PartNumber, { etag: p.ETag, size: p.Size ?? 0 })
          if (!page.IsTruncated || page.NextPartNumberMarker === undefined) break
          marker = String(page.NextPartNumberMarker)
        }
      } catch (err) {
        if (isNoSuchUpload(err) || isNotFound(err)) throw new MultipartIncompleteError('upload_gone')
        throw err
      }
      let sizeBytes = 0
      const list: Array<{ PartNumber: number; ETag: string }> = []
      for (let n = 1; n <= partCount; n++) {
        const p = parts.get(n)
        if (!p) throw new MultipartIncompleteError('part_missing')
        if (n < partCount && p.size < MULTIPART_MIN_PART_BYTES) throw new MultipartIncompleteError('part_too_small')
        sizeBytes += p.size
        list.push({ PartNumber: n, ETag: p.etag })
      }
      try {
        const res = await send<{ VersionId?: string }>(
          'multipart_complete',
          bucket,
          new CompleteMultipartUploadCommand({ Bucket: name(bucket), Key: key, UploadId: uploadId, MultipartUpload: { Parts: list } }),
        )
        return { sizeBytes, ...(res.VersionId && res.VersionId !== 'null' ? { versionId: res.VersionId } : {}) }
      } catch (err) {
        if (isNoSuchUpload(err)) throw new MultipartIncompleteError('upload_gone')
        throw err
      }
    },

    async abortMultipart(bucket, key, uploadId) {
      assertKey(key)
      assertPart(uploadId, 1)
      try {
        await send('multipart_abort', bucket, new AbortMultipartUploadCommand({ Bucket: name(bucket), Key: key, UploadId: uploadId }))
      } catch (err) {
        if (isNoSuchUpload(err) || isNotFound(err)) return
        throw err
      }
    },

    async check(bucket) {
      try {
        const res = await fetchObject('check', bucket, MARKER_KEY, {})
        const code = res.ok ? 'ok' : await errorCodeOf(res)
        await res.body?.cancel().catch(() => undefined)
        if (res.ok || code === 'NoSuchKey') return { ok: true }
        return { ok: false, problem: `the ${bucket} bucket "${name(bucket)}" ${code === 'NoSuchBucket' ? 'does not exist' : `is not reachable (${code})`}` }
      } catch (err) {
        return { ok: false, problem: `the ${bucket} bucket "${name(bucket)}" is not reachable (${err instanceof ObjectStoreUnavailableError ? err.reason : 'error'})` }
      }
    },

    async presignGet(bucket, key, opts) {
      assertKey(key)
      const url = await getSignedUrl(
        signer,
        new GetObjectCommand({
          Bucket: name(bucket),
          Key: key,
          ResponseContentDisposition: contentDisposition(opts.downloadName),
          ResponseContentType: opts.contentType,
          ...(opts.versionId ? { VersionId: opts.versionId } : {}),
        }),
        { expiresIn: opts.expiresInSeconds },
      )
      return { url }
    },
  }
}
