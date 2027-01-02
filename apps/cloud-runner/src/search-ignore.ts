/**
 * `.ignore` in `NEXGILE_WORKSPACE_ROOT`: the folders the runner keeps for itself beside the checkouts (the code index's
 * worktrees, the code graph, the releases a chat opened). They hold copies of the repositories, so a chat that works in
 * the workspace root (a workspace with several repositories) would find every file twice, and Quick Open would reach its
 * limit of files among the copies. A search over the whole workspace (the agent's, Quick Open's, the editor's) does not
 * enter a folder named here; a search inside one still works. A person's own lines in the file stay.
 */
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { inRealFolder, putFile, textIn } from './real-folder.ts'

export const SEARCH_IGNORE_FILE = '.ignore'

const MOST_BYTES = 1 << 20

/** Names the folders in the workspace root's `.ignore`, each once. What is no file there, or a very long one, stays as it is: a command may have put a link to another file there. */
export function leaveOutOfSearches(workspaceRoot: string, folders: readonly string[]): void {
  inRealFolder(workspaceRoot, [], (root) => {
    const text = lstatSync(join(root, SEARCH_IGNORE_FILE), { throwIfNoEntry: false }) ? textIn(root, SEARCH_IGNORE_FILE, MOST_BYTES) : ''
    if (text === null) return
    const lines = new Set(text.split(/\r?\n/))
    const missing = folders.map(folder => `/${folder}/`).filter(line => !lines.has(line))
    if (missing.length > 0) putFile(root, SEARCH_IGNORE_FILE, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`)
  })
}
