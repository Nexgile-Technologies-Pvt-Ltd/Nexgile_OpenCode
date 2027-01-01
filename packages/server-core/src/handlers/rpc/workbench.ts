/**
 * Workbench (code editor) handlers: read and save files for editor tabs, and tell the
 * client when an open file changes on disk (an agent edit, a git checkout, another app).
 *
 * Files are confined to the places a session can legitimately work: the home folder and
 * temp folder (as for other file reads), the workspace's folders, every session's
 * working directory and data folder in the workspace, and the skills, commands and agents
 * outside it that Settings opens (`editor-own-dirs.ts`).
 */

import { stat, mkdir } from 'fs/promises'
import { constants, existsSync, watch, type FSWatcher } from 'fs'
import { spawn } from 'child_process'
import { dirname } from 'path'
import { StringDecoder } from 'string_decoder'
import { resolveBackendHostTooling } from '@nexgile/shared/agent/backend'
import {
  RPC_CHANNELS,
  WORKBENCH_LIST_FILES_LIMIT,
  WORKBENCH_MAX_TEXT_BYTES,
  type WorkbenchDirListing,
  type WorkbenchExplorerStatus,
  type WorkbenchFileList,
  type WorkbenchTextFile,
  type WorkbenchWriteOptions,
  type WorkbenchWriteResult,
} from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import { pushTyped } from '@nexgile/server-core/transport'
import { judgeForPage, makeJudged, openJudged, overwrite } from '../allowed-files'
import { getWorkspaceAllowedDirs, type PlaceJudge, validateFilePath } from '../utils'
import { carryProjectMcpApproval, projectRootOfMcpFile, readProjectMcpState } from '@nexgile/shared/mcp-config/project-files'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { globalEditorDirs, readOnlyEditorDirs } from './editor-own-dirs'
import { isNamedFile } from './named-files'
import { getExplorerStatus, readExplorerDirectory } from '../../services/explorer'
import { formLabel, missingCharacters, readTextBytes, UTF8, writeTextBytes } from '@nexgile/shared/utils/text-file'
import type { HandlerDeps } from '../handler-deps'
import type { RequestContext as HandlerContext } from '../../transport/types'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.workbench.READ_TEXT_FILE,
  RPC_CHANNELS.workbench.WRITE_TEXT_FILE,
  RPC_CHANNELS.workbench.WATCH_FILES,
  RPC_CHANNELS.workbench.READ_DIRECTORY,
  RPC_CHANNELS.workbench.EXPLORER_STATUS,
  RPC_CHANNELS.workbench.WATCH_FOLDERS,
  RPC_CHANNELS.workbench.LIST_FILES,
] as const

/** Most folders one client watches for the explorer (its expanded folders) */
export const MAX_WATCHED_FOLDERS = 300

/** Folders the editor may open files from, for the caller's workspace. */
export function getWorkbenchAllowedDirs(deps: HandlerDeps, workspaceId: string | null | undefined): string[] {
  const dirs = new Set(getWorkspaceAllowedDirs(workspaceId))
  if (workspaceId) {
    for (const session of deps.sessionManager.getSessions(workspaceId)) {
      if (session.workingDirectory) dirs.add(session.workingDirectory)
      // Multi-root (E2-10): every folder of the session
      for (const dir of session.additionalDirectories ?? []) dirs.add(dir)
      if (session.sessionFolderPath) dirs.add(session.sessionFolderPath)
    }
  }
  return [...dirs]
}

/** The same, and the folders outside the workspace whose files Settings opens in the editor. */
export function getEditorFileDirs(deps: HandlerDeps, workspaceId: string | null | undefined, use: 'read' | 'write'): string[] {
  return [...getWorkbenchAllowedDirs(deps, workspaceId), ...globalEditorDirs(), ...(use === 'read' ? readOnlyEditorDirs() : [])]
}

function callerWorkspaceId(ctx: HandlerContext, deps: HandlerDeps): string | null | undefined {
  return ctx.workspaceId ?? (ctx.webContentsId != null ? deps.windowManager?.getWorkspaceForWindow(ctx.webContentsId) : undefined)
}

/** Decide how the editor should treat a file's bytes. Exported for tests. */
export function decodeTextFile(path: string, buffer: Buffer, mtimeMs: number): WorkbenchTextFile {
  const size = buffer.length
  if (size > WORKBENCH_MAX_TEXT_BYTES) {
    return { path, content: '', mtimeMs, size, tooLarge: true, eol: 'LF' }
  }
  const read = readTextBytes(buffer)
  if (!read) return { path, content: '', mtimeMs, size, binary: true, eol: 'LF' }
  const charset = formLabel(read.form)
  return {
    path,
    content: read.text,
    mtimeMs,
    size,
    eol: mostLineEnds(read.text),
    ...(charset ? { charset } : {}),
    ...(read.exact ? {} : { readOnly: true as const }),
  }
}

