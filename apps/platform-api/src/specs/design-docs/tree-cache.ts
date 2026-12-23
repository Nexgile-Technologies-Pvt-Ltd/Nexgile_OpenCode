/**
 * The trees SPC-09's link checks and path picker read (step 5): the recursive tree of a connected repository's
 * default branch head, read once per head commit and kept 10 minutes (`TREE_TTL_MS`), at most `MAX_TREES` trees and
 * `MAX_ENTRIES` files and folders of all of them an instance. A tree holds paths and blob shas only, never file text. The picker also keeps the branch head 30 seconds
 * (`HEAD_TTL_MS`), so typing does not ask GitHub for the head on every key; a link check always asks for it.
 *
 * CIX-5 keeps two more things: the texts of a repository's rule files (`.gitattributes`, `.nexgileignore`), by blob sha,
 * at most `MAX_TEXTS`, and what the rules say of each file of a tree (`code-rules.ts`), at most `MAX_CODE` of them.
 *
 * RPO-11: the commits that submodules are pinned to, with their own `.gitmodules`, at most `MAX_PINNED`.
 *
 * Line counts of files read for line anchors are kept by blob sha (a blob never changes), at most `MAX_LINE_COUNTS`.
 */
import type { CodePage } from '@nexgile/platform-client'
import { decodeSource } from '@nexgile/shared/codebase-index/charset'
import type { GitTreeEntry } from '../repo-sync/git-host.ts'
import type { RepositoryCode } from './code-rules.ts'

export const TREE_TTL_MS = 10 * 60_000
export const HEAD_TTL_MS = 30_000
export const MAX_TREES = 20
/** About 200 bytes each. The newest tree stays whatever it needs. */
export const MAX_ENTRIES = 2_000_000
export const MAX_LINE_COUNTS = 2000
export const MAX_TEXTS = 400
export const MAX_CODE = 20
/** The commits that submodules are pinned to (RPO-11). */
export const MAX_PINNED = 1000
/** The count of a file that is larger than a check reads. */
export const LINES_UNKNOWN = -1

export interface TreeFile {
  /** The blob; empty while it is not known (a list made from a comparison: tree-store.ts, `knownBlob`). */
  sha: string
  /** Bytes, when the host said (GitHub's blobs; GitLab's list does not tell). */
  size: number | null
  /** `commit` is a submodule: it exists but has no lines. */
  type: 'blob' | 'commit'
  /** A symbolic link (mode 120000): its blob holds a path, not a file's text. */
  link?: true
}

export interface RepositoryTree {
  repositoryId: string
  commitSha: string
  files: Map<string, TreeFile>
  /** Every folder of the tree: the host's tree entries and every parent of a listed path. */
  folders: Set<string>
  /** The list is not whole (tree-store.ts' limit, or what the host gives in one call): a path not listed may still be there. */
  truncated: boolean
}

/** A tree from a host's listing. */
export function treeOf(repositoryId: string, commitSha: string, listing: { entries: readonly GitTreeEntry[]; truncated: boolean }): RepositoryTree {
  const files = new Map<string, TreeFile>()
  const folders = new Set<string>()
  for (const e of listing.entries) {
    if (e.type === 'tree') folders.add(e.path)
    else files.set(e.path, { sha: e.sha, size: typeof e.size === 'number' ? e.size : null, type: e.type, ...(e.mode === '120000' ? { link: true as const } : {}) })
    for (let i = e.path.lastIndexOf('/'); i > 0; i = e.path.lastIndexOf('/', i - 1)) {
      const parent = e.path.slice(0, i)
      if (folders.has(parent)) break
      folders.add(parent)
    }
  }
  return { repositoryId, commitSha, files, folders, truncated: listing.truncated }
}

/** RPO-11: what is kept of a commit that a submodule is pinned to; it never changes. */
export interface PinnedCommit {
  treeSha: string
  /** Its own `.gitmodules`: null when it has none, empty for one that is too large to read. */
  gitmodules: string | null
}

export interface PickerPath {
  path: string
  type: 'file' | 'folder'
}

export class TreeCache {
  private readonly trees = new Map<string, { tree: RepositoryTree; at: number; picker?: PickerPath[] }>()
  private readonly heads = new Map<string, { commitSha: string; treeSha: string; at: number }>()
  private readonly lines = new Map<string, number>()
  private readonly texts = new Map<string, string>()
  private readonly code = new Map<string, RepositoryCode>()
  private readonly pins = new Map<string, PinnedCommit>()

  constructor(private readonly now: () => number = Date.now) {}

