/**
 * The `memory` (unit tests) and `fs` (development and test) drivers of `ObjectStore` (PLT-17 step 3). Both keep the
 * same rules as the `s3` driver: keys from the service's layout only, every version removed on delete (`memory` keeps
 * versions in the `objects` bucket as a versioned bucket does; `fs` keeps one), and signed URLs that bind the method,
 * expiry, content type and length (`dev-signing.ts`), answered by `handleSigned` behind the development route. A
 * folder that cannot be used (gone, a file, no access) is a bucket that does not answer: `ObjectStoreUnavailableError`
 * with the errno code, and 503 `ServiceUnavailable` at a signed URL, so the development stack answers an outage as
 * staging does (503 `unavailable`, never a 500); a key that is not there is still null.
 *
 * `fs` stores `<dir>/<bucket>/<key>`, with the content type in `<dir>/.meta/<bucket>/<key>.json`; a write goes to a
 * temporary file first and is renamed into place, so a reader never sees half a file. It streams (WEB-14: files of
 * hundreds of MB pass through it in the development stack and the integration tests): a write is hashed while it is
 * written, a read is a file stream (a range is a slice of the file), and `head` reads the file's size and times only,
 * so no call holds a whole object in memory. Its ETag comes from the file's size and modification time, so a file
 * changed in place gets another one. Multipart uploads keep their parts in `<dir>/.multipart/<uploadId>/` until they
 * are joined (complete) or dropped (abort). `memory` keeps bytes in memory, for unit tests.
 *
 * Bun 1.3.10 reads a request body off the socket as fast as it arrives, whatever the reader does with it, so a write
 * that waited on the disk between chunks would let a fast sender pile the body up in memory. The `fs` write is
 * synchronous per chunk instead: while it writes, the socket is not read, and TCP slows the sender down.
 */
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, openSync, readSync, writeSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { DevSigner, devToken } from './dev-signing.ts'
import {
  assertKey,
  assertPart,
  assertPartSize,
  assertPrefix,
  assertRange,
  contentDisposition,
  MULTIPART_MIN_PART_BYTES,
  MultipartIncompleteError,
  ObjectStoreUnavailableError,
  PartLengthError,
  type BucketName,
  type ByteRange,
  type ObjectHead,
  type ObjectStore,
  type PutResult,
} from './object-store.ts'

/** A store whose signed URLs this service answers itself. */
export interface DevObjectStore extends ObjectStore {
  readonly driver: 'fs' | 'memory'
  /** Answers a request to one of this store's signed URLs (the development route calls it). */
  handleSigned(request: Request): Promise<Response>
}

export interface LocalStoreOptions {
  /** Origin and path prefix of signed URLs (PLATFORM_PUBLIC_URL, or the API's own address). */
  baseUrl: string
  now?: () => number
  /** HMAC key of signed URLs (random per store by default). */
  signingKey?: Uint8Array
}

type Body = ReadableStream<Uint8Array> | Uint8Array

async function readAll(body: Body): Promise<Uint8Array> {
  if (body instanceof Uint8Array) return body
  return new Uint8Array(await new Response(body).arrayBuffer())
}

/** The chunks of a body, one at a time. */
async function* chunksOf(body: Body): AsyncGenerator<Uint8Array> {
  if (body instanceof Uint8Array) {
    yield body
    return
  }
  const reader = body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      if (value && value.byteLength > 0) yield value
    }
  } finally {
    reader.releaseLock()
  }
}

const mediaType = (value: string | null | undefined) => (value ?? '').split(';')[0]!.trim().toLowerCase()
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const refuse = (status: number, code: string) => new Response(`<Error><Code>${code}</Code></Error>`, { status, headers: { 'Content-Type': 'application/xml' } })

/**
 * The part of an object that a request asks for: a video that is jumped in is read like that. One range, as the cloud stores take it; null for
 * all of it (no `Range`, several, or one that is no range of bytes), `none` for one behind the end.
 */
