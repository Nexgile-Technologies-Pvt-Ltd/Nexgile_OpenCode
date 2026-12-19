/**
 * SPC-09 step 5: checks a document's code links against its repository's default branch.
 *
 * The repository is a system design document's own (`repository_id`), else the project's first connected one (the
 * one links are resolved against). Through SPC-13's `GitHostClient`, with PLT-05's `spec_link_check` installation
 * token (contents and metadata read), the check asks for the default branch head, reads its recursive tree once per
 * head commit (tree-cache.ts, 10 minutes) and gives each of the document's first 500 code links (`linksChecked`) a
 * status:
 *
 * - `ok`: the path is a file or folder of the tree (a line anchor within the file's lines);
 * - `missing`: it is not, or the anchor is past the last line (or on a folder);
 * - `unchecked`: the tree was truncated and does not list it, the anchor is on a file over 1 MB (never read), or the
 *   link is past the 500th.
 *
 * `outside_repo` links were set when the links were stored and are never sent to GitHub; external links are never
 * fetched. A line anchor reads the file once per blob (its lines are counted and the text dropped: never stored,
 * logged or returned). Statuses are written by `href`, so a rebuild of the links meanwhile keeps the statuses of the
 * links it kept.
 *
 * When the check cannot read GitHub, the links keep their last status and `spec_document_link_checks` records why:
 * `installation_suspended` or `installation_removed` (PLT-05's `GitHubInstallationUnavailableError`: no retry),
 * `repository_removed` (the repository or its default branch is gone: no retry), `rate_limited` (retried at GitHub's
 * reset time), `github_unavailable` (an error or timeout: the job retries with backoff, 5 attempts, then is dead), and
 * `no_repository` when the project has none connected.
 *
 * BRN-3 step 3: when links that were `ok` at an earlier commit are `missing` now, `follow` (moved-links.ts) is given
 * them before the statuses are written: it asks the host what happened to their files and suggests the new path of a
 * moved one or comments on a deleted one. Its failure is logged (`specs.links.follow_failed`) and the check goes on.
 *
 * Metrics: `specs_link_check_duration_seconds{result}`, `specs_link_check_github_calls_total{result}`,
 * `specs_link_tree_cache_total{result}`, `specs_links_status_total{status}`. Logs: `specs.links.checked` (the
 * document id, counts per status, the commit and the duration) and `specs.links.check_failed` (the document id, the
 * error and GitHub's status code); never paths or hrefs.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { DESIGN_DOC_LIMITS, REPOSITORY_PATH_LIMITS, type DocumentLinkStatus, type RepositoryPathList } from '@nexgile/platform-client'
import { fuzzyFilter } from '@nexgile/shared/search'
import { RetryJobAt } from '../../jobs/registry.ts'
import { ApiError } from '../../http/errors.ts'
import { GitHubError, GitHubNotFoundError, GitHubRateLimitError, isGitHubUnavailable } from '../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError } from '../../modules/git/github/tokens.ts'
import type { Logger } from '../../observability/logger.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import { connectedRepository, type ConnectedRepository } from '../repo-sync/store.ts'
import type { FollowInput } from './moved-links.ts'
import { documentRepositoryOf } from './store.ts'
import { countLines, TreeCache, treeOf, type RepositoryTree } from './tree-cache.ts'

/** Files larger than this are not read for a line anchor (the anchor stays `unchecked`). */
export const LINE_ANCHOR_MAX_BYTES = 1024 * 1024

export type LinkCheckError = 'github_unavailable' | 'rate_limited' | 'installation_suspended' | 'installation_removed' | 'repository_removed' | 'no_repository'

export interface LinkCheckMetrics {
  duration?: { observe(labels: { result: string }, seconds: number): void }
  githubCalls?: { inc(labels: { result: string }): void }
  treeCache?: { inc(labels: { result: string }): void }
  statuses?: { inc(labels: { status: string }, value?: number): void }
}

export interface LinkCheckEnv {
  db: Db
  /** The Git host of a connected repository (GitHub with `spec_link_check` tokens; memory in unit tests). */
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  trees: TreeCache
  now: () => number
  logger: Logger
  metrics?: LinkCheckMetrics
  /** BRN-3: follows up the links a push made `missing` (moved-links.ts' `followMissingLinks`); none in unit tests. */
  follow?: (input: FollowInput) => Promise<unknown>
}

/** The trees of this instance (link checks and the path picker share them). */
export const sharedTrees = new TreeCache()

/**
 * The tree of the repository's default branch head, read once per head commit (`trees`). With `cachedHead` (the
 * picker) the head the cache saw in the last 30 seconds is used. `call` wraps each GitHub call (metrics).
 */
