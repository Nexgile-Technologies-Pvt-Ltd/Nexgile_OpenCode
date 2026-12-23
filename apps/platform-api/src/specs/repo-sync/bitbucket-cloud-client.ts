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
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { CLOUD_SCOPES } from '../../modules/git/bitbucket/cloud.ts'
import { objectOf, scopesOf } from '../../modules/git/bitbucket/api.ts'
import type { ComparedFileChanges } from '../../modules/git/github/client.ts'
import { patchesOf } from './diff-text.ts'
import { CHANGE_COMMENTS_MAX, changeText, GitHostBranchMovedError, type GitFileChange, type HostChangeText, type RepoRef } from './git-host.ts'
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
  obj,
  shortened,
  text,
  whole,
  wholeSha,
  type BitbucketAccess,
  type BitbucketCall,
  type PullRequestText,
} from './bitbucket-host-client.ts'
import { rootsOf } from './gitlab-host-client.ts'

/** The build status of the drift check. Bitbucket keeps one of this key for each commit. */
export const BITBUCKET_DRIFT_KEY = 'nexgile-drift-check'
/** Of a build status' description: what Data Center keeps; Cloud does not say. */
const STATUS_DESCRIPTION_MAX = 255
export type BitbucketBuildState = 'INPROGRESS' | 'SUCCESSFUL' | 'FAILED' | 'STOPPED'
/** Comments read of one pull request to find the drift check's: a pull request with more gets a new one. */
const COMMENTS_MAX = 1_000

/** Of the paths in the address of a request for diffs. */
const PATHS_MAX_CHARS = 6_000
const DAY = (v: unknown): Date | null => {
  const at = typeof v === 'string' ? new Date(v) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)

/** A pull request as an export and a drift check read it. */
export interface BitbucketPullRequest {
  number: number
  state: 'open' | 'closed' | 'merged'
  draft: boolean
  title: string
  description: string
  sourceBranch: string
  targetBranch: string
  /** The beginning of the head commit's id, as Bitbucket Cloud gives it. */
  head: string | null
  /** The source branch is in another repository. */
  fork: boolean
  author: { id: string; login: string } | null
  mergedAt: Date | null
  mergeCommit: string | null
}

export class BitbucketCloudHostClient extends BitbucketHostClient {
  protected addressOf({ address }: BitbucketAccess, path: string): string {
    return path.startsWith('//') ? path.slice(1) : `/repositories/${address.split('/').map(enc).join('/')}${path}`
  }

  private async repository(): Promise<SafeResponse> {
    const res = await this.send('repositories.get', '?fields=uuid', { scope: CLOUD_SCOPES.read })
    if (res.status === 404) throw new BitbucketHostRequestError('repositories.get', 404, 'The repository is not there, or the connection may not see it.', false)
    return this.ok('repositories.get', res)
  }

