#!/usr/bin/env bun
/**
 * OPS-06 (#496) step 3: the daily logical dump of the platform database into the backup account's bucket.
 *
 *   bun infra/dr/dump-job.ts            run once (the image's command; the schedule is OpenTofu's `scheduled-job`)
 *   bun infra/dr/dump-job.ts --health   exit 0 while a running job's heartbeat is fresh (the image's HEALTHCHECK)
 *
 * What it does, in order, stopping at the first failure:
 * 1. Checks, as the dump role, that every table with row-level security has OPS-06's `backup_read` policy
 *    (0081_backup_role.sql). pg_dump with `--enable-row-security` would otherwise dump such a table short and succeed.
 * 2. Runs `pg_dump --format=custom --enable-row-security` (PostgreSQL 16 client) as the read-only role
 *    `nexgile_backup` into a local file. The connection comes from `DATABASE_BACKUP_URL`, passed to pg_dump as
 *    `PG*` variables so the password is never on a command line.
 * 3. Only after pg_dump exits 0, and the file starts with the custom format's `PGDMP` magic, uploads it with a
 *    multipart upload whose parts each carry a SHA-256 checksum (S3 Object Lock needs a checksum on every write),
 *    under `dumps/<yyyy>/<mm>/<dd>/<database>-<yyyymmddThhmmssZ>.dump`, with the whole file's SHA-256 in the object's
 *    metadata. A failed upload is aborted, so the bucket never holds a part of a dump.
 * 4. Pushes its metrics over OTLP (`service.name` `nexgile-backup`): `backup_last_success_timestamp{kind="dump"}`
 *    and `backup_size_bytes{kind="dump"}` after a stored dump, `backup_failures_total{kind="dump"}` after a failure.
 *    The alerts of infra/observability/alerts/backups.yaml read them.
 *
 * It logs OPS-04's JSON lines (`backup.dump.done`, `backup.dump.failed`), never a connection URL, a password or
 * customer content, and removes its local file whatever happens. Exit 0 when the dump is stored, 1 when it is not,
 * 2 when the settings are wrong (nothing tried). docs/cloud/backups.md "The daily dump" lists the settings.
 */
import { AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, GetBucketVersioningCommand, GetObjectLockConfigurationCommand, S3Client, UploadPartCommand, type CompletedPart } from '@aws-sdk/client-s3'
import { AGGREGATION_TEMPORALITY_CUMULATIVE, encodeMetricsJson, msToNanos, parseKeyValueList, signalEndpoints, type OtlpMetric } from '@nexgile/shared/telemetry/otlp'
import { SERVICE_NAMES } from '@nexgile/shared/telemetry/log-schema'
import { SQL } from 'bun'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scrubUrls } from './provider.ts'

export const SERVICE = SERVICE_NAMES.backup
export const DUMP_KIND = 'dump'
/** The custom format's first bytes (pg_backup_archiver.c). */
export const DUMP_MAGIC = 'PGDMP'
/** Parts of 64 MiB: a 30 GB dump is 470 parts, under S3's 10,000. */
export const PART_BYTES = 64 * 1024 * 1024
export const HEARTBEAT_FILE = join(tmpdir(), 'nexgile-dump-job.alive')
export const HEARTBEAT_STALE_MS = 60_000
const ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const

/** The metric names this job pushes (scripts/__tests__/metric-catalogue.test.ts reads them). */
export const DUMP_JOB_METRICS = {
  backup_last_success_timestamp: { kind: 'gauge', unit: 's', description: 'When the last backup of this kind was stored, Unix seconds' },
  backup_size_bytes: { kind: 'gauge', unit: 'By', description: 'Size of the last stored backup of this kind' },
  backup_failures_total: { kind: 'sum', unit: '1', description: 'Backups of this kind that failed' },
  backup_bucket_protected: { kind: 'gauge', unit: '1', description: 'Whether the bucket of this kind of backup keeps versions under Object Lock in compliance mode for the required days (1) or not (0)' },
} as const

/** The days of compliance-mode Object Lock a dump bucket must keep: 35 in staging and production (OPS-06), 1 locally. */
export function requiredLockDays(env: DumpJobConfig['env']): number {
  return env === 'staging' || env === 'production' ? 35 : 1
}

