/**
 * RPO-4 (#973): what a repository of Bitbucket Cloud is asked for over its REST API, version 2.0 (branches, commits and files
 * are read over Git: bitbucket-host-client.ts). Read from https://developer.atlassian.com/cloud/bitbucket/rest/ on
 * 2026-12-23 and, where it answers without an account, compared with the real one; #1104 has the steps for the rest.
 *
 * - `compareCommits`: `GET diffstat/<head>..<base>?topic=true` (the commit with the changes comes first, the other way round
 *   than in Git; `topic`: from the merge base), and one `GET diff/…` for the diffs of the files that are asked for.
 * - `mergeBaseOf`: `GET merge-base/<a>..<b>`.
 * - `createCommit`: `POST src` with every file in one form. `parents` names the commit that the branch must be at: Bitbucket
 *   answers 409 for one that moved, and nothing is written. A new branch starts at that commit. The author is the token's
 *   own account.
 * - Pull requests: their description is Markdown, and is sent together with the reviewers, which an answer without them would
 *   take away. The commits in an answer are named by 12 characters: the whole id is asked for.
 * - `pullRequestsOf`: `GET commit/<sha>/pullrequests`, which Bitbucket answers with 202 until it has an index of them.
 *   `readIssue` knows pull requests only.
 * - Drift checks: a build status on the pull request's newest commit, which Bitbucket keeps one of for each `key`, and one
 *   comment. Reading a repository is enough for the first and reading its pull requests for the second. An access token
 *   cannot ask who it is, so a comment is known by its first line and by Bitbucket letting the token change it.
 */
import { bitbucketBuildsOf, bitbucketChecks, bitbucketCloudMergeChecksOf, bitbucketReview, bitbucketVerdictsOf } from '@nexgile/shared/threads/host-checks'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { CLOUD_SCOPES, cloudRepositoryAddress } from '../../modules/git/bitbucket/cloud.ts'
import { objectOf, scopesOf } from '../../modules/git/bitbucket/api.ts'
import { cloudNameOf } from '../../modules/git/bitbucket/names.ts'
import type { ComparedFileChanges } from '../../modules/git/github/client.ts'
import { patchesOf } from './diff-text.ts'
import { CHANGE_COMMENTS_MAX, changeText, GitHostBranchMovedError, lastChange, type FirstCommit, type GitBranchDeleted, type GitFileChange, type GitLastChange, type HostChangeText, type HostMergedRequest, type MergedRequestsPage, type NewGitCommit, type PullRequestState, type RepoRef } from './git-host.ts'
import {
  ANSWER_MAX_BYTES,
  BITBUCKET_DESCRIPTION_MAX,
  BITBUCKET_TITLE_MAX,
  BitbucketHostClient,
  BitbucketHostRequestError,
  BitbucketHostScopeError,
  BitbucketTooLargeError,
  COMMIT_TIMEOUT_MS,
  enc,
  LONG_TIMEOUT_MS,
  NEXGILE_MARK,
  obj,
  shortened,
  statusJson,
  text,
  whole,
  wholeSha,
  type BitbucketAccess,
  type BitbucketComment,
  type BitbucketCall,
  type BitbucketPullRequest,
  type BuildStatus,
  type PullRequestText,
} from './bitbucket-host-client.ts'
import { followedOf, whenOf, type FollowedRequest, type ListedRequest, type RequestsWanted } from './followed-request.ts'
import { rootsOf } from './gitlab-host-client.ts'
import { bitbucketReviewersOf, checkOf, fileOf, madeBy, personOf, summaryOf, type CommitToRead, type FileToRead, type OpenRequest, type RequestToRead } from './request-to-read.ts'

/** Comments read of one pull request to find the drift check's: a pull request with more gets a new one. */
const COMMENTS_MAX = 1_000
/** The most that Bitbucket Cloud gives of a list of pull requests at once. */
const CLOUD_REQUESTS_PAGE = 50

/** Of the paths in the address of a request for diffs. */
const PATHS_MAX_CHARS = 6_000
const DAY = (v: unknown): Date | null => {
  const at = typeof v === 'string' ? new Date(v) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)

export class BitbucketCloudHostClient extends BitbucketHostClient {
  addressOf({ address }: BitbucketAccess, path: string): string {
    return path.startsWith('//') ? path.slice(1) : `/repositories/${address.split('/').map(enc).join('/')}${path}`
  }

