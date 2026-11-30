/**
 * The storage benchmark of PLT-17 ("Non-functional"): against the local S3-compatible server (OPS-01) and PostgreSQL,
 * it prints three numbers and exits 1 when one is over its limit:
 * - signing: the p95 of signing 10,000 upload URLs (limit 5 ms);
 * - verification: uploading one 50 MiB object through its signed PUT and running storage.verify on it (limit 10 s);
 * - sweep: one storage.sweep run over 100,000 expired objects (limit 60 s).
 *
 *   cd apps/platform-api && TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres \
 *     bun --env-file=../../infra/.env.local test/load/storage-bench.ts
 *
 * It creates a database of its own from the migration template (dropped at the end) and two scratch buckets on the
 * server (emptied and removed at the end), so the stack's own buckets are not touched. It never prints a key or a
 * signed URL. `--rows <n>` changes the sweep's row count (default 100000).
 */
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectVersionsCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3'
import { createHash, randomBytes } from 'node:crypto'
import { createJobQueue } from '@nexgile/db'
import { createTestDatabase, testDatabaseReachable } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { OBJECT_CLASSES } from '../../src/modules/storage/classes.ts'
import { sweepStorage } from '../../src/modules/storage/lifecycle.ts'
import { createObjectsService } from '../../src/modules/storage/objects-service.ts'
import { createS3Store } from '../../src/modules/storage/s3-store.ts'

const LIMITS = { signP95Ms: 5, verifySeconds: 10, sweepSeconds: 60 }
const MiB = 1024 * 1024

function option(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback
}
const rowsWanted = Number.parseInt(option('rows', '100000'), 10)
const env = process.env
const endpoint = env.OBJECT_STORAGE_ENDPOINT ?? ''
const accessKeyId = env.OBJECT_STORAGE_ACCESS_KEY_ID ?? ''
const secretAccessKey = env.OBJECT_STORAGE_SECRET_ACCESS_KEY ?? ''
if (!endpoint || !accessKeyId || !secretAccessKey || !(rowsWanted >= 1 && rowsWanted <= 1_000_000)) {
  console.error('usage: bun --env-file=../../infra/.env.local test/load/storage-bench.ts [--rows 1..1000000] (OBJECT_STORAGE_* of the local stack, TEST_DATABASE_URL)')
  process.exit(2)
}
if (!(await testDatabaseReachable())) {
  console.error('TEST_DATABASE_URL must name a reachable PostgreSQL 16 server (an admin URL; docs/cloud/database.md)')
  process.exit(2)
}

const run = Date.now().toString(36)
const buckets = { objects: `nexgile-bench-objects-${run}`, exports: `nexgile-bench-exports-${run}` }
const region = env.OBJECT_STORAGE_REGION ?? 'us-east-1'
const admin = new S3Client({ endpoint, region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } })
const store = createS3Store({ endpoint, publicEndpoint: env.OBJECT_STORAGE_PUBLIC_ENDPOINT ?? endpoint, region, buckets, accessKeyId, secretAccessKey, forcePathStyle: true })
const t = await createTestDatabase({ report: false })
const sql = new SQL(t.url, { max: 2 })
const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!

