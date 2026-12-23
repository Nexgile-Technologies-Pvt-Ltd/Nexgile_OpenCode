/**
 * Which folders of a repository people change (RPO-6): how often its files changed in the last year, added up by the
 * folder each is in. A project whose repository is larger than the index chooses the folders that come first, and this is
 * half of what it is proposed. Folder names only, and never in a log.
 */

/** The commits that are counted: those of the last year, the newest first, at most this many. */
export const CHANGES_SINCE = '1 year ago'
export const CHANGES_MAX_COMMITS = 20_000
export const CHANGES_MAX_FOLDERS = 2_000
/** Their list is read up to here: about 100 bytes a file. What is cut off are the oldest. */
export const CHANGES_MAX_STDOUT_BYTES = 32 * 1024 * 1024

export interface FolderChanges {
  /** From the root of the repository; empty for the files in the root itself. */
  folder: string
  changes: number
}

/** `git log`'s arguments for `foldersOfChanges`: the paths of each commit, no renames, so that no file's text is needed. */
export function changesLogArgs(clone: string, commit: string): string[] {
  return ['-C', clone, 'log', `--since=${CHANGES_SINCE}`, `--max-count=${CHANGES_MAX_COMMITS}`, '--no-merges', '--no-renames', '--name-only', '--format=', '-z', commit, '--']
}

/** The folders with the most changes first, then by their name; at most `max`. */
export function foldersOfChanges(paths: string, max = CHANGES_MAX_FOLDERS): FolderChanges[] {
  const byFolder = new Map<string, number>()
  for (const path of paths.split('\u0000')) {
    if (!path) continue
    const folder = path.slice(0, Math.max(0, path.lastIndexOf('/')))
    byFolder.set(folder, (byFolder.get(folder) ?? 0) + 1)
  }
  return [...byFolder]
    .map(([folder, changes]) => ({ folder, changes }))
    .sort((a, b) => b.changes - a.changes || (a.folder < b.folder ? -1 : 1))
    .slice(0, max)
}
