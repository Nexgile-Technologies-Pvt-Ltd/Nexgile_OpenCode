import type { Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileSearchResult } from '@nexgile/shared/protocol'
import { FILE_SEARCH_LIMIT, fileMatchRank, rankFileMatches } from '@nexgile/shared/search'

/** Directories to never recurse into */
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build',
  '.next', '.nuxt', '.cache', '__pycache__', 'vendor',
  '.idea', '.vscode', 'coverage', '.nyc_output', '.turbo', 'out',
])

/** `target` holds what Maven, Cargo or sbt built, where one of their files stands beside it. */
const TARGET_OWNERS = new Set(['pom.xml', 'Cargo.toml', 'build.sbt'])

/** At least this well a file fits by its name (`fileMatchRank`), not only by its folder or by scattered letters. */
const BY_NAME = 3

/**
 * The files and folders under `basePath` that fit `query` (@ mentions, a page's file chooser), best first, at most
 * `FILE_SEARCH_LIMIT`; fewer means that there are no more. An empty query gives the first ones from the top.
 *
 * Parallel breadth-first walk that skips ignored directories BEFORE entering them, avoiding reading node_modules/etc.
 * contents entirely. Uses withFileTypes to get entry types without separate stat calls. It ends early only when enough
 * files fit by name: files that merely lie in a folder of that name do not push out a better one deeper down.
 */
export async function findFiles(basePath: string, query: string, isIgnored: (path: string, isDir: boolean) => boolean = () => false): Promise<FileSearchResult[]> {
  const everything = query.trim() === ''
  const byName: FileSearchResult[] = []
  const others: FileSearchResult[] = []
  // BFS queue: each entry is a relative path prefix ('' for root)
  let queue = ['']

  while (queue.length > 0 && byName.length < FILE_SEARCH_LIMIT) {
    // Process current level: read all directories in parallel
    const levels = await Promise.all(queue.map(async (relDir) => {
      // Dirs we can't read (permissions, broken symlinks, etc.) are skipped
      const entries: Dirent[] = await readdir(relDir ? join(basePath, relDir) : basePath, { withFileTypes: true }).catch(() => [])
      return { relDir, entries }
    }))
    queue = []

    for (const { relDir, entries } of levels) {
      const built = entries.some(entry => TARGET_OWNERS.has(entry.name))
      for (const entry of entries) {
        const name = entry.name
        // Skip hidden files/dirs and ignored directories
        if (name.startsWith('.') || SKIP_DIRS.has(name)) continue
        const isDir = entry.isDirectory()
        if (built && isDir && name === 'target') continue

        const relativePath = relDir ? `${relDir}/${name}` : name
        const path = join(basePath, relativePath)
        // Excluded by the agent ignore files: neither offered nor searched
        if (isIgnored(path, isDir)) continue
        if (isDir) queue.push(relativePath)

        const rank = everything ? BY_NAME : fileMatchRank({ name, relativePath }, query)
        if (rank === 0) continue
        const kept = rank >= BY_NAME ? byName : others
        kept.push({ name, path, type: isDir ? 'directory' : 'file', relativePath })
      }
    }
  }

  const found = everything ? byName : rankFileMatches([...byName, ...others], query)
  return found.slice(0, FILE_SEARCH_LIMIT)
}