export interface DumpJobConfig {
  env: (typeof ENVIRONMENTS)[number]
  version: string
  /** The dump role's URL; never printed. */
  databaseUrl: string
  bucket: string
  s3: { endpoint: string | null; region: string; forcePathStyle: boolean; accessKeyId: string | null; secretAccessKey: string | null }
  otlp: { endpoint: string; headers: Record<string, string> } | null
  workDir: string
  pgDump: string
  timeoutMs: number
}

export class ConfigError extends Error {}

/** The settings from the environment, or the problems, each naming its variable. */
export function readDumpJobConfig(env: Record<string, string | undefined>): { config: DumpJobConfig | null; problems: string[] } {
  const problems: string[] = []
  const nexgileEnv = env.NEXGILE_ENV?.trim() ?? ''
  if (!(ENVIRONMENTS as readonly string[]).includes(nexgileEnv)) problems.push(`NEXGILE_ENV must be one of ${ENVIRONMENTS.join(', ')}`)
  const databaseUrl = env.DATABASE_BACKUP_URL?.trim() ?? ''
  let dbName = ''
  try {
    const u = new URL(databaseUrl)
    if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') throw new Error('not postgres')
    dbName = decodeURIComponent(u.pathname.replace(/^\//, ''))
    if (!dbName) problems.push('DATABASE_BACKUP_URL names no database')
    if (!u.username) problems.push('DATABASE_BACKUP_URL names no user')
    const ssl = u.searchParams.get('sslmode')
    if ((nexgileEnv === 'staging' || nexgileEnv === 'production') && ssl !== 'require' && ssl !== 'verify-full') problems.push('DATABASE_BACKUP_URL must carry sslmode=require or sslmode=verify-full in staging and production')
  } catch {
    problems.push('DATABASE_BACKUP_URL must be a postgres:// URL')
  }
  const bucket = env.BACKUP_BUCKET?.trim() ?? ''
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) problems.push('BACKUP_BUCKET must be a bucket name')
  const endpoint = env.BACKUP_S3_ENDPOINT?.trim() || null
  if (endpoint) {
    try {
      const u = new URL(endpoint)
      if (u.username || u.password) problems.push('BACKUP_S3_ENDPOINT must not hold credentials')
      if ((nexgileEnv === 'staging' || nexgileEnv === 'production') && u.protocol !== 'https:') problems.push('BACKUP_S3_ENDPOINT must be https in staging and production')
    } catch {
      problems.push('BACKUP_S3_ENDPOINT must be a URL')
    }
  }
  const accessKeyId = env.BACKUP_S3_ACCESS_KEY_ID?.trim() || null
  const secretAccessKey = env.BACKUP_S3_SECRET_ACCESS_KEY?.trim() || null
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) problems.push('BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY are set together or not at all (then the provider\'s own credentials are used)')
  const pathStyle = env.BACKUP_S3_FORCE_PATH_STYLE?.trim() || 'false'
  if (pathStyle !== 'true' && pathStyle !== 'false') problems.push('BACKUP_S3_FORCE_PATH_STYLE must be true or false')
  const otlpBase = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || null
  if (otlpBase) {
    try {
      new URL(otlpBase)
    } catch {
      problems.push('OTEL_EXPORTER_OTLP_ENDPOINT must be a URL')
    }
  } else if (nexgileEnv === 'staging' || nexgileEnv === 'production') problems.push('OTEL_EXPORTER_OTLP_ENDPOINT is required in staging and production: the backup alerts read the metrics it receives')
  const minutes = Number(env.BACKUP_DUMP_TIMEOUT_MINUTES?.trim() || '120')
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 720) problems.push('BACKUP_DUMP_TIMEOUT_MINUTES must be a whole number from 1 to 720')
  if (problems.length) return { config: null, problems }
  return {
    config: {
      env: nexgileEnv as DumpJobConfig['env'],
      version: env.NEXGILE_VERSION?.trim() || 'dev',
      databaseUrl,
      bucket,
      s3: { endpoint, region: env.BACKUP_S3_REGION?.trim() || 'us-east-1', forcePathStyle: pathStyle === 'true', accessKeyId, secretAccessKey },
      otlp: otlpBase ? { endpoint: otlpBase, headers: parseKeyValueList(env.OTEL_EXPORTER_OTLP_HEADERS) } : null,
      workDir: env.BACKUP_WORK_DIR?.trim() || tmpdir(),
      pgDump: env.BACKUP_PG_DUMP?.trim() || 'pg_dump',
      timeoutMs: minutes * 60_000,
    },
    problems: [],
  }
}

