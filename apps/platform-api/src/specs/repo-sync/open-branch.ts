/**
 * Whether an export adds its commit to the pull request of the export before it (export.ts, step 3).
 *
 * It does while that pull request can still take the commit. It cannot when
 *
 * - somebody pushed to its branch: their commit would be written over;
 * - it was merged or closed meanwhile: without a webhook the platform learns that up to a quarter of an hour later, and
 *   until then the commit would go to a branch nobody looks at any more;
 * - it could not be merged with the commit on it: the base branch changed a file that the export writes too. That is what an
 *   import leaves behind that took in a change of the base branch, because the pull request's branch began before it.
 *
 * The export then makes a new branch at the head of the base branch. A file that both sides changed counts, also in different
 * lines: hosts differ in what they merge by themselves, and a new pull request is right in every case.
 *
 * GitLab, Azure DevOps and Bitbucket put a commit on its branch themselves. When the answer to that is lost, the branch has a
 * commit that nobody here knows: `isLostCommit` tells it from one that somebody else pushed (END-5).
 */
import { gitBlobSha, type GitHostClient, type GitTreeEntry, type RepoRef } from './git-host.ts'

type Head = { commitSha: string; treeSha: string }

/** An export whose pull request was open when the platform last heard of it. */
export interface EarlierExport {
  branch: string
  commitSha: string
  prNumber: number
  /** What the next commit says: a head that says it already is that commit, and its answer was lost. */
  message?: string
}

/** Whether this commit is the one that was asked for on `parentSha` with these words, and whose answer did not arrive. */
export async function isLostCommit(
  host: GitHostClient,
  ref: RepoRef,
  commitSha: string,
  asked: { parentSha: string; message: string },
  ask: <T>(call: () => Promise<T>) => Promise<T> = (call) => call(),
): Promise<boolean> {
  const parents = host.parentsOf ? await ask(() => host.parentsOf!(ref, commitSha)) : null
  if (parents?.length !== 1 || parents[0] !== asked.parentSha) return false
  const said = host.textOfCommit ? await ask(() => host.textOfCommit!(ref, commitSha)) : null
  return said !== null && said.message === asked.message.trimEnd()
}

/** The branch's head when the next commit can go on it, else null. `ask` wraps each call to the host. */
export async function branchToContinue(
  host: GitHostClient,
  ref: RepoRef,
  earlier: EarlierExport,
  base: Head & { branch: string },
  files: readonly { path: string; content: string | Uint8Array }[],
  roots: readonly string[],
  ask: <T>(call: () => Promise<T>) => Promise<T>,
): Promise<Head | null> {
  const head = await ask(() => host.getBranchHead(ref, earlier.branch))
  if (!head) return null
  if (head.commitSha !== earlier.commitSha) {
    if (earlier.message === undefined || !(await isLostCommit(host, ref, head.commitSha, { parentSha: earlier.commitSha, message: earlier.message }, ask))) return null
  }
  const request = await ask(() => host.findOpenPullRequest(ref, earlier.branch, base.branch))
  if (request?.number !== earlier.prNumber) return null
  return (await changedOnBase(host, ref, head, base, files, roots, ask)) ? null : head
}

/** Whether the base branch changed one of the files since the branch began, to something else than the export writes. */
async function changedOnBase(host: GitHostClient, ref: RepoRef, head: Head, base: Head, files: readonly { path: string; content: string | Uint8Array }[], roots: readonly string[], ask: <T>(call: () => Promise<T>) => Promise<T>): Promise<boolean> {
  const began = host.mergeBaseOf ? await ask(() => host.mergeBaseOf!(ref, head.commitSha, base.commitSha)) : null
  if (!began || began === base.commitSha) return false
  const start = await ask(() => host.getCommit(ref, began))
  if (!start || start.treeSha === base.treeSha) return false
  const shas = async (treeSha: string) => new Map((await ask(() => host.readTree(ref, treeSha, roots, files.map((f) => f.path)))).map((e: GitTreeEntry) => [e.path, e.sha]))
  const [before, now] = [await shas(start.treeSha), await shas(base.treeSha)]
  return files.some((f) => now.get(f.path) !== before.get(f.path) && now.get(f.path) !== gitBlobSha(f.content))
}
