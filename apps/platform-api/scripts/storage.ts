/**
 * Object storage from the command line (PLT-17). Run it from apps/platform-api, so it reads the service's settings;
 * against the local stack put `--env-file=../../infra/.env.local` before the script path:
 *
 *   bun --env-file=../../infra/.env.local scripts/storage.ts check
 *       Reads both buckets' settings (src/modules/storage/bucket-check.ts) and prints one line per setting: `ok`,
 *       `warning` or `error`, with the bucket and the setting's name. Exits 1 when any line is an error. OPS-03 runs it
 *       after each staging and production deploy. In development, encryption and lifecycle rules the local server
 *       does not hold are warnings. With OBJECT_STORAGE_DRIVER=gcs it reads the Google Cloud Storage buckets' metadata
 *       with the service's workload identity; with azure-blob, the storage account's settings through Azure Resource
 *       Manager (OBJECT_STORAGE_AZURE_RESOURCE_ID) with the service's Entra identity; with s3 and NEXGILE_CLOUD=oci, the
 *       buckets through OCI's own Object Storage API, signed with an API key of the OCI CLI's config file
 *       (OCI_CLI_CONFIG_FILE, default ~/.oci/config; OCI_CLI_PROFILE, default DEFAULT). PLT-19.
 *
 *   bun --env-file=../../infra/.env.local scripts/storage.ts check --replication
 *       The same, and OPS-06's copy of `objects` in the backup region (src/modules/storage/replication-check.ts):
 *       the replication rule to OBJECT_STORAGE_REPLICA_BUCKET, and the replica's versioning and 35-day rule. Read on
 *       S3 (AWS, D2); the other clouds' copies are checked by OpenTofu's tests until #580 D, and say so as a warning.
 *
 *   bun --env-file=../../infra/.env.local scripts/storage.ts demo --org <slug or id> [--as <email>]
 *       Development and test only. Uploads `demo.txt` ("hello from storage.ts demo") as a `dev_demo` object the way a
 *       browser does (createUpload, a PUT to the signed URL, complete), runs the storage.verify check directly (no
 *       worker needs to run), and prints the object, its key, the keys listed under the organisation's `dev_demo/`
 *       prefix and a download link valid 5 minutes. `--as` is the uploader (default: the organisation's first owner).
 *
 * Exit code 0 when done, 1 when something refused it, 2 for usage.
 */
import { createHash } from 'node:crypto'
import { createJobQueue, type Db } from '@nexgile/db'
import { createAuditSink } from '../src/audit/sink.ts'
import { S3Client } from '@aws-sdk/client-s3'
import { ConfigError, loadConfig, type PlatformConfig } from '../src/config.ts'
import { checkBuckets, checkGcsBuckets, formatCheckLine, type CheckLine } from '../src/modules/storage/bucket-check.ts'
import { AZURE_ARM_SCOPE, checkAzureBuckets } from '../src/modules/storage/bucket-check-azure.ts'
import { checkOciBuckets, readOciApiKey } from '../src/modules/storage/bucket-check-oci.ts'
import { checkReplication } from '../src/modules/storage/replication-check.ts'
import { connectDatabase } from '../src/database.ts'
import { demoTarget } from '../src/modules/storage/demo.ts'
import { classPrefix } from '../src/modules/storage/keys.ts'
import { azureCredentials, createObjectStore, gcsCredentials, storageProblems } from '../src/modules/storage/index.ts'
import { createObjectsService } from '../src/modules/storage/objects-service.ts'
import { createLogger } from '../src/observability/logger.ts'

export const STORAGE_USAGE = `Usage (from apps/platform-api):
  bun scripts/storage.ts check [--replication]
  bun scripts/storage.ts demo --org <slug or id> [--as <email>]`

export const DEMO_TEXT = 'hello from storage.ts demo'

export class StorageUsageError extends Error {
  override readonly name = 'StorageUsageError'
}

