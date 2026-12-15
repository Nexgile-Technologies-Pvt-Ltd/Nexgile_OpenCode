/**
 * OPS-06 (#496): infra/dr/dump-job.ts with a fake pg_dump (a shell script), a fake store and a fake collector.
 * The issue's own case: a pg_dump that exits 1 half-way uploads nothing and pushes no last_success_timestamp.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OtlpMetric } from '@nexgile/shared/telemetry/otlp'
import { checkLogLine, findLeaks } from '@nexgile/shared/telemetry/log-schema'
import {
  dumpKey,
  healthy,
  main,
  pgEnvironment,
  pushOtlpMetrics,
  readDumpJobConfig,
  runDumpJob,
  S3BackupStore,
  spawnPgDump,
  type DumpJobConfig,
  type DumpJobDeps,
} from '../dump-job.ts'

const PASSWORD = 'Sw0rdfish-not-real-9'
const URL_WITH_PASSWORD = `postgres://nexgile_backup:${PASSWORD}@db.internal:5432/nexgile?sslmode=require`
const dirs: string[] = []
const scratch = () => {
  const d = mkdtempSync(join(tmpdir(), 'dump-job-'))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** A fake pg_dump: records its arguments and connection variables, then runs `body` with $OUT the --file path. */
function fakePgDump(dir: string, body: string): string {
  const path = join(dir, 'pg_dump')
  writeFileSync(
    path,
    `#!/bin/sh
OUT=""
for a in "$@"; do case "$a" in --file=*) OUT="\${a#--file=}";; esac; done
printf '%s\\n' "$@" > "${dir}/argv"
printf 'PGHOST=%s PGUSER=%s PGDATABASE=%s PGSSLMODE=%s PGPASSWORD_SET=%s\\n' "$PGHOST" "$PGUSER" "$PGDATABASE" "$PGSSLMODE" "\${PGPASSWORD:+yes}" > "${dir}/env"
${body}
`,
  )
  chmodSync(path, 0o755)
  return path
}

function config(dir: string, over: Partial<DumpJobConfig> = {}): DumpJobConfig {
  return {
    env: 'staging',
    version: 'abc123',
    databaseUrl: URL_WITH_PASSWORD,
    bucket: 'nexgile-staging-backups',
    s3: { endpoint: null, region: 'us-east-2', forcePathStyle: false, accessKeyId: null, secretAccessKey: null },
    otlp: { endpoint: 'http://collector:4318', headers: {} },
    workDir: dir,
    pgDump: 'pg_dump',
    timeoutMs: 60_000,
    ...over,
  }
}

function deps(over: Partial<DumpJobDeps> = {}) {
  const uploads: Array<{ key: string; bytes: number; sha256: string }> = []
  const pushed: OtlpMetric[][] = []
  const lines: string[] = []
  let t = Date.parse('2026-12-10T02:00:00.000Z')
  const d: DumpJobDeps = {
    tablesWithoutBackupRead: async () => [],
    runPgDump: spawnPgDump,
    store: {
      upload: async (key, file, sha256) => {
        uploads.push({ key, bytes: readFileSync(file).byteLength, sha256 })
        return { versionId: 'v1' }
      },
    },
    pushMetrics: async (m) => {
      pushed.push(m)
    },
    log: (l) => lines.push(l),
    now: () => new Date((t += 1500)),
    ...over,
  }
  return { d, uploads, pushed, lines }
}

const names = (pushed: OtlpMetric[][]) => pushed.flat().map((m) => m.name).sort()