  private async repository(): Promise<SafeResponse> {
    const res = await this.send('repositories.get', '?fields=uuid,full_name', { scope: CLOUD_SCOPES.read })
    if (res.status === 404) throw new BitbucketHostRequestError('repositories.get', 404, 'The repository is not there, or the connection may not see it.', false)
    return this.ok('repositories.get', res)
  }

  async assertReadable(): Promise<void> {
    await this.repository()
  }

  async addressNow(): Promise<{ webUrl: string; cloneUrl: string } | null> {
    const name = cloudNameOf(objectOf(await this.repository()).full_name)
    return name === null ? null : cloudRepositoryAddress(name)
  }

  /** Refuses before anything is written. Bitbucket tells a token's scopes with every answer; when it does not, the first write says. */
  async assertCanWrite(_repo: RepoRef): Promise<void> {
    const scopes = scopesOf(await this.repository())
    const missing = scopes === null ? undefined : [CLOUD_SCOPES.write, CLOUD_SCOPES.writeRequests].find((s) => !scopes.includes(s))
    if (missing) throw new BitbucketHostScopeError('repositories.get', missing, true)
  }

  async commitNamed(short: string): Promise<string | null> {
    return wholeSha((await this.find('commits.get', `/commit/${enc(short)}?fields=hash`, { scope: CLOUD_SCOPES.read }))?.hash)
  }

  // ── comparisons ──────────────────────────────────────────────────────────

  async commonCommit(a: string, b: string): Promise<string | null> {
    return wholeSha((await this.find('merge_base.get', `/merge-base/${a}..${b}?fields=hash`, { scope: CLOUD_SCOPES.read, timeoutMs: LONG_TIMEOUT_MS }))?.hash)
  }

  async filesBetween(base: string, head: string, max: number, diffs: number): Promise<{ files: ComparedFileChanges[]; truncated: boolean } | null> {
    return this.comparison(`/diffstat/${head}..${base}?topic=true&`, `/diff/${head}..${base}?topic=true&`, max, diffs)
  }

  /** The files of a list of changes, and the diffs of the first of them. Both addresses end where the next parameter goes. */
  private async comparison(files: string, diff: string, max: number, diffs: number): Promise<{ files: ComparedFileChanges[]; truncated: boolean } | null> {
    const fields = ['next', ...['status', 'old.path', 'new.path', 'lines_added', 'lines_removed'].map((f) => `values.${f}`)].map(enc).join(',')
    const list = await this.pages('diffstat.get', `${files}pagelen=500&fields=${fields}`, max, { scope: CLOUD_SCOPES.read, timeoutMs: LONG_TIMEOUT_MS })
    if (!list) return null
    const out = list.items.flatMap(changedFileOf)
    await this.withDiffs(out.slice(0, diffs), diff, out.length <= diffs && !list.more)
    return { files: out, truncated: list.more }
  }

  /**
   * The changed files of a pull request, open or over, at most `max`, with their diffs unless `diffs` is false. Bitbucket
   * leads from the pull request to the comparison it stands for, which takes no other parameter on the way.
   */
  async listPullRequestFiles(number: number, max: number, diffs = true): Promise<{ files: ComparedFileChanges[]; truncated: boolean }> {
    const call = { scope: CLOUD_SCOPES.readRequests, timeoutMs: LONG_TIMEOUT_MS, maxRedirects: 1 }
    const list = await this.pages('pull_requests.diffstat', `/pullrequests/${number}/diffstat`, max, call)
    if (!list) throw new BitbucketHostRequestError('pull_requests.diffstat', 404, 'The pull request is gone.', false)
    const files = list.items.flatMap(changedFileOf)
    if (diffs && files.some((f) => f.additions + f.deletions > 0)) {
      const patches = await this.patchesAt(`/pullrequests/${number}/diff`, call)
      for (const f of files) f.patch = patches?.get(f.path) ?? null
    }
    return { files, truncated: list.more }
  }

  /** The diffs at an address by their files; null when they are too large to make or to read. */
  private async patchesAt(address: string, call: BitbucketCall): Promise<Map<string, string> | null> {
    try {
      const res = await this.send('diff.get', address, { ...call, accept: 'text/plain', maxBytes: ANSWER_MAX_BYTES, timeoutMs: LONG_TIMEOUT_MS })
      return patchesOf(new TextDecoder().decode(this.ok('diff.get', res).body))
    } catch (err) {
      // 555: Bitbucket could not make it in time
      if (err instanceof BitbucketTooLargeError || (err instanceof BitbucketHostRequestError && err.status === 555)) return null
      throw err
    }
  }

