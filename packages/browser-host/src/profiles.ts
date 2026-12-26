/**
 * Browser profiles, downloads and screenshots on the runner's volume (RUN-06 step 4).
 *
 * Each of the agent's browser sessions (BRW-02; default "main") is a browser context of its own.
 * The `main` session of each member keeps a profile, Playwright's storage state (cookies and local
 * storage), at `<config>/browser/profiles/<member sub>/main/storage.json`, saved every 60 s and when
 * the context closes, so members of a shared workspace never share cookies. A session nobody started
 * (a scheduled task) uses `profiles/workspace/main`. Named sessions are kept in memory only, as on
 * desktop, and so is the browser of a test run by the agent, which starts empty (server-core's `browser/own-storage.ts`). Downloads go to the session folder's `downloads`, as on desktop.
 */

import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, parse as parsePath } from 'node:path'
import type { BrowserContext } from 'playwright-core'
import { DEFAULT_BROWSER_SESSION } from '@nexgile/shared/protocol'
import type { BrowserHostLog } from './log'

/** Playwright's storage state: what a profile keeps. */
export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>

/** The page size of a new browser, in CSS pixels; `window-resize` changes it. */
export const DEFAULT_VIEWPORT = { width: 1280, height: 800 } as const

/** How often a live `main` profile is saved. */
export const PROFILE_SAVE_INTERVAL_MS = 60_000

/** The folder of the browser's profiles under the runner's config folder. */
export function profilesRoot(configDir: string): string {
  return join(configDir, 'browser', 'profiles')
}

/** The profile folder name of the profile nobody's: a session no member started (a scheduled task). */
export const WORKSPACE_PROFILE = 'workspace'

/**
 * A member's sub as one folder name. A plain sub (letters, digits, `.`, `_`, `-`) is used as it is;
 * anything else (`google-oauth2|123`, a sub that is `workspace`, `.` or `..`) becomes `sub-<sha256>`,
 * so no sub can reach outside the profiles folder or into another member's.
 */
export function memberFolderName(sub: string): string {
  const plain = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/.test(sub) && sub !== WORKSPACE_PROFILE && !sub.startsWith('sub-')
  return plain ? sub : `sub-${createHash('sha256').update(sub).digest('hex').slice(0, 32)}`
}

/** The storage file of the `main` session of `member` (null: the workspace's own). */
export function mainProfileFile(configDir: string, member: string | null): string {
  const folder = member ? memberFolderName(member) : WORKSPACE_PROFILE
  return join(profilesRoot(configDir), folder, DEFAULT_BROWSER_SESSION, 'storage.json')
}

/** A saved profile, or nothing for a new one. A file that cannot be read starts empty and is logged. */
export function loadStorageState(file: string, log: BrowserHostLog): StorageState | undefined {
  if (!existsSync(file)) return undefined
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<StorageState>
    if (!parsed || !Array.isArray(parsed.cookies) || !Array.isArray(parsed.origins)) throw new Error('not a storage state')
    return parsed as StorageState
  } catch (error) {
    log.warn(`[browser-host] profile not loaded, starting empty: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

/** Write a profile so a crash mid-write never leaves half a file: a temporary file, then a rename. Owner only. */
export function writeStorageState(file: string, state: StorageState): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 })
  chmodSync(temporary, 0o600)
  renameSync(temporary, file)
}

/** The session folder's `downloads`, made if missing; null when the session has no folder. */
export function downloadsDirOf(sessionPath: string | null | undefined): string | null {
  if (!sessionPath) return null
  const dir = join(sessionPath, 'downloads')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** `name` in `dir`, or `name_1`, `name_2`… when taken: a download never replaces a file (as on desktop). */
export function uniqueFilename(dir: string, filename: string): string {
  if (!existsSync(join(dir, filename))) return filename
  const { name, ext } = parsePath(filename)
  let counter = 1
  while (existsSync(join(dir, `${name}_${counter}${ext}`))) counter++
  return `${name}_${counter}${ext}`
}

/** A file name a page suggested, as one safe name (no folders, no hidden file). */
export function safeDownloadName(suggested: string): string {
  const base = suggested.split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]+/g, '_').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 200)
  return cleaned || 'download'
}
