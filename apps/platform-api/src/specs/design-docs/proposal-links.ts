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
 * RPO-1: a project may connect several repositories, and a link into another than the document's own names it
 * (`#[[file:owner/name//<path>]]`). Each named repository the project connects is checked against its own tree; a link
 * without a repository whose path is only in another one is named with the reference to write instead; and a name the
 * project does not connect is named with the connected ones (`unconnectedNames`), in a proposal of any document and,
 * before anything is written, in a suggestion (mcp/tools/suggest-spec-change.ts). The names need no GitHub.
 *
 * It answers nothing for what it cannot tell, and the proposal goes on without a note: no link, no connected repository,
 * not GitHub, a removed repository, repository sync off (`specs.repo_sync`), the GitHub App not configured, GitHub not
 * answering, Markdown over the parser's 512 KB, or (BRN-4) a repository the agent may not read for the person who asks.
 * A path a truncated tree does not list is left out (it may be there). Nothing is logged but the failure's kind.
 */
import type { OrgTx } from '@nexgile/db'
import { repositoryReference } from '@nexgile/spec-model/code-reference'
import { defaultDesignExportPath } from '@nexgile/spec-model/project-docs'
import { atMost } from '../at-most.ts'
import type { RepoRef } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import type { PersonAccessDeps } from '../../modules/repository-rights/person-access.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { DEFAULT_STEERING_ROOT } from '../store.ts'
import { projectRepositories, TREES_AT_ONCE, unreadable, type CoverageEnv } from './coverage.ts'
import { defaultBranchTree, failureOf } from './link-check.ts'
import { candidatePaths, linksOfMarkdown, namedTargets, resolveLink, type FoundLink } from './links.ts'
import type { RepositoryTree } from './tree-cache.ts'

/** At most this many paths (or names) are named in a note. */
export const OFF_BRANCH_NAMED = 8

/**
 * The links of `links` that are no file or folder of `tree`, as written (a reference's path, a link's href), each once,
 * in the order `linksOfMarkdown` reads them; `documentPath` is the design document's own file. A link that climbs out
 * of the repository is off it too. The links read are the ones into the document's own repository, or (RPO-1) with
 * `repository` the ones that name it.
 */
export function offBranchLinks(links: readonly FoundLink[], documentPath: string, tree: Pick<RepositoryTree, 'files' | 'folders' | 'truncated'>, repository?: string): string[] {
  const out: string[] = []
  for (const link of links) {
    const r = resolveLink(link, documentPath, new Map())
    if (!r || r.kind === 'external' || r.repository?.toLowerCase() !== repository?.toLowerCase()) continue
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

/** `names` in code spans, at most `OFF_BRANCH_NAMED`, then how many more. */
const named = (names: readonly string[]): string =>
  `${names.slice(0, OFF_BRANCH_NAMED).map((p) => `\`${p}\``).join(', ')}${names.length > OFF_BRANCH_NAMED ? `, and ${names.length - OFF_BRANCH_NAMED} more` : ''}`

const offBranch = (fullName: string, paths: readonly string[]): string =>
  `${paths.length === 1 ? 'one code link of the design is' : `${paths.length} code links of the design are`} no file or folder of ${fullName}'s default branch: ${named(paths)}.`

/** How a proposed document is proposed again. A real model began the second text with "Corrected revision: use this one". */
export const REPLACES = 'under the same name in this answer: it replaces this one, so say nothing in its text of a correction.'

const AGAIN = `and propose the design again ${REPLACES}`

/** RPO-8: how a design that was refused for its links is proposed again (nothing was proposed yet). */
export const REFUSED_AGAIN = 'and call propose_document again.'

/** What the answer of a design proposal adds when some of its links are off the default branch of `fullName`. */
export function offBranchLinksNote(fullName: string, paths: readonly string[], again = AGAIN): string {
  if (paths.length === 0) return ''
  return ` Note: ${offBranch(fullName, paths)} A link's path is from the repository's root exactly as your file tools list it in the checkout: not behind the repository's name or the checkout's folder, and not a path a README or another text names from a larger repository. Correct or drop each of them (only paths you have seen), ${again}`
}

/** RPO-1: the repositories a text's links name that the project does not connect, and the ones it connects. */
export interface UnconnectedNames {
  names: string[]
  connected: string[]
}

/** "`acme/apii` is no repository connected to this project (connected: `acme/web`, `acme/api`)", for a note or a refusal. */
export function unconnectedSentence({ names, connected }: UnconnectedNames): string {
  const is = names.length === 1 ? 'is no repository' : 'are no repositories'
  return `${named(names)} ${is} connected to this project (${connected.length > 0 ? `connected: ${named(connected)}` : 'none is connected'}), so nothing checks or counts the links that name ${names.length === 1 ? 'it' : 'them'}.`
}