// The fake pg_dump is a shell script, so these run where the job does (Linux, the backup image) and on macOS, not Windows
describe.skipIf(process.platform === 'win32')('runDumpJob', () => {
  test('a pg_dump that exits 1 half-way: nothing uploaded, no last_success_timestamp, one failure counted, no file left', async () => {
    const dir = scratch()
    const pgDump = fakePgDump(dir, `printf 'PGDMP' > "$OUT"; head -c 100000 /dev/zero >> "$OUT"; echo "pg_dump: error: query failed: server closed the connection unexpectedly" >&2; exit 1`)
    const { d, uploads, pushed, lines } = deps()
    const result = await runDumpJob(config(dir, { pgDump }), d)
    expect(result).toMatchObject({ ok: false, stage: 'dump', key: null })
    expect(uploads).toEqual([])
    expect(names(pushed)).toEqual(['backup_failures_total'])
    expect(pushed.flat()[0]).toMatchObject({ kind: 'sum', points: [{ attributes: { kind: 'dump' }, value: 1 }] })
    expect(readdirSync(dir).filter((f) => f.includes('.dump'))).toEqual([])
    const failed = JSON.parse(lines.at(-1)!)
    expect(failed).toMatchObject({ level: 'error', event: 'backup.dump.failed', stage: 'dump', reason: 'pg_dump_failed', kind: 'dump' })
    expect(failed.error).toContain('pg_dump exited 1: pg_dump: error: query failed')
  })

  test('a good dump is uploaded under its dated key with its SHA-256, then the success and size are pushed', async () => {
    const dir = scratch()
    const pgDump = fakePgDump(dir, `printf 'PGDMP' > "$OUT"; head -c 70000 /dev/zero >> "$OUT"; exit 0`)
    const { d, uploads, pushed, lines } = deps()
    const result = await runDumpJob(config(dir, { pgDump }), d)
    expect(result).toMatchObject({ ok: true, stage: null, bytes: 70005 })
    expect(uploads).toHaveLength(1)
    expect(uploads[0]!.key).toMatch(/^dumps\/2026\/12\/10\/nexgile-20261210T0200\d\dZ\.dump$/)
    expect(uploads[0]!.bytes).toBe(70005)
    expect(uploads[0]!.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(names(pushed)).toEqual(['backup_last_success_timestamp', 'backup_size_bytes'])
    const size = pushed.flat().find((m) => m.name === 'backup_size_bytes')!
    expect(size).toMatchObject({ kind: 'gauge', unit: 'By', points: [{ attributes: { kind: 'dump' }, value: 70005 }] })
    const done = JSON.parse(lines.at(-1)!)
    expect(done).toMatchObject({ event: 'backup.dump.done', kind: 'dump', bytes: 70005, version_id: 'v1', sha256: uploads[0]!.sha256 })
    expect(readdirSync(dir).filter((f) => f.includes('.dump'))).toEqual([])
  })

  test('after a stored dump, whether the bucket still protects it is pushed: 1 for versions under 35-day compliance lock, 0 and an error line otherwise', async () => {
    const dir = scratch()
    const pgDump = fakePgDump(dir, `printf 'PGDMP' > "$OUT"; head -c 100 /dev/zero >> "$OUT"; exit 0`)
    for (const [settings, expected] of [
      [{ versioning: true, mode: 'COMPLIANCE', days: 35 }, 1],
      [{ versioning: true, mode: 'GOVERNANCE', days: 35 }, 0],
      [{ versioning: true, mode: 'COMPLIANCE', days: 7 }, 0],
      [{ versioning: false, mode: null, days: 0 }, 0],
    ] as const) {
      const { d, pushed, lines } = deps({ store: { upload: async () => ({ versionId: 'v1' }), protection: async () => ({ ...settings }) } })
      expect((await runDumpJob(config(dir, { pgDump, env: 'production' }), d)).ok).toBe(true)
      expect(pushed.flat().find((m) => m.name === 'backup_bucket_protected')).toMatchObject({ kind: 'gauge', points: [{ attributes: { kind: 'dump' }, value: expected }] })
      expect(lines.some((l) => JSON.parse(l).event === 'backup.bucket.unprotected')).toBe(expected === 0)
    }
  })

  test('settings the job may not read push no protection gauge, and the dump still counts as stored', async () => {
    const dir = scratch()
    const pgDump = fakePgDump(dir, `printf 'PGDMP' > "$OUT"; exit 0`)
    const { d, pushed, lines } = deps({ store: { upload: async () => ({ versionId: 'v1' }), protection: async () => { throw Object.assign(new Error('Access Denied'), { name: 'AccessDenied' }) } } })
    expect((await runDumpJob(config(dir, { pgDump }), d)).ok).toBe(true)
    expect(names(pushed)).toEqual(['backup_last_success_timestamp', 'backup_size_bytes'])
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ level: 'error', event: 'backup.bucket.unreadable' })
  })

  test('pg_dump gets the connection as PG* variables: the password is never an argument, and the flags are the issue\'s', async () => {
    const dir = scratch()
    const pgDump = fakePgDump(dir, `printf 'PGDMP' > "$OUT"; exit 0`)
    await runDumpJob(config(dir, { pgDump }), deps().d)
    const argv = readFileSync(join(dir, 'argv'), 'utf8')
    expect(argv).not.toContain(PASSWORD)
    expect(argv).not.toContain('postgres://')
    expect(argv.split('\n')).toEqual(expect.arrayContaining(['--format=custom', '--enable-row-security', '--no-password']))
    expect(readFileSync(join(dir, 'env'), 'utf8').trim()).toBe('PGHOST=db.internal PGUSER=nexgile_backup PGDATABASE=nexgile PGSSLMODE=require PGPASSWORD_SET=yes')
  })

  test('output that is not a custom-format archive is refused, even with exit 0', async () => {
    const dir = scratch()
    const pgDump = fakePgDump(dir, `echo 'CREATE TABLE x();' > "$OUT"; exit 0`)
    const { d, uploads, pushed, lines } = deps()
    const result = await runDumpJob(config(dir, { pgDump }), d)
    expect(result).toMatchObject({ ok: false, stage: 'dump' })
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ reason: 'not_custom_format' })
    expect(uploads).toEqual([])
    expect(names(pushed)).toEqual(['backup_failures_total'])
  })

  test('a table without backup_read stops the job before pg_dump runs', async () => {
    const dir = scratch()
    const pgDump = fakePgDump(dir, `printf 'PGDMP' > "$OUT"; exit 0`)
    const { d, uploads, lines } = deps({ tablesWithoutBackupRead: async () => ['notes', 'widgets'] })
    const result = await runDumpJob(config(dir, { pgDump }), d)
    expect(result).toMatchObject({ ok: false, stage: 'check' })
    expect(existsSync(join(dir, 'argv'))).toBe(false)
    expect(uploads).toEqual([])
    expect(JSON.parse(lines.at(-1)!).error).toContain('notes, widgets')
  })

  test('a failed upload is a failure: no success pushed, nothing left on disk, no password in any line', async () => {
    const dir = scratch()
    const pgDump = fakePgDump(dir, `printf 'PGDMP' > "$OUT"; exit 0`)
    const { d, pushed, lines } = deps({
      store: {
        upload: async () => {
          throw Object.assign(new Error(`AccessDenied writing via ${URL_WITH_PASSWORD}`), { name: 'AccessDenied' })
        },
      },
    })
    const result = await runDumpJob(config(dir, { pgDump }), d)
    expect(result).toMatchObject({ ok: false, stage: 'upload' })
    expect(names(pushed)).toEqual(['backup_failures_total'])
    expect(readdirSync(dir).filter((f) => f.includes('.dump'))).toEqual([])
    for (const l of lines) expect(l).not.toContain(PASSWORD)
  })

  test('pg_dump stderr holding the password or a URL with it is scrubbed; a stuck pg_dump is stopped at the timeout', async () => {
    const dir = scratch()
    const pgDump = fakePgDump(dir, `echo "connection to ${URL_WITH_PASSWORD} failed; password ${PASSWORD} rejected" >&2; exit 2`)
    const { d, lines } = deps()
    await runDumpJob(config(dir, { pgDump }), d)
    expect(lines.join('\n')).not.toContain(PASSWORD)
    const slow = fakePgDump(scratch(), 'sleep 5; exit 0')
    const t = deps()
    const result = await runDumpJob(config(scratch(), { pgDump: slow, timeoutMs: 200 }), t.d)
    expect(result).toMatchObject({ ok: false, stage: 'dump' })
    expect(JSON.parse(t.lines.at(-1)!)).toMatchObject({ reason: 'timeout' })
  })

  test('every line follows OPS-04 (service nexgile-backup) and holds nothing the leak rules catch', async () => {
    const dir = scratch()
    const all: string[] = []
    for (const body of [`printf 'PGDMP' > "$OUT"; exit 0`, 'exit 1']) {
      const { d, lines } = deps()
      await runDumpJob(config(dir, { pgDump: fakePgDump(dir, body) }), d)
      all.push(...lines)
    }
    expect(all.length).toBeGreaterThanOrEqual(2)
    for (const l of all) {
      expect(checkLogLine(l, { service: 'nexgile-backup' })).toEqual([])
      expect(findLeaks(l)).toEqual([])
    }
  })

  test('a collector that is down does not change the outcome; the miss is logged', async () => {
    const dir = scratch()
    const { d, lines } = deps({
      pushMetrics: async () => {
        throw new Error('the collector did not take the metrics: HTTP 503')
      },
    })
    const result = await runDumpJob(config(dir, { pgDump: fakePgDump(dir, `printf 'PGDMP' > "$OUT"; exit 0`) }), d)
    expect(result.ok).toBe(true)
    expect(lines.map((l) => JSON.parse(l).event)).toEqual(['backup.dump.done', 'backup.metrics.failed'])
  })
})