export async function defaultBranchTree(
  env: Pick<LinkCheckEnv, 'trees' | 'metrics'>,
  host: GitHostClient,
  ref: RepoRef,
  repo: ConnectedRepository,
  opts: { cachedHead?: boolean; call?: <T>(fn: () => Promise<T>) => Promise<T> } = {},
): Promise<RepositoryTree> {
  const call = opts.call ?? (<T>(fn: () => Promise<T>) => fn())
  let head = opts.cachedHead ? env.trees.head(repo.id) : null
  if (!head) {
    head = await call(() => host.getBranchHead(ref, repo.defaultBranch ?? 'main'))
    if (!head) throw new GitHubNotFoundError('repos.branch', 404, 'the default branch is gone')
    env.trees.putHead(repo.id, head)
  }
  let tree = env.trees.tree(repo.id, head.commitSha)
  env.metrics?.treeCache?.inc({ result: tree ? 'hit' : 'miss' })
  if (!tree) {
    const { treeSha, commitSha } = head
    tree = treeOf(repo.id, commitSha, await call(() => host.readTreeListing(ref, treeSha)))
    env.trees.putTree(tree)
  }
  return tree
}

/**
 * How well a path the fuzzy search found fits a picker query: 2 when its file or folder name starts with the last
 * word, plus 1 when each earlier word starts a folder of its path. `billing inv` fits `src/billing/invoice.ts` (3)
 * better than `src/billing-invoice-legacy/x.ts` (1: only the folder fits).
 */
export function pickerFit(path: string, words: readonly string[]): number {
  const segments = path.toLowerCase().split('/')
  const name = segments.pop() ?? ''
  const last = words.at(-1) ?? ''
  const folders = words.slice(0, -1).every((w) => segments.some((s) => s.startsWith(w)))
  return (name.startsWith(last) ? 2 : 0) + (folders ? 1 : 0)
}

/**
 * The 50 best matches of `q` among the tree's files and folders: `fuzzyFilter` (the app's search) finds and ranks
 * them; a path whose name starts with the last word comes first (`pickerFit`), then the shorter name (`invoice.ts`
 * before `invoices/` and `invoice.test.ts`), then the fuzzy rank.
 */
