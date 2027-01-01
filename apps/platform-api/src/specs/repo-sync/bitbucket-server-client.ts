/**
 * RPO-4 (#973): what a repository of Bitbucket Data Center is asked for over its REST API (`/rest/api/latest`; branches,
 * commits and files are read over Git: bitbucket-host-client.ts). Read from Atlassian's description of 8.19, 9.4 and 10.0,
 * https://developer.atlassian.com/server/bitbucket/rest/, on 2026-12-23; #1104 has the steps to try with a real server.
 *
 * - Comparisons: `GET compare/changes` says which files differ, with the blobs of both sides; the blobs come over Git, a
 *   part of them in each request, and the diffs are made here (unified-diff.ts). `to` is the common commit of the two,
 *   so it does not matter whether Bitbucket compares from there itself.
 * - `createCommit`: the REST API commits one file a call, so the commit is made here and pushed over Git (git-push.ts).
 *   Its author is the person whose token it is, or Nexgile for the token of a project or a repository, which is nobody's.
 * - Pull requests: a change of one names the `version` that was read, and is refused with 409 when somebody else was
 *   first. It sends the reviewers along: they would be taken away without that. The commits have their whole ids, also
 *   that of a fork, which the target repository has too (`refs/pull-requests/<id>/from`).
 * - Comments are read from the activities, the newest first: `GET comments` answers those of one file only.
 * - A token does not say what it may do. `GET repos?permission=REPO_WRITE` lists the repositories that it may write to.
 */
import { bitbucketBuildsOf, bitbucketChecks, bitbucketReview, bitbucketServerMergeChecksOf, bitbucketVerdictsOf } from '@nexgile/shared/threads/host-checks'
import { objectOf } from '../../modules/git/bitbucket/api.ts'
import { SERVER_PERMISSIONS, serverAccount } from '../../modules/git/bitbucket/server.ts'
import type { ComparedFileChanges } from '../../modules/git/github/client.ts'
import { followedOf, REQUESTS_PAGE, whenOf, type FollowedRequest, type ListedRequest, type RequestsWanted } from './followed-request.ts'
import { commitForm } from './bitbucket-cloud-client.ts'
import { fetchObjects, type GitObjectRead } from './git-fetch.ts'
import { commitOn, pushCommit, type GitPerson, type PushAnswer } from './git-push.ts'
import { CHANGE_COMMENTS_MAX, changeText, GitHostBranchMovedError, lastChange, MERGED_REQUESTS_PAGE, pageNumberOf, type FirstCommit, type GitBranchDeleted, type GitLastChange, type HostChangeText, type HostMergedRequest, type MergedRequestsPage, type NewGitCommit, type PullRequestState, type RepoRef } from './git-host.ts'
import {
  ANSWER_MAX_BYTES,
  BITBUCKET_DESCRIPTION_MAX,
  BITBUCKET_TITLE_MAX,
  BitbucketHostClient,
  BitbucketHostRequestError,
  BitbucketHostScopeError,
  BitbucketTooLargeError,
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
  type BitbucketPullRequest,
  type BuildStatus,
  type PullRequestText,
} from './bitbucket-host-client.ts'
import { bitbucketServerReviewersOf, checkOf, fileOf, madeBy, personOf, summaryOf, type CommitToRead, type FileToRead, type OpenRequest, type RequestToRead } from './request-to-read.ts'
import { unifiedDiff } from './unified-diff.ts'

/** The largest file of which a diff is made, before or after. */
const DIFF_MAX_BYTES = 256 * 1024
/** Files whose two sides come with one request of Git. */
const DIFFS_AT_ONCE = 40
/** Activities of one pull request that are read to find comments. */
const ACTIVITIES_MAX = 2_000
/** Tries to change what somebody else is changing at the same time. */
const CHANGE_TRIES = 3
const HEADS = 'refs/heads/'
const NOTHING = '0'.repeat(40)

const { read: READ, write: WRITE } = SERVER_PERMISSIONS

interface ServerChange extends Pick<ComparedFileChanges, 'path' | 'status' | 'previousPath'> {
  /** The blobs; null for a side that is not there, undefined for one that Bitbucket does not name. */
  before: string | null | undefined
  after: string | null | undefined
}

