#!/usr/bin/env bun
/**
 * Takes a base backup of the local stack's PostgreSQL for point-in-time recovery (OPS-06 step 3; docs/cloud/backups.md),
 * and prunes the base backups and WAL archive to the retention.
 *
 *   bun infra/dr/backup-db.ts --env local [--keep-days <days>]       default 14, as pitr_retention_days in the cloud
 *   bun infra/dr/backup-db.ts --env local --prune-only [--keep-days <days>]
 *
 * The stack archives its WAL continuously (infra/compose.yaml); a base backup is where a restore to a time starts, so a
 * time is restorable from the end of the oldest kept base backup on. In staging and production the provider takes base
 * backups itself (RDS automated backups, OPS-02's `postgres` module), so this command is for `--env local` only.
 *
 * Exit 0 when taken (or pruned), 1 when it failed (a failed base backup leaves nothing), 2 on wrong usage.
 */
import { readOptions, reportError } from './cli.ts'
import { DrError, ENVIRONMENTS } from './provider.ts'
import { LocalDrProvider } from './providers/local.ts'
import { providerFor } from './restore-db.ts'

const USAGE = 'usage: bun infra/dr/backup-db.ts --env local [--keep-days <days>] [--prune-only]'

export interface BackupArgs {
  keepDays: number
  pruneOnly: boolean
}

export function parseBackupArgs(argv: string[]): BackupArgs {
  const o = readOptions(argv, { values: ['--env', '--keep-days'], flags: ['--prune-only'] })
  const env = o['--env']
  if (!env || !(ENVIRONMENTS as readonly string[]).includes(env)) throw new DrError(`--env must be one of ${ENVIRONMENTS.join(', ')}`, 2)
  if (env !== 'local') throw new DrError(`the ${env} database's base backups are the provider's own (automated backups); this command is for --env local`, 2)
  const keepDays = o['--keep-days'] === undefined ? 14 : Number(o['--keep-days'])
  if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > 35) throw new DrError('--keep-days must be a whole number from 1 to 35', 2)
  return { keepDays, pruneOnly: o['--prune-only'] === true }
}

export interface BackupDeps {
  provider(): Pick<LocalDrProvider, 'pitr'>
  print(line: string): void
  now(): number
}

export async function main(argv: string[], deps: BackupDeps = { provider: () => providerFor('local'), print: (l) => console.log(l), now: () => performance.now() }): Promise<number> {
  try {
    const args = parseBackupArgs(argv)
    const { pitr } = deps.provider()
    if (!args.pruneOnly) {
      const started = deps.now()
      const base = await pitr.takeBaseBackup()
      const seconds = Math.round((deps.now() - started) / 100) / 10
      deps.print(`took base backup ${base.id} in ${seconds} s; times from ${base.finishedAt.toISOString()} on are restorable with restore-db.ts --to`)
      deps.print(`backup.base.done id=${base.id} seconds=${seconds}`)
    }
    const pruned = await pitr.prune(args.keepDays)
    deps.print(pruned.removedBases.length > 0 ? `removed ${pruned.removedBases.length} base backup(s) older than ${args.keepDays} days: ${pruned.removedBases.join(', ')}` : `no base backup older than ${args.keepDays} days to remove`)
    if (pruned.walFrom) deps.print(`the WAL archive keeps ${pruned.walFrom} and later`)
    return 0
  } catch (err) {
    return reportError(err, deps.print, USAGE)
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
