/**
 * KB-2: the knowledge folders of a project or of the organisation, without React, so the tests read them directly: the
 * tree's rows (parents first, each level by name, with what an ARIA tree needs), its keyboard (`folderTreeKey`: the
 * arrows, Home and End), each folder's path, where a folder may go (`folderMoveTargets`: not into itself or one of its
 * folders, at most five levels), and the words of a folder's refusals.
 *
 * The server decides every change and answers the same rules (`tree_invalid`, `name_taken`, `folder_not_empty`); the
 * page only offers what can work.
 */
import { KNOWLEDGE_FOLDER_MAX_DEPTH, knowledgeFolderNameProblem, type KnowledgeFolder } from '@nexgile/platform-client'

/** One row of the tree as it shows: the folder, its level (1 at the top) and its place among its siblings. */
export interface FolderRow {
  folder: KnowledgeFolder
  level: number
  posinset: number
  setsize: number
  hasChildren: boolean
  expanded: boolean
}

const byName = (a: KnowledgeFolder, b: KnowledgeFolder) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** The folders right under `parentId` (null: the top), by name. A folder whose parent is not in the list counts as a top one. */
export function childrenOf(folders: readonly KnowledgeFolder[], parentId: string | null): KnowledgeFolder[] {
  const ids = new Set(folders.map((f) => f.id))
  return folders.filter((f) => (f.parentId !== null && ids.has(f.parentId) ? f.parentId : null) === parentId).sort(byName)
}

/** Parents before their folders, each level by name: the order the server answers and a tree draws. */
export function orderFolders(folders: readonly KnowledgeFolder[]): KnowledgeFolder[] {
  const out: KnowledgeFolder[] = []
  const seen = new Set<string>()
  const walk = (parentId: string | null) => {
    for (const f of childrenOf(folders, parentId)) {
      if (seen.has(f.id)) continue
      seen.add(f.id)
      out.push(f)
      walk(f.id)
    }
  }
  walk(null)
  return out
}

/** The rows the tree shows: a folder's folders only while it is expanded. */
export function visibleFolderRows(folders: readonly KnowledgeFolder[], expanded: ReadonlySet<string>): FolderRow[] {
  const rows: FolderRow[] = []
  const seen = new Set<string>()
  const walk = (parentId: string | null, level: number) => {
    const level0 = childrenOf(folders, parentId)
    level0.forEach((folder, i) => {
      if (seen.has(folder.id)) return
      seen.add(folder.id)
      const hasChildren = childrenOf(folders, folder.id).length > 0
      const open = hasChildren && expanded.has(folder.id)
      rows.push({ folder, level, posinset: i + 1, setsize: level0.length, hasChildren, expanded: open })
      if (open) walk(folder.id, level + 1)
    })
  }
  walk(null, 1)
  return rows
}

/** The names from the top down to the folder (empty for none, or a folder not in the list). */
export function folderPath(folders: readonly KnowledgeFolder[], folderId: string | null): string[] {
  if (folderId === null) return []
  const byId = new Map(folders.map((f) => [f.id, f]))
  const path: string[] = []
  const seen = new Set<string>()
  for (let at = byId.get(folderId); at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
    seen.add(at.id)
    path.unshift(at.name)
  }
  return path
}

/** The ids of the folders above `folderId`, nearest first. */
export function ancestorsOf(folders: readonly KnowledgeFolder[], folderId: string): string[] {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const out: string[] = []
  const seen = new Set<string>([folderId])
  for (let at = byId.get(folderId)?.parentId ?? null; at !== null && !seen.has(at); at = byId.get(at)?.parentId ?? null) {
    seen.add(at)
    out.push(at)
  }
  return out
}

/** The level a folder sits at (1 at the top). */
export function folderDepth(folders: readonly KnowledgeFolder[], folderId: string): number {
  return ancestorsOf(folders, folderId).length + 1
}

/** How many levels a folder and its folders take (1 for a folder with none). */
export function folderHeight(folders: readonly KnowledgeFolder[], folderId: string, seen = new Set<string>()): number {
  if (seen.has(folderId)) return 0
  seen.add(folderId)
  let height = 1
  for (const f of folders) if (f.parentId === folderId) height = Math.max(height, 1 + folderHeight(folders, f.id, seen))
  return height
}

/** Whether a new folder may go under `parentId` (null: the top): at most five levels. */
export function mayAddFolderUnder(folders: readonly KnowledgeFolder[], parentId: string | null): boolean {
  return parentId === null || folderDepth(folders, parentId) < KNOWLEDGE_FOLDER_MAX_DEPTH
}