  /** Puts the diffs into `files`; one that is too large to make or to read stays without. */
  private async withDiffs(files: readonly ComparedFileChanges[], address: string, all: boolean): Promise<void> {
    const asked = files.filter((f) => f.additions + f.deletions > 0)
    if (asked.length === 0) return
    const parts: string[] = []
    if (all) parts.push('')
    else {
      for (const f of asked) {
        const paths = [f.previousPath, f.path].flatMap((p) => (p === null ? [] : [`&path=${enc(p)}`])).join('')
        const last = parts.at(-1)
        if (last === undefined || last.length + paths.length > PATHS_MAX_CHARS) parts.push(paths)
        else parts[parts.length - 1] = last + paths
      }
    }
    for (const paths of parts) {
      const patches = await this.patchesAt(`${address}binary=false${paths}`, { scope: CLOUD_SCOPES.read })
      for (const f of asked) f.patch ??= patches?.get(f.path) ?? null
    }
  }

  async lastChangeOf(_repo: RepoRef, ref: string, path: string): Promise<GitLastChange | null> {
    const list = await this.find('commits.list', `/commits/?include=${enc(ref)}&path=${enc(path)}&pagelen=1&fields=values.hash,values.date`, { scope: CLOUD_SCOPES.read })
    const last = obj(Array.isArray(list?.values) ? list.values[0] : null)
    return lastChange(last.hash, last.date)
  }

  // ── a commit on a branch ─────────────────────────────────────────────────

  async createCommit(
    repo: RepoRef,
    c: NewGitCommit,
  ): Promise<{ commitSha: string }> {
    const { branch } = c
    if (!branch) throw new BitbucketHostRequestError('src.create', null, 'A commit in Bitbucket needs the branch it goes on.', false)
    const current = await this.branchHead(branch)
    if (current && current !== c.parentSha) throw new GitHostBranchMovedError(branch)
    // a file that may be run stays one: Bitbucket makes a plain file of what is sent without saying so
    const listing = await this.readTreeListing(repo, c.baseTreeSha, c.roots && c.roots.length > 0 ? c.roots : rootsOf(c.files.map((f) => f.path)))
    const programs = new Set(listing.entries.filter((e) => e.mode === '100755').map((e) => e.path))
    const form = commitForm({ message: c.message, branch, parents: c.parentSha }, c.files.map((f) => ({ ...f, executable: programs.has(f.path) })), c.deleted)
    const res = await this.send('src.create', '/src', { method: 'POST', body: form, timeoutMs: COMMIT_TIMEOUT_MS, scope: CLOUD_SCOPES.write })
    if (res.status === 409) throw new GitHostBranchMovedError(branch)
    this.ok('src.create', res)
    // the answer has no body, only the address of the commit
    const commitSha = wholeSha(/\/commit\/([0-9a-f]{40})(?:$|[/?])/.exec(res.headers.get('location') ?? '')?.[1]) ?? (await this.branchHead(branch))
    if (!commitSha || commitSha === c.parentSha) throw new BitbucketHostRequestError('src.create', res.status, 'Bitbucket gave no commit id.', false)
    return { commitSha }
  }

  async firstCommit(_repo: RepoRef, { branch, path, text, message }: FirstCommit): Promise<void> {
    // without `parents` it would go on a branch that somebody made meanwhile
    if (await this.branchHead(branch)) throw new GitHostBranchMovedError(branch)
    const res = await this.send('src.create', '/src', { method: 'POST', body: commitForm({ message, branch }, [{ path, content: text }], []), timeoutMs: COMMIT_TIMEOUT_MS, scope: CLOUD_SCOPES.write })
    if (res.status === 409) throw new GitHostBranchMovedError(branch)
    this.ok('src.create', res)
  }

  async createBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<void> {
    // the commit made the branch already (createCommit): nothing to do when it is where the export wants it
    const head = await this.branchHead(branch)
    if (head === commitSha) return
    if (head) throw new GitHostBranchMovedError(branch)
    this.ok('refs.create', await this.send('refs.create', '/refs/branches', { method: 'POST', json: { name: branch, target: { hash: commitSha } }, scope: CLOUD_SCOPES.write }))
  }

  async deleteBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<GitBranchDeleted> {
    const head = await this.branchHead(branch)
    if (head !== commitSha) return head ? 'moved' : 'gone'
    // 204 without a body; the main branch cannot go: 400
    const res = await this.send('refs.delete', `/refs/branches/${enc(branch)}`, { method: 'DELETE', scope: CLOUD_SCOPES.write })
    if (res.status === 404) return 'gone'
    this.ok('refs.delete', res)
    return 'deleted'
  }