export type StorageArgs = { command: 'check'; replication?: true } | { command: 'demo'; org: string; as?: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/

export function parseStorageArgs(argv: readonly string[]): StorageArgs {
  const [command, ...rest] = argv
  if (command === 'check') {
    if (rest.length === 1 && rest[0] === '--replication') return { command, replication: true }
    if (rest.length > 0) throw new StorageUsageError('check takes only --replication')
    return { command }
  }
  if (command !== 'demo') throw new StorageUsageError(command ? `unknown command "${command.slice(0, 40)}"` : 'name a command')
  let org: string | undefined
  let as: string | undefined
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] as string
    const value = rest[i + 1]
    if (a === '--org') {
      if (!value || !(UUID.test(value.toLowerCase()) || SLUG.test(value))) throw new StorageUsageError('--org needs an organisation slug or id')
      org = value.toLowerCase()
      i++
    } else if (a === '--as') {
      if (!value || !EMAIL.test(value)) throw new StorageUsageError('--as needs an email address')
      as = value
      i++
    } else throw new StorageUsageError(`unknown option "${a.slice(0, 40)}"`)
  }
  if (!org) throw new StorageUsageError('demo needs --org <slug or id>')
  return { command, org, ...(as ? { as } : {}) }
}

export async function runStorage(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
  io: { out(line: string): void; err(line: string): void } = { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) },
): Promise<number> {
  let args: StorageArgs
  try {
    args = parseStorageArgs(argv)
  } catch (e) {
    if (!(e instanceof StorageUsageError)) throw e
    io.err(`storage.ts: ${e.message}`)
    io.err(STORAGE_USAGE)
    return 2
  }
  let config
  try {
    config = loadConfig(env)
  } catch (e) {
    if (e instanceof ConfigError) {
      io.err(e.message)
      return 1
    }
    throw e
  }
  if (args.command === 'check') return runCheck(config, env, io, args.replication === true)
  if (config.env !== 'development' && config.env !== 'test') {
    io.err(`storage.ts: demo runs only with NEXGILE_ENV development or test (this is ${config.env})`)
    return 1
  }
  const store = createObjectStore(config.storage, { baseUrl: config.publicUrl })
  const problems = await storageProblems(store)
  if (problems.length > 0) {
    io.err(`storage.ts: object storage is not usable: ${problems.join('; ')}`)
    return 1
  }
  const logger = createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json', write: (line) => io.err(line.replace(/\n$/, '')) })
  let db: Db
  try {
    db = await connectDatabase(config)
  } catch {
    io.err('storage.ts: cannot reach the database of DATABASE_URL (see docs/cloud/database.md)')
    return 1
  }
  try {
    const target = await demoTarget(db, args.org, args.as)
    if ('problem' in target) {
      io.err(`storage.ts: ${target.problem}`)
      return 1
    }
    const { orgId, userId } = target
    const objects = createObjectsService({
      db,
      store,
      env: config.env,
      queue: createJobQueue(db),
      defaultBytesMax: config.storage.defaultBytesMax,
      auditSink: createAuditSink({ db, env: config.env, logger }),
      log: logger,
    })
    const body = new TextEncoder().encode(DEMO_TEXT)
    const sha256 = createHash('sha256').update(body).digest('hex')
    const created = await db.withOrg(
      orgId,
      (tx) => objects.createUpload(tx, { orgId, class: 'dev_demo', fileName: 'demo.txt', contentType: 'text/plain', sizeBytes: body.length, sha256, createdBy: userId }),
      { name: 'storage.demo.create', userId },
    )
    // As a browser would; the fs and memory stores answer their own signed URLs in this process.
    const request = new Request(created.upload.url, { method: 'PUT', headers: created.upload.headers, body })
    const put = 'handleSigned' in store && typeof store.handleSigned === 'function' ? await (store.handleSigned as (r: Request) => Promise<Response>)(request) : await fetch(request)
    if (!put.ok) {
      io.err(`storage.ts: the storage service refused the upload (${put.status})`)
      return 1
    }
    await db.withOrg(orgId, (tx) => objects.complete(tx, created.object.id, userId), { name: 'storage.demo.complete', userId })
    const verified = await objects.verify(orgId, created.object.id)
    if (verified.state !== 'ready') {
      io.err(`storage.ts: the upload was not accepted (${verified.state}${verified.reason ? `: ${verified.reason}` : ''})`)
      return 1
    }
    const prefix = classPrefix(orgId, 'dev_demo')
    const listed = await store.list('objects', prefix)
    const link = await objects.downloadUrl(orgId, created.object.id)
    io.out(`object ${created.object.id} ready`)
    io.out(`key ${created.object.key}`)
    io.out(`listed ${listed.length} object${listed.length === 1 ? '' : 's'} under ${prefix}`)
    io.out(`download ${link.url}`)
    return 0
  } finally {
    await db.close()
  }
}