export class BitbucketServerHostClient extends BitbucketHostClient {
  private me: Promise<GitPerson> | null = null

  addressOf({ address }: BitbucketAccess, path: string): string {
    if (path.startsWith('//')) return path.slice(1)
    const [project, repository] = address.split('/')
    return `/api/latest/projects/${enc(project!)}/repos/${enc(repository!)}${path}`
  }

  async assertReadable(): Promise<void> {
    if (!(await this.find('repos.get', '', { scope: READ }))) throw new BitbucketHostRequestError('repos.get', 404, 'The repository is not there, or the connection may not see it.', false)
  }

  /** Found by its name only: one that was renamed is not there. */
  async addressNow(): Promise<null> {
    await this.assertReadable()
    return null
  }

  /** Refuses before anything is written, when the repository is not among those that the token may write to. */
  async assertCanWrite(_repo: RepoRef): Promise<void> {
    const repository = await this.find('repos.get', '', { scope: READ })
    if (!repository) throw new BitbucketHostRequestError('repos.get', 404, 'The repository is not there, or the connection may not see it.', false)
    const { address, isRelayed } = await this.connection()
    if (isRelayed) return
    const list = await this.pages('repos.list', `//api/latest/repos?projectkey=${enc(address.split('/')[0]!)}&permission=REPO_WRITE&limit=1000`, 10_000, { scope: READ })
    if (list && !list.items.some((r) => r.id === repository.id)) throw new BitbucketHostScopeError('repos.list', WRITE, true)
  }

  async commitNamed(short: string): Promise<string | null> {
    return wholeSha((await this.find('commits.get', `/commits/${enc(short)}`, { scope: READ }))?.id)
  }

  // ── comparisons ──────────────────────────────────────────────────────────

  async commonCommit(a: string, b: string): Promise<string | null> {
    // 204 without a body when they have none
    return wholeSha((await this.find('merge_base.get', `/commits/${a}/merge-base?otherCommitId=${b}`, { scope: READ, timeoutMs: LONG_TIMEOUT_MS }))?.id)
  }

  async filesBetween(base: string, head: string, max: number, diffs: number): Promise<{ files: ComparedFileChanges[]; truncated: boolean } | null> {
    const from = await this.commonCommit(base, head)
    if (!from) return null
    return this.changesAt('compare.changes', `/compare/changes?from=${head}&to=${from}&limit=1000`, max, diffs)
  }

  async listPullRequestFiles(number: number, max: number, diffs = true, only?: ReadonlySet<string>): Promise<{ files: ComparedFileChanges[]; truncated: boolean }> {
    const files = await this.changesAt('pull_requests.changes', `/pull-requests/${number}/changes?withComments=false&limit=1000`, max, diffs ? max : 0, only)
    if (!files) throw new BitbucketHostRequestError('pull_requests.changes', 404, 'The pull request is gone.', false)
    return files
  }

  /** The files of a list of changes, with the diffs of the first `diffs`. */
  private async changesAt(op: string, address: string, max: number, diffs: number, only?: ReadonlySet<string>): Promise<{ files: ComparedFileChanges[]; truncated: boolean } | null> {
    const list = await this.pages(op, address, max, { scope: READ, timeoutMs: LONG_TIMEOUT_MS })
    if (!list) return null
    const changes = list.items.flatMap(changeOfAnswer)
    const files: ComparedFileChanges[] = changes.map(({ before, after, ...f }) => ({ ...f, additions: 0, deletions: 0, patch: null, ...(f.status === 'renamed' && before !== after ? { edited: true as const } : {}) }))
    const asked = changes.slice(0, diffs).flatMap((c, i) => (c.before === undefined || c.after === undefined || c.before === c.after || (only && !only.has(c.path)) ? [] : [{ file: files[i]!, before: c.before, after: c.after }]))
    for (let i = 0; i < asked.length; i += DIFFS_AT_ONCE) await this.withDiffs(asked.slice(i, i + DIFFS_AT_ONCE))
    return { files, truncated: list.more }
  }

