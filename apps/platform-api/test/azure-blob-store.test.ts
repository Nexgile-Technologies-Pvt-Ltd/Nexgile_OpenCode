/**
 * The `azure-blob` driver (PLT-19 step 3) against stand-ins for Entra's token endpoint and Azure Blob Storage
 * (test/helpers/azure-standin.ts): the whole store contract on a versioned container with user delegation SAS checked
 * (Azurite keeps no versions: test/azure-blob-store.integration.ts runs the contract there), and what a real service is
 * not made to do in a test: a token that expires, Entra refusing, a federated token file that rotates or is gone, a
 * busy service, deletes across listing pages, and a blob written again in the middle of a read.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AZURE_STORAGE_SCOPE, BLOCK_BYTES, createAzureBlobStore, workloadIdentityCredentials } from '../src/modules/storage/azure-blob-store.ts'
import { MULTIPART_MIN_PART_BYTES, MultipartIncompleteError, ObjectStoreUnavailableError, type ObjectStore } from '../src/modules/storage/object-store.ts'
import { storeContract } from '../src/modules/storage/store-contract.ts'
import { STANDIN_CLIENT, STANDIN_TENANT, startAzureStandIn, startEntraStandIn, type AzureStandIn, type EntraStandIn } from './helpers/azure-standin.ts'

// GitHub's Windows runner sometimes pauses a few seconds (Tests run 48910232844: Entra refusing took 6.1 s where it takes
// 3 to 7 ms, past Bun's 5 s)
setDefaultTimeout(30_000)

const entra: EntraStandIn = startEntraStandIn()
const az: AzureStandIn = startAzureStandIn(entra, { containers: { 'standin-objects': true, 'standin-exports': false } })
const dir = mkdtempSync(join(tmpdir(), 'azure-blob-test-'))
const tokenFile = join(dir, 'azure-identity-token')
writeFileSync(tokenFile, `${entra.assertion}\n`)
afterAll(() => {
  az.stop()
  entra.stop()
  rmSync(dir, { recursive: true, force: true })
})

const text = (s: string) => new TextEncoder().encode(s)
const orgKey = () => `orgs/${crypto.randomUUID()}/contract/${crypto.randomUUID()}`
const credentials = (opts: { file?: string; now?: () => number } = {}) =>
  workloadIdentityCredentials({ tenantId: STANDIN_TENANT, clientId: STANDIN_CLIENT, federatedTokenFile: opts.file ?? tokenFile, authorityHost: entra.origin, ...(opts.now ? { now: opts.now } : {}) })

function store(opts: { blockBytes?: number; getRangeBytes?: number; containers?: { objects: string; exports: string }; now?: () => Date; creds?: ReturnType<typeof credentials> } = {}): ObjectStore {
  return createAzureBlobStore({
    account: az.account,
    endpoint: az.endpoint,
    publicEndpoint: null,
    buckets: opts.containers ?? { objects: 'standin-objects', exports: 'standin-exports' },
    credentials: opts.creds ?? credentials(),
    blockBytes: opts.blockBytes ?? 256 * 1024,
    ...(opts.getRangeBytes ? { getRangeBytes: opts.getRangeBytes } : {}),
    ...(opts.now ? { now: opts.now } : {}),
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

// The contract, versioned and with SAS checked; blocks of 256 KiB, so the 3 MiB stream takes 13 of them. A SAS binds
// no request header, so a longer or mistyped signed upload is ObjectsService's `storage.verify` to reject.
storeContract('azure-blob @ stand-in (versioned, SAS checked)', () => ({ store: store(), versioned: true, bindsUploadLimits: false }))

describe('azure-blob driver (stand-ins)', () => {
  let s: ObjectStore
  beforeAll(() => {
    s = store()
  })

  test('the federated token is the client assertion for a storage token; one token serves many calls', async () => {
    const before = entra.requests
    const fresh = store()
    const key = orgKey()
    az.log.length = 0
    await fresh.put('objects', key, text('a'), { contentType: 'text/plain' })
    await fresh.head('objects', key)
    await fresh.deleteObject('objects', key)
    expect(entra.requests - before).toBe(1)
    expect(az.log.length).toBeGreaterThan(3)
    expect(az.log.every((l) => !l.sas)).toBe(true)
  })

  test('a token is asked for again five minutes before it expires (at half its life when it lives under ten); the token file is read again each time', async () => {
    let clock = 1_000_000
    const rotating = join(dir, 'rotating-token')
    writeFileSync(rotating, entra.assertion)
    const c = credentials({ file: rotating, now: () => clock })
    const first = await c.token(AZURE_STORAGE_SCOPE)
    clock += (3599 - 301) * 1000
    expect(await c.token(AZURE_STORAGE_SCOPE)).toBe(first)
    clock += 2000
    const second = await c.token(AZURE_STORAGE_SCOPE)
    expect(second).not.toBe(first)
    // the kubelet rewrote the file with a token Entra does not take: the next token request says so
    writeFileSync(rotating, 'a.rotated.assertion')
    clock += 3600 * 1000
    await expect(c.token(AZURE_STORAGE_SCOPE)).rejects.toMatchObject({ reason: 'entra_token_status_401_invalid_client_AADSTS700213' })
    writeFileSync(rotating, entra.assertion)
    entra.nextToken = { expiresIn: 300 }
    const short = await c.token(AZURE_STORAGE_SCOPE)
    clock += 151_000
    expect(await c.token(AZURE_STORAGE_SCOPE)).not.toBe(short)
    // a token per scope: Resource Manager's is another
    expect(entra.tokens.get(await c.token('https://management.azure.com/.default'))).toBe('https://management.azure.com/')
  })

  test('concurrent calls share one token request', async () => {
    const c = credentials()
    const before = entra.requests
    const tokens = await Promise.all(Array.from({ length: 6 }, () => c.token(AZURE_STORAGE_SCOPE)))
    expect(new Set(tokens).size).toBe(1)
    expect(entra.requests - before).toBe(1)
  })

  test('Entra refusing, or no federated token file: calls fail with a reason naming it, check names the container, nothing carries a token or the assertion', async () => {
    entra.nextToken = { status: 400, error: 'invalid_client', code: 700016 }
    const refused = store()
    const err = await refused.head('objects', orgKey()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ObjectStoreUnavailableError)
    expect((err as ObjectStoreUnavailableError).reason).toBe('credentials_entra_token_status_400_invalid_client_AADSTS700016')
    expect(errorText(err)).not.toContain(entra.assertion)
    const gone = store({ creds: credentials({ file: join(dir, 'no-such-file') }) })
    expect(await gone.check('objects')).toEqual({ ok: false, problem: 'the objects bucket "standin-objects" is not reachable (credentials_federated_token_unreadable)' })
    writeFileSync(join(dir, 'empty-token'), '\n')
    const empty = store({ creds: credentials({ file: join(dir, 'empty-token') }) })
    expect(await empty.presignGet('objects', orgKey(), { expiresInSeconds: 60, downloadName: 'a.txt', contentType: 'text/plain' }).catch((e: ObjectStoreUnavailableError) => e.reason)).toBe('credentials_federated_token_empty')
  })

  test('signed URLs share one user delegation key, asked for a day; a link that would outlive it gets a new one; past 6 days is refused', async () => {
    let clock = Date.parse('2026-12-03T10:00:00Z')
    const fresh = store({ now: () => new Date(clock) })
    const key = orgKey()
    const before = az.keys.length
    await fresh.presignGet('objects', key, { expiresInSeconds: 300, downloadName: 'a.txt', contentType: 'text/plain' })
    await fresh.presignPut('objects', key, { expiresInSeconds: 900, contentType: 'text/plain', sizeBytes: 1 })
    expect(az.keys.length - before).toBe(1)
    const issued = az.keys[az.keys.length - 1]!
    expect([issued.start, issued.expiry]).toEqual(['2026-12-03T09:45:00Z', '2026-12-04T10:00:00Z'])
    // three days on, the key no longer covers a day-long link: the next one lasts the link and an hour
    clock += 3 * 86_400_000
    await fresh.presignGet('objects', key, { expiresInSeconds: 86_400, downloadName: 'a.txt', contentType: 'text/plain' })
    expect(az.keys.length - before).toBe(2)
    expect(az.keys[az.keys.length - 1]!.expiry).toBe('2026-12-07T11:00:00Z')
    // a 5-day link gets a key for 5 days and an hour
    await fresh.presignGet('objects', key, { expiresInSeconds: 5 * 86_400, downloadName: 'a.txt', contentType: 'text/plain' })
    expect(az.keys[az.keys.length - 1]!.expiry).toBe('2026-12-11T11:00:00Z')
    expect(() => fresh.presignGet('objects', key, { expiresInSeconds: 6 * 86_400 + 1, downloadName: 'a.txt', contentType: 'text/plain' })).toThrow(RangeError)
    await expect(fresh.presignGet('objects', key, { expiresInSeconds: 0, downloadName: 'a.txt', contentType: 'text/plain' })).rejects.toBeInstanceOf(RangeError)
  })

  test('a signed GET of a version reads that version; a SAS changed in any part, or for another blob, is refused', async () => {
    const key = orgKey()
    const first = await s.put('objects', key, text('first version'), { contentType: 'text/plain' })
    await s.put('objects', key, text('second version'), { contentType: 'text/plain' })
    expect(first.versionId).toBeString()
    const { url } = await s.presignGet('objects', key, { expiresInSeconds: 60, downloadName: 'v1.txt', contentType: 'text/plain', versionId: first.versionId as string })
    expect(new URL(url).searchParams.get('sr')).toBe('bv')
    const res = await fetch(url)
    expect([res.status, await res.text()]).toEqual([200, 'first version'])
    const tampered = new URL(url)
    tampered.searchParams.set('rsct', 'text/html')
    expect((await fetch(tampered)).status).toBe(403)
    const otherVersion = new URL(url)
    otherVersion.searchParams.set('versionid', `${first.versionId}x`)
    expect((await fetch(otherVersion)).status).toBe(403)
    const otherBlob = url.replace(key, orgKey())
    expect((await fetch(otherBlob)).status).toBe(403)
    // a read SAS writes nothing
    const write = await fetch(url, { method: 'PUT', headers: { 'x-ms-blob-type': 'BlockBlob' }, body: 'x' })
    expect(write.status).toBe(403)
    await s.deleteObject('objects', key)
  })

  test('the signed PUT carries x-ms-blob-type; Azure stores a body of another length or type (the SAS cannot bind them)', async () => {
    const key = orgKey()
    const signed = await s.presignPut('exports', key, { expiresInSeconds: 60, contentType: 'text/plain', sizeBytes: 5 })
    expect(signed.headers).toEqual({ 'Content-Type': 'text/plain', 'x-ms-blob-type': 'BlockBlob' })
    expect(new URL(signed.url).searchParams.get('sp')).toBe('cw')
    const res = await fetch(signed.url, { method: 'PUT', headers: { ...signed.headers, 'Content-Type': 'text/html' }, body: 'longer than declared' })
    expect(res.status).toBe(201)
    expect(await s.head('exports', key)).toMatchObject({ sizeBytes: 20, contentType: 'text/html' })
    await s.deleteObject('exports', key)
  })

  test('deleting in a versioned container removes the blob, then every version by its id, across listing pages (3 a page)', async () => {
    const prefix = `orgs/${crypto.randomUUID()}/`
    const keys = Array.from({ length: 4 }, () => `${prefix}contract/${crypto.randomUUID()}`)
    for (const key of keys) for (const n of [1, 2]) await s.put('objects', key, text(`v${n}`), { contentType: 'text/plain' })
    az.log.length = 0
    expect(await s.deletePrefix('objects', prefix)).toEqual({ deletedObjects: 4, deletedVersions: 8 })
    for (const key of keys) expect(az.blob('standin-objects', key)).toBeUndefined()
    // the current version goes as the blob (Azure refuses it by id), the previous ones by id
    const deletes = az.log.filter((l) => l.method === 'DELETE')
    expect(deletes.filter((l) => !l.query.includes('versionid'))).toHaveLength(4)
    expect(deletes.filter((l) => l.query.includes('versionid'))).toHaveLength(8)
    expect(az.log.filter((l) => l.method === 'GET' && l.query.includes('marker')).length).toBeGreaterThan(0)
    expect(await s.deletePrefix('objects', prefix)).toEqual({ deletedObjects: 0, deletedVersions: 0 })
  })

  test('a whole read is pinned to the first ETag: a write in the middle ends it with `changed`', async () => {
    const pinned = store({ getRangeBytes: 4 })
    const key = orgKey()
    await pinned.put('exports', key, text('0123456789abcdef'), { contentType: 'text/plain' })
    const stream = (await pinned.get('exports', key)) as ReadableStream<Uint8Array>
    const reader = stream.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('0123')
    await pinned.put('exports', key, text('ZYXWVUTSRQPONMLK'), { contentType: 'text/plain' })
    let reason = ''
    try {
      for (;;) if ((await reader.read()).done) break
    } catch (err) {
      reason = (err as ObjectStoreUnavailableError).reason
    }
    // the range asked ahead may have come before the write: then the one after it is refused
    expect(reason).toBe('changed')
    expect(new TextDecoder().decode((await bytesOf(await pinned.get('exports', key))) as Uint8Array)).toBe('ZYXWVUTSRQPONMLK')
    await pinned.deleteObject('exports', key)
  })

  test('a stream that ends within a block is one Put Blob; a longer one is blocks and a block list; an empty one is an empty blob', async () => {
    const blocks = store({ blockBytes: 1024 })
    const small = orgKey()
    az.log.length = 0
    await blocks.put('exports', small, chunked(new Uint8Array(1000).fill(7), 333), { contentType: 'application/octet-stream' })
    expect(az.log.map((l) => `${l.method} ${l.query.join(',')}`)).toEqual(['PUT '])
    const big = orgKey()
    const body = new Uint8Array(5000).map((_, i) => i % 251)
    az.log.length = 0
    expect(await blocks.put('exports', big, chunked(body, 700), { contentType: 'application/x-test' })).toMatchObject({ sizeBytes: 5000 })
    expect(az.log.filter((l) => l.query.includes('blockid'))).toHaveLength(5)
    expect(az.log.filter((l) => l.query.includes('comp') && !l.query.includes('blockid'))).toHaveLength(1)
    expect(await bytesOf(await blocks.get('exports', big))).toEqual(body)
    expect(await blocks.head('exports', big)).toMatchObject({ contentType: 'application/x-test' })
    const empty = orgKey()
    await blocks.put('exports', empty, chunked(new Uint8Array(0), 1), { contentType: 'text/plain' })
    expect(await blocks.head('exports', empty)).toMatchObject({ sizeBytes: 0 })
    for (const k of [small, big, empty]) await blocks.deleteObject('exports', k)
  })

  test('multipart: parts are blocks of the blob itself; an abort drops them and the upload record', async () => {
    const key = orgKey()
    const { uploadId } = await s.createMultipart('exports', key, { contentType: 'text/csv' })
    expect(az.blob('standin-exports', `.uploads/${uploadId}`)).toBeDefined()
    await s.uploadPart('exports', key, uploadId, 1, new Uint8Array(MULTIPART_MIN_PART_BYTES).fill(1), MULTIPART_MIN_PART_BYTES)
    await s.uploadPart('exports', key, uploadId, 2, text('tail'), 4)
    expect(az.blob('standin-exports', key)?.blocks.size).toBe(2)
    await s.abortMultipart('exports', key, uploadId)
    expect(az.blob('standin-exports', key)).toBeUndefined()
    expect(az.blob('standin-exports', `.uploads/${uploadId}`)).toBeUndefined()
    // a completed upload leaves no record and no block
    const done = await s.createMultipart('exports', key, { contentType: 'text/csv' })
    await s.uploadPart('exports', key, done.uploadId, 1, text('a,b\n'), 4)
    expect(await s.completeMultipart('exports', key, done.uploadId, 1)).toMatchObject({ sizeBytes: 4 })
    expect(az.blob('standin-exports', `.uploads/${done.uploadId}`)).toBeUndefined()
    expect(az.blob('standin-exports', key)?.blocks.size).toBe(0)
    expect(await s.head('exports', key)).toMatchObject({ sizeBytes: 4, contentType: 'text/csv' })
    await s.deleteObject('exports', key)
  })

  test("an upload id belongs to its key: another key's calls find it gone and its abort leaves it alone; blocks gone before completion are missing parts", async () => {
    const key = orgKey()
    const other = orgKey()
    const { uploadId } = await s.createMultipart('exports', key, { contentType: 'text/plain' })
    await s.uploadPart('exports', key, uploadId, 1, text('mine'), 4)
    const reason = (p: Promise<unknown>) => p.then(() => 'none', (e: MultipartIncompleteError) => e.reason)
    expect(await reason(s.uploadPart('exports', other, uploadId, 1, text('x'), 1))).toBe('upload_gone')
    expect(await reason(s.completeMultipart('exports', other, uploadId, 1))).toBe('upload_gone')
    await s.abortMultipart('exports', other, uploadId)
    expect(az.blob('standin-exports', `.uploads/${uploadId}`)).toBeDefined()
    az.blob('standin-exports', key)?.blocks.clear()
    expect(await reason(s.completeMultipart('exports', key, uploadId, 1))).toBe('part_missing')
    await s.abortMultipart('exports', key, uploadId)
  })

  test('an Azure error answer names its code; no error carries a URL, a token, a SAS or the key', async () => {
    az.behave('server_busy')
    const err = await s.head('objects', orgKey()).catch((e: unknown) => e)
    expect((err as ObjectStoreUnavailableError).reason).toBe('ServerBusy')
    const text = errorText(err)
    for (const token of entra.tokens.keys()) expect(text).not.toContain(token)
    for (const k of az.keys) expect(text).not.toContain(k.value)
    expect(text).not.toContain(az.origin)
    const dead = createAzureBlobStore({ account: az.account, endpoint: 'http://127.0.0.1:1/nexgilestandin', publicEndpoint: null, buckets: { objects: 'a', exports: 'b' }, credentials: credentials(), callTimeoutMs: 2000 })
    const down = await dead.head('objects', orgKey()).catch((e: unknown) => e)
    expect(down).toBeInstanceOf(ObjectStoreUnavailableError)
    expect(errorText(down)).not.toContain('127.0.0.1')
  })

  test('check: a container that answers is fine without its marker; a missing container says so', async () => {
    expect(await s.check('objects')).toEqual({ ok: true })
    const missing = store({ containers: { objects: 'no-such-container', exports: 'standin-exports' } })
    expect(await missing.check('objects')).toEqual({ ok: false, problem: 'the objects bucket "no-such-container" does not exist' })
  })

  test('the account name and block size are checked when the store is made', () => {
    expect(() => createAzureBlobStore({ account: 'Bad_Name', endpoint: null, publicEndpoint: null, buckets: { objects: 'a', exports: 'b' }, credentials: credentials() })).toThrow(RangeError)
    expect(() => store({ blockBytes: 0 })).toThrow(RangeError)
    expect(BLOCK_BYTES).toBe(8 * 1024 * 1024)
  })
})
