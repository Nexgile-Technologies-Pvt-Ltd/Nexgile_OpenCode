import { resolve } from 'path'
import { join } from 'path'
import { homedir } from 'os'
import { programsOnPath } from '@nexgile/session-tools-core/program-on-path'
import { CodedError, isErrorCode, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getGitBashPath, setGitBashPath, clearGitBashPath } from '@nexgile/shared/config'
import { classifyExternalUrl, formatBlockedUrlError } from '@nexgile/shared/utils/url-safety'
import { parseAppLink } from '@nexgile/shared/utils/app-link'
import { resolveBundledDocUrl } from '@nexgile/shared/docs'
import { isUsableGitBashPath, validateGitBashPath } from '@nexgile/server-core/services'
import { validateFilePath, getWorkspaceAllowedDirs } from '@nexgile/server-core/handlers'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { brokenFilesFor } from '../../services/broken-files'
import { runGit } from '../../services/git'
import {
  requestClientOpenExternal,
  requestClientOpenPath,
  requestClientShowInFolder,
  requestClientOpenFileDialog,
} from '@nexgile/server-core/transport'

export const CORE_HANDLED_CHANNELS = [
  RPC_CHANNELS.theme.GET_SYSTEM_PREFERENCE,
  RPC_CHANNELS.system.VERSIONS,
  RPC_CHANNELS.system.HOME_DIR,
  RPC_CHANNELS.system.IS_DEBUG_MODE,
  RPC_CHANNELS.system.GET_BROKEN_FILES,
  RPC_CHANNELS.debug.LOG,
  RPC_CHANNELS.shell.OPEN_URL,
  RPC_CHANNELS.shell.OPEN_FILE,
  RPC_CHANNELS.shell.SHOW_IN_FOLDER,
  RPC_CHANNELS.releaseNotes.GET,
  RPC_CHANNELS.releaseNotes.GET_LATEST_VERSION,
  RPC_CHANNELS.git.GET_BRANCH,
  RPC_CHANNELS.gitbash.CHECK,
  RPC_CHANNELS.gitbash.BROWSE,
  RPC_CHANNELS.gitbash.SET_PATH,
] as const

/** `error` with the transport's `code` on it, when there is one. */
function withCode(error: Error, code: string | undefined): Error {
  return code ? Object.assign(error, { code }) : error
}

/**
 * A shell handler's failure as the caller gets it. A transport code (`CAPABILITY_UNAVAILABLE` when the
 * client cannot open links or files, as a web tab without the capability; `CLIENT_DISCONNECTED`;
 * `CLIENT_REQUEST_TIMEOUT`) stays on the error, so the caller gets a typed error and not `HANDLER_ERROR`.
 */
function codedFailure(message: string, cause: unknown): Error {
  const code = (cause as { code?: unknown } | null)?.code
  return isErrorCode(code) ? new CodedError(code, message) : new Error(message)
}

