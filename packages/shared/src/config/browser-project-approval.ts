/**
 * Reading a folder's `.nexgile/browser.json` and the user's approval of it (BRW-01, issue #127).
 *
 * The file arrives with `git clone` or `git pull`, and the agent can write it like any other file,
 * so what it ALLOWS applies only once the user approved exactly that content for that folder, and
 * only while the folder is a trusted folder (#15). What it BLOCKS applies at once.
 *
 * Approvals live in config.json (`browserProjectApprovals`), a protected path the agent cannot
 * edit without asking: one record per folder with the sha256 of the parsed file (key order and
 * formatting are not a change, any value is). A changed file is not used until approved again.
 *
 * A thread works in a worktree, a folder nobody approves anything for: the file and the approval of the checkout it was
 * made from apply there, unless the worktree's own file says something else (then that content has to be approved).
 */

import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  BROWSER_PROJECT_FILE_MAX_BYTES,
  BROWSER_PROJECT_FILE_NAME,
  approvedAllows,
  browserProjectCommands,
  browserProjectFileGrants,
  canonicalJson,
  describeAccountFields,
  parseBrowserProjectFile,
  unapprovedBlocks,
  type BrowserProjectFileInfo,
  type BrowserProjectFileState,
  type ParsedBrowserProjectFile,
} from './browser-project-file.ts'
import { isFolderTrusted, normalizeFolderPath } from './trusted-folders.ts'
import { checkoutFolderOf } from './worktree-checkout.ts'
import { loadStoredConfig, saveConfig } from './storage/config-file.ts'

export interface BrowserProjectApproval {
  /** Normalized absolute folder. */
  folder: string
  /** sha256 of the canonical JSON of the approved file. */
  digest: string
  /** ISO time. */
  approvedAt: string
}

export interface BrowserProjectFileRead {
  folder: string
  path: string
  exists: boolean
  parsed: ParsedBrowserProjectFile
  /** The digest an approval is bound to. Absent when the file grants nothing. */
  digest?: string
}

export function browserProjectFilePath(folder: string): string {
  return join(folder, '.nexgile', BROWSER_PROJECT_FILE_NAME)
}