describe('S3BackupStore', () => {
  type Sent = { name: string; input: Record<string, unknown> }
  const client = (failPart?: number) => {
    const sent: Sent[] = []
    return {
      sent,
      send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
        sent.push({ name: cmd.constructor.name, input: cmd.input })
        if (cmd.constructor.name === 'CreateMultipartUploadCommand') return { UploadId: 'u1' }
        if (cmd.constructor.name === 'UploadPartCommand') {
          if (cmd.input.PartNumber === failPart) throw new Error('connection reset')
          return { ETag: `"e${cmd.input.PartNumber}"` }
        }
        if (cmd.constructor.name === 'CompleteMultipartUploadCommand') return { VersionId: 'ver-9' }
        return {}
      },
    }
  }

  test('uploads in parts, each with its SHA-256, and records the whole file\'s SHA-256 in the metadata', async () => {
    const dir = scratch()
    const file = join(dir, 'x.dump')
    writeFileSync(file, Buffer.alloc(25, 7))
    const c = client()
    const store = new S3BackupStore(c as never, 'bkt', 10)
    expect(await store.upload('dumps/k.dump', file, 'f'.repeat(64))).toEqual({ versionId: 'ver-9' })
    expect(c.sent.map((s) => s.name)).toEqual(['CreateMultipartUploadCommand', 'UploadPartCommand', 'UploadPartCommand', 'UploadPartCommand', 'CompleteMultipartUploadCommand'])
    expect(c.sent[0]!.input).toMatchObject({ Bucket: 'bkt', Key: 'dumps/k.dump', ChecksumAlgorithm: 'SHA256', Metadata: { sha256: 'f'.repeat(64) } })
    expect(c.sent.slice(1, 4).map((s) => (s.input.Body as Uint8Array).byteLength)).toEqual([10, 10, 5])
    for (const s of c.sent.slice(1, 4)) expect(String(s.input.ChecksumSHA256)).toMatch(/^[A-Za-z0-9+/]{43}=$/)
    expect((c.sent[4]!.input.MultipartUpload as { Parts: unknown[] }).Parts).toHaveLength(3)
  })

  test('a part that fails aborts the upload, so no partial object is ever completed', async () => {
    const dir = scratch()
    const file = join(dir, 'x.dump')
    writeFileSync(file, Buffer.alloc(25, 7))
    const c = client(2)
    await expect(new S3BackupStore(c as never, 'bkt', 10).upload('dumps/k.dump', file, 'f'.repeat(64))).rejects.toThrow('connection reset')
    expect(c.sent.map((s) => s.name)).toEqual(['CreateMultipartUploadCommand', 'UploadPartCommand', 'UploadPartCommand', 'AbortMultipartUploadCommand'])
  })
})

