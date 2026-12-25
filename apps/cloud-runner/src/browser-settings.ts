/**
 * Settings > Browser in the cloud (RUN-18 steps 1 and 2).
 *
 * - The 14 `browser-settings` requests are server-core's (`handlers/rpc/browser-settings.ts`) with the runner's host:
 *   "check browser" reports the built-in headless Chromium (the person's Chrome is not in the cloud), "open the
 *   project file" answers `{ path }` for the web app to open (WEB-09), and `CHANGED` goes to every client. The browser
 *   reads the settings, the site lists and the project file's approval again on its next call (`site-policy.ts`
 *   stamps config.json), so nothing is applied after a change.
 * - `settings:setBrowserSitePolicy` saves Settings' allow-list and block-list (the desktop's handler is Electron's).
 * - The project file: the workspace's folder holds the connected repositories' checkouts, so Settings > Browser (and a
 *   chat started at that folder) uses a checkout's `.nexgile/browser.json` (`cloudBrowserProjectFolder`): the folder's
 *   own file when it has one, else the first checkout under it that has one (by repository name), else the only
 *   checkout. With several repositories the page offers each of them (`cloudBrowserProjectPlaces`, #1280): the requests
 *   about the file and the sign-ins name the chosen one by its repository name, never by a path. Approving it needs the checkout trusted (RUN-05's `cloud-workspace:trust-repository`).
 * - Test accounts (`SET_SECRET`, Proposed limits): a key of 1 to 100 letters, digits, `.`, `-` and `_` (no `/`), a
 *   value of at most 4 KiB in UTF-8, at most 200 per workspace. Over a limit the call answers an error and nothing is
 *   stored. Values live only in the credential store (`credentials.enc`, RUN-04).
 * - Audit events (PLT-10, through RUN-01's outbox): `browser_secret.set` and `browser_secret.deleted` with the key
 *   name, `browser_project_file.approved` and `browser_project_file.revoked` with the file's path in its repository
 *   and the SHA-256 its approval is bound to; `userId` is the member. Never a value or the file's content.
 * - Log events: `browser.secret_saved` (the key name as `testAccount`, since the log hides any field named `key`; result,
 *   reason) and `browser.project_file` (path, result), never a value.
 *
 * Roles are the cloud table's (RUN-10): a viewer reads, an editor changes settings, test accounts and sign-ins, and
 * only the workspace's owner approves a project file (D11), since its sites then open for every member.
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import {
  browserProjectFolder,
  registerBrowserSettingsHandlers,
  type BrowserCheckResult,
  type BrowserProjectPlaceFolder,
  type ForgottenSignIns,
} from '@nexgile/server-core/handlers/rpc/browser-settings'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { browserProjectFileFolder } from '@nexgile/shared/config/browser-project-approval'
import { BROWSER_PROJECT_WORKSPACE_PLACE } from '@nexgile/shared/config/browser-project-file'
import { CLOUD_SECRET_KEY_MAX, isCloudSecretKey } from '@nexgile/shared/config/browser-secret-key'
import type { BrowserSitePolicy } from '@nexgile/shared/config/browser-site-policy'
import type { ChannelOverride } from './channel-guard.ts'
import { enqueueRunnerEvents, type RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'

/** A test account's value: at most this many bytes of UTF-8. */
export const BROWSER_SECRET_MAX_BYTES = 4 * 1024
/** A test account's key: at most this many characters. */
export const BROWSER_SECRET_KEY_MAX = CLOUD_SECRET_KEY_MAX
/** At most this many test accounts per workspace. */
export const BROWSER_SECRETS_MAX = 200

export const SECRET_KEY_REFUSED = `A test account's key is 1 to ${BROWSER_SECRET_KEY_MAX} letters, digits, dots, dashes and underscores, without a slash (such as staging-admin). Nothing was saved.`
export const SECRET_VALUE_REFUSED = 'A test account\'s value is at most 4 KiB. Nothing was saved.'
export const SECRET_EMPTY_REFUSED = 'Enter a value. Nothing was saved.'
export const SECRETS_FULL_REFUSED = `This workspace already keeps ${BROWSER_SECRETS_MAX} test accounts, the most it can. Delete one you no longer use first. Nothing was saved.`

