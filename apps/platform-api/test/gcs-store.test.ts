/**
 * The `gcs` driver (PLT-19 step 2) against stand-ins for the GKE metadata server, IAM `signBlob` and Cloud Storage
 * (test/helpers/gcp-standin.ts): the whole store contract on a versioned bucket with signed URLs checked (what
 * fake-gcs-server cannot do: test/gcs-store.integration.ts runs the contract there), and what a real service is not
 * made to do in a test: a token that expires, a metadata server that refuses, a resumable chunk kept short, a session
 * on another origin, a backend error, and a compose tree from more parts than one compose takes.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash, verify as rsaVerify } from 'node:crypto'
import { createGcsStore, metadataCredentials, UPLOAD_CHUNK_BYTES } from '../src/modules/storage/gcs-store.ts'
import { v4Parts } from '../src/modules/storage/gcs-sign.ts'
import { MULTIPART_MIN_PART_BYTES, MultipartIncompleteError, ObjectStoreUnavailableError, type ObjectStore } from '../src/modules/storage/object-store.ts'
import { storeContract } from '../src/modules/storage/store-contract.ts'
import { STANDIN_EMAIL, startCredentialsStandIn, startGcsStandIn, type CredentialsStandIn, type GcsStandIn } from './helpers/gcp-standin.ts'

const creds: CredentialsStandIn = startCredentialsStandIn()
const gcs: GcsStandIn = startGcsStandIn(creds)
gcs.buckets.set('standin-objects', true)
gcs.buckets.set('standin-exports', false)
afterAll(() => {
  gcs.stop()
  creds.stop()
})

const QUARTER = 256 * 1024
const text = (s: string) => new TextEncoder().encode(s)
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const orgKey = () => `orgs/${crypto.randomUUID()}/contract/${crypto.randomUUID()}`

function store(opts: { callTimeoutMs?: number; uploadChunkBytes?: number; composeMaxSources?: number; buckets?: { objects: string; exports: string } } = {}): ObjectStore {
  return createGcsStore({
    endpoint: gcs.origin,
    publicEndpoint: null,
    buckets: opts.buckets ?? { objects: 'standin-objects', exports: 'standin-exports' },
    credentials: metadataCredentials({ metadataOrigin: creds.origin, iamEndpoint: creds.origin }),
    uploadChunkBytes: opts.uploadChunkBytes ?? QUARTER,
    ...(opts.callTimeoutMs ? { callTimeoutMs: opts.callTimeoutMs } : {}),
    ...(opts.composeMaxSources ? { composeMaxSources: opts.composeMaxSources } : {}),
  })
}

function chunked(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
  let offset = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close()
      controller.enqueue(bytes.subarray(offset, offset + size))
      offset += size
    },
  })
}

async function bytesOf(stream: ReadableStream<Uint8Array> | null): Promise<Uint8Array | null> {
  return stream ? new Uint8Array(await new Response(stream).arrayBuffer()) : null
}

/** Every string an error carries, to look for what must never be in one. */
const errorText = (err: unknown) => (err instanceof Error ? `${err.name} ${err.message} ${String((err as { reason?: unknown }).reason)} ${String(err.cause ?? '')}` : String(err))

// The contract, versioned and with signed URLs checked; chunks of 256 KiB, so the 3 MiB stream takes 13 of them.
storeContract('gcs @ stand-in (versioned, signatures checked)', () => ({ store: store(), versioned: true }))