export function searchPaths(trees: TreeCache, tree: RepositoryTree, q: string): RepositoryPathList {
  const words = q.toLowerCase().split(/[^\p{L}\d']+/u).filter(Boolean)
  const found = fuzzyFilter(trees.pickerPaths(tree), q, (p) => p.path).map((r, rank) => {
    const fit = words.length > 0 ? pickerFit(r.item.path, words) : 0
    const name = r.item.path.slice(r.item.path.lastIndexOf('/') + 1)
    // the name without its extensions (`invoice` of `invoice.test.ts`), then the whole path, when the name fits
    return { item: r.item, fit, stem: fit >= 2 ? name.split('.')[0]!.length : 0, length: fit >= 2 ? r.item.path.length : 0, rank }
  })
  found.sort((a, b) => b.fit - a.fit || a.stem - b.stem || a.length - b.length || a.rank - b.rank)
  return { items: found.slice(0, REPOSITORY_PATH_LIMITS.results).map((r) => r.item), commitSha: tree.commitSha, truncated: tree.truncated }
}

/** A code link as the check reads it. */
export interface CheckedLink {
  href: string
  targetPath: string
  lineFrom: number | null
  lineTo: number | null
  /** The stored status and the commit it was found at (the document check reads them; BRN-3's follow-up). */
  status?: DocumentLinkStatus
  checkedCommitSha?: string | null
}

/**
 * A link's status against `tree`: `'read'` when its anchor needs the file's lines and they are not known yet
 * (`lines` gives the known count of a blob).
 */
export function linkStatus(link: CheckedLink, tree: RepositoryTree, lines: (blobSha: string) => number | undefined): DocumentLinkStatus | 'read' {
  const file = tree.files.get(link.targetPath)
  if (file) {
    if (link.lineFrom === null) return 'ok'
    if (file.type !== 'blob' || file.size === null || file.size > LINE_ANCHOR_MAX_BYTES) return 'unchecked'
    const count = lines(file.sha)
    if (count === undefined) return 'read'
    return Math.max(link.lineFrom, link.lineTo ?? link.lineFrom) <= count ? 'ok' : 'missing'
  }
  if (tree.folders.has(link.targetPath)) return link.lineFrom === null ? 'ok' : 'missing'
  return tree.truncated ? 'unchecked' : 'missing'
}

export interface LinkCheckOutcome {
  result: 'checked' | 'failed' | 'skipped'
  counts?: Record<DocumentLinkStatus, number>
  commitSha?: string
  error?: LinkCheckError
}

interface Target {
  projectId: string
  repository: ConnectedRepository | null
  links: CheckedLink[]
}

async function targetOf(tx: OrgTx, documentId: string): Promise<Target | null> {
  const doc = await documentRepositoryOf(tx, documentId)
  if (!doc) return null
  const links = await tx.named('specs.design_docs.check.links')<CheckedLink>`
    select href, target_path as "targetPath", line_from as "lineFrom", line_to as "lineTo", status, checked_commit_sha as "checkedCommitSha"
    from spec_document_links
    where org_id = ${tx.orgId} and document_id = ${documentId} and kind = 'code' and target_path is not null
    order by position`
  const repository = doc.repositoryId ? await connectedRepository(tx, doc.projectId, doc.repositoryId) : null
  return { projectId: doc.projectId, repository, links }
}

async function recordFailure(tx: OrgTx, documentId: string, repositoryId: string | null, at: Date, error: LinkCheckError, githubStatus: number | null, nextCheckAt: Date | null): Promise<void> {
  await tx.named('specs.design_docs.check.failed')`
    insert into spec_document_link_checks (org_id, document_id, repository_id, attempted_at, next_check_at, error, github_status)
    values (${tx.orgId}, ${documentId}, ${repositoryId}, ${at}, ${nextCheckAt}, ${error}, ${githubStatus})
    on conflict (org_id, document_id) do update set repository_id = excluded.repository_id, attempted_at = excluded.attempted_at,
      next_check_at = excluded.next_check_at, error = excluded.error, github_status = excluded.github_status`
}

/** The error a failure records, whether the job tries again, and when. */
export function failureOf(err: unknown, now: number): { error: LinkCheckError; githubStatus: number | null; retry: 'no' | 'backoff' | Date } {
  if (err instanceof GitHubInstallationUnavailableError) return { error: err.reason === 'suspended' ? 'installation_suspended' : 'installation_removed', githubStatus: null, retry: 'no' }
  if (err instanceof GitHubRateLimitError) return { error: 'rate_limited', githubStatus: err.status, retry: new Date(Math.max(err.resetAt, now + 1000)) }
  if (err instanceof GitHubNotFoundError) return { error: 'repository_removed', githubStatus: err.status, retry: 'no' }
  // the App is not configured (503 github_app_not_configured), or PLT-05 refused the token: no retry helps
  if (err instanceof ApiError || err instanceof GitHubTokenRefusedError) return { error: 'github_unavailable', githubStatus: null, retry: 'no' }
  // a 5xx, timeout or no answer is tried again (so is anything that is not GitHub's answer); a 4xx is not
  if (err instanceof GitHubError) return { error: 'github_unavailable', githubStatus: err.status, retry: isGitHubUnavailable(err) ? 'backoff' : 'no' }
  return { error: 'github_unavailable', githubStatus: null, retry: 'backoff' }
}

/**
 * The statuses of the first 500 of `links` at the default branch head of `repo` (the rest are not in the map), and
 * the commit read: the tree once per head commit, and each file with a line anchor once per blob (its lines counted,
 * its text dropped). GitHub's errors are thrown.
 */
export async function checkLinksAgainst(
  env: Pick<LinkCheckEnv, 'trees' | 'metrics'>,
  host: GitHostClient,
  ref: RepoRef,
  repo: ConnectedRepository,
  links: readonly CheckedLink[],
): Promise<{ commitSha: string; statuses: Map<string, DocumentLinkStatus>; tree: RepositoryTree }> {
  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      const out = await fn()
      env.metrics?.githubCalls?.inc({ result: 'ok' })
      return out
    } catch (err) {
      env.metrics?.githubCalls?.inc({ result: err instanceof GitHubRateLimitError ? 'rate_limited' : 'error' })
      throw err
    }
  }
  const tree = await defaultBranchTree(env, host, ref, repo, { call })
  const checked = links.slice(0, DESIGN_DOC_LIMITS.linksChecked)
  const lines = (sha: string) => env.trees.lineCount(sha)
  const toRead = new Set<string>()
  for (const l of checked) if (linkStatus(l, tree, lines) === 'read') toRead.add(tree.files.get(l.targetPath)!.sha)
  for (const sha of toRead) env.trees.putLineCount(sha, countLines(await call(() => host.readBlob(ref, sha))))
  const statuses = new Map<string, DocumentLinkStatus>()
  for (const l of checked) statuses.set(l.href, linkStatus(l, tree, lines) as DocumentLinkStatus)
  return { commitSha: tree.commitSha, statuses, tree }
}

/**
 * Checks the code links of `documentId` (see the file comment). Throws `RetryJobAt` for a rate limit and the error
 * itself for one worth trying again (the job's backoff); other failures are recorded and answered `failed`.
 */