describe('S3BackupStore.protection', () => {
  test("reads the bucket's versioning and default Object Lock", async () => {
    const answers: Record<string, unknown> = {
      GetBucketVersioningCommand: { Status: 'Enabled' },
      GetObjectLockConfigurationCommand: { ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled', Rule: { DefaultRetention: { Mode: 'COMPLIANCE', Days: 35 } } } },
    }
    const client = { send: async (cmd: { constructor: { name: string } }) => answers[cmd.constructor.name] }
    expect(await new S3BackupStore(client as never, 'b').protection()).toEqual({ versioning: true, mode: 'COMPLIANCE', days: 35 })
    answers.GetObjectLockConfigurationCommand = { ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled', Rule: { DefaultRetention: { Mode: 'COMPLIANCE', Years: 1 } } } }
    expect((await new S3BackupStore(client as never, 'b').protection()).days).toBe(365)
    answers.GetObjectLockConfigurationCommand = { ObjectLockConfiguration: {} }
    answers.GetBucketVersioningCommand = { Status: 'Suspended' }
    expect(await new S3BackupStore(client as never, 'b').protection()).toEqual({ versioning: false, mode: null, days: 0 })
  })
})

describe('settings and helpers', () => {
  const good = {
    NEXGILE_ENV: 'staging',
    DATABASE_BACKUP_URL: URL_WITH_PASSWORD,
    BACKUP_BUCKET: 'nexgile-staging-backups',
    OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318',
  }

  test('a good environment reads; the provider\'s own credentials are the default', () => {
    const { config, problems } = readDumpJobConfig(good)
    expect(problems).toEqual([])
    expect(config).toMatchObject({ env: 'staging', bucket: 'nexgile-staging-backups', s3: { endpoint: null, accessKeyId: null, forcePathStyle: false }, timeoutMs: 120 * 60_000 })
  })

  test('each problem names its variable, and none prints the password', () => {
    const { config, problems } = readDumpJobConfig({
      NEXGILE_ENV: 'prod',
      DATABASE_BACKUP_URL: URL_WITH_PASSWORD.replace('?sslmode=require', ''),
      BACKUP_BUCKET: 'Bad_Bucket',
      BACKUP_S3_ACCESS_KEY_ID: 'AKIA',
      BACKUP_S3_ENDPOINT: 'http://u:p@s3',
      BACKUP_DUMP_TIMEOUT_MINUTES: '0',
    })
    expect(config).toBeNull()
    expect(problems.join('\n')).not.toContain(PASSWORD)
    for (const v of ['NEXGILE_ENV', 'BACKUP_BUCKET', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_ENDPOINT', 'BACKUP_DUMP_TIMEOUT_MINUTES']) expect(problems.join('\n')).toContain(v)
    const staging = readDumpJobConfig({ ...good, DATABASE_BACKUP_URL: URL_WITH_PASSWORD.replace('?sslmode=require', ''), OTEL_EXPORTER_OTLP_ENDPOINT: '' })
    expect(staging.problems).toEqual(['DATABASE_BACKUP_URL must carry sslmode=require or sslmode=verify-full in staging and production', 'OTEL_EXPORTER_OTLP_ENDPOINT is required in staging and production: the backup alerts read the metrics it receives'])
    expect(readDumpJobConfig({ ...good, NEXGILE_ENV: 'development', DATABASE_BACKUP_URL: 'postgres://nexgile_backup:x@127.0.0.1:5442/nexgile', OTEL_EXPORTER_OTLP_ENDPOINT: '' }).problems).toEqual([])
  })

  test('pgEnvironment decodes the URL; dumpKey is dated and sortable', () => {
    expect(pgEnvironment('postgres://nexgile_backup:p%40ss@[::1]:5442/nexgile?sslmode=verify-full&sslrootcert=/etc/ca.pem')).toEqual({
      PGHOST: '::1',
      PGPORT: '5442',
      PGUSER: 'nexgile_backup',
      PGPASSWORD: 'p@ss',
      PGDATABASE: 'nexgile',
      PGAPPNAME: 'nexgile-backup',
      PGCONNECT_TIMEOUT: '30',
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: '/etc/ca.pem',
    })
    expect(dumpKey('nexgile', new Date('2026-01-02T03:04:05.678Z'))).toBe('dumps/2026/01/02/nexgile-20260102T030405Z.dump')
  })

  test('the metrics go to <endpoint>/v1/metrics as OTLP JSON with service.name nexgile-backup; 5xx is tried 3 times', async () => {
    const calls: Array<{ url: string; body: string }> = []
    let status = 503
    const fetchImpl = (async (url: string, init: { body: string }) => {
      calls.push({ url, body: init.body })
      return new Response('', { status })
    }) as unknown as typeof fetch
    const cfg = readDumpJobConfig(good).config!
    await expect(pushOtlpMetrics(cfg, [], fetchImpl, async () => undefined)).rejects.toThrow('HTTP 503')
    expect(calls).toHaveLength(3)
    expect(calls[0]!.url).toBe('http://collector:4318/v1/metrics')
    expect(JSON.parse(calls[0]!.body).resourceMetrics[0].resource.attributes).toContainEqual({ key: 'service.name', value: { stringValue: 'nexgile-backup' } })
    status = 200
    calls.length = 0
    await pushOtlpMetrics(cfg, [], fetchImpl, async () => undefined)
    expect(calls).toHaveLength(1)
  })

  test('the health check follows the heartbeat; wrong usage and wrong settings exit 2', async () => {
    const dir = scratch()
    const beat = join(dir, 'alive')
    expect(healthy(beat)).toBe(false)
    writeFileSync(beat, '1')
    expect(healthy(beat)).toBe(true)
    const old = new Date(Date.now() - 120_000)
    utimesSync(beat, old, old)
    expect(healthy(beat)).toBe(false)
    const errors: string[] = []
    const original = console.error
    console.error = (l: string) => errors.push(l)
    try {
      expect(await main(['--bogus'], {})).toBe(2)
      expect(await main([], { NEXGILE_ENV: 'staging' })).toBe(2)
    } finally {
      console.error = original
    }
    expect(errors.join('\n')).toContain('DATABASE_BACKUP_URL')
  })
})
