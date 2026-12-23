/**
 * What a drift check asks of a repository's host when it is reached with a connection's credential: GitLab (SYNC-6),
 * Azure DevOps (RPO-3.2) or Bitbucket (RPO-4). GitHub, with its App and check runs, is in `github-writes.ts` and `comment.ts`.
 *
 * - GitLab: the commit status "Nexgile drift check" on the merge request's head commit (on its source branch), and a note.
 * - Azure DevOps: the pull request status `nexgile/Nexgile drift check` on the iteration of the checked commit, which a branch
 *   policy can ask for, and the first comment of a thread that is closed from the start, so that a policy "all comments
 *   must be resolved" does not hold the pull request. A branch policy counts `succeeded` only, and `notApplicable` takes
 *   the pull request out of it: that is what a check says that compared nothing. A pull request that has newer commits
 *   shows nothing of an older commit's check.
 * - Bitbucket: the build status "Nexgile drift check" on the head commit, and a comment. A branch can ask for a number of
 *   successful builds and for no failed one: a check that compared nothing says `STOPPED`, which is neither.
 *
 * Every error is one of `host-error-types.ts`.
 */
import type { AzureDevOpsHostClient, AzurePullRequest, AzureStatusState } from '../specs/repo-sync/azure-host-client.ts'
import type { BitbucketBuildState, BitbucketCloudHostClient, BitbucketPullRequest } from '../specs/repo-sync/bitbucket-cloud-client.ts'
import type { GitLabCommitState, GitLabDriftMergeRequest, GitLabHostClient, GitLabNote } from '../specs/repo-sync/gitlab-host-client.ts'
import { HostRequestError, type ConnectedHost } from '../specs/repo-sync/host-error-types.ts'
import type { ComparedFileChanges } from '../modules/git/github/client.ts'
import type { DriftEnv } from './env.ts'
import type { PullRequestData } from './pull-request-job.ts'

/** What drift checks call on GitLab: the merge request and its changed files, the `api` scope, the commit status and the merge request's note. */
export type DriftGitLab = Pick<
  GitLabHostClient,
  | 'listMergeRequestFiles'
  | 'assertApiScope'
  | 'driftMergeRequest'
  | 'latestCommitStatus'
  | 'setCommitStatus'
  | 'currentUserId'
  | 'listMergeRequestNotes'
  | 'createMergeRequestNote'
  | 'updateMergeRequestNote'
>

/** And on Azure DevOps. */
export type DriftAzure = Pick<AzureDevOpsHostClient, 'listPullRequestFiles' | 'assertCanWrite' | 'pullRequest' | 'showStatus' | 'currentUserId' | 'listComments' | 'createComment' | 'updateComment'>

/** And on Bitbucket. */
export type DriftBitbucket = Pick<
  BitbucketCloudHostClient,
  'listPullRequestFiles' | 'assertCanReport' | 'pullRequest' | 'headOf' | 'setBuildStatus' | 'pullRequestUrl' | 'commentsWith' | 'createComment' | 'updateComment'
>

export interface HostStatus {
  /** In GitLab's words. */
  state: GitLabCommitState
  name: string
  description: string
  targetUrl: string | null
}

export interface ConnectedDriftHost {
  provider: ConnectedHost
  /** What its calls are counted as in `drift_github_requests_total{op}`. */
  ops: { read: string; status: string; createComment: string; updateComment: string }
  /** Throws when the credential may not write. */
  assertCanWrite(): Promise<void>
  /** Null when there is none of that number. */
  readPullRequest(number: number): Promise<PullRequestData | null>
  /** `from`: where a file that moved was before. */
  listChangedFiles(number: number, opts?: { diffs?: boolean }): Promise<{ files: Array<{ path: string; removed: boolean; from?: string; patch: string | null }>; truncated: boolean }>
  /** Reads what the status goes on; the function it gives makes the host show a status, and answers the HTTP status of the write, or null when it shows it already. */
  statusWriter(number: number): Promise<(headSha: string, status: HostStatus) => Promise<string | null>>
  /** Reads who writes; the function it gives writes the one comment that begins with `marker`, or puts `body` in its place. */
  commentWriter(marker: string): Promise<(number: number, body: string) => Promise<'created' | 'updated'>>
}

