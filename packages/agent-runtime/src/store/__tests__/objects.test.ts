/** The two forms of the object store (RTM-1), against a folder and against a made-up S3 service of this process. No database, no network. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FolderObjects, S3Objects, sha256, StoreError, type ObjectStore } from '../index.ts'
import { fitsJsonb, keepValue, loadValue } from '../values.ts'

const folder = await mkdtemp(join(tmpdir(), 'nexgile-agents-objects-'))

/** What a bucket needs: PUT, GET, DELETE and a list of keys, 3 for each page. It checks that a request is signed with our key. */
const bucket = new Map<string, Uint8Array>()
let isDown = false
const service = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const url = new URL(request.url)
    const fault = (status: number, code: string) => new Response(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>made up</Message></Error>`, { status, headers: { 'content-type': 'application/xml' } })
    if (isDown) return fault(503, 'SlowDown')
    if (!(request.headers.get('authorization') ?? '').includes('Credential=test-key/')) return fault(403, 'AccessDenied')
    const [, name, ...rest] = decodeURIComponent(url.pathname).split('/')
    if (name !== 'agents') return fault(404, 'NoSuchBucket')
    const key = rest.join('/')
    if (request.method === 'GET' && key === '') {
      const keys = [...bucket.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix') ?? '')).sort()
      const page = keys.slice(0, 3)
      const contents = page.map((k) => `<Contents><Key>${k}</Key><Size>${bucket.get(k)!.length}</Size><LastModified>2026-12-01T00:00:00.000Z</LastModified><ETag>"x"</ETag></Contents>`).join('')
      return new Response(`<?xml version="1.0"?><ListBucketResult><Name>agents</Name><KeyCount>${page.length}</KeyCount><IsTruncated>${keys.length > 3}</IsTruncated>${contents}</ListBucketResult>`, { headers: { 'content-type': 'application/xml' } })
    }
    if (request.method === 'PUT') {
      bucket.set(key, new Uint8Array(await request.arrayBuffer()))
      return new Response(null, { headers: { etag: '"x"' } })
    }
    if (request.method === 'DELETE') {
      bucket.delete(key)
      return new Response(null, { status: 204 })
    }
    const bytes = bucket.get(key)
    return bytes ? new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes)) : fault(404, 'NoSuchKey')
  },
})
afterAll(async () => {
  await service.stop(true)
  await rm(folder, { recursive: true, force: true })
})

const s3 = (options: Partial<ConstructorParameters<typeof S3Objects>[0]> = {}) => new S3Objects({ bucket: 'agents', endpoint: `http://127.0.0.1:${service.port}`, region: 'eu-central-1', accessKeyId: 'test-key', secretAccessKey: 'hidden-word', prefix: 'runtime', ...options })
const stores: Array<[string, ObjectStore]> = [
  ['a folder', new FolderObjects(join(folder, 'store'))],
  ['S3', s3()],
]
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const codeOf = async (work: Promise<unknown>): Promise<unknown> => work.then(() => 'done', (err: unknown) => (err instanceof StoreError ? err.code : err))

for (const [name, objects] of stores) {
  describe(name, () => {
    test('gives back what was written, whole, also zero bytes and 5 MB, and nothing for another key', async () => {
      const large = new Uint8Array(5 * 1024 * 1024).map((_, i) => i % 251)
      for (const [key, value] of [['finance/runs/r1/a', bytes('first')], ['finance/runs/r1/empty', new Uint8Array()], ['finance/runs/r1/large', large]] as const) {
        await objects.put(key, value)
        expect(sha256((await objects.get(key))!)).toBe(sha256(value))
      }
      expect(await objects.get('finance/runs/r1/none')).toBeNull()
      expect(await objects.get('sales/runs/r1/a')).toBeNull()
      await objects.put('finance/runs/r1/a', bytes('second'))
      expect(new TextDecoder().decode((await objects.get('finance/runs/r1/a'))!)).toBe('second')
      await objects.check()
    })

    test('deletes what belongs to one run, page by page, and not the run whose name begins the same', async () => {
      for (let i = 0; i < 7; i++) await objects.put(`finance/runs/r2/${i}`, bytes(`${i}`))
      await objects.put('finance/runs/r22/a', bytes('other'))
      expect(await objects.deleteUnder('finance/runs/r2/')).toBe(7)
      expect(await objects.deleteUnder('finance/runs/r2/')).toBe(0)
      expect(await objects.get('finance/runs/r2/0')).toBeNull()
      expect(await objects.get('finance/runs/r22/a')).not.toBeNull()
    })

    test('a key cannot leave its place', async () => {
      for (const key of ['', 'a', '/a/b', 'a//b', 'a/../b', 'a/./b', 'a/b/', '../a/b', 'a/b\\c', 'a/.hidden', 'a/b\u0000', 'a/b c', `a/${'x'.repeat(300)}`]) {
        expect(objects.put(key, bytes('x'))).rejects.toThrow('not a key')
        expect(objects.get(key)).rejects.toThrow('not a key')
      }
      for (const prefix of ['', '/', 'a', '../', 'a/../../', 'a//']) expect(objects.deleteUnder(prefix)).rejects.toThrow('prefix')
    })

    test('100 writers of the same key at once leave one whole value', async () => {
      const value = 'x'.repeat(200_000)
      const kept = await Promise.all(Array.from({ length: 100 }, () => keepValue(objects, 'finance', 'runs/r3', value)))
      expect(new Set(kept.map((k) => JSON.stringify(k))).size).toBe(1)
      expect(await loadValue(objects, 'finance', kept[0]!)).toBe(value)
      expect(await objects.deleteUnder('finance/runs/r3/')).toBe(1)
    })
  })
}

test('a folder holds no half file, and what a stopped program left is not counted as a value', async () => {
  const root = join(folder, 'halves')
  const objects = new FolderObjects(root)
  await objects.put('finance/runs/r1/a', bytes('x'))
  expect(await readdir(join(root, 'finance/runs/r1'))).toEqual(['a'])
  await writeFile(join(root, 'finance/runs/r1/b.1234.part'), 'half')
  expect(await objects.deleteUnder('finance/runs/r1/')).toBe(1)
})

test('a folder that cannot be written says so', async () => {
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'a-file'), 'x')
  const objects = new FolderObjects(join(folder, 'a-file'))
  expect(await codeOf(objects.put('finance/runs/r1/a', bytes('x')))).toBe('unreachable')
  expect(await codeOf(objects.check())).toBe('unreachable')
})

