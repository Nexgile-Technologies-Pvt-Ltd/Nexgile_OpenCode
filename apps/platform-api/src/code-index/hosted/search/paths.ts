/** What a repository of the code index has in its folders (WIS-2): what stands in one, or which files have some words in their path. */
import type { PortablePaths } from '@nexgile/shared/codebase-index/portable'

export interface PathsQuestion {
  /** Only below this folder; without it the whole repository. */
  folder?: string
  /** Each of these words is a part of the path, whatever its case. Without it: what stands directly in the folder. */
  contains?: string
  limit: number
}
export interface PathsFound {
  /** Folders of the folder, with the files in and below each. Only without `contains`. */
  folders: Array<{ path: string; files: number }>
  files: Array<{ path: string; size: number }>
  /** Of what was found, shown or not: folders and files. */
  total: number
}

/** `src/`, `./src` and `/src` are one folder. */
const folderOf = (text: string | undefined): string => {
  const clean = (text ?? '').replaceAll('\\', '/').split('/').filter((part) => part !== '' && part !== '.').join('/')
  return clean === '' ? '' : `${clean}/`
}

export function pathsIn([paths, sizes]: PortablePaths, { folder, contains, limit }: PathsQuestion): PathsFound {
  const below = folderOf(folder)
  const words = (contains ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const folders = new Map<string, number>()
  const files: PathsFound['files'] = []
  let found = 0
  paths.forEach((path, i) => {
    if (!path.startsWith(below)) return
    if (words.length > 0) {
      const lower = path.toLowerCase()
      if (!words.every((word) => lower.includes(word))) return
    } else {
      const slash = path.indexOf('/', below.length)
      if (slash !== -1) {
        const name = path.slice(0, slash)
        folders.set(name, (folders.get(name) ?? 0) + 1)
        return
      }
    }
    found++
    files.push({ path, size: sizes[i] ?? 0 })
  })
  // What was looked for is mostly in the short paths: `refund.py` before a test of it five folders deep
  if (words.length > 0) files.sort((a, b) => a.path.length - b.path.length || (a.path < b.path ? -1 : 1))
  const shown = [...folders].slice(0, limit).map(([path, count]) => ({ path, files: count }))
  return { folders: shown, files: files.slice(0, limit - shown.length), total: found + folders.size }
}
