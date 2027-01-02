/**
 * Files kept in Git LFS whose content was fetched into a checkout or a worktree (RPO-11). Git still has the pointer: it is
 * told to take the file as unchanged (`--assume-unchanged`), so that no status shows it and no commit takes 50 MB into the
 * repository. A list in the worktree's own Git folder names these files. Before the app itself moves, merges, saves or
 * removes a worktree, it puts the pointers back: Git refuses to replace a file that differs from what it knows, and a
 * saved copy must not hold the content. A file that someone changed is a change again then, and stays.
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { lfsPointerOf } from '@nexgile/shared/codebase-index/git-pointers'
import { runGitResult } from '../git'

const LIST = 'nexgile-large-files'
const GIT_TIMEOUT_MS = 30_000
/**
 * The commands below work on pointers, so Git LFS, where a machine has it, has no part in them. It would fetch the content
 * again in place of the pointer, and when it cannot, Git has removed the file by then and writes nothing. And a command
 * that writes the index may pass other files through it, and fails with it.
 */
const WITHOUT_LFS = ['clean=', 'smudge=', 'process=', 'required=false'].flatMap(setting => ['-c', `filter.lfs.${setting}`])

async function listFile(worktree: string): Promise<string | null> {
  const at = await runGitResult(worktree, ['rev-parse', '--git-path', LIST], GIT_TIMEOUT_MS)
  return at.ok && at.stdout ? resolve(worktree, at.stdout) : null
}

const listed = (file: string): string[] => {
  try {
    return readFileSync(file, 'utf8').split('\0').filter(Boolean)
  } catch {
    return []
  }
}

export const sha256OfFile = (path: string): Promise<string> =>
  new Promise((done, fail) => {
    const hash = createHash('sha256')
    createReadStream(path).on('error', fail).on('data', chunk => hash.update(chunk)).on('end', () => done(hash.digest('hex')))
  })

/** Notes that the file at `path` (from the root of `worktree`) has its content now. False when Git does not know the file. */
export async function noteFetchedLargeFile(worktree: string, path: string): Promise<boolean> {
  const file = await listFile(worktree)
  if (!file) return false
  // First the list: a file that Git was told to pass over and that no list names would stay so
  saveFileSync(file, [...new Set([...listed(file), path])].join('\0'))
  return (await runGitResult(worktree, [...WITHOUT_LFS, 'update-index', '--assume-unchanged', '--', path], GIT_TIMEOUT_MS)).ok
}

/** Puts the pointers back in `worktree`, except of files that someone changed since. Never throws. */
export async function putPointersBack(worktree: string): Promise<void> {
  try {
    const file = await listFile(worktree)
    if (!file || !existsSync(file)) return
    for (const path of listed(file)) {
      if (!(await runGitResult(worktree, [...WITHOUT_LFS, 'update-index', '--no-assume-unchanged', '--', path], GIT_TIMEOUT_MS)).ok) continue
      const pointer = lfsPointerOf((await runGitResult(worktree, ['cat-file', 'blob', `:${path}`], GIT_TIMEOUT_MS)).stdout)
      const at = join(worktree, path)
      const stat = lstatSync(at, { throwIfNoEntry: false })
      if (!pointer || !stat?.isFile() || stat.size !== pointer.size || (await sha256OfFile(at)) !== pointer.oid) continue
      await runGitResult(worktree, [...WITHOUT_LFS, 'checkout-index', '--force', '--', path], GIT_TIMEOUT_MS)
    }
    rmSync(file, { force: true })
  } catch { /* what is left is a change that Git shows */ }
}