export function askedRange(header: string | null, sizeBytes: number): ByteRange | 'none' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (!m || (!m[1] && !m[2])) return null
  const last = sizeBytes - 1
  const [from, until] = m[1] ? [Number(m[1]), m[2] ? Math.min(Number(m[2]), last) : last] : [Math.max(0, sizeBytes - Number(m[2])), last]
  if (m[1] && m[2] && Number(m[2]) < from) return null
  return from > last || (!m[1] && Number(m[2]) === 0) ? 'none' : { offset: from, length: until - from + 1 }
}

/** A failure of the file system itself (an errno code such as ENOTDIR, EACCES or ENOSPC), not a refusal of the store. */
const fsCode = (err: unknown): string | null => {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^E[A-Z0-9]+$/.test(code) ? code : null
}

/**
 * Runs a store call and turns a file system failure into `ObjectStoreUnavailableError`, as the cloud drivers report a
 * bucket that does not answer: the request answers 503 `unavailable` with Retry-After, never a 500, and the reason is
 * the errno code only (never a path).
 */
async function asStore<T>(op: string, bucket: BucketName, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    const code = fsCode(err)
    if (code) throw new ObjectStoreUnavailableError(op, bucket, code, { cause: err })
    throw err
  }
}

/** What a write stored, or null when `expectBytes` was given and the body had another length (nothing is kept). */
type Written = { sizeBytes: number; sha256: string; versionId?: string } | null

interface Found {
  sizeBytes: number
  contentType: string
  versionId?: string
  etag: string
  /** The bytes, or `range` of them (cut at the end of the object). */
  body(range?: ByteRange): ReadableStream<Uint8Array>
}

/** The parts of one multipart upload. */
interface Parts {
  bucket: BucketName
  key: string
  contentType: string
  /** Part sizes by number. */
  sizes(): Promise<Map<number, number>>
}

interface Backend {
  write(bucket: BucketName, key: string, body: Body, contentType: string, expectBytes?: number): Promise<Written>
  read(bucket: BucketName, key: string, versionId?: string): Promise<Found | null>
  remove(bucket: BucketName, key: string): Promise<number>
  keys(bucket: BucketName, prefix: string): Promise<string[]>
  createParts(bucket: BucketName, key: string, contentType: string): Promise<string>
  /** Stores a part of exactly `sizeBytes` (false, keeping nothing, when the body has another length). */
  writePart(uploadId: string, n: number, body: Body, sizeBytes: number): Promise<boolean>
  /** The upload's parts, or null when it is gone. */
  parts(uploadId: string): Promise<Parts | null>
  /** Writes parts 1..`partCount` one after the other as the upload's object (they were checked to be there). */
  joinParts(uploadId: string, partCount: number): Promise<NonNullable<Written>>
  dropParts(uploadId: string): Promise<void>
}

/** How much a file read takes at a time: small pieces keep a few large reads at once from piling up in memory. */
const READ_PIECE_BYTES = 256 * 1024

/**
 * Bytes [start, end) of a file (to its end at most), read 256 KiB at a time as the reader asks. Not `Bun.file(path).slice(start, end)`: on
 * Bun 1.3.10 its `stream()` never ends and a `Response` of it sends the file to its end.
 */
function fileRange(path: string, start: number, end: number): ReadableStream<Uint8Array> {
  let at = start
  let handle: Awaited<ReturnType<typeof open>> | null = null
  const done = async () => {
    const h = handle
    handle = null
    await h?.close().catch(() => {})
  }
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (at >= end) {
          await done()
          return controller.close()
        }
        handle ??= await open(path, 'r')
        const buf = new Uint8Array(Math.min(READ_PIECE_BYTES, end - at))
        const { bytesRead } = await handle.read(buf, 0, buf.length, at)
        if (bytesRead === 0) {
          await done()
          return controller.close()
        }
        at += bytesRead
        controller.enqueue(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead))
      },
      cancel: done,
    },
    { highWaterMark: 0 },
  )
}