/** pg_dump's connection, as libpq's variables (https://www.postgresql.org/docs/16/libpq-envars.html). */
export function pgEnvironment(url: string): Record<string, string> {
  const u = new URL(url)
  const out: Record<string, string> = {
    PGHOST: decodeURIComponent(u.hostname.replace(/^\[|\]$/g, '')),
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGDATABASE: decodeURIComponent(u.pathname.replace(/^\//, '')),
    PGAPPNAME: SERVICE,
    PGCONNECT_TIMEOUT: '30',
  }
  if (u.password) out.PGPASSWORD = decodeURIComponent(u.password)
  const sslmode = u.searchParams.get('sslmode')
  if (sslmode) out.PGSSLMODE = sslmode
  const root = u.searchParams.get('sslrootcert')
  if (root) out.PGSSLROOTCERT = root
  return out
}

/** The object key of a dump taken at `at`. */
export function dumpKey(database: string, at: Date): string {
  const iso = at.toISOString()
  const stamp = iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  return `dumps/${iso.slice(0, 4)}/${iso.slice(5, 7)}/${iso.slice(8, 10)}/${database}-${stamp}.dump`
}

export interface PgDumpResult {
  code: number | null
  /** The last 2 KB of stderr, scrubbed. */
  stderr: string
  timedOut: boolean
}

export interface BackupStore {
  /** Stores `file` at `key`; on any failure nothing is left in the bucket. Returns the version id when there is one. */
  upload(key: string, file: string, sha256: string): Promise<{ versionId: string | null }>
  /** The bucket's versioning and default Object Lock (the backup account lets the writer read both settings). */
  protection?(): Promise<{ versioning: boolean; mode: string | null; days: number }>
}

export interface DumpJobDeps {
  /** The tables with row-level security that lack `backup_read` (step 1). */
  tablesWithoutBackupRead(databaseUrl: string): Promise<string[]>
  runPgDump(config: DumpJobConfig, outFile: string): Promise<PgDumpResult>
  store: BackupStore
  pushMetrics(metrics: OtlpMetric[]): Promise<void>
  log(line: string): void
  now(): Date
  heartbeat?(): void
}

export interface DumpJobResult {
  ok: boolean
  stage: 'check' | 'dump' | 'upload' | null
  key: string | null
  bytes: number
  seconds: number
}

/** Runs the job once. Never throws: a failure is logged, counted and returned. */
export async function runDumpJob(config: DumpJobConfig, deps: DumpJobDeps): Promise<DumpJobResult> {
  const started = deps.now()
  const database = new URL(config.databaseUrl).pathname.replace(/^\//, '')
  const key = dumpKey(decodeURIComponent(database), started)
  const part = join(config.workDir, `nexgile-dump-${process.pid}-${started.getTime()}.dump.part`)
  const file = part.replace(/\.part$/, '')
  const password = (() => {
    try {
      return decodeURIComponent(new URL(config.databaseUrl).password)
    } catch {
      return ''
    }
  })()
  const clean = (text: string) => {
    let out = scrubUrls(text)
    if (password.length >= 4) out = out.split(password).join('***')
    return out.replace(/\s+/g, ' ').trim().slice(0, 500)
  }
  const line = (level: 'info' | 'error', msg: string, event: string, fields: Record<string, unknown>) =>
    deps.log(JSON.stringify({ ts: deps.now().toISOString(), level, service: SERVICE, env: config.env, version: config.version, msg, event, ...fields }))
  const seconds = () => Math.round((deps.now().getTime() - started.getTime()) / 100) / 10
  const fail = async (stage: 'check' | 'dump' | 'upload', reason: string, detail: string): Promise<DumpJobResult> => {
    line('error', `backup dump failed at ${stage}: ${reason}`, 'backup.dump.failed', { kind: DUMP_KIND, stage, reason, error: clean(detail), seconds: seconds() })
    await push(config, deps, [counter(started, deps.now())], line)
    return { ok: false, stage, key: null, bytes: 0, seconds: seconds() }
  }
  try {
    deps.heartbeat?.()
    let missing: string[]
    try {
      missing = await deps.tablesWithoutBackupRead(config.databaseUrl)
    } catch (err) {
      return await fail('check', 'database_unreachable', err instanceof Error ? err.message : String(err))
    }
    if (missing.length) return await fail('check', 'backup_read_missing', `tables with row-level security and no backup_read policy (the dump would miss their rows): ${missing.slice(0, 20).join(', ')}`)

    const result = await deps.runPgDump(config, part)
    if (result.timedOut) return await fail('dump', 'timeout', `pg_dump ran longer than ${config.timeoutMs / 60_000} min and was stopped`)
    if (result.code !== 0) return await fail('dump', 'pg_dump_failed', `pg_dump exited ${result.code}: ${result.stderr}`)
    if (!existsSync(part)) return await fail('dump', 'no_output', 'pg_dump exited 0 but wrote no file')
    const bytes = statSync(part).size
    if (!startsWithMagic(part)) return await fail('dump', 'not_custom_format', `the ${bytes}-byte output does not start with ${DUMP_MAGIC}`)
    renameSync(part, file)
    const sha256 = await sha256Of(file, deps.heartbeat)

    let versionId: string | null
    try {
      ;({ versionId } = await deps.store.upload(key, file, sha256))
    } catch (err) {
      return await fail('upload', 'upload_failed', err instanceof Error ? `${err.name}: ${err.message}` : String(err))
    }
    const done = deps.now()
    line('info', `backup dump stored: ${bytes} bytes in ${seconds()} s`, 'backup.dump.done', { kind: DUMP_KIND, key, version_id: versionId, bytes, sha256, seconds: seconds() })
    const metrics = [gauge('backup_last_success_timestamp', done, Math.floor(done.getTime() / 1000)), gauge('backup_size_bytes', done, bytes)]
    // The bucket still protects what it holds: versions kept, compliance-mode Object Lock for the required days. The
    // page of infra/observability/alerts/backups.yaml fires on a 0; a setting the job cannot read pushes nothing.
    if (deps.store.protection) {
      try {
        const p = await deps.store.protection()
        const protectedNow = p.versioning && p.mode === 'COMPLIANCE' && p.days >= requiredLockDays(config.env)
        if (!protectedNow) line('error', `the backup bucket is not protected: versioning ${p.versioning ? 'on' : 'off'}, Object Lock ${p.mode ?? 'off'} for ${p.days} days`, 'backup.bucket.unprotected', { kind: DUMP_KIND, versioning: p.versioning, lock_mode: p.mode, lock_days: p.days })
        metrics.push(gauge('backup_bucket_protected', done, protectedNow ? 1 : 0))
      } catch (err) {
        line('error', `the backup bucket's settings could not be read: ${clean(err instanceof Error ? `${err.name}: ${err.message}` : String(err))}`, 'backup.bucket.unreadable', { kind: DUMP_KIND })
      }
    }
    await push(config, deps, metrics, line)
    return { ok: true, stage: null, key, bytes, seconds: seconds() }
  } finally {
    rmSync(part, { force: true })
    rmSync(file, { force: true })
  }
}

function gauge(name: 'backup_last_success_timestamp' | 'backup_size_bytes' | 'backup_bucket_protected', at: Date, value: number): OtlpMetric {
  const m = DUMP_JOB_METRICS[name]
  return { kind: 'gauge', name, description: m.description, unit: m.unit, points: [{ attributes: { kind: DUMP_KIND }, timeUnixNano: msToNanos(at.getTime()), value }] }
}

/** One failure, cumulative from the job's start (each run is a new process, so a new series start). */
function counter(started: Date, at: Date): OtlpMetric {
  const m = DUMP_JOB_METRICS.backup_failures_total
  return {
    kind: 'sum',
    name: 'backup_failures_total',
    description: m.description,
    unit: m.unit,
    temporality: AGGREGATION_TEMPORALITY_CUMULATIVE,
    monotonic: true,
    points: [{ attributes: { kind: DUMP_KIND }, startTimeUnixNano: msToNanos(started.getTime()), timeUnixNano: msToNanos(at.getTime()), value: 1 }],
  }
}

async function push(config: DumpJobConfig, deps: DumpJobDeps, metrics: OtlpMetric[], line: (level: 'info' | 'error', msg: string, event: string, fields: Record<string, unknown>) => void): Promise<void> {
  if (!config.otlp) return
  try {
    await deps.pushMetrics(metrics)
  } catch (err) {
    // The dump's own outcome stands; the alerts then see no fresh success and say so.
    line('error', 'backup metrics not sent', 'backup.metrics.failed', { kind: DUMP_KIND, error: scrubUrls(err instanceof Error ? err.message : String(err)).slice(0, 300) })
  }
}

function startsWithMagic(file: string): boolean {
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(DUMP_MAGIC.length)
    const n = readSync(fd, buf, 0, buf.length, 0)
    return n === buf.length && buf.toString('latin1') === DUMP_MAGIC
  } finally {
    closeSync(fd)
  }
}

export async function sha256Of(file: string, heartbeat?: () => void): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of Bun.file(file).stream()) {
    hash.update(chunk)
    heartbeat?.()
  }
  return hash.digest('hex')
}

