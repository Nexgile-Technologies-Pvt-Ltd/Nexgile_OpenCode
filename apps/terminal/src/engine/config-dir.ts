/**
 * Where the program keeps its files: where the desktop app does. In a container that lost its home folder (a job of a build server, a
 * read-only system) the next folder that can be written takes its place, for this run only.
 */
import { randomBytes } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DEFAULT_CONFIG_DIR_NAME } from '@nexgile/shared/config/paths'

export interface ConfigPlace {
  dir: string
  /** It was made for this run, because no usual place can be written, and goes away with it. */
  isTemporary: boolean
}

/** Whether a folder can be made and written there. A folder that exists is looked at; nothing is left behind where none did. */
function canUse(dir: string): boolean {
  try {
    if (existsSync(dir)) {
      accessSync(dir, constants.W_OK)
      // Root may write anywhere the rights say no; a read-only system still refuses
      const probe = join(dir, `.write-${process.pid}`)
      mkdirSync(probe)
      rmSync(probe, { recursive: true })
      return statSync(dir).isDirectory()
    }
    const parent = dirname(dir)
    if (parent === dir) return false
    return canUse(parent)
  } catch {
    return false
  }
}

/** The folder for this run, or null when nothing on this computer can be written. */
export function findConfigPlace(env: NodeJS.ProcessEnv = process.env, home: string | undefined = homeOf(env)): ConfigPlace | null {
  const given = env.NEXGILE_CONFIG_DIR?.trim()
  // A place that the person named is the place: another one instead would hide their chats and keys
  if (given) return canUse(resolve(given)) ? { dir: resolve(given), isTemporary: false } : null
  if (home && home !== '/' && home !== '/nonexistent') {
    const usual = join(home, DEFAULT_CONFIG_DIR_NAME)
    if (canUse(usual)) return { dir: usual, isTemporary: false }
  }
  for (const place of [env.XDG_RUNTIME_DIR, env.TMPDIR, tmpdir(), '/tmp', '/var/tmp', '/dev/shm']) {
    if (place && existsSync(place) && canUse(place)) return { dir: join(place, `nexgile-${randomBytes(6).toString('hex')}`), isTemporary: true }
  }
  return null
}

export function homeOf(env: NodeJS.ProcessEnv): string | undefined {
  if (env.HOME) return env.HOME
  try {
    return homedir()
  } catch {
    return undefined
  }
}