test('S3 that refuses or is down is an error with its code and without the key', async () => {
  const wrong = s3({ accessKeyId: 'another-key' })
  const problem = (await wrong.get('finance/runs/r1/a').catch((err: unknown) => err)) as StoreError
  expect([problem.code, problem.message]).toEqual(['unreachable', 'The object store (S3) refused to read: AccessDenied.'])
  expect(await codeOf(wrong.put('finance/runs/r1/a', bytes('x')))).toBe('unreachable')
  expect(await codeOf(s3({ bucket: 'none' }).check())).toBe('unreachable')
  isDown = true
  try {
    for (const work of [s3().get('finance/runs/r1/a'), s3().deleteUnder('finance/runs/r1/')]) expect(await codeOf(work)).toBe('unreachable')
  } finally {
    isDown = false
  }
})

test('a text of JSON that PostgreSQL would refuse is found', () => {
  for (const value of [{ a: '\u0000' }, '\ud800x', 'x\udfff', ['deep', ...[JSON.parse(`${'['.repeat(600)}${']'.repeat(600)}`)]]]) expect(fitsJsonb(JSON.stringify(value))).toBe(false)
  for (const value of ['👩‍👩‍👧‍👦', '[[[{{{', '\\', '"[', { 'a"]': ['}'] }]) expect(fitsJsonb(JSON.stringify(value))).toBe(true)
})