  /** Puts the diffs into the files. A file that is too large stays without: the others are asked for again without it. */
  private async withDiffs(asked: ReadonlyArray<{ file: ComparedFileChanges; before: string | null; after: string | null }>): Promise<void> {
    if (asked.length === 0) return
    const wanted = [...new Set(asked.flatMap((f) => [f.before, f.after]))].filter((id) => id !== null)
    let blobs: ReadonlyMap<string, GitObjectRead>
    try {
      blobs = await this.git('git.blobs', (remote) => fetchObjects(remote, wanted, { maxObjectBytes: DIFF_MAX_BYTES, maxBytes: ANSWER_MAX_BYTES }), { missing: () => new Map() })
    } catch (err) {
      if (!(err instanceof BitbucketTooLargeError)) throw err
      if (asked.length === 1) return
      const half = Math.ceil(asked.length / 2)
      await this.withDiffs(asked.slice(0, half))
      return this.withDiffs(asked.slice(half))
    }
    const side = (id: string | null) => (id === null ? new Uint8Array() : blobs.get(id)?.type === 'blob' ? blobs.get(id)!.content : null)
    for (const f of asked) {
      const [before, after] = [side(f.before), side(f.after)]
      const diff = before && after ? unifiedDiff(before, after) : null
      if (diff) Object.assign(f.file, diff)
    }
  }

  async lastChangeOf(_repo: RepoRef, ref: string, path: string): Promise<GitLastChange | null> {
    const list = await this.find('commits.list', `/commits?until=${enc(ref)}&path=${enc(path)}&limit=1`, { scope: READ })
    const last = obj(Array.isArray(list?.values) ? list.values[0] : null)
    return lastChange(last.id, last.committerTimestamp)
  }

  // ── a commit on a branch ─────────────────────────────────────────────────

  async createCommit(
    _repo: RepoRef,
    c: NewGitCommit,
  ): Promise<{ commitSha: string }> {
    const { branch } = c
    if (!branch) throw new BitbucketHostRequestError('git.push', null, 'A commit in Bitbucket needs the branch it goes on.', false)
    const current = await this.branchHead(branch)
    if (current && current !== c.parentSha) throw new GitHostBranchMovedError(branch)
    const made = await commitOn({ parent: c.parentSha, baseTree: c.baseTreeSha, files: c.files, deleted: c.deleted ?? [], message: c.message, by: await this.author(), at: new Date() }, (trees) =>
      this.git('git.tree', (remote) => fetchObjects(remote, trees, { filter: 'tree:0', maxBytes: ANSWER_MAX_BYTES })),
    )
    let answer: PushAnswer
    try {
      answer = await this.git('git.push', (remote) => pushCommit(remote, { ref: `${HEADS}${branch}`, before: current, after: made.sha, objects: made.objects }), { writes: WRITE, tries: 1 })
    } catch (err) {
      // no answer does not mean that it was not done
      if (!(err instanceof BitbucketHostRequestError && err.retryable) || (await this.branchHead(branch).catch(() => null)) !== made.sha) throw err
      answer = { done: true }
    }
    if (answer.done) return { commitSha: made.sha }
    if ((await this.branchHead(branch)) !== current) throw new GitHostBranchMovedError(branch)
    throw new BitbucketHostRequestError('git.push', 200, answer.said, false)
  }

  /** Whose token it is; a server can ask that commits have the address of who pushes them. */
  private author(): Promise<GitPerson> {
    return (this.me ??= (async () => {
      const { api } = await this.connection()
      const account = await serverAccount(api).catch(() => null)
      return account?.email ? { name: account.name, email: account.email } : { name: 'Nexgile', email: 'specs@nexgile.invalid' }
    })())
  }

  async firstCommit(_repo: RepoRef, { branch, path, text, message }: FirstCommit): Promise<void> {
    // a push needs a commit to begin at; the page's own way to change a file makes the first one too
    const res = await this.send('browse.create', `/browse/${path.split('/').map(enc).join('/')}`, { method: 'PUT', body: commitForm({ content: text, message, branch }, [], []), scope: WRITE })
    // the file is there already, which without `sourceCommitId` is a conflict
    if (res.status === 409) throw new GitHostBranchMovedError(branch)
    this.ok('browse.create', res)
  }

