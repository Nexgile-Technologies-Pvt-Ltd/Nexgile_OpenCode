/**
 * Explorer tree model: which rows are visible (folders load lazily as they expand), the git
 * marks for files and the folders that contain them, and keyboard movement. Pure functions so
 * they can be unit tested.
 */

import { MODEL_FORMATS } from '@nexgile/shared/model-3d/formats'
import type { WorkbenchDirEntry, WorkbenchDirListing, WorkbenchGitDecoration } from '@nexgile/shared/protocol'

export type FolderState = WorkbenchDirListing | { error: string } | 'loading'

export interface ExplorerRow {
  entry: WorkbenchDirEntry
  /** 1 for the folder's own entries */
  level: number
  /** Folders: shown open */
  expanded?: boolean
  /** Folders: open but still loading, or failed to load */
  loading?: boolean
  error?: string
  /** The folder lists only its first entries */
  truncated?: boolean
  /** Multi-root (E2-10): the row is one of the session's folders, shown at the top level */
  isRoot?: boolean
  /** The session folder the row is in (multi-root trees) */
  root?: string
}

/** Folder path without trailing separators (`/repo/` → `/repo`; a drive or `/` stays as is). */
export function normalizeRoot(root: string): string {
  const trimmed = root.replace(/[\\/]+$/, '')
  if (!trimmed) return root.slice(0, 1)
  return /^[a-zA-Z]:$/.test(trimmed) ? `${trimmed}\\` : trimmed
}

/** `/`-separated path of `path` relative to `root`; null when it is not under it. */
export function relativeToRoot(root: string, path: string): string | null {
  const base = normalizeRoot(root).replace(/\\/g, '/').replace(/\/$/, '')
  const target = path.replace(/\\/g, '/')
  if (target === base) return ''
  return target.startsWith(`${base}/`) ? target.slice(base.length + 1) : null
}

/** Rows shown for `root` given the folders loaded so far and the ones open. */
export function visibleRows(root: string, folders: ReadonlyMap<string, FolderState>, expanded: ReadonlySet<string>): ExplorerRow[] {
  const rows: ExplorerRow[] = []
  const walk = (dir: string, level: number) => {
    const state = folders.get(dir)
    if (!state || state === 'loading' || 'error' in state) return
    for (const entry of state.entries) {
      if (entry.kind !== 'directory') {
        rows.push({ entry, level })
        continue
      }
      const open = expanded.has(entry.path)
      const child = folders.get(entry.path)
      const row: ExplorerRow = { entry, level, expanded: open }
      if (open && (!child || child === 'loading')) row.loading = true
      if (open && child && child !== 'loading' && 'error' in child) row.error = child.error
      if (open && child && child !== 'loading' && !('error' in child) && child.truncated) row.truncated = true
      rows.push(row)
      if (open) walk(entry.path, level + 1)
    }
  }
  walk(root, 1)
  return rows
}

/**
 * Rows of a multi-root tree (E2-10): each session folder is a top-level folder row, as in a VS
 * Code multi-root workspace, and its entries nest under it while it is open.
 */
export function multiRootRows(roots: readonly string[], folders: ReadonlyMap<string, FolderState>, expanded: ReadonlySet<string>): ExplorerRow[] {
  const rows: ExplorerRow[] = []
  for (const root of roots) {
    const name = root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || root
    const state = folders.get(root)
    const open = expanded.has(root)
    const row: ExplorerRow = { entry: { name, path: root, kind: 'directory' }, level: 1, expanded: open, isRoot: true, root }
    if (open && (!state || state === 'loading')) row.loading = true
    if (open && state && state !== 'loading' && 'error' in state) row.error = state.error
    if (open && state && state !== 'loading' && !('error' in state) && state.truncated) row.truncated = true
    rows.push(row)
    if (open) {
      for (const child of visibleRows(root, folders, expanded)) rows.push({ ...child, level: child.level + 1, root })
    }
  }
  return rows
}

/** Which mark a folder shows when it holds several kinds of change */
const FOLDER_RANK: WorkbenchGitDecoration[] = ['conflicted', 'modified', 'deleted', 'renamed', 'added', 'untracked']

/**
 * Marks for every folder that contains a change (relative paths, '' excluded), so a collapsed
 * folder still shows that something inside it changed.
 */
export function folderDecorations(files: Record<string, WorkbenchGitDecoration>): Map<string, WorkbenchGitDecoration> {
  const folders = new Map<string, WorkbenchGitDecoration>()
  for (const [path, decoration] of Object.entries(files)) {
    let slash = path.lastIndexOf('/')
    while (slash > 0) {
      const folder = path.slice(0, slash)
      const current = folders.get(folder)
      if (!current || FOLDER_RANK.indexOf(decoration) < FOLDER_RANK.indexOf(current)) folders.set(folder, decoration)
      slash = folder.lastIndexOf('/')
    }
  }
  return folders
}

/** One letter per mark, as git and VS Code show them */
export const DECORATION_LETTER: Record<WorkbenchGitDecoration, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  untracked: 'U',
  conflicted: '!',
}

export const DECORATION_COLOR: Record<WorkbenchGitDecoration, string> = {
  modified: 'text-info',
  added: 'text-success',
  deleted: 'text-destructive',
  renamed: 'text-info',
  untracked: 'text-success',
  conflicted: 'text-destructive',
}

/** Files that open in their in-app preview instead of the code editor */
const PREVIEW_EXTENSIONS: ReadonlySet<string> = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'heic', 'heif', 'tif', 'tiff', 'avif',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp',
  'mp3', 'wav', 'ogg', 'flac', 'm4a', 'mp4', 'mov', 'webm', 'mkv', 'avi',
  'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'dmg', 'exe', 'dll', 'so', 'dylib',
  ...MODEL_FORMATS,
])

export function opensInPreview(name: string): boolean {
  const dot = name.lastIndexOf('.')
  return dot > 0 && PREVIEW_EXTENSIONS.has(name.slice(dot + 1).toLowerCase())
}

export type TreeKey = 'ArrowDown' | 'ArrowUp' | 'ArrowRight' | 'ArrowLeft' | 'Home' | 'End'

export type TreeMove =
  | { focus: string }
  | { expand: string }
  | { collapse: string }
  | null

/** What a navigation key does on the row at `index` (WAI-ARIA tree view pattern). */
export function treeKeyMove(rows: ExplorerRow[], index: number, key: TreeKey): TreeMove {
  const row = rows[index]
  if (!row) return rows[0] ? { focus: rows[0].entry.path } : null
  switch (key) {
    case 'ArrowDown': return rows[index + 1] ? { focus: rows[index + 1]!.entry.path } : null
    case 'ArrowUp': return rows[index - 1] ? { focus: rows[index - 1]!.entry.path } : null
    case 'Home': return { focus: rows[0]!.entry.path }
    case 'End': return { focus: rows[rows.length - 1]!.entry.path }
    case 'ArrowRight': {
      if (row.entry.kind !== 'directory') return null
      if (!row.expanded) return { expand: row.entry.path }
      const child = rows[index + 1]
      return child && child.level > row.level ? { focus: child.entry.path } : null
    }
    case 'ArrowLeft': {
      if (row.entry.kind === 'directory' && row.expanded) return { collapse: row.entry.path }
      for (let i = index - 1; i >= 0; i--) {
        if (rows[i]!.level < row.level) return { focus: rows[i]!.entry.path }
      }
      return null
    }
  }
}
