/**
 * The epic BRN (#615): the code links of a proposed system design document that are no file or folder of the default
 * branch, so that `propose_document` tells the agent in its answer (`offBranchLinksNote`, mcp/tools/propose.ts) and the
 * agent proposes the design again with the right paths. A real model's Reverse engineering runs on a folder of a
 * monorepo linked paths from the monorepo's root (`apps/platform-api/scripts`, `packages/…`), paths behind the
 * repository's name (`owner/name/src/index.ts`, the folder of the workspace's checkout), and files that are not there;
 * the link check finds them only once the person created the document, and the code they meant counts as not covered.
 *
 * The links resolve as the created document's would (links.ts): against the project's first connected repository (a
 * new design document has none of its own), a `#[[file:…]]` or `#[[folder:…]]` reference from the repository's root,
 * a relative link from the document's default file (`<steering root>/design-<name>.md`). A link to another document's
 * file counts as off the branch too: a design's links are read as links to the code. The tree is the coverage's
 * (`defaultBranchTree`, tree-cache.ts, through PLT-05's `spec_link_check` token), read at most once a head commit.
 *
 * It answers null when it cannot tell, and the proposal goes on without a note: no link, no connected repository, not
 * GitHub, a removed repository, repository sync off (`specs.repo_sync`), the GitHub App not configured, GitHub not
 * answering, Markdown over the parser's 512 KB, or (BRN-4) a repository the agent may not read for the person who asks.
 * A path a truncated tree does not list is left out (it may be there). Nothing is logged but the failure's kind.
 */
import { defaultDesignExportPath } from '@nexgile/spec-model/project-docs'
import type { RepoRef } from '../repo-sync/git-host.ts'
import type { PersonAccessDeps } from '../../modules/git/person-access.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { projectRepositories, type CoverageEnv } from './coverage.ts'
import { defaultBranchTree, failureOf } from './link-check.ts'
import { linksOfMarkdown, resolveLink, type FoundLink } from './links.ts'
import type { RepositoryTree } from './tree-cache.ts'

/** At most this many paths are named in a note. */
export const OFF_BRANCH_NAMED = 8

/**
 * The links of `links` that are no file or folder of `tree`, as written (a reference's path, a link's href), each once,
 * in the order `linksOfMarkdown` reads them; `documentPath` is the design document's own file. A link that climbs out
 * of the repository is off it too.
 */
export function offBranchLinks(links: readonly FoundLink[], documentPath: string, tree: Pick<RepositoryTree, 'files' | 'folders' | 'truncated'>): string[] {
  const out: string[] = []
  for (const link of links) {
    const r = resolveLink(link, documentPath, new Map())
    // RPO-1: a link that names its repository is not of this tree
    if (!r || r.kind === 'external' || r.repository !== undefined) continue
    const written = link.referencePath ?? link.href
    if (r.status === 'outside_repo' || r.targetPath === null) {
      if (!out.includes(written)) out.push(written)
      continue
    }
    if (tree.files.has(r.targetPath) || tree.folders.has(r.targetPath)) continue
    if (tree.truncated) continue
    if (!out.includes(written)) out.push(written)
  }
  return out
}

/** What the answer of a design proposal adds when some of its links are off the default branch of `fullName`. */
export function offBranchLinksNote(fullName: string, paths: readonly string[]): string {
  if (paths.length === 0) return ''
  const named = `${paths.slice(0, OFF_BRANCH_NAMED).map((p) => `\`${p}\``).join(', ')}${paths.length > OFF_BRANCH_NAMED ? `, and ${paths.length - OFF_BRANCH_NAMED} more` : ''}`
  return ` Note: ${paths.length === 1 ? 'one code link of the design is' : `${paths.length} code links of the design are`} no file or folder of ${fullName}'s default branch: ${named}. A link's path is from the repository's root exactly as your file tools list it in the checkout: not behind the repository's name or the checkout's folder, and not a path a README or another text names from a larger repository. Correct or drop each of them (only paths you have seen), and propose the design again under the same name in this answer, telling the person to create only the later one.`
}

export interface OffBranchEnv extends CoverageEnv {
  /** BRN-4: whether the agent may read a repository for the person who asks (`git` of the app). */
  access: PersonAccessDeps
}

/** The design's links that are off the default branch of the project's first connected repository (see the file comment). */
export async function designLinksOffBranch(
  env: OffBranchEnv,
  input: { orgId: string; projectId: string; userId: string; name: string; markdown: string },
): Promise<{ fullName: string; paths: string[] } | null> {
  let links: FoundLink[]
  try {
    links = linksOfMarkdown(input.markdown, 'system_design')
  } catch {
    return null
  }
  if (links.length === 0 || !env.enabled(input.orgId) || !env.githubConfigured) return null
  const [repo] = await env.db.withOrg(input.orgId, (tx) => projectRepositories(tx, input.projectId), { name: 'specs.design_docs.proposal_links.repository' })
  if (!repo || repo.provider !== 'github' || repo.removed) return null
  if (await repositoryNotRead(env.access, { orgId: input.orgId, userId: input.userId, repositoryId: repo.gitRepositoryId })) return null
  const ref: RepoRef = { orgId: input.orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  let tree: RepositoryTree
  try {
    tree = await defaultBranchTree(env, env.host(input.orgId, repo), ref, repo, { cachedHead: true })
  } catch (err) {
    env.logger.warn('The links of a proposed design could not be checked', { event: 'specs.proposal_links.failed', repository_id: repo.id, error: failureOf(err, env.now()).error })
    return null
  }
  return { fullName: repo.fullName, paths: offBranchLinks(links, defaultDesignExportPath(repo.steeringRoot, input.name), tree) }
}