/** The real pg_dump: `PG*` variables carry the connection, stderr is kept (scrubbed) for the failure line. */
export function spawnPgDump(config: DumpJobConfig, outFile: string): Promise<PgDumpResult> {
  const args = ['--format=custom', '--enable-row-security', '--no-password', '--lock-wait-timeout=120s', '--no-sync', `--file=${outFile}`]
  return new Promise((resolve) => {
    const child = spawn(config.pgDump, args, { env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', ...pgEnvironment(config.databaseUrl) }, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    let timedOut = false
    child.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf8')).slice(-2048)
    })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, config.timeoutMs)
    let settled = false
    const finish = (r: PgDumpResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(r)
    }
    child.on('error', (err) => finish({ code: 127, stderr: err.message, timedOut }))
    // A stopped pg_dump may leave a child holding stderr open: its exit is enough then.
    child.on('exit', (code) => {
      if (timedOut) finish({ code, stderr: scrubUrls(stderr), timedOut })
    })
    child.on('close', (code) => finish({ code, stderr: scrubUrls(stderr), timedOut }))
  })
}

/** Step 1 with Bun's client, as the dump role itself. */
export async function tablesWithoutBackupRead(databaseUrl: string): Promise<string[]> {
  const sql = new SQL(databaseUrl, { max: 1, connectionTimeout: 30, idleTimeout: 5 })
  try {
    const rows = (await sql`select c.relname as name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
        and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'backup_read')
      order by 1`) as Array<{ name: string }>
    return rows.map((r) => r.name)
  } finally {
    await sql.close()
  }
}