  // ── pull requests ────────────────────────────────────────────────────────

  private async pageOf(number: number): Promise<{ number: number; url: string }> {
    return { number, url: `${(await this.connection()).webUrl}/pull-requests/${number}` }
  }

  async findOpenPullRequest(_repo: RepoRef, head: string, base: string): Promise<{ number: number; url: string } | null> {
    const q = `state="OPEN" AND source.branch.name="${quoted(head)}" AND destination.branch.name="${quoted(base)}"`
    const list = await this.pages('pull_requests.list', `/pullrequests?q=${enc(q)}&pagelen=20`, 20, { scope: CLOUD_SCOPES.readRequests })
    const found = list?.items.map(pullRequestOf).find((p) => p?.state === 'open' && p.sourceBranch === head && p.targetBranch === base && !p.fork)
    return found ? this.pageOf(found.number) : null
  }

  async openPullRequest(repo: RepoRef, pr: PullRequestText): Promise<{ number: number; url: string }> {
    const res = await this.send('pull_requests.create', '/pullrequests', {
      method: 'POST',
      json: { title: whole(pr.title.slice(0, BITBUCKET_TITLE_MAX)), description: shortened(pr.body, BITBUCKET_DESCRIPTION_MAX), source: { branch: { name: pr.head } }, destination: { branch: { name: pr.base } } },
      scope: CLOUD_SCOPES.writeRequests,
    })
    // an open pull request of the branch exists already (a resumed export): that one is the export's
    if (res.status === 400 || res.status === 409) {
      const open = await this.findOpenPullRequest(repo, pr.head, pr.base)
      if (open) return open
    }
    const { id } = objectOf(this.ok('pull_requests.create', res))
    if (typeof id !== 'number') throw new BitbucketHostRequestError('pull_requests.create', res.status, 'Bitbucket gave no pull request number.', false)
    return this.pageOf(id)
  }

  async updatePullRequestBody(_repo: RepoRef, number: number, body: string): Promise<void> {
    const pr = objectOf(this.ok('pull_requests.get', await this.send('pull_requests.get', `/pullrequests/${number}`, { scope: CLOUD_SCOPES.readRequests })))
    const reviewers = (Array.isArray(pr.reviewers) ? pr.reviewers : []).flatMap((r) => (text(obj(r).uuid) ? [{ uuid: obj(r).uuid }] : []))
    this.ok('pull_requests.update', await this.send('pull_requests.update', `/pullrequests/${number}`, { method: 'PUT', json: { title: pr.title, description: shortened(body, BITBUCKET_DESCRIPTION_MAX), reviewers }, scope: CLOUD_SCOPES.writeRequests }))
  }

  /** `POST …/decline` (https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/, read 2026-12-31). */
  async closePullRequest(_repo: RepoRef, number: number): Promise<void> {
    this.ok('pull_requests.decline', await this.send('pull_requests.decline', `/pullrequests/${number}/decline`, { method: 'POST', scope: CLOUD_SCOPES.writeRequests }))
  }

  async pullRequest(number: number): Promise<BitbucketPullRequest | null> {
    const found = await this.find('pull_requests.get', `/pullrequests/${number}`, { scope: CLOUD_SCOPES.readRequests })
    if (!found) return null
    const pr = pullRequestOf(found)
    if (!pr) throw new BitbucketHostRequestError('pull_requests.get', 200, 'Bitbucket gave the pull request no state or branch.', false)
    return pr
  }

  // ── SPC-12: the pull requests that work items follow ─────────────────────

  /** The pull request, the build statuses of its newest commit, and whether approvals are missing (which not every plan and token is told). */
  async followedRequest(number: number, wanted?: (pr: ListedRequest) => boolean): Promise<FollowedRequest | null> {
    const found = await this.find('pull_requests.get', `/pullrequests/${number}`, { scope: CLOUD_SCOPES.readRequests })
    if (!found) return null
    const pr = pullRequestOf(found)
    if (!pr) throw new BitbucketHostRequestError('pull_requests.get', 200, 'Bitbucket gave the pull request no state or branch.', false)
    const body = text(obj(found.summary).raw) ?? pr.description
    if (wanted && !wanted({ number, title: pr.title, body, headRef: pr.sourceBranch })) return null
    const builds = pr.head === null ? null : await this.find('statuses.list', `/commit/${enc(pr.head)}/statuses?pagelen=100`, { scope: CLOUD_SCOPES.read })
    return followedOf({
      number,
      title: pr.title,
      body,
      url: (await this.pageOf(number)).url,
      state: pr.state,
      draft: pr.draft,
      headRef: pr.sourceBranch,
      author: pr.author?.login || null,
      updatedAt: whenOf(found.updated_on),
      mergedAt: pr.mergedAt,
      checks: bitbucketChecks(bitbucketBuildsOf(builds)),
      review: bitbucketReview(bitbucketVerdictsOf(found), pr.state === 'open' && (await this.approvalsMissing(number))),
    })
  }

