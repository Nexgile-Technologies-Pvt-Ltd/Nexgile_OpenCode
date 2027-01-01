/** What a job writes and reads at a host (STU-11, BLD-9): a commit on a branch, the folder of a package at a commit, and a name that no branch has yet. */
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { GitHostBranchMovedError, type GitHostClient, type RepoRef } from '../../specs/repo-sync/git-host.ts'
import { folderOf, inFolder, type Folder } from './folder.ts'
import { OutOfStep, PASSING, problemOfHost } from './problems.ts'

/** The folder of a package in a repository. */
export interface FolderPlace {
  host: GitHostClient
  ref: RepoRef
  provider: string
  folder: string
}

/** A host's refusal of something that writes. */
export async function writing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    const facts = problemOfHost(err, true)
    throw facts && !PASSING.has(facts.code) ? new OutOfStep(facts) : err
  }
}

export async function folderAt({ host, ref, folder }: Pick<FolderPlace, 'host' | 'ref' | 'folder'>, treeSha: string): Promise<Folder> {
  const { entries, truncated } = await host.readTreeListing(ref, treeSha, folder === '' ? undefined : [folder])
  if (truncated) throw new OutOfStep({ code: 'repository_too_large' })
  return folderOf(entries, folder)
}

/** One commit after `parentSha`, on a branch that is there, or on a new one that begins with it. */
export async function commitOn(
  { host, ref, provider, folder }: FolderPlace,
  { branch, isThere, parentSha, texts, gone, message }: { branch: string; isThere: boolean; parentSha: string; texts: ReadonlyMap<string, string>; gone: readonly string[]; message: string },
): Promise<string> {
  const parent = await host.getCommit(ref, parentSha)
  if (!parent) throw new GitHostBranchMovedError(branch)
  const files = [...texts].map(([path, content]) => ({ path: inFolder(folder, path), content: bytesOfWords(content) }))
  return writing(async () => {
    const { commitSha } = await host.createCommit(ref, { parentSha, baseTreeSha: parent.treeSha, files, deleted: gone.map((path) => inFolder(folder, path)), message, branch, ...(folder !== '' && { roots: [folder] }) })
    // the other hosts put the commit on the branch themselves
    if (provider !== 'github') return commitSha
    if (!isThere) {
      try {
        await host.createBranch(ref, branch, commitSha)
      } catch (err) {
        // GitHub only says that there is one: somebody was faster, or its answer to us was lost
        const head = await host.getBranchHead(ref, branch).catch(() => null)
        if (!head) throw err
        if (head.commitSha !== commitSha) throw new GitHostBranchMovedError(branch)
      }
    } else if ((await host.updateBranch(ref, branch, commitSha)) === 'not_fast_forward') {
      if ((await host.getBranchHead(ref, branch))?.commitSha !== parentSha) throw new GitHostBranchMovedError(branch)
      throw new OutOfStep({ code: 'branch_protected' })
    }
    return commitSha
  })
}

/** This name, or the first one with a number behind it that no branch has. */
export async function freeName({ host, ref }: Pick<FolderPlace, 'host' | 'ref'>, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const branch = n === 1 ? name : `${name}-${n}`
    if (!(await host.getBranchHead(ref, branch))) return branch
  }
}
