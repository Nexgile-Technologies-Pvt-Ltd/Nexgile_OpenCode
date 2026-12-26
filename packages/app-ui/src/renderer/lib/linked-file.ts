/**
 * Which file a file link in a chat means. An agent writes paths the way people speak of them: from the chat's folder, but
 * also without the first folders (`Ordering.API/Program.cs` for `src/Ordering.API/Program.cs`), without some between, or
 * as the bare name, which many files of a solution can have (`Program.cs`, `index.ts`).
 */

import { resolveMarkdownFilePath } from '@nexgile/ui'
import type { FileSearchResult } from '@nexgile/shared/protocol'
import { isAbsolutePath } from '@/lib/drafts'

export type LinkedFile =
  /** `closest`: it is not at the place that was written; its path from the folder that was searched */
  | { kind: 'file'; path: string; closest?: string }
  /** Files that fit equally well: their name, and what Quick Open finds them with */
  | { kind: 'several'; name: string; query: string; path: string }
  /** None has the name: where the link points */
  | { kind: 'missing'; path: string }

/** Folders and name of a path, without `.` and `..` */
const partsOf = (path: string): string[] => path.split(/[\\/]+/).filter(part => part !== '' && part !== '.' && part !== '..')

/** `C:/a/notes.md` from a file:// link is the same file as `C:\a\notes.md` (Windows QA run, F12) */
const comparable = (path: string): string => {
  const forward = path.replace(/\\/g, '/')
  return /^[A-Za-z]:\//.test(forward) ? forward.toLowerCase() : forward
}

/** How many of the last parts are the same in both. */
function sameAtEnd(a: readonly string[], b: readonly string[]): number {
  let count = 0
  while (count < a.length && count < b.length && a[a.length - 1 - count] === b[b.length - 1 - count]) count++
  return count
}

/** Whether all parts of `written` stand in `path`, in their order. */
function goesThrough(written: readonly string[], path: readonly string[]): boolean {
  let at = 0
  for (const part of path) if (part === written[at]) at++
  return at === written.length
}

/** The files that fit the written path best: those that go through all its folders, then those that end like it. */
export function bestFits(written: string, files: readonly FileSearchResult[]): FileSearchResult[] {
  const parts = partsOf(written)
  const scored = files.map((file) => {
    const path = partsOf(file.relativePath)
    return { file, score: (goesThrough(parts, path) ? 1000 : 0) + sameAtEnd(parts, path) }
  })
  const best = Math.max(0, ...scored.map(({ score }) => score))
  return scored.filter(({ score }) => score === best).map(({ file }) => file)
}

export async function findLinkedFile(o: {
  /** The path as it is written */
  path: string
  /** The chat's folder */
  folder: string | null | undefined
  search: (folder: string, name: string) => Promise<FileSearchResult[]>
}): Promise<LinkedFile> {
  const resolved = resolveMarkdownFilePath(o.path, o.folder)
  const missing: LinkedFile = { kind: 'missing', path: resolved }
  const slash = Math.max(resolved.lastIndexOf('/'), resolved.lastIndexOf('\\'))
  if (!isAbsolutePath(resolved) || slash <= 0 || slash === resolved.length - 1) return missing

  const name = resolved.slice(slash + 1)
  const parent = resolved.slice(0, slash)
  // The search is a help only: without it the link opens where it points
  const named = async (folder: string): Promise<FileSearchResult[]> =>
    (await o.search(folder, name).catch(() => [])).filter(file => file.type === 'file' && file.name === name)

  const near = await named(parent)
  const exact = near.find(file => comparable(file.path) === comparable(resolved))
  if (exact) return { kind: 'file', path: exact.path }
  // Deeper in the written folder first, then anywhere in the chat's folder when the path was written from there
  const elsewhere = near.length === 0 && resolved !== o.path && o.folder && comparable(parent) !== comparable(o.folder.replace(/[\\/]+$/, ''))
  const found = bestFits(o.path, elsewhere ? await named(o.folder!) : near)
  if (found.length === 0) return missing
  if (found.length === 1) return { kind: 'file', path: found[0]!.path, closest: found[0]!.relativePath }
  const written = partsOf(o.path)
  const query = goesThrough(written, partsOf(found[0]!.relativePath)) ? written.join('/') : name
  return { kind: 'several', name, query, path: resolved }
}