  async createBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<void> {
    // the push made the branch already (createCommit): nothing to do when it is where the export wants it
    const head = await this.branchHead(branch)
    if (head === commitSha) return
    if (head) throw new GitHostBranchMovedError(branch)
    this.ok('branches.create', await this.send('branches.create', '/branches', { method: 'POST', json: { name: branch, startPoint: commitSha }, scope: WRITE }))
  }

  async deleteBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<GitBranchDeleted> {
    const head = await this.branchHead(branch)
    if (head !== commitSha) return head ? 'moved' : 'gone'
    // of the "branch utils", which the REST API of repositories does not have; `endPoint`: only while it is at this commit
    const [project, repository] = (await this.connection()).address.split('/')
    const res = await this.send('branches.delete', `//branch-utils/latest/projects/${enc(project!)}/repos/${enc(repository!)}/branches`, { method: 'DELETE', json: { name: `${HEADS}${branch}`, endPoint: commitSha, dryRun: false }, scope: WRITE })
    if (res.status === 404) return 'gone'
    if (res.status === 409 || res.status === 400) {
      const now = await this.branchHead(branch)
      if (now !== commitSha) return now ? 'moved' : 'gone'
    }
    this.ok('branches.delete', res)
    return 'deleted'
  }

  // ── pull requests ────────────────────────────────────────────────────────

  private async pageOf(number: number): Promise<{ number: number; url: string }> {
    return { number, url: `${(await this.connection()).webUrl}/pull-requests/${number}` }
  }

  private async requestOf(number: number): Promise<Record<string, unknown> | null> {
    return this.find('pull_requests.get', `/pull-requests/${number}`, { scope: READ })
  }

  async findOpenPullRequest(_repo: RepoRef, head: string, base: string): Promise<{ number: number; url: string } | null> {
    const list = await this.pages('pull_requests.list', `/pull-requests?state=OPEN&direction=OUTGOING&at=${enc(`${HEADS}${head}`)}&limit=100`, 100, { scope: READ })
    const found = list?.items.map(serverPullRequestOf).find((p) => p?.state === 'open' && p.sourceBranch === head && p.targetBranch === base && !p.fork)
    return found ? this.pageOf(found.number) : null
  }

  async openPullRequest(repo: RepoRef, pr: PullRequestText): Promise<{ number: number; url: string }> {
    const res = await this.send('pull_requests.create', '/pull-requests', {
      method: 'POST',
      json: { title: whole(pr.title.slice(0, BITBUCKET_TITLE_MAX)), description: shortened(pr.body, BITBUCKET_DESCRIPTION_MAX), fromRef: { id: `${HEADS}${pr.head}` }, toRef: { id: `${HEADS}${pr.base}` } },
      scope: READ,
    })
    // an open pull request of the branch exists already (a resumed export): that one is the export's
    if (res.status === 409) {
      const open = await this.findOpenPullRequest(repo, pr.head, pr.base)
      if (open) return open
    }
    const { id } = objectOf(this.ok('pull_requests.create', res))
    if (typeof id !== 'number') throw new BitbucketHostRequestError('pull_requests.create', res.status, 'Bitbucket gave no pull request number.', false)
    return this.pageOf(id)
  }