/** The S3 store: a multipart upload with a SHA-256 checksum on every part, aborted on any failure. */
export class S3BackupStore implements BackupStore {
  constructor(
    private readonly client: Pick<S3Client, 'send'>,
    private readonly bucket: string,
    private readonly partBytes = PART_BYTES,
    private readonly heartbeat?: () => void,
  ) {}

  async protection(): Promise<{ versioning: boolean; mode: string | null; days: number }> {
    const versioning = await this.client.send(new GetBucketVersioningCommand({ Bucket: this.bucket }))
    const lock = await this.client.send(new GetObjectLockConfigurationCommand({ Bucket: this.bucket }))
    const retention = lock.ObjectLockConfiguration?.Rule?.DefaultRetention
    const enabled = lock.ObjectLockConfiguration?.ObjectLockEnabled === 'Enabled'
    const days = retention?.Days ?? (retention?.Years ? retention.Years * 365 : 0)
    return { versioning: versioning.Status === 'Enabled', mode: enabled ? (retention?.Mode ?? null) : null, days: enabled ? days : 0 }
  }

  async upload(key: string, file: string, sha256: string): Promise<{ versionId: string | null }> {
    const size = statSync(file).size
    const created = await this.client.send(
      new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key, ContentType: 'application/octet-stream', ChecksumAlgorithm: 'SHA256', Metadata: { sha256, format: 'pg_dump-custom' } }),
    )
    const uploadId = created.UploadId
    if (!uploadId) throw new Error('CreateMultipartUpload returned no upload id')
    try {
      const parts: CompletedPart[] = []
      const whole = Bun.file(file)
      for (let start = 0, n = 1; start < size || n === 1; start += this.partBytes, n++) {
        const body = new Uint8Array(await whole.slice(start, Math.min(size, start + this.partBytes)).arrayBuffer())
        const checksum = createHash('sha256').update(body).digest('base64')
        const res = await this.client.send(new UploadPartCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumber: n, Body: body, ContentLength: body.byteLength, ChecksumSHA256: checksum }))
        if (!res.ETag) throw new Error(`UploadPart ${n} returned no ETag`)
        parts.push({ PartNumber: n, ETag: res.ETag, ChecksumSHA256: res.ChecksumSHA256 ?? checksum })
        this.heartbeat?.()
        if (size === 0) break
      }
      const done = await this.client.send(new CompleteMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts } }))
      return { versionId: done.VersionId ?? null }
    } catch (err) {
      await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId })).catch(() => undefined)
      throw err
    }
  }
}

