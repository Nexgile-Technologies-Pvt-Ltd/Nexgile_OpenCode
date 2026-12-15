#!/usr/bin/env bun
/**
 * Restores the platform database into a new database (OPS-06 step 8; docs/cloud/backups.md). Never into one that
 * exists, never into the platform's own.
 *
 *   bun infra/dr/restore-db.ts --env <env> --to <ISO time> --target <name>          point in time (staging, production)
 *   bun infra/dr/restore-db.ts --env <env> --from-dump <latest|file|key> --target <name>
 *   bun infra/dr/restore-db.ts --env <env> --cleanup [--target <name>]               drops a restored database (drill)
 *   bun infra/dr/restore-db.ts --env <env> --list                                      the backups and the PITR window
 *
 * `--env local` uses the local stack (providers/local.ts): `--from-dump latest` first writes a fresh dump of the
 * `nexgile` database to `infra/.data/dr/`; `--to` recovers from the stack's base backups (`backup-db.ts`) and WAL
 * archive. Staging and production use the D2 provider's adapter (providers/aws.ts) with the operator's own AWS
 * session: `--to` restores the instance into a new one, `nexgile-<env>-<target>`; `--from-dump` restores a dump of the
 * backup account on the server of DR_RESTORE_SERVER_URL. Then check the copy with `verify-db.ts`.
 *
 * Exit 0 when restored (or dropped), 1 when refused or failed (nothing left half-made), 2 on wrong usage. A connection URL
 * is never printed with its user or password.
 */
import { readLocalStackEnv } from './env-file.ts'
import { readOptions, reportError } from './cli.ts'
import { checkTargetName, DrError, ENVIRONMENTS, safeUrl, type DrEnvironment, type DrProvider } from './provider.ts'
import { LocalDrProvider } from './providers/local.ts'
import { AwsDrProvider, awsProviderFor } from './providers/aws.ts'

const USAGE = [
  'usage: bun infra/dr/restore-db.ts --env <local|staging|production> --to <ISO time> --target <name>',
  '       bun infra/dr/restore-db.ts --env <env> --from-dump <latest|file|key> --target <name>',
  '       bun infra/dr/restore-db.ts --env <env> --cleanup [--target <name>]   (default target: drill)',
  '       bun infra/dr/restore-db.ts --env <env> --list',
].join('\n')

export interface RestoreArgs {
  env: DrEnvironment
  target: string
  to?: Date
  fromDump?: string
  cleanup: boolean
  list?: boolean
}

export function parseArgs(argv: string[]): RestoreArgs {
  const o = readOptions(argv, { values: ['--env', '--target', '--to', '--from-dump'], flags: ['--cleanup', '--list'] })
  const { '--env': env, '--target': target, '--to': to, '--from-dump': fromDump } = o
  const cleanup = o['--cleanup'] === true
  if (!env || !(ENVIRONMENTS as readonly string[]).includes(env)) throw new DrError(`--env must be one of ${ENVIRONMENTS.join(', ')}`, 2)
  if (o['--list']) {
    if (cleanup || target || to || fromDump) throw new DrError('--list takes only --env', 2)
    return { env: env as DrEnvironment, target: '', cleanup: false, list: true }
  }
  if (cleanup) {
    if (to || fromDump) throw new DrError('--cleanup takes no --to or --from-dump', 2)
    const name = target ?? 'drill'
    checkTargetName(name)
    return { env: env as DrEnvironment, target: name, cleanup }
  }
  if (!target) throw new DrError('--target is required', 2)
  checkTargetName(target)
  if (!!to === !!fromDump) throw new DrError('give exactly one of --to and --from-dump', 2)
  let at: Date | undefined
  if (to) {
    at = new Date(to)
    if (Number.isNaN(at.getTime()) || !/^\d{4}-\d{2}-\d{2}T/.test(to)) throw new DrError(`--to ${JSON.stringify(to.slice(0, 40))} is not an ISO time such as 2026-12-01T10:00:00Z`, 2)
  }
  return { env: env as DrEnvironment, target, to: at, fromDump, cleanup }
}

export interface Deps {
  provider(env: DrEnvironment): DrProvider & Partial<Pick<LocalDrProvider | AwsDrProvider, 'dropRestored' | 'pitrWindow'>>
  print(line: string): void
  /** The wall clock (the RPO's reference); the system's by default. */
  clock?(): Date
  now(): number
}

