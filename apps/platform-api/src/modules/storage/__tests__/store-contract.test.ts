/**
 * The store contract (PLT-17 step 3) for the `memory` and `fs` drivers, without any server: their signed URLs are
 * answered in-process by `handleSigned`, as the development route answers them. The `s3` driver runs the same
 * contract in test/object-storage.integration.ts against the local S3-compatible server.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DevSigner, devToken } from '../dev-signing.ts'
import { createFsStore, createMemoryStore } from '../local-stores.ts'
import { contentDisposition, sanitizeFileName } from '../object-store.ts'
import { storeContract } from '../store-contract.ts'

const BASE = 'http://localhost:8080'
const dir = mkdtempSync(join(tmpdir(), 'nexgile-objects-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const memory = createMemoryStore({ baseUrl: BASE })
storeContract('memory', () => ({ store: memory, perform: (url, init) => memory.handleSigned(new Request(url, init)), versioned: true }))

const fs = createFsStore(dir, { baseUrl: BASE })
storeContract('fs', () => ({ store: fs, perform: (url, init) => fs.handleSigned(new Request(url, init)), versioned: false }))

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