/** The client of a connected host for one repository, or null for GitHub, for any other host, and where connections cannot be used in this process. */
export function connectedDriftHost(env: Pick<DriftEnv, 'gitlab' | 'azure' | 'bitbucket'>, provider: string, orgId: string, repo: { installationId: string; gitRepositoryId: string }): ConnectedDriftHost | null {
  if (provider === 'gitlab') return env.gitlab ? onGitLab(env.gitlab(orgId, repo)) : null
  if (provider === 'azure_devops') return env.azure ? onAzureDevOps(env.azure(orgId, repo)) : null
  if (provider === 'bitbucket') return env.bitbucket ? onBitbucket(env.bitbucket(orgId, repo)) : null
  return null
}

// ── GitLab ───────────────────────────────────────────────────────────────────

/** Pages of 100 notes read to find ours (a merge request with more gets a new one). */
const NOTE_PAGES = 10

/** SYNC-6: GitLab's merge request as the drift check reads a pull request. */
export function pullRequestDataOfMergeRequest(mr: GitLabDriftMergeRequest): PullRequestData {
  return {
    number: mr.iid,
    // `locked` is an open merge request in the middle of a merge
    state: mr.state === 'opened' || mr.state === 'locked' ? 'open' : mr.state,
    draft: mr.draft,
    title: mr.title,
    body: mr.description,
    headRef: mr.sourceBranch,
    headSha: mr.sha,
    baseRef: mr.targetBranch,
    fork: mr.fork,
    private: null,
    labels: mr.labels,
  }
}

function onGitLab(client: DriftGitLab): ConnectedDriftHost {
  return {
    provider: 'gitlab',
    ops: { read: 'gitlab_read_merge_request', status: 'gitlab_status', createComment: 'gitlab_note_create', updateComment: 'gitlab_note_update' },
    assertCanWrite: () => client.assertApiScope(),
    async readPullRequest(number) {
      const mr = await client.driftMergeRequest(number)
      return mr ? pullRequestDataOfMergeRequest(mr) : null
    },
    listChangedFiles: (number) => client.listMergeRequestFiles(number),
    async statusWriter(number) {
      // the source branch is the ref GitLab shows the status on (a fork's merge request is never checked)
      const mr = await client.driftMergeRequest(number)
      if (!mr) throw new HostRequestError('gitlab', 'merge_requests.get', 404, 'The merge request is gone.', false)
      const ref = mr.fork ? null : mr.sourceBranch
      return async (headSha, s) => {
        // written once: queued and running look the same on GitLab, and two writes of a finished check (the running
        // one ran late) show the same state; GitLab would add a second status for it
        const current = await client.latestCommitStatus(headSha, s.name, ref)
        const shown = s.state === 'pending' ? current?.status === 'pending' || current?.status === 'running' : current?.status === s.state && current.description === s.description
        if (shown) return null
        return (await client.setCommitStatus(headSha, { ...s, ref })) === 'set' ? '201' : '400'
      }
    },
    async commentWriter(marker) {
      const me = await client.currentUserId()
      return async (number, body) => {
        let ours: GitLabNote | null = null
        for (let page = 1; page <= NOTE_PAGES && !ours; page++) {
          const list = await client.listMergeRequestNotes(number, page)
          ours = list.find((n) => !n.system && n.authorId === me && n.body.startsWith(marker)) ?? null
          if (list.length < 100) break
        }
        if (ours) await client.updateMergeRequestNote(number, ours.id, body)
        else await client.createMergeRequestNote(number, body)
        return ours ? 'updated' : 'created'
      }
    },
  }
}

const changedFileOf = (f: ComparedFileChanges) => ({ path: f.path, removed: f.status === 'removed', ...(f.previousPath ? { from: f.previousPath } : {}), patch: f.patch })

// ── Azure DevOps ─────────────────────────────────────────────────────────────

/** Files read of one pull request, as of a merge request. */
const FILES_MAX = 300
const NO_REF = { orgId: '', repositoryId: '', owner: '', name: '' }

const AZURE_STATES: Readonly<Record<GitLabCommitState, AzureStatusState>> = { pending: 'pending', running: 'pending', success: 'succeeded', failed: 'failed', canceled: 'error', skipped: 'notApplicable' }

/** A pull request without a head commit yet is asked for again: Azure DevOps looks at a new one a moment after it is made. */
export function pullRequestDataOfAzure(pr: AzurePullRequest): PullRequestData {
  if (!pr.sha) throw new HostRequestError('azure_devops', 'pull_requests.get', 200, 'Azure DevOps has not looked at the pull request yet.', true)
  return {
    number: pr.number,
    state: pr.state,
    draft: pr.draft,
    title: pr.title,
    body: pr.description,
    headRef: pr.sourceBranch,
    headSha: pr.sha,
    baseRef: pr.targetBranch,
    fork: pr.fork,
    private: null,
    labels: pr.labels,
  }
}

