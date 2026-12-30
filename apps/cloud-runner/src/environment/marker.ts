/**
 * What a build writes on its disk last (MCH-3): which build it is, which commits it holds, and the variables and folders that
 * its description gives to every command. A workspace whose disk began as a copy of a build reads it at each start.
 *
 * - The platform names the build that a new disk came from (`NEXGILE_RUNNER_VOLUME_FROM`), and only a disk whose marker
 *   names the same one is taken over (`takeOver`, called by volume.ts while it holds the lease). Everything that belongs
 *   to the machine of the build goes first: its configuration, its identity, what is not the tools' in the home folder.
 *   A disk without the marker was not finished: everything on it goes, and the workspace begins empty.
 * - `clearForCopy` takes the same things away when the machine of a build stops, so that the copy does not hold them at all.
 *   A machine that is killed before cannot do it: then the first start does.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { THREAD_COPY_ENVIRONMENT_FILE } from '@nexgile/platform-client/internal'
import { TOOL_FOLDERS } from '../tool-folders.ts'
import { writeAtomic } from '../volume.ts'

export const ENVIRONMENT_MARKER = THREAD_COPY_ENVIRONMENT_FILE
const FORMAT = 1

export interface EnvironmentMarker {
  formatVersion: typeof FORMAT
  buildId: string
  number: number
  name?: string
  sealedAt: string
  repositories: Array<{ id: string; fullName: string; path: string; branch: string; commit: string }>
  variables: Record<string, string>
  pathBefore: string[]
  pathAfter: string[]
  ports: Array<{ port: number; label?: string }>
  /** The checkouts that follow the newest commit already, by their path (`Checkouts`' first sync). */
  followed?: string[]
}

const isText = (v: unknown): v is string => typeof v === 'string'
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The marker of a disk, or null when there is none that can be read. */
export function readMarker(dataDir: string): EnvironmentMarker | null {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(join(dataDir, ENVIRONMENT_MARKER), 'utf8'))
  } catch {
    return null
  }
  if (!isRecord(data) || data.formatVersion !== FORMAT || !isText(data.buildId) || !Number.isInteger(data.number) || !Array.isArray(data.repositories)) return null
  const texts = (v: unknown) => (Array.isArray(v) ? v.filter(isText) : [])
  return {
    formatVersion: FORMAT,
    buildId: data.buildId,
    number: data.number as number,
    ...(isText(data.name) ? { name: data.name } : {}),
    sealedAt: isText(data.sealedAt) ? data.sealedAt : '',
    repositories: data.repositories.filter((r): r is EnvironmentMarker['repositories'][number] => isRecord(r) && [r.id, r.fullName, r.path, r.branch, r.commit].every(isText)),
    variables: isRecord(data.variables) ? Object.fromEntries(Object.entries(data.variables).filter((e): e is [string, string] => isText(e[1]))) : {},
    pathBefore: texts(data.pathBefore),
    pathAfter: texts(data.pathAfter),
    ports: Array.isArray(data.ports) ? data.ports.filter((p): p is { port: number; label?: string } => isRecord(p) && Number.isInteger(p.port)) : [],
    followed: texts(data.followed),
  }
}

export function writeMarker(dataDir: string, marker: Omit<EnvironmentMarker, 'formatVersion'>): void {
  writeAtomic(join(dataDir, ENVIRONMENT_MARKER), `${JSON.stringify({ formatVersion: FORMAT, ...marker }, null, 2)}\n`)
}

interface Folders {
  dataDir: string
  configDir: string
  homeDir: string
  workspaceRoot: string
}

/** What belongs to a machine and not to its files: the engine's folder and what the runner itself keeps in the home folder. */
function clearMachine({ configDir, homeDir, workspaceRoot }: Folders, checkouts: readonly string[]): void {
  rmSync(configDir, { recursive: true, force: true })
  // Beside the checkouts stands only what the runner keeps for itself (its worktrees, `.ignore`)
  const clear = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (checkouts.includes(path)) continue
      if (checkouts.some((c) => c.startsWith(path + sep))) clear(path)
      else rmSync(path, { recursive: true, force: true })
    }
  }
  clear(workspaceRoot)
  // What commands could write is kept, everything else there is the runner's (its Git settings, links into its folder)
  const kept = new Set(['.cache', ...TOOL_FOLDERS])
  if (existsSync(homeDir)) for (const name of readdirSync(homeDir)) if (!kept.has(name)) rmSync(join(homeDir, name), { recursive: true, force: true })
}

/**
 * Makes the copy of a build's disk the disk of a new workspace. The caller holds the lease, and writes the identity
 * afterwards: a start that is cut off before does it all once more. Answers with the marker, or null when the disk was
 * not a finished build's and is empty now.
 */
export function takeOver(folders: Folders, buildId: string, keep: readonly string[]): EnvironmentMarker | null {
  const marker = readMarker(folders.dataDir)
  if (marker?.buildId === buildId) {
    clearMachine(folders, marker.repositories.map((r) => r.path))
    return marker
  }
  const kept = new Set([...keep, 'lost+found'])
  for (const name of readdirSync(folders.dataDir)) if (!kept.has(name)) rmSync(join(folders.dataDir, name), { recursive: true, force: true })
  return null
}

/** The last step of the machine of a build that ended well (index.ts, before the lease is released). */
export function clearForCopy(folders: Folders, identityFile: string): void {
  clearMachine(folders, readMarker(folders.dataDir)?.repositories.map((r) => r.path) ?? [])
  // The identity last: a disk with a configuration and without an identity is refused by the next start
  rmSync(join(folders.dataDir, basename(identityFile)), { force: true })
  mkdirSync(folders.homeDir, { recursive: true, mode: 0o700 })
}
