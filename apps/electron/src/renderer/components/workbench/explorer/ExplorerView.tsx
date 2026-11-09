/**
 * Explorer (gap analysis E2-2, KR-10): the folder tree of the focused chat's working directory in
 * the editor's side panel, with git status on every changed file (and a mark on the folders that
 * contain changes). Folders load as they open; the open folders and the repository's git folder
 * are watched, so the tree and its marks follow the agent's edits, a terminal and git as they
 * happen. A click opens a file in the editor.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useSetAtom } from 'jotai'
import { ChevronDown, ChevronRight, ChevronsDownUp, File, Folder, FolderOpen, GitBranch, RotateCw } from 'lucide-react'
import type { WorkbenchExplorerStatus, WorkbenchGitDecoration } from '@nexgile/shared/protocol'
import { cn } from '@/lib/utils'
import { getPathBasename } from '@/lib/platform'
import { updateWorkbenchAtom } from '@/atoms/workbench'
import { useAppShellContext } from '@/context/AppShellContext'
import { makeFileTab, openTab } from '../workbench-state'
import type { SideViewProps } from '../side-views'
import {
  DECORATION_COLOR,
  DECORATION_LETTER,
  folderDecorations,
  normalizeRoot,
  opensInPreview,
  relativeToRoot,
  treeKeyMove,
  visibleRows,
  type ExplorerRow,
  type FolderState,
  type TreeKey,
} from './explorer-tree'
import { EXPLORER_FOCUS_EVENT, takeExplorerFocusRequest } from './focus-request'

/** How often git status refreshes while the window has focus (changes in closed folders) */
export const EXPLORER_STATUS_POLL_MS = 4_000

/** Open folders per explorer folder, kept while the view is hidden or switched */
const expandedByRoot = new Map<string, Set<string>>()

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '')
}

function rowId(path: string): string {
  return `explorer-row-${encodeURIComponent(path).replace(/%/g, '_')}`
}