function onAzureDevOps(client: DriftAzure): ConnectedDriftHost {
  return {
    provider: 'azure_devops',
    ops: { read: 'azure_devops_read_pull_request', status: 'azure_devops_status', createComment: 'azure_devops_comment_create', updateComment: 'azure_devops_comment_update' },
    assertCanWrite: () => client.assertCanWrite(NO_REF),
    async readPullRequest(number) {
      const pr = await client.pullRequest(number, { labels: true })
      return pr ? pullRequestDataOfAzure(pr) : null
    },
    async listChangedFiles(number, opts = {}) {
      const { files, truncated } = await client.listPullRequestFiles(number, FILES_MAX, opts.diffs ? FILES_MAX : 0)
      return { files: files.map(changedFileOf), truncated }
    },
    async statusWriter(number) {
      return async (headSha, s) => ((await client.showStatus(number, headSha, { state: AZURE_STATES[s.state], description: s.description, targetUrl: s.targetUrl })) === 'set' ? '200' : null)
    },
    async commentWriter(marker) {
      const me = await client.currentUserId()
      return async (number, body) => {
        const ours = (await client.listComments(number)).find((c) => c.authorId === me && c.body.startsWith(marker))
        // a person can delete it between the two calls
        if (ours && (await client.updateComment(number, ours, body)) === 'updated') return 'updated'
        await client.createComment(number, body)
        return 'created'
      }
    },
  }
}

// ── Bitbucket ────────────────────────────────────────────────────────────────

const BITBUCKET_STATES: Readonly<Record<GitLabCommitState, BitbucketBuildState>> = { pending: 'INPROGRESS', running: 'INPROGRESS', success: 'SUCCESSFUL', failed: 'FAILED', canceled: 'STOPPED', skipped: 'STOPPED' }

/** Bitbucket shows an HTML comment as text; a reference that nothing uses is not shown. */
export const bitbucketMark = (marker: string): string => `[//]: # (${/[\w-]+(?= -->)/.exec(marker)![0]})`

/** `head`: the whole id of its newest commit. */
export function pullRequestDataOfBitbucket(pr: BitbucketPullRequest, head: string): PullRequestData {
  return {
    number: pr.number,
    state: pr.state,
    draft: pr.draft,
    title: pr.title,
    body: pr.description,
    headRef: pr.sourceBranch,
    headSha: head,
    baseRef: pr.targetBranch,
    fork: pr.fork,
    private: null,
    // Bitbucket has none
    labels: [],
  }
}

function onBitbucket(client: DriftBitbucket): ConnectedDriftHost {
  return {
    provider: 'bitbucket',
    ops: { read: 'bitbucket_read_pull_request', status: 'bitbucket_status', createComment: 'bitbucket_comment_create', updateComment: 'bitbucket_comment_update' },
    assertCanWrite: () => client.assertCanReport(),
    async readPullRequest(number) {
      const pr = await client.pullRequest(number)
      // the commit of a fork is not in this repository: nobody asks for that pull request's head
      return pr ? pullRequestDataOfBitbucket(pr, (await client.headOf(pr)) ?? pr.head ?? '') : null
    },
    async listChangedFiles(number, opts = {}) {
      const { files, truncated } = await client.listPullRequestFiles(number, FILES_MAX, opts.diffs === true)
      return { files: files.map(changedFileOf), truncated }
    },
    async statusWriter(number) {
      const pr = await client.pullRequest(number)
      if (!pr) throw new HostRequestError('bitbucket', 'pull_requests.get', 404, 'The pull request is gone.', false)
      const page = await client.pullRequestUrl(number)
      return async (headSha, s) => {
        await client.setBuildStatus(headSha, { state: BITBUCKET_STATES[s.state], name: s.name, description: s.description, url: s.targetUrl ?? page, branch: pr.fork ? null : pr.sourceBranch })
        return '201'
      }
    },
    async commentWriter(marker) {
      const mark = bitbucketMark(marker)
      return async (number, body) => {
        // a comment needs an empty line after a reference
        const text = body.startsWith(marker) ? `${mark}\n\n${body.slice(marker.length).trimStart()}` : `${mark}\n\n${body}`
        for (const id of await client.commentsWith(number, mark)) if ((await client.updateComment(number, id, text)) === 'updated') return 'updated'
        await client.createComment(number, text)
        return 'created'
      }
    },
  }
}
