/**
 * The `gcs` driver against fake-gcs-server (PLT-19): the store contract in two buckets this file creates and removes,
 * and `storage.ts check` reading them. The emulator is at TEST_GCS_EMULATOR_URL (CI starts it, see
 * .github/workflows/cloud-ci.yml; locally:
 * `docker run -d -p 127.0.0.1:4443:4443 fsouza/fake-gcs-server:1.52.2 -scheme http -port 4443 -public-host 127.0.0.1:4443 -external-url http://127.0.0.1:4443 -backend memory`
 * and `TEST_GCS_EMULATOR_URL=http://127.0.0.1:4443`); without the variable the file skips with a printed reason.
 *
 * What fake-gcs-server 1.52 cannot do, test/gcs-store.test.ts covers against stand-ins: it takes any signature
 * (so the contract runs with `verifiesSignatures: false`), and a delete by generation removes the live object instead
 * of that generation (so both buckets here are without versions). Tokens and signatures come from the stand-in
 * metadata server and `signBlob`; the emulator ignores the token.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { runStorage } from '../scripts/storage.ts'
import { TEST_MASTER_KEY } from '../src/config.ts'
import { createGcsStore, metadataCredentials } from '../src/modules/storage/gcs-store.ts'
import { storeContract } from '../src/modules/storage/store-contract.ts'
import { startCredentialsStandIn, type CredentialsStandIn } from './helpers/gcp-standin.ts'

const emulator = (process.env.TEST_GCS_EMULATOR_URL ?? '').replace(/\/+$/, '')

// Skipped only when the variable is unset: once it is set (CI), an emulator that does not answer fails the file.
const skipReason = emulator ? null : 'TEST_GCS_EMULATOR_URL is not set (start fake-gcs-server as this file says)'
if (skipReason) console.log(`[gcs-store] skipped: ${skipReason}`)

const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const buckets = { objects: `nexgile-ct-objects-${run}`, exports: `nexgile-ct-exports-${run}` } as const
/** A versioned `objects` bucket for `storage.ts check` (the contract's are both without versions, see above). */
const checkBuckets = { objects: `nexgile-ct-checked-${run}`, exports: buckets.exports } as const
let creds: CredentialsStandIn

describe.skipIf(skipReason !== null)('object storage (gcs driver, fake-gcs-server)', () => {
  beforeAll(async () => {
    creds = startCredentialsStandIn()
    for (const name of [...Object.values(buckets), checkBuckets.objects]) {
      const versioning = { enabled: name === checkBuckets.objects }
      const res = await fetch(`${emulator}/storage/v1/b?project=nexgile-test`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, versioning }) })
      expect(res.status).toBe(200)
      await res.arrayBuffer()
    }
  })
  afterAll(async () => {
    for (const name of [...Object.values(buckets), checkBuckets.objects]) {
      const list = (await (await fetch(`${emulator}/storage/v1/b/${name}/o?versions=true`)).json().catch(() => ({}))) as { items?: Array<{ name: string }> }
      for (const o of list.items ?? []) await fetch(`${emulator}/storage/v1/b/${name}/o/${encodeURIComponent(o.name)}`, { method: 'DELETE' }).then((r) => r.arrayBuffer())
      await fetch(`${emulator}/storage/v1/b/${name}`, { method: 'DELETE' }).then((r) => r.arrayBuffer()).catch(() => undefined)
    }
    creds?.stop()
  })

  const store = (uploadChunkBytes?: number) =>
    createGcsStore({
      endpoint: emulator,
      publicEndpoint: null,
      buckets,
      credentials: metadataCredentials({ metadataOrigin: creds.origin, iamEndpoint: creds.origin }),
      ...(uploadChunkBytes ? { uploadChunkBytes } : {}),
    })

  // Chunks of 256 KiB, so streamed puts take many resumable chunks.
  storeContract('gcs @ fake-gcs-server', () => ({ store: store(256 * 1024), versioned: false, verifiesSignatures: false }))

  test('check: both buckets answer; a missing bucket is named', async () => {
    const s = store()
    expect(await s.check('objects')).toEqual({ ok: true })
    expect(await s.check('exports')).toEqual({ ok: true })
    const missing = createGcsStore({ endpoint: emulator, publicEndpoint: null, buckets: { objects: `nexgile-ct-missing-${run}`, exports: buckets.exports }, credentials: metadataCredentials({ metadataOrigin: creds.origin }) })
    expect(await missing.check('objects')).toEqual({ ok: false, problem: `the objects bucket "nexgile-ct-missing-${run}" does not exist` })
  })

  test('a streamed put with the default 8 MiB chunk: 9 MiB in uneven pieces is stored whole', async () => {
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
    const back = new Uint8Array(await new Response(await s.get('exports', key)).arrayBuffer())
    expect(Bun.hash(back)).toBe(Bun.hash(body))
    await s.deleteObject('exports', key)
  })

  test('storage.ts check reads every row of both buckets with the driver\'s token; what the emulator does not hold fails its row', async () => {
    const out: string[] = []
    const err: string[] = []
    const code = await runStorage(
      ['check'],
      {
        NEXGILE_ENV: 'development',
        DATABASE_URL: 'postgres://nexgile_app:unused@127.0.0.1:1/nexgile',
        PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
        PLATFORM_PUBLIC_URL: 'http://localhost:5180',
        OBJECT_STORAGE_DRIVER: 'gcs',
        OBJECT_STORAGE_ENDPOINT: emulator,
        OBJECT_STORAGE_BUCKET: checkBuckets.objects,
        OBJECT_STORAGE_EXPORTS_BUCKET: checkBuckets.exports,
        GCE_METADATA_HOST: new URL(creds.origin).host,
      },
      { out: (l) => out.push(l), err: (l) => err.push(l) },
    )
    const rows = ['exists', 'versioning', 'public_access_block', 'anonymous_access', 'encryption', 'lifecycle', 'cors']
    expect(out.map((l) => l.split(':')[0])).toEqual(
      [checkBuckets.objects, checkBuckets.exports].flatMap((b) => rows.map((r) => `${r === 'exists' || r === 'versioning' ? 'ok' : r === 'encryption' || r === 'lifecycle' ? 'warning' : 'error'} ${b} ${r}`)),
    )
    // fake-gcs-server keeps no public access prevention, KMS key, lifecycle or CORS, and lets anyone read.
    expect(out).toContain(`error ${checkBuckets.exports} public_access_block: public access prevention must be enforced (is not set); uniform bucket-level access must be on (no object ACLs)`)
    expect(out.find((l) => l.startsWith(`error ${checkBuckets.objects} anonymous_access`))).toMatch(/expected 401 or 403$/)
    expect(code).toBe(1)
    expect(err.join('\n')).toContain('storage.ts: 6 errors, 4 warnings')
    for (const t of creds.tokens) expect([...out, ...err].join('\n')).not.toContain(t)
  })
})