export default function ExplorerView({ root: rawRoot }: SideViewProps) {
  const { t } = useTranslation()
  const update = useSetAtom(updateWorkbenchAtom)
  const { onOpenFile } = useAppShellContext()
  const root = rawRoot ? normalizeRoot(rawRoot) : null

  const [folders, setFolders] = React.useState<Map<string, FolderState>>(new Map())
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set(root ? expandedByRoot.get(root) : []))
  const [status, setStatus] = React.useState<WorkbenchExplorerStatus | null>(null)
  const [focusedPath, setFocusedPath] = React.useState<string | null>(null)
  const rootRef = React.useRef(root)
  rootRef.current = root

  // ── Loading ──────────────────────────────────────────────────────────────
  const loadFolder = React.useCallback(async (dir: string, quiet = false) => {
    const forRoot = rootRef.current
    if (!quiet) setFolders(prev => (prev.has(dir) ? prev : new Map(prev).set(dir, 'loading')))
    let next: FolderState
    try {
      next = await window.electronAPI.workbenchReadDirectory(dir)
    } catch (error) {
      next = { error: errorMessage(error) }
    }
    if (rootRef.current !== forRoot) return
    setFolders(prev => new Map(prev).set(dir, next))
  }, [])

  const statusInFlight = React.useRef(false)
  const refreshStatus = React.useCallback(async () => {
    const forRoot = rootRef.current
    if (!forRoot || statusInFlight.current) return
    statusInFlight.current = true
    try {
      const next = await window.electronAPI.workbenchExplorerStatus(forRoot)
      if (rootRef.current === forRoot) setStatus(next)
    } catch (error) {
      if (rootRef.current === forRoot) setStatus({ repo: false, reason: errorMessage(error) })
    } finally {
      statusInFlight.current = false
    }
  }, [])

  // New folder: start over with what was open there before
  React.useEffect(() => {
    setFolders(new Map())
    setStatus(null)
    setFocusedPath(null)
    const open = new Set(root ? expandedByRoot.get(root) : [])
    setExpanded(open)
    if (!root) return
    void loadFolder(root)
    for (const dir of open) void loadFolder(dir)
    void refreshStatus()
  }, [root, loadFolder, refreshStatus])

  React.useEffect(() => {
    if (root) expandedByRoot.set(root, expanded)
  }, [root, expanded])

  // ── Live updates ─────────────────────────────────────────────────────────
  // Watch the folder, its open subfolders and the git folder (stage, commit, checkout).
  const gitDir = status?.repo ? status.gitDir : null
  const watched = React.useMemo(() => {
    if (!root) return []
    return [root, ...[...expanded].filter(dir => relativeToRoot(root, dir) !== null).sort(), ...(gitDir ? [gitDir] : [])]
  }, [root, expanded, gitDir])
  const watchedKey = watched.join('\n')
  React.useEffect(() => {
    void window.electronAPI.workbenchWatchFolders(watched).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedKey])
  React.useEffect(() => () => { void window.electronAPI.workbenchWatchFolders([]).catch(() => {}) }, [])

  const statusTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => {
    const unsubscribe = window.electronAPI.onWorkbenchFoldersChanged((changed) => {
      const current = rootRef.current
      if (!current) return
      for (const dir of changed) {
        if (dir === current || relativeToRoot(current, dir) !== null) void loadFolder(dir, true)
      }
      // Any change can change git status; batch a burst of them into one refresh
      if (statusTimer.current) clearTimeout(statusTimer.current)
      statusTimer.current = setTimeout(() => { void refreshStatus() }, 200)
    })
    return () => {
      unsubscribe()
      if (statusTimer.current) clearTimeout(statusTimer.current)
    }
  }, [loadFolder, refreshStatus])

  // Changes inside closed folders aren't watched: keep their marks current while the window is used
  React.useEffect(() => {
    if (!root) return
    const tick = () => {
      if (document.visibilityState === 'visible' && document.hasFocus()) void refreshStatus()
    }
    const timer = window.setInterval(tick, EXPLORER_STATUS_POLL_MS)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [root, refreshStatus])

  // ── Tree ─────────────────────────────────────────────────────────────────
  const rows = React.useMemo(() => (root ? visibleRows(root, folders, expanded) : []), [root, folders, expanded])
  const files = status?.repo ? status.files : null
  const folderMarks = React.useMemo(() => folderDecorations(files ?? {}), [files])
  const decorationOf = React.useCallback((row: ExplorerRow): WorkbenchGitDecoration | null => {
    if (!root || !files) return null
    const rel = relativeToRoot(root, row.entry.path)
    if (!rel) return null
    return (row.entry.kind === 'directory' ? folderMarks.get(rel) : files[rel]) ?? null
  }, [root, files, folderMarks])

  const toggleFolder = React.useCallback((path: string, open?: boolean) => {
    const willOpen = open ?? !expanded.has(path)
    if (willOpen === expanded.has(path)) return
    // Read it again on opening: it may have changed while closed (closed folders aren't watched)
    if (willOpen) void loadFolder(path)
    setExpanded(prev => {
      const next = new Set(prev)
      if (willOpen) next.add(path)
      else next.delete(path)
      return next
    })
  }, [expanded, loadFolder])

  const openFile = React.useCallback((path: string) => {
    if (opensInPreview(getPathBasename(path))) onOpenFile(path)
    else update(state => openTab(state, makeFileTab(path)))
  }, [onOpenFile, update])

  const activate = React.useCallback((row: ExplorerRow) => {
    setFocusedPath(row.entry.path)
    if (row.entry.kind === 'directory') toggleFolder(row.entry.path)
    else openFile(row.entry.path)
  }, [openFile, toggleFolder])

  const focusRow = React.useCallback((path: string) => {
    setFocusedPath(path)
    requestAnimationFrame(() => document.getElementById(rowId(path))?.focus())
  }, [])

  const tabStopPath = rows.some(r => r.entry.path === focusedPath) ? focusedPath : rows[0]?.entry.path ?? null

  // Show Explorer (Cmd/Ctrl+Shift+E) puts the keyboard in the tree, once it has rows
  const [focusRequests, setFocusRequests] = React.useState(0)
  React.useEffect(() => {
    const onRequest = () => setFocusRequests(n => n + 1)
    window.addEventListener(EXPLORER_FOCUS_EVENT, onRequest)
    return () => window.removeEventListener(EXPLORER_FOCUS_EVENT, onRequest)
  }, [])
  React.useEffect(() => {
    if (!tabStopPath || !takeExplorerFocusRequest()) return
    document.getElementById(rowId(tabStopPath))?.focus()
  }, [tabStopPath, focusRequests])

  const onTreeKeyDown = (e: React.KeyboardEvent) => {
    const index = rows.findIndex(r => r.entry.path === tabStopPath)
    if (e.key === 'Enter' || e.key === ' ') {
      const row = rows[index]
      if (!row) return
      e.preventDefault()
      activate(row)
      return
    }
    const keys: TreeKey[] = ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End']
    if (!keys.includes(e.key as TreeKey)) return
    e.preventDefault()
    const move = treeKeyMove(rows, index, e.key as TreeKey)
    if (!move) return
    if ('focus' in move) focusRow(move.focus)
    else if ('expand' in move) toggleFolder(move.expand, true)
    else toggleFolder(move.collapse, false)
  }

  const statusLabel = (decoration: WorkbenchGitDecoration) => t(`sourceControl.status.${decoration}`)

  // ── Render ───────────────────────────────────────────────────────────────
  const rootState = root ? folders.get(root) : undefined
  const rootName = root ? getPathBasename(root) || root : ''

  return (
    <div className="h-full flex flex-col min-h-0" data-testid="explorer-view">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-separator pl-3 pr-1">
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground" title={root ?? undefined}>
          {root ? rootName : t('workbench.explorer.title')}
        </span>
        {root && (
          <>
            <button
              type="button"
              aria-label={t('workbench.explorer.refresh')}
              title={t('workbench.explorer.refresh')}
              className="p-1 rounded hover:bg-fill-hover text-muted-foreground"
              onClick={() => {
                void loadFolder(root, true)
                for (const dir of expanded) void loadFolder(dir, true)
                void refreshStatus()
              }}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label={t('workbench.explorer.collapseAll')}
              title={t('workbench.explorer.collapseAll')}
              className="p-1 rounded hover:bg-fill-hover text-muted-foreground"
              disabled={expanded.size === 0}
              onClick={() => setExpanded(new Set())}
            >
              <ChevronsDownUp className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>

      {!root && (
        <p className="p-4 text-xs text-muted-foreground">{t('workbench.explorer.noFolder')}</p>
      )}
      {root && rootState && rootState !== 'loading' && 'error' in rootState && (
        <p role="alert" className="p-4 text-xs text-destructive break-words">{t('workbench.explorer.readFailed', { error: rootState.error })}</p>
      )}
      {root && rootState && rootState !== 'loading' && !('error' in rootState) && rows.length === 0 && (
        <p className="p-4 text-xs text-muted-foreground">{t('workbench.explorer.emptyFolder')}</p>
      )}

      {rows.length > 0 && (
        <div
          role="tree"
          aria-label={t('workbench.explorer.treeLabel', { name: rootName })}
          className="flex-1 min-h-0 overflow-auto py-1 text-[13px]"
          onKeyDown={onTreeKeyDown}
        >
          {rows.map((row) => {
            const { entry } = row
            const decoration = decorationOf(row)
            const isDir = entry.kind === 'directory'
            const Icon = isDir ? (row.expanded ? FolderOpen : Folder) : File
            const Chevron = row.expanded ? ChevronDown : ChevronRight
            const label = decoration ? `${entry.name}, ${statusLabel(decoration)}` : entry.name
            return (
              <React.Fragment key={entry.path}>
                <div
                  id={rowId(entry.path)}
                  role="treeitem"
                  aria-level={row.level}
                  aria-expanded={isDir ? !!row.expanded : undefined}
                  aria-selected={entry.path === focusedPath}
                  aria-label={label}
                  aria-busy={row.loading || undefined}
                  tabIndex={entry.path === tabStopPath ? 0 : -1}
                  title={entry.path}
                  data-path={entry.path}
                  data-git-status={decoration ?? undefined}
                  data-ignored={entry.ignored ? '' : undefined}
                  className={cn(
                    'flex h-[22px] cursor-pointer select-none items-center gap-1 pr-2 -outline-offset-2 hover:bg-fill-hover',
                    entry.path === focusedPath && 'bg-fill-hover',
                    entry.ignored && 'opacity-50',
                  )}
                  style={{ paddingLeft: 6 + (row.level - 1) * 12 }}
                  onFocus={() => setFocusedPath(entry.path)}
                  onClick={() => activate(row)}
                >
                  {isDir
                    ? <Chevron className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    : <span className="w-3.5 shrink-0" aria-hidden />}
                  <Icon className={cn('h-3.5 w-3.5 shrink-0', isDir ? 'text-accent/80' : 'text-muted-foreground')} aria-hidden />
                  <span className={cn('min-w-0 flex-1 truncate', decoration && DECORATION_COLOR[decoration], entry.isSymlink && 'italic')}>
                    {entry.name}
                  </span>
                  {decoration && (
                    isDir
                      ? <span aria-hidden className={cn('mr-1 h-1.5 w-1.5 shrink-0 rounded-full bg-current', DECORATION_COLOR[decoration])} />
                      : <span aria-hidden className={cn('w-3 shrink-0 text-center text-[11px] font-semibold', DECORATION_COLOR[decoration])}>{DECORATION_LETTER[decoration]}</span>
                  )}
                </div>
                {row.error && (
                  <div role="none" className="truncate py-0.5 text-[11px] text-destructive" style={{ paddingLeft: 6 + row.level * 12 + 18 }}>
                    {t('workbench.explorer.readFailed', { error: row.error })}
                  </div>
                )}
                {row.truncated && (
                  <div role="none" className="truncate py-0.5 text-[11px] text-muted-foreground" style={{ paddingLeft: 6 + row.level * 12 + 18 }}>
                    {t('workbench.explorer.truncated')}
                  </div>
                )}
              </React.Fragment>
            )
          })}
        </div>
      )}

      {rootState && rootState !== 'loading' && !('error' in rootState) && rootState.truncated && (
        <p className="shrink-0 border-t border-separator px-3 py-1 text-[11px] text-muted-foreground">{t('workbench.explorer.truncated')}</p>
      )}
      {status?.repo && (
        <div className="flex h-7 shrink-0 items-center gap-1.5 border-t border-separator px-3 text-[11px] text-muted-foreground" data-testid="explorer-branch">
          <GitBranch className="h-3 w-3 shrink-0" aria-hidden />
          <span className="truncate">{status.branch ?? t('workbench.explorer.detached')}</span>
          {Object.keys(status.files).length > 0 && (
            <span className="ml-auto shrink-0">{t('workbench.explorer.changes', { count: Object.keys(status.files).length })}</span>
          )}
        </div>
      )}
    </div>
  )
}
