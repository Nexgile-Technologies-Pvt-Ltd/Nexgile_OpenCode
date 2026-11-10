/**
 * Settings > Browser (BRW-01, issue #127): the switches, the project's `.nexgile/browser.json`
 * and its approval, test-account secrets and saved sign-ins.
 *
 * Local only: every change applies to this computer's browser at once (the site lists of open
 * pages, the Chrome connection, the agent's tools on its next turn).
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { shell } from 'electron'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import type { BrowserSettings, BrowserSettingsState } from '@nexgile/shared/config/browser-settings'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { getChromeBrowserBridge } from '../chrome-extension/instance'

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

/** The folder a workspace's browser.json lives in: its default working folder (else the workspace folder). */
export function browserProjectFolder(workspaceId: unknown): string | null {
  if (typeof workspaceId !== 'string' || !workspaceId) return null
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) return null
  return resolveNexgileProjectRoot({ workspaceRootPath: workspace.rootPath })
}

function requireFolder(workspaceId: unknown): string {
  const folder = browserProjectFolder(workspaceId)
  if (!folder) throw new Error('Open a folder to see its .nexgile/browser.json.')
  return folder
}

async function readState(): Promise<BrowserSettingsState> {
  const { getBrowserSettings, getBrowserToolEnabled } = await import('@nexgile/shared/config/storage')
  return { settings: getBrowserSettings(), enabled: getBrowserToolEnabled() }
}

export function registerBrowserSettingsHandlers(server: RpcServer, deps: HandlerDeps): void {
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
    // "Use the browser installed on this machine" decides whether the Chrome connection listens.
    await getChromeBrowserBridge()?.apply()
    await pushChanged()
    return readState()
  })

  server.handle(RPC_CHANNELS.browserSettings.CHECK_BROWSER, async () => {
    const { getAgentBrowser, getBrowserSettings } = await import('@nexgile/shared/config/storage')
    const chrome = getChromeBrowserBridge()?.status()
    return {
      browser: getAgentBrowser(),
      chromiumVersion: process.versions.chrome ?? '',
      chromeConnected: chrome?.connected ?? false,
      useSystemChrome: getBrowserSettings().useSystemChrome,
    }
  })

  server.handle(RPC_CHANNELS.browserSettings.GET_PROJECT_FILE, async (_ctx, workspaceId: unknown) => {
    const folder = browserProjectFolder(workspaceId)
    if (!folder) return null
    const { describeBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    return describeBrowserProjectFile(folder)
  })

  server.handle(RPC_CHANNELS.browserSettings.APPROVE_PROJECT_FILE, async (_ctx, workspaceId: unknown, digest: unknown) => {
    const { approveBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    const info = approveBrowserProjectFile(requireFolder(workspaceId), typeof digest === 'string' ? digest : undefined)
    deps.browserPaneManager?.recheckOpenPages()
    return info
  })

  server.handle(RPC_CHANNELS.browserSettings.REVOKE_PROJECT_FILE, async (_ctx, workspaceId: unknown) => {
    const { revokeBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    const info = revokeBrowserProjectFile(requireFolder(workspaceId))
    deps.browserPaneManager?.recheckOpenPages()
    return info
  })

  server.handle(RPC_CHANNELS.browserSettings.CREATE_PROJECT_FILE, async (_ctx, workspaceId: unknown) => {
    const { browserProjectFilePath, describeBrowserProjectFile } = await import('@nexgile/shared/config/browser-project-approval')
    const folder = requireFolder(workspaceId)
    const path = browserProjectFilePath(folder)
    if (!existsSync(path)) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, BROWSER_PROJECT_FILE_TEMPLATE, 'utf-8')
    }
    return describeBrowserProjectFile(folder)
  })

  server.handle(RPC_CHANNELS.browserSettings.OPEN_PROJECT_FILE, async (_ctx, workspaceId: unknown) => {
    const { browserProjectFilePath } = await import('@nexgile/shared/config/browser-project-approval')
    const path = browserProjectFilePath(requireFolder(workspaceId))
    if (!existsSync(path)) throw new Error('There is no .nexgile/browser.json in this folder yet.')
    const error = await shell.openPath(path)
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

  server.handle(RPC_CHANNELS.browserSettings.LIST_SIGN_INS, async (_ctx, workspaceId: unknown) => {
    const folder = browserProjectFolder(workspaceId)
    if (!folder) return []
    const { listBrowserSignIns } = await import('@nexgile/shared/config/browser-credentials')
    return listBrowserSignIns(folder)
  })

  server.handle(RPC_CHANNELS.browserSettings.FORGET_SIGN_IN, async (_ctx, workspaceId: unknown, environment: unknown, session: unknown) => {
    if (typeof environment !== 'string' || typeof session !== 'string') throw new Error('Invalid sign-in')
    const { forgetBrowserSignIn, listBrowserSignIns } = await import('@nexgile/shared/config/browser-credentials')
    const folder = requireFolder(workspaceId)
    await forgetBrowserSignIn(folder, environment, session)
    return listBrowserSignIns(folder)
  })

  server.handle(RPC_CHANNELS.browserSettings.FORGET_ALL_SIGN_INS, async (_ctx, workspaceId: unknown) => {
    const { forgetAllBrowserSignIns } = await import('@nexgile/shared/config/browser-credentials')
    await forgetAllBrowserSignIns(requireFolder(workspaceId))
    return []
  })
}
