/**
 * Explorer (gap analysis E2-2, KR-10): the folder tree of the focused chat's working directory in
 * the editor's side panel, with git status on every changed file (and a mark on the folders that
 * contain changes). Folders load as they open; the open folders and the repository's git folder
 * are watched, so the tree and its marks follow the agent's edits, a terminal and git as they
 * happen. A click opens a file in the editor.
 *
 * Multi-root sessions (E2-10): with more than one folder, each folder is a top-level node of the
 * tree (as in a VS Code multi-root workspace) with its own git marks and branch.
 *
 * In the browser, files of the person's computer are added to a folder here (SHW-8): with the button, or dropped on the folder.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useSetAtom } from 'jotai'
import { ChevronDown, ChevronRight, ChevronsDownUp, File, FilePlus2, Folder, FolderOpen, GitBranch, RotateCw } from 'lucide-react'
import { toast } from 'sonner'
import type { WorkbenchExplorerStatus, WorkbenchGitDecoration } from '@nexgile/shared/protocol'
import { openFolderAround } from '@nexgile/shared/utils/closed-folders'
import { cn } from '@/lib/utils'
import { getPathBasename } from '@/lib/platform'
import { updateWorkbenchAtom } from '@/atoms/workbench'
import { useAppShellContext } from '@/context/AppShellContext'
import { newOrder, type Order } from '@/hooks/useInOrder'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import { fileErrorText } from '@/lib/file-error'
import { makeFileTab, openTab } from '../workbench-state'
import type { SideViewProps } from '../side-views'
import {
  DECORATION_COLOR,
  DECORATION_LETTER,
  folderDecorations,
  multiRootRows,
  normalizeRoot,
  opensInPreview,
  relativeToRoot,
  treeKeyMove,
  visibleRows,
  type ExplorerRow,
  type FolderState,
  type TreeKey,
} from './explorer-tree'
import { ExplorerMenu } from './ExplorerMenu'
import { FileUploads, RoomLine } from './FileUploads'
import { droppedFiles, holdsFiles, useFileUploads } from './file-uploads'
import { EXPLORER_FOCUS_EVENT, takeExplorerFocusRequest } from './focus-request'

/** How often git status refreshes while the window has focus (changes in closed folders) */
export const EXPLORER_STATUS_POLL_MS = 4_000

/** Open folders per explorer folder (or set of folders), kept while the view is hidden or switched */
const expandedByRoot = new Map<string, Set<string>>()

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '')
}

function rowId(path: string): string {
  return `explorer-row-${encodeURIComponent(path).replace(/%/g, '_')}`
}

/** Folders open when a tree is first shown: a multi-root tree shows each folder open */
function initialExpanded(roots: string[], key: string): Set<string> {
  const saved = expandedByRoot.get(key)
  if (saved) return new Set(saved)
  return new Set(roots.length > 1 ? roots : [])
}

/** The session folder that holds `path` */
function rootOf(roots: string[], path: string): string | null {
  let best: string | null = null
  for (const root of roots) {
    if (relativeToRoot(root, path) !== null && (!best || root.length > best.length)) best = root
  }
  return best
}

