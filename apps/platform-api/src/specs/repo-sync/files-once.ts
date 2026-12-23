/**
 * Reads the text of many files of a repository, each blob once, for jobs that keep what a file said (DBR-1.2's comparison of
 * routines, IMP-9's inventory). What was kept is asked for first; the rest is read from the host a few at a time and kept in
 * parts, so that a job that stops (a host that asks for time, a restart) goes on from there.
 */
import type { TreeFile } from '../design-docs/tree-cache.ts'
import { knownBlob } from '../design-docs/tree-store.ts'
import { blobUpTo, type GitHostClient, type RepoRef } from './git-host.ts'

/** Files asked of a host at a time. */
export const FILES_AT_ONCE = 5
/** Files that are kept together. */
const KEEP_EVERY = 100

/** A text, and which reader reads it: the same text can be asked for by two. */
export interface TextRead {
  sha: string
  kind: string
}

export interface FilesOnce<V> {
  host: GitHostClient
  ref: RepoRef
  tree: { commitSha: string; files: Map<string, TreeFile> }
  paths: readonly string[]
  /** A larger file is not read. */
  maxBytes: number
  /** Which reader a file needs; one for all when it is not given. */
  kindOf?: (path: string) => string
  /** What is kept already, by `readKey`. */
  kept: (texts: readonly TextRead[]) => Promise<ReadonlyMap<string, V>>
  read: (path: string, bytes: Uint8Array) => Promise<V>
  keep: (read: Array<TextRead & { value: V }>) => Promise<void>
}

export const readKey = ({ sha, kind }: TextRead): string => (kind === '' ? sha : `${sha} ${kind}`)

/** What each file says, in the order of `paths`; `left`: how many were not read, for they are too large or their blob is not known. */
export async function readFilesOnce<V>(o: FilesOnce<V>): Promise<{ files: Array<{ path: string; sha: string; value: V }>; left: number }> {
  const files: Array<{ path: string; sha: string; value: V }> = []
  let left = 0
  for (let at = 0; at < o.paths.length; at += KEEP_EVERY) {
    const part: Array<TextRead & { path: string }> = []
    for (const path of o.paths.slice(at, at + KEEP_EVERY)) {
      const file = o.tree.files.get(path)
      // a GitLab list that was brought up to date does not know every blob
      const known = file?.sha === '' ? await knownBlob(o.host, o.ref, o.tree, path) : file
      if (!known || known.sha === '' || (known.size ?? 0) > o.maxBytes) left++
      else part.push({ path, sha: known.sha, kind: o.kindOf?.(path) ?? '' })
    }
    const values = new Map(part.length === 0 ? [] : await o.kept(part))
    const wanted = [...new Map(part.filter((p) => !values.has(readKey(p))).map((p) => [readKey(p), p])).values()]
    const read: Array<TextRead & { value: V }> = []
    let failed: unknown
    const work = async () => {
      for (let next = wanted.shift(); next !== undefined && failed === undefined; next = wanted.shift()) {
        try {
          const bytes = await blobUpTo(o.host, o.ref, next.sha, o.maxBytes)
          if (bytes) read.push({ sha: next.sha, kind: next.kind, value: await o.read(next.path, bytes) })
        } catch (error) {
          failed ??= error
        }
      }
    }
    await Promise.all(Array.from({ length: FILES_AT_ONCE }, work))
    if (read.length > 0) await o.keep(read)
    if (failed !== undefined) throw failed
    for (const r of read) values.set(readKey(r), r.value)
    for (const p of part) {
      const value = values.get(readKey(p))
      if (value === undefined) left++
      else files.push({ path: p.path, sha: p.sha, value })
    }
  }
  return { files, left }
}

/** Old sources are often older than UTF-8. */
export function textOfSource(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}
