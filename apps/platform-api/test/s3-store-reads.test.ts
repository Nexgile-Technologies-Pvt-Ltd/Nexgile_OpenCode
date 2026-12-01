/**
 * The s3 driver's reads against a stand-in S3 server (WEB-14), for what the local S3 server cannot be made to do:
 * how many bytes a whole read asks for ahead of its reader (ranges, one ahead: Bun reads any body off the socket as
 * fast as it comes), an object written again in the middle of a read, a range that comes short, a body that stops,
 * an answer that never comes, and S3 error answers. The same reads against SeaweedFS are in
 * test/object-storage.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { ObjectStoreUnavailableError } from '../src/modules/storage/object-store.ts'
import { createS3Store } from '../src/modules/storage/s3-store.ts'

const KiB = 1024
/** Each test reads its own key, so a request still on its way from an earlier test changes nothing here. */
let KEY = ''

interface Seen {
  path: string
  range: string | null
  ifMatch: string | null
  signed: boolean
  at: number
}

/** What the stand-in answers for the next GET of a key, else the object as S3 would. */
type Behaviour = 'stall_headers' | 'stall_body' | 'short' | 'forbidden'

let server: ReturnType<typeof Bun.serve>
let objects = new Map<string, { bytes: Uint8Array; etag: string }>()
let seen: Seen[] = []
let behaviours: Behaviour[] = []
const path = () => `/stand-in-objects/${KEY}`
/** The requests for this test's key. */
const mine = () => seen.filter((s) => s.path === path())

function store(opts: { getRangeBytes?: number; streamIdleMs?: number; callTimeoutMs?: number } = {}) {
  return createS3Store({
    endpoint: `http://127.0.0.1:${server.port}`,
    publicEndpoint: null,
    region: 'us-east-1',
    buckets: { objects: 'stand-in-objects', exports: 'stand-in-exports' },
    accessKeyId: 'stand-in-key-id',
    secretAccessKey: 'stand-in-secret',
    forcePathStyle: true,
    ...opts,
  })
}

function setObject(bytes: Uint8Array): void {
  objects.set(path(), { bytes, etag: `"${crypto.randomUUID()}"` })
}