  /** The tree of `commitSha`, when read in the last 10 minutes. */
  tree(repositoryId: string, commitSha: string): RepositoryTree | null {
    const key = `${repositoryId}:${commitSha}`
    const hit = this.trees.get(key)
    if (!hit) return null
    if (this.now() - hit.at > TREE_TTL_MS) {
      this.trees.delete(key)
      return null
    }
    return hit.tree
  }

  putTree(tree: RepositoryTree): void {
    const key = `${tree.repositoryId}:${tree.commitSha}`
    this.trees.delete(key)
    this.trees.set(key, { tree, at: this.now() })
    let entries = 0
    for (const { tree: t } of this.trees.values()) entries += t.files.size + t.folders.size
    while (this.trees.size > MAX_TREES || (entries > MAX_ENTRIES && this.trees.size > 1)) {
      const [oldest, { tree: t }] = this.trees.entries().next().value!
      entries -= t.files.size + t.folders.size
      this.trees.delete(oldest)
    }
  }

  /** The tree's files and folders for the picker, made once per tree. */
  pickerPaths(tree: RepositoryTree): PickerPath[] {
    const hit = this.trees.get(`${tree.repositoryId}:${tree.commitSha}`)
    if (hit?.picker) return hit.picker
    const paths: PickerPath[] = [...tree.files.keys()].map((path) => ({ path, type: 'file' as const }))
    for (const path of tree.folders) paths.push({ path, type: 'folder' })
    paths.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    if (hit) hit.picker = paths
    return paths
  }

  /** The default branch head the picker saw in the last 30 seconds. */
  head(repositoryId: string): { commitSha: string; treeSha: string } | null {
    const hit = this.heads.get(repositoryId)
    return hit && this.now() - hit.at <= HEAD_TTL_MS ? { commitSha: hit.commitSha, treeSha: hit.treeSha } : null
  }

  putHead(repositoryId: string, head: { commitSha: string; treeSha: string }): void {
    this.heads.set(repositoryId, { ...head, at: this.now() })
  }

  lineCount(blobSha: string): number | undefined {
    return this.lines.get(blobSha)
  }

  putLineCount(blobSha: string, count: number): void {
    this.lines.set(blobSha, count)
    while (this.lines.size > MAX_LINE_COUNTS) this.lines.delete(this.lines.keys().next().value!)
  }

  /** The text of a rule file, by its blob. */
  text(blobSha: string): string | undefined {
    return this.texts.get(blobSha)
  }

  putText(blobSha: string, text: string): void {
    this.texts.set(blobSha, text)
    while (this.texts.size > MAX_TEXTS) this.texts.delete(this.texts.keys().next().value!)
  }

  /** RPO-11: a commit of a connected repository that a submodule is pinned to. */
  pinned(repositoryId: string, commitSha: string): PinnedCommit | undefined {
    return this.pins.get(`${repositoryId}:${commitSha}`)
  }

  putPinned(repositoryId: string, commitSha: string, commit: PinnedCommit): void {
    this.pins.set(`${repositoryId}:${commitSha}`, commit)
    while (this.pins.size > MAX_PINNED) this.pins.delete(this.pins.keys().next().value!)
  }

  /** What the rules said of a tree's files, by everything they were made from (`key`). */
  codeOf(key: string): RepositoryCode | undefined {
    const hit = this.code.get(key)
    if (hit) {
      this.code.delete(key)
      this.code.set(key, hit)
    }
    return hit
  }

  putCode(key: string, code: RepositoryCode): void {
    this.code.set(key, code)
    while (this.code.size > MAX_CODE) this.code.delete(this.code.keys().next().value!)
  }

  clear(): void {
    this.pins.clear()
    this.texts.clear()
    this.code.clear()
    this.trees.clear()
    this.heads.clear()
    this.lines.clear()
  }
}

/**
 * Lines of a file's bytes as an editor numbers them: a final newline ends the last line, it does not start one. In
 * UTF-16 and in EBCDIC (`codePage`, CIX-9) the byte of a newline is part of other characters too, or another one; the
 * lines of what is no text are `LINES_UNKNOWN`.
 */
export function countLines(bytes: Uint8Array, codePage?: CodePage | null): number {
  if (bytes.byteLength === 0) return 0
  if (codePage || bytes[0]! >= 0xfe || bytes.subarray(0, 8_192).includes(0) || !bytes.includes(10)) {
    const text = decodeSource(bytes, codePage)?.text
    if (text === undefined) return LINES_UNKNOWN
    return text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  }
  let n = 0
  for (let i = 0; i < bytes.byteLength; i++) if (bytes[i] === 10) n++
  return bytes[bytes.byteLength - 1] === 10 ? n : n + 1
}