  private async approvalsMissing(number: number): Promise<boolean> {
    try {
      const res = await this.send('pull_requests.merge_checks', `/pullrequests/${number}/mergeability/checks`)
      return res.status === 200 && bitbucketCloudMergeChecksOf(objectOf(res)).approvalsMissing
    } catch (err) {
      if (err instanceof BitbucketHostScopeError) return false
      throw err
    }
  }

  /** `GET /pullrequests` with a condition, pages of 50, those that changed last first. */
  async followedRequests(wanted: RequestsWanted, max: number): Promise<ListedRequest[]> {
    const states = { open: 'state="OPEN"', merged: 'state="MERGED"', closed: '(state="DECLINED" OR state="SUPERSEDED")' }
    const condition = wanted.state === 'open' ? states.open : `${states[wanted.state]} AND updated_on>=${wanted.since.toISOString()}`
    const list = await this.pages('pull_requests.list', `/pullrequests?q=${enc(condition)}&sort=-updated_on&pagelen=50`, max, { scope: CLOUD_SCOPES.readRequests })
    return (list?.items ?? []).flatMap((item) => {
      const pr = pullRequestOf(item)
      if (!pr || (wanted.state !== 'open' && ((wanted.state === 'merged' ? pr.mergedAt : closedOf(item))?.getTime() ?? 0) < wanted.since.getTime())) return []
      return [{ number: pr.number, title: pr.title, body: text(obj(item.summary).raw) ?? pr.description, headRef: pr.sourceBranch }]
    })
  }

  // ── PRQ-4: a pull request to read (https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/) ──

  /** A list names no reviewers: each pull request says them. */
  async openRequests(max: number): Promise<{ items: OpenRequest[]; isMore: boolean }> {
    const list = await this.pages('pull_requests.list', `/pullrequests?q=${enc('state="OPEN"')}&sort=-updated_on&pagelen=50`, max, { scope: CLOUD_SCOPES.readRequests })
    const items: OpenRequest[] = []
    for (const found of list?.items ?? []) {
      const pr = pullRequestOf(found)
      if (pr) items.push(openRequestOf(pr, found, (await this.pageOf(pr.number)).url))
    }
    return { items, isMore: list?.more ?? false }
  }

  async requestToRead(number: number): Promise<RequestToRead | null> {
    const found = await this.find('pull_requests.get', `/pullrequests/${number}`, { scope: CLOUD_SCOPES.readRequests })
    if (!found) return null
    const pr = pullRequestOf(found)
    if (!pr) throw new BitbucketHostRequestError('pull_requests.get', 200, 'Bitbucket gave the pull request no state or branch.', false)
    const [builds, missing, { files }, headSha, { url }] = await Promise.all([
      pr.head === null ? null : this.find('statuses.list', `/commit/${enc(pr.head)}/statuses?pagelen=100`, { scope: CLOUD_SCOPES.read }),
      pr.state === 'open' ? this.approvalsMissing(number) : false,
      this.listPullRequestFiles(number, COUNTED_FILES, false),
      this.headOf(pr),
      this.pageOf(number),
    ])
    const checks = bitbucketChecks(bitbucketBuildsOf(builds))
    return {
      ...openRequestOf(pr, found, url),
      ...summaryOf(pr.state, pr.draft, checks, bitbucketReview(bitbucketVerdictsOf(found), missing)),
      headSha,
      body: text(obj(found.summary).raw) ?? pr.description,
      baseSha: null,
      checks: checks.map(checkOf),
      reviewers: bitbucketReviewersOf(found),
      approvalsMissing: null,
      additions: files.reduce((sum, f) => sum + f.additions, 0),
      deletions: files.reduce((sum, f) => sum + f.deletions, 0),
      files: files.length,
      commits: null,
      mergedAt: pr.mergedAt?.toISOString() ?? null,
      closedAt: pr.state === 'closed' ? (closedOf(found)?.toISOString() ?? null) : null,
      mergeCommit: pr.mergeCommit,
    }
  }

