/**
 * The `memory` (unit tests) and `fs` (development and test) drivers of `ObjectStore` (PLT-17 step 3). Both keep the
 * same rules as the `s3` driver: keys from the service's layout only, every version removed on delete (`memory` keeps
 * versions in the `objects` bucket as a versioned bucket does; `fs` keeps one), and signed URLs that bind the method,
 * expiry, content type and length (`dev-signing.ts`), answered by `handleSigned` behind the development route.
 *
 * `fs` stores `<dir>/<bucket>/<key>`, with the content type in `<dir>/.meta/<bucket>/<key>.json`; a write goes to a
 * temporary file first and is renamed into place, so a reader never sees half a file.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { DevSigner, devToken } from './dev-signing.ts'
import { assertKey, assertPrefix, contentDisposition, type BucketName, type ObjectHead, type ObjectStore, type PutResult } from './object-store.ts'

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

async function readAll(body: ReadableStream<Uint8Array> | Uint8Array): Promise<Uint8Array> {
  if (body instanceof Uint8Array) return body
  return new Uint8Array(await new Response(body).arrayBuffer())
}

const mediaType = (value: string | null | undefined) => (value ?? '').split(';')[0]!.trim().toLowerCase()
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const refuse = (status: number, code: string) => new Response(`<Error><Code>${code}</Code></Error>`, { status, headers: { 'Content-Type': 'application/xml' } })

interface Backend {
  write(bucket: BucketName, key: string, bytes: Uint8Array, contentType: string): Promise<string | undefined>
  read(bucket: BucketName, key: string, versionId?: string): Promise<{ bytes: Uint8Array; contentType: string; versionId?: string } | null>
  remove(bucket: BucketName, key: string): Promise<number>
  keys(bucket: BucketName, prefix: string): Promise<string[]>
}

function storeOn(driver: 'fs' | 'memory', backend: Backend, options: LocalStoreOptions): DevObjectStore {
  const signer = new DevSigner(options.baseUrl, options.now, options.signingKey)
  const store: DevObjectStore = {
    driver,
    async put(bucket, key, body, meta) {
      assertKey(key)
      const bytes = await readAll(body)
      const versionId = await backend.write(bucket, key, bytes, meta.contentType)
      return { sizeBytes: bytes.byteLength, sha256: sha256(bytes), ...(versionId ? { versionId } : {}) } satisfies PutResult
    },
    async get(bucket, key, opts = {}) {
      assertKey(key)
      const found = await backend.read(bucket, key, opts.versionId)
      return found ? new Response(found.bytes).body : null
    },
    async head(bucket, key) {
      assertKey(key)
      const found = await backend.read(bucket, key)
      if (!found) return null
      return { sizeBytes: found.bytes.byteLength, contentType: found.contentType, etag: sha256(found.bytes).slice(0, 32), ...(found.versionId ? { versionId: found.versionId } : {}) } satisfies ObjectHead
    },
    async deleteObject(bucket, key) {
      assertKey(key)
      return { deletedVersions: await backend.remove(bucket, key) }
    },
    async deleteKeys(bucket, keys) {
      for (const key of keys) assertKey(key)
      let versions = 0
      for (const key of new Set(keys)) versions += await backend.remove(bucket, key)
      return { deletedVersions: versions }
    },
    async deletePrefix(bucket, prefix) {
      assertPrefix(prefix)
      let objects = 0
      let versions = 0
      for (const key of await backend.keys(bucket, prefix)) {
        const n = await backend.remove(bucket, key)
        if (n > 0) objects++
        versions += n
      }
      return { deletedObjects: objects, deletedVersions: versions }
    },
    async list(bucket, prefix, opts = {}) {
      assertPrefix(prefix)
      return (await backend.keys(bucket, prefix)).sort().slice(0, opts.limit ?? 1000)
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
    async handleSigned(request) {
      const checked = signer.verify(devToken(request.url), request.method)
      if ('refused' in checked) return refuse(403, checked.refused === 'expired' ? 'AccessDenied' : 'SignatureDoesNotMatch')
      const g = checked.grant
      if (g.m === 'PUT') {
        if (mediaType(request.headers.get('content-type')) !== mediaType(g.t)) return refuse(403, 'SignatureDoesNotMatch')
        const bytes = new Uint8Array(await request.arrayBuffer())
        if (bytes.byteLength !== g.n) return refuse(403, 'SignatureDoesNotMatch')
        await backend.write(g.b, g.k, bytes, request.headers.get('content-type') ?? g.t)
        return new Response(null, { status: 200 })
      }
      const found = await backend.read(g.b, g.k, g.v)
      if (!found) return refuse(404, 'NoSuchKey')
      return new Response(found.bytes, { status: 200, headers: { 'Content-Type': g.t, 'Content-Disposition': g.d ?? 'attachment', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
    },
  }
  return store
}

/** In memory; the `objects` bucket keeps versions like a versioned bucket. */
export function createMemoryStore(options: LocalStoreOptions): DevObjectStore {
  const data = new Map<string, Array<{ bytes: Uint8Array; contentType: string; versionId: string }>>()
  const id = (bucket: BucketName, key: string) => `${bucket}\u0000${key}`
  return storeOn(
    'memory',
    {
      async write(bucket, key, bytes, contentType) {
        const versionId = randomUUID().replace(/-/g, '')
        const entry = { bytes: new Uint8Array(bytes), contentType, versionId }
        const list = data.get(id(bucket, key)) ?? []
        data.set(id(bucket, key), bucket === 'objects' ? [...list, entry] : [entry])
        return bucket === 'objects' ? versionId : undefined
      },
      async read(bucket, key, versionId) {
        const list = data.get(id(bucket, key))
        const found = versionId ? list?.find((v) => v.versionId === versionId) : list?.at(-1)
        return found ? { bytes: found.bytes, contentType: found.contentType, ...(bucket === 'objects' ? { versionId: found.versionId } : {}) } : null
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
    },
    options,
  )
}

/** Files under `dir` (OBJECT_STORAGE_FS_DIR); one version per key. */
export function createFsStore(dir: string, options: LocalStoreOptions): DevObjectStore {
  const fileOf = (bucket: BucketName, key: string) => join(dir, bucket, ...key.split('/'))
  const metaOf = (bucket: BucketName, key: string) => `${join(dir, '.meta', bucket, ...key.split('/'))}.json`
  const exists = async (path: string) => (await stat(path).catch(() => null))?.isFile() === true
  async function walk(root: string): Promise<string[]> {
    const out: string[] = []
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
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
      async write(bucket, key, bytes, contentType) {
        const file = fileOf(bucket, key)
        await mkdir(dirname(file), { recursive: true })
        await mkdir(dirname(metaOf(bucket, key)), { recursive: true })
        const tmp = join(dirname(file), `.tmp-${randomUUID()}`)
        await writeFile(tmp, bytes)
        await writeFile(metaOf(bucket, key), JSON.stringify({ contentType }))
        await rename(tmp, file)
        return undefined
      },
      async read(bucket, key) {
        const file = fileOf(bucket, key)
        if (!(await exists(file))) return null
        const meta = JSON.parse(await readFile(metaOf(bucket, key), 'utf8').catch(() => '{}')) as { contentType?: string }
        return { bytes: new Uint8Array(await readFile(file)), contentType: meta.contentType ?? 'application/octet-stream' }
      },
      async remove(bucket, key) {
        const file = fileOf(bucket, key)
        if (!(await exists(file))) return 0
        await rm(file, { force: true })
        await rm(metaOf(bucket, key), { force: true })
        return 1
      },
      async keys(bucket, prefix) {
        const root = join(dir, bucket)
        const start = join(root, ...prefix.split('/').filter(Boolean))
        return (await walk(start)).map((p) => relative(root, p).split(sep).join('/')).filter((k) => k.startsWith(prefix))
      },
    },
    options,
  )
}