describe('gcs driver (stand-ins)', () => {
  let s: ObjectStore
  beforeAll(() => {
    s = store()
  })

  test('every JSON API request carries a token the metadata server handed out; one token serves many calls', async () => {
    const before = creds.tokens.length
    const fresh = store()
    const key = orgKey()
    gcs.seen.length = 0
    await fresh.put('objects', key, text('a'), { contentType: 'text/plain' })
    await fresh.head('objects', key)
    await fresh.get('objects', key)
    await fresh.deleteObject('objects', key)
    expect(creds.tokens.length - before).toBe(1)
    expect(gcs.seen.length).toBeGreaterThan(3)
    expect(gcs.seen.every((r) => r.authorised)).toBe(true)
  })

  test('a token is fetched again five minutes before it expires; one that lives under ten minutes, at half its life', async () => {
    let now = 1_000_000
    const c = metadataCredentials({ metadataOrigin: creds.origin, now: () => now })
    creds.nextToken = { expiresIn: 3600 }
    const first = await c.token()
    now += (3600 - 301) * 1000
    expect(await c.token()).toBe(first)
    now += 2000
    creds.nextToken = { expiresIn: 400 }
    const second = await c.token()
    expect(second).not.toBe(first)
    now += 199_000
    expect(await c.token()).toBe(second)
    now += 2000
    expect(await c.token()).not.toBe(second)
  })

  test('concurrent calls share one token request', async () => {
    const before = creds.tokens.length
    const c = metadataCredentials({ metadataOrigin: creds.origin })
    const tokens = await Promise.all(Array.from({ length: 8 }, () => c.token()))
    expect(new Set(tokens).size).toBe(1)
    expect(creds.tokens.length - before).toBe(1)
  })

  test('a metadata server that refuses: calls fail with a reason naming it, check names the bucket, nothing carries a token', async () => {
    const c = metadataCredentials({ metadataOrigin: creds.origin })
    const refusing = createGcsStore({ endpoint: gcs.origin, publicEndpoint: null, buckets: { objects: 'standin-objects', exports: 'standin-exports' }, credentials: c })
    creds.nextToken = { status: 500 }
    const err = await refusing.head('objects', orgKey()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ObjectStoreUnavailableError)
    expect((err as ObjectStoreUnavailableError).reason).toBe('credentials_metadata_token_status_500')
    creds.nextToken = { status: 404 }
    expect(await refusing.check('objects')).toEqual({ ok: false, problem: 'the objects bucket "standin-objects" is not reachable (credentials_metadata_token_status_404)' })
    const unreachable = metadataCredentials({ metadataOrigin: 'http://127.0.0.1:9', timeoutMs: 2000 })
    expect(await unreachable.token().catch((e: { reason?: string }) => e.reason)).toMatch(/^metadata_token_/)
    for (const t of creds.tokens) expect(errorText(err)).not.toContain(t)
  })

  test('the signing account is the metadata server default one unless one is named; a refused signBlob is a presign failure', async () => {
    expect(await metadataCredentials({ metadataOrigin: creds.origin }).email()).toBe(STANDIN_EMAIL)
    expect(await metadataCredentials({ metadataOrigin: creds.origin, serviceAccount: 'other@p.iam.gserviceaccount.com' }).email()).toBe('other@p.iam.gserviceaccount.com')
    const other = createGcsStore({
      endpoint: gcs.origin,
      publicEndpoint: null,
      buckets: { objects: 'standin-objects', exports: 'standin-exports' },
      credentials: metadataCredentials({ metadataOrigin: creds.origin, iamEndpoint: creds.origin, serviceAccount: 'other@p.iam.gserviceaccount.com' }),
    })
    const err = await other.presignGet('objects', orgKey(), { expiresInSeconds: 60, downloadName: 'a.txt', contentType: 'text/plain' }).catch((e: unknown) => e)
    expect((err as ObjectStoreUnavailableError).reason).toBe('credentials_sign_status_404')
  })

  test('a signed URL is signed by the service account through signBlob: the signature verifies with its key', async () => {
    const before = creds.signed.length
    const key = orgKey()
    const { url } = await s.presignGet('objects', key, { expiresInSeconds: 300, downloadName: 'x.txt', contentType: 'text/plain', versionId: '123' })
    expect(creds.signed.length - before).toBe(1)
    const u = new URL(url)
    expect(u.searchParams.get('X-Goog-Credential')?.startsWith(`${STANDIN_EMAIL}/`)).toBe(true)
    expect(u.searchParams.get('generation')).toBe('123')
    const payload = creds.signed[creds.signed.length - 1] as string
    expect(rsaVerify('sha256', Buffer.from(payload), creds.publicKey, Buffer.from(u.searchParams.get('X-Goog-Signature') as string, 'hex'))).toBe(true)
    // The payload is the string to sign of exactly this URL.
    const query: Record<string, string> = {}
    for (const [k, v] of u.searchParams) if (!k.startsWith('X-Goog-')) query[k] = v
    const datetime = u.searchParams.get('X-Goog-Date') as string
    const at = new Date(`${datetime.slice(0, 4)}-${datetime.slice(4, 6)}-${datetime.slice(6, 8)}T${datetime.slice(9, 11)}:${datetime.slice(11, 13)}:${datetime.slice(13, 15)}Z`)
    expect(v4Parts({ method: 'GET', origin: gcs.origin, bucket: 'standin-objects', object: key, email: STANDIN_EMAIL, now: at, expiresInSeconds: 300, query }).stringToSign).toBe(payload)
    // GCS refuses a lifetime over 7 days: so does the driver, before signing.
    await expect(s.presignPut('objects', key, { expiresInSeconds: 604_801, contentType: 'text/plain', sizeBytes: 1 })).rejects.toThrow(RangeError)
  })

  test('deleting in a versioned bucket removes every generation for good, across listing pages (3 items a page)', async () => {
    const key = orgKey()
    for (const body of ['one', 'two', 'three', 'four']) await s.put('objects', key, text(body), { contentType: 'text/plain' })
    expect(gcs.generations('standin-objects').filter((g) => g.name === key).length).toBe(4)
    expect(await s.deleteObject('objects', key)).toEqual({ deletedVersions: 4 })
    expect(gcs.generations('standin-objects').filter((g) => g.name === key)).toEqual([])
    // Every delete named a generation (a delete without one only hides the object in a versioned bucket).
    const deletes = gcs.seen.filter((r) => r.method === 'DELETE' && r.path.endsWith(encodeURIComponent(key)))
    expect(deletes.length).toBe(4)
    expect(deletes.every((r) => r.query.includes('generation'))).toBe(true)
  })

  test('a whole read is pinned to the first generation: a write in the middle ends it with `changed` in a bucket without versions', async () => {
    const pinned = createGcsStore({ endpoint: gcs.origin, publicEndpoint: null, buckets: { objects: 'standin-objects', exports: 'standin-exports' }, credentials: metadataCredentials({ metadataOrigin: creds.origin }), getRangeBytes: 1024 })
    const key = orgKey()
    const body = new Uint8Array(5000).map((_, i) => i % 251)
    await pinned.put('exports', key, body, { contentType: 'application/octet-stream' })
    const reader = (await pinned.get('exports', key))!.getReader()
    await reader.read()
    await pinned.put('exports', key, new Uint8Array(5000), { contentType: 'application/octet-stream' })
    let err: unknown
    try {
      for (;;) if ((await reader.read()).done) break
    } catch (e) {
      err = e
    }
    // The range already asked for may have come from the first version; the next one cannot.
    expect((err as ObjectStoreUnavailableError | undefined)?.reason).toBe('changed')
    // In the versioned bucket the old generation still reads whole.
    await pinned.put('objects', key, body, { contentType: 'application/octet-stream' })
    const r2 = (await pinned.get('objects', key))!.getReader()
    const first = await r2.read()
    await pinned.put('objects', key, new Uint8Array(5000), { contentType: 'application/octet-stream' })
    const rest: Uint8Array[] = [first.value as Uint8Array]
    for (;;) {
      const c = await r2.read()
      if (c.done) break
      rest.push(c.value)
    }
    expect(sha(new Uint8Array(await new Blob(rest).arrayBuffer()))).toBe(sha(body))
    await pinned.deleteObject('objects', key)
    await pinned.deleteObject('exports', key)
  })

  test('a resumable chunk the service keeps short is sent again from where it stopped', async () => {
    const key = orgKey()
    const body = new Uint8Array(QUARTER * 3 + 11).map((_, i) => (i * 7) % 256)
    gcs.behave('short_ack')
    const put = await s.put('exports', key, chunked(body, 50_000), { contentType: 'application/octet-stream' })
    expect(put).toMatchObject({ sizeBytes: body.length, sha256: sha(body) })
    expect(sha((await bytesOf(await s.get('exports', key)))!)).toBe(sha(body))
    await s.deleteObject('exports', key)
  })

  test('an empty stream and a stream of exactly one chunk are stored', async () => {
    for (const body of [new Uint8Array(0), new Uint8Array(QUARTER).fill(9)]) {
      const key = orgKey()
      expect(await s.put('exports', key, chunked(body, 1000), { contentType: 'application/octet-stream' })).toMatchObject({ sizeBytes: body.length, sha256: sha(body) })
      expect(await s.head('exports', key)).toMatchObject({ sizeBytes: body.length })
      await s.deleteObject('exports', key)
    }
  })

  test('a resumable session on another origin is refused before a byte is sent there', async () => {
    gcs.behave('session_elsewhere')
    const err = await s.put('exports', orgKey(), chunked(text('secret bytes'), 4), { contentType: 'text/plain' }).catch((e: unknown) => e)
    expect((err as ObjectStoreUnavailableError).reason).toBe('session_elsewhere')
    expect(errorText(err)).not.toContain('upload_id')
  })

  test('a GCS error answer names its reason; no error carries a URL, a token or a session id', async () => {
    gcs.behave('backend_error')
    const err = await s.head('objects', orgKey()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ObjectStoreUnavailableError)
    expect((err as ObjectStoreUnavailableError).reason).toBe('backendError')
    const down = createGcsStore({ endpoint: 'http://127.0.0.1:9', publicEndpoint: null, buckets: { objects: 'b-objects', exports: 'b-exports' }, credentials: metadataCredentials({ metadataOrigin: creds.origin }), callTimeoutMs: 2000 })
    const refused = await down.put('objects', orgKey(), text('x'), { contentType: 'text/plain' }).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(ObjectStoreUnavailableError)
    for (const e of [err, refused]) {
      expect(errorText(e)).not.toMatch(/https?:\/\//)
      for (const t of creds.tokens) expect(errorText(e)).not.toContain(t)
    }
  })

  test('check: a bucket that answers is fine without its marker; a missing bucket says so', async () => {
    expect(await s.check('objects')).toEqual({ ok: true })
    const missing = store({ buckets: { objects: 'no-such-bucket', exports: 'standin-exports' } })
    expect(await missing.check('objects')).toEqual({ ok: false, problem: 'the objects bucket "no-such-bucket" does not exist' })
  })

  test('a multipart write of more parts than one compose joins is joined as a tree; its folder is gone afterwards', async () => {
    const tree = store({ composeMaxSources: 2 })
    const key = orgKey()
    const parts = [1, 2, 3, 4].map((n) => new Uint8Array(MULTIPART_MIN_PART_BYTES).fill(n))
    const tail = text('tail')
    const { uploadId } = await tree.createMultipart('exports', key, { contentType: 'application/x-tree' })
    for (const [i, p] of parts.entries()) await tree.uploadPart('exports', key, uploadId, i + 1, p, p.length)
    await tree.uploadPart('exports', key, uploadId, 5, tail, tail.length)
    const before = gcs.seen.length
    const done = await tree.completeMultipart('exports', key, uploadId, 5)
    // 5 parts, 2 at a time: 3 joins, then 2, then the key.
    expect(gcs.seen.slice(before).filter((r) => r.path.endsWith('/compose')).length).toBe(6)
    const whole = new Uint8Array(await new Blob([...parts, tail]).arrayBuffer())
    expect(done.sizeBytes).toBe(whole.length)
    expect(await tree.head('exports', key)).toMatchObject({ sizeBytes: whole.length, contentType: 'application/x-tree' })
    expect(sha((await bytesOf(await tree.get('exports', key)))!)).toBe(sha(whole))
    expect(gcs.generations('standin-exports').filter((g) => g.name.startsWith(`.uploads/${uploadId}/`))).toEqual([])
    await tree.deleteObject('exports', key)
  })

  test("an upload id belongs to its key: another key's calls find it gone and its abort leaves it alone", async () => {
    const key = orgKey()
    const other = orgKey()
    const { uploadId } = await s.createMultipart('exports', key, { contentType: 'text/plain' })
    await s.uploadPart('exports', key, uploadId, 1, text('mine'), 4)
    const reason = (p: Promise<unknown>) => p.then(() => 'none', (e) => (e instanceof MultipartIncompleteError ? e.reason : String(e)))
    expect(await reason(s.uploadPart('exports', other, uploadId, 1, text('x'), 1))).toBe('upload_gone')
    expect(await reason(s.completeMultipart('exports', other, uploadId, 1))).toBe('upload_gone')
    await s.abortMultipart('exports', other, uploadId)
    expect((await s.completeMultipart('exports', key, uploadId, 1)).sizeBytes).toBe(4)
    await s.deleteObject('exports', key)
  })

  test('the default chunk is a multiple of 256 KiB; another chunk size is refused', () => {
    expect(UPLOAD_CHUNK_BYTES % QUARTER).toBe(0)
    for (const bad of [1000, QUARTER + 1, 0]) expect(() => store({ uploadChunkBytes: bad })).toThrow(RangeError)
  })
})

describe('storage.ts check for gcs buckets (stand-in metadata)', () => {
  const ORIGIN = 'https://app.nexgile.test'
  const good = (role: 'objects' | 'exports') => ({
    iamConfiguration: { publicAccessPrevention: 'enforced', uniformBucketLevelAccess: { enabled: true } },
    encryption: { defaultKmsKeyName: 'projects/p/locations/l/keyRings/r/cryptoKeys/storage' },
    lifecycle: {
      rule: [
        { action: { type: 'Delete' }, condition: { age: 1, matchesPrefix: ['.uploads/'] } },
        role === 'objects' ? { action: { type: 'Delete' }, condition: { daysSinceNoncurrentTime: 35 } } : { action: { type: 'Delete' }, condition: { age: 8 } },
      ],
    },
    cors: [{ origin: [ORIGIN], method: role === 'objects' ? ['PUT'] : ['PUT', 'GET'], responseHeader: ['Content-Type', 'x-goog-content-length-range'], maxAgeSeconds: 3600 }],
  })
  const buckets = { objects: 'check-objects', exports: 'check-exports' }
  const run = async (env: 'development' | 'production' = 'production') => {
    const { checkGcsBuckets } = await import('../src/modules/storage/bucket-check.ts')
    const c = metadataCredentials({ metadataOrigin: creds.origin })
    return checkGcsBuckets({ buckets, endpoint: gcs.origin, publicEndpoint: null, publicOrigin: ORIGIN, env, token: () => c.token() })
  }
  const line = (lines: Awaited<ReturnType<typeof run>>, bucket: string, setting: string) => lines.find((l) => l.bucket === bucket && l.setting === setting)
  beforeAll(() => {
    gcs.buckets.set('check-objects', true)
    gcs.buckets.set('check-exports', false)
  })
  const reset = () => {
    gcs.buckets.set('check-objects', true)
    gcs.buckets.set('check-exports', false)
    gcs.bucketSettings.set('check-objects', good('objects'))
    gcs.bucketSettings.set('check-exports', good('exports'))
    gcs.publicBuckets.clear()
  }

  test('correct settings: every row of both buckets is ok', async () => {
    reset()
    const lines = await run()
    expect(lines.map((l) => `${l.level} ${l.bucket} ${l.setting}`)).toEqual(
      ['check-objects', 'check-exports'].flatMap((b) => ['exists', 'versioning', 'public_access_block', 'anonymous_access', 'encryption', 'lifecycle', 'cors'].map((s) => `ok ${b} ${s}`)),
    )
  })

  test('each changed setting fails its row (and only its row)', async () => {
    const cases: Array<{ change: () => void; bucket: string; setting: string; detail: string }> = [
      { change: () => gcs.buckets.set('check-objects', false), bucket: 'check-objects', setting: 'versioning', detail: 'must be Enabled (is off)' },
      { change: () => gcs.buckets.set('check-exports', true), bucket: 'check-exports', setting: 'versioning', detail: 'must be off for short-lived objects (is Enabled)' },
      {
        change: () => gcs.bucketSettings.set('check-objects', { ...good('objects'), iamConfiguration: { publicAccessPrevention: 'inherited', uniformBucketLevelAccess: { enabled: false } } }),
        bucket: 'check-objects',
        setting: 'public_access_block',
        detail: 'public access prevention must be enforced (is inherited); uniform bucket-level access must be on (no object ACLs)',
      },
      { change: () => gcs.publicBuckets.add('check-exports'), bucket: 'check-exports', setting: 'anonymous_access', detail: 'anonymous requests got 200 and 200, expected 401 or 403' },
      { change: () => gcs.bucketSettings.set('check-exports', { ...good('exports'), encryption: {} }), bucket: 'check-exports', setting: 'encryption', detail: 'no default Cloud KMS key' },
      {
        change: () => gcs.bucketSettings.set('check-objects', { ...good('objects'), lifecycle: { rule: [{ action: { type: 'Delete' }, condition: { daysSinceNoncurrentTime: 90 } }] } }),
        bucket: 'check-objects',
        setting: 'lifecycle',
        detail: 'missing: delete what multipart uploads left under .uploads/ after 1 day; delete non-current versions after 35 days',
      },
      {
        change: () => gcs.bucketSettings.set('check-exports', { ...good('exports'), lifecycle: { rule: [{ action: { type: 'Delete' }, condition: { age: 1, matchesPrefix: ['.uploads/'] } }, { action: { type: 'Delete' }, condition: { age: 8, matchesPrefix: ['tmp/'] } }] } }),
        bucket: 'check-exports',
        setting: 'lifecycle',
        detail: 'missing: delete objects after 8 days',
      },
      {
        change: () => gcs.bucketSettings.set('check-objects', { ...good('objects'), cors: [{ origin: [ORIGIN, 'https://evil.test'], method: ['PUT', 'GET'], responseHeader: ['Content-Type'] }] }),
        bucket: 'check-objects',
        setting: 'cors',
        detail: 'GET must not be allowed from browsers; the x-goog-content-length-range header is not allowed; other origins are allowed (https://evil.test)',
      },
      { change: () => gcs.bucketSettings.set('check-exports', { ...good('exports'), cors: [] }), bucket: 'check-exports', setting: 'cors', detail: 'no CORS rules' },
    ]
    for (const c of cases) {
      reset()
      c.change()
      const lines = await run()
      expect(line(lines, c.bucket, c.setting)).toEqual({ level: 'error', bucket: c.bucket, setting: c.setting as never, detail: c.detail })
      expect(lines.filter((l) => l.level !== 'ok').length).toBe(1)
    }
  })

  test('development: a missing KMS key or lifecycle rule is a warning; a missing bucket or a refused token is an error naming it', async () => {
    reset()
    gcs.bucketSettings.set('check-objects', { ...good('objects'), encryption: {}, lifecycle: {} })
    const dev = await run('development')
    expect([line(dev, 'check-objects', 'encryption')?.level, line(dev, 'check-objects', 'lifecycle')?.level]).toEqual(['warning', 'warning'])
    gcs.buckets.delete('check-exports')
    expect(line(await run(), 'check-exports', 'exists')).toEqual({ level: 'error', bucket: 'check-exports', setting: 'exists', detail: 'the exports bucket does not answer (status_404)' })
    reset()
    creds.nextToken = { status: 403 }
    const { checkGcsBuckets } = await import('../src/modules/storage/bucket-check.ts')
    const c = metadataCredentials({ metadataOrigin: creds.origin })
    const refused = await checkGcsBuckets({ buckets, endpoint: gcs.origin, publicEndpoint: null, publicOrigin: ORIGIN, env: 'production', token: () => c.token() })
    expect(refused[0]).toEqual({ level: 'error', bucket: 'check-objects', setting: 'exists', detail: 'the objects bucket does not answer (metadata_token_status_403)' })
  })
})
