/**
 * What a repository's `.nexgileignore` hides from the agent (E6-4), for what the platform itself reads from the Git host
 * and gives to an agent: the tools of the MCP server that open a file, and the differences in a prompt. In a workspace
 * the agent's own file tools ask the same rules (`@nexgile/shared/ignore`), and so do the code graph and the history of
 * lines.
 *
 * The files of the default branch as it is now decide, whatever commit is read: a file that is hidden today is not shown
 * as it was a month ago. A file in any folder counts for what is under that folder. People are not kept from anything:
 * what they may read is a matter of their role.
 */
import { IGNORE_FILE } from '@nexgile/shared/codebase-index/repository-rules'
import { matchIgnoreLayers, parseIgnoreFile, type IgnoreLayer } from '@nexgile/shared/ignore/matcher'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { ruleFilesIn } from './code-rules.ts'
import { defaultBranchTree, type TreeEnv } from './link-check.ts'
import type { RepositoryTree } from './tree-cache.ts'

export type HiddenFromAgent = (path: string) => boolean

const known = new WeakMap<RepositoryTree, Promise<HiddenFromAgent>>()

/** The rules of these ignore files. Pure. */
export function hiddenBy(files: ReadonlyArray<{ path: string; text: string }>): HiddenFromAgent {
  const depth = (base: string) => (base === '' ? 0 : base.split('/').length)
  const layers = files
    .flatMap(({ path, text }): IgnoreLayer[] => {
      const rules = parseIgnoreFile(text, { source: path, nocase: true })
      return rules.length > 0 ? [{ base: path.slice(0, Math.max(0, path.length - IGNORE_FILE.length - 1)), rules }] : []
    })
    .sort((a, b) => depth(a.base) - depth(b.base))
  return (path) => layers.length > 0 && matchIgnoreLayers(layers, path).ignored
}

/** Asks for the repository's ignore files. The host's failures are thrown: without them nobody knows what is hidden. */
export async function hiddenFromAgent(env: TreeEnv, host: GitHostClient, ref: RepoRef, repo: ConnectedRepository): Promise<HiddenFromAgent> {
  const tree = await defaultBranchTree(env, host, ref, repo, { cachedHead: true, stale: true })
  let rules = known.get(tree)
  if (!rules) {
    const paths = [...tree.files].flatMap(([path, f]) => (f.type === 'blob' && !f.link && (path === IGNORE_FILE || path.endsWith(`/${IGNORE_FILE}`)) ? [{ path }] : []))
    rules = ruleFilesIn(env.trees, host, ref, tree, paths).then(hiddenBy)
    known.set(tree, rules)
    rules.catch(() => known.delete(tree))
  }
  return rules
}
