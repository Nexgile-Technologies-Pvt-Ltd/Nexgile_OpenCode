/**
 * The versions of the Runtime from which an upgrade is tested (SHP-2, #1438): those of packages/agent-runtime/upgrades.json, each as an image.
 * One that was published is taken from the registry by its digest. Before the first release they are commits of main, and their image is
 * built here from what lay in the repository then.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Version } from '../load/agents/installation.ts'

const ROOT = resolve(import.meta.dir, '../..')
const MIGRATIONS = 'packages/agent-runtime/migrations'

export interface OlderVersion {
  name: string
  /** The whole number of the commit, or the tag: a server gives out nothing for a part of a number. */
  ref: string
  /** The number of its newest migration. */
  migration: number
  /** Whether one can step back to it, onto the tables of a newer version. */
  back: boolean
  /** Whether it can work beside a newer version while there is work of every kind (./every-kind). */
  everyKind?: boolean
  /** Whether it can show, after a step back, what a newer version wrote into the record (#1533). Versions from before 26 December 2026 cannot. */
  readsNewer?: boolean
  /** Whether a test report of a team has to say how one agent alone does it. Versions from before 28 December 2026 refuse such a report. */
  comparesTeams?: boolean
  /** Whether it knows every part that an area of the Monday has (../load/agents/monday.ts). */
  everyPart?: boolean
  /** The published image, by its digest. */
  image?: string
}

export const olderVersions = (): OlderVersion[] => (JSON.parse(readFileSync(join(ROOT, 'packages/agent-runtime/upgrades.json'), 'utf8')) as { from: OlderVersion[] }).from

function run(command: string, args: string[], options: { input?: Uint8Array } = {}): Uint8Array {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd: ROOT, maxBuffer: 1 << 30, ...options })
  if (status !== 0) throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed: ${error?.message ?? new TextDecoder().decode(stderr).slice(-2_000)}`)
  return stdout
}

const has = (command: string, args: string[]): boolean => spawnSync(command, args, { cwd: ROOT }).status === 0

/** Its image on this machine, and a folder with its migrations. The first time, a build takes some minutes. */
export function imageOf({ ref, image, comparesTeams }: Pick<OlderVersion, 'ref' | 'image' | 'comparesTeams'>): Version {
  const tag = image ?? `nexgile/agent-runtime:from-${ref.slice(0, 12)}`
  if (!has('docker', ['image', 'inspect', tag])) {
    if (image) run('docker', ['pull', '--quiet', image])
    else {
      // a checkout of CI has the newest commit only
      if (!has('git', ['cat-file', '-e', `${ref}^{commit}`])) run('git', ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', ref])
      const authority = process.env.RUNNER_BUILD_CA_FILE
      run('docker', ['build', '--quiet', '--file', 'infra/Dockerfile.agent-runtime', '--build-arg', `GIT_SHA=${ref}`, ...(authority ? ['--secret', `id=extra_ca,src=${authority}`] : []), '--tag', tag, '-'], { input: run('git', ['archive', ref]) })
    }
  }
  const folder = mkdtempSync(join(tmpdir(), 'agents-version-'))
  run('tar', ['-x', '-C', folder], { input: run('docker', ['run', '--rm', '--entrypoint', 'tar', tag, '-c', '-C', `/app/${MIGRATIONS}`, '.']) })
  if (readdirSync(folder).length === 0) throw new Error(`${tag} has no migrations`)
  return { image: tag, migrations: folder, ...(!comparesTeams && { knowsNoTeams: true }) }
}