  async commitsToRead(number: number, max: number): Promise<{ commits: CommitToRead[]; isMore: boolean }> {
    const list = await this.pages('pull_requests.commits', `/pullrequests/${number}/commits?pagelen=100`, max, { scope: CLOUD_SCOPES.readRequests })
    const commits = (list?.items ?? []).flatMap((c) => {
      const id = text(c.hash)
      const by = obj(c.author)
      return id ? [{ sha: id, title: (text(c.message) ?? '').split('\n')[0]!, author: text(obj(by.user).display_name) ?? text(by.raw)?.replace(/\s*<[^>]*>\s*$/, '') ?? null, at: whenOf(c.date)?.toISOString() ?? null, ...madeBy(c.message) }] : []
    })
    return { commits: commits.reverse(), isMore: list?.more ?? false }
  }

  async filesToRead(number: number, max: number): Promise<{ files: FileToRead[]; isMore: boolean }> {
    const { files, truncated } = await this.listPullRequestFiles(number, max)
    return { files: files.map((f) => fileOf(f, true)), isMore: truncated }
  }

  /** The whole id of a pull request's newest commit; null when this repository does not have it (a fork's). */
  async headOf(pr: BitbucketPullRequest): Promise<string | null> {
    return pr.head === null ? null : (wholeSha(pr.head) ?? (await this.commitNamed(pr.head)))
  }

  async readPullRequest(_repo: RepoRef, number: number): Promise<PullRequestState | null> {
    const pr = await this.pullRequest(number)
    return pr && { state: pr.state, branch: pr.sourceBranch, headSha: await this.headOf(pr), mergeCommitSha: pr.mergeCommit === null ? null : (wholeSha(pr.mergeCommit) ?? (await this.commitNamed(pr.mergeCommit))), body: pr.description }
  }

  async pullRequestsOf(_repo: RepoRef, commitSha: string, max: number): Promise<HostChangeText[]> {
    if (!wholeSha(commitSha)) throw new TypeError('pullRequestsOf takes a commit id')
    const res = await this.send('pull_requests.of_commit', `/commit/${commitSha}/pullrequests?pagelen=50&fields=values.id,values.state`, { scope: CLOUD_SCOPES.readRequests })
    if (res.status === 202) throw new BitbucketHostRequestError('pull_requests.of_commit', 202, 'Bitbucket is still looking for the pull requests of its commits.', true)
    // also when the index was never made
    if (res.status === 404) return []
    const { values } = objectOf(this.ok('pull_requests.of_commit', res))
    const numbers = (Array.isArray(values) ? values.map(obj) : []).filter((p) => typeof p.id === 'number').sort((a, b) => Number(b.state === 'MERGED') - Number(a.state === 'MERGED'))
    const found = await Promise.all(numbers.slice(0, max).map((p) => this.changeOf(p.id as number, true)))
    return found.filter((c) => c !== null)
  }

  async mergedRequests(_repo: RepoRef, since: Date | null, cursor: string | null): Promise<MergedRequestsPage> {
    // Bitbucket names its pages as it likes: the name comes from the page before
    if (cursor !== null && !/^[\w=-]{1,500}$/.test(cursor)) throw new TypeError('the cursor is not one of a list of pull requests')
    const condition = `state="MERGED"${since ? ` AND updated_on>=${since.toISOString()}` : ''}`
    const list = await this.find('pull_requests.list', `/pullrequests?q=${enc(condition)}&sort=-updated_on&pagelen=${CLOUD_REQUESTS_PAGE}${cursor === null ? '' : `&page=${enc(cursor)}`}`, { scope: CLOUD_SCOPES.readRequests })
    const found = Array.isArray(list?.values) ? list.values.map(obj) : []
    const requests = await Promise.all(
      found.map(async (item): Promise<HostMergedRequest[]> => {
        const pr = pullRequestOf(item)
        if (!pr?.mergedAt || (since && pr.mergedAt <= since)) return []
        return [{ ...(await this.pageOf(pr.number)), name: `#${pr.number}`, title: changeText(pr.title), body: withoutIds(obj(item.summary).raw ?? pr.description), comments: [], people: namesOf(item.author), mergedAt: pr.mergedAt, commit: pr.mergeCommit }]
      }),
    )
    return { requests: requests.flat(), next: typeof list?.next === 'string' && URL.canParse(list.next) ? new URL(list.next).searchParams.get('page') : null }
  }

