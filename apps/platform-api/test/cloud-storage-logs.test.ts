/**
 * PLT-19's log capture test: the `gcs` and `azure-blob` drivers, wrapped as platform-api wraps every store
 * (`instrumentStore` with the process logger), make signed URLs, store and read objects and fail in every way a
 * stand-in can make them fail (the token service refusing, the storage service busy, no answer at all, a missing
 * bucket). No captured line may carry a token, the federated or workload identity token, a user delegation key, a
 * signature or a signed URL's query. ObjectsService's own lines on Azurite are checked in
 * test/azure-blob-store.integration.ts; the s3 driver's in test/object-storage.integration.ts (PLT-17).
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { createAzureBlobStore, workloadIdentityCredentials } from '../src/modules/storage/azure-blob-store.ts'
import { createGcsStore, metadataCredentials } from '../src/modules/storage/gcs-store.ts'
import { createStorageMetrics, instrumentStore } from '../src/modules/storage/metrics.ts'
import type { BucketName, ObjectStore } from '../src/modules/storage/object-store.ts'
import { STANDIN_CLIENT, STANDIN_TENANT, startAzureStandIn, startEntraStandIn } from './helpers/azure-standin.ts'
import { startCredentialsStandIn, startGcsStandIn } from './helpers/gcp-standin.ts'

const dir = mkdtempSync(join(tmpdir(), 'cloud-storage-logs-'))
const creds = startCredentialsStandIn()
const gcs = startGcsStandIn(creds)
gcs.buckets.set('logs-objects', true)
gcs.buckets.set('logs-exports', false)
const entra = startEntraStandIn()
const az = startAzureStandIn(entra, { containers: { 'logs-objects': true, 'logs-exports': false } })
const tokenFile = join(dir, 'azure-identity-token')
writeFileSync(tokenFile, `${entra.assertion}\n`)
afterAll(() => {
  gcs.stop()
  creds.stop()
  az.stop()
  entra.stop()
  rmSync(dir, { recursive: true, force: true })
})

const buckets = { objects: 'logs-objects', exports: 'logs-exports' }
const UNANSWERED = 'http://127.0.0.1:1'
const log = createCapturingLogger({ env: 'production', version: 'test' })
const metrics = createStorageMetrics(new MetricsRegistry())
const wrap = (store: ObjectStore, names: Record<BucketName, string> = buckets) => instrumentStore(store, { metrics, log: log.logger, bucketNames: names })

const gcsStore = (o: { endpoint?: string; names?: Record<BucketName, string> } = {}) =>
  wrap(createGcsStore({ endpoint: o.endpoint ?? gcs.origin, publicEndpoint: null, buckets: o.names ?? buckets, credentials: metadataCredentials({ metadataOrigin: creds.origin, iamEndpoint: creds.origin }), callTimeoutMs: 2000 }), o.names)
const azureStore = (o: { endpoint?: string; names?: Record<BucketName, string> } = {}) =>
  wrap(
    createAzureBlobStore({
      account: az.account,
      endpoint: o.endpoint ?? az.endpoint,
      publicEndpoint: null,
      buckets: o.names ?? buckets,
      credentials: workloadIdentityCredentials({ tenantId: STANDIN_TENANT, clientId: STANDIN_CLIENT, federatedTokenFile: tokenFile, authorityHost: entra.origin }),
      callTimeoutMs: 2000,
    }),
    o.names,
  )

const text = (s: string) => new TextEncoder().encode(s)
const key = () => `orgs/${crypto.randomUUID()}/dev_demo/${crypto.randomUUID()}`
const urls: string[] = []

/** What a deployment does with a store in a day, then each failure; every rejection is expected. */
async function exercise(fresh: () => ObjectStore, refuseToken: () => void, busy: () => void): Promise<void> {
  const s = fresh()
  const k = key()
  await s.put('objects', k, text('hello'), { contentType: 'text/plain' })
  expect(await new Response(await s.get('objects', k)).text()).toBe('hello')
  const head = await s.head('objects', k)
  urls.push((await s.presignPut('objects', key(), { expiresInSeconds: 900, contentType: 'text/plain', sizeBytes: 5 })).url)
  urls.push((await s.presignGet('objects', k, { expiresInSeconds: 300, downloadName: 'hello.txt', contentType: 'text/plain', ...(head?.versionId ? { versionId: head.versionId } : {}) })).url)
  const { uploadId } = await s.createMultipart('exports', k, { contentType: 'application/octet-stream' })
  await s.abortMultipart('exports', k, uploadId)
  expect((await s.deleteObject('objects', k)).deletedVersions).toBe(1)

  // The token service refuses (a new store has no token yet): the call, and a signed URL, fail.
  refuseToken()
  await expect(fresh().put('objects', key(), text('x'), { contentType: 'text/plain' })).rejects.toThrow()
  refuseToken()
  await expect(fresh().presignGet('objects', k, { expiresInSeconds: 300, downloadName: 'a.txt', contentType: 'text/plain' })).rejects.toThrow()
  // The storage service is busy.
  busy()
  await expect(s.put('objects', key(), text('x'), { contentType: 'text/plain' })).rejects.toThrow()
  // Answering again.
  expect((await fresh().check('objects')).ok).toBe(true)
}