async function readAll(stream: ReadableStream<Uint8Array> | null): Promise<Uint8Array> {
  if (!stream) throw new Error('no stream')
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

const s3Error = (status: number, code: string) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>m</Message></Error>`, { status, headers: { 'content-type': 'application/xml' } })

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      seen.push({ path: url.pathname, range: req.headers.get('range'), ifMatch: req.headers.get('if-match'), signed: url.searchParams.has('X-Amz-Signature'), at: Date.now() })
      const behaviour = url.pathname === path() || !url.pathname.startsWith('/stand-in-objects/orgs/') ? behaviours.shift() : undefined
      if (behaviour === 'stall_headers') {
        await Bun.sleep(5_000)
        return new Response('late')
      }
      if (behaviour === 'forbidden') return s3Error(403, 'AccessDenied')
      if (!url.pathname.startsWith('/stand-in-objects/') && !url.pathname.startsWith('/stand-in-exports/')) return s3Error(404, 'NoSuchBucket')
      const obj = objects.get(url.pathname)
      if (!obj) return s3Error(404, 'NoSuchKey')
      const ifMatch = req.headers.get('if-match')
      if (ifMatch && ifMatch !== obj.etag) return s3Error(412, 'PreconditionFailed')
      const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get('range') ?? '')
      if (!m) return new Response(obj.bytes, { headers: { etag: obj.etag } })
      const first = Number(m[1])
      if (first >= obj.bytes.byteLength) return s3Error(416, 'InvalidRange')
      const last = Math.min(Number(m[2]), obj.bytes.byteLength - 1)
      const headers = { etag: obj.etag, 'content-range': `bytes ${first}-${last}/${obj.bytes.byteLength}` }
      const part = obj.bytes.subarray(first, last + 1)
      if (behaviour === 'short') return new Response(part.subarray(0, part.byteLength - 10), { status: 206, headers })
      if (behaviour === 'stall_body') {
        return new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(part.subarray(0, 100))
            },
          }),
          { status: 206, headers },
        )
      }
      return new Response(part, { status: 206, headers })
    },
  })
})
afterAll(() => server.stop(true))

function reset(): void {
  objects = new Map()
  seen = []
  behaviours = []
  KEY = `orgs/${crypto.randomUUID()}/workspace_upload/${crypto.randomUUID()}`
}

describe('s3 driver reads (stand-in S3 server)', () => {
  test('a whole read asks for one range ahead of its reader, not the object: held after its first chunk, two ranges were asked for', async () => {
    reset()
    const bytes = randomBytes(1024 * KiB)
    setObject(bytes)
    const reader = (await store({ getRangeBytes: 64 * KiB }).get('objects', KEY))!.getReader()
    const first = await reader.read()
    expect(first.done).toBe(false)
    await Bun.sleep(300)
    expect(mine().map((s) => s.range)).toEqual(['bytes=0-65535', 'bytes=65536-131071'])
    expect(mine().every((s) => s.signed)).toBe(true)
    // The ranges after the first are pinned to its ETag.
    expect(mine()[0]!.ifMatch).toBeNull()
    expect(mine()[1]!.ifMatch).toBe(objects.get(path())!.etag)
    let got = first.value!.byteLength
    const parts = [first.value!]
    for (;;) {
      const r = await reader.read()
      if (r.done) break
      parts.push(r.value)
      got += r.value.byteLength
    }
    expect(got).toBe(bytes.byteLength)
    expect(Buffer.concat(parts).equals(bytes)).toBe(true)
    expect(mine()).toHaveLength(16)
  })

  test('whole reads: an object smaller than a range, one of exactly two ranges, an empty one and a missing one', async () => {
    reset()
    const small = randomBytes(1000)
    setObject(small)
    expect(Buffer.from(await readAll(await store({ getRangeBytes: 64 * KiB }).get('objects', KEY))).equals(small)).toBe(true)
    expect(mine()).toHaveLength(1)
    const exact = randomBytes(128 * KiB)
    setObject(exact)
    seen = []
    expect(Buffer.from(await readAll(await store({ getRangeBytes: 64 * KiB }).get('objects', KEY))).equals(exact)).toBe(true)
    expect(mine().map((s) => s.range)).toEqual(['bytes=0-65535', 'bytes=65536-131071'])
    setObject(new Uint8Array(0))
    expect(await readAll(await store().get('objects', KEY))).toEqual(new Uint8Array(0))
    objects.clear()
    expect(await store().get('objects', KEY)).toBeNull()
    expect(await store().get('objects', KEY, { range: { offset: 0, length: 10 } })).toBeNull()
  })

  test('an object written again during a whole read ends it with `changed`, never a mix of the two', async () => {
    reset()
    setObject(randomBytes(512 * KiB))
    const reader = (await store({ getRangeBytes: 64 * KiB }).get('objects', KEY))!.getReader()
    await reader.read()
    setObject(randomBytes(512 * KiB))
    const err = await (async () => {
      for (;;) if ((await reader.read()).done) return null
    })().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ObjectStoreUnavailableError)
    expect((err as ObjectStoreUnavailableError).reason).toBe('changed')
  })

  test('a range that comes short ends a whole read with `short_read`', async () => {
    reset()
    setObject(randomBytes(256 * KiB))
    behaviours = ['short']
    const err = await readAll(await store({ getRangeBytes: 64 * KiB }).get('objects', KEY)).catch((e: unknown) => e)
    expect((err as ObjectStoreUnavailableError).reason).toBe('short_read')
  })

  test('a body that stops ends the read with `stream_idle` after the idle limit; an answer that never comes ends it with `timeout`', async () => {
    reset()
    setObject(randomBytes(256 * KiB))
    behaviours = ['stall_body']
    let started = Date.now()
    const idle = await readAll(await store({ streamIdleMs: 400 }).get('objects', KEY, { range: { offset: 0, length: 64 * KiB } })).catch((e: unknown) => e)
    expect((idle as ObjectStoreUnavailableError).reason).toBe('stream_idle')
    expect(Date.now() - started).toBeLessThan(3_000)
    behaviours = ['stall_headers']
    started = Date.now()
    const late = await store({ callTimeoutMs: 400 })
      .get('objects', KEY)
      .catch((e: unknown) => e)
    expect(late).toBeInstanceOf(ObjectStoreUnavailableError)
    expect((late as ObjectStoreUnavailableError).reason).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(3_000)
  })

  test('an S3 error answer names its code, and no error carries the signed URL or a credential', async () => {
    reset()
    setObject(randomBytes(1000))
    behaviours = ['forbidden']
    const err = await store()
      .get('objects', KEY, { range: { offset: 0, length: 10 } })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ObjectStoreUnavailableError)
    expect((err as ObjectStoreUnavailableError).reason).toBe('AccessDenied')
    const dead = createS3Store({ endpoint: 'http://127.0.0.1:9', publicEndpoint: null, region: 'us-east-1', buckets: { objects: 'a', exports: 'b' }, accessKeyId: 'stand-in-key-id', secretAccessKey: 'stand-in-secret', forcePathStyle: true, callTimeoutMs: 1500 })
    const refused = await dead.get('objects', KEY).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(ObjectStoreUnavailableError)
    for (const e of [err, refused]) {
      const text = `${String(e)} ${JSON.stringify(e)} ${String((e as Error).cause ?? '')}`
      expect(text).not.toContain('X-Amz-Signature')
      expect(text).not.toContain('stand-in-secret')
      expect(text).not.toContain('stand-in-key-id')
    }
  })

  test('cancelling a whole read lets go of both ranges; the store reads on afterwards', async () => {
    reset()
    const bytes = randomBytes(512 * KiB)
    setObject(bytes)
    const s = store({ getRangeBytes: 64 * KiB })
    for (let i = 0; i < 20; i++) {
      const reader = (await s.get('objects', KEY))!.getReader()
      await reader.read()
      await reader.cancel()
    }
    expect(Buffer.from(await readAll(await s.get('objects', KEY))).equals(bytes)).toBe(true)
  })

  test('check: a bucket that answers is fine with or without its marker; a missing bucket says so', async () => {
    reset()
    expect(await store().check('objects')).toEqual({ ok: true })
    const missing = createS3Store({ endpoint: `http://127.0.0.1:${server.port}`, publicEndpoint: null, region: 'us-east-1', buckets: { objects: 'gone', exports: 'gone2' }, accessKeyId: 'k', secretAccessKey: 's', forcePathStyle: true })
    expect(await missing.check('objects')).toEqual({ ok: false, problem: 'the objects bucket "gone" does not exist' })
    behaviours = ['forbidden']
    expect(await store().check('objects')).toEqual({ ok: false, problem: 'the objects bucket "stand-in-objects" is not reachable (AccessDenied)' })
  })
})
