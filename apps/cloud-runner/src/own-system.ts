/**
 * MCH-11 (docs/cloud/own-machines-windows-macos.md): a runner on a company's own Windows or Mac, as a user of that system and not in a container.
 *
 * In a container every workspace lies at `/data/workspace`, and the platform names folders by that place wherever it speaks of one: in the list of repositories,
 * in the folder of a new thread, in what an agent job checks out. Here the workspace lies elsewhere, so what the platform sends is put at its real place as it comes in.
 */
import { mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { removeFolderNow } from '@nexgile/shared/utils/remove-folder'
import type { RunnerConfig } from './config.ts'

const IN_A_CONTAINER = '/data/workspace'

let root: string | null = null
/** From now on `ownPaths` leads to this folder; null: everything is where the platform says. */
export function setWorkspacePlace(workspaceRoot: string | null): void {
  root = workspaceRoot
}

const placed = (text: string, to: string): string => {
  if (!text.startsWith(IN_A_CONTAINER)) return text
  const rest = text.slice(IN_A_CONTAINER.length)
  // a path and nothing else: a message of a person that begins with one stays as it was written
  return rest === '' ? to : rest[0] === '/' && !/[\n\r]/.test(rest) ? join(to, rest) : text
}

/** `value` with each folder of the workspace at its real place. The same object where there is nothing to do. */
export function ownPaths<T>(value: T, to: string | null = root): T {
  if (to === null) return value
  if (typeof value === 'string') return placed(value, to) as T
  if (Array.isArray(value)) return value.map((one) => ownPaths(one, to)) as T
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, ownPaths(one, to)])) as T
  return value
}

/** What a container brings at each start: a home folder, and an empty folder for temporary files. `keep`: what Bun put there since this program began. */
export function prepareOwnFolders({ homeDir, dataDir }: Pick<RunnerConfig, 'homeDir' | 'dataDir'>, env: NodeJS.ProcessEnv = process.env): void {
  const temporary = join(dataDir, 'tmp')
  mkdirSync(temporary, { recursive: true, mode: 0o700 })
  for (const name of readdirSync(temporary)) {
    if (name === 'bun') continue
    try {
      removeFolderNow(join(temporary, name), 300)
    } catch {
      // something of Windows holds it
    }
  }
  for (const folder of [homeDir, join(homeDir, '.nexgile'), env.APPDATA, env.LOCALAPPDATA]) if (folder?.startsWith(dataDir)) mkdirSync(folder, { recursive: true, mode: 0o700 })
}
