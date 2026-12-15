#!/usr/bin/env bun
/**
 * Deletes what restore drills left behind (OPS-06 step 4; docs/cloud/backups.md): every database instance and manual
 * snapshot tagged `nexgile:drill` = `true` that is older than `--max-age-hours` (default 24). Staging's drill workflow
 * runs it after each drill; in the DR account the hourly `dr-cleanup` workflow runs it with OpenTofu's `envs/dr` role
 * `nexgile-dr-drill-cleanup`, which may delete only resources with that tag. An operator can run it with `--dry-run` to
 * see what it would delete. Nothing without the tag is ever touched, so an incident restore (tagged
 * `nexgile:dr-restore` only) stays until a person deletes it.
 *
 *   bun infra/dr/cleanup-drill.ts [--dry-run] [--max-age-hours <n>]      (DR_REGION, default us-west-2)
 *
 * Logs one JSON line per deletion (`dr.cleanup.deleted`) and a summary (`dr.cleanup.done`). Exit 0 when everything
 * old enough was deleted (or listed), 1 when a delete failed, 2 on wrong usage.
 */
import { readOptions } from './cli.ts'
import { SERVICE } from './dump-job.ts'
import { DrError, scrubUrls } from './provider.ts'
import { awsClients, DRILL_TAG, type AwsApi } from './providers/aws.ts'

export interface CleanupOptions {
  dryRun: boolean
  maxAgeHours: number
}

export interface Leftover {
  kind: 'instance' | 'snapshot'
  id: string
  createdAt: Date
}

export function parseCleanupArgs(argv: string[]): CleanupOptions {
  const o = readOptions(argv, { values: ['--max-age-hours'], flags: ['--dry-run'] })
  const hours = Number(o['--max-age-hours'] ?? '24')
  if (!Number.isInteger(hours) || hours < 1 || hours > 24 * 30) throw new DrError('--max-age-hours must be a whole number from 1 to 720', 2)
  return { dryRun: o['--dry-run'] === true, maxAgeHours: hours }
}

const isDrill = (tags: Array<{ Key?: string; Value?: string }> | undefined) => (tags ?? []).some((t) => t.Key === DRILL_TAG && t.Value === 'true')
const cmd = (name: string, input: unknown) => ({ input, constructor: { name } })

/** The drill instances and manual snapshots older than the limit. */
export async function findLeftovers(rds: AwsApi, now: Date, maxAgeHours: number): Promise<Leftover[]> {
  const cutoff = now.getTime() - maxAgeHours * 3600_000
  const out: Leftover[] = []
  let marker: string | undefined
  do {
    const page = await rds.send(cmd('DescribeDBInstancesCommand', { Marker: marker }))
    for (const i of page.DBInstances ?? []) {
      if (!isDrill(i.TagList) || i.DBInstanceStatus === 'deleting' || !i.InstanceCreateTime) continue
      const at = new Date(i.InstanceCreateTime)
      if (at.getTime() < cutoff) out.push({ kind: 'instance', id: i.DBInstanceIdentifier, createdAt: at })
    }
    marker = page.Marker
  } while (marker)
  marker = undefined
  do {
    const page = await rds.send(cmd('DescribeDBSnapshotsCommand', { SnapshotType: 'manual', Marker: marker }))
    for (const s of page.DBSnapshots ?? []) {
      if (!isDrill(s.TagList) || s.Status === 'deleting' || !s.SnapshotCreateTime) continue
      const at = new Date(s.SnapshotCreateTime)
      if (at.getTime() < cutoff) out.push({ kind: 'snapshot', id: s.DBSnapshotIdentifier, createdAt: at })
    }
    marker = page.Marker
  } while (marker)
  return out
}

export async function runCleanup(options: CleanupOptions, deps: { rds: AwsApi; log(line: string): void; now(): Date; env: string; version: string }): Promise<{ deleted: Leftover[]; failed: Leftover[] }> {
  const line = (level: 'info' | 'error', msg: string, event: string, fields: Record<string, unknown>) =>
    deps.log(JSON.stringify({ ts: deps.now().toISOString(), level, service: SERVICE, env: deps.env, version: deps.version, msg, event, ...fields }))
  const leftovers = await findLeftovers(deps.rds, deps.now(), options.maxAgeHours)
  const deleted: Leftover[] = []
  const failed: Leftover[] = []
  for (const l of leftovers) {
    const age = Math.round((deps.now().getTime() - l.createdAt.getTime()) / 3600_000)
    if (options.dryRun) {
      line('info', `would delete the drill ${l.kind} ${l.id} (${age} h old)`, 'dr.cleanup.would_delete', { kind: l.kind, id: l.id, age_hours: age })
      continue
    }
    try {
      if (l.kind === 'instance') await deps.rds.send(cmd('DeleteDBInstanceCommand', { DBInstanceIdentifier: l.id, SkipFinalSnapshot: true, DeleteAutomatedBackups: true }))
      else await deps.rds.send(cmd('DeleteDBSnapshotCommand', { DBSnapshotIdentifier: l.id }))
      deleted.push(l)
      line('info', `deleted the drill ${l.kind} ${l.id} (${age} h old)`, 'dr.cleanup.deleted', { kind: l.kind, id: l.id, age_hours: age })
    } catch (err) {
      failed.push(l)
      line('error', `the drill ${l.kind} ${l.id} was not deleted: ${scrubUrls(err instanceof Error ? err.message : String(err))}`, 'dr.cleanup.failed', { kind: l.kind, id: l.id })
    }
  }
  line(failed.length ? 'error' : 'info', `${options.dryRun ? `${leftovers.length} to delete` : `${deleted.length} deleted, ${failed.length} failed`}`, 'dr.cleanup.done', { deleted: deleted.length, failed: failed.length, dry_run: options.dryRun })
  return { deleted, failed }
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  let options: CleanupOptions
  try {
    options = parseCleanupArgs(argv)
  } catch (err) {
    console.error(`error: ${(err as Error).message}`)
    console.error('usage: bun infra/dr/cleanup-drill.ts [--dry-run] [--max-age-hours <n>]')
    return 2
  }
  const region = env.DR_REGION || 'us-west-2'
  const clients = awsClients(region, region)
  const r = await runCleanup(options, { rds: clients.rds, log: (l) => console.log(l), now: () => new Date(), env: env.NEXGILE_ENV || 'dr', version: env.NEXGILE_VERSION ?? 'unknown' })
  return r.failed.length ? 1 : 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
