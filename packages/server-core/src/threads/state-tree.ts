/**
 * The files of a checkout as they stand now, as a tree: tracked changes and new files, not what Git ignores. It is written through an index of its own, so nothing of
 * the checkout changes. This is done where a thread's turn starts, for each look at its changes, around its tests and before its folder is removed.
 *
 * A new index knows nothing of the files, so Git reads every one of them: of 100,000 files for 7 seconds on a small runner, each time (#2305). The checkout's own
 * index knows which files are as they were when Git last looked. So in a large repository the work starts from a copy of it, and only what changed since is read.
 */
import { randomUUID } from 'node:crypto'
import { rmSync, statSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { copyProjectFile } from '@nexgile/shared/agent/project-files'
import { ownGitDir } from '@nexgile/shared/sandbox'
import { mkdirSync } from '@nexgile/shared/utils/guarded-fs'
import { git, gitText } from './run-git'

/** An index of this size names about 10,000 files. Git reads fewer as fast as it answers the two questions more. */
const LARGE_INDEX_BYTES = 1024 * 1024
/** The names of a million files. */
const LIST_MAX_BYTES = 128 * 1024 * 1024
/** Files that Git was told not to look at (`update-index --assume-unchanged`, `--skip-worktree`), in `ls-files -v`. */
const NOT_LOOKED_AT = /^[a-zS] /m
/** Neither asks a program that watches the folder, nor writes a part of this index into the repository. */
const PLAIN_INDEX = ['-c', 'core.fsmonitor=false', '-c', 'core.splitIndex=false']

/**
 * Writes `indexFile` as the files of HEAD, with what the checkout's own index knows of those on the disk. False when that is not worth it or cannot be had; then
 * there is no file.
 */
async function startFromOwnIndex(top: string, indexFile: string, noHooks: string[], largeFrom: number): Promise<boolean> {
  try {
    const folder = ownGitDir(top)
    if (!folder) return false
    const own = join(folder, 'index')
    const { size, mtimeMs } = statSync(own)
    if (size < largeFrom) return false
    copyProjectFile(own, indexFile)
    // Git reads a file again that changed when its index was written or later. So the copy is a little older than the index, never newer
    const at = (Math.floor(mtimeMs) - 1) / 1000
    utimesSync(indexFile, at, at)
    const env = { GIT_INDEX_FILE: indexFile }
    // Not `-u`: nothing is written into the checkout. An entry of HEAD that is the same in the copy keeps what is known of its file
    const [read, listed] = await Promise.all([
      git(top, [...noHooks, ...PLAIN_INDEX, 'read-tree', '--reset', 'HEAD'], { env }),
      git(top, [...PLAIN_INDEX, 'ls-files', '-v'], { env, maxBytes: LIST_MAX_BYTES }),
    ])
    // What a person or a command changed in such a file belongs to the state all the same
    if (read.ok && listed.ok && !NOT_LOOKED_AT.test(listed.stdout)) return true
  } catch {
    // No index yet, or one that may not be read
  }
  rmSync(indexFile, { force: true })
  return false
}

export async function stateTreeOf(top: string, options: {
  /** The folder for the index. */
  scratch: string
  /** What the index is called there. */
  name: string
  noHooks: string[]
  timeoutMs: number
  /** Instead of `LARGE_INDEX_BYTES` (tests) */
  largeFrom?: number
}): Promise<string> {
  mkdirSync(options.scratch, { recursive: true })
  // A name of its own for each read. With a shared one, the read that ends first removes the file, and git writes an empty tree
  // for the other: every file of the repository as deleted, in Review changes and in what Apply to my folder brings over
  const indexFile = join(options.scratch, `.${options.name}-${randomUUID()}.index`)
  const env = { GIT_INDEX_FILE: indexFile }
  try {
    const { noHooks, largeFrom = LARGE_INDEX_BYTES } = options
    if (!(await startFromOwnIndex(top, indexFile, noHooks, largeFrom))) await gitText(top, [...noHooks, 'read-tree', 'HEAD'], { env })
    await gitText(top, [...noHooks, ...PLAIN_INDEX, 'add', '-A', '--', '.'], { env, timeoutMs: options.timeoutMs })
    return await gitText(top, ['write-tree'], { env })
  } finally {
    rmSync(indexFile, { force: true })
  }
}
