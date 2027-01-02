/**
 * Which files of a commit tell packages or owners, with the blob of each (SCN-4). A host that gives the whole list in one call is asked for it; one that
 * gives it in pages is asked, after the first time, only for what changed since the commit that was read.
 */
import { CODE_OWNERS_PLACES } from '@nexgile/shared/codebase-index/code-owners'
import { mayTellPackages } from '@nexgile/shared/lock-packages'
import type { GitHostClient, GitTreeEntry, RepoRef } from '../../specs/repo-sync/git-host.ts'

/** Path, blob, and the size where the host says it. */
export type Listed = [path: string, blob: string, size: number | null]
export interface Listing {
  files: Listed[]
  /** The host did not list everything. */
  isCut: boolean
}

const OWNERS = new Set(Object.values(CODE_OWNERS_PLACES).flat())
const isWanted = (path: string): boolean => path.length <= 1_024 && (mayTellPackages(path) || OWNERS.has(path))
/** A link leads somewhere else, and its text is only the way there. */
const isFile = (mode: string): boolean => mode === '100644' || mode === '100755'
const ofEntry = (entry: GitTreeEntry): Listed[] => (entry.type === 'blob' && isFile(entry.mode) && isWanted(entry.path) ? [[entry.path, entry.sha, entry.size ?? null]] : [])

export async function listFiles(host: GitHostClient, repo: RepoRef, at: { commitSha: string; treeSha: string }, before: { commitSha: string; listing: Listing } | null, { entries, until }: { entries: number; until: () => boolean }): Promise<Listing> {
  if (host.readTreePage && host.changedFiles && before && !before.listing.isCut) {
    const changes = await host.changedFiles(repo, before.commitSha, at.commitSha)
    if (changes && !changes.truncated) return applied(host, repo, at.commitSha, before.listing, changes.files)
  }
  if (host.readTreePage) return inPages((cursor) => host.readTreePage!(repo, at.commitSha, cursor), entries, until)
  const whole = await host.readTreeListing(repo, at.treeSha)
  if (!whole.truncated || !host.readTreePart) return { files: whole.entries.flatMap(ofEntry), isCut: whole.truncated }
  return inPages((cursor) => host.readTreePart!(repo, at.commitSha, cursor, async () => null), entries, until)
}

async function inPages(page: (cursor: string | null) => Promise<{ entries: GitTreeEntry[]; next: string | null; truncated?: boolean } | null>, most: number, until: () => boolean): Promise<Listing> {
  const files: Listed[] = []
  let [cursor, seen, isCut]: [string | null, number, boolean] = [null, 0, false]
  do {
    const found = await page(cursor)
    if (!found) break
    files.push(...found.entries.flatMap(ofEntry))
    seen += found.entries.length
    isCut ||= found.truncated === true
    cursor = found.next
    // What was listed until here is read, and the page says that there is more
    if (cursor !== null && (seen >= most || until())) return { files, isCut: true }
  } while (cursor !== null)
  return { files, isCut }
}

async function applied(host: GitHostClient, repo: RepoRef, commitSha: string, before: Listing, changes: ReadonlyArray<{ path: string; mode: string | null }>): Promise<Listing> {
  const files = new Map(before.files.map((one) => [one[0], one]))
  for (const { path, mode } of changes) {
    if (!isWanted(path)) continue
    files.delete(path)
    if (mode === null || !isFile(mode)) continue
    const blob = await host.blobAt?.(repo, commitSha, path)
    if (blob) files.set(path, [path, blob.sha, blob.size])
  }
  return { files: [...files.values()], isCut: false }
}