/** Why a `SET_SECRET` is refused, or null when it is within the limits. */
export function secretLimitRefusal(key: unknown, value: unknown): { reason: 'key' | 'value' | 'empty'; message: string } | null {
  if (typeof key !== 'string' || !isCloudSecretKey(key)) {
    return { reason: 'key', message: SECRET_KEY_REFUSED }
  }
  if (typeof value !== 'string' || value.length === 0) return { reason: 'empty', message: SECRET_EMPTY_REFUSED }
  if (Buffer.byteLength(value, 'utf8') > BROWSER_SECRET_MAX_BYTES) return { reason: 'value', message: SECRET_VALUE_REFUSED }
  return null
}

/** "Check browser" in the cloud: the built-in headless Chromium only. */
export function cloudBrowserCheck(chromiumVersion: string | null): BrowserCheckResult {
  return { browser: 'builtin', chromiumVersion: chromiumVersion ?? '', chromeConnected: false, useSystemChrome: false }
}

export interface RunnerBrowserSettingsOptions {
  /** The browser host's Chromium version, without starting it (`HeadlessBrowserPaneManager.chromiumVersion`). */
  chromiumVersion?: () => string | null
  /** The connected repositories' checkouts, where the project file is read (default: none). */
  checkouts?: () => BrowserSettingsCheckout[]
  /** Saved sign-ins were forgotten: the open browsers stop naming them. */
  signInsForgotten?: (which: ForgottenSignIns) => void
}

/** The `browser-settings` channels and `settings:setBrowserSitePolicy` on the runner. */
export function registerRunnerBrowserSettingsHandlers(server: RpcServer, options: RunnerBrowserSettingsOptions = {}): void {
  const checkouts = options.checkouts ?? (() => [])
  registerBrowserSettingsHandlers(server, {
    checkBrowser: () => cloudBrowserCheck(options.chromiumVersion?.() ?? null),
    projectFolder: cloudWorkspaceProjectFolder(checkouts),
    projectPlaces: cloudWorkspaceProjectPlaces(checkouts),
    ...(options.signInsForgotten ? { afterSignInsForgotten: options.signInsForgotten } : {}),
  })
  server.handle(RPC_CHANNELS.settings.SET_BROWSER_SITE_POLICY, async (_ctx, policy: BrowserSitePolicy) => {
    const { setBrowserSitePolicy } = await import('@nexgile/shared/config/storage')
    // Refuses, saving nothing, when an entry is not a valid pattern (as on the desktop)
    return setBrowserSitePolicy(policy)
  })
}

/** A connected repository's checkout, as RUN-05's trust sees it. */
export interface BrowserSettingsCheckout {
  nameWithOwner: string
  path: string
}

export interface BrowserSettingsOverrideOptions {
  /** Default: RUN-01's outbox. */
  emit?: (events: RunnerEventEntry[]) => void
  now?: () => Date
  /** The connected repositories' checkouts (default: none, so the path is the file's inside the project folder). */
  checkouts?: () => BrowserSettingsCheckout[]
  /** The folder of a workspace's project file, or of the place chosen in it (default: server-core's, as the handlers use). */
  projectFolder?: (workspaceId: unknown, place?: unknown) => string | null
  /** The test accounts saved now (default: the credential store's `browser_secret` entries). */
  savedSecretKeys?: () => Promise<string[]>
  /** The digest a folder's approval is bound to (default: config.json's `browserProjectApprovals`). */
  approvalDigest?: (folder: string) => Promise<string | undefined>
}

const PATH_MAX_IN_EVENT = 200