export default function ExplorerView({ root: rawRoot, roots: rawRoots }: SideViewProps) {
  const { t } = useTranslation()
  const update = useSetAtom(updateWorkbenchAtom)
  const { onOpenFile } = useAppShellContext()
  const rootsKey = (rawRoots?.length ? rawRoots : rawRoot ? [rawRoot] : []).map(normalizeRoot).join('\n')
  const roots = React.useMemo(() => (rootsKey ? rootsKey.split('\n') : []), [rootsKey])
  const root = roots[0] ?? null
  const multi = roots.length > 1

  const [folders, setFolders] = React.useState<Map<string, FolderState>>(new Map())
  const [expanded, setExpanded] = React.useState<Set<string>>(() => initialExpanded(roots, rootsKey))
  const [statuses, setStatuses] = React.useState<ReadonlyMap<string, WorkbenchExplorerStatus>>(new Map())
  const status = root ? statuses.get(root) ?? null : null
  const [focusedPath, setFocusedPath] = React.useState<string | null>(null)
  const rootRef = React.useRef(rootsKey)
  rootRef.current = rootsKey

  // ── Loading ──────────────────────────────────────────────────────────────
  /** Which answers about each folder may still be shown: a file that is made while a folder is read makes it be read again. */
  const orders = React.useRef(new Map<string, Order>())
  const loadFolder = React.useCallback(async (dir: string, quiet = false) => {
    const forRoot = rootRef.current
    const order = orders.current.get(dir) ?? newOrder()
    orders.current.set(dir, order)
    const isToShow = order.begin()
    if (!quiet) setFolders(prev => (prev.has(dir) ? prev : new Map(prev).set(dir, 'loading')))
    let next: FolderState
    try {
      next = await window.electronAPI.workbenchReadDirectory(dir)
    } catch (error) {
      next = { error: errorMessage(error) }
    }
    if (rootRef.current !== forRoot || !isToShow()) return
    setFolders(prev => new Map(prev).set(dir, next))
  }, [])

  /** The reading of git's status that is on its way, and whether something changed since it began. */
  const statusReading = React.useRef<{ roots: string; isToRepeat: boolean } | null>(null)
  const refreshStatus = React.useCallback(async (isPoll = false) => {
    const forRoots = rootRef.current
    if (!forRoots) return
    // Git can take seconds in a large folder: one reading at a time, and once more for what changed meanwhile
    if (statusReading.current?.roots === forRoots) {
      if (!isPoll) statusReading.current.isToRepeat = true
      return
    }
    const reading = { roots: forRoots, isToRepeat: false }
    statusReading.current = reading
    try {
      // One status per session folder (each may be its own repository)
      const entries = await Promise.all(forRoots.split('\n').map(async (dir): Promise<[string, WorkbenchExplorerStatus]> => {
        try {
          return [dir, await window.electronAPI.workbenchExplorerStatus(dir)]
        } catch (error) {
          return [dir, { repo: false, reason: errorMessage(error) }]
        }
      }))
      if (rootRef.current === forRoots) setStatuses(new Map(entries))
    } finally {
      if (statusReading.current === reading) statusReading.current = null
    }
    if (reading.isToRepeat && rootRef.current === forRoots) void refreshStatus()
  }, [])

  // New folder(s): start over with what was open there before
  React.useEffect(() => {
    setFolders(new Map())
    setStatuses(new Map())
    setFocusedPath(null)
    const open = initialExpanded(roots, rootsKey)
    setExpanded(open)
    if (roots.length === 0) return
    for (const dir of roots) void loadFolder(dir)
    for (const dir of open) if (!roots.includes(dir)) void loadFolder(dir)
    void refreshStatus()
  }, [roots, rootsKey, loadFolder, refreshStatus])

  React.useEffect(() => {
    if (rootsKey) expandedByRoot.set(rootsKey, expanded)
  }, [rootsKey, expanded])

  // ── Live updates ─────────────────────────────────────────────────────────
  // Watch the folder(s), their open subfolders and the git folders (stage, commit, checkout).
  const gitDirs = [...new Set([...statuses.values()].flatMap(s => (s.repo ? [s.gitDir] : [])))].sort().join('\n')
  const watched = React.useMemo(() => {
    if (roots.length === 0) return []
    const open = [...expanded].filter(dir => !roots.includes(dir) && rootOf(roots, dir) !== null).sort()
    return [...roots, ...open, ...(gitDirs ? gitDirs.split('\n') : [])]
  }, [roots, expanded, gitDirs])
  const watchedKey = watched.join('\n')
  const reconnects = useReconnectCount()
  React.useEffect(() => {
    void window.electronAPI.workbenchWatchFolders(watched).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedKey, reconnects])
  // Nobody said what changed while the connection was lost
  const openFoldersRef = React.useRef(watched)
  openFoldersRef.current = watched
  React.useEffect(() => {
    if (reconnects === 0) return
    const current = rootRef.current.split('\n').filter(Boolean)
    for (const dir of openFoldersRef.current) if (rootOf(current, dir) !== null) void loadFolder(dir, true)
    void refreshStatus()
  }, [reconnects, loadFolder, refreshStatus])
  React.useEffect(() => () => { void window.electronAPI.workbenchWatchFolders([]).catch(() => {}) }, [])

  const statusTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => {
    const unsubscribe = window.electronAPI.onWorkbenchFoldersChanged((changed) => {
      const current = rootRef.current
      if (!current) return
      const currentRoots = current.split('\n')
      for (const dir of changed) {
        if (rootOf(currentRoots, dir) !== null) void loadFolder(dir, true)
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
      if (document.visibilityState === 'visible' && document.hasFocus()) void refreshStatus(true)
    }
    const timer = window.setInterval(tick, EXPLORER_STATUS_POLL_MS)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [root, refreshStatus])

  // ── Tree ─────────────────────────────────────────────────────────────────
  const rows = React.useMemo(
    () => (multi ? multiRootRows(roots, folders, expanded) : root ? visibleRows(root, folders, expanded) : []),
    [multi, roots, root, folders, expanded],
  )
  // Git marks per session folder (each is relative to its own folder)
  const folderMarks = React.useMemo(() => {
    const marks = new Map<string, Map<string, WorkbenchGitDecoration>>()
    for (const [dir, s] of statuses) if (s.repo) marks.set(dir, folderDecorations(s.files))
    return marks
  }, [statuses])
  const decorationOf = React.useCallback((row: ExplorerRow): WorkbenchGitDecoration | null => {
    const rowRoot = row.root ?? root
    if (!rowRoot || row.isRoot) return null
    const rowStatus = statuses.get(rowRoot)
    if (!rowStatus?.repo) return null
    const rel = relativeToRoot(rowRoot, row.entry.path)
    if (!rel) return null
    return (row.entry.kind === 'directory' ? folderMarks.get(rowRoot)?.get(rel) : rowStatus.files[rel]) ?? null
  }, [root, statuses, folderMarks])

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

  /** What **Open in VS Code** opens for a row: a folder itself, a file in the folder of the session that it is in. */
  const placeOf = (path: string) => {
    const row = rows.find(one => one.entry.path === path)
    if (!row) return null
    const folder = row.entry.kind === 'directory' ? path : row.root ?? root
    return folder === null ? null : { folder, ...(row.entry.kind !== 'directory' && { file: path }) }
  }

  // ── Files of the person's computer (SHW-8, only in the browser) ───────────
  const uploads = useFileUploads()
  const chooser = React.useRef<HTMLInputElement>(null)
  /** The folder that files go to: the one of the row, or the first folder of the chat. `.git` and `.nexgile` take none: the folder around them does. */
  const folderOf = (path: string | null): string | null => {
    const row = path === null ? undefined : rows.find(one => one.entry.path === path)
    if (!row) return root
    const cut = row.entry.kind === 'directory' ? path!.length : Math.max(path!.lastIndexOf('/'), path!.lastIndexOf('\\'))
    return cut > 0 ? openFolderAround(row.root ?? root ?? '', path!.slice(0, cut)) : root
  }
  const addFolder = folderOf(focusedPath)
  const addTo = (folder: string | null, files: readonly File[]) => {
    if (!uploads || !folder || files.length === 0) return
    uploads.host.add(folder, files)
    if (folder !== root) toggleFolder(folder, true)
  }
  const [dropFolder, setDropFolder] = React.useState<string | null>(null)
  const dragDepth = React.useRef(0)
  const dropProps = uploads?.canAdd && root ? {
    onDragEnter: (event: React.DragEvent) => {
      if (!holdsFiles(event.dataTransfer)) return
      dragDepth.current++
      event.preventDefault()
    },
    onDragOver: (event: React.DragEvent) => {
      if (!holdsFiles(event.dataTransfer)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      setDropFolder(folderOf((event.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path ?? null))
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!holdsFiles(event.dataTransfer)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDropFolder(null)
    },
    onDrop: (event: React.DragEvent) => {
      if (!holdsFiles(event.dataTransfer)) return
      event.preventDefault()
      dragDepth.current = 0
      setDropFolder(null)
      const { files, hasFolders } = droppedFiles(event.dataTransfer)
      if (hasFolders) toast.error(t('workbench.explorer.add.folders'))
      addTo(folderOf((event.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path ?? null), files)
    },
  } : {}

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
  const rootState = root && !multi ? folders.get(root) : undefined
  const rootName = multi ? t('workbench.explorer.sessionFolders') : root ? getPathBasename(root) || root : ''

  return (
    <div className="relative h-full flex flex-col min-h-0" data-testid="explorer-view" {...dropProps}>
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-separator pl-3 pr-1">
        <span className="min-w-0 flex-1 truncate text-[0.6875rem] font-semibold uppercase tracking-wide text-muted-foreground" title={multi ? roots.join('\n') : root ?? undefined}>
          {root ? rootName : t('workbench.explorer.title')}
        </span>
        {root && (
          <>
            {uploads?.canAdd && addFolder && (
              <>
                <button
                  type="button"
                  aria-label={t('workbench.explorer.add.filesTo', { folder: getPathBasename(addFolder) || addFolder })}
                  title={t('workbench.explorer.add.filesTo', { folder: getPathBasename(addFolder) || addFolder })}
                  className="p-1 rounded hover:bg-fill-hover text-muted-foreground"
                  onClick={() => chooser.current?.click()}
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                </button>
                <input
                  ref={chooser}
                  type="file"
                  multiple
                  className="hidden"
                  tabIndex={-1}
                  aria-hidden="true"
                  data-testid="explorer-files"
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])]
                    event.target.value = ''
                    addTo(addFolder, files)
                  }}
                />
              </>
            )}
            <button
              type="button"
              aria-label={t('workbench.explorer.refresh')}
              title={t('workbench.explorer.refresh')}
              className="p-1 rounded hover:bg-fill-hover text-muted-foreground"
              onClick={() => {
                for (const dir of roots) void loadFolder(dir, true)
                for (const dir of expanded) if (!roots.includes(dir)) void loadFolder(dir, true)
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

      {uploads && uploads.uploads.length > 0 && <FileUploads uploads={uploads.uploads} room={uploads.room} host={uploads.host} />}
      {dropFolder && (
        <p role="status" className="pointer-events-none absolute inset-x-2 bottom-2 z-10 rounded-md bg-accent-solid px-3 py-1.5 text-center text-xs font-medium text-on-accent">
          {t('workbench.explorer.add.dropTo', { folder: getPathBasename(dropFolder) || dropFolder })}
        </p>
      )}
      {!root && (
        <p className="pane-empty p-4 text-xs text-muted-foreground">{t('workbench.explorer.noFolder')}</p>
      )}
      {root && rootState && rootState !== 'loading' && 'error' in rootState && (
        <p role="alert" className="p-4 text-xs text-destructive break-words">{t('workbench.explorer.readFailed', { error: fileErrorText(t, rootState.error, root) })}</p>
      )}
      {root && rootState && rootState !== 'loading' && !('error' in rootState) && rows.length === 0 && (
        <p className="pane-empty p-4 text-xs text-muted-foreground">{t('workbench.explorer.emptyFolder')}</p>
      )}

      {rows.length > 0 && (
        <ExplorerMenu placeOf={placeOf}>
          <div
            role="tree"
            aria-label={t('workbench.explorer.treeLabel', { name: rootName })}
            className="flex-1 min-h-0 overflow-auto py-1 text-[0.8125rem]"
            onKeyDown={onTreeKeyDown}
          >
            {rows.map((row) => {
              const { entry } = row
              const decoration = decorationOf(row)
              const isDir = entry.kind === 'directory'
              const Icon = isDir ? (row.expanded ? FolderOpen : Folder) : File
              const Chevron = row.expanded ? ChevronDown : ChevronRight
              const rootStatus = row.isRoot ? statuses.get(entry.path) : undefined
              const rootBranch = rootStatus?.repo ? rootStatus.branch ?? t('workbench.explorer.detached') : null
              // Every row is named by its text: a root "app (session folder)", a changed file "index.ts, Modified"
              // (the words are for screen readers, the capitals and the letter beside the name are not)
              const rootLabel = row.isRoot ? t('workbench.explorer.rootLabel', { name: entry.name }) : undefined
              const spokenName = rootLabel ?? (decoration ? `${entry.name}, ${statusLabel(decoration)}` : undefined)
              return (
                <React.Fragment key={entry.path}>
                  <div
                    id={rowId(entry.path)}
                    role="treeitem"
                    aria-level={row.level}
                    aria-expanded={isDir ? !!row.expanded : undefined}
                    aria-selected={entry.path === focusedPath}
                    aria-busy={row.loading || undefined}
                    tabIndex={entry.path === tabStopPath ? 0 : -1}
                    title={entry.path}
                    data-path={entry.path}
                    data-root={row.isRoot ? '' : undefined}
                    data-git-status={decoration ?? undefined}
                    data-ignored={entry.ignored ? '' : undefined}
                    className={cn(
                      'flex h-[22px] cursor-pointer select-none items-center gap-1 pr-2 -outline-offset-2 hover:bg-fill-hover',
                      entry.path === focusedPath && 'bg-fill-hover',
                      dropFolder === entry.path && 'bg-accent-tint ring-1 ring-inset ring-focus',
                    )}
                    style={{ paddingLeft: 6 + (row.level - 1) * 12 }}
                    onFocus={() => setFocusedPath(entry.path)}
                    onClick={() => activate(row)}
                  >
                    {isDir
                      ? <Chevron className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      : <span className="w-3.5 shrink-0" aria-hidden />}
                    <Icon className={cn('h-3.5 w-3.5 shrink-0', isDir ? 'text-accent/80' : 'text-muted-foreground', entry.ignored && 'opacity-60')} aria-hidden />
                    {/* An ignored file reads dimmer, in a colour that still meets text contrast */}
                    <span className={cn('min-w-0 flex-1 truncate', entry.ignored && 'text-tertiary', decoration && DECORATION_COLOR[decoration], entry.isSymlink && 'italic', row.isRoot && 'text-[0.6875rem] font-semibold uppercase tracking-wide')}>
                      {spokenName ? (
                        // One text for screen readers (a separate span would be read with a space before its comma)
                        <>
                          <span aria-hidden="true">{entry.name}</span>
                          <span className="sr-only">{spokenName}</span>
                        </>
                      ) : entry.name}
                    </span>
                    {rootBranch && (
                      <span aria-hidden className="flex min-w-0 shrink items-center gap-0.5 truncate text-[0.6875rem] text-muted-foreground">
                        <GitBranch className="h-3 w-3 shrink-0" />
                        <span className="truncate">{rootBranch}</span>
                      </span>
                    )}
                    {decoration && (
                      isDir
                        ? <span aria-hidden className={cn('mr-1 h-1.5 w-1.5 shrink-0 rounded-full bg-current', DECORATION_COLOR[decoration])} />
                        : <span aria-hidden className={cn('w-3 shrink-0 text-center text-[0.6875rem] font-semibold', DECORATION_COLOR[decoration])}>{DECORATION_LETTER[decoration]}</span>
                    )}
                  </div>
                  {row.error && (
                    <div role="none" className="truncate py-0.5 text-[0.6875rem] text-destructive" style={{ paddingLeft: 6 + row.level * 12 + 18 }}>
                      {t('workbench.explorer.readFailed', { error: fileErrorText(t, row.error, row.entry.path) })}
                    </div>
                  )}
                  {row.truncated && (
                    <div role="none" className="truncate py-0.5 text-[0.6875rem] text-muted-foreground" style={{ paddingLeft: 6 + row.level * 12 + 18 }}>
                      {t('workbench.explorer.truncated')}
                    </div>
                  )}
                </React.Fragment>
              )
            })}
          </div>
        </ExplorerMenu>
      )}

      {rootState && rootState !== 'loading' && !('error' in rootState) && rootState.truncated && (
        <p className="shrink-0 border-t border-separator px-3 py-1 text-[0.6875rem] text-muted-foreground">{t('workbench.explorer.truncated')}</p>
      )}
      {uploads?.room && !uploads.uploads.some(upload => upload.parts > 1) && <RoomLine room={uploads.room} />}
      {!multi && status?.repo && (
        <div className="flex h-7 shrink-0 items-center gap-1.5 border-t border-separator px-3 text-[0.6875rem] text-muted-foreground" data-testid="explorer-branch">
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