/** The provider of an environment: the local stack's, or the D2 provider's adapter (AWS) for staging and production. */
export function providerFor(env: 'local'): LocalDrProvider
export function providerFor(env: DrEnvironment): LocalDrProvider | AwsDrProvider
export function providerFor(env: DrEnvironment): LocalDrProvider | AwsDrProvider {
  if (env !== 'local') return awsProviderFor(env)
  const stack = readLocalStackEnv()
  const objectStorage = stack.OBJECT_STORAGE_ENDPOINT && stack.OBJECT_STORAGE_ACCESS_KEY_ID && stack.OBJECT_STORAGE_SECRET_ACCESS_KEY
    ? { endpoint: stack.OBJECT_STORAGE_ENDPOINT, region: stack.OBJECT_STORAGE_REGION || 'us-east-1', accessKeyId: stack.OBJECT_STORAGE_ACCESS_KEY_ID, secretAccessKey: stack.OBJECT_STORAGE_SECRET_ACCESS_KEY }
    : undefined
  // OPS-11's snapshots of the stack's workspace volumes, with the runner image's tar (as platform-api's scheduler)
  const volumes = async () => {
    const { DockerVolumeSnapshots } = await import('../../apps/platform-api/src/modules/runners/providers/docker-snapshots.ts')
    return new DockerVolumeSnapshots({ helperImage: stack.RUNNER_IMAGE || 'nexgile/cloud-runner:dev' })
  }
  return new LocalDrProvider({ adminUrl: stack.DATABASE_URL!, objectStorage, volumes })
}

export async function main(argv: string[], deps: Deps = { provider: providerFor, print: (l) => console.log(l), now: () => performance.now() }): Promise<number> {
  try {
    const args = parseArgs(argv)
    const provider = deps.provider(args.env)
    if (args.list) {
      const window = provider.pitrWindow ? await provider.pitrWindow() : null
      if (window) deps.print(window.earliest ? `point in time: from ${window.earliest.toISOString()} to ${window.latest ? window.latest.toISOString() : 'now'} (newer times are archived when a restore asks for them)` : 'point in time: no base backup yet')
      for (const b of await provider.listBackups(args.env)) deps.print(`${b.kind.padEnd(8)} ${b.takenAt.toISOString()}  ${b.region}  ${b.id}`)
      return 0
    }
    if (args.cleanup) {
      if (!provider.dropRestored) throw new DrError(`--cleanup is not available for ${args.env} yet (OPS-06 M2)`)
      const r = await provider.dropRestored(args.target)
      deps.print(r === 'dropped' ? `dropped the restored database ${args.target}` : `${args.target} does not exist; nothing to drop`)
      return 0
    }
    const started = deps.now()
    const startedAt = deps.clock?.() ?? new Date()
    const restored: { endpoint: string; lastTransactionAt?: Date | null; backupsReachedAt?: Date | null } = args.to
      ? await provider.restoreDatabaseToTime(args.env, args.to, args.target)
      : await provider.restoreDatabaseFromDump(args.env, args.fromDump!, args.target)
    const { endpoint } = restored
    const seconds = Math.round((deps.now() - started) / 100) / 10
    const kind = args.to ? 'pitr' : 'dump'
    deps.print(`restored ${args.to ? `to ${args.to.toISOString()}` : `from ${args.fromDump === 'latest' ? 'a fresh dump' : 'the dump'}`} into ${args.target} in ${seconds} s: ${safeUrl(endpoint)}`)
    if (restored.lastTransactionAt) deps.print(`the last transaction restored committed at ${restored.lastTransactionAt.toISOString()}`)
    // How far the backups lagged when the restore started: what a loss at that moment would have lost (RPO)
    const rpo = restored.backupsReachedAt ? Math.max(0, Math.round((startedAt.getTime() - restored.backupsReachedAt.getTime()) / 1000)) : null
    if (rpo !== null) deps.print(`the backups reached ${restored.backupsReachedAt!.toISOString()} when the restore started: ${rpo} s behind (RPO)`)
    deps.print(`dr.restore.done kind=${kind} seconds=${seconds}${rpo === null ? '' : ` rpo_seconds=${rpo}`}`)
    const u = new URL(endpoint)
    deps.print(`check it: bun infra/dr/verify-db.ts --endpoint postgres://<user>:<password>@${u.host}${u.pathname}`)
    return 0
  } catch (err) {
    return reportError(err, deps.print, USAGE)
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