  protected async assertReadable(): Promise<void> {
    await this.repository()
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

  protected async commonCommit(a: string, b: string): Promise<string | null> {
    return wholeSha((await this.find('merge_base.get', `/merge-base/${a}..${b}?fields=hash`, { scope: CLOUD_SCOPES.read, timeoutMs: LONG_TIMEOUT_MS }))?.hash)
  }

  protected async filesBetween(base: string, head: string, max: number, diffs: number): Promise<{ files: ComparedFileChanges[]; truncated: boolean } | null> {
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

  async lastChangeOf(_repo: RepoRef, ref: string, path: string): Promise<Date | null> {
    const list = await this.find('commits.list', `/commits/?include=${enc(ref)}&path=${enc(path)}&pagelen=1&fields=values.date`, { scope: CLOUD_SCOPES.read })
    return Array.isArray(list?.values) ? DAY(obj(list.values[0]).date) : null
  }

  // ── a commit on a branch ─────────────────────────────────────────────────

  async createCommit(
    repo: RepoRef,
    c: { parentSha: string; baseTreeSha: string; files: GitFileChange[]; message: string; branch?: string; roots?: readonly string[] },
  ): Promise<{ commitSha: string }> {
    const { branch } = c
    if (!branch) throw new BitbucketHostRequestError('src.create', null, 'A commit in Bitbucket needs the branch it goes on.', false)
    const current = await this.branchHead(branch)
    if (current && current !== c.parentSha) throw new GitHostBranchMovedError(branch)
    // a file that may be run stays one: Bitbucket makes a plain file of what is sent without saying so
    const listing = await this.readTreeListing(repo, c.baseTreeSha, c.roots && c.roots.length > 0 ? c.roots : rootsOf(c.files.map((f) => f.path)))
    const programs = new Set(listing.entries.filter((e) => e.mode === '100755').map((e) => e.path))
    const form = commitForm({ message: c.message, branch, parents: c.parentSha }, c.files.map((f) => ({ ...f, executable: programs.has(f.path) })))
    const res = await this.send('src.create', '/src', { method: 'POST', body: form, timeoutMs: COMMIT_TIMEOUT_MS, scope: CLOUD_SCOPES.write })
    if (res.status === 409) throw new GitHostBranchMovedError(branch)
    this.ok('src.create', res)
    // the answer has no body, only the address of the commit
    const commitSha = wholeSha(/\/commit\/([0-9a-f]{40})(?:$|[/?])/.exec(res.headers.get('location') ?? '')?.[1]) ?? (await this.branchHead(branch))
    if (!commitSha || commitSha === c.parentSha) throw new BitbucketHostRequestError('src.create', res.status, 'Bitbucket gave no commit id.', false)
    return { commitSha }
  }

  async createBranch(_repo: RepoRef, branch: string, commitSha: string): Promise<void> {
    // the commit made the branch already (createCommit): nothing to do when it is where the export wants it
    const head = await this.branchHead(branch)
    if (head === commitSha) return
    if (head) throw new GitHostBranchMovedError(branch)
    this.ok('refs.create', await this.send('refs.create', '/refs/branches', { method: 'POST', json: { name: branch, target: { hash: commitSha } }, scope: CLOUD_SCOPES.write }))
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

  /** The pull request; null when there is none with this number. */
  async pullRequest(number: number): Promise<BitbucketPullRequest | null> {
    const found = await this.find('pull_requests.get', `/pullrequests/${number}`, { scope: CLOUD_SCOPES.readRequests })
    if (!found) return null
    const pr = pullRequestOf(found)
    if (!pr) throw new BitbucketHostRequestError('pull_requests.get', 200, 'Bitbucket gave the pull request no state or branch.', false)
    return pr
  }

  /** The whole id of a pull request's newest commit; null when this repository does not have it (a fork's). */
  async headOf(pr: BitbucketPullRequest): Promise<string | null> {
    return pr.head === null ? null : (wholeSha(pr.head) ?? (await this.commitNamed(pr.head)))
  }

  async readPullRequest(_repo: RepoRef, number: number): Promise<{ state: 'open' | 'closed' | 'merged'; branch: string; mergeCommitSha: string | null } | null> {
    const pr = await this.pullRequest(number)
    return pr && { state: pr.state, branch: pr.sourceBranch, mergeCommitSha: pr.mergeCommit === null ? null : (wholeSha(pr.mergeCommit) ?? (await this.commitNamed(pr.mergeCommit))) }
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

  async readIssue(_repo: RepoRef, kind: 'issue' | 'merge_request', number: number): Promise<HostChangeText | null> {
    return kind === 'merge_request' ? this.changeOf(number, false) : null
  }

  // ── what a drift check shows ─────────────────────────────────────────────

  /** Refuses a token that may not read pull requests: that is also what a comment on one needs. */
  async assertCanReport(): Promise<void> {
    const scopes = scopesOf(await this.repository())
    if (scopes !== null && !scopes.includes(CLOUD_SCOPES.readRequests)) throw new BitbucketHostScopeError('repositories.get', CLOUD_SCOPES.readRequests, true)
  }

  /** Puts the drift check's build status on a commit, in the place of the one that is there. `branch`: the pull request it is shown with. */
  async setBuildStatus(commitSha: string, s: { state: BitbucketBuildState; name: string; description: string; url: string; branch: string | null }): Promise<void> {
    if (!wholeSha(commitSha)) throw new TypeError('setBuildStatus takes a commit id')
    const json = { key: BITBUCKET_DRIFT_KEY, state: s.state, name: s.name, description: [...s.description].slice(0, STATUS_DESCRIPTION_MAX).join(''), url: s.url, ...(s.branch ? { refname: s.branch } : {}) }
    this.ok('statuses.create', await this.send('statuses.create', `/commit/${commitSha}/statuses/build`, { method: 'POST', json, scope: CLOUD_SCOPES.read }))
  }

  /** The page of a pull request, for a status that has no other address. */
  async pullRequestUrl(number: number): Promise<string> {
    return (await this.pageOf(number)).url
  }

  /** The comments of a pull request that begin with `mark`, the oldest first. */
  async commentsWith(number: number, mark: string): Promise<number[]> {
    const fields = ['next', 'values.id', 'values.deleted', 'values.content.raw'].map(enc).join(',')
    const list = await this.pages('comments.list', `/pullrequests/${number}/comments?pagelen=100&sort=created_on&fields=${fields}`, COMMENTS_MAX, { scope: CLOUD_SCOPES.readRequests })
    return (list?.items ?? []).flatMap((c) => (c.deleted !== true && typeof c.id === 'number' && text(obj(c.content).raw)?.startsWith(mark) ? [c.id] : []))
  }

  async createComment(number: number, body: string): Promise<void> {
    this.ok('comments.create', await this.send('comments.create', `/pullrequests/${number}/comments`, { method: 'POST', json: { content: { raw: body } }, scope: CLOUD_SCOPES.readRequests }))
  }

  /** `not_ours`: somebody else wrote it, or it was deleted. */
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
export const NEXGILE_MARK = '[//]: # (nexgile-'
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

/**
 * The form of a commit: its fields, and each file under its path. It is written here because a file that may be run needs
 * a word of Bitbucket's own (`x-attributes`) beside its name. A path starts with `/`, so that a file called `message` is
 * not taken for the commit's message.
 */
export function commitForm(fields: Readonly<Record<string, string>>, files: ReadonlyArray<GitFileChange & { executable?: boolean }>): { type: string; bytes: Uint8Array } {
  const boundary = `nexgile-${crypto.randomUUID()}`
  // as browsers write a name with these characters
  const name = (value: string) => value.replace(/"/g, '%22').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
  const parts: Uint8Array[] = []
  const add = (head: string, content: Uint8Array) => parts.push(Buffer.from(`--${boundary}\r\n${head}\r\n\r\n`), content, Buffer.from('\r\n'))
  for (const [field, value] of Object.entries(fields)) add(`Content-Disposition: form-data; name="${field}"`, Buffer.from(value))
  for (const f of files) {
    const file = f.path.split('/').at(-1)!
    add(`Content-Disposition: form-data; name="/${name(f.path)}"; filename="${name(file)}"${f.executable ? '; x-attributes="executable"' : ''}\r\nContent-Type: application/octet-stream`, typeof f.content === 'string' ? Buffer.from(f.content) : f.content)
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { type: `multipart/form-data; boundary=${boundary}`, bytes: Buffer.concat(parts) }
}
