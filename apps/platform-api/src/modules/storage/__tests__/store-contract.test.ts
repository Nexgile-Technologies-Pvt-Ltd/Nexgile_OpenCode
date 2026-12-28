/**
 * The store contract (PLT-17 step 3) for the `memory` and `fs` drivers, without any server: their signed URLs are
 * answered in-process by `handleSigned`, as the development route answers them. The `s3` driver runs the same
 * contract in test/object-storage.integration.ts against the local S3-compatible server.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DevSigner, devToken } from '../dev-signing.ts'
import { createFsStore, createMemoryStore } from '../local-stores.ts'
import { contentDisposition, ObjectStoreUnavailableError, sanitizeFileName } from '../object-store.ts'
import { storeContract } from '../store-contract.ts'

const BASE = 'http://localhost:8080'
const dir = mkdtempSync(join(tmpdir(), 'nexgile-objects-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const memory = createMemoryStore({ baseUrl: BASE })
storeContract('memory', () => ({ store: memory, perform: (url, init) => memory.handleSigned(new Request(url, init)), versioned: true }))

const fs = createFsStore(dir, { baseUrl: BASE })
storeContract('fs', () => ({ store: fs, perform: (url, init) => fs.handleSigned(new Request(url, init)), versioned: false }))

describe('the fs store when its folder cannot be used', () => {
  test('as a bucket that does not answer: ObjectStoreUnavailableError with the errno code, and 503 at the signed URL; a missing key is still null', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nexgile-objects-outage-'))
    const folder = join(root, 'objects')
    try {
      const store = createFsStore(folder, { baseUrl: BASE })
      // a folder not made yet (a new checkout): keys are missing, nothing fails
      expect(await store.head('objects', 'orgs/a/b/c')).toBeNull()
      expect(await store.list('objects', 'orgs/a/')).toEqual([])
      const body = new TextEncoder().encode('kept')
      await store.put('objects', 'orgs/a/b/kept', body, { contentType: 'text/plain' })
      const put = await store.presignPut('objects', 'orgs/a/b/new', { expiresInSeconds: 60, contentType: 'text/plain', sizeBytes: 4 })
      const get = await store.presignGet('objects', 'orgs/a/b/kept', { expiresInSeconds: 60, contentType: 'text/plain', downloadName: 'kept.txt' })
      // the outage: the folder is a file now
      renameSync(folder, `${folder}.off`)
      writeFileSync(folder, 'blocked')
      const reasons: string[] = []
      for (const call of [
        () => store.put('objects', 'orgs/a/b/other', body, { contentType: 'text/plain' }),
        () => store.head('objects', 'orgs/a/b/kept'),
        () => store.get('objects', 'orgs/a/b/kept'),
        () => store.list('objects', 'orgs/a/'),
        () => store.deleteObject('objects', 'orgs/a/b/kept'),
      ]) {
        const err = await call().then(() => null, (e: unknown) => e)
        expect(err).toBeInstanceOf(ObjectStoreUnavailableError)
        reasons.push((err as ObjectStoreUnavailableError).reason)
        expect((err as Error).message).not.toContain(root)
      }
      // A path through a file is ENOTDIR on Linux and macOS; Windows answers some calls ENOENT (Tests, windows-latest,
      // 21 Dec). Either way the folder is unusable, so the call fails as a bucket that does not answer.
      const codes = process.platform === 'win32' ? ['ENOTDIR', 'ENOENT'] : ['ENOTDIR']
      expect(reasons.filter((reason) => !codes.includes(reason))).toEqual([])
      const signedPut = await store.handleSigned(new Request(put.url, { method: 'PUT', headers: put.headers, body }))
      expect([signedPut.status, await signedPut.text()]).toEqual([503, '<Error><Code>ServiceUnavailable</Code></Error>'])
      expect((await store.handleSigned(new Request(get.url))).status).toBe(503)
      // back: what was stored is there, unchanged
      rmSync(folder)
      renameSync(`${folder}.off`, folder)
      expect(await new Response(await store.get('objects', 'orgs/a/b/kept')).text()).toBe('kept')
      expect(await store.head('objects', 'orgs/a/b/other')).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('development signed URLs', () => {
  test('a changed token, another method, or an expired grant is refused; the URL is under /api/v1/dev/objects/', async () => {
    let now = 1_000_000
    const signer = new DevSigner(BASE, () => now)
    const url = signer.sign({ m: 'GET', b: 'objects', k: 'orgs/x/y/z', t: 'text/plain' }, 300)
    expect(url.startsWith(`${BASE}/api/v1/dev/objects/`)).toBe(true)
    const token = devToken(url)
    expect(signer.verify(token, 'GET')).toMatchObject({ grant: { k: 'orgs/x/y/z' } })
    expect(signer.verify(token, 'PUT')).toEqual({ refused: 'method' })
    const [payload, mac] = token.split('.') as [string, string]
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), k: 'orgs/other/y/z' })).toString('base64url')
    expect(signer.verify(`${forged}.${mac}`, 'GET')).toEqual({ refused: 'invalid' })
    expect(signer.verify('not-a-token', 'GET')).toEqual({ refused: 'invalid' })
    // Another store's key does not verify it either.
    expect(new DevSigner(BASE, () => now).verify(token, 'GET')).toEqual({ refused: 'invalid' })
    now += 300_000
    expect(signer.verify(token, 'GET')).toEqual({ refused: 'expired' })
  })

  test('the fake clock decides expiry: a PUT signed for 15 minutes is refused after 15 minutes', async () => {
    let now = Date.UTC(2026, 10, 29)
    const store = createMemoryStore({ baseUrl: BASE, now: () => now })
    const key = `orgs/${crypto.randomUUID()}/dev_demo/${crypto.randomUUID()}`
    const body = new TextEncoder().encode('x')
    const { url, headers } = await store.presignPut('objects', key, { expiresInSeconds: 900, contentType: 'text/plain', sizeBytes: 1 })
    now += 899_000
    expect((await store.handleSigned(new Request(url, { method: 'PUT', headers, body }))).status).toBe(200)
    now += 2000
    expect((await store.handleSigned(new Request(url, { method: 'PUT', headers, body }))).status).toBe(403)
  })
})

describe('parts of an object', () => {
  test('a signed GET gives the part that is asked for, as the cloud stores do: a video is jumped in like that', async () => {
    const store = createMemoryStore({ baseUrl: BASE, now: () => 1_000_000 })
    const key = `orgs/${crypto.randomUUID()}/dev_demo/${crypto.randomUUID()}`
    const put = await store.presignPut('objects', key, { expiresInSeconds: 900, contentType: 'text/plain', sizeBytes: 10 })
    await store.handleSigned(new Request(put.url, { method: 'PUT', headers: put.headers, body: '0123456789' }))
    const { url } = await store.presignGet('objects', key, { expiresInSeconds: 900, contentType: 'text/plain', downloadName: 'ten.txt' })
    const get = async (range?: string) => {
      const res = await store.handleSigned(new Request(url, { headers: range ? { range } : {} }))
      return [res.status, await res.text(), res.headers.get('content-range'), res.headers.get('content-length')]
    }
    expect(await get()).toEqual([200, '0123456789', null, '10'])
    expect(await get('bytes=2-4')).toEqual([206, '234', 'bytes 2-4/10', '3'])
    expect(await get('bytes=0-')).toEqual([206, '0123456789', 'bytes 0-9/10', '10'])
    expect(await get('bytes=8-99')).toEqual([206, '89', 'bytes 8-9/10', '2'])
    expect(await get('bytes=-3')).toEqual([206, '789', 'bytes 7-9/10', '3'])
    expect(await get('bytes=-99')).toEqual([206, '0123456789', 'bytes 0-9/10', '10'])
    // nothing of it lies there
    for (const range of ['bytes=10-', 'bytes=10-12', 'bytes=-0']) expect([range, ...(await get(range)).slice(0, 3)]).toEqual([range, 416, '', 'bytes */10'])
    // no range of bytes, or several: all of it
    for (const range of ['bytes=-', 'bytes=4-2', 'bytes=0-1,4-5', 'items=0-1', 'bytes=a-b']) expect([range, (await get(range))[0]]).toEqual([range, 200])
  })
})

describe('file names in downloads', () => {
  test('paths, control and bidirectional characters are removed; an empty name becomes "download"', () => {
    expect(sanitizeFileName('../../orgs/other/x')).toBe('x')
    expect(sanitizeFileName('C:\\Users\\me\\report.pdf')).toBe('report.pdf')
    expect(sanitizeFileName('evil\u202Etxt.exe')).toBe('eviltxt.exe')
    expect(sanitizeFileName('a\u0000b\nc')).toBe('abc')
    expect(sanitizeFileName('..')).toBe('download')
    expect(sanitizeFileName('')).toBe('download')
    expect(sanitizeFileName('x'.repeat(300))).toHaveLength(255)
  })

  test('Content-Disposition is always an attachment, with an ASCII name and the UTF-8 one', () => {
    expect(contentDisposition('report.pdf')).toBe(`attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`)
    expect(contentDisposition('../../x')).toBe(`attachment; filename="x"; filename*=UTF-8''x`)
    expect(contentDisposition('naïve "q" (1).txt')).toBe(`attachment; filename="na_ve _q_ (1).txt"; filename*=UTF-8''na%C3%AFve%20%22q%22%20%281%29.txt`)
  })
})