/** An address as the log may hold it: without its query and fragment, where a link carries a message, a code or a key. */
export function loggableUrl(url: string): string {
  const rest = url.search(/[?#]/)
  const address = (rest === -1 ? url : `${url.slice(0, rest)}?…`).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1')
  return address.slice(0, 300)
}

export function registerSystemCoreHandlers(server: RpcServer, deps: HandlerDeps): void {
  const windowManager = deps.windowManager

  // Get system theme preference (dark = true, light = false)
  server.handle(RPC_CHANNELS.theme.GET_SYSTEM_PREFERENCE, async () => {
    return deps.platform.systemDarkMode?.() ?? false
  })

  // Get runtime versions (previously handled locally in preload via process.versions)
  server.handle(RPC_CHANNELS.system.VERSIONS, async () => {
    return {
      node: process.versions.node,
      chrome: process.versions.chrome ?? undefined,
      electron: process.versions.electron ?? undefined,
    }
  })

  // Get user's home directory
  server.handle(RPC_CHANNELS.system.HOME_DIR, async () => {
    return homedir()
  })

  // Check if running in debug mode (from source)
  server.handle(RPC_CHANNELS.system.IS_DEBUG_MODE, async () => {
    return !deps.platform.isPackaged
  })

  server.handle(RPC_CHANNELS.system.GET_BROKEN_FILES, async (ctx) => brokenFilesFor(ctx.workspaceId))

  // Release notes
  server.handle(RPC_CHANNELS.releaseNotes.GET, async () => {
    const { getCombinedReleaseNotes } = require('@nexgile/shared/release-notes') as typeof import('@nexgile/shared/release-notes')
    return getCombinedReleaseNotes()
  })

  server.handle(RPC_CHANNELS.releaseNotes.GET_LATEST_VERSION, async () => {
    const { getLatestReleaseVersion } = require('@nexgile/shared/release-notes') as typeof import('@nexgile/shared/release-notes')
    return getLatestReleaseVersion()
  })

  // Current branch of a directory: null outside a repo, on a detached HEAD, or without git.
  // Async: a slow git (large repo, cold disk) must not block the server.
  server.handle(RPC_CHANNELS.git.GET_BRANCH, async (_ctx, dirPath: string) => {
    return runGit(dirPath, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  })

  // Git Bash detection and configuration (Windows only)
  server.handle(RPC_CHANNELS.gitbash.CHECK, async () => {
    const platform = process.platform as 'win32' | 'darwin' | 'linux'

    if (platform !== 'win32') {
      return { found: true, path: null, platform }
    }

    const commonPaths = [
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
      join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'bin', 'bash.exe'),
      join(process.env.PROGRAMFILES || '', 'Git', 'bin', 'bash.exe'),
    ]

    const persistedPath = getGitBashPath()
    if (persistedPath) {
      if (await isUsableGitBashPath(persistedPath)) {
        process.env.CLAUDE_CODE_GIT_BASH_PATH = persistedPath.trim()
        return { found: true, path: persistedPath, platform }
      }
      clearGitBashPath()
    }

    for (const bashPath of commonPaths) {
      if (await isUsableGitBashPath(bashPath)) {
        process.env.CLAUDE_CODE_GIT_BASH_PATH = bashPath
        setGitBashPath(bashPath)
        return { found: true, path: bashPath, platform }
      }
    }

    const firstPath = programsOnPath('bash')[0]
    if (firstPath && firstPath.toLowerCase().includes('git') && await isUsableGitBashPath(firstPath)) {
      process.env.CLAUDE_CODE_GIT_BASH_PATH = firstPath
      setGitBashPath(firstPath)
      return { found: true, path: firstPath, platform }
    }

    delete process.env.CLAUDE_CODE_GIT_BASH_PATH
    return { found: false, path: null, platform }
  })

  server.handle(RPC_CHANNELS.gitbash.BROWSE, async (ctx) => {
    const result = await requestClientOpenFileDialog(server, ctx.clientId, {
      title: 'Select bash.exe',
      filters: [{ name: 'Executable', extensions: ['exe'] }],
      properties: ['openFile'],
      defaultPath: 'C:\\Program Files\\Git\\bin',
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    return result.filePaths[0]
  })

  server.handle(RPC_CHANNELS.gitbash.SET_PATH, async (_ctx, bashPath: string) => {
    const validation = await validateGitBashPath(bashPath)
    if (!validation.valid) {
      return { success: false, error: validation.error }
    }

    setGitBashPath(validation.path)
    process.env.CLAUDE_CODE_GIT_BASH_PATH = validation.path
    return { success: true }
  })

  // Debug logging from renderer -> main log file (fire-and-forget, no response)
  server.handle(RPC_CHANNELS.debug.LOG, async (_ctx, ...args: unknown[]) => {
    deps.platform.logger.info('[renderer]', ...args)
  })

  // Shell operations - open URL in external browser (or handle nexgilecode:// internally)
  server.handle(RPC_CHANNELS.shell.OPEN_URL, async (ctx, url: string) => {
    deps.platform.logger.info('[OPEN_URL] Received request:', loggableUrl(url))
    try {
      const classification = classifyExternalUrl(url)
      if (classification.kind === 'dangerous') {
        throw new Error(formatBlockedUrlError(classification))
      }

      const parsed = new URL(url)

      // Nexgile docs links open the bundled page in-app (works offline and always
      // matches the running version). Pages that are not bundled fall through to the browser.
      const docPage = resolveBundledDocUrl(url)
      if (docPage) {
        deps.platform.logger.info('[OPEN_URL] Opening bundled docs page in-app:', docPage.filePath)
        server.push(RPC_CHANNELS.docs.OPEN, { to: 'client', clientId: ctx.clientId }, docPage)
        return
      }

      if (classification.kind === 'internal-deeplink') {
        // OAuth callback links are handled by the sign-in's own code paths
        if (parsed.hostname === 'auth-callback') {
          deps.platform.logger.info('[OPEN_URL] Ignoring auth-callback deep link in OPEN_URL handler')
          return
        }

        const link = parseAppLink(url)
        if (link && !link.ownWindow) {
          const target = link.workspaceId && link.workspaceId !== ctx.workspaceId
            ? { to: 'workspace' as const, workspaceId: link.workspaceId }
            : { to: 'client' as const, clientId: ctx.clientId }

          deps.platform.logger.info('[OPEN_URL] Routing nexgilecode:// URL internally via deeplink:navigate')
          server.push(RPC_CHANNELS.deeplink.NAVIGATE, target, link.view
            ? { view: link.view }
            : { action: link.action, actionParams: link.actionParams })
          return
        }

        // For links requiring window management (e.g. window=focused/full), or
        // unknown deep-link shapes, fall back to the client protocol handler.
        deps.platform.logger.info('[OPEN_URL] Falling back to client openExternal for nexgilecode:// URL')
        const deepLinkResult = await requestClientOpenExternal(server, ctx.clientId, url)
        if (!deepLinkResult.opened) {
          deps.platform.logger.error(`[OPEN_URL] Client capability failed: ${deepLinkResult.error}`)
          throw withCode(new Error(`Cannot open URL on client: ${deepLinkResult.error}`), deepLinkResult.code)
        }
        return
      }

      const result = await requestClientOpenExternal(server, ctx.clientId, url)
      if (!result.opened) {
        deps.platform.logger.error(`[OPEN_URL] Client capability failed: ${result.error}`)
        throw withCode(new Error(`Cannot open URL on client: ${result.error}`), result.code)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger.error('openUrl error:', message)
      throw codedFailure(`Failed to open URL: ${message}`, error)
    }
  })

  server.handle(RPC_CHANNELS.shell.OPEN_FILE, async (ctx, path: string) => {
    try {
      // Expand ~ before resolve() — resolve() treats ~ as a literal path component
      const expanded = path.startsWith('~') ? path.replace(/^~/, homedir()) : path
      const absolutePath = resolve(expanded)
      const safePath = await validateFilePath(absolutePath, getWorkspaceAllowedDirs(ctx.workspaceId))
      const result = await requestClientOpenPath(server, ctx.clientId, safePath)
      if (result.error) throw withCode(new Error(result.error), result.code)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger.error('openFile error:', message)
      throw codedFailure(`Failed to open file: ${message}`, error)
    }
  })

  server.handle(RPC_CHANNELS.shell.SHOW_IN_FOLDER, async (ctx, path: string) => {
    try {
      const expanded = path.startsWith('~') ? path.replace(/^~/, homedir()) : path
      const absolutePath = resolve(expanded)
      const safePath = await validateFilePath(absolutePath, getWorkspaceAllowedDirs(ctx.workspaceId))
      await requestClientShowInFolder(server, ctx.clientId, safePath)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      deps.platform.logger.error('showInFolder error:', message)
      throw codedFailure(`Failed to show in folder: ${message}`, error)
    }
  })
}
