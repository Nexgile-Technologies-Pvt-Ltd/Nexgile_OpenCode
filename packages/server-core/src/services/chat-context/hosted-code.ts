/**
 * `#codebase` in a cloud workspace (RPO-6). A session's folder has an index of its own, of what is in that folder now,
 * with room for 20,000 files. The runner also keeps a larger one of each connected repository at its default branch
 * (`services/code-index`), with the folders the project chose first. For a folder of such a repository:
 *
 * - its own index starts with the same folders (`firstFolders`) and reads the files the same way (`reading`, CIX-9);
 * - while it has no room for all files, those it does not hold are searched in the repository's index (`beside`). A hit
 *   is shown as it is when the session's file is the same; a file that differs is only named, and one that is gone is not.
 *
 * The desktop has no such index: nothing is provided, and the folder's own index answers alone.
 */
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodebaseSearchHit, CodebaseSearchResult, CodebaseSymbolMatch, CodeRules } from '@nexgile/shared/codebase-index'

/** The index of the repository a folder is in; paths are relative to that folder. */
export interface HostedFolderIndex {
  /** Where the files are that this index read. */
  root: string
  /** How much of the repository it holds; null for a folder that is a part of it. */
  held: { files: number; total: number; areas: string[] } | null
  search(query: string, options: { maxHits: number; maxChars: number; maxHitsPerFile: number; only: (path: string) => boolean }): Promise<CodebaseSearchResult>
  symbols(text: string, limit: number, only: (path: string) => boolean): CodebaseSymbolMatch[]
}

export interface HostedCode {
  /** The folders an index of `folder` starts with, relative to it; null for a folder of no connected repository. */
  firstFolders(folder: string): string[] | null
  /** The code page of the repository's mainframe files, and whether CIX-9 is off; null as above. */
  reading(folder: string): Pick<CodeRules, 'codePage' | 'plainFiles'> | null
  /** null also while the repository's index is not ready. */
  beside(folder: string): HostedFolderIndex | null
}

let provided: HostedCode | null = null

/** The runner provides its indexes once; null takes them away (shutdown, tests). */
export function provideHostedCode(code: HostedCode | null): void {
  provided = code
}

export const hostedCode = (): HostedCode | null => provided

/** Without the carriage returns at the ends of lines. Git for Windows adds them to each file that it writes, and an editor or an agent there does not. */
const asLines = (bytes: Buffer) => bytes.toString('latin1').replaceAll('\r\n', '\n')

/** Whether two files say the same, whatever ends their lines; null when the first is not there. */
async function sameFile(own: string, hosted: string): Promise<boolean | null> {
  try {
    const [a, b] = await Promise.all([stat(own), stat(hosted)])
    if (!a.isFile()) return null
    const [x, y] = await Promise.all([readFile(own), readFile(hosted)])
    return a.size === b.size ? x.equals(y) : asLines(x) === asLines(y)
  } catch {
    return null
  }
}

/** What `beside` found, as far as it holds for `folder`: hits of files that are the same there, and names of those that differ. */
export async function hitsHere(found: CodebaseSearchResult, hostedRoot: string, folder: string): Promise<{ hits: CodebaseSearchHit[]; otherFiles: string[] }> {
  const paths = [...new Set([...found.hits.map(h => h.path), ...found.otherFiles])]
  const same = new Map(await Promise.all(paths.map(async path => [path, await sameFile(join(folder, path), join(hostedRoot, path))] as const)))
  const hits = found.hits.filter(h => same.get(h.path) === true)
  return { hits, otherFiles: paths.filter(path => same.get(path) !== null && !hits.some(h => h.path === path)) }
}

/** Two results as one: the files with the best hits first, the hits of one file together and in its order. */
export function mergeResults(own: CodebaseSearchResult, more: { hits: CodebaseSearchHit[]; otherFiles: string[] }, limits: { maxHits: number; maxChars: number }): CodebaseSearchResult {
  const byFile = new Map<string, CodebaseSearchHit[]>()
  for (const hit of [...own.hits, ...more.hits]) byFile.set(hit.path, [...(byFile.get(hit.path) ?? []), hit])
  const best = (hits: readonly CodebaseSearchHit[]) => Math.max(...hits.map(h => h.score))
  const hits: CodebaseSearchHit[] = []
  const rest: string[] = []
  let chars = 0
  for (const [path, group] of [...byFile].sort((a, b) => best(b[1]) - best(a[1]))) {
    const taken = group.filter(hit => {
      if (hits.length >= limits.maxHits || chars + hit.text.length > limits.maxChars) return false
      chars += hit.text.length
      hits.push(hit)
      return true
    })
    if (taken.length === 0) rest.push(path)
  }
  return { ...own, hits, otherFiles: [...new Set([...rest, ...own.otherFiles, ...more.otherFiles])].slice(0, 10) }
}