let failed = false
try {
  await admin.send(new CreateBucketCommand({ Bucket: buckets.objects }))
  await admin.send(new PutBucketVersioningCommand({ Bucket: buckets.objects, VersioningConfiguration: { Status: 'Enabled' } }))
  await admin.send(new CreateBucketCommand({ Bucket: buckets.exports }))
  const orgId = Bun.randomUUIDv7()
  const userId = Bun.randomUUIDv7()
  await sql`insert into users (id, primary_email) values (${userId}, ${`bench-${run}@acme.test`})`
  await sql`insert into organizations (id, slug, name) values (${orgId}, ${`bench-${run}`}, 'Bench')`
  await sql`insert into memberships (org_id, user_id, role) values (${orgId}, ${userId}, 'owner')`
  const objects = createObjectsService({ db: t.db, store, env: 'test', queue: createJobQueue(t.db), classes: { ...OBJECT_CLASSES, bench: { ...OBJECT_CLASSES.dev_demo, maxBytes: 64 * MiB, contentTypes: ['application/octet-stream'] } } })

  // 1. Signing 10,000 upload URLs.
  const signing: number[] = []
  for (let i = 0; i < 10_000; i++) {
    const started = performance.now()
    await store.presignPut('objects', `orgs/${orgId}/bench/${Bun.randomUUIDv7()}`, { expiresInSeconds: 900, contentType: 'application/octet-stream', sizeBytes: 1024 })
    signing.push(performance.now() - started)
  }
  signing.sort((a, b) => a - b)
  const signP95 = percentile(signing, 95)

  // 2. One 50 MiB object: createUpload, its signed PUT, complete and storage.verify.
  const body = randomBytes(50 * MiB)
  const started = performance.now()
  const created = await t.db.withOrg(orgId, (tx) =>
    objects.createUpload(tx, { orgId, class: 'bench', fileName: 'big.bin', contentType: 'application/octet-stream', sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), createdBy: userId }),
  )
  const put = await fetch(created.upload.url, { method: 'PUT', headers: created.upload.headers, body })
  if (!put.ok) throw new Error(`the signed PUT answered ${put.status}`)
  await t.db.withOrg(orgId, (tx) => objects.complete(tx, created.object.id, userId))
  const verified = await objects.verify(orgId, created.object.id)
  const verifySeconds = (performance.now() - started) / 1000
  if (verified.state !== 'ready') throw new Error(`the 50 MiB object was ${verified.state} (${verified.reason ?? ''})`)

  // 3. One sweep over `rowsWanted` expired objects (rows only: their keys were never stored, as after a lost upload).
  await sql`
    insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state, created_by, created_at, expires_at)
    select id, ${orgId}, 'dev_demo', 'objects', 'orgs/' || ${orgId} || '/dev_demo/' || id, 'x.txt', 'text/plain', 1, 'ready', ${userId},
      now() - interval '2 days', now() - interval '1 day'
    from (select gen_random_uuid() as id from generate_series(1, ${rowsWanted})) g`
  const sweepStarted = performance.now()
  const swept = await sweepStorage({ db: t.db, store, replica: null, classes: OBJECT_CLASSES }, { now: new Date(), concurrency: 32 })
  const sweepSeconds = (performance.now() - sweepStarted) / 1000
  if (swept.deleted !== rowsWanted || swept.failed !== 0) throw new Error(`the sweep deleted ${swept.deleted} of ${rowsWanted} rows (${swept.failed} failed)`)

  console.log(`signing: p95 ${signP95.toFixed(2)} ms over 10,000 upload URLs (limit ${LIMITS.signP95Ms} ms)`)
  console.log(`verification: ${verifySeconds.toFixed(2)} s for a 50 MiB upload, PUT to ready (limit ${LIMITS.verifySeconds} s)`)
  console.log(`sweep: ${sweepSeconds.toFixed(2)} s for ${rowsWanted.toLocaleString('en')} expired objects (limit ${LIMITS.sweepSeconds} s)`)
  failed = signP95 > LIMITS.signP95Ms || verifySeconds > LIMITS.verifySeconds || sweepSeconds > LIMITS.sweepSeconds
} finally {
  for (const bucket of Object.values(buckets)) {
    for (;;) {
      const page = await admin.send(new ListObjectVersionsCommand({ Bucket: bucket, MaxKeys: 1000 })).catch(() => null)
      const all = [...(page?.Versions ?? []), ...(page?.DeleteMarkers ?? [])].map((v) => ({ Key: v.Key as string, VersionId: v.VersionId as string }))
      if (all.length === 0) break
      await admin.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: all, Quiet: true } }))
    }
    await admin.send(new DeleteBucketCommand({ Bucket: bucket })).catch(() => undefined)
  }
  await sql.close()
  await t.drop()
}
process.exit(failed ? 1 : 0)