describe('no credential or signed URL reaches a log line (PLT-19)', () => {
  test('gcs: a day of calls and every failure', async () => {
    await exercise(
      () => gcsStore(),
      () => {
        creds.nextToken = { status: 500 }
      },
      () => gcs.behave('backend_error'),
    )
    const missing = gcsStore({ names: { objects: 'logs-missing', exports: buckets.exports } })
    expect((await missing.check('objects')).ok).toBe(false)
    await expect(gcsStore({ endpoint: UNANSWERED }).put('objects', key(), text('x'), { contentType: 'text/plain' })).rejects.toThrow()
  })

  test('azure-blob: a day of calls and every failure', async () => {
    await exercise(
      () => azureStore(),
      () => {
        entra.nextToken = { status: 401, error: 'invalid_client', code: 700016 }
      },
      () => az.behave('server_busy'),
    )
    const missing = azureStore({ names: { objects: 'logs-missing', exports: buckets.exports } })
    expect((await missing.check('objects')).ok).toBe(false)
    await expect(azureStore({ endpoint: `${UNANSWERED}/${az.account}` }).put('objects', key(), text('x'), { contentType: 'text/plain' })).rejects.toThrow()
  })

  test('the captured lines: failures are logged by operation and reason, and carry no secret', () => {
    const failed = log.entries().filter((e) => e.event === 'storage_operation_failed')
    // put and presign_get with the token refused, put while busy, put with no answer: four per driver
    expect(failed.length).toBe(8)
    for (const e of failed) {
      expect(Object.keys(e).filter((k) => !['ts', 'level', 'service', 'env', 'version', 'msg'].includes(k)).sort()).toEqual(['bucket', 'code', 'duration_ms', 'event', 'op'])
      expect(String(e.code)).toMatch(/^[a-z0-9_]+$/i)
    }
    expect(failed.map((e) => e.op).sort()).toEqual(['presign_get', 'presign_get', 'put', 'put', 'put', 'put', 'put', 'put'])

    const all = log.lines.join('\n')
    const secrets = [...creds.tokens, ...entra.tokens.keys(), entra.assertion, ...az.keys.map((k) => k.value)]
    expect(secrets.length).toBeGreaterThan(4)
    for (const s of secrets) expect(all.includes(s)).toBe(false)
    expect(urls.length).toBe(4)
    for (const u of urls) {
      const url = new URL(u)
      expect(all.includes(url.search.slice(1))).toBe(false)
      for (const name of ['sig', 'X-Goog-Signature']) {
        const value = url.searchParams.get(name)
        if (value) {
          expect(all.includes(value)).toBe(false)
          expect(all.includes(encodeURIComponent(value))).toBe(false)
        }
      }
    }
    expect(all).not.toMatch(/[?&](sig|X-Goog-Signature|X-Goog-Credential|skoid)=/i)
    expect(all).not.toMatch(/bearer\s+(?!\[REDACTED\])/i)
  })
})
