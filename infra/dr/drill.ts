#!/usr/bin/env bun
/**
 * The check half of the automated database restore drill (OPS-06 step 10; docs/cloud/backups.md,
 * docs/runbooks/dr-drill-log.md). The DR drill workflow, signed in with its own `dr-drill` role (OpenTofu's ci-access),
 * runs the drill in three steps:
 *
 * 1. `bun infra/dr/restore-db.ts --env staging --to <10 minutes ago> --target drill_<yyyymmddhhmm>` restores the
 *    database into a new instance (providers/aws.ts) and prints the restore time and the RPO;
 * 2. it starts the `dr-drill` scheduled-job (this file, `/app/drill.js` of the backup image) in staging's private
 *    subnets, which alone reach the copy, with DR_VERIFY_HOST, DR_TARGET, DR_RESTORE_SECONDS and DR_RPO_SECONDS;
 * 3. `restore-db.ts --cleanup --target drill_<...>` deletes the instance, whatever happened.
 *
 * This file checks the copy with `verify-db.ts` as the read-only dump role `nexgile_backup` (its password is the
 * source's: the roles come with the copy): migrations, tables, rows, foreign keys; no smoke start, no customer content.
 * It logs `dr.restore.done` (kind, seconds, the RPO) or `dr.drill.failed`, and pushes
 * `dr_restore_seconds{kind="pitr"}` and `dr_drill_last_success_timestamp{kind="pitr"}`, or
 * `dr_drill_failures_total{kind="pitr"}`, to the collector, which the alerts of
 * `infra/observability/alerts/backups.yaml` read. A drill that never gets this far pushes nothing, and the alert on
 * an overdue drill fires.
 *
 * Settings: NEXGILE_ENV, DATABASE_BACKUP_URL, OTEL_EXPORTER_OTLP_ENDPOINT and _HEADERS (as the dump job), and the four
 * DR_* above. Exit 0 when the copy passed, 1 when it failed, 2 when a setting is wrong. A connection URL is never printed.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { AGGREGATION_TEMPORALITY_CUMULATIVE, msToNanos, parseKeyValueList, type OtlpMetric } from '@nexgile/shared/telemetry/otlp'
import { pushOtlpMetrics, SERVICE, type DumpJobConfig } from './dump-job.ts'
import { safeUrl, scrubUrls } from './provider.ts'
import { readTablesList } from './tables.ts'
import { formatCheck, verifyDatabase, type CheckResult } from './verify-db.ts'

export const DRILL_KIND = 'pitr'

/** The metric names this drill pushes (scripts/__tests__/metric-catalogue.test.ts reads them). */
export const DRILL_METRICS = {
  dr_restore_seconds: { kind: 'gauge', unit: 's', description: 'How long the last restore drill of this kind took, until the copy was available' },
  dr_drill_last_success_timestamp: { kind: 'gauge', unit: 's', description: 'When the last restore drill of this kind passed, Unix seconds' },
  dr_drill_failures_total: { kind: 'sum', unit: '1', description: 'Restore drills of this kind that failed' },
} as const

export interface DrillConfig {
  env: 'staging' | 'production'
  version: string
  /** The dump role's URL on the source; never printed. */
  backupUrl: string
  /** The copy's host, and port when not 5432. */
  verifyHost: string
  target: string
  restoreSeconds: number
  rpoSeconds: number | null
  otlp: { endpoint: string; headers: Record<string, string> } | null
  /** Where the release's migrations and tables.json are (the image's /app; the repository otherwise). */
  repoRoot?: string
  tablesFile?: string
}

const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:\d{2,5})?$/