/** The line ends that most lines have: one stray line must not change all the others at the next save. */
function mostLineEnds(text: string): 'LF' | 'CRLF' {
  const windows = text.split('\r\n').length - 1
  return windows > 0 && windows * 2 >= text.split('\n').length - 1 ? 'CRLF' : 'LF'
}

/** Convert editor text (always LF in Monaco's model value when eol is LF) to the file's style. */
export function encodeTextForEol(content: string, eol: 'LF' | 'CRLF' | undefined): string {
  if (eol !== 'CRLF') return content
  return content.replace(/\r?\n/g, '\r\n')
}

/**
 * Saves the editor's text over the file (inside the caller's folders already; `judge` says it of the open file again), or says why not.
 * The file keeps its character set, its byte order mark and its line ends; a new one is plain UTF-8. Exported for tests.
 */
export async function writeWorkbenchTextFile(path: string, content: string, eol?: 'LF' | 'CRLF', options?: WorkbenchWriteOptions, judge: PlaceJudge = () => {}): Promise<WorkbenchWriteResult> {
  let file = await openJudged(path, judge, constants.O_RDWR).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  try {
    const current = await file?.stat()
    // A file that changed on disk after the editor loaded it: don't overwrite silently.
    if (options?.expectedMtimeMs != null && !options.force && current && Math.abs(current.mtimeMs - options.expectedMtimeMs) > 1) {
      return { ok: false, conflict: true, mtimeMs: current.mtimeMs }
    }
    const before = file ? readTextBytes(await file.readFile()) : null
    const form = before?.form ?? UTF8
    const characters = missingCharacters(content, form)
    if (characters.length > 0 || before?.exact === false) return { ok: false, conflict: false, charset: formLabel(form) ?? 'UTF-8', characters }
    if (!file) {
      await mkdir(dirname(path), { recursive: true })
      file = await makeJudged(path, judge)
    }
    await overwrite(file, writeTextBytes(encodeTextForEol(content, eol), form))
    const info = await file.stat()
    return { ok: true, mtimeMs: info.mtimeMs, size: info.size }
  } finally {
    await file?.close()
  }
}

export interface ListFilesOptions {
  /** ripgrep binary; the listing fails without one */
  rgPath: string | undefined
  /** Most files returned (default WORKBENCH_LIST_FILES_LIMIT) */
  limit?: number
  /** Stop after this long and return what was found, marked truncated (default 10 s) */
  timeoutMs?: number
}

/**
 * Files under `root` for Quick Open, from `rg --files`: what ripgrep would search, so .gitignore,
 * .ignore and .rgignore are respected. Dotfiles are listed (but not `.git`). `root` must be a
 * folder inside `allowedDirs` (see getWorkbenchAllowedDirs). Exported for tests.
 */