const FORM = "A file of a connected repository other than the document's own is #[[file:<owner>/<name>//<path>]]: the repository's full name as it is connected, two slashes, then the path from that repository's root."

/** RPO-1: what the answer of a document proposal adds when its links name repositories the project does not connect. */
export function unconnectedNote(unconnected: UnconnectedNames | null): string {
  return unconnected ? ` Note: ${unconnectedSentence(unconnected)} ${FORM} Correct or drop each of these links, and propose the document again ${REPLACES}` : ''
}

/** What is wrong with the code links of a proposed design (null and empty: nothing, or it could not be told). */
export interface DesignLinkProblems {
  /** Links into the document's own repository that are off its default branch. */
  own: { fullName: string; paths: string[] } | null
  /** RPO-1: links that name a connected repository and are off its default branch. */
  others: Array<{ fullName: string; paths: string[] }>
  /** RPO-1: paths of `own` that are in exactly one other repository of the project, and the reference to write. */
  elsewhere: Array<{ path: string; repository: string; reference: string }>
  unconnected: UnconnectedNames | null
}

/** What the answer of a design proposal adds for its links; with one repository, `offBranchLinksNote`. `again`: what to do then. */
export function designLinksNote(problems: DesignLinkProblems, again = AGAIN): string {
  const { own, others, elsewhere, unconnected } = problems
  if (others.length === 0 && elsewhere.length === 0 && !unconnected) return own ? offBranchLinksNote(own.fullName, own.paths, again) : ''
  const found = elsewhere.slice(0, OFF_BRANCH_NAMED).map((e) => `\`${e.path}\` is in ${e.repository}: write ${e.reference}.`)
  return [
    ' Note:',
    ...(own && own.paths.length > 0 ? [offBranch(own.fullName, own.paths)] : []),
    ...found,
    ...others.map((o) => offBranch(o.fullName, o.paths)),
    ...(unconnected ? [unconnectedSentence(unconnected)] : []),
    `A link without a repository's name is into the document's own repository, from its root exactly as your file tools list it in the checkout. ${FORM} Correct or drop each of them (only paths you have seen), ${again}`,
  ].join(' ')
}

/** The repositories `links` name that are none of `connected` (full names; their letter case does not matter). */
export function unconnectedNames(links: readonly FoundLink[], connected: readonly string[]): UnconnectedNames | null {
  const known = new Set(connected.map((n) => n.toLowerCase()))
  const names = namedTargets(links).map((t) => t.repository).filter((n) => !known.has(n.toLowerCase()))
  return names.length > 0 ? { names, connected: [...connected] } : null
}

/** The code links of a text an agent writes; none when it cannot be parsed. */
function linksOf(markdown: string): FoundLink[] {
  try {
    return linksOfMarkdown(markdown, 'system_design')
  } catch {
    return []
  }
}

/** The repositories the links of `markdown` name that are none of `connected`, without those the links of `written` name too. */
export function newUnconnectedNames(markdown: string, connected: readonly string[], written = ''): UnconnectedNames | null {
  const out = unconnectedNames(linksOf(markdown), connected)
  if (!out || written === '') return out
  const known = new Set(namedTargets(linksOf(written)).map((t) => t.repository.toLowerCase()))
  const names = out.names.filter((n) => !known.has(n.toLowerCase()))
  return names.length > 0 ? { ...out, names } : null
}

/** RPO-1: `newUnconnectedNames` for the repositories connected to `projectId`; `written` gives a document's text when it is needed. */
export async function unconnectedNamesIn(tx: OrgTx, projectId: string, markdown: string, written: () => Promise<string> = async () => ''): Promise<UnconnectedNames | null> {
  if (namedTargets(linksOf(markdown)).length === 0) return null
  const connected = (await projectRepositories(tx, projectId)).map((r) => r.fullName)
  return newUnconnectedNames(markdown, connected) && newUnconnectedNames(markdown, connected, await written())
}

type Tree = Pick<RepositoryTree, 'files' | 'folders' | 'truncated'>

/**
 * RPO-1: what is wrong with `links` of a design whose file is `documentPath`: `names` are the project's repositories in
 * the order they were connected (the first is the document's own), `treeOf` reads one's default branch (null: it
 * cannot be read). Another repository is read only for a link that names it, or to say where a path is that is not in
 * the first one. A path behind another repository's name (`acme/api/src/a.ts`, as the agent's checkouts lie) is looked
 * for in that repository.
 */