export function readDrillConfig(env: Record<string, string | undefined>): { config: DrillConfig | null; problems: string[] } {
  const problems: string[] = []
  const e = env.NEXGILE_ENV
  if (e !== 'staging' && e !== 'production') problems.push('NEXGILE_ENV must be staging or production (the drill checks a hosted copy)')
  const url = env.DATABASE_BACKUP_URL ?? ''
  if (!/^postgres(ql)?:\/\//.test(url)) problems.push("DATABASE_BACKUP_URL must be the dump role's postgres:// URL")
  else if (decodeURIComponent(new URL(url).username) !== 'nexgile_backup') problems.push('DATABASE_BACKUP_URL must name the read-only role nexgile_backup')
  const host = (env.DR_VERIFY_HOST ?? '').toLowerCase()
  if (!HOST.test(host)) problems.push('DR_VERIFY_HOST must be the restored instance\'s host name, with :port when not 5432')
  const target = env.DR_TARGET ?? ''
  if (!/^drill[a-z0-9_]{0,57}$/.test(target)) problems.push('DR_TARGET must be the drill\'s target name (drill_<yyyymmddhhmm>)')
  const seconds = Number(env.DR_RESTORE_SECONDS)
  if (!Number.isInteger(seconds) || seconds < 0) problems.push('DR_RESTORE_SECONDS must be the restore time in whole seconds')
  const rpo = env.DR_RPO_SECONDS === undefined || env.DR_RPO_SECONDS === '' ? null : Number(env.DR_RPO_SECONDS)
  if (rpo !== null && (!Number.isInteger(rpo) || rpo < 0)) problems.push('DR_RPO_SECONDS must be whole seconds, or unset')
  let otlp: DrillConfig['otlp'] = null
  if (env.OTEL_EXPORTER_OTLP_ENDPOINT) otlp = { endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT, headers: parseKeyValueList(env.OTEL_EXPORTER_OTLP_HEADERS ?? '') }
  else problems.push('OTEL_EXPORTER_OTLP_ENDPOINT is required: the drill alerts read what the collector receives')
  if (problems.length) return { config: null, problems }
  const image = existsSync('/app/packages/db/migrations') ? '/app' : undefined
  return {
    config: { env: e as DrillConfig['env'], version: env.NEXGILE_VERSION ?? 'unknown', backupUrl: url, verifyHost: host, target, restoreSeconds: seconds, rpoSeconds: rpo, otlp, repoRoot: image, tablesFile: image ? join(image, 'tables.json') : undefined },
    problems: [],
  }
}

/** The drill's target: `drill_<yyyymmddhhmm>`, so its instance is `nexgile-<env>-drill-<yyyymmddhhmm>`. */
export function drillTarget(at: Date): string {
  return `drill_${at.toISOString().slice(0, 16).replace(/[-:T]/g, '').toLowerCase()}`
}

/** `url`'s user, password, database and options on another `host[:port]`. */
export function onHost(url: string, host: string): string {
  const u = new URL(url)
  const [name, port] = host.split(':')
  u.hostname = name!
  u.port = port ?? '5432'
  return u.toString()
}

export interface DrillDeps {
  verify(endpoint: string): Promise<{ ok: boolean; checks: CheckResult[] }>
  pushMetrics(metrics: OtlpMetric[]): Promise<void>
  log(line: string): void
  now(): Date
}

/** Checks the copy once. Never throws: a failure is logged, counted and returned. */
export async function runDrill(config: DrillConfig, deps: DrillDeps): Promise<{ ok: boolean; reason: string }> {
  const started = deps.now()
  const log = (level: 'info' | 'error', msg: string, event: string, fields: Record<string, unknown>) =>
    deps.log(JSON.stringify({ ts: deps.now().toISOString(), level, service: SERVICE, env: config.env, version: config.version, msg, event, kind: DRILL_KIND, target: config.target, ...fields }))
  let reason = ''
  try {
    const result = await deps.verify(onHost(config.backupUrl, config.verifyHost))
    for (const c of result.checks) log(c.ok ? 'info' : 'error', formatCheck(c), 'dr.drill.check', { check: c.name, ok: c.ok })
    if (!result.ok) reason = `verify-db failed: ${result.checks.filter((c) => !c.ok).map((c) => c.name).join(', ')}`
  } catch (err) {
    reason = scrubUrls(err instanceof Error ? err.message : String(err))
  }
  const now = deps.now()
  const ok = reason === ''
  const point = (value: number) => ({ attributes: { kind: DRILL_KIND }, value, timeUnixNano: msToNanos(now.getTime()) })
  const metrics: OtlpMetric[] = ok
    ? [
        { kind: 'gauge', name: 'dr_restore_seconds', description: DRILL_METRICS.dr_restore_seconds.description, unit: 's', points: [point(config.restoreSeconds)] },
        { kind: 'gauge', name: 'dr_drill_last_success_timestamp', description: DRILL_METRICS.dr_drill_last_success_timestamp.description, unit: 's', points: [point(Math.floor(now.getTime() / 1000))] },
      ]
    : [
        {
          kind: 'sum',
          name: 'dr_drill_failures_total',
          description: DRILL_METRICS.dr_drill_failures_total.description,
          unit: '1',
          temporality: AGGREGATION_TEMPORALITY_CUMULATIVE,
          monotonic: true,
          points: [{ ...point(1), startTimeUnixNano: msToNanos(started.getTime()) }],
        },
      ]
  try {
    await deps.pushMetrics(metrics)
  } catch (err) {
    log('error', `the metrics were not pushed: ${scrubUrls(err instanceof Error ? err.message : String(err))}`, 'dr.drill.metrics_failed', {})
  }
  if (ok) log('info', `the copy restored in ${config.restoreSeconds} s passed every check`, 'dr.restore.done', { seconds: config.restoreSeconds, rpo_seconds: config.rpoSeconds })
  else log('error', `drill failed: ${reason}`, 'dr.drill.failed', { stage: 'verify', reason })
  return { ok, reason }
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  if (argv.length) {
    console.error('usage: bun infra/dr/drill.ts   (settings come from the environment: docs/cloud/backups.md)')
    return 2
  }
  const { config, problems } = readDrillConfig(env)
  if (!config) {
    for (const p of problems) console.error(`error: ${p}`)
    return 2
  }
  const tables = readTablesList(config.tablesFile)
  const dumpConfig = { env: config.env, version: config.version, otlp: config.otlp } as DumpJobConfig
  const result = await runDrill(config, {
    verify: (endpoint) => verifyDatabase({ endpoint, tables, smoke: false, repoRoot: config.repoRoot }),
    pushMetrics: (m) => pushOtlpMetrics(dumpConfig, m),
    log: (l) => console.log(l),
    now: () => new Date(),
  })
  if (!result.ok) console.error(`the drill failed; the copy of ${safeUrl(config.backupUrl)} did not pass`)
  return result.ok ? 0 : 1
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
