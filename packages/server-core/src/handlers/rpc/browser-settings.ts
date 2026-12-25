/**
 * Settings > Browser (BRW-01, issue #127): the switches, the project's `.nexgile/browser.json`
 * and its approval, test-account secrets and saved sign-ins.
 *
 * Host-neutral (RUN-18 step 1): the desktop and the cloud runner register the same handlers. The host
 * gives the calls that differ:
 *
 * - `openProjectFile`: the desktop opens the file in the person's editor (`shell.openPath`) and answers
 *   its path. Without it (the runner) nothing is opened: the channel answers `{ path }`, the file's
 *   path on the runner, which the web app opens with its `openFile` (WEB-09) through the runner's
 *   file channels and their path checks.
 * - `checkBrowser`: "Which browser will be used?" (the desktop's Chrome connection; the runner's
 *   built-in headless Chromium).
 * - `afterSet`: after `SET` (the desktop applies the settings to the person's Chrome).
 * - `afterProjectFileChange`: after an approval or revocation (the desktop checks its open pages
 *   again; the runner's site rules read the approvals again on their own).
 * - `projectPlaces`: the folders whose file the person can choose, where a workspace holds several repositories (the
 *   runner). The requests about the file and the sign-ins then take the chosen one's id as their last argument.
 * - `afterSignInsForgotten`: after "Forget" or "Forget all": the bar of an open browser that names the sign-in goes.
 *
 * `CHANGED` goes to every client (`{ to: 'all' }`). Every change applies to the host's browser at once
 * (the site lists of open pages, the agent's tools on its next turn).
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import type { BrowserProjectFileInfo } from '@nexgile/shared/config/browser-project-file'
import type { BrowserSettings, BrowserSettingsState } from '@nexgile/shared/config/browser-settings'
import type { RpcServer } from '@nexgile/server-core/transport'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.browserSettings.GET,
  RPC_CHANNELS.browserSettings.SET,
  RPC_CHANNELS.browserSettings.CHECK_BROWSER,
  RPC_CHANNELS.browserSettings.GET_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.APPROVE_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.REVOKE_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.CREATE_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.OPEN_PROJECT_FILE,
  RPC_CHANNELS.browserSettings.GET_SAVED_SECRETS,
  RPC_CHANNELS.browserSettings.SET_SECRET,
  RPC_CHANNELS.browserSettings.DELETE_SECRET,
  RPC_CHANNELS.browserSettings.LIST_SIGN_INS,
  RPC_CHANNELS.browserSettings.FORGET_SIGN_IN,
  RPC_CHANNELS.browserSettings.FORGET_ALL_SIGN_INS,
] as const

/** What "Create file" writes: an empty list of sites and one local environment to fill in. */
export const BROWSER_PROJECT_FILE_TEMPLATE = `${JSON.stringify({
  sites: [],
  block: [],
  environments: {
    local: { kind: 'local', url: 'http://localhost:3000', accounts: {} },
  },
}, null, 2)}\n`

/** "Which browser will be used?" (`BrowserEngineCheck` of the renderer's types). */
export interface BrowserCheckResult {
  browser: 'builtin' | 'chrome'
  chromiumVersion: string
  chromeConnected: boolean
  useSystemChrome: boolean
}

/** The project file for the web app to open (WEB-09): its path on the runner. */
export interface BrowserProjectFileLocation {
  path: string
}

/** Saved sign-ins that were forgotten: one, or every one of the folder. */
export interface ForgottenSignIns {
  folder: string
  environment?: string
  session?: string
}

export interface BrowserSettingsHost {
  /** Opens the file in an editor; answers an error text, or '' when it opened (Electron's `shell.openPath`). */
  openProjectFile?: (path: string) => Promise<string>
  checkBrowser: () => BrowserCheckResult | Promise<BrowserCheckResult>
  afterSet?: () => unknown
  afterProjectFileChange?: () => unknown
  afterSignInsForgotten?: (which: ForgottenSignIns) => unknown
  /** The folder a workspace's browser.json lives in (default: `browserProjectFolder`). */
  projectFolder?: (workspaceId: unknown) => string | null
  /** The folders to choose from, each with the id that the requests name it by (default: none, only `projectFolder`). */
  projectPlaces?: (workspaceId: unknown) => BrowserProjectPlaceFolder[]
}