export async function linkProblemsOf(links: readonly FoundLink[], documentPath: string, names: readonly string[], treeOf: (index: number) => Promise<Tree | null>): Promise<DesignLinkProblems> {
  const out: DesignLinkProblems = { own: null, others: [], elsewhere: [], unconnected: unconnectedNames(links, names) }
  const named = new Set(namedTargets(links).map((t) => t.repository.toLowerCase()))
  const own = names.length > 0 ? await treeOf(0) : null
  const has = (tree: Tree, p: string): 'file' | 'folder' | null => (tree.files.has(p) ? 'file' : tree.folders.has(p) ? 'folder' : null)
  const lost = own && !own.truncated && names.length > 1 ? candidatePaths(links, documentPath).filter((p) => !has(own, p)) : []
  const slot = atMost(TREES_AT_ONCE)
  // a project can have 200 of them: they are read side by side, and of each only what is asked is kept
  const read = await Promise.all(
    names.map((fullName, i) => slot(async () => {
      const isNamed = named.has(fullName.toLowerCase())
      if (i > 0 && !isNamed && lost.length === 0) return null
      const tree = i === 0 ? own : await treeOf(i)
      if (!tree) return null
      const paths = [...(i === 0 ? offBranchLinks(links, documentPath, tree) : []), ...(isNamed ? offBranchLinks(links, documentPath, tree, fullName) : [])]
      const elsewhere = i === 0 ? [] : lost.flatMap((path) => {
        const inside = path.toLowerCase().startsWith(`${fullName.toLowerCase()}/`) ? path.slice(fullName.length + 1) : path
        const kind = has(tree, inside)
        return kind ? [{ path, reference: repositoryReference(kind, fullName, inside) }] : []
      })
      return { paths, elsewhere }
    })),
  )
  const places = new Map<string, Array<{ repository: string; reference: string }>>()
  for (const [i, fullName] of names.entries()) {
    const found = read[i]
    if (!found) continue
    if (i === 0) out.own = { fullName, paths: found.paths }
    else if (found.paths.length > 0) out.others.push({ fullName, paths: found.paths })
    for (const { path, reference } of found.elsewhere) places.set(path, [...(places.get(path) ?? []), { repository: fullName, reference }])
  }
  out.elsewhere = lost.flatMap((p) => (places.get(p)?.length === 1 ? [{ path: p, ...places.get(p)![0]! }] : []))
  return out
}

export interface OffBranchEnv extends CoverageEnv {
  /** BRN-4: whether the agent may read a repository for the person who asks (`git` of the app). */
  access: PersonAccessDeps
}

/**
 * What is wrong with the links of a proposed design: against the project's first connected repository for the links
 * without a name, and against each repository the others name (see the file comment). Null without a code link.
 * `documents`: files of documents that a link may name although no repository has them (yet).
 */
export async function designLinkProblems(env: OffBranchEnv, input: { orgId: string; projectId: string; userId: string; name: string; markdown: string; documents?: ReadonlySet<string> }): Promise<DesignLinkProblems | null> {
  const { orgId, projectId, userId, documents } = input
  // (such a file is named from the root of the repository, so where the design itself is makes no difference)
  const links = linksOf(input.markdown).filter((l) => !documents || l.referencePath !== null || !documents.has(resolveLink(l, '', new Map())?.targetPath ?? ''))
  if (links.length === 0) return null
  const repositories = await env.db.withOrg(orgId, (tx) => projectRepositories(tx, projectId), { name: 'specs.design_docs.proposal_links.repository' })
  /** A repository's tree; null when it cannot be read, or not for the person who asks. */
  const treeOf = async (repo: ConnectedRepository): Promise<RepositoryTree | null> => {
    if (unreadable(env, orgId, repo)) return null
    if (await repositoryNotRead(env.access, { orgId, userId, repositoryId: repo.gitRepositoryId })) return null
    const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
    try {
      return await defaultBranchTree(env, env.host(orgId, repo), ref, repo, { cachedHead: true })
    } catch (err) {
      env.logger.warn('The links of a proposed design could not be checked', { event: 'specs.proposal_links.failed', repository_id: repo.id, error: failureOf(err, env.now()).error })
      return null
    }
  }
  const documentPath = defaultDesignExportPath(repositories[0]?.steeringRoot ?? DEFAULT_STEERING_ROOT, input.name)
  return linkProblemsOf(links, documentPath, repositories.map((r) => r.fullName), (i) => treeOf(repositories[i]!))
}