export async function checkDocumentLinks(
  env: LinkCheckEnv,
  orgId: string,
  documentId: string,
  /** `retryAfterMs`: when the job tries again after a GitHub error (none on its last attempt). */
  opts: { retryAfterMs?: number } = {},
): Promise<LinkCheckOutcome> {
  const started = performance.now()
  const target = await env.db.withOrg(orgId, (tx) => targetOf(tx, documentId), { name: 'specs.design_docs.check.read' })
  if (!target) return { result: 'skipped' }
  const at = new Date(env.now())
  const repo = target.repository
  if (!repo || repo.removed) {
    const error: LinkCheckError = repo ? 'repository_removed' : 'no_repository'
    await env.db.withOrg(orgId, (tx) => recordFailure(tx, documentId, repo?.id ?? null, at, error, null, null), { name: 'specs.design_docs.check.failed' })
    return { result: 'skipped', error }
  }

  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const host = env.host(orgId, repo)
  let commitSha: string
  let statuses: Map<string, DocumentLinkStatus>
  let tree: RepositoryTree
  try {
    ;({ commitSha, statuses, tree } = await checkLinksAgainst(env, host, ref, repo, target.links))
  } catch (err) {
    const f = failureOf(err, env.now())
    const nextCheckAt = f.retry instanceof Date ? f.retry : f.retry === 'backoff' && opts.retryAfterMs !== undefined ? new Date(env.now() + opts.retryAfterMs) : null
    await env.db.withOrg(orgId, (tx) => recordFailure(tx, documentId, repo.id, at, f.error, f.githubStatus, nextCheckAt), { name: 'specs.design_docs.check.failed' })
    env.metrics?.duration?.observe({ result: 'failed' }, (performance.now() - started) / 1000)
    env.logger.warn('The links of a document could not be checked', { event: 'specs.links.check_failed', document_id: documentId, error: f.error, github_status: f.githubStatus })
    if (f.retry instanceof Date) throw new RetryJobAt(f.retry, 'GitHub rate limit')
    if (f.retry === 'backoff') throw err
    return { result: 'failed', error: f.error }
  }

  // BRN-3: links found at an earlier commit and missing now; followed up before the statuses say so, so a retried
  // check still sees them (the follow-up writes each thing once per head commit)
  const missing = target.links.flatMap((l) =>
    l.status === 'ok' && l.checkedCommitSha && l.checkedCommitSha !== commitSha && statuses.get(l.href) === 'missing' ? [{ href: l.href, targetPath: l.targetPath, checkedCommitSha: l.checkedCommitSha }] : [],
  )
  if (missing.length > 0 && env.follow) {
    try {
      await env.follow({ orgId, documentId, repo, ref, host, tree, missing })
    } catch (err) {
      env.logger.warn('The links a push made missing could not be followed up', {
        event: 'specs.links.follow_failed',
        document_id: documentId,
        error: err instanceof Error ? err.name : 'unknown',
        github_status: err instanceof GitHubError ? err.status : null,
      })
    }
  }

  const rows = target.links.map((l) => ({ href: l.href, status: statuses.get(l.href) ?? 'unchecked', checked: statuses.has(l.href) }))
  const checkedAt = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      if (rows.length > 0) {
        await tx.named('specs.design_docs.check.write')`
          update spec_document_links l
          set status = r.status, checked_commit_sha = case when r.checked then ${commitSha} else null end, checked_at = case when r.checked then ${checkedAt}::timestamptz else null end
          from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(href text, status text, checked boolean)
          where l.org_id = ${tx.orgId} and l.document_id = ${documentId} and l.kind = 'code' and l.href = r.href`
      }
      await tx.named('specs.design_docs.check.done')`
        insert into spec_document_link_checks (org_id, document_id, repository_id, commit_sha, checked_at, attempted_at, next_check_at, error, github_status)
        values (${tx.orgId}, ${documentId}, ${repo.id}, ${commitSha}, ${checkedAt}, ${at}, null, null, null)
        on conflict (org_id, document_id) do update set repository_id = excluded.repository_id, commit_sha = excluded.commit_sha, checked_at = excluded.checked_at,
          attempted_at = excluded.attempted_at, next_check_at = null, error = null, github_status = null`
    },
    { name: 'specs.design_docs.check.write' },
  )
  const counts: Record<DocumentLinkStatus, number> = { ok: 0, missing: 0, outside_repo: 0, unchecked: 0 }
  for (const r of rows) counts[r.status]++
  for (const [status, n] of Object.entries(counts)) if (n > 0) env.metrics?.statuses?.inc({ status }, n)
  const seconds = (performance.now() - started) / 1000
  env.metrics?.duration?.observe({ result: 'ok' }, seconds)
  env.logger.info('The links of a document were checked', { event: 'specs.links.checked', document_id: documentId, ok: counts.ok, missing: counts.missing, unchecked: counts.unchecked, commit: commitSha, duration_ms: Math.round(seconds * 1000) })
  return { result: 'checked', counts, commitSha }
}
