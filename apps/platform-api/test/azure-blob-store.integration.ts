/**
 * The `azure-blob` driver against Azurite (PLT-19): the store contract in two containers this file creates and removes,
 * the container check, a streamed put of more than one block, and ObjectsService on top: a user delegation SAS that
 * Azurite checks, and what a SAS cannot refuse (a longer body, another Content-Type) rejected by `verify`.
 *
 * Azurite is at TEST_AZURITE_URL (the blob endpoint with the account, path style) over HTTPS with the certificate in
 * TEST_AZURITE_CA_FILE: `--oauth basic` (bearer tokens, so user delegation keys) needs HTTPS. CI starts it
 * (.github/workflows/cloud-ci.yml); locally, with a self-signed certificate for 127.0.0.1 in ./tls:
 * `docker run -d -p 127.0.0.1:10000:10000 -v "$PWD/tls:/tls:ro" mcr.microsoft.com/azure-storage/azurite:3.35.0
 *  azurite-blob --blobHost 0.0.0.0 --oauth basic --cert /tls/cert.pem --key /tls/key.pem --inMemoryPersistence`,
 * `TEST_AZURITE_URL=https://127.0.0.1:10000/devstoreaccount1` and `TEST_AZURITE_CA_FILE=$PWD/tls/cert.pem`.
 * Without the variables the file skips with a printed reason; once they are set, an Azurite that does not answer fails it.
 *
 * Azurite 3.35 keeps no blob versions, so the contract runs without them here; test/azure-blob-store.test.ts runs it
 * versioned against a stand-in. Tokens come from the Entra stand-in (Azurite checks their shape, audience and expiry,
 * not a signature). `storage.ts check` reads Azure Resource Manager, which Azurite does not serve: its rows are tested
 * against stand-ins (test/bucket-check-clouds.test.ts) and on Azure in OPS-17's conformance runs.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJobQueue } from '@nexgile/db'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { AZURE_STORAGE_SCOPE, BLOCK_BYTES, createAzureBlobStore, workloadIdentityCredentials } from '../src/modules/storage/azure-blob-store.ts'
import { AZURE_STORAGE_VERSION } from '../src/modules/storage/azure-sas.ts'
import { createStorageMetrics, instrumentStore } from '../src/modules/storage/metrics.ts'
import type { ObjectStore } from '../src/modules/storage/object-store.ts'
import { createObjectsService, type ObjectsService } from '../src/modules/storage/objects-service.ts'
import { storeContract } from '../src/modules/storage/store-contract.ts'
import { STANDIN_CLIENT, STANDIN_TENANT, startEntraStandIn, type EntraStandIn } from './helpers/azure-standin.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

const endpoint = (process.env.TEST_AZURITE_URL ?? '').replace(/\/+$/, '')
const caFile = process.env.TEST_AZURITE_CA_FILE ?? ''

// Skipped only when a variable is unset: once both are set (CI), an Azurite that does not answer fails the file.
const skipReason = !endpoint ? 'TEST_AZURITE_URL is not set (start Azurite as this file says)' : !caFile ? 'TEST_AZURITE_CA_FILE is not set (the certificate Azurite serves)' : null
if (skipReason) console.log(`[azure-blob-store] skipped: ${skipReason}`)

const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const containers = { objects: `nexgile-ct-objects-${run}`, exports: `nexgile-ct-exports-${run}` } as const

describe.skipIf(skipReason !== null)('object storage (azure-blob driver, Azurite)', () => {
  const account = endpoint.split('/').pop() ?? ''
  let ca = ''
  let entra: EntraStandIn
  let dir = ''
  let tokenFile = ''
  /** Every request to Azurite trusts its certificate; nothing else changes. */
  const perform = (url: string | URL | Request, init?: RequestInit) => fetch(url, { ...init, tls: { ca } } as RequestInit)
  const credentials = () => workloadIdentityCredentials({ tenantId: STANDIN_TENANT, clientId: STANDIN_CLIENT, federatedTokenFile: tokenFile, authorityHost: entra.origin })
  const store = (o: { blockBytes?: number; names?: { objects: string; exports: string } } = {}): ObjectStore =>
    createAzureBlobStore({
      account,
      endpoint,
      publicEndpoint: null,
      buckets: o.names ?? containers,
      credentials: credentials(),
      fetch: perform as typeof fetch,
      ...(o.blockBytes ? { blockBytes: o.blockBytes } : {}),
    })
  /** A container operation as an administrator would make it (the driver never creates or deletes containers). */
  const admin = async (method: string, path: string) => {
    const token = await credentials().token(AZURE_STORAGE_SCOPE)
    const res = await perform(`${endpoint}/${path}`, { method, headers: { authorization: `Bearer ${token}`, 'x-ms-version': AZURE_STORAGE_VERSION } })
    await res.arrayBuffer()
    return res.status
  }

  beforeAll(async () => {
    ca = readFileSync(caFile, 'utf8')
    entra = startEntraStandIn()
    dir = mkdtempSync(join(tmpdir(), 'azurite-'))
    tokenFile = join(dir, 'azure-identity-token')
    writeFileSync(tokenFile, `${entra.assertion}\n`)
    for (const name of Object.values(containers)) expect(await admin('PUT', `${name}?restype=container`)).toBe(201)
  })
  afterAll(async () => {
    for (const name of Object.values(containers)) await admin('DELETE', `${name}?restype=container`).catch(() => undefined)
    entra?.stop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  // Blocks of 256 KiB, so the 3 MiB stream takes 13 of them. Azurite checks the SAS (a changed link is refused) but a
  // SAS binds no request header: a longer or mistyped signed upload is ObjectsService's `storage.verify` to reject (below).
  storeContract('azure-blob @ Azurite', () => ({ store: store({ blockBytes: 256 * 1024 }), versioned: false, bindsUploadLimits: false, perform }))

  test('check: both containers answer; a missing container is named', async () => {
    const s = store()
    expect(await s.check('objects')).toEqual({ ok: true })
    expect(await s.check('exports')).toEqual({ ok: true })
    const missing = store({ names: { objects: `nexgile-ct-missing-${run}`, exports: containers.exports } })
    expect(await missing.check('objects')).toEqual({ ok: false, problem: `the objects bucket "nexgile-ct-missing-${run}" does not exist` })
  })

  test('a streamed put with the default 8 MiB block: 9 MiB in uneven pieces is stored whole, in two blocks', async () => {
    expect(BLOCK_BYTES).toBe(8 * 1024 * 1024)
    const s = store()
    const key = `orgs/${crypto.randomUUID()}/contract/${crypto.randomUUID()}`
    const body = new Uint8Array(9 * 1024 * 1024 + 3).map((_, i) => (i * 29) % 256)
    let at = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (at >= body.length) return c.close()
        c.enqueue(body.subarray(at, at + 777_777))
        at += 777_777
      },
    })
    const put = await s.put('exports', key, stream, { contentType: 'application/octet-stream' })
    expect(put.sizeBytes).toBe(body.length)
    const token = await credentials().token(AZURE_STORAGE_SCOPE)
    const blocks = await perform(`${endpoint}/${containers.exports}/${key}?comp=blocklist&blocklisttype=committed`, { headers: { authorization: `Bearer ${token}`, 'x-ms-version': AZURE_STORAGE_VERSION } })
    expect((await blocks.text()).match(/<Block>/g)?.length).toBe(2)
    const back = new Uint8Array(await new Response(await s.get('exports', key)).arrayBuffer())
    expect(back.length).toBe(body.length)
    expect(createHash('sha256').update(back).digest('hex')).toBe(createHash('sha256').update(body).digest('hex'))
    await s.deleteObject('exports', key)
    expect(await s.head('exports', key)).toBeNull()
  }, 60_000)

  describe('ObjectsService on the azure-blob driver', () => {
    let t: PlatformTestDb
    let objects: ObjectsService
    const ids = { org: Bun.randomUUIDv7(), user: Bun.randomUUIDv7() }
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const metrics = createStorageMetrics(new MetricsRegistry())
    const text = (s: string) => new TextEncoder().encode(s)
    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
    const signed: string[] = []

    beforeAll(async () => {
      t = await platformTestDb()
      await t.admin`insert into users (id, primary_email) values (${ids.user}, ${`azure-owner-${run}@acme.test`})`
      await t.admin`insert into organizations (id, slug, name) values (${ids.org}, ${`azure-${run}`}, 'Azure objects')`
      await t.admin`insert into memberships (org_id, user_id, role) values (${ids.org}, ${ids.user}, 'owner')`
      const instrumented = instrumentStore(store(), { metrics, log: log.logger, bucketNames: containers })
      objects = createObjectsService({ db: t.db, store: instrumented, env: 'test', queue: createJobQueue(t.db), log: log.logger })
    })
    afterAll(async () => {
      await t?.drop()
    })

    const createUpload = async (declared: Uint8Array, fileName = 'hello.txt') => {
      const made = await t.db.withOrg(ids.org, (tx) =>
        objects.createUpload(tx, { orgId: ids.org, class: 'dev_demo', fileName, contentType: 'text/plain', sizeBytes: declared.length, sha256: sha(declared), createdBy: ids.user }),
      )
      signed.push(made.upload.url)
      return made
    }
    const complete = (id: string) => t.db.withOrg(ids.org, (tx) => objects.complete(tx, id, ids.user))
    const state = async (id: string) => (await t.admin`select state, reject_reason from objects where id = ${id}`)[0] as Record<string, unknown>
    /** The browser's PUT: the headers the upload names, a body, and the Content-Type it chose. */
    const putTo = (upload: { url: string; headers: Record<string, string> }, body: Uint8Array, contentType?: string) =>
      perform(upload.url, { method: 'PUT', headers: { ...upload.headers, ...(contentType ? { 'Content-Type': contentType } : {}) }, body })

    test('a signed PUT with the headers the upload names; ready, and the download link answers as an attachment', async () => {
      const body = text('hello from the azure-blob driver')
      const { object, upload } = await createUpload(body, `../../orgs/${Bun.randomUUIDv7()}/x`)
      expect(upload.headers).toEqual({ 'Content-Type': 'text/plain', 'x-ms-blob-type': 'BlockBlob' })
      const url = new URL(upload.url)
      expect(url.origin + url.pathname).toBe(`${endpoint}/${containers.objects}/orgs/${ids.org}/dev_demo/${object.id}`)
      expect(url.searchParams.get('sp')).toBe('cw')
      expect(url.searchParams.get('sr')).toBe('b')
      expect((await putTo(upload, body)).status).toBe(201)
      expect(await complete(object.id)).toEqual({ id: object.id, state: 'verifying' })
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'ready' })
      const link = await objects.downloadUrl(ids.org, object.id)
      signed.push(link.url)
      expect(new URL(link.url).searchParams.get('sp')).toBe('r')
      const res = await perform(link.url)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-disposition')).toBe(`attachment; filename="x"; filename*=UTF-8''x`)
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(body)
    }, 30_000)

    test('a longer body through the signed URL is stored (a SAS cannot bind the length) and verify rejects it: size_mismatch, deleted', async () => {
      const { object, upload } = await createUpload(text('hello'))
      expect((await putTo(upload, text('hello, and more'))).status).toBe(201)
      await complete(object.id)
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'rejected', reason: 'size_mismatch' })
      expect(await state(object.id)).toEqual({ state: 'rejected', reject_reason: 'size_mismatch' })
      expect(await store().head('objects', object.key)).toBeNull()
    })

    test('another Content-Type through the signed URL is stored (a SAS cannot bind it) and verify rejects it: type_mismatch, deleted', async () => {
      const { object, upload } = await createUpload(text('hello'))
      expect((await putTo(upload, text('hello'), 'text/html')).status).toBe(201)
      await complete(object.id)
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'rejected', reason: 'type_mismatch' })
      expect(await store().head('objects', object.key)).toBeNull()
    })

    test('other bytes of the declared length: checksum_mismatch', async () => {
      const { object, upload } = await createUpload(text('hello'))
      expect((await putTo(upload, text('jello'))).status).toBe(201)
      await complete(object.id)
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'rejected', reason: 'checksum_mismatch' })
    })

    test('Azurite refuses a changed link: another key, a later expiry, read on an upload link, a flipped signature', async () => {
      const { object, upload } = await createUpload(text('mine'))
      expect((await putTo(upload, text('mine'))).status).toBe(201)
      await complete(object.id)
      expect(await objects.verify(ids.org, object.id)).toEqual({ state: 'ready' })
      const good = new URL((await objects.downloadUrl(ids.org, object.id)).url)
      expect((await perform(good.toString())).status).toBe(200)
      const changed = (f: (u: URL) => void) => {
        const u = new URL(good)
        f(u)
        return u.toString()
      }
      const sig = good.searchParams.get('sig') as string
      const cases = [
        changed((u) => (u.pathname = u.pathname.replace(object.id, Bun.randomUUIDv7()))),
        changed((u) => u.searchParams.set('se', new Date(Date.now() + 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z'))),
        changed((u) => u.searchParams.set('rscd', 'inline')),
        changed((u) => u.searchParams.set('sig', `${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`)),
      ]
      for (const u of cases) expect((await perform(u)).status).toBe(403)
      // The upload link (create and write) does not read.
      expect((await perform(upload.url)).status).toBe(403)
    })

    test('no log line of these tests carries a signed URL, a signature, a token or the federated token', () => {
      expect(log.entries().filter((e) => e.event === 'storage_object_rejected').map((e) => e.reason)).toEqual(['size_mismatch', 'type_mismatch', 'checksum_mismatch'])
      const all = log.lines.join('\n')
      expect(signed.length).toBeGreaterThan(5)
      for (const u of signed) {
        const sig = new URL(u).searchParams.get('sig') as string
        expect(all.includes(sig)).toBe(false)
        expect(all.includes(encodeURIComponent(sig))).toBe(false)
      }
      for (const token of entra.tokens.keys()) expect(all.includes(token)).toBe(false)
      expect(all.includes(entra.assertion)).toBe(false)
      expect(all).not.toMatch(/[?&](sig|skoid|sktid)=/)
    })
  })
})
