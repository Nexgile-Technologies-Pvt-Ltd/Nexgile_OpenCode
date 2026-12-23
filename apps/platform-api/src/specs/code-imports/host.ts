/**
 * An import as a Git host (DBR-1.2): the `GitHostClient` that the links, the coverage and the file search read a repository
 * through, over the objects the platform keeps. It has one branch and nobody writes to it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { GitHubNotFoundError, type CommitChanges } from '../../modules/git/github/client.ts'
import type { GitHostClient, GitTreeEntry, RepoRef } from '../repo-sync/git-host.ts'
import { entriesOf, filesOf, IMPORT_BRANCH, importOfRepository, objectContent } from './store.ts'

const MAX_CHANGED = 3_000

const gone = (what: string) => new GitHubNotFoundError('imports', 404, `the import has no such ${what}`)
const refused = async (): Promise<never> => {
  throw new Error('nothing is written to an import: a new export makes its next commit')
}

interface Kept {
  number: number
  commitSha: string
  treeSha: string
  readyAt: Date
}

const versions = (tx: OrgTx, importId: string) =>
  tx.named('specs.code_imports.commits')<Kept>`
    select number, commit_sha as "commitSha", tree_sha as "treeSha", ready_at as "readyAt" from code_import_versions
    where org_id = ${tx.orgId} and import_id = ${importId} and state = 'ready' order by number desc`

export function importHost(db: Db, orgId: string, gitRepositoryId: string): GitHostClient {
  const inImport = <T>(read: (tx: OrgTx, importId: string) => Promise<T>): Promise<T> =>
    db.withOrg(
      orgId,
      async (tx) => {
        const row = await importOfRepository(tx, gitRepositoryId)
        if (!row) throw gone('repository')
        return read(tx, row.id)
      },
      { name: 'specs.code_imports.host' },
    )
  const readTree = (treeSha: string): Promise<GitTreeEntry[]> => inImport((tx, importId) => entriesOf(tx, importId, treeSha))
  const commit = (v: Kept | undefined) => (v ? { commitSha: v.commitSha, treeSha: v.treeSha } : null)

  return {
    getBranchHead: (_repo: RepoRef, branch: string) => (branch === IMPORT_BRANCH ? inImport(async (tx, id) => commit((await versions(tx, id))[0])) : Promise.resolve(null)),
    // RPO-10: a release names a branch, tag or commit of a Git host; an import has none
    getReleaseCommit: () => Promise.resolve(null),
    getCommit: (_repo, sha) => inImport(async (tx, id) => commit((await versions(tx, id)).find((v) => v.commitSha === sha))),
    readTree: (_repo, treeSha) => readTree(treeSha),
    readTreeListing: async (_repo, treeSha) => ({ entries: await readTree(treeSha), truncated: false }),
    readBlob: (_repo, sha) =>
      inImport(async (tx, id) => {
        const content = await objectContent(tx, id, sha, 'blob')
        if (!content) throw gone('file')
        return content
      }),
    readFileAt: (_repo, sha, path, maxBytes) =>
      inImport(async (tx, id) => {
        const version = (await versions(tx, id)).find((v) => v.commitSha === sha)
        const blob = version && (await filesOf(tx, id, version.treeSha)).get(path)
        const content = blob ? await objectContent(tx, id, blob, 'blob') : null
        if (!blob || !content) return null
        return content.byteLength > maxBytes ? { sha: blob, bytes: null } : { sha: blob, bytes: content }
      }),
    compareCommits: (_repo, base, head) =>
      inImport(async (tx, id): Promise<CommitChanges | null> => {
        const all = await versions(tx, id)
        const [from, to] = [base, head].map((sha) => all.find((v) => v.commitSha === sha))
        if (!from || !to) return null
        const before = await filesOf(tx, id, from.treeSha)
        const after = await filesOf(tx, id, to.treeSha)
        const paths = [...new Set([...before.keys(), ...after.keys()])].filter((p) => before.get(p) !== after.get(p)).sort()
        const file = (path: string) => ({ path, status: !before.has(path) ? ('added' as const) : !after.has(path) ? ('removed' as const) : ('modified' as const), previousPath: null, additions: 0, deletions: 0, patch: null })
        return { status: to.number > from.number ? 'ahead' : to.number < from.number ? 'behind' : 'identical', files: paths.slice(0, MAX_CHANGED).map(file), truncated: paths.length > MAX_CHANGED, totalCommits: Math.max(0, to.number - from.number) }
      }),
    historyPage: (_repo, sha) =>
      inImport(async (tx, id) => {
        const all = await versions(tx, id)
        const from = all.findIndex((v) => v.commitSha === sha)
        return from < 0 ? null : { commits: all.slice(from).map((v) => ({ sha: v.commitSha, at: v.readyAt })), next: null }
      }),
    lastChangeOf: (_repo, ref, path) =>
      inImport(async (tx, id) => {
        const all = await versions(tx, id)
        const from = all.findIndex((v) => v.commitSha === ref || ref === IMPORT_BRANCH)
        const inside = (files: Map<string, string>) => JSON.stringify([...files].filter(([p]) => p === path || p.startsWith(`${path}/`)).sort())
        let last: Date | null = null
        let now: string | null = null
        for (const v of from < 0 ? [] : all.slice(from)) {
          const then = inside(await filesOf(tx, id, v.treeSha))
          if (now !== null && then !== now) return last
          if (then === '[]') return null
          now = then
          last = v.readyAt
        }
        return last
      }),
    createCommit: refused,
    createBranch: refused,
    updateBranch: refused,
    findOpenPullRequest: refused,
    openPullRequest: refused,
    updatePullRequestBody: refused,
  }
}