  async readIssue(_repo: RepoRef, kind: 'issue' | 'merge_request', number: number): Promise<HostChangeText | null> {
    return kind === 'merge_request' ? this.changeOf(number, false) : null
  }

  // ── what a drift check shows ─────────────────────────────────────────────

  /** Refuses a token that may not read pull requests: that is also what a comment on one needs. */
  async assertCanReport(): Promise<void> {
    const scopes = scopesOf(await this.repository())
    if (scopes !== null && !scopes.includes(CLOUD_SCOPES.readRequests)) throw new BitbucketHostScopeError('repositories.get', CLOUD_SCOPES.readRequests, true)
  }

  async setBuildStatus(commitSha: string, s: BuildStatus): Promise<void> {
    if (!wholeSha(commitSha)) throw new TypeError('setBuildStatus takes a commit id')
    const json = { ...statusJson(s), ...(s.branch ? { refname: s.branch } : {}) }
    this.ok('statuses.create', await this.send('statuses.create', `/commit/${commitSha}/statuses/build`, { method: 'POST', json, scope: CLOUD_SCOPES.read }))
  }

  async pullRequestUrl(number: number): Promise<string> {
    return (await this.pageOf(number)).url
  }

  async commentsWith(number: number, mark: string): Promise<BitbucketComment[]> {
    const fields = ['next', 'values.id', 'values.deleted', 'values.content.raw'].map(enc).join(',')
    const list = await this.pages('comments.list', `/pullrequests/${number}/comments?pagelen=100&sort=created_on&fields=${fields}`, COMMENTS_MAX, { scope: CLOUD_SCOPES.readRequests })
    return (list?.items ?? []).flatMap((c) => {
      const body = text(obj(c.content).raw)
      return c.deleted !== true && typeof c.id === 'number' && body?.startsWith(mark) ? [{ id: c.id, body }] : []
    })
  }

  async createComment(number: number, body: string): Promise<void> {
    this.ok('comments.create', await this.send('comments.create', `/pullrequests/${number}/comments`, { method: 'POST', json: { content: { raw: body } }, scope: CLOUD_SCOPES.readRequests }))
  }

  async updateComment(number: number, commentId: number, body: string): Promise<'updated' | 'not_ours'> {
    // without a scope: a refusal here is about the comment, not about the token
    const res = await this.send('comments.update', `/pullrequests/${number}/comments/${commentId}`, { method: 'PUT', json: { content: { raw: body } } })
    if (res.status === 403 || res.status === 404) return 'not_ours'
    this.ok('comments.update', res)
    return 'updated'
  }

  /** What people wrote on a pull request, the oldest comment first; null when there is none with this number. */
  private async changeOf(number: number, comments: boolean): Promise<HostChangeText | null> {
    const pr = await this.find('pull_requests.get', `/pullrequests/${number}`, { scope: CLOUD_SCOPES.readRequests })
    if (!pr) return null
    const said = comments ? ((await this.pages('comments.list', `/pullrequests/${number}/comments?pagelen=100&sort=created_on`, 300, { scope: CLOUD_SCOPES.readRequests }))?.items ?? []) : []
    const people = said.filter((c) => c.deleted !== true && c.pending !== true && text(obj(c.content).raw) && !byProgram(c)).slice(0, CHANGE_COMMENTS_MAX)
    const { url } = await this.pageOf(number)
    return { name: `#${number}`, title: changeText(pr.title), body: withoutIds(obj(pr.summary).raw ?? pr.description), url, comments: people.map((c) => withoutIds(obj(c.content).raw)), people: [pr.author, ...people.map((c) => c.user)].flatMap(namesOf) }
  }
}

/** Files that are counted for the size of a pull request in a list. */
const COUNTED_FILES = 2_000

function openRequestOf(pr: BitbucketPullRequest, found: Record<string, unknown>, url: string): OpenRequest {
  const by = obj(found.author)
  return {
    number: pr.number, title: pr.title, state: pr.draft ? 'draft' : 'open', url, headRef: pr.sourceBranch, baseRef: pr.targetBranch, headSha: pr.head === null ? null : wholeSha(pr.head),
    // an access token of a repository or a workspace is an app user there
    author: personOf(by.uuid, by.nickname, by.display_name), isByProgram: by.type !== undefined && by.type !== 'user',
    openedAt: whenOf(found.created_on)?.toISOString() ?? null, changedAt: whenOf(found.updated_on)?.toISOString() ?? null,
  }
}

