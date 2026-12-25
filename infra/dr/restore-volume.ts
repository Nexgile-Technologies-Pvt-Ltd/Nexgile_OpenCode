#!/usr/bin/env bun
/**
 * Restores a workspace volume from a snapshot (OPS-06 step 8; docs/cloud/backups.md). Never over a volume that exists.
 *
 *   bun infra/dr/restore-volume.ts --env <env> --workspace <id> --snapshot <id|latest>
 *   bun infra/dr/restore-volume.ts --env <env> --list
 *   bun infra/dr/restore-volume.ts --env local --take <folder>       a local snapshot of a folder in infra/.data/ (drills)
 *
 * `--env local` restores OPS-11's snapshot of the workspace's own Docker volume as that volume (the local stack's
 * `DockerVolumeSnapshots`; the lost volume must be gone, a restore never overwrites one), or, for a workspace without
 * such snapshots, copies a folder snapshot of `infra/.data/dr/volumes/` to `infra/.data/dr/restored/<workspace>`.
 * Staging and production go through OPS-11's hosted `VolumeSnapshots` with the D2 provider's adapter.
 *
 * Exit 0 when restored (or listed, or taken), 1 when refused or failed, 2 on wrong usage.
 */
import { readOptions, reportError } from './cli.ts'
import { DrError, ENVIRONMENTS, type DrEnvironment, type DrProvider } from './provider.ts'
import type { LocalDrProvider } from './providers/local.ts'
import { providerFor } from './restore-db.ts'

const USAGE = [
  'usage: bun infra/dr/restore-volume.ts --env <local|staging|production> --workspace <id> --snapshot <id|latest>',
  '       bun infra/dr/restore-volume.ts --env <env> --list',
  '       bun infra/dr/restore-volume.ts --env local --take <folder in infra/.data/>',
].join('\n')

export type VolumeArgs =
  | { env: DrEnvironment; action: 'restore'; workspace: string; snapshot: string }
  | { env: DrEnvironment; action: 'list' }
  | { env: DrEnvironment; action: 'take'; folder: string }

export function parseVolumeArgs(argv: string[]): VolumeArgs {
  const o = readOptions(argv, { values: ['--env', '--workspace', '--snapshot', '--take'], flags: ['--list'] })
  const env = o['--env']
  if (!env || !(ENVIRONMENTS as readonly string[]).includes(env)) throw new DrError(`--env must be one of ${ENVIRONMENTS.join(', ')}`, 2)
  const e = env as DrEnvironment
  const actions = [o['--list'] && 'list', o['--take'] && 'take', (o['--workspace'] || o['--snapshot']) && 'restore'].filter(Boolean)
  if (actions.length !== 1) throw new DrError('give one of --workspace with --snapshot, --list or --take', 2)
  if (o['--list']) return { env: e, action: 'list' }
  if (o['--take']) {
    if (e !== 'local') throw new DrError('--take is for --env local only; staging and production take snapshots on their schedule', 2)
    return { env: e, action: 'take', folder: o['--take'] }
  }
  if (!o['--workspace'] || !o['--snapshot']) throw new DrError('--workspace and --snapshot go together', 2)
  return { env: e, action: 'restore', workspace: o['--workspace'], snapshot: o['--snapshot'] }
}

export interface VolumeDeps {
  provider(env: DrEnvironment): DrProvider & Partial<Pick<LocalDrProvider, 'snapshotFolder'>>
  print(line: string): void
  now(): number
}

export async function main(argv: string[], deps: VolumeDeps = { provider: providerFor, print: (l) => console.log(l), now: () => performance.now() }): Promise<number> {
  try {
    const args = parseVolumeArgs(argv)
    const provider = deps.provider(args.env)
    if (args.action === 'list') {
      // `snapshot` entries are database snapshots (the AWS adapter lists RDS's), never a volume's
      const volumes = (await provider.listBackups(args.env)).filter((b) => b.kind === 'volume')
      if (volumes.length === 0) deps.print('no volume snapshots')
      for (const b of volumes) deps.print([b.id, b.takenAt.toISOString(), b.region, ...(b.workspaceId ? [`workspace ${b.workspaceId}`] : []), ...(b.reason ? [b.reason] : [])].join('  '))
      return 0
    }
    if (args.action === 'take') {
      if (!provider.snapshotFolder) throw new DrError(`--take is not available for ${args.env}`)
      deps.print(`took the local volume snapshot ${provider.snapshotFolder(args.folder)}`)
      return 0
    }
    // `latest` is the workspace's own newest snapshot, which only the provider knows (OPS-11's are listed per volume)
    const started = deps.now()
    const snapshot = await provider.restoreVolume(args.snapshot, args.workspace)
    const seconds = Math.round((deps.now() - started) / 100) / 10
    deps.print(`restored the volume snapshot ${snapshot} for workspace ${args.workspace} in ${seconds} s`)
    deps.print(`dr.restore.done kind=volume seconds=${seconds}`)
    return 0
  } catch (err) {
    return reportError(err, deps.print, USAGE)
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