/** Why a folder cannot go under `parentId`, or null when it can (the same rules as the server's). */
export function folderMoveRefusal(folders: readonly KnowledgeFolder[], folderId: string, parentId: string | null): 'same' | 'cycle' | 'tooDeep' | null {
  const folder = folders.find((f) => f.id === folderId)
  if (!folder || folder.parentId === parentId) return 'same'
  if (parentId === null) return null
  if (parentId === folderId || ancestorsOf(folders, parentId).includes(folderId)) return 'cycle'
  return folderDepth(folders, parentId) + folderHeight(folders, folderId) > KNOWLEDGE_FOLDER_MAX_DEPTH ? 'tooDeep' : null
}

/** The places a folder may move to: the top (null) unless it is there, and every folder it may go into, in tree order. */
export function folderMoveTargets(folders: readonly KnowledgeFolder[], folderId: string): Array<string | null> {
  const ordered = orderFolders(folders)
  const out: Array<string | null> = []
  if (folderMoveRefusal(folders, folderId, null) === null) out.push(null)
  for (const f of ordered) if (folderMoveRefusal(folders, folderId, f.id) === null) out.push(f.id)
  return out
}

/** The words of a refused move, by `folderMoveRefusal`. */
export const FOLDER_REFUSAL_KEYS = {
  same: null,
  cycle: 'specs.knowledge.folders.errors.cycle',
  tooDeep: 'specs.knowledge.folders.errors.tooDeep',
} as const

/** Why a folder name cannot be used (the server's rule), as words, or null. */
export function folderNameKey(name: string): string | null {
  return knowledgeFolderNameProblem(name.trim()) ? 'specs.knowledge.folders.errors.nameInvalid' : null
}

/**
 * The tree's keyboard (WAI-ARIA tree view): Up and Down move through the rows shown (the first row, `null`, is "All
 * files"), Right opens a closed folder or goes to its first folder, Left closes an open one or goes to its parent, Home
 * and End go to the first and last rows. Answers where the focus goes and which folders open or close, or null for any
 * other key.
 */
export function folderTreeKey(
  key: string,
  rows: readonly FolderRow[],
  focused: string | null,
): { focus: string | null; expand?: string; collapse?: string } | null {
  const ids: Array<string | null> = [null, ...rows.map((r) => r.folder.id)]
  const at = Math.max(0, ids.indexOf(focused))
  const row = focused === null ? null : (rows.find((r) => r.folder.id === focused) ?? null)
  switch (key) {
    case 'ArrowDown':
      return { focus: ids[Math.min(ids.length - 1, at + 1)] ?? null }
    case 'ArrowUp':
      return { focus: ids[Math.max(0, at - 1)] ?? null }
    case 'Home':
      return { focus: null }
    case 'End':
      return { focus: ids[ids.length - 1] ?? null }
    case 'ArrowRight':
      if (!row || !row.hasChildren) return { focus: focused }
      if (!row.expanded) return { focus: focused, expand: row.folder.id }
      return { focus: ids[at + 1] ?? focused }
    case 'ArrowLeft': {
      if (!row) return { focus: null }
      if (row.expanded) return { focus: focused, collapse: row.folder.id }
      return { focus: row.folder.parentId !== null && rows.some((r) => r.folder.id === row.folder.parentId) ? row.folder.parentId : null }
    }
    default:
      return null
  }
}

/** The drag data of a knowledge file row and of a folder (never a browser file: those go to the upload area). */
export const DRAG_FILE = 'application/x-nexgile-knowledge-file'
export const DRAG_FOLDER = 'application/x-nexgile-knowledge-folder'

/** KNW-1: the folders that a file or a folder may go to, each level by name. `isDeep`: what is in the folder that moves would come below the fifth level. */
export function placesFor(folders: readonly KnowledgeFolder[], folderId: string | null): { folder: KnowledgeFolder; level: number; isDeep: boolean }[] {
  const height = folderId ? folderHeight(folders, folderId) : 0
  const below = (parentId: string | null, level: number): ReturnType<typeof placesFor> =>
    childrenOf(folders, parentId)
      .filter((folder) => folder.id !== folderId)
      .flatMap((folder) => [{ folder, level, isDeep: folderDepth(folders, folder.id) + height > KNOWLEDGE_FOLDER_MAX_DEPTH }, ...below(folder.id, level + 1)])
  return below(null, 1)
}
