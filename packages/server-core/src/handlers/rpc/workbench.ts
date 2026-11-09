/**
 * Workbench (code editor) handlers: read and save files for editor tabs, and tell the
 * client when an open file changes on disk (an agent edit, a git checkout, another app).
 *
 * Files are confined to the places a session can legitimately work: the home folder and
 * temp folder (as for other file reads), the workspace's folders, and every session's
 * working directory and data folder in the workspace.
 */

import { readFile, writeFile, stat, mkdir } from 'fs/promises'
import { watch, type FSWatcher } from 'fs'
import { dirname } from 'path'
import {
  RPC_CHANNELS,
  WORKBENCH_MAX_TEXT_BYTES,
  type WorkbenchDirListing,
  type WorkbenchExplorerStatus,
  type WorkbenchTextFile,
  type WorkbenchWriteOptions,
  type WorkbenchWriteResult,
} from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import { pushTyped } from '@nexgile/server-core/transport'
import { getWorkspaceAllowedDirs, validateFilePath } from '../utils'
import { getExplorerStatus, readExplorerDirectory } from '../../services/explorer'
import type { HandlerDeps } from '../handler-deps'
import type { RequestContext as HandlerContext } from '../../transport/types'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.workbench.READ_TEXT_FILE,
  RPC_CHANNELS.workbench.WRITE_TEXT_FILE,
  RPC_CHANNELS.workbench.WATCH_FILES,
  RPC_CHANNELS.workbench.READ_DIRECTORY,
  RPC_CHANNELS.workbench.EXPLORER_STATUS,
  RPC_CHANNELS.workbench.WATCH_FOLDERS,
] as const

/** Most folders one client watches for the explorer (its expanded folders) */
export const MAX_WATCHED_FOLDERS = 300

/** Folders the editor may open files from, for the caller's workspace. */
export function getWorkbenchAllowedDirs(deps: HandlerDeps, workspaceId: string | null | undefined): string[] {
  const dirs = new Set(getWorkspaceAllowedDirs(workspaceId))
  if (workspaceId) {
    for (const session of deps.sessionManager.getSessions(workspaceId)) {
      if (session.workingDirectory) dirs.add(session.workingDirectory)
      if (session.sessionFolderPath) dirs.add(session.sessionFolderPath)
    }
  }
  return [...dirs]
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
  // A NUL byte in the first 8 KB is the same heuristic git uses for "binary".
  const head = buffer.subarray(0, 8192)
  if (head.includes(0)) {
    return { path, content: '', mtimeMs, size, binary: true, eol: 'LF' }
  }
  let content = buffer.toString('utf-8')
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1)
  const eol = /\r\n/.test(content) ? 'CRLF' : 'LF'
  return { path, content, mtimeMs, size, eol }
}

/** Convert editor text (always LF in Monaco's model value when eol is LF) to the file's style. */
export function encodeTextForEol(content: string, eol: 'LF' | 'CRLF' | undefined): string {
  if (eol !== 'CRLF') return content
  return content.replace(/\r?\n/g, '\r\n')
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
    const safePath = await validateFilePath(path, getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps)))
    const info = await stat(safePath)
    if (!info.isFile()) throw new Error(`Not a file: ${path}`)
    if (info.size > WORKBENCH_MAX_TEXT_BYTES) {
      return { path: safePath, content: '', mtimeMs: info.mtimeMs, size: info.size, tooLarge: true, eol: 'LF' }
    }
    const buffer = await readFile(safePath)
    return decodeTextFile(safePath, buffer, info.mtimeMs)
  })

  server.handle(
    RPC_CHANNELS.workbench.WRITE_TEXT_FILE,
    async (ctx, path: string, content: string, eol?: 'LF' | 'CRLF', options?: WorkbenchWriteOptions): Promise<WorkbenchWriteResult> => {
      const safePath = await validateFilePath(path, getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps)))
      if (options?.expectedMtimeMs != null && !options.force) {
        const current = await stat(safePath).catch(() => null)
        // A file that changed on disk after the editor loaded it: don't overwrite silently.
        if (current && Math.abs(current.mtimeMs - options.expectedMtimeMs) > 1) {
          return { ok: false, conflict: true, mtimeMs: current.mtimeMs }
        }
      }
      await mkdir(dirname(safePath), { recursive: true })
      await writeFile(safePath, encodeTextForEol(content, eol), 'utf-8')
      const info = await stat(safePath)
      log.info('[workbench] saved', safePath)
      return { ok: true, mtimeMs: info.mtimeMs, size: info.size }
    },
  )

  // Watch the files open in the caller's editor tabs. Each call replaces the set.
  server.handle(RPC_CHANNELS.workbench.WATCH_FILES, async (ctx, paths: string[]) => {
    const clientId = ctx.clientId
    const allowed = getWorkbenchAllowedDirs(deps, callerWorkspaceId(ctx, deps))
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
    for (const path of wanted) {
      if (current.watchers.has(path)) continue
      try {
        // Watch the file itself; editors and agents often replace files (rename over), which
        // ends a file watch, so the client re-sends its set after reloading a changed file.
        const watcher = watch(path, { persistent: false }, () => {
          current.pending.add(path)
          if (current.timer) clearTimeout(current.timer)
          current.timer = setTimeout(() => {
            const changed = [...current.pending]
            current.pending.clear()
            current.timer = null
            // Drop watchers whose file was replaced so the next WATCH_FILES re-attaches them.
            for (const p of changed) {
              current.watchers.get(p)?.close()
              current.watchers.delete(p)
            }
            pushTyped(server, RPC_CHANNELS.workbench.FILES_CHANGED, { to: 'client', clientId }, changed)
          }, 120)
        })
        watcher.on('error', () => {
          watcher.close()
          current.watchers.delete(path)
        })
        current.watchers.set(path, watcher)
      } catch {
        // File does not exist (yet): nothing to watch.
      }
    }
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