/** `check`: the settings of both buckets, and with `--replication` the copy of `objects`, read with the service's own credentials (never printed). */
async function runCheck(config: PlatformConfig, env: Record<string, string | undefined>, io: { out(line: string): void; err(line: string): void }, replication: boolean): Promise<number> {
  const s = config.storage
  const publicOrigin = new URL(config.publicUrl).origin
  let lines: CheckLine[]
  if (s.driver === 'gcs') {
    const credentials = gcsCredentials(s)
    lines = await checkGcsBuckets({ buckets: s.buckets, endpoint: s.endpoint, publicEndpoint: s.publicEndpoint, publicOrigin, env: config.env, token: () => credentials.token() })
  } else if (s.driver === 'azure-blob' && s.azure) {
    const credentials = azureCredentials(s)
    lines = await checkAzureBuckets({
      buckets: s.buckets,
      resourceId: s.azure.resourceId,
      armEndpoint: s.azure.armEndpoint,
      blobEndpoint: s.publicEndpoint ?? s.endpoint ?? `https://${s.azure.account}.blob.core.windows.net`,
      publicOrigin,
      env: config.env,
      token: () => credentials.token(AZURE_ARM_SCOPE),
    })
  } else if (s.driver === 's3' && config.cloud === 'oci') {
    const apiKey = await readOciApiKey(env.OCI_CLI_CONFIG_FILE || '~/.oci/config', env.OCI_CLI_PROFILE || 'DEFAULT')
    lines = await checkOciBuckets({ buckets: s.buckets, s3Endpoint: s.endpoint, publicEndpoint: s.publicEndpoint, publicOrigin, env: config.env, apiKey })
  } else if (s.driver === 's3') {
    const credentials = s.accessKeyId && s.secretAccessKey ? { credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey } } : {}
    const client = new S3Client({ ...(s.endpoint ? { endpoint: s.endpoint } : {}), region: s.region, forcePathStyle: s.forcePathStyle, ...credentials })
    const replicaEndpoint = s.replica ? (s.replica.endpoint ?? s.endpoint) : null
    const replicaClient =
      replication && s.replica ? new S3Client({ ...(replicaEndpoint ? { endpoint: replicaEndpoint } : {}), region: s.replica.region, forcePathStyle: s.forcePathStyle, ...credentials }) : null
    try {
      lines = await checkBuckets({
        client,
        buckets: s.buckets,
        endpoint: s.publicEndpoint ?? s.endpoint ?? `https://s3.${s.region}.amazonaws.com`,
        publicOrigin,
        env: config.env,
      })
      if (replication) lines.push(...(await checkReplication({ client, replicaClient, bucket: s.buckets.objects, replicaBucket: s.replica?.bucket ?? null, env: config.env })))
    } finally {
      client.destroy()
      replicaClient?.destroy()
    }
  } else {
    io.err(`storage.ts: check reads the settings of S3, GCS, Azure Blob or OCI buckets; OBJECT_STORAGE_DRIVER is ${s.driver}`)
    return 1
  }
  if (replication && !(s.driver === 's3' && config.cloud !== 'oci')) {
    // GCS dual-region buckets, Azure geo-redundant storage and OCI replication policies: OpenTofu's tests (#580 D).
    lines.push({ level: 'warning', bucket: s.buckets.objects, setting: 'replication', detail: `not read on ${config.cloud === 'oci' ? 'OCI' : s.driver} yet: the copy in the backup region is checked by OpenTofu's tests (#580 D)` })
  }
  for (const l of lines) io.out(formatCheckLine(l))
  const errors = lines.filter((l) => l.level === 'error').length
  const warnings = lines.filter((l) => l.level === 'warning').length
  io.err(`storage.ts: ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`)
  return errors > 0 ? 1 : 0
}

if (import.meta.main) process.exit(await runStorage(process.argv.slice(2)))