export async function listWorkbenchFiles(root: string, allowedDirs: string[], options: ListFilesOptions): Promise<WorkbenchFileList> {
  const safeRoot = await validateFilePath(root, allowedDirs)
  const info = await stat(safeRoot).catch(() => null)
  if (!info?.isDirectory()) throw new Error(`Not a folder: ${root}`)
  const { rgPath } = options
  if (!rgPath || !existsSync(rgPath)) throw new Error('File search is unavailable: ripgrep was not found')
  const limit = Math.max(0, Math.min(options.limit ?? WORKBENCH_LIST_FILES_LIMIT, WORKBENCH_LIST_FILES_LIMIT))

  return new Promise<WorkbenchFileList>((resolve, reject) => {
    const files: string[] = []
    const decoder = new StringDecoder('utf8')
    // ripgrep prints native separators; Quick Open matches on `/`-separated paths.
    const toRelative = (line: string) => (process.platform === 'win32' ? line.replace(/\\/g, '/') : line).replace(/^\.\//, '')
    let truncated = false
    let rest = ''
    let settled = false
    // NUL-separated output, relative to the folder (cwd), never following links out of it.
    const rg = spawn(rgPath, ['--files', '--hidden', '--glob', '!.git', '--no-messages', '-0'], {
      cwd: safeRoot,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      resolve({ root, files, truncated })
    }
    const stop = () => {
      truncated = true
      rg.stdout.removeAllListeners('data')
      rg.kill()
      finish()
    }
    const timer = setTimeout(stop, options.timeoutMs ?? 10_000)
    rg.stdout.on('data', (chunk: Buffer) => {
      const parts = (rest + decoder.write(chunk)).split('\0')
      rest = parts.pop() ?? ''
      for (const part of parts) {
        if (!part) continue
        if (files.length >= limit) {
          stop()
          return
        }
        files.push(toRelative(part))
      }
    })
    rg.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    // 0: files found; 1: none found; 2: some folders were unreadable (the rest is still listed).
    rg.on('close', () => {
      if (settled) return
      rest += decoder.end()
      if (rest && files.length < limit) files.push(toRelative(rest))
      else if (rest) truncated = true
      finish()
    })
  })
}

interface ClientWatchState {
  watchers: Map<string, FSWatcher>
  pending: Set<string>
  timer: ReturnType<typeof setTimeout> | null
}

const clientWatches = new Map<string, ClientWatchState>()
/** The explorer's folder watches, per client (separate from the open files' watches) */
const clientFolderWatches = new Map<string, ClientWatchState>()

function closeWatchState(watches: Map<string, ClientWatchState>, clientId: string): void {
  const state = watches.get(clientId)
  if (!state) return
  for (const watcher of state.watchers.values()) watcher.close()
  if (state.timer) clearTimeout(state.timer)
  watches.delete(clientId)
}

export function cleanupWorkbenchWatchForClient(clientId: string): void {
  closeWatchState(clientWatches, clientId)
  closeWatchState(clientFolderWatches, clientId)
}

export function registerWorkbenchHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  server.handle(RPC_CHANNELS.workbench.READ_TEXT_FILE, async (ctx, path: string): Promise<WorkbenchTextFile> => {
    const dirs = getEditorFileDirs(deps, callerWorkspaceId(ctx, deps), 'read')
    const allowed = isNamedFile(path) ? [...dirs, dirname(path)] : dirs
    const safePath = await validateFilePath(path, allowed)
    const file = await openJudged(safePath, await judgeForPage(allowed))
    try {
      const info = await file.stat()
      if (!info.isFile()) throw new Error(`Not a file: ${path}`)
      if (info.size > WORKBENCH_MAX_TEXT_BYTES) {
        return { path: safePath, content: '', mtimeMs: info.mtimeMs, size: info.size, tooLarge: true, eol: 'LF' }
      }
      return decodeTextFile(safePath, await file.readFile(), info.mtimeMs)
    } finally {
      await file.close()
    }
  })

  server.handle(
    RPC_CHANNELS.workbench.WRITE_TEXT_FILE,
    async (ctx, path: string, content: string, eol?: 'LF' | 'CRLF', options?: WorkbenchWriteOptions): Promise<WorkbenchWriteResult> => {
      const allowed = getEditorFileDirs(deps, callerWorkspaceId(ctx, deps), 'write')
      const safePath = await validateFilePath(path, allowed)
      // The user's own edit of a project's .nexgile/mcp.json keeps its approval (MCP-03).
      const mcpProjectRoot = projectRootOfMcpFile(safePath)
      const mcpBefore = mcpProjectRoot ? readProjectMcpState(mcpProjectRoot) : null
      const saved = await writeWorkbenchTextFile(safePath, content, eol, options, await judgeForPage(allowed))
      if (!saved.ok) return saved
      log.info('[workbench] saved', safePath)
      if (mcpProjectRoot && mcpBefore) {
        try {
          if (carryProjectMcpApproval(mcpProjectRoot, mcpBefore)) log.info('[workbench] project MCP approval kept for', mcpProjectRoot)
          const workspace = getWorkspaceByNameOrId(callerWorkspaceId(ctx, deps) ?? '')
          if (workspace) await deps.sessionManager.syncProjectMcp(workspace.id, workspace.rootPath, mcpProjectRoot)
        } catch (error) {
          log.warn('[workbench] project MCP sync after save failed:', error)
        }
      }
      return saved
    },
  )

  server.handle(RPC_CHANNELS.workbench.LIST_FILES, async (ctx, root: string): Promise<WorkbenchFileList> => {
    if (typeof root !== 'string' || !root) throw new Error('A folder is required')
    const { ripgrepPath } = resolveBackendHostTooling({
      hostRuntime: {
        appRootPath: deps.platform.appRootPath,
        resourcesPath: deps.platform.resourcesPath,
        isPackaged: deps.platform.isPackaged,
      },
    })
    return listWorkbenchFiles(root, getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps)), { rgPath: ripgrepPath })
  })

  // Watch the files open in the caller's editor tabs. Each call replaces the set.
  server.handle(RPC_CHANNELS.workbench.WATCH_FILES, async (ctx, paths: string[]) => {
    const clientId = ctx.clientId
    const allowed = getEditorFileDirs(deps, callerWorkspaceId(ctx, deps), 'read')
    let state = clientWatches.get(clientId)
    if (!state) {
      state = { watchers: new Map(), pending: new Set(), timer: null }
      clientWatches.set(clientId, state)
    }
    const wanted = new Set<string>()
    for (const path of Array.isArray(paths) ? paths.slice(0, 200) : []) {
      try {
        wanted.add(await validateFilePath(path, allowed))
      } catch {
        // Not allowed or malformed: just don't watch it.
      }
    }
    for (const [path, watcher] of state.watchers) {
      if (!wanted.has(path)) {
        watcher.close()
        state.watchers.delete(path)
      }
    }
    const current = state
    const watchPath = (path: string): void => {
      try {
        const watcher = watch(path, { persistent: false }, () => {
          current.pending.add(path)
          if (current.timer) clearTimeout(current.timer)
          current.timer = setTimeout(() => {
            const changed = [...current.pending]
            current.pending.clear()
            current.timer = null
            // Editors and agents often replace files (rename over), which ends a file watch: watch the path anew, and
            // before the client hears of the change, or it misses the one that comes while it reads the file.
            for (const p of changed) {
              const ended = current.watchers.get(p)
              if (!ended) continue
              ended.close()
              current.watchers.delete(p)
              watchPath(p)
            }
            pushTyped(server, RPC_CHANNELS.workbench.FILES_CHANGED, { to: 'client', clientId }, changed)
          }, 120)
        })
        watcher.on('error', () => {
          watcher.close()
          if (current.watchers.get(path) === watcher) current.watchers.delete(path)
        })
        current.watchers.set(path, watcher)
      } catch {
        // File does not exist (yet): nothing to watch. The client sends its set again after reading a changed file.
      }
    }
    for (const path of wanted) if (!current.watchers.has(path)) watchPath(path)
  })

  // Explorer: list one folder of the tree.
  server.handle(RPC_CHANNELS.workbench.READ_DIRECTORY, async (ctx, dir: string): Promise<WorkbenchDirListing> => {
    await validateFilePath(dir, getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps)))
    return readExplorerDirectory(dir)
  })

  // Explorer: git status of the changed files under the explorer's folder.
  server.handle(RPC_CHANNELS.workbench.EXPLORER_STATUS, async (ctx, root: string): Promise<WorkbenchExplorerStatus> => {
    await validateFilePath(root, getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps)))
    return getExplorerStatus(root)
  })

  // Explorer: watch the expanded folders (and the repository's git folder) without recursing, so
  // a large tree (node_modules…) costs nothing until it is opened. Each call replaces the set.
  server.handle(RPC_CHANNELS.workbench.WATCH_FOLDERS, async (ctx, folders: string[]) => {
    const clientId = ctx.clientId
    const allowed = getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps))
    let state = clientFolderWatches.get(clientId)
    if (!state) {
      state = { watchers: new Map(), pending: new Set(), timer: null }
      clientFolderWatches.set(clientId, state)
    }
    const wanted = new Set<string>()
    for (const folder of Array.isArray(folders) ? folders.slice(0, MAX_WATCHED_FOLDERS) : []) {
      if (typeof folder !== 'string') continue
      try {
        await validateFilePath(folder, allowed)
        // Keyed by the path the client sent, so the push names folders the way the tree does
        wanted.add(folder)
      } catch {
        // Not allowed or malformed: just don't watch it.
      }
    }
    for (const [folder, watcher] of state.watchers) {
      if (!wanted.has(folder)) {
        watcher.close()
        state.watchers.delete(folder)
      }
    }
    const current = state
    for (const folder of wanted) {
      if (current.watchers.has(folder)) continue
      try {
        const watcher = watch(folder, { persistent: false }, () => {
          current.pending.add(folder)
          if (current.timer) clearTimeout(current.timer)
          current.timer = setTimeout(() => {
            const changed = [...current.pending]
            current.pending.clear()
            current.timer = null
            pushTyped(server, RPC_CHANNELS.workbench.FOLDERS_CHANGED, { to: 'client', clientId }, changed)
          }, 150)
        })
        watcher.on('error', () => {
          watcher.close()
          current.watchers.delete(folder)
        })
        current.watchers.set(folder, watcher)
      } catch {
        // Folder does not exist (any more): nothing to watch.
      }
    }
  })
}