/** Only a regular file is read, and only up to the size cap. */
function readCapped(file: string): { exists: boolean; text?: string; error?: string } {
  let size: number
  try {
    const stat = statSync(file)
    if (!stat.isFile()) return { exists: true, error: '.nexgile/browser.json is not a regular file; it is ignored.' }
    size = stat.size
  } catch {
    return { exists: false }
  }
  const tooLarge = `.nexgile/browser.json is larger than ${BROWSER_PROJECT_FILE_MAX_BYTES / 1024} KB; it is ignored.`
  if (size > BROWSER_PROJECT_FILE_MAX_BYTES) return { exists: true, error: tooLarge }
  let fd: number | undefined
  try {
    fd = openSync(file, 'r')
    const buffer = Buffer.alloc(BROWSER_PROJECT_FILE_MAX_BYTES + 1)
    const bytesRead = readSync(fd, buffer, 0, buffer.length, 0)
    if (bytesRead > BROWSER_PROJECT_FILE_MAX_BYTES) return { exists: true, error: tooLarge }
    return { exists: true, text: buffer.subarray(0, bytesRead).toString('utf8') }
  } catch (error) {
    return { exists: true, error: `.nexgile/browser.json could not be read: ${error instanceof Error ? error.message : String(error)}` }
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

export function computeBrowserProjectDigest(parsed: ParsedBrowserProjectFile): string | undefined {
  if (!parsed.valid || !browserProjectFileGrants(parsed)) return undefined
  return createHash('sha256').update(canonicalJson(parsed.raw)).digest('hex')
}

/** `folder` and the folders above it, up to the root of the repository it is in; outside a repository only itself. */
function foldersToRepositoryRoot(folder: string): string[] {
  const start = normalizeFolderPath(folder)
  const folders: string[] = []
  for (let at = start; ; at = dirname(at)) {
    folders.push(at)
    if (existsSync(join(at, '.git'))) return folders
    if (dirname(at) === at) return [start]
  }
}

/**
 * The folder whose file applies in `folder`: the nearest one with a file up to the root of its repository, so a chat in
 * a repository's `services/api` has the repository's blocks and accounts. `folder` itself when none has one.
 */
export function browserProjectFileFolder(folder: string): string {
  const folders = foldersToRepositoryRoot(folder)
  const nearest = folders.findIndex((at) => existsSync(browserProjectFilePath(at)))
  return nearest > 0 ? folders[nearest]! : resolve(folder)
}

/** The files that can decide what applies in `folder`: its own and those above it in its repository, and for a thread's worktree the checkout's too. */
export function browserProjectFilePaths(folder: string): string[] {
  const checkout = checkoutFolderOf(folder)
  return [folder, ...(checkout ? [checkout] : [])].flatMap(foldersToRepositoryRoot).map(browserProjectFilePath)
}

export function readBrowserProjectFile(folder: string): BrowserProjectFileRead {
  const own = readFileIn(browserProjectFileFolder(folder))
  const checkout = checkoutFolderOf(folder)
  if (!checkout) return own
  const theirs = readFileIn(browserProjectFileFolder(checkout))
  if (!theirs.exists) return own
  // The same content (or none, when the file is not in the worktree's branch): the checkout's, with its saved sign-ins
  return !own.exists || (own.digest !== undefined && own.digest === theirs.digest) ? theirs : own
}

function readFileIn(folder: string): BrowserProjectFileRead {
  const normalized = normalizeFolderPath(folder)
  const path = browserProjectFilePath(normalized)
  const { exists, text, error } = readCapped(path)
  const parsed = parseBrowserProjectFile(text)
  if (error) parsed.errors.unshift(error)
  return { folder: normalized, path, exists, parsed, digest: computeBrowserProjectDigest(parsed) }
}

export function listBrowserProjectApprovals(): BrowserProjectApproval[] {
  const stored = loadStoredConfig()?.browserProjectApprovals
  return Array.isArray(stored)
    ? stored.filter((a): a is BrowserProjectApproval => !!a && typeof a.folder === 'string' && typeof a.digest === 'string')
    : []
}

function sameFolder(a: string, b: string): boolean {
  return normalizeFolderPath(a) === normalizeFolderPath(b)
}

/** The approval state of a file just read. */
export function browserProjectApprovalState(read: BrowserProjectFileRead): BrowserProjectFileState {
  if (!read.exists) return 'none'
  if (!read.digest) return 'not-applicable'
  if (!isFolderTrusted(read.folder)) return 'folder-untrusted'
  const approvals = listBrowserProjectApprovals()
  const checkout = checkoutFolderOf(read.folder)
  const record = approvals.find((a) => sameFolder(a.folder, read.folder)) ?? (checkout ? approvals.find((a) => sameFolder(a.folder, checkout)) : undefined)
  if (!record) return 'untrusted'
  return record.digest === read.digest ? 'trusted' : 'stale'
}

/**
 * Approve the folder's file as it is now. `expectedDigest` is the digest the user reviewed: when
 * the file changed in between, nothing is approved and an error says so.
 */
export function approveBrowserProjectFile(folder: string, expectedDigest?: string): BrowserProjectFileInfo {
  const read = readBrowserProjectFile(folder)
  if (!read.digest) throw new Error('This .nexgile/browser.json allows nothing, so there is nothing to approve.')
  if (expectedDigest && expectedDigest !== read.digest) {
    throw new Error('.nexgile/browser.json changed while you were reviewing it. Review it again.')
  }
  if (!isFolderTrusted(read.folder)) throw new Error('Trust this folder first (Settings > Permissions > Trusted folders).')
  const config = loadStoredConfig()
  if (!config) throw new Error('App config is not initialized')
  const others = listBrowserProjectApprovals().filter((a) => !sameFolder(a.folder, read.folder))
  config.browserProjectApprovals = [...others, { folder: read.folder, digest: read.digest, approvedAt: new Date().toISOString() }]
  saveConfig(config)
  return describeBrowserProjectFile(folder)
}

/** Withdraw the approval of a folder's file: only its blocks apply again. */
export function revokeBrowserProjectFile(folder: string): BrowserProjectFileInfo {
  const config = loadStoredConfig()
  if (config) {
    const approved = readBrowserProjectFile(folder).folder
    const next = listBrowserProjectApprovals().filter((a) => !sameFolder(a.folder, folder) && !sameFolder(a.folder, approved))
    if (next.length === 0) delete config.browserProjectApprovals
    else config.browserProjectApprovals = next
    saveConfig(config)
  }
  return describeBrowserProjectFile(folder)
}

/** The file as Settings shows it. */
export function describeBrowserProjectFile(folder: string): BrowserProjectFileInfo {
  const read = readBrowserProjectFile(folder)
  const state = browserProjectApprovalState(read)
  const { parsed } = read
  return {
    folder: read.folder,
    path: read.path,
    exists: read.exists,
    state,
    ...(read.digest ? { digest: read.digest } : {}),
    errors: [...parsed.errors],
    warnings: [...parsed.warnings],
    sites: [...parsed.sites],
    block: [...parsed.block],
    groups: [...parsed.groups],
    environments: parsed.environments.map((environment) => ({
      name: environment.name,
      kind: environment.kind,
      ...(environment.url ? { url: environment.url } : {}),
      sites: [...environment.sites],
      accounts: Object.entries(environment.accounts).map(([name, config]) => ({ name, fields: describeAccountFields(environment.name, name, config) })),
      siteSignIn: !!(environment.network?.basicAuth || environment.network?.clientCertificates?.length),
    })),
    commands: browserProjectCommands(parsed),
  }
}

/**
 * What the folder's file adds to the browser's site lists now: its blocks always, its allows only
 * while it is approved (and the folder trusted).
 */
export function browserProjectSiteRules(folder: string): { allow: string[]; block: string[]; state: BrowserProjectFileState } {
  const read = readBrowserProjectFile(folder)
  const state = browserProjectApprovalState(read)
  return {
    allow: state === 'trusted' ? approvedAllows(read.parsed) : [],
    block: unapprovedBlocks(read.parsed),
    state,
  }
}
