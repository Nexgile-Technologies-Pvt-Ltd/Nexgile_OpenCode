/**
 * Whether a repository has no test at all, from the list of its files on the Git host (IMP-2). The code graph answers which
 * tests reach a line, and the graph is on the agent's machine: while that sleeps, nobody knows it of any rule. That there is
 * not one test file in the repository needs no machine, and then no rule of it is held by one.
 *
 * It says so only when it is sure. A list that is cut, a submodule, a language that keeps its tests beside the code or whose
 * tests have no names of their own, or a file whose path only hints at a test: then nobody knows it, as before.
 */
import { fileTypeOf } from '@nexgile/shared/codebase-index/file-types'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { hostIn, projectRepositories, unreadable, type CoverageEnv } from '../design-docs/coverage.ts'
import { defaultBranchTree } from '../design-docs/link-check.ts'
import type { RepositoryTree } from '../design-docs/tree-cache.ts'

/** Endings of languages whose test tools want a name or a folder of its own for a test. Not Rust, Zig or D, and no language of a mainframe. */
const NAMED_TESTS: ReadonlySet<string> = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'java', 'kt', 'kts', 'groovy', 'gradle', 'scala', 'cs', 'vb', 'py', 'go', 'rb', 'php', 'swift', 'dart', 'ex', 'exs', 'sh', 'bash', 'ps1', 'bat', 'cmd'])
/** Anything in a path that could mean a test: `tests.py`, `spec/`, `CheckoutTestBase.java`, and also `latest.ts`, of which nobody is sure. */
const HINT = /test|spec|e2e|cypress|mock|verif/i

export function hasNoTest({ files, truncated }: Pick<RepositoryTree, 'files' | 'truncated'>): boolean {
  if (truncated) return false
  let code = 0
  for (const [path, file] of files) {
    if (file.type === 'commit' || isTestPath(path)) return false
    const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
    const ending = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
    const type = fileTypeOf(name, ending)
    if (!type || type.group === 'build' || type.group === 'document') continue
    if (HINT.test(path) || type.language === 'PL/SQL' || (type.group === 'source' && !NAMED_TESTS.has(ending))) return false
    if (type.group !== 'data') code += 1
  }
  return code > 0
}

/** The answer for one connected repository of a project. A host that does not answer leaves it unknown: the report is made without it. */
export async function repositoryHasNoTest(env: CoverageEnv, at: { orgId: string; projectId: string; gitRepositoryId: string }): Promise<boolean> {
  const { orgId, projectId, gitRepositoryId } = at
  const repo = (await env.db.withOrg(orgId, (tx) => projectRepositories(tx, projectId), { name: 'specs.impact.no_tests' })).find((r) => r.gitRepositoryId === gitRepositoryId)
  if (!repo || unreadable(env, orgId, repo)) return false
  try {
    return hasNoTest(await defaultBranchTree(env, env.host(orgId, repo), { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, repo, { cachedHead: true, stale: true }))
  } catch (err) {
    env.logger.info('The files of a repository could not be listed for an impact report', { event: 'specs.impact.files_unread', org_id: orgId, repository_id: gitRepositoryId, error: err instanceof Error ? err.name : 'unknown' })
    return false
  }
}
