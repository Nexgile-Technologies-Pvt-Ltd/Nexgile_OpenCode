/**
 * CLI-2 (#2371): changes that somebody sent along with the start of a thread, because they are at no host yet: a patch on a commit that the
 * host has. The patch lies beside the other files that came from outside, and its tree is made from it whenever one is asked for. So nothing
 * has to be kept in the repository, and a thread on a machine of its own finds the same.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { gitReason } from '../services/coding-repos/worktree'
import { FETCH_TIMEOUT_MS, git, gitFromFile, gitText } from './worktrees'

export interface SentChanges {
  /** The commit that the changes were made on. */
  base: string
  /** The patch, as `git diff --binary --full-index` writes it. */
  file: string
}

/** The changes cannot go into the repository. The message is for a person. */
export class ChangesDoNotFit extends Error {}

/** Has the commit in the repository at `top`: one that a clone does not have is asked for at the host. */
async function haveCommit(top: string, commit: string): Promise<void> {
  const isHere = async () => (await git(top, ['cat-file', '-e', `${commit}^{commit}`])).ok
  if (await isHere()) return
  await git(top, ['fetch', '--quiet', 'origin', commit], { timeoutMs: FETCH_TIMEOUT_MS })
  if (!(await isHere())) throw new ChangesDoNotFit(`The changes that came along were made on the commit ${commit.slice(0, 10)}, and the repository at its host does not have it. Push that commit, or start again from a branch that is there.`)
}

/** The tree of `base` with the changes in it, written through an index of its own: nothing of a checkout changes. */
export async function treeOfSent(top: string, { base, file }: SentChanges, scratch: string): Promise<string> {
  await haveCommit(top, base)
  mkdirSync(scratch, { recursive: true })
  const indexFile = join(scratch, `.sent-${randomUUID()}.index`)
  const env = { GIT_INDEX_FILE: indexFile }
  try {
    await gitText(top, ['read-tree', base], { env })
    const applied = await gitFromFile(top, ['apply', '--cached', '--binary', '--whitespace=nowarn'], file, { env })
    if (!applied.ok) throw new ChangesDoNotFit(`The changes that came along do not fit the commit ${base.slice(0, 10)}: ${gitReason(applied.stderr) || 'git apply failed'}`)
    return await gitText(top, ['write-tree'], { env })
  } finally {
    rmSync(indexFile, { force: true })
  }
}
