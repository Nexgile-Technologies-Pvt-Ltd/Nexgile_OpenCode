/**
 * Quick Open's file list (CommandPalette): paths relative to the session's folder, and in a
 * multi-root session (E2-10) the files of every folder under that folder's name.
 */

import type { WorkbenchFileList } from "@nexgile/shared/protocol"

let showQuickOpen: ((query: string) => void) | null = null

/** Called by the palette: how others open it with something to look for already in it. */
export function setQuickOpen(show: ((query: string) => void) | null): void {
  showQuickOpen = show
}

/** Opens Quick Open with `query` (`Program.cs`, `Program.cs:12`). False where no palette is shown. */
export function openQuickOpen(query: string): boolean {
  if (!showQuickOpen) return false
  showQuickOpen(query)
  return true
}

/** `root` joined with a `/`-separated relative path, with the root's own separators. */
export function joinPath(root: string, relative: string): string {
  const windows = root.includes("\\") && !root.includes("/")
  const base = root.replace(/[\\/]+$/, "")
  return windows ? `${base}\\${relative.replace(/\//g, "\\")}` : `${base}/${relative}`
}

/**
 * Quick Open's list for a multi-root session: every folder's files, each path starting with its
 * folder's name (`api/src/index.ts`), and where each one is. Folders with the same name get a
 * number (`app (2)/…`).
 */
export function mergeFileLists(roots: readonly string[], lists: readonly WorkbenchFileList[]): { list: WorkbenchFileList; paths: Map<string, string> } {
  const files: string[] = []
  const paths = new Map<string, string>()
  const used = new Map<string, number>()
  let truncated = false
  roots.forEach((root, i) => {
    const base = root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || root
    const seen = (used.get(base) ?? 0) + 1
    used.set(base, seen)
    const prefix = seen > 1 ? `${base} (${seen})` : base
    const list = lists[i]
    if (!list) return
    truncated ||= list.truncated
    for (const file of list.files) {
      const display = `${prefix}/${file}`
      files.push(display)
      paths.set(display, joinPath(root, file))
    }
  })
  return { list: { root: roots[0] ?? "", files, truncated }, paths }
}