/** The bytes of `range` within `size`: [start, end). */
const sliceOf = (size: number, range: ByteRange | undefined): [number, number] =>
  range ? [Math.min(range.offset, size), Math.min(range.offset + range.length, size)] : [0, size]

function storeOn(driver: 'fs' | 'memory', backend: Backend, options: LocalStoreOptions): DevObjectStore {
  const signer = new DevSigner(options.baseUrl, options.now, options.signingKey)
  const store: DevObjectStore = {
    driver,
    async put(bucket, key, body, meta) {
      assertKey(key)
      const written = (await asStore('put', bucket, () => backend.write(bucket, key, body, meta.contentType))) as NonNullable<Written>
      return { sizeBytes: written.sizeBytes, sha256: written.sha256, ...(written.versionId ? { versionId: written.versionId } : {}) } satisfies PutResult
    },
    async get(bucket, key, opts = {}) {
      assertKey(key)
      assertRange(opts.range)
      const found = await asStore('get', bucket, () => backend.read(bucket, key, opts.versionId))
      return found ? found.body(opts.range) : null
    },
    async head(bucket, key) {
      assertKey(key)
      const found = await asStore('head', bucket, () => backend.read(bucket, key))
      if (!found) return null
      return { sizeBytes: found.sizeBytes, contentType: found.contentType, etag: found.etag, ...(found.versionId ? { versionId: found.versionId } : {}) } satisfies ObjectHead
    },
    async deleteObject(bucket, key) {
      assertKey(key)
      return { deletedVersions: await asStore('delete_versions', bucket, () => backend.remove(bucket, key)) }
    },
    async deleteKeys(bucket, keys) {
      for (const key of keys) assertKey(key)
      let versions = 0
      for (const key of new Set(keys)) versions += await asStore('delete_versions', bucket, () => backend.remove(bucket, key))
      return { deletedVersions: versions }
    },
    async deletePrefix(bucket, prefix) {
      assertPrefix(prefix)
      let objects = 0
      let versions = 0
      for (const key of await asStore('list', bucket, () => backend.keys(bucket, prefix))) {
        const n = await asStore('delete_versions', bucket, () => backend.remove(bucket, key))
        if (n > 0) objects++
        versions += n
      }
      return { deletedObjects: objects, deletedVersions: versions }
    },
    async list(bucket, prefix, opts = {}) {
      assertPrefix(prefix)
      return (await asStore('list', bucket, () => backend.keys(bucket, prefix))).sort().slice(0, opts.limit ?? 1000)
    },
    async presignPut(bucket, key, opts) {
      assertKey(key)
      return { url: signer.sign({ m: 'PUT', b: bucket, k: key, t: opts.contentType, n: opts.sizeBytes }, opts.expiresInSeconds), headers: { 'Content-Type': opts.contentType } }
    },
    async presignGet(bucket, key, opts) {
      assertKey(key)
      return { url: signer.sign({ m: 'GET', b: bucket, k: key, t: opts.contentType, d: contentDisposition(opts.downloadName), ...(opts.versionId ? { v: opts.versionId } : {}) }, opts.expiresInSeconds) }
    },
    async check() {
      return { ok: true }
    },
    async createMultipart(bucket, key, meta) {
      assertKey(key)
      return { uploadId: await asStore('multipart_create', bucket, () => backend.createParts(bucket, key, meta.contentType)) }
    },
    async uploadPart(bucket, key, uploadId, partNumber, body, sizeBytes) {
      assertKey(key)
      assertPart(uploadId, partNumber)
      assertPartSize(sizeBytes)
      const parts = await asStore('multipart_part', bucket, () => backend.parts(uploadId))
      if (!parts || parts.bucket !== bucket || parts.key !== key) throw new MultipartIncompleteError('upload_gone')
      if (!(await asStore('multipart_part', bucket, () => backend.writePart(uploadId, partNumber, body, sizeBytes)))) throw new PartLengthError(sizeBytes)
    },
    async completeMultipart(bucket, key, uploadId, partCount) {
      assertKey(key)
      assertPart(uploadId, partCount)
      const parts = await asStore('multipart_complete', bucket, () => backend.parts(uploadId))
      if (!parts || parts.bucket !== bucket || parts.key !== key) throw new MultipartIncompleteError('upload_gone')
      const sizes = await asStore('multipart_complete', bucket, () => parts.sizes())
      for (let n = 1; n <= partCount; n++) {
        const size = sizes.get(n)
        if (size === undefined) throw new MultipartIncompleteError('part_missing')
        if (n < partCount && size < MULTIPART_MIN_PART_BYTES) throw new MultipartIncompleteError('part_too_small')
      }
      const written = await asStore('multipart_complete', bucket, () => backend.joinParts(uploadId, partCount))
      await asStore('multipart_complete', bucket, () => backend.dropParts(uploadId))
      return { sizeBytes: written.sizeBytes, ...(written.versionId ? { versionId: written.versionId } : {}) }
    },
    async abortMultipart(bucket, key, uploadId) {
      assertKey(key)
      assertPart(uploadId, 1)
      const parts = await asStore('multipart_abort', bucket, () => backend.parts(uploadId))
      if (parts && (parts.bucket !== bucket || parts.key !== key)) return
      await asStore('multipart_abort', bucket, () => backend.dropParts(uploadId))
    },
    async handleSigned(request) {
      const checked = signer.verify(devToken(request.url), request.method)
      if ('refused' in checked) return refuse(403, checked.refused === 'expired' ? 'AccessDenied' : 'SignatureDoesNotMatch')
      const g = checked.grant
      if (g.m === 'PUT') {
        if (mediaType(request.headers.get('content-type')) !== mediaType(g.t)) return refuse(403, 'SignatureDoesNotMatch')
        // The signed length binds the upload: a Content-Length that differs is refused before the body is read, and
        // a body that turns out longer or shorter is refused without keeping it.
        const declared = request.headers.get('content-length')
        if (declared !== null && Number(declared) !== g.n) return refuse(403, 'SignatureDoesNotMatch')
        const body = request.body ?? new Uint8Array(0)
        // the folder cannot be written: 503 as a bucket that does not answer, never a 500 with the machine's error
        const written = await backend.write(g.b, g.k, body, request.headers.get('content-type') ?? g.t, g.n ?? 0).catch((err: unknown) => (fsCode(err) ? ('unavailable' as const) : Promise.reject(err)))
        if (written === 'unavailable') return refuse(503, 'ServiceUnavailable')
        if (!written) return refuse(403, 'SignatureDoesNotMatch')
        return new Response(null, { status: 200 })
      }
      const found = await backend.read(g.b, g.k, g.v).catch((err: unknown) => (fsCode(err) ? ('unavailable' as const) : Promise.reject(err)))
      if (found === 'unavailable') return refuse(503, 'ServiceUnavailable')
      if (!found) return refuse(404, 'NoSuchKey')
      const headers = { 'Content-Type': g.t, 'Content-Disposition': g.d ?? 'attachment', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' }
      const range = askedRange(request.headers.get('range'), found.sizeBytes)
      if (range === 'none') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${found.sizeBytes}` } })
      if (!range) return new Response(found.body(), { status: 200, headers: { ...headers, 'Content-Length': String(found.sizeBytes) } })
      return new Response(found.body(range), { status: 206, headers: { ...headers, 'Content-Length': String(range.length), 'Content-Range': `bytes ${range.offset}-${range.offset + range.length - 1}/${found.sizeBytes}` } })
    },
  }
  return store
}

/** In memory; the `objects` bucket keeps versions like a versioned bucket. */
export function createMemoryStore(options: LocalStoreOptions): DevObjectStore {
  const data = new Map<string, Array<{ bytes: Uint8Array; contentType: string; versionId: string }>>()
  const uploads = new Map<string, { bucket: BucketName; key: string; contentType: string; parts: Map<number, Uint8Array> }>()
  const id = (bucket: BucketName, key: string) => `${bucket}\u0000${key}`
  return storeOn(
    'memory',
    {
      async write(bucket, key, body, contentType, expectBytes) {
        const bytes = new Uint8Array(await readAll(body))
        if (expectBytes !== undefined && bytes.byteLength !== expectBytes) return null
        const versionId = randomUUID().replace(/-/g, '')
        const entry = { bytes, contentType, versionId }
        const list = data.get(id(bucket, key)) ?? []
        data.set(id(bucket, key), bucket === 'objects' ? [...list, entry] : [entry])
        return { sizeBytes: bytes.byteLength, sha256: sha256(bytes), ...(bucket === 'objects' ? { versionId } : {}) }
      },
      async read(bucket, key, versionId) {
        const list = data.get(id(bucket, key))
        const found = versionId ? list?.find((v) => v.versionId === versionId) : list?.at(-1)
        if (!found) return null
        return {
          sizeBytes: found.bytes.byteLength,
          contentType: found.contentType,
          etag: sha256(found.bytes).slice(0, 32),
          ...(bucket === 'objects' ? { versionId: found.versionId } : {}),
          body: (range) => new Response(found.bytes.subarray(...sliceOf(found.bytes.byteLength, range))).body as ReadableStream<Uint8Array>,
        }
      },
      async remove(bucket, key) {
        const n = data.get(id(bucket, key))?.length ?? 0
        data.delete(id(bucket, key))
        return n
      },
      async keys(bucket, prefix) {
        const head = `${bucket}\u0000`
        return [...data.keys()].filter((k) => k.startsWith(head)).map((k) => k.slice(head.length)).filter((k) => k.startsWith(prefix))
      },
      async createParts(bucket, key, contentType) {
        const uploadId = randomUUID()
        uploads.set(uploadId, { bucket, key, contentType, parts: new Map() })
        return uploadId
      },
      async writePart(uploadId, n, body, sizeBytes) {
        const bytes = new Uint8Array(await readAll(body))
        const u = uploads.get(uploadId)
        u?.parts.delete(n)
        if (bytes.byteLength !== sizeBytes) return false
        u?.parts.set(n, bytes)
        return true
      },
      async parts(uploadId) {
        const u = uploads.get(uploadId)
        if (!u) return null
        return {
          bucket: u.bucket,
          key: u.key,
          contentType: u.contentType,
          sizes: async () => new Map([...u.parts].map(([n, b]) => [n, b.byteLength])),
        }
      },
      async joinParts(uploadId, partCount) {
        const u = uploads.get(uploadId)!
        const list = Array.from({ length: partCount }, (_, i) => u.parts.get(i + 1) ?? new Uint8Array(0))
        const bytes = new Uint8Array(list.reduce((n, b) => n + b.byteLength, 0))
        let at = 0
        for (const b of list) {
          bytes.set(b, at)
          at += b.byteLength
        }
        return (await this.write(u.bucket, u.key, bytes, u.contentType)) as NonNullable<Written>
      },
      async dropParts(uploadId) {
        uploads.delete(uploadId)
      },
    },
    options,
  )
}

/** Files under `dir` (OBJECT_STORAGE_FS_DIR); one version per key, streamed in and out. */
export function createFsStore(dir: string, options: LocalStoreOptions): DevObjectStore {
  const fileOf = (bucket: BucketName, key: string) => join(dir, bucket, ...key.split('/'))
  /** The folder of a multipart upload; its id is one this store made (a UUID), so it never leaves `.multipart`. */
  const uploadDir = (uploadId: string) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uploadId)) return null
    return join(dir, '.multipart', uploadId)
  }
  const metaOf = (bucket: BucketName, key: string) => `${join(dir, '.meta', bucket, ...key.split('/'))}.json`
  /** The folder is there (or not made yet, as in a new checkout): a path missing under it is a key that is not there. */
  const folderUsable = async () => {
    const s = await stat(dir).catch((err: unknown) => (fsCode(err) === 'ENOENT' ? 'absent' : null))
    return s === 'absent' || (s !== null && s.isDirectory())
  }
  /** A missing key is null; a folder that cannot be read (not a folder, no access) throws, as a bucket that does not answer. */
  const missing = async <T>(err: unknown, none: T): Promise<T> => {
    const code = fsCode(err)
    if ((code === 'ENOENT' || code === 'ENOTDIR') && (await folderUsable())) return none
    throw err
  }
  const fileStat = async (path: string) => {
    const s = await stat(path).catch((err: unknown) => missing(err, null))
    return s?.isFile() ? s : null
  }
  async function walk(root: string): Promise<string[]> {
    const out: string[] = []
    const entries = await readdir(root, { withFileTypes: true }).catch((err: unknown) => missing(err, []))
    for (const e of entries) {
      const path = join(root, e.name)
      if (e.isDirectory()) out.push(...(await walk(path)))
      else if (e.isFile() && !e.name.startsWith('.tmp-')) out.push(path)
    }
    return out
  }
  return storeOn(
    'fs',
    {
      async write(bucket, key, body, contentType, expectBytes) {
        const file = fileOf(bucket, key)
        await mkdir(dirname(file), { recursive: true })
        await mkdir(dirname(metaOf(bucket, key)), { recursive: true })
        const tmp = join(dirname(file), `.tmp-${randomUUID()}`)
        const hash = createHash('sha256')
        let size = 0
        const handle = await open(tmp, 'w')
        let kept = false
        try {
          for await (const chunk of chunksOf(body)) {
            size += chunk.byteLength
            // Longer than signed: stop reading at once, keep nothing.
            if (expectBytes !== undefined && size > expectBytes) return null
            hash.update(chunk)
            // Synchronous on purpose (see the header): the socket is not read while the chunk goes to disk.
            for (let at = 0; at < chunk.byteLength; ) at += writeSync(handle.fd, chunk, at, chunk.byteLength - at)
          }
          if (expectBytes !== undefined && size !== expectBytes) return null
          await handle.close()
          await writeFile(metaOf(bucket, key), JSON.stringify({ contentType }))
          await rename(tmp, file)
          kept = true
          return { sizeBytes: size, sha256: hash.digest('hex') }
        } finally {
          if (!kept) {
            await handle.close().catch(() => {})
            await rm(tmp, { force: true })
          }
        }
      },
      async read(bucket, key) {
        const file = fileOf(bucket, key)
        const s = await fileStat(file)
        if (!s) return null
        const meta = JSON.parse(await readFile(metaOf(bucket, key), 'utf8').catch(() => '{}')) as { contentType?: string }
        return {
          sizeBytes: s.size,
          contentType: meta.contentType ?? 'application/octet-stream',
          etag: createHash('sha256').update(`${s.size}:${s.mtimeMs}:${s.ino}`).digest('hex').slice(0, 32),
          body: (range) => {
            if (!range) return Bun.file(file).stream() as ReadableStream<Uint8Array>
            const [start, end] = sliceOf(s.size, range)
            return fileRange(file, start, end)
          },
        }
      },
      async remove(bucket, key) {
        const file = fileOf(bucket, key)
        if (!(await fileStat(file))) return 0
        await rm(file, { force: true })
        await rm(metaOf(bucket, key), { force: true })
        return 1
      },
      async keys(bucket, prefix) {
        const root = join(dir, bucket)
        const start = join(root, ...prefix.split('/').filter(Boolean))
        return (await walk(start)).map((p) => relative(root, p).split(sep).join('/')).filter((k) => k.startsWith(prefix))
      },
      async createParts(bucket, key, contentType) {
        const uploadId = randomUUID()
        const folder = uploadDir(uploadId) as string
        await mkdir(folder, { recursive: true })
        await writeFile(join(folder, 'upload.json'), JSON.stringify({ bucket, key, contentType }))
        return uploadId
      },
      async writePart(uploadId, n, body, sizeBytes) {
        const folder = uploadDir(uploadId)
        if (!folder) throw new MultipartIncompleteError('upload_gone')
        const tmp = join(folder, `.tmp-${randomUUID()}`)
        const handle = await open(tmp, 'w')
        let size = 0
        let kept = false
        try {
          for await (const chunk of chunksOf(body)) {
            size += chunk.byteLength
            if (size > sizeBytes) break
            // Synchronous, like `write` (see the header).
            for (let at = 0; at < chunk.byteLength; ) at += writeSync(handle.fd, chunk, at, chunk.byteLength - at)
          }
          await handle.close()
          if (size !== sizeBytes) {
            await rm(join(folder, String(n)), { force: true })
            return false
          }
          await rename(tmp, join(folder, String(n)))
          kept = true
          return true
        } finally {
          if (!kept) {
            await handle.close().catch(() => {})
            await rm(tmp, { force: true })
          }
        }
      },
      async parts(uploadId) {
        const folder = uploadDir(uploadId)
        if (!folder) return null
        const meta = await readFile(join(folder, 'upload.json'), 'utf8').catch(() => null)
        if (meta === null) return null
        const { bucket, key, contentType } = JSON.parse(meta) as { bucket: BucketName; key: string; contentType: string }
        return {
          bucket,
          key,
          contentType,
          async sizes() {
            const out = new Map<number, number>()
            for (const name of await readdir(folder).catch(() => [] as string[])) {
              if (!/^[1-9][0-9]{0,4}$/.test(name)) continue
              const s = await fileStat(join(folder, name))
              if (s) out.set(Number(name), s.size)
            }
            return out
          },
        }
      },
      async joinParts(uploadId, partCount) {
        const folder = uploadDir(uploadId) as string
        const { bucket, key, contentType } = JSON.parse(await readFile(join(folder, 'upload.json'), 'utf8')) as { bucket: BucketName; key: string; contentType: string }
        const file = fileOf(bucket, key)
        await mkdir(dirname(file), { recursive: true })
        await mkdir(dirname(metaOf(bucket, key)), { recursive: true })
        const tmp = join(dirname(file), `.tmp-${randomUUID()}`)
        // One buffer for the whole copy, synchronous: joining makes no garbage and holds no more than a piece.
        const buf = new Uint8Array(READ_PIECE_BYTES)
        const hash = createHash('sha256')
        let size = 0
        const out = openSync(tmp, 'w')
        try {
          for (let n = 1; n <= partCount; n++) {
            const fd = openSync(join(folder, String(n)), 'r')
            try {
              for (;;) {
                const read = readSync(fd, buf, 0, buf.length, null)
                if (read === 0) break
                const piece = buf.subarray(0, read)
                hash.update(piece)
                for (let at = 0; at < read; ) at += writeSync(out, piece, at, read - at)
                size += read
              }
            } finally {
              closeSync(fd)
            }
          }
        } catch (err) {
          closeSync(out)
          await rm(tmp, { force: true })
          throw err
        }
        closeSync(out)
        await writeFile(metaOf(bucket, key), JSON.stringify({ contentType }))
        await rename(tmp, file)
        return { sizeBytes: size, sha256: hash.digest('hex') }
      },
      async dropParts(uploadId) {
        const folder = uploadDir(uploadId)
        if (folder) await rm(folder, { recursive: true, force: true })
      },
    },
    options,
  )
}