/** One entry of a `diffstat`; nothing for one without a path. */
function changedFileOf(v: Record<string, unknown>): ComparedFileChanges[] {
  const [before, after] = [text(obj(v.old).path), text(obj(v.new).path)]
  const path = after ?? before
  if (!path) return []
  const renamed = before !== null && after !== null && before !== after
  const status = after === null ? 'removed' : before === null ? 'added' : renamed ? 'renamed' : 'modified'
  return [{ path, status, previousPath: renamed ? before : null, additions: count(v.lines_added), deletions: count(v.lines_removed), patch: null }]
}

const quoted = (value: string) => value.replace(/["\\]/g, '\\$&')

/** Bitbucket writes a person who is named in a text by their id: `@{557058:3f1c…}`. */
const MENTION = /@\{[^{}\s]{1,128}\}/g
const withoutIds = (v: unknown) => changeText(v).replace(MENTION, '@somebody')
/** What an access token or an app wrote, or this platform with a person's token. */
const byProgram = (comment: Record<string, unknown>) => obj(comment.user).type !== 'user' || String(obj(comment.content).raw).includes(NEXGILE_MARK)
const namesOf = (person: unknown) => [obj(person).display_name, obj(person).nickname].flatMap((name) => text(name) ?? [])

/** Bitbucket Cloud's answer for a pull request; null when it is not one. */
export function pullRequestOf(v: Record<string, unknown>): BitbucketPullRequest | null {
  const state = v.state === 'OPEN' ? 'open' : v.state === 'MERGED' ? 'merged' : v.state === 'DECLINED' || v.state === 'SUPERSEDED' ? 'closed' : null
  const [source, destination] = [obj(v.source), obj(v.destination)]
  const [sourceBranch, targetBranch] = [text(obj(source.branch).name), text(obj(destination.branch).name)]
  if (typeof v.id !== 'number' || !state || !sourceBranch || !targetBranch) return null
  const author = obj(v.author)
  const authorId = text(author.uuid)
  const repositoryOf = (end: Record<string, unknown>) => text(obj(end.repository).uuid) ?? text(obj(end.repository).full_name)
  return {
    number: v.id,
    state,
    draft: v.draft === true,
    title: text(v.title) ?? '',
    description: text(v.description) ?? '',
    sourceBranch,
    targetBranch,
    head: text(obj(source.commit).hash),
    // the repository of a branch whose fork was deleted is null
    fork: repositoryOf(source) !== repositoryOf(destination),
    author: authorId ? { id: authorId, login: text(author.nickname) ?? text(author.display_name) ?? '' } : null,
    mergedAt: state === 'merged' ? (DAY(v.closed_on) ?? DAY(v.updated_on)) : null,
    mergeCommit: state === 'merged' ? text(obj(v.merge_commit).hash) : null,
  }
}

/** When one that nobody merged was closed. */
const closedOf = (v: Record<string, unknown>): Date | null => DAY(v.closed_on) ?? DAY(v.updated_on)

/**
 * The form of a commit: its fields, and each file under its path. It is written here because a file that may be run needs
 * a word of Bitbucket's own (`x-attributes`) beside its name. A path starts with `/`, so that a file called `message` is
 * not taken for the commit's message.
 */
export function commitForm(fields: Readonly<Record<string, string>>, files: ReadonlyArray<GitFileChange & { executable?: boolean }>, deleted: readonly string[] = []): { type: string; bytes: Uint8Array } {
  const boundary = `nexgile-${crypto.randomUUID()}`
  // as browsers write a name with these characters
  const name = (value: string) => value.replace(/"/g, '%22').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
  const parts: Uint8Array[] = []
  const add = (head: string, content: Uint8Array) => parts.push(Buffer.from(`--${boundary}\r\n${head}\r\n\r\n`), content, Buffer.from('\r\n'))
  for (const [field, value] of Object.entries(fields)) add(`Content-Disposition: form-data; name="${field}"`, Buffer.from(value))
  // a path that is named without a content of its own is taken away
  for (const path of deleted) add('Content-Disposition: form-data; name="files"', Buffer.from(`/${path}`))
  for (const f of files) {
    const file = f.path.split('/').at(-1)!
    add(`Content-Disposition: form-data; name="/${name(f.path)}"; filename="${name(file)}"${f.executable ? '; x-attributes="executable"' : ''}\r\nContent-Type: application/octet-stream`, typeof f.content === 'string' ? Buffer.from(f.content) : f.content)
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { type: `multipart/form-data; boundary=${boundary}`, bytes: Buffer.concat(parts) }
}