export interface BrowserProjectPlaceFolder {
  id: string
  folder: string
}

export const PLACE_GONE = 'This repository is not in the workspace any more. Choose another one.'

/** The folder a workspace's browser.json lives in: its default working folder (else the workspace folder). */
export function browserProjectFolder(workspaceId: unknown): string | null {
  if (typeof workspaceId !== 'string' || !workspaceId) return null
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) return null
  return resolveNexgileProjectRoot({ workspaceRootPath: workspace.rootPath })
}

async function readState(): Promise<BrowserSettingsState> {
  const { getBrowserSettings, getBrowserToolEnabled } = await import('@nexgile/shared/config/storage')
  return { settings: getBrowserSettings(), enabled: getBrowserToolEnabled() }
}

export function registerBrowserSettingsHandlers(server: RpcServer, host: BrowserSettingsHost): void {
  const defaultFolderOf = host.projectFolder ?? browserProjectFolder
  /** The folder of the chosen place, else the workspace's. Only an id of the host's own list becomes a folder, never a path. */
  const folderOf = (workspaceId: unknown, place: unknown): string | null => {
    if (!host.projectPlaces || typeof place !== 'string') return defaultFolderOf(workspaceId)
    const chosen = host.projectPlaces(workspaceId).find(p => p.id === place)
    if (!chosen) throw new Error(PLACE_GONE)
    return chosen.folder
  }
  const requireFolder = (workspaceId: unknown, place: unknown): string => {
    const folder = folderOf(workspaceId, place)
    if (!folder) throw new Error('Open a folder to see its .nexgile/browser.json.')
    return folder
  }
  /** What the page shows of a file, with the places to choose from when there are several. */
  const withPlaces = async (info: BrowserProjectFileInfo, workspaceId: unknown, folder: string): Promise<BrowserProjectFileInfo> => {
    const places = host.projectPlaces?.(workspaceId) ?? []
    if (places.length < 2) return info
    const { browserProjectApprovalState, readBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    const place = places.find(p => p.folder === folder)?.id
    return { ...info, ...(place ? { place } : {}), places: places.map(p => ({ id: p.id, state: browserProjectApprovalState(readBrowserProjectFile(p.folder)) })) }
  }
  /** The folder sign-ins are kept for: the one whose browser.json applies, which can be above the workspace's folder. */
  const signInFolderOf = async (folder: string): Promise<string> => {
    const { readBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    return readBrowserProjectFile(folder).folder
  }
  const pushChanged = async () => {
    server.push(RPC_CHANNELS.browserSettings.CHANGED, { to: 'all' }, await readState())
  }

  server.handle(RPC_CHANNELS.browserSettings.GET, () => readState())

  server.handle(RPC_CHANNELS.browserSettings.SET, async (_ctx, patch: { enabled?: unknown; settings?: Partial<BrowserSettings> } | null) => {
    if (!patch || typeof patch !== 'object') throw new Error('Invalid browser settings')
    const { setBrowserSettings, setBrowserToolEnabled } = await import('@nexgile/shared/config/storage')
    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== 'boolean') throw new Error('Invalid browser settings')
      setBrowserToolEnabled(patch.enabled)
    }
    if (patch.settings) setBrowserSettings(patch.settings)
    // Desktop: "Use the browser installed on this machine" decides whether the Chrome connection listens.
    await host.afterSet?.()
    await pushChanged()
    return readState()
  })

  server.handle(RPC_CHANNELS.browserSettings.CHECK_BROWSER, () => host.checkBrowser())

  server.handle(RPC_CHANNELS.browserSettings.GET_PROJECT_FILE, async (_ctx, workspaceId: unknown, place?: unknown) => {
    const folder = folderOf(workspaceId, place)
    if (!folder) return null
    const { describeBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    return withPlaces(describeBrowserProjectFile(folder), workspaceId, folder)
  })

  server.handle(RPC_CHANNELS.browserSettings.APPROVE_PROJECT_FILE, async (_ctx, workspaceId: unknown, digest: unknown, place?: unknown) => {
    const { approveBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    const folder = requireFolder(workspaceId, place)
    const info = approveBrowserProjectFile(folder, typeof digest === 'string' ? digest : undefined)
    host.afterProjectFileChange?.()
    return withPlaces(info, workspaceId, folder)
  })

  server.handle(RPC_CHANNELS.browserSettings.REVOKE_PROJECT_FILE, async (_ctx, workspaceId: unknown, place?: unknown) => {
    const { revokeBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    const folder = requireFolder(workspaceId, place)
    const info = revokeBrowserProjectFile(folder)
    host.afterProjectFileChange?.()
    return withPlaces(info, workspaceId, folder)
  })

  server.handle(RPC_CHANNELS.browserSettings.CREATE_PROJECT_FILE, async (_ctx, workspaceId: unknown, place?: unknown) => {
    const { describeBrowserProjectFile, readBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    const folder = requireFolder(workspaceId, place)
    const { path, exists } = readBrowserProjectFile(folder)
    if (!exists) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, BROWSER_PROJECT_FILE_TEMPLATE, 'utf-8')
    }
    return withPlaces(describeBrowserProjectFile(folder), workspaceId, folder)
  })

  server.handle(RPC_CHANNELS.browserSettings.OPEN_PROJECT_FILE, async (_ctx, workspaceId: unknown, place?: unknown): Promise<string | BrowserProjectFileLocation> => {
    const { readBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    const { path, exists } = readBrowserProjectFile(requireFolder(workspaceId, place))
    if (!exists) throw new Error('There is no .nexgile/browser.json in this folder yet.')
    // No editor here (the runner): the path, for the web app to open (WEB-09)
    if (!host.openProjectFile) return { path }
    const error = await host.openProjectFile(path)
    if (error) throw new Error(error)
    return path
  })

  server.handle(RPC_CHANNELS.browserSettings.GET_SAVED_SECRETS, async (_ctx, keys: unknown) => {
    const { savedBrowserSecretKeys } = await import('@nexgile/shared/config/browser-credentials')
    return savedBrowserSecretKeys(Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : [])
  })

  server.handle(RPC_CHANNELS.browserSettings.SET_SECRET, async (_ctx, key: unknown, value: unknown) => {
    if (typeof key !== 'string' || typeof value !== 'string') throw new Error('Invalid secret')
    const { setBrowserSecret } = await import('@nexgile/shared/config/browser-credentials')
    await setBrowserSecret(key, value)
  })

  server.handle(RPC_CHANNELS.browserSettings.DELETE_SECRET, async (_ctx, key: unknown) => {
    if (typeof key !== 'string') throw new Error('Invalid secret')
    const { deleteBrowserSecret } = await import('@nexgile/shared/config/browser-credentials')
    await deleteBrowserSecret(key)
  })

  server.handle(RPC_CHANNELS.browserSettings.LIST_SIGN_INS, async (_ctx, workspaceId: unknown, place?: unknown) => {
    const folder = folderOf(workspaceId, place)
    if (!folder) return []
    const { listBrowserSignIns } = await import('@nexgile/shared/config/browser-credentials')
    return listBrowserSignIns(await signInFolderOf(folder))
  })

  server.handle(RPC_CHANNELS.browserSettings.FORGET_SIGN_IN, async (_ctx, workspaceId: unknown, environment: unknown, session: unknown, place?: unknown) => {
    if (typeof environment !== 'string' || typeof session !== 'string') throw new Error('Invalid sign-in')
    const { forgetBrowserSignIn, listBrowserSignIns } = await import('@nexgile/shared/config/browser-credentials')
    const folder = await signInFolderOf(requireFolder(workspaceId, place))
    await forgetBrowserSignIn(folder, environment, session)
    host.afterSignInsForgotten?.({ folder, environment, session })
    return listBrowserSignIns(folder)
  })

  server.handle(RPC_CHANNELS.browserSettings.FORGET_ALL_SIGN_INS, async (_ctx, workspaceId: unknown, place?: unknown) => {
    const { forgetAllBrowserSignIns } = await import('@nexgile/shared/config/browser-credentials')
    const folder = await signInFolderOf(requireFolder(workspaceId, place))
    await forgetAllBrowserSignIns(folder)
    host.afterSignInsForgotten?.({ folder })
    return []
  })
}