const hasProjectFile = (folder: string) => existsSync(join(folder, '.nexgile', 'browser.json'))
const isWithin = (root: string, path: string) => {
  const rel = relative(root, path)
  return !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * The folder whose `.nexgile/browser.json` applies for `folder` in the cloud. A folder with its own file is itself, and
 * one inside a checkout the nearest folder of that checkout with a file, else itself. The workspace's folder (which holds the checkouts and no file) uses the first checkout under it
 * that has one, by repository name, else its only checkout, else itself.
 */
export function cloudBrowserProjectFolder(folder: string, checkouts: BrowserSettingsCheckout[]): string {
  const at = browserProjectFileFolder(resolve(folder))
  if (hasProjectFile(at) || checkouts.some(c => isWithin(resolve(c.path), at))) return at
  const below = checkouts.filter(c => isWithin(at, resolve(c.path))).sort((a, b) => a.nameWithOwner.localeCompare(b.nameWithOwner))
  const withFile = below.find(c => hasProjectFile(c.path))
  if (withFile) return resolve(withFile.path)
  return below.length === 1 ? resolve(below[0]!.path) : at
}

/** Settings > Browser's folder for a workspace: its default folder, through `cloudBrowserProjectFolder`. */
export function cloudWorkspaceProjectFolder(checkouts: () => BrowserSettingsCheckout[]): (workspaceId: unknown) => string | null {
  return workspaceId => {
    const folder = browserProjectFolder(workspaceId)
    return folder ? cloudBrowserProjectFolder(folder, checkouts()) : null
  }
}

/**
 * The folders whose file Settings > Browser can show for the workspace's folder: every checkout under it by repository
 * name, and the folder itself first when its own file (or none at all) is what applies there.
 */
export function cloudBrowserProjectPlaces(folder: string, checkouts: BrowserSettingsCheckout[]): BrowserProjectPlaceFolder[] {
  const applies = cloudBrowserProjectFolder(folder, checkouts)
  const at = browserProjectFileFolder(resolve(folder))
  const below = checkouts
    .map(c => ({ id: c.nameWithOwner, folder: resolve(c.path) }))
    .filter(c => c.folder !== at && isWithin(at, c.folder))
    .sort((a, b) => a.id.localeCompare(b.id))
  return applies === at ? [{ id: BROWSER_PROJECT_WORKSPACE_PLACE, folder: at }, ...below] : below
}

/** The places of a workspace: those of its default folder. */
export function cloudWorkspaceProjectPlaces(checkouts: () => BrowserSettingsCheckout[]): (workspaceId: unknown) => BrowserProjectPlaceFolder[] {
  return workspaceId => {
    const folder = browserProjectFolder(workspaceId)
    return folder ? cloudBrowserProjectPlaces(folder, checkouts()) : []
  }
}

/** The project file's path inside the checkout that holds it, else inside the project folder. */
export function projectFileInRepository(folder: string, checkouts: BrowserSettingsCheckout[]): { repository?: string; path: string } {
  const file = `${folder.replace(/[\\/]+$/, '')}${sep}.nexgile${sep}browser.json`
  const inside = (root: string) => {
    const rel = relative(root, file)
    return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : null
  }
  // The deepest checkout first: a repository inside another one's folder is its own
  for (const checkout of [...checkouts].sort((a, b) => b.path.length - a.path.length)) {
    const rel = inside(checkout.path)
    if (rel) return { repository: checkout.nameWithOwner, path: rel.split(sep).join('/') }
  }
  return { path: '.nexgile/browser.json' }
}

async function storedSecretKeys(): Promise<string[]> {
  const { getCredentialManager } = await import('@nexgile/shared/credentials')
  const ids = await getCredentialManager().list({ type: 'browser_secret' })
  return ids.map(id => id.name).filter((name): name is string => typeof name === 'string')
}

/**
 * The runner's overrides of the handlers above (`runnerOverrides` installs them): the limits of `SET_SECRET`, and
 * the audit events of `SET_SECRET`, `DELETE_SECRET`, `APPROVE_PROJECT_FILE` and `REVOKE_PROJECT_FILE`.
 */
export function browserSettingsOverrides(options: BrowserSettingsOverrideOptions = {}): Record<string, ChannelOverride> {
  const emit = options.emit ?? enqueueRunnerEvents
  const now = options.now ?? (() => new Date())
  const checkouts = options.checkouts ?? (() => [])
  const defaultFolderOf = cloudWorkspaceProjectFolder(checkouts)
  const placesOf = cloudWorkspaceProjectPlaces(checkouts)
  // As the handlers: the chosen repository's folder, else the workspace's
  const folderOf = options.projectFolder ?? ((workspaceId: unknown, place?: unknown) =>
    typeof place === 'string' ? placesOf(workspaceId).find(p => p.id === place)?.folder ?? null : defaultFolderOf(workspaceId))
  const savedKeys = options.savedSecretKeys ?? storedSecretKeys
  const approvalOf = options.approvalDigest ?? approvalDigest
  const ch = RPC_CHANNELS.browserSettings

  const send = (ctx: RequestContext, type: string, data: Record<string, unknown>) => {
    const userId = ctx.principal?.sub
    try {
      emit([{ id: randomUUID(), type, at: now().toISOString(), ...(userId ? { userId: userId.slice(0, 200) } : {}), data }])
    } catch (error) {
      logEvent('runner.events_outbox', { result: 'enqueue_failed', type, error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }, 'error')
    }
  }

  const fileEvent = (ctx: RequestContext, type: 'browser_project_file.approved' | 'browser_project_file.revoked', workspaceId: unknown, digest: string | undefined, place: unknown) => {
    const folder = folderOf(workspaceId, place)
    if (!folder || !digest) return
    const where = projectFileInRepository(folder, checkouts())
    const path = where.path.length <= PATH_MAX_IN_EVENT ? where.path : undefined
    logEvent('browser.project_file', { result: type === 'browser_project_file.approved' ? 'approved' : 'revoked', repository: where.repository ?? null, path: path ?? null, sub: ctx.principal?.sub ?? null })
    send(ctx, type, { ...(where.repository ? { repository: where.repository } : {}), ...(path ? { path } : {}), contentHash: digest })
  }

  return {
    [ch.SET_SECRET]: core => async (ctx, key: unknown, value: unknown, ...rest: unknown[]) => {
      const refused = (reason: string, message: string): never => {
        logEvent('browser.secret_saved', { testAccount: typeof key === 'string' ? key.slice(0, BROWSER_SECRET_KEY_MAX) : null, result: 'refused', reason, sub: ctx.principal?.sub ?? null }, 'warn')
        throw new Error(message)
      }
      const limit = secretLimitRefusal(key, value)
      if (limit) refused(limit.reason, limit.message)
      const saved = await savedKeys()
      if (!saved.includes(key as string) && saved.length >= BROWSER_SECRETS_MAX) refused('too_many', SECRETS_FULL_REFUSED)
      const result = await core(ctx, key, value, ...rest)
      logEvent('browser.secret_saved', { testAccount: key, result: 'saved', sub: ctx.principal?.sub ?? null })
      send(ctx, 'browser_secret.set', { testAccount: key })
      return result
    },
    [ch.DELETE_SECRET]: core => async (ctx, key: unknown, ...rest: unknown[]) => {
      const result = await core(ctx, key, ...rest)
      // A key the runner could never have saved (a slash, too long) is no event's
      if (typeof key === 'string' && isCloudSecretKey(key)) {
        logEvent('browser.secret_saved', { testAccount: key, result: 'deleted', sub: ctx.principal?.sub ?? null })
        send(ctx, 'browser_secret.deleted', { testAccount: key })
      }
      return result
    },
    [ch.APPROVE_PROJECT_FILE]: core => async (ctx, workspaceId: unknown, digest: unknown, place: unknown, ...rest: unknown[]) => {
      const info = await core(ctx, workspaceId, digest, place, ...rest) as { digest?: string } | null
      fileEvent(ctx, 'browser_project_file.approved', workspaceId, info?.digest, place)
      return info
    },
    [ch.REVOKE_PROJECT_FILE]: core => async (ctx, workspaceId: unknown, place: unknown, ...rest: unknown[]) => {
      // The hash of what was approved: the file may have changed or gone since
      const folder = folderOf(workspaceId, place)
      const approved = folder ? await approvalOf(folder) : undefined
      const info = await core(ctx, workspaceId, place, ...rest)
      fileEvent(ctx, 'browser_project_file.revoked', workspaceId, approved, place)
      return info
    },
  }
}

/** The digest the folder's approval is bound to, or undefined when it has none. */
async function approvalDigest(folder: string): Promise<string | undefined> {
  const { listBrowserProjectApprovals } = await import('@nexgile/shared/config/browser-project-approval')
  const { normalizeFolderPath } = await import('@nexgile/shared/config')
  const key = normalizeFolderPath(folder)
  return listBrowserProjectApprovals().find(a => normalizeFolderPath(a.folder) === key)?.digest
}
