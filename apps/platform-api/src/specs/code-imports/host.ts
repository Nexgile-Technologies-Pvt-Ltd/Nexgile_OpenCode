/**
 * An import as a Git host (DBR-1.2, RPO-17): the `GitHostClient` that the links, the coverage and the file search read a repository
 * through, over the objects the platform keeps. It has one branch and nobody writes to it. A folder of code also has a tag
 * for each version, so that a release can name one (RPO-10).
 */
import type { Db, OrgTx } from '@nexgile/db'
import { GitHubNotFoundError, type CommitChanges } from '../../modules/git/github/client.ts'
import type { GitHostClient, GitLastChange, GitTreeEntry, RepoRef } from '../repo-sync/git-host.ts'
import { codeVersionTag, type CodeImportKind } from '@nexgile/platform-client'
import { readBlob, type SegmentReader } from './blobs.ts'
import { changedPaths, entriesOf, entryAt, IMPORT_BRANCH, importOfRepository } from './store.ts'

const MAX_CHANGED = 3_000

const gone = (what: string) => new GitHubNotFoundError('imports', 404, `the import has no such ${what}`)
const refused = async (): Promise<never> => {
  throw new Error('nothing is written to an import: the next upload makes its next commit')
}

interface Kept {
  number: number
  commitSha: string
  treeSha: string
  /** The day that the person said it is of, else when it was read. */
  dated: Date
}

const versions = (tx: OrgTx, importId: string) =>
  tx.named('specs.code_imports.commits')<Kept>`
    select number, commit_sha as "commitSha", tree_sha as "treeSha", coalesce(dated + interval '12 hours', ready_at at time zone 'UTC') at time zone 'UTC' as dated from code_import_versions
    where org_id = ${tx.orgId} and import_id = ${importId} and state = 'ready' order by number desc`

export function importHost(db: Db, objects: SegmentReader, orgId: string, gitRepositoryId: string): GitHostClient {
  const inImport = <T>(read: (tx: OrgTx, row: { id: string; kind: CodeImportKind }) => Promise<T>): Promise<T> =>
    db.withOrg(
      orgId,
      async (tx) => {
        const row = await importOfRepository(tx, gitRepositoryId)
        if (!row) throw gone('repository')
        return read(tx, row)
      },
      { name: 'specs.code_imports.host' },
    )
  const readTree = (treeSha: string): Promise<GitTreeEntry[]> => inImport((tx, { id }) => entriesOf(tx, id, treeSha))
  const commit = (v: Kept | undefined) => (v ? { commitSha: v.commitSha, treeSha: v.treeSha } : null)

  return {
    getBranchHead: (_repo: RepoRef, branch: string) => (branch === IMPORT_BRANCH ? inImport(async (tx, { id }) => commit((await versions(tx, id))[0])) : Promise.resolve(null)),
    // a commit by its first letters, as Git takes it
    getReleaseCommit: (_repo, ref) =>
      inImport(async (tx, { id, kind }) => {
        if (kind !== 'archive') return null
        const all = await versions(tx, id)
        if (ref.type === 'branch') return ref.name === IMPORT_BRANCH ? commit(all[0]) : null
        if (ref.type === 'tag') return commit(all.find((v) => codeVersionTag(v.number) === ref.name))
        const named = all.filter((v) => v.commitSha.startsWith(ref.name))
        return named.length === 1 ? commit(named[0]) : null
      }),
    getCommit: (_repo, sha) => inImport(async (tx, { id }) => commit((await versions(tx, id)).find((v) => v.commitSha === sha))),
    readTree: (_repo, treeSha) => readTree(treeSha),
    readTreeListing: async (_repo, treeSha) => ({ entries: await readTree(treeSha), truncated: false }),
    readBlob: (_repo, sha) =>
      inImport(async (tx, { id }) => {
        const blob = await readBlob(tx, objects, id, sha)
        if (!blob?.content) throw gone('file')
        return blob.content
      }),
    readFileAt: (_repo, sha, path, maxBytes) =>
      inImport(async (tx, { id }) => {
        const version = (await versions(tx, id)).find((v) => v.commitSha === sha)
        const file = version ? await entryAt(tx, id, version.treeSha, path) : null
        const blob = file && !file.folder ? await readBlob(tx, objects, id, file.sha, maxBytes) : null
        return blob ? { sha: file!.sha, bytes: blob.content } : null
      }),
    compareCommits: (_repo, base, head) =>
      inImport(async (tx, { id }): Promise<CommitChanges | null> => {
        const all = await versions(tx, id)
        const [from, to] = [base, head].map((sha) => all.find((v) => v.commitSha === sha))
        if (!from || !to) return null
        const { added, changed, removed } = await changedPaths(tx, id, from.treeSha, to.treeSha)
        const as = (status: 'added' | 'modified' | 'removed') => (path: string) => ({ path, status, previousPath: null, additions: 0, deletions: 0, patch: null })
        const files = [...added.map(as('added')), ...changed.map(as('modified')), ...removed.map(as('removed'))].sort((a, b) => (a.path < b.path ? -1 : 1))
        return { status: to.number > from.number ? 'ahead' : to.number < from.number ? 'behind' : 'identical', files: files.slice(0, MAX_CHANGED), truncated: files.length > MAX_CHANGED, totalCommits: Math.max(0, to.number - from.number) }
      }),
    historyPage: (_repo, sha) =>
      inImport(async (tx, { id }) => {
        const all = await versions(tx, id)
        const from = all.findIndex((v) => v.commitSha === sha)
        return from < 0 ? null : { commits: all.slice(from).map((v) => ({ sha: v.commitSha, at: v.dated })), next: null }
      }),
    lastChangeOf: (_repo, ref, path) =>
      inImport(async (tx, { id }) => {
        const all = await versions(tx, id)
        const from = all.findIndex((v) => v.commitSha === ref || ref === IMPORT_BRANCH)
        let last: GitLastChange | null = null
        let now: string | null = null
        for (const v of from < 0 ? [] : all.slice(from)) {
          const then = path === '' ? v.treeSha : ((await entryAt(tx, id, v.treeSha, path))?.sha ?? null)
          if (then === null) return last
          if (now !== null && then !== now) return last
          now = then
          last = { commitSha: v.commitSha, at: v.dated }
        }
        return last
      }),
    createCommit: refused,
    createBranch: refused,
    firstCommit: refused,
    listBranches: async () => ({ branches: [], truncated: false }),
    deleteBranch: refused,
    updateBranch: refused,
    findOpenPullRequest: refused,
    openPullRequest: refused,
    updatePullRequestBody: refused,
    closePullRequest: refused,
  }
}