  async updatePullRequestBody(_repo: RepoRef, number: number, body: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const pr = objectOf(this.ok('pull_requests.get', await this.send('pull_requests.get', `/pull-requests/${number}`, { scope: READ })))
      const reviewers = (Array.isArray(pr.reviewers) ? pr.reviewers : []).flatMap((r) => (text(obj(obj(r).user).name) ? [{ user: { name: obj(obj(r).user).name } }] : []))
      const json = { id: number, version: pr.version, title: pr.title, description: shortened(body, BITBUCKET_DESCRIPTION_MAX), reviewers, ...(typeof pr.draft === 'boolean' ? { draft: pr.draft } : {}) }
      const res = await this.send('pull_requests.update', `/pull-requests/${number}`, { method: 'PUT', json, scope: WRITE })
      if (res.status === 409 && attempt < CHANGE_TRIES) continue
      this.ok('pull_requests.update', res)
      return
    }
  }

  /** `POST …/decline?version=`: refused when somebody changed the pull request since its version was read. */
  async closePullRequest(_repo: RepoRef, number: number): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const { version } = objectOf(this.ok('pull_requests.get', await this.send('pull_requests.get', `/pull-requests/${number}`, { scope: READ })))
      const res = await this.send('pull_requests.decline', `/pull-requests/${number}/decline?version=${Number(version)}`, { method: 'POST', json: {}, scope: WRITE })
      if (res.status === 409 && attempt < CHANGE_TRIES) continue
      this.ok('pull_requests.decline', res)
      return
    }
  }

  async pullRequest(number: number): Promise<BitbucketPullRequest | null> {
    const found = await this.requestOf(number)
    if (!found) return null
    const pr = serverPullRequestOf(found)
    if (!pr) throw new BitbucketHostRequestError('pull_requests.get', 200, 'Bitbucket gave the pull request no state or branch.', false)
    return pr
  }

  // ── SPC-12: the pull requests that work items follow ─────────────────────

  /** The pull request, the builds of its newest commit, and whether approvals are missing. */
  async followedRequest(number: number, wanted?: (pr: ListedRequest) => boolean): Promise<FollowedRequest | null> {
    const found = await this.requestOf(number)
    if (!found) return null
    const pr = serverPullRequestOf(found)
    if (!pr) throw new BitbucketHostRequestError('pull_requests.get', 200, 'Bitbucket gave the pull request no state or branch.', false)
    if (wanted && !wanted({ number, title: pr.title, body: pr.description, headRef: pr.sourceBranch })) return null
    const builds = pr.head === null ? null : await this.find('statuses.list', `//build-status/latest/commits/${enc(pr.head)}?limit=100`, { scope: READ })
    return followedOf({
      number,
      title: pr.title,
      body: pr.description,
      url: (await this.pageOf(number)).url,
      state: pr.state,
      draft: pr.draft,
      headRef: pr.sourceBranch,
      author: pr.author?.login || null,
      updatedAt: whenOf(found.updatedDate),
      mergedAt: pr.mergedAt,
      checks: bitbucketChecks(bitbucketBuildsOf(builds)),
      review: bitbucketReview(bitbucketVerdictsOf(found), pr.state === 'open' && (await this.approvalsMissing(number))),
    })
  }

  private async approvalsMissing(number: number): Promise<boolean> {
    try {
      const res = await this.send('pull_requests.merge_checks', `/pull-requests/${number}/merge`)
      return res.status === 200 && bitbucketServerMergeChecksOf(objectOf(res)).approvalsMissing
    } catch (err) {
      if (err instanceof BitbucketHostScopeError) return false
      throw err
    }
  }

  /** `GET /pull-requests`, pages of 100, the newest first. */
  async followedRequests(wanted: RequestsWanted, max: number): Promise<ListedRequest[]> {
    const list = await this.pages('pull_requests.list', `/pull-requests?state=${{ open: 'OPEN', merged: 'MERGED', closed: 'DECLINED' }[wanted.state]}&order=NEWEST&limit=${REQUESTS_PAGE}`, max, { scope: READ })
    return (list?.items ?? []).flatMap((item) => {
      const pr = serverPullRequestOf(item)
      if (!pr || (wanted.state !== 'open' && ((wanted.state === 'merged' ? pr.mergedAt : whenOf(item.closedDate))?.getTime() ?? 0) < wanted.since.getTime())) return []
      return [{ number: pr.number, title: pr.title, body: pr.description, headRef: pr.sourceBranch }]
    })
  }

  async headOf(pr: BitbucketPullRequest): Promise<string | null> {
    return wholeSha(pr.head)
  }

  // ── PRQ-4: a pull request to read (https://developer.atlassian.com/server/bitbucket/rest/v1002/api-group-pull-requests/) ──

  async openRequests(max: number): Promise<{ items: OpenRequest[]; isMore: boolean }> {
    const list = await this.pages('pull_requests.list', `/pull-requests?state=OPEN&order=NEWEST&limit=${REQUESTS_PAGE}`, max, { scope: READ })
    const items: OpenRequest[] = []
    for (const found of list?.items ?? []) {
      const pr = serverPullRequestOf(found)
      if (pr) items.push(openRequestOf(pr, found, (await this.pageOf(pr.number)).url))
    }
    return { items, isMore: list?.more ?? false }
  }

  async requestToRead(number: number): Promise<RequestToRead | null> {
    const found = await this.requestOf(number)
    if (!found) return null
    const pr = serverPullRequestOf(found)
    if (!pr) throw new BitbucketHostRequestError('pull_requests.get', 200, 'Bitbucket gave the pull request no state or branch.', false)
    const [builds, missing, { files }, { url }] = await Promise.all([
      pr.head === null ? null : this.find('statuses.list', `//build-status/latest/commits/${enc(pr.head)}?limit=100`, { scope: READ }),
      pr.state === 'open' ? this.approvalsMissing(number) : false,
      this.listPullRequestFiles(number, COUNTED_FILES, false),
      this.pageOf(number),
    ])
    const checks = bitbucketChecks(bitbucketBuildsOf(builds))
    return {
      ...openRequestOf(pr, found, url),
      ...summaryOf(pr.state, pr.draft, checks, bitbucketReview(bitbucketVerdictsOf(found), missing)),
      body: pr.description,
      baseSha: wholeSha(text(obj(found.toRef).latestCommit)),
      checks: checks.map(checkOf),
      reviewers: bitbucketServerReviewersOf(found),
      approvalsMissing: null,
      additions: null,
      deletions: null,
      files: files.length,
      commits: null,
      mergedAt: pr.mergedAt?.toISOString() ?? null,
      closedAt: pr.state === 'closed' ? (whenOf(found.closedDate)?.toISOString() ?? null) : null,
      mergeCommit: pr.mergeCommit,
    }
  }

  async commitsToRead(number: number, max: number): Promise<{ commits: CommitToRead[]; isMore: boolean }> {
    const list = await this.pages('pull_requests.commits', `/pull-requests/${number}/commits?limit=500`, max, { scope: READ })
    const commits = (list?.items ?? []).flatMap((c) => {
      const id = text(c.id)
      const by = obj(c.author)
      return id ? [{ sha: id, title: (text(c.message) ?? '').split('\n')[0]!, author: text(by.displayName) ?? text(by.name), at: whenOf(c.authorTimestamp)?.toISOString() ?? null, ...madeBy(c.message) }] : []
    })
    return { commits: commits.reverse(), isMore: list?.more ?? false }
  }

  async filesToRead(number: number, max: number): Promise<{ files: FileToRead[]; isMore: boolean }> {
    const { files, truncated } = await this.listPullRequestFiles(number, max)
    return { files: files.map((f) => fileOf(f, false)), isMore: truncated }
  }

  async readPullRequest(_repo: RepoRef, number: number): Promise<PullRequestState | null> {
    const pr = await this.pullRequest(number)
    return pr && { state: pr.state, branch: pr.sourceBranch, headSha: await this.headOf(pr), mergeCommitSha: wholeSha(pr.mergeCommit), body: pr.description }
  }

  async pullRequestsOf(_repo: RepoRef, commitSha: string, max: number): Promise<HostChangeText[]> {
    if (!wholeSha(commitSha)) throw new TypeError('pullRequestsOf takes a commit id')
    const list = await this.pages('pull_requests.of_commit', `/commits/${commitSha}/pull-requests?limit=50`, 50, { scope: READ })
    const found = (list?.items ?? []).filter((p) => typeof p.id === 'number').sort((a, b) => Number(b.state === 'MERGED') - Number(a.state === 'MERGED'))
    const changes = await Promise.all(found.slice(0, max).map((p) => this.changeOf(p.id as number, true)))
    return changes.filter((c) => c !== null)
  }

  async mergedRequests(_repo: RepoRef, since: Date | null, cursor: string | null): Promise<MergedRequestsPage> {
    const start = pageNumberOf(cursor, 0)
    const list = await this.find('pull_requests.list', `/pull-requests?state=MERGED&order=NEWEST&limit=${MERGED_REQUESTS_PAGE}&start=${start}`, { scope: READ })
    const found = Array.isArray(list?.values) ? list.values.map(obj) : []
    const requests = await Promise.all(
      found.map(async (item): Promise<HostMergedRequest[]> => {
        const pr = serverPullRequestOf(item)
        if (!pr?.mergedAt || (since && pr.mergedAt <= since)) return []
        const { user } = obj(item.author)
        return [{ ...(await this.pageOf(pr.number)), name: `#${pr.number}`, title: changeText(pr.title), body: changeText(pr.description), comments: [], people: [obj(user).displayName, obj(user).name].flatMap((name) => text(name) ?? []), mergedAt: pr.mergedAt, commit: wholeSha(pr.mergeCommit) }]
      }),
    )
    // a page may have fewer than were asked for, and an administrator may allow fewer
    const next = list && list.isLastPage !== true && typeof list.nextPageStart === 'number' && list.nextPageStart > start ? String(list.nextPageStart) : null
    // a whole page from before: what follows is older
    return { requests: requests.flat(), next: since && found.length > 0 && found.every((item) => (whenOf(item.closedDate)?.getTime() ?? Infinity) <= since.getTime()) ? null : next }
  }

  async readIssue(_repo: RepoRef, kind: 'issue' | 'merge_request', number: number): Promise<HostChangeText | null> {
    return kind === 'merge_request' ? this.changeOf(number, false) : null
  }

  private comments(number: number): Promise<Array<Record<string, unknown>>> {
    return serverCommentsOf(this, number)
  }

  /** What people wrote on a pull request, the oldest comment first; null when there is none with this number. */
  private async changeOf(number: number, comments: boolean): Promise<HostChangeText | null> {
    const pr = await this.requestOf(number)
    if (!pr) return null
    // an answer belongs to the comment above it
    const withAnswers = (c: Record<string, unknown>): Array<Record<string, unknown>> => [c, ...(Array.isArray(c.comments) ? c.comments.map(obj).flatMap(withAnswers) : [])]
    const said = comments ? (await this.comments(number)).flatMap(withAnswers) : []
    const people = said.filter((c) => text(c.text) && obj(c.author).type !== 'SERVICE' && !String(c.text).includes(NEXGILE_MARK)).slice(0, CHANGE_COMMENTS_MAX)
    const { url } = await this.pageOf(number)
    const namesOf = (person: unknown) => [obj(person).displayName, obj(person).name].flatMap((name) => text(name) ?? [])
    return { name: `#${number}`, title: changeText(pr.title), body: changeText(pr.description), url, comments: people.map((c) => changeText(c.text)), people: [obj(pr.author).user, ...people.map((c) => c.author)].flatMap(namesOf) }
  }

  // ── what a drift check shows ─────────────────────────────────────────────

  /**
   * The server does not say whether a token that only reads may write a build status and a comment, and Atlassian names
   * "Repository write" for what one does to a pull request: it is tried, and a refusal says what is missing.
   */
  assertCanReport = (): Promise<void> => this.assertReadable()

  async setBuildStatus(commitSha: string, s: BuildStatus): Promise<void> {
    if (!wholeSha(commitSha)) throw new TypeError('setBuildStatus takes a commit id')
    // what Cloud calls stopped is cancelled here
    const json = { ...statusJson(s), ...(s.state === 'STOPPED' ? { state: 'CANCELLED' } : {}), ...(s.branch ? { ref: `${HEADS}${s.branch}` } : {}) }
    this.ok('builds.create', await this.send('builds.create', `/commits/${commitSha}/builds`, { method: 'POST', json, scope: WRITE }))
  }

  async pullRequestUrl(number: number): Promise<string> {
    return (await this.pageOf(number)).url
  }

  async commentsWith(number: number, mark: string): Promise<BitbucketComment[]> {
    return (await this.comments(number)).filter((c) => text(c.text)?.startsWith(mark)).map((c) => ({ id: c.id as number, body: c.text as string }))
  }

  async createComment(number: number, body: string): Promise<void> {
    this.ok('comments.create', await this.send('comments.create', `/pull-requests/${number}/comments`, { method: 'POST', json: { text: body }, scope: WRITE }))
  }

  async updateComment(number: number, commentId: number, body: string): Promise<'updated' | 'not_ours'> {
    const address = `/pull-requests/${number}/comments/${commentId}`
    for (let attempt = 1; ; attempt++) {
      const comment = await this.find('comments.get', address, { scope: READ })
      if (!comment) return 'not_ours'
      // without a scope: a refusal here is about the comment, not about the token
      const res = await this.send('comments.update', address, { method: 'PUT', json: { text: body, version: comment.version } })
      if (res.status === 401 || res.status === 403 || res.status === 404) return 'not_ours'
      if (res.status === 409 && attempt < CHANGE_TRIES) continue
      this.ok('comments.update', res)
      return 'updated'
    }
  }
}