export function s3ClientFor(config: DumpJobConfig): S3Client {
  return new S3Client({
    region: config.s3.region,
    ...(config.s3.endpoint ? { endpoint: config.s3.endpoint } : {}),
    forcePathStyle: config.s3.forcePathStyle,
    ...(config.s3.accessKeyId && config.s3.secretAccessKey ? { credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey } } : {}),
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 4,
  })
}

/** POSTs the metrics as OTLP/HTTP JSON, tried 3 times. */
export async function pushOtlpMetrics(config: DumpJobConfig, metrics: OtlpMetric[], fetchImpl: typeof fetch = fetch, sleep = (ms: number) => Bun.sleep(ms)): Promise<void> {
  if (!config.otlp) return
  const body = encodeMetricsJson({
    resource: { attributes: { 'service.name': SERVICE, 'service.version': config.version, 'deployment.environment': config.env, 'deployment.environment.name': config.env } },
    scope: { name: 'nexgile-backup/dump-job', version: config.version },
    metrics,
  })
  let last = ''
  for (const delay of [0, 1000, 4000]) {
    if (delay) await sleep(delay)
    try {
      const res = await fetchImpl(signalEndpoints(config.otlp.endpoint).metrics, { method: 'POST', headers: { 'content-type': 'application/json', ...config.otlp.headers }, body, signal: AbortSignal.timeout(10_000) })
      if (res.ok) return
      last = `HTTP ${res.status}`
      if (res.status < 500 && res.status !== 429) break
    } catch (err) {
      last = err instanceof Error ? err.message : String(err)
    }
  }
  throw new Error(`the collector did not take the metrics: ${last}`)
}

export function writeHeartbeat(file = HEARTBEAT_FILE): void {
  writeFileSync(file, String(Date.now()))
}

/** The HEALTHCHECK: 0 while the heartbeat is fresh. */
export function healthy(file = HEARTBEAT_FILE, now = Date.now()): boolean {
  try {
    return now - statSync(file).mtimeMs < HEARTBEAT_STALE_MS
  } catch {
    return false
  }
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  if (argv.includes('--health')) return healthy() ? 0 : 1
  if (argv.length) {
    console.error('usage: bun infra/dr/dump-job.ts [--health]   (settings come from the environment: docs/cloud/backups.md)')
    return 2
  }
  const { config, problems } = readDumpJobConfig(env)
  if (!config) {
    for (const p of problems) console.error(`error: ${p}`)
    return 2
  }
  const client = s3ClientFor(config)
  const beat = setInterval(() => writeHeartbeat(), 10_000)
  writeHeartbeat()
  try {
    const result = await runDumpJob(config, {
      tablesWithoutBackupRead,
      runPgDump: spawnPgDump,
      store: new S3BackupStore(client, config.bucket, PART_BYTES, () => writeHeartbeat()),
      pushMetrics: (m) => pushOtlpMetrics(config, m),
      log: (l) => console.log(l),
      now: () => new Date(),
      heartbeat: () => undefined,
    })
    return result.ok ? 0 : 1
  } finally {
    clearInterval(beat)
    client.destroy()
    rmSync(HEARTBEAT_FILE, { force: true })
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