/** The comments of a pull request that answer no other one, the oldest first; each has its answers in `comments`. The server lists them only with all else that happened there. */
export async function serverCommentsOf(client: Pick<BitbucketHostClient, 'pages'>, number: number): Promise<Array<Record<string, unknown>>> {
  const list = await client.pages('pull_requests.activities', `/pull-requests/${number}/activities?limit=500`, ACTIVITIES_MAX, { scope: READ })
  const byId = new Map<number, Record<string, unknown>>()
  for (const a of list?.items ?? []) {
    const comment = obj(a.comment)
    if (a.action === 'COMMENTED' && a.commentAction !== 'DELETED' && typeof comment.id === 'number' && !byId.has(comment.id)) byId.set(comment.id, comment)
  }
  return [...byId.values()].sort((a, b) => (a.id as number) - (b.id as number))
}

/** Files that are counted for the size of a pull request in a list. */
const COUNTED_FILES = 2_000

function openRequestOf(pr: BitbucketPullRequest, found: Record<string, unknown>, url: string): OpenRequest {
  const user = obj(obj(found.author).user)
  return {
    number: pr.number, title: pr.title, state: pr.draft ? 'draft' : 'open', url, headRef: pr.sourceBranch, baseRef: pr.targetBranch, headSha: wholeSha(pr.head),
    author: personOf(user.id, user.name, user.displayName), isByProgram: user.type === 'SERVICE',
    openedAt: whenOf(found.createdDate)?.toISOString() ?? null, changedAt: whenOf(found.updatedDate)?.toISOString() ?? null,
  }
}

const pathOf = (v: unknown): string | null => {
  const { components } = obj(v)
  return Array.isArray(components) && components.length > 0 && components.every((c) => typeof c === 'string') ? components.join('/') : null
}

/** One entry of a list of changes; nothing for one without a path. */
function changeOfAnswer(v: Record<string, unknown>): ServerChange[] {
  const path = pathOf(v.path)
  if (!path) return []
  const from = pathOf(v.srcPath)
  const status = v.type === 'ADD' || v.type === 'COPY' ? 'added' : v.type === 'DELETE' ? 'removed' : v.type === 'MOVE' && from !== null && from !== path ? 'renamed' : 'modified'
  // a submodule's sides are commits of another repository
  const blob = (id: unknown) => (v.nodeType === 'SUBMODULE' || id === NOTHING ? undefined : (wholeSha(id) ?? undefined))
  return [{ path, status, previousPath: status === 'renamed' ? from : null, before: status === 'added' ? null : blob(v.fromContentId), after: status === 'removed' ? null : blob(v.contentId) }]
}

/** Bitbucket Data Center's answer for a pull request; null when it is not one. */
export function serverPullRequestOf(v: Record<string, unknown>): BitbucketPullRequest | null {
  const state = v.state === 'OPEN' ? 'open' : v.state === 'MERGED' ? 'merged' : v.state === 'DECLINED' ? 'closed' : null
  const [from, to] = [obj(v.fromRef), obj(v.toRef)]
  const branchOf = (ref: Record<string, unknown>) => text(ref.id)?.replace(/^refs\/(?:heads|tags)\//, '') ?? text(ref.displayId)
  const [sourceBranch, targetBranch] = [branchOf(from), branchOf(to)]
  if (typeof v.id !== 'number' || !state || !sourceBranch || !targetBranch) return null
  const user = obj(obj(v.author).user)
  return {
    number: v.id,
    state,
    draft: v.draft === true,
    title: text(v.title) ?? '',
    description: text(v.description) ?? '',
    sourceBranch,
    targetBranch,
    head: text(from.latestCommit),
    fork: obj(from.repository).id !== obj(to.repository).id,
    author: typeof user.id === 'number' ? { id: String(user.id), login: text(user.name) ?? text(user.displayName) ?? '' } : null,
    mergedAt: state === 'merged' && typeof v.closedDate === 'number' ? new Date(v.closedDate) : null,
    mergeCommit: state === 'merged' ? text(obj(obj(v.properties).mergeCommit).id) : null,
  }
}
