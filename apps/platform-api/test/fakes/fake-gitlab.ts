/**
 * A GitLab for tests (PLT-06): the parts of the REST API v4 a connection uses, with project and group access tokens,
 * and Git smart HTTP for the projects' clone URLs (`info/refs` with Basic authentication, any user name and the token
 * as password, as GitLab does). Served over plain HTTP on 127.0.0.1; `fake-network.ts` routes the test host name to it.
 *
 * - `GET /api/v4/personal_access_tokens/self`: the token's `scopes`, `expires_at`, `active`, `revoked`;
 *   `selfEndpoint: 'not_found'` answers 404 as a GitLab that refuses it for project tokens would.
 * - `GET /api/v4/user` (the token's bot user), `/groups`, `/projects?membership=true`, `/projects/:id`,
 *   `/groups/:id/projects?include_subgroups=true` (pages of `per_page`, `x-next-page`, newest activity first),
 *   `/projects/:id/repository/branches`.
 * - A token without `api` or `read_api` gets 403 `insufficient_scope` from the API; an unknown, revoked or expired one
 *   401. Clone needs `read_repository`, push `write_repository`.
 * - `latencyMs` delays every answer (an 11 s one outlasts the platform's 10 s timeout); `redirectTo` answers 302.
 * - `gitlabWebhook` builds a delivery as GitLab sends it, signed with a signing token or carrying a secret token.
 * - RUN-19: `seedRepository` gives a project a real bare repository (one commit of the files given) under the fake's
 *   own folder: its clone URL then serves Git smart HTTP for real (`git http-backend`, as OPS-01's fake GitHub does),
 *   so a runner clones, fetches and pushes; the branches the API lists are the repository's. `startFakeGitLab({ port })`
 *   serves on 127.0.0.1 with the base URL `http://127.0.0.1:<port>` (and a sub-path when given), for the runner's tests
 *   (one fake GitLab for the platform's and the runner's tests).
 * - RUN-19 merge requests: `/projects/:id` (`:id` the number or the URL-encoded path, as GitLab takes either) with
 *   `squash_option`; `/projects/:id/merge_requests` (`source_branch`, `state`; `POST` opens one, 409 when the branch has
 *   an open one), `/merge_requests/:iid` (`head_pipeline`, `detailed_merge_status`, `sha`, `diff_refs`; `PUT` changes the
 *   title or description), `/approvals`, `/discussions` (pages), and `PUT /merge_requests/:iid/merge` with `sha` and
 *   `squash`: 409 when `sha` is not the source branch's head, 405 when it is not open or is a draft, 406 when it
 *   conflicts or GitLab's status says it cannot merge; a seeded repository's target branch then gets a real merge commit.
 *   PRQ-8: `/pipelines/:id/jobs` (the newest try of each job), `/trigger_jobs` and `/bridges` (the pipelines that a job started),
 *   `/test_report`, and `/jobs/:id/trace` with the log as it is; 404 without one, 403 while `refuseLogs`
 *   (https://docs.gitlab.com/api/jobs/, https://docs.gitlab.com/api/pipelines/, read 2026-12-31).
 *   PRQ-11: `merge_requests_template` of a project and `/templates/merge_requests(/:name)` with those of the repository and of its
 *   groups (https://docs.gitlab.com/api/project_templates/, read 2026-12-31).
 *   Writing needs the `api` scope (`read_api` gets 403 `insufficient_scope`). The tests set the pipeline, approvals,
 *   notes and merge status (`setPipeline`, `approve`, `addNote`, `setMergeStatus`), and a token approves with
 *   `POST …/approve` and takes it back with `…/unapprove` (PRQ-9); make the next answers fail
 *   (`failNext`), and read what the API saw at most at once (`maxConcurrentApi`).
 * - RUN-19 repository API of a seeded project (SPC-13's export): `/repository/tree` (`ref`, `path`, `recursive`; pages
 *   of `per_page`, or `pagination=keyset` with a `Link: <…page_token=…>; rel="next"` header; 404 for a path that is not
 *   a folder, as GitLab 17.7 answers), `/repository/blobs/:sha/raw`, `/repository/files/:path?ref=` (RUL-1), `/repository/commits/:sha` (a sha or a branch),
 *   `/repository/branches/:branch`, `/repository/tags/:tag` (RPO-10), `DELETE` of a branch (RPO-14), `POST /repository/branches` (`branch`, `ref`), and `POST /repository/commits`
 *   (`branch`, `commit_message`, `actions` of `create`, `update` (`text` or `base64` content) or `delete`, `start_sha` or
 *   `start_branch` for a new branch: 400 when the branch exists without `force`, a `create` of a file that exists or an
 *   `update` or `delete` of one that does not). Writing needs the `api` scope; `writes` lists what was written.
 * - RPO-2.1: `/repository/compare` (`from`, `to`, `straight`: the commits, and each file's `diff` without file headers;
 *   files after the first `compareCollapseAfter` are `collapsed` without a diff, and after `compareMaxFiles` the list
 *   stops with `compare_timeout: true`, as GitLab.com does after 3,000), `/repository/merge_base` (`refs[]`; 400 for a ref
 *   that is not there), `/repository/commits` (`ref_name`, `path`, newest first), and `HEAD /repository/files/:path`
 *   (`X-Gitlab-Blob-Id`, `X-Gitlab-Size`). The answers were compared with GitLab.com's on 2026-12-22.
 * - SCP-9: `GET /groups/:id` (`:id` the number or the URL-encoded path), and the page a person makes a project on,
 *   `/projects/new?namespace_id=<group>`: `GET` shows its form and `POST` makes the project in the group, empty or with
 *   the files of `template` (a project's path); 422 for a name that is taken and for a person who may not
 *   (`refuseCreation`), with the sentence GitLab's page shows.
 * - PRQ-7: `/repository/commits/:sha/signature` for a commit that is signed with an SSH key; 404 for one that is not signed.
 * - PRQ-6: people who sign in with OAuth 2.0 (`fake-gitlab-people.ts`), `/projects/:id/protected_branches` and `protected_tags` for
 *   its Maintainers, and Git LFS (`fake-lfs.ts`), whose files want the access that asked for them, as at GitLab.
 * - PRQ-5: `/merge_requests/:iid/draft_notes(/:id(/publish))` and `/draft_notes/bulk_publish` with `ids` (an older server does not know them: `knowsDraftIds`) and
 *   `reviewer_state`, `/approve` and `/unapprove` with `sha` (https://docs.gitlab.com/api/draft_notes/, https://docs.gitlab.com/api/merge_request_approvals/, read 2026-12-31).
 * - PRQ-3: `/merge_requests/:iid/versions(/:id)`, `POST /discussions` with a position that is checked as GitLab does (400 for a line that the
 *   version's difference does not show), answers in a thread, `PUT /discussions/:id` with `resolved`, `/notes/:id/award_emoji` and
 *   `/members/all/:id`. A note keeps the text of the line at which it stands.
 * - #2305: a project with `trains` has merge trains (`merge_trains_enabled`): `/projects/:id/merge_trains/merge_requests/:iid` (`GET`, `POST` with `sha`, `squash`:
 *   201; https://docs.gitlab.com/api/merge_trains/, read 2027-01-02), and GitLab's own notes of who went in and why one is out (`leaveTrain`). A plain merge goes past it.
 * - SCN-3: the vulnerability report in GraphQL, and the results of jobs (`fake-gitlab-findings.ts`).
 * - BLD-8: `POST /projects` with the token of a group (scope `api`): a private or public project without a file. 400 for a
 *   name that is taken, a group that refuses it (`refuseCreation`) and a public one in a private group (`makePrivate`).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { writtenDown } from '../../../../infra/dev/exchanges.ts'
import { gitHttpBackend } from '../../../../infra/dev/fake-github/git-http.ts'
import { branchMoves, git, gitEnv, isAncestor, keepMoves, listBranches, movedBy, revParse } from '../../../../infra/dev/fake-github/repos.ts'
import { signatureEntry } from '../../src/modules/git/gitlab-webhook-signature.ts'
import { movedTo, rowAt, rowsOf, type FakeSpot } from './comment-places.ts'
import { FakeGitRepository } from './git-repository.ts'
import { advertisement, basicOf, type FakeRepository } from './fake-git-http.ts'
import { createFakeGitLabPeople, fitsProtection, gitLabSignature, type FakeGitLabPeople } from './fake-gitlab-people.ts'
import { createGitLabFindings, type GitLabFindings } from './fake-gitlab-findings.ts'
import { createFakeLfs, type FakeLfs } from './fake-lfs.ts'
import { endOfRun, gitlabNewsAnswer, RepositoryNews } from './fake-repository-news.ts'
import { logBytes, stateOfRun, timesOf, type MadeUpJob } from './pipelines.ts'

/** A new signing token as GitLab shows it (`whsec_` and base64 of 32 bytes), with its key. */
export function newSigningToken(): { text: string; key: Uint8Array } {
  const key = new Uint8Array(randomBytes(32))
  return { text: `whsec_${Buffer.from(key).toString('base64')}`, key }
}

/**
 * The headers and body of one GitLab webhook delivery (GitLab's "Webhooks" page): `X-Gitlab-Event`,
 * `X-Gitlab-Instance`, `X-Gitlab-Webhook-UUID`, `X-Gitlab-Event-UUID`, `Idempotency-Key`, `webhook-id`,
 * `webhook-timestamp`, and `webhook-signature` with a signing key or `X-Gitlab-Token` with a secret token.
 */
export function gitlabWebhook(o: {
  event: string
  body: unknown
  signingKey?: Uint8Array
  /** More `v1,` entries before the real one (a key being rotated). */
  extraSignatures?: string[]
  secretToken?: string
  webhookId?: string
  /** Seconds. */
  timestamp?: number
  instance?: string
}): { headers: Record<string, string>; body: string } {
  const body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body)
  const id = o.webhookId ?? `msg_${randomBytes(12).toString('hex')}`
  const ts = String(o.timestamp ?? Math.floor(Date.now() / 1000))
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-gitlab-event': o.event,
    'x-gitlab-instance': o.instance ?? 'https://gitlab.test',
    'x-gitlab-webhook-uuid': randomUUID(),
    'x-gitlab-event-uuid': randomUUID(),
    'idempotency-key': id,
    'webhook-id': id,
    'webhook-timestamp': ts,
    'user-agent': 'GitLab/19.1.0',
  }
  if (o.signingKey) headers['webhook-signature'] = [...(o.extraSignatures ?? []), signatureEntry(o.signingKey, id, ts, new TextEncoder().encode(body))].join(' ')
  if (o.secretToken !== undefined) headers['x-gitlab-token'] = o.secretToken
  return { headers, body }
}

export interface FakeGitLabToken {
  /** `person` (PRQ-6): somebody's OAuth access. */
  kind: 'project' | 'group' | 'person'
  /** The project, group or person the token belongs to. */
  targetId: number
  scopes: string[]
  /** `YYYY-MM-DD`, or null. */
  expiresAt?: string | null
  revoked?: boolean
  active?: boolean
  /** false: a personal access token (its user is not a bot). */
  bot?: boolean
  /** PRQ-3: a project's token with the Reporter role: it comments, resolves nothing that it did not begin, and sets no status of a commit. */
  role?: 'reporter'
}

export interface FakeGitLabProject {
  id: number
  path: string
  groupId: number | null
  defaultBranch: string | null
  visibility: 'private' | 'internal' | 'public'
  archived: boolean
  lastActivityAt: string
  branches: Record<string, string>
  /** RUN-19: GitLab's project setting (`default_off` unless set). */
  squashOption?: 'never' | 'always' | 'default_on' | 'default_off'
  /** PRQ-6: the rules for branches, in which `*` stands for any letters (the default branch), and for tags (none). */
  protectedBranches?: string[]
  protectedTags?: string[]
  /** PRQ-11: "Default description template for merge requests" of the project's settings. */
  mergeRequestsTemplate?: string
  /** #2305: merge requests are merged through a train. */
  trains?: boolean
  /** PRQ-11: the templates that the project takes over from its groups: name to text. */
  groupTemplates?: Record<string, string>
}

/** RUN-19: one note of a merge request's discussion. */
export interface FakeGitLabNote {
  id: number
  body: string
  /** The author's user name; `bot` for a bot user. */
  author: string
  /** SYNC-6: the author's user id, when the note was written through the API (the token's user, as `GET /user` says). */
  authorId?: number
  bot?: boolean
  /** A diff note on a line of a file. */
  position?: Pick<FakeSpot, 'path' | 'line'> & Partial<FakeSpot>
  /** A system note (`added 1 commit`). */
  system?: boolean
  /** DBR-3.2: only people with the Reporter role or more read it. */
  internal?: boolean
  resolved?: boolean
  /** PRQ-3: who resolved its thread, and the emojis that people put on it. */
  resolvedBy?: { id: number; username: string }
  emojis?: string[]
  createdAt: string
}

/** DBR-3.2: an issue of a project. */
export interface FakeGitLabIssue {
  projectId: number
  iid: number
  title: string
  description: string
  author: string
  confidential: boolean
}

/** RUN-19: a merge request as the fake keeps it. */
export interface FakeGitLabMergeRequest {
  iid: number
  projectId: number
  title: string
  description: string
  sourceBranch: string
  targetBranch: string
  /** SYNC-6: the project the source branch is in, when it is a fork's (another project than `projectId`). */
  sourceProjectId?: number
  state: 'opened' | 'closed' | 'locked' | 'merged'
  draft: boolean
  /** IMP-5: its labels, by name. */
  labels: string[]
  author: string
  /** The head when the project has no repository (else its source branch's head). */
  sha: string
  /** `sha`: the commit for which it ran, which a push leaves behind. */
  pipeline: { id: number; sha: string; status: string; updatedAt: string } | null
  /** GitLab's `detailed_merge_status` when a test set it; else worked out (`not_open`, `draft_status`, `conflict`, `not_approved`, `mergeable`). */
  mergeStatus: string | null
  approvalsRequired: number
  approvedBy: string[]
  /** PRQ-9: "Prevent approval by author" is off by default in this fake's projects, as where GitLab has no approval rules. */
  authorMayNotApprove?: boolean
  /** PRQ-4: who was asked to look at it, with GitLab's words for what each one did (`unreviewed`, `reviewed`, `requested_changes`, …). */
  reviewers: Map<string, string>
  /** Files whose difference GitLab does not send because it is too large. */
  tooLarge: Set<string>
  /** One discussion per note (`individual_note`) unless a note answers another. */
  discussions: Array<{ id: string; notes: FakeGitLabNote[] }>
  /** PRQ-5: comments that their authors did not publish yet, which nobody else sees; and how many messages those who follow it got. */
  drafts: Array<{ id: number; by: string; note: FakeGitLabNote; position: Record<string, unknown> | null; replyTo: string | null }>
  messages: number
  /** PRQ-5: who may not approve it by the rules of the project ("Prevent approval by author"). */
  mayNotApprove: Set<string>
  /** PRQ-3: the versions of its difference, the oldest first: one for each push that the API saw. */
  versions: Array<{ id: number; head: string; base: string; start: string }>
  mergeCommitSha: string | null
  squash: boolean | null
  /** #2305: in the train of its project since then. */
  trainAt?: string
  createdAt: string
  updatedAt: string
  /** Closed by a GitLab of long ago, which did not write down when. */
  isClosedLongAgo?: boolean
}

/** SYNC-6: one commit status (`POST /projects/:id/statuses/:sha`), as GitLab's external job keeps it. */
export interface FakeGitLabCommitStatus {
  id: number
  sha: string
  ref: string
  name: string
  status: 'created' | 'pending' | 'running' | 'success' | 'failed' | 'canceled' | 'skipped'
  description: string | null
  targetUrl: string | null
  /** Who wrote it: the token's user id. */
  userId: number
}

export interface FakeGitLab {
  readonly port: number
  /** `https://gitlab.test` (or with a sub-path): what the projects' URLs start with. */
  readonly baseUrl: string
  /** PRQ-6: who signs in there, and the applications for it. */
  readonly people: FakeGitLabPeople
  /** PRQ-5: false before 19.7: `bulk_publish` then publishes every draft of the person. */
  knowsDraftIds: boolean
  /** PRQ-9: the number of an account that has none of its own, as merge requests name it. */
  idOf(username: string): number
  /** PRQ-6: the files of Git LFS, by project path. */
  readonly lfs: FakeLfs
  /** SCN-3: the vulnerability report, and the results of jobs (fake-gitlab-findings.ts). */
  readonly findings: GitLabFindings
  addToken(token: string, t: FakeGitLabToken): void
  revoke(token: string): void
  addGroup(g: { id: number; fullPath: string; parentId?: number | null }): void
  addProject(p: Partial<FakeGitLabProject> & { id: number; path: string }): FakeGitLabProject
  /** What it holds, by id; a project taken out is gone for every token. */
  readonly projects: Map<number, FakeGitLabProject>
  /** For the next project. One that was taken out never gives its number to another: its merge requests and pipelines would be there too. */
  freeProjectId(): number
  readonly groups: ReadonlyMap<number, { id: number; fullPath: string; parentId: number | null }>
  /** SCP-9: whether people may make projects in a group on the page `/projects/new` (they may, unless a test refuses it). */
  refuseCreation(groupId: number, refused: boolean): void
  /** BLD-8: the group is private, so no public project can be in it. */
  makePrivate(groupId: number): void
  /** `count` projects `<group path>/p-0001`… in a group, newest activity first by id. */
  addProjects(groupId: number, count: number, firstId: number): void
  /** `treeKeyset: false`: `/repository/tree` ignores `pagination=keyset` and answers numbered pages, as a GitLab before 17.1. */
  set(opts: {
    latencyMs?: number
    redirectTo?: string | null
    selfEndpoint?: 'ok' | 'not_found'
    failWith?: number | null
    treeKeyset?: boolean
    /** RPO-2.1: where a comparison stops listing files (3,000), and from where on it leaves the diffs out (100). */
    compareMaxFiles?: number
    compareCollapseAfter?: number
  }): void
  /** Requests answered: `METHOD path` (no query, no token). */
  readonly requests: string[]
  /**
   * RUN-19: a real bare repository for the project, with one commit of `files` on its default branch (`main` when it
   * has none); Git smart HTTP on its clone URL then clones, fetches and pushes for real.
   */
  seedRepository(projectId: number, files?: Record<string, string>): void
  /** BLD-8: the project gets a repository without a commit, as one that somebody just made. */
  emptyRepository(projectId: number): void
  /** RUN-19: the bare repository's folder of a seeded project (tests read what was pushed). */
  repositoryPath(projectId: number): string
  /** RUN-19: the project's path with its namespace (`acme/platform/api`). */
  fullPath(projectId: number): string
  /** RUN-19: a project's merge requests, newest first. */
  mergeRequests(projectId: number): FakeGitLabMergeRequest[]
  /** RUN-19: one merge request (throws when there is none). */
  mergeRequest(projectId: number, iid: number): FakeGitLabMergeRequest
  /** RUN-19: opens a merge request as a person would (not through the API). */
  openMergeRequest(projectId: number, o: { source: string; target?: string; title: string; description?: string; draft?: boolean; author?: string; sourceProjectId?: number; labels?: string[]; reviewers?: string[] }): FakeGitLabMergeRequest
  /** DBR-3.2: a new issue; its number. */
  addIssue(projectId: number, o: { title: string; description?: string; author?: string; confidential?: boolean }): number
  /** AUT-3: pipelines of branches, releases, deployments, issues with their labels and comments. */
  news(projectId: number): RepositoryNews
  /** RUN-19: the head pipeline's status (`running`, `failed`, …), or null for none. */
  setPipeline(projectId: number, iid: number, status: string | null): void
  /** PRQ-8: a new head pipeline with these jobs, whose state is theirs; its number. The merge request's earlier one stays readable. */
  runPipeline(projectId: number, iid: number, jobs: MadeUpJob[]): number
  /** PRQ-8: a job of the head pipeline is started again: it gets a new number, and the earlier try is in the list no more. */
  retryJob(projectId: number, iid: number, name: string, job: Partial<MadeUpJob>): void
  /** PRQ-8: the logs of jobs answer 403, as for a token whose role may not read them. */
  refuseLogs(refused: boolean): void
  /** PRQ-8: `/trigger_jobs` answers 404, as a GitLab before 19.2. */
  oldTriggers(old: boolean): void
  approve(projectId: number, iid: number, username: string): void
  setApprovalsRequired(projectId: number, iid: number, count: number): void
  /** RUN-19: a note on a merge request (a diff note with `position`); its id. */
  addNote(projectId: number, iid: number, note: Omit<FakeGitLabNote, 'id' | 'createdAt'> & { createdAt?: string }): number
  /** Nobody but a maintainer pushes to the branches of this name from now on. */
  protectBranch(projectId: number, rule: string): void
  /** PRQ-3: an answer to a note, in its thread; its id. */
  answerNote(projectId: number, iid: number, noteId: number, note: Omit<FakeGitLabNote, 'id' | 'createdAt'>): number
  /** PRQ-3: a person resolves or opens the thread of a note. */
  resolveNote(projectId: number, iid: number, noteId: number, by: { id: number; username: string } | null): void
  /** PRQ-3: GitLab before 16.4 knows no comments at a file. */
  refuseFileComments(refused: boolean): void
  /** RUN-19: GitLab's `detailed_merge_status` from now on; null works it out again. */
  setMergeStatus(projectId: number, iid: number, status: string | null): void
  /** #2305: its turn in the train has come (`merged`), or it is out again, with GitLab's reason; null: a person took it out. */
  leaveTrain(projectId: number, iid: number, how: { merged: true } | { because: string | null }): void
  /** RUN-19: a commit on a branch of a seeded project (someone else's push); its id. */
  commitOnBranch(projectId: number, branch: string, message: string): string
  /** RUN-19: the next `count` API calls (matching `path`, when given) answer `status` (with `Retry-After` when given). */
  failNext(count: number, status: number, o?: { retryAfter?: string; path?: RegExp }): void
  /** Takes back what `failNext` still holds. */
  clearFailures(): void
  /**
   * SYNC-6: a commit on `branch` of a seeded project that writes `files` (a null removes the file), made from the
   * branch's head, or from `from` (a branch) for a new branch; its id.
   */
  commitFiles(projectId: number, branch: string, files: Record<string, string | Uint8Array | null>, message: string, from?: string): string
  /**
   * RPO-2.2: what GitLab's webhook says of a push of `ref` (`refs/heads/…` or `refs/tags/…`) from one commit to another
   * (null: a new or a deleted ref): the newest 20 commits, oldest first, the real number in `total_commits_count`, a renamed
   * file only with its new path under `added`, and nothing of a rewritten history.
   */
  pushHook(projectId: number, ref: string, before: string | null, after: string | null): { event: 'Push Hook' | 'Tag Push Hook'; body: Record<string, unknown> }
  /** RUL-1.2: a forced push: the branch (a new one too) is at this commit, whatever it was at. */
  resetBranch(projectId: number, branch: string, sha: string): void
  /** SYNC-6: the commit statuses written through the API, oldest first. */
  statuses(projectId: number): FakeGitLabCommitStatus[]
  /** SYNC-6: a merge request's notes, oldest first (the discussions' notes in order). */
  notes(projectId: number, iid: number): FakeGitLabNote[]
  /** RUN-19: the most API calls answered at once since the last reset; `reset` starts again. */
  maxConcurrentApi(reset?: boolean): number
  /** RUN-19: every write to a seeded repository through the API (`branch <name>`, `commit <branch>`), in order. */
  readonly writes: string[]
  stop(): void
}

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) } })
const unauthorized = () => json({ message: '401 Unauthorized' }, { status: 401 })
const insufficientScope = () =>
  json(
    { error: 'insufficient_scope', error_description: 'The request requires higher privileges than provided by the access token.', scope: 'api read_api' },
    { status: 403, headers: { 'www-authenticate': 'Bearer realm="", error="insufficient_scope", error_description="The request requires higher privileges than provided by the access token.", scope="api read_api"' } },
  )
const notFound = (what = 'Project') => json({ message: `404 ${what} Not Found` }, { status: 404 })

const ACCESS_LEVELS = { guest: 10, reporter: 20, developer: 30, maintainer: 40 } as const

export interface FakeGitLabOptions {
  baseUrl: string | ((port: number) => string)
  port?: number
  /** RUN-19 (`cloud:dev --gitlab=fake`): serve HTTPS with this certificate and key (PEM files) instead of HTTP. */
  tls?: { certFile: string; keyFile: string }
  /** RUN-19: where seeded repositories live, kept by stop() and reused by the next start; a temporary folder by default. */
  gitRoot?: string
  /** The local stack's own pages on the same port (`/_dev`): an answer, or null for GitLab's. */
  front?: (req: Request) => Promise<Response | null> | Response | null
  /** After every request that may have changed something. */
  changed?: () => void
  /** The clock of the people's accesses. */
  now?: () => number
}

export function createFakeGitLab(opts: FakeGitLabOptions): FakeGitLab {
  let baseUrl = ''
  let basePath = ''
  const setBase = (url: string) => {
    baseUrl = url.replace(/\/+$/, '')
    basePath = new URL(baseUrl).pathname.replace(/\/+$/, '')
  }
  if (typeof opts.baseUrl === 'string') setBase(opts.baseUrl)
  /** Seeded projects' bare repositories, under a folder of this fake's own. */
  let gitRoot: string | null = opts.gitRoot ?? null
  const seeded = new Set<number>()
  const tokens = new Map<string, FakeGitLabToken>()
  const people = createFakeGitLabPeople(opts.now ?? Date.now)
  const lfs = createFakeLfs({ echoes: true, hrefOf: (project, oid) => `${baseUrl}/${project}.git/gitlab-lfs/objects/${oid}` })
  /** The person behind an access that they allowed, as the token that it is. */
  const personsToken = (access: string | undefined): FakeGitLabToken | undefined => {
    const grant = people.oauth.grantOf(access)
    const person = grant && people.all.get(grant.login)
    return person && !person.blocked ? { kind: 'person', targetId: person.id, scopes: grant.scopes, bot: false } : undefined
  }
  /** What a Git request comes with: a token of the project or group takes any user name, a person's access the one for OAuth. */
  const tokenFor = (cred: { user: string; token: string } | null) => cred ? tokens.get(cred.token) ?? (cred.user === 'oauth2' ? personsToken(cred.token) : undefined) : undefined
  const personOf = (t: FakeGitLabToken) => (t.kind === 'person' ? [...people.all.values()].find((p) => p.id === t.targetId) : undefined)
  /** Whether it may write to the project: what a bot may is in its scopes alone. */
  const mayWrite = (t: FakeGitLabToken, p: FakeGitLabProject) => t.kind !== 'person' || ['developer', 'maintainer'].includes(personOf(t)?.roles.get(p.id) ?? '')
  /** CTL-5: a Guest of a private project sees its issues and not its code. */
  const readsCode = (t: FakeGitLabToken, p: FakeGitLabProject) => personOf(t)?.roles.get(p.id) !== 'guest'
  const forbidden = () => json({ message: '403 Forbidden' }, { status: 403 })
  const groups = new Map<number, { id: number; fullPath: string; parentId: number | null }>()
  const projects = new Map<number, FakeGitLabProject>()
  let lastProjectId = 5000
  const requests: string[] = []
  /** RUN-19: every write to a repository (a branch or a commit), in order. */
  const writes: string[] = []
  let latencyMs = 0
  let compareMaxFiles = 3000
  let compareCollapseAfter = 100
  let redirectTo: string | null = null
  let selfEndpoint: 'ok' | 'not_found' = 'ok'
  let treeKeyset = true
  let failWith: number | null = null
  /** RUN-19: merge requests by project; the next answers to fail; API calls answered at once. */
  const mergeRequestsOf = new Map<number, FakeGitLabMergeRequest[]>()
  const failures: Array<{ count: number; status: number; retryAfter?: string; path?: RegExp }> = []
  let apiNow = 0
  let apiMax = 0
  let nextNoteId = 1
  let nextPipelineId = 100
  /** SYNC-6: commit statuses by project. */
  const statusesOf = new Map<number, FakeGitLabCommitStatus[]>()
  /** SCP-9: groups whose members may not make projects. */
  const creationRefused = new Set<number>()
  const privateGroups = new Set<number>()
  let nextStatusId = 1
  /** The user `GET /user` names for a token (the author of what it writes). */
  const tokenUser = (tok: FakeGitLabToken) => {
    const person = personOf(tok)
    if (person) return { id: person.id, username: person.login, bot: false }
    const bot = tok.bot !== false
    return { id: 1000 + tok.targetId, username: bot ? `${tok.kind}_${tok.targetId}_bot_${'0'.repeat(8)}` : 'a-person', bot }
  }

  const branchRulesOf = (p: FakeGitLabProject) => p.protectedBranches ?? (p.defaultBranch ? [p.defaultBranch] : [])
  const isProtected = (p: FakeGitLabProject, name: string) => branchRulesOf(p).some((rule) => fitsProtection(rule, name))
  const groupPath = (id: number | null) => (id === null ? 'users' : (groups.get(id)?.fullPath ?? `group-${id}`))
  const fullPathOf = (p: FakeGitLabProject) => `${groupPath(p.groupId)}/${p.path}`
  /** `:id` as GitLab takes it: the project's number or its URL-encoded path (any case). */
  const projectOf = (id: string): FakeGitLabProject | undefined => {
    if (/^\d+$/.test(id)) return projects.get(Number(id))
    let wanted: string
    try {
      wanted = decodeURIComponent(id).toLowerCase()
    } catch {
      return undefined
    }
    return [...projects.values()].find((p) => fullPathOf(p).toLowerCase() === wanted)
  }
  const projectJson = (p: FakeGitLabProject) => ({
    id: p.id,
    squash_option: p.squashOption ?? 'default_off',
    merge_trains_enabled: p.trains === true,
    ...(p.mergeRequestsTemplate !== undefined ? { merge_requests_template: p.mergeRequestsTemplate } : {}),
    merge_method: 'merge',
    name: p.path,
    path: p.path,
    path_with_namespace: fullPathOf(p),
    default_branch: p.defaultBranch,
    empty_repo: Object.keys(p.branches).length === 0,
    visibility: p.visibility,
    archived: p.archived,
    web_url: `${baseUrl}/${fullPathOf(p)}`,
    http_url_to_repo: `${baseUrl}/${fullPathOf(p)}.git`,
    last_activity_at: p.lastActivityAt,
  })
  /** The group and its subgroups, at any depth. */
  const subtree = (id: number): number[] => {
    const out = [id]
    for (let i = 0; i < out.length; i++) for (const g of groups.values()) if (g.parentId === out[i] && !out.includes(g.id)) out.push(g.id)
    return out
  }
  const findings = createGitLabFindings()
  const reached = (t: FakeGitLabToken): FakeGitLabProject[] => {
    if (t.kind === 'person') return [...projects.values()].filter((p) => personOf(t)?.roles.has(p.id))
    if (t.kind === 'project') return projects.has(t.targetId) ? [projects.get(t.targetId)!] : []
    const ids = new Set(subtree(t.targetId))
    return [...projects.values()].filter((p) => p.groupId !== null && ids.has(p.groupId)).sort((a, b) => (a.lastActivityAt < b.lastActivityAt ? 1 : a.lastActivityAt > b.lastActivityAt ? -1 : b.id - a.id))
  }
  const usable = (t: FakeGitLabToken | undefined, today: string) => !!t && !t.revoked && t.active !== false && !(t.expiresAt && t.expiresAt < today)
  /** One page of `items`, as `as` writes them: it gets those of the page alone, so that a long history costs no more than a short one. */
  const page = <T>(items: T[], url: URL, as: (items: T[]) => unknown[] = (shown) => shown): Response => {
    const per = Math.min(100, Math.max(1, Number(url.searchParams.get('per_page') ?? 20)))
    const n = Math.max(1, Number(url.searchParams.get('page') ?? 1))
    const slice = items.slice((n - 1) * per, n * per)
    const more = n * per < items.length
    return json(as(slice), { headers: { 'x-page': String(n), 'x-per-page': String(per), 'x-next-page': more ? String(n + 1) : '', 'x-total': String(items.length) } })
  }

  async function answer(req: Request): Promise<Response> {
    const api = new URL(req.url).pathname.slice(basePath.length).startsWith('/api/v4/')
    if (api) apiMax = Math.max(apiMax, ++apiNow)
    try {
      return await answerOne(req)
    } finally {
      if (api) apiNow--
    }
  }

  async function answerOne(req: Request): Promise<Response> {
    const url = new URL(req.url)
    if (latencyMs > 0) await Bun.sleep(latencyMs)
    if (failWith !== null) return json({ message: 'failing' }, { status: failWith })
    if (redirectTo) return new Response(null, { status: 302, headers: { location: redirectTo } })
    const path = url.pathname.startsWith(basePath) ? url.pathname.slice(basePath.length) : url.pathname
    // the local stack's health check (OPS-01), not a GitLab route
    if (req.method === 'GET' && url.pathname === '/healthz') return json({ ok: true, projects: projects.size })
    requests.push(`${req.method} ${path}`)
    const today = new Date().toISOString().slice(0, 10)

    if (path.startsWith('/oauth/')) return people.answer(req.method, path, url.searchParams, new URLSearchParams(req.method === 'POST' ? await req.text() : ''))
    const lfsPath = /^\/(.+?)\.git\/(?:info\/lfs\/(.+)|gitlab-lfs\/objects\/([0-9a-f]{64}))$/.exec(path)
    if (lfsPath) {
      const project = [...projects.values()].find((p) => fullPathOf(p).toLowerCase() === lfsPath[1]!.toLowerCase())
      const authorization = req.headers.get('authorization') ?? ''
      const cred = basicOf(authorization)
      const t = tokenFor(cred)
      if (!usable(t, today) || !project || !reached(t!).includes(project)) return new Response('HTTP Basic: Access denied', { status: 401, headers: { 'www-authenticate': 'Basic realm="GitLab"' } })
      const body = new Uint8Array(await req.arrayBuffer())
      const said = lfsPath[3] ? lfs.file(fullPathOf(project), req.method, lfsPath[3], body, authorization)! : lfs.about(fullPathOf(project), req.method, lfsPath[2]!, body, authorization, t!.scopes.includes('write_repository') && mayWrite(t!, project))
      return new Response(said.body as string | Uint8Array<ArrayBuffer>, { status: said.status, headers: said.headers })
    }

    // Git smart HTTP for the projects (seeded ones over their real repository: upload-pack and receive-pack too)
    const gitPath = /^\/(.+?)\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(path)
    if (gitPath) {
      const [, projectPath, rest] = gitPath as unknown as [string, string, string]
      const service = rest === 'info/refs' ? (url.searchParams.get('service') ?? '') : rest
      // GitLab's paths are case-insensitive
      const project = [...projects.values()].find((p) => fullPathOf(p).toLowerCase() === projectPath.toLowerCase())
      const cred = basicOf(req.headers.get('authorization'))
      if (!cred) return new Response('HTTP Basic: Access denied', { status: 401, headers: { 'www-authenticate': 'Basic realm="GitLab"' } })
      const t = tokenFor(cred)
      const push = service === 'git-receive-pack'
      if (t && personOf(t)?.needsSso) return new Response('Cannot find valid SSO session. Please login via your group\'s SSO at https://gitlab.test/groups/a/-/saml/sso.', { status: 403 })
      // `write_repository` reads too, and `api` does not open Git
      const scopes = t?.kind === 'person' && t.scopes.includes('write_repository') ? [...t.scopes, 'read_repository'] : (t?.scopes ?? [])
      if (!usable(t, today) || !project || !reached(t!).includes(project) || !readsCode(t!, project) || !scopes.includes(push ? 'write_repository' : 'read_repository') || (push && !mayWrite(t!, project))) {
        if (push && t?.kind === 'person' && usable(t, today) && project && reached(t).includes(project)) return new Response('You are not allowed to push code to this project.', { status: 403 })
        if (push && usable(t, today) && project && reached(t!).includes(project) && t!.scopes.includes('read_repository')) return new Response('You are not allowed to push code to this project.', { status: 403 })
        return new Response('HTTP Basic: Access denied', { status: 401, headers: { 'www-authenticate': 'Basic realm="GitLab"' } })
      }
      if (seeded.has(project.id) && gitRoot) {
        if (!push) syncMergeRequestRefs(project)
        const response = await gitHttpBackend(req, { gitRoot, pathInfo: `/${fullPathOf(project)}.git/${rest}`, remoteUser: cred.user })
        if (push && rest === 'git-receive-pack') syncBranches(project)
        return response
      }
      if (rest !== 'info/refs') return notFound('Page')
      const repo: FakeRepository = { branches: project.branches, head: project.defaultBranch, readers: new Set(), pushers: new Set() }
      return new Response(advertisement(service, repo), { headers: { 'content-type': `application/x-${service}-advertisement` } })
    }

    if (path === '/projects/new') return newProjectPage(req, url)
    if (path === '/api/graphql' && req.method === 'POST') {
      const bearer = /^Bearer (\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]
      const by = tokens.get(bearer ?? req.headers.get('private-token') ?? '') ?? personsToken(bearer)
      const failing = failures.findIndex((f) => f.path?.test(path))
      if (failing >= 0) {
        const f = failures[failing]!
        if (--f.count <= 0) failures.splice(failing, 1)
        return json({ errors: [{ message: f.status === 429 ? 'Retry later' : `${f.status} failing` }] }, { status: f.status, headers: f.retryAfter ? { 'retry-after': f.retryAfter } : {} })
      }
      if (!usable(by, today)) return json({ errors: [{ message: 'Invalid token' }] }, { status: 401 })
      // a group with SAML hides what is in it from whoever has not signed in there
      const seen = personOf(by!)?.needsSso ? [] : reached(by!).map((p) => ({ id: p.id, fullPath: fullPathOf(p), archived: p.archived, may: { downloadCode: readsCode(by!, p), pushCode: mayWrite(by!, p) } }))
      return findings.graphql(new Uint8Array(await req.arrayBuffer()), by!, seen, (id) => `${baseUrl}/${fullPathOf(projects.get(id)!)}`)
    }
    if (!path.startsWith('/api/v4/')) return notFound('Page')
    const failing = failures.findIndex((f) => !f.path || f.path.test(path))
    if (failing >= 0) {
      const f = failures[failing]!
      if (--f.count <= 0) failures.splice(failing, 1)
      return json({ message: f.status === 429 ? 'Retry later' : `${f.status} failing` }, { status: f.status, headers: f.retryAfter ? { 'retry-after': f.retryAfter } : {} })
    }
    const token = req.headers.get('private-token') ?? ''
    const t = tokens.get(token) ?? personsToken(/^Bearer (\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1])
    if (!usable(t, today)) return unauthorized()
    const tok = t!
    const api = path.slice('/api/v4'.length)
    if (api === '/personal_access_tokens/self') {
      if (selfEndpoint === 'not_found') return notFound('Not')
      return json({ id: 1, name: 'nexgile', revoked: tok.revoked === true, active: tok.active !== false, scopes: tok.scopes, user_id: 1000 + tok.targetId, expires_at: tok.expiresAt ?? null, created_at: '2026-11-01T00:00:00.000Z' })
    }
    if (!tok.scopes.includes('api') && !tok.scopes.includes('read_api')) return insufficientScope()
    if (api === '/user') {
      const u = tokenUser(tok)
      const person = personOf(tok)
      if (person) return json({ id: person.id, username: person.login, name: person.name, state: 'active', bot: false, email: person.email, commit_email: person.commitEmail ?? person.email, public_email: '' })
      return json({ id: u.id, username: u.username, name: u.bot ? 'nexgile' : 'A Person', bot: u.bot, state: 'active' })
    }
    if (api === '/groups') {
      if (tok.kind !== 'group') return page([], url)
      return page(subtree(tok.targetId).map((id) => groups.get(id)!).filter(Boolean).map((g) => ({ id: g.id, full_path: g.fullPath, path: g.fullPath.split('/').pop() })), url)
    }
    /** The group named by its number or its URL-encoded path, as GitLab takes either; null when the token does not reach it. */
    const groupOf = (part: string) => {
      const wanted = decodeURIComponent(part).toLowerCase()
      const g = [...groups.values()].find((x) => String(x.id) === wanted || x.fullPath.toLowerCase() === wanted)
      return g && tok.kind === 'group' && subtree(tok.targetId).includes(g.id) ? g : null
    }
    const groupPart = /^\/groups\/([^/]+)$/.exec(api)
    if (groupPart) {
      const g = groupOf(groupPart[1]!)
      return g ? json({ id: g.id, full_path: g.fullPath, path: g.fullPath.split('/').pop() }) : notFound('Group')
    }
    if (api === '/projects' && req.method === 'POST') return createProjectRoute(req, tok)
    if (api === '/projects') return page(reached(tok).filter((p) => !p.archived).map(projectJson), url)
    let m = /^\/projects\/([^/]+)$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      return p && reached(tok).includes(p) ? json(projectJson(p)) : notFound()
    }
    m = /^\/projects\/([^/]+)\/merge_requests(?:\/(\d+)(?:\/(approvals|approve|unapprove|discussions|merge|diffs|notes|commits|reviewers)(?:\/(\d+))?)?)?$/.exec(api)
    const talk = /^\/projects\/([^/]+)\/merge_requests\/(\d+)\/(?:(discussions)(?:\/([0-9a-f]{40})(\/notes)?)?|(versions)(?:\/(\d+))?|notes\/(\d+)\/(award_emoji))$/.exec(api)
    if (talk && !(talk[3] && !talk[4] && req.method === 'GET')) {
      const p = projectOf(talk[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      const mr = findMr(p.id, Number(talk[2]))
      if (!mr) return notFound('Not')
      if (req.method !== 'GET' && !tok.scopes.includes('api')) return insufficientScope()
      return talk[6] ? versionsRoute(req, url, p, mr, talk[7]) : talk[9] ? emojiRoute(req, mr, Number(talk[8])) : discussionRoute(req, tok, p, mr, talk[4], talk[5] !== undefined)
    }
    const train = /^\/projects\/([^/]+)\/merge_trains\/merge_requests\/(\d+)$/.exec(api)
    if (train) {
      const p = projectOf(train[1]!)
      const mr = p && reached(tok).includes(p) ? findMr(p.id, Number(train[2])) : undefined
      if (!p || !mr) return notFound()
      if (req.method !== 'GET' && !tok.scopes.includes('api')) return insufficientScope()
      return trainRoute(req, p, mr)
    }
    const review = /^\/projects\/([^/]+)\/merge_requests\/(\d+)\/(?:draft_notes(?:\/(bulk_publish|\d+)(\/publish)?)?|(approve|unapprove))$/.exec(api)
    if (review) {
      const p = projectOf(review[1]!)
      const mr = p && reached(tok).includes(p) ? findMr(p.id, Number(review[2])) : undefined
      if (!p || !mr) return notFound()
      if (req.method !== 'GET' && !tok.scopes.includes('api')) return insufficientScope()
      return review[5] ? approveRoute(req, tok, p, mr, review[5] === 'approve') : draftsRoute(req, tok, p, mr, review[3], review[4] !== undefined)
    }
    const member = /^\/projects\/([^/]+)\/members\/all\/(\d+)$/.exec(api)
    if (member) {
      const p = projectOf(member[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      const person = [...people.all.values()].find((x) => x.id === Number(member[2]))
      const role = person?.roles.get(p.id)
      return person && role ? json({ id: person.id, username: person.login, name: person.name, state: person.blocked ? 'blocked' : 'active', access_level: ACCESS_LEVELS[role], expires_at: null }) : notFound('Not found')
    }
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      if (m[4] !== undefined && m[3] !== 'notes') return notFound('Not')
      if (req.method !== 'GET' && !tok.scopes.includes('api')) return insufficientScope()
      return mergeRequestRoute(req, url, tok, p, m[2] === undefined ? null : Number(m[2]), m[3] ?? null, m[4] === undefined ? null : Number(m[4]))
    }
    m = /^\/projects\/([^/]+)\/protected_(branches|tags)$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      if (tok.kind === 'person' && personOf(tok)?.roles.get(p.id) !== 'maintainer') return forbidden()
      return page((m[2] === 'branches' ? branchRulesOf(p) : (p.protectedTags ?? [])).map((name, i) => ({ id: i + 1, name, push_access_levels: [{ access_level: 40 }], create_access_levels: [{ access_level: 40 }] })), url)
    }
    // AUT-3: what happens in a project besides its merge requests
    m = /^\/projects\/([^/]+)(\/(?:pipelines(?:\/\d+)?|releases|deployments|events|issues(?:\/\d+\/resource_label_events)?))$/.exec(api)
    if (m && req.method === 'GET') {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      const said = m[2] === '/events' ? mrsOf(p.id).flatMap((mr) => mr.discussions.flatMap((d) => d.notes.map((n, i) => ({ note: noteJson(mr, n, i > 0), title: mr.title })))) : []
      // PRQ-9: who pushed. https://docs.gitlab.com/api/events/#list-all-visible-events-for-a-project, read 2026-12-31
      if (m[2] === '/events' && url.searchParams.get('action') === 'pushed') {
        const dir = repoDir(p)
        const pushes = (seeded.has(p.id) ? listBranches(dir) : []).flatMap(({ name }) => branchMoves(dir, name).map((move) => ({ ...move, name }))).sort((a, b) => b.at.getTime() - a.at.getTime())
        return page(pushes.map(({ before, after, by, at, name }, i) => ({
          id: 90_000 - i, project_id: p.id, action_name: before === null ? 'pushed new' : 'pushed to', target_id: null, target_iid: null, target_type: null, target_title: null, created_at: at.toISOString(), imported: false, imported_from: 'none',
          ...(by === null ? { author_id: null, author_username: null } : { author_id: user(by).id, author_username: by, author: user(by) }),
          push_data: { commit_count: 1, action: before === null ? 'created' : 'pushed', ref_type: 'branch', commit_from: before, commit_to: after, ref: name, commit_title: '', ref_count: null },
        })), url)
      }
      const answer = gitlabNewsAnswer(newsOf(p.id), p.id, `${baseUrl}/${fullPathOf(p)}`, m[2]!, url.searchParams, said)
      if (answer !== undefined) return answer === null ? notFound('Not') : Array.isArray(answer) ? page(answer, url) : json(answer)
    }
    m = /^\/projects\/([^/]+)\/(?:pipelines\/(\d+)\/(jobs|trigger_jobs|bridges|test_report)|jobs\/(\d+)\/trace)$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      return m[4] === undefined ? pipelineRoute(url, p, Number(m[2]), m[3]!) : traceRoute(p, Number(m[4]))
    }
    m = /^\/projects\/([^/]+)\/jobs(?:\/(\d+)\/artifacts)?$/.exec(api)
    if (m && req.method === 'GET') {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      return m[2] === undefined ? page(findings.jobs(p.id, url), url) : findings.artifacts(p.id, Number(m[2]))
    }
    // PRQ-11: https://docs.gitlab.com/api/project_templates/: those of the repository and those of its groups, by name
    m = /^\/projects\/([^/]+)\/templates\/merge_requests(?:\/([^/]+))?$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      return templateRoute(p, m[2] === undefined ? undefined : decodeURIComponent(m[2]))
    }
    // DBR-3.2: the merge requests of a commit, and issues
    m = /^\/projects\/([^/]+)\/(?:repository\/commits\/([^/]+)\/merge_requests|issues\/(\d+))$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      if (m[3] !== undefined) {
        const made = newsOf(p.id).issues.find((i) => i.iid === Number(m![3]))
        if (made) return json({ iid: made.iid, title: made.title, description: made.text, labels: made.labels, confidential: made.confidential })
        const issue = issues.find((i) => i.projectId === p.id && i.iid === Number(m![3]))
        return issue ? json(issueJson(p, issue)) : notFound('Issue')
      }
      const sha = seeded.has(p.id) ? revParse(repoDir(p), decodeURIComponent(m[2]!)) : null
      return sha ? page(mrsOf(p.id).filter((mr) => broughtIn(p, mr, sha)).map(mrInList), url) : notFound('Commit')
    }
    // SYNC-6: commit statuses
    m = /^\/projects\/([^/]+)\/(?:statuses\/([^/]+)|repository\/commits\/([^/]+)\/statuses)$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      return m[2] !== undefined ? setStatusRoute(req, tok, p, decodeURIComponent(m[2])) : listStatusesRoute(req, url, p, decodeURIComponent(m[3]!))
    }
    m = /^\/groups\/([^/]+)\/projects$/.exec(api)
    if (m) {
      const g = groupOf(m[1]!)
      if (!g) return notFound('Group')
      const ids = new Set(url.searchParams.get('include_subgroups') === 'true' ? subtree(g.id) : [g.id])
      const list = reached(tok).filter((p) => p.groupId !== null && ids.has(p.groupId) && (url.searchParams.get('archived') !== 'false' || !p.archived))
      return page(list.map(projectJson), url)
    }
    m = /^\/projects\/([^/]+)\/repository\/branches$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      const search = url.searchParams.get('search') ?? ''
      if (req.method === 'POST') return createBranchRoute(req, tok, p)
      const names = Object.keys(p.branches).sort().filter((n) => (search.startsWith('^') ? n.startsWith(search.slice(1)) : n.includes(search)))
      return page(names.map((n) => ({ name: n, commit: { id: p.branches[n] }, protected: isProtected(p, n), default: n === p.defaultBranch })), url)
    }
    m = /^\/projects\/([^/]+)\/repository\/(branches\/.+|tags\/.+|tree|compare|merge_base|files\/.+|commits(?:\/[^/]+(?:\/signature)?)?|blobs\/[^/]+\/raw)$/.exec(api)
    if (m) {
      const p = projectOf(m[1]!)
      if (!p || !reached(tok).includes(p)) return notFound()
      return repositoryRoute(req, url, tok, p, m[2]!)
    }
    return notFound('Not')
  }

  /** SCP-9: GitLab's page to make a project, as far as a person from Nexgile uses it. */
  async function newProjectPage(req: Request, url: URL): Promise<Response> {
    const form = new URLSearchParams(req.method === 'POST' ? await req.text() : '')
    const group = groups.get(Number(form.get('namespace_id') ?? url.searchParams.get('namespace_id') ?? NaN))
    const name = (form.get('name') ?? '').trim()
    const template = (form.get('template') ?? '').trim()
    const html = (status: number, message: string) =>
      new Response(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>New project (fake GitLab)</title></head><body><main><h1>Create from template (fake GitLab)</h1>${message ? `<p role="alert">${Bun.escapeHTML(message)}</p>` : ''}
<form method="post" action="${Bun.escapeHTML(basePath)}/projects/new"><p><label>Group <select name="namespace_id">${[...groups.values()].map((g) => `<option value="${g.id}"${g === group ? ' selected' : ''}>${Bun.escapeHTML(g.fullPath)}</option>`).join('')}</select></label></p>
<p><label>Project name <input name="name" value="${Bun.escapeHTML(name)}"></label></p><p><label>Template <input name="template" value="${Bun.escapeHTML(template)}"></label></p><p><button>Create project</button></p></form></main></body></html>`,
        { status, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'" } },
      )
    if (req.method !== 'POST') return html(200, '')
    if (!group) return html(422, 'Namespace is not valid')
    if (creationRefused.has(group.id)) return html(422, "You're not allowed to create projects in this namespace.")
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name)) return html(422, "Project URL can contain only letters, digits, '_', '-' and '.'.")
    if (projectOf(encodeURIComponent(`${group.fullPath}/${name}`))) return html(422, 'Project URL has already been taken')
    const from = template ? projectOf(encodeURIComponent(template)) : undefined
    if (template && !from) return html(422, 'Template not found')
    const id = fake.freeProjectId()
    fake.addProject({ id, path: name, groupId: group.id, defaultBranch: 'main' })
    const files: Record<string, string> = {}
    if (from && seeded.has(from.id)) for (const file of git(['ls-tree', '-r', '--name-only', from.defaultBranch ?? 'main'], { cwd: repoDir(from) }).stdout.split('\n').filter(Boolean)) files[file] = git(['show', `${from.defaultBranch ?? 'main'}:${file}`], { cwd: repoDir(from) }).stdout
    fake.seedRepository(id, Object.keys(files).length ? files : undefined)
    return html(201, `Created ${group.fullPath}/${name}.`)
  }

  // ─── RUN-19: the repository API of a seeded project (SPC-13's export) ─────

  /** git with bytes in and out (blobs may be binary). */
  const gitBytes = (dir: string, args: string[], o: { input?: Uint8Array; env?: Record<string, string> } = {}) => {
    const r = spawnSync('git', args, { cwd: dir, env: o.env ?? gitEnv(), input: o.input, maxBuffer: 256 * 1024 * 1024 })
    if (r.error) throw r.error
    return { code: r.status ?? 1, stdout: r.stdout as Buffer, stderr: String(r.stderr ?? '') }
  }
  /** `ref` (a branch, a full sha or a short one) as a commit of the seeded project, or null. */
  const commitOf = (p: FakeGitLabProject, ref: string): string | null => {
    if (!seeded.has(p.id) || !ref || ref.startsWith('-')) return null
    return revParse(repoDir(p), /^[0-9a-f]{7,64}$/.test(ref) ? ref : `refs/heads/${ref}`) ?? revParse(repoDir(p), ref)
  }
  const COMMIT_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B'
  const commitJson = (p: FakeGitLabProject, sha: string) => commitOfFields(p, git(['show', '-s', `--format=${COMMIT_FORMAT}`, sha], { cwd: repoDir(p) }).stdout)
  /** Several commits with one call of Git: a process for each takes seconds a page. */
  const commitsJson = (p: FakeGitLabProject, shas: string[]) =>
    shas.length === 0 ? [] : git(['log', '--no-walk=unsorted', `--format=%x01${COMMIT_FORMAT}`, ...shas], { cwd: repoDir(p) }).stdout.split('\x01').slice(1).map((text) => commitOfFields(p, text))
  const commitOfFields = (p: FakeGitLabProject, text: string) => {
    const [id, parents, an, ae, ad, cn, ce, cd, ...rest] = text.split('\0')
    const message = rest.join('\0').replace(/\n+$/, '\n')
    return {
      id,
      short_id: id!.slice(0, 8),
      title: message.split('\n')[0] ?? '',
      message,
      parent_ids: parents ? parents.split(' ').filter(Boolean) : [],
      author_name: an,
      author_email: ae,
      authored_date: ad,
      committer_name: cn,
      committer_email: ce,
      committed_date: cd,
      created_at: cd,
      web_url: `${baseUrl}/${fullPathOf(p)}/-/commit/${id}`,
    }
  }
  const branchJson = (p: FakeGitLabProject, name: string, sha: string) => ({
    name,
    merged: false,
    protected: isProtected(p, name),
    default: name === p.defaultBranch,
    developers_can_push: false,
    developers_can_merge: false,
    can_push: !isProtected(p, name),
    web_url: `${baseUrl}/${fullPathOf(p)}/-/tree/${encodeURIComponent(name)}`,
    commit: seeded.has(p.id) ? commitJson(p, sha) : { id: sha, short_id: sha.slice(0, 8) },
  })
  /** Every entry under `path` at `sha` (GitLab's `recursive=true` lists folders too), or null when `path` is not a folder. */
  const treeEntries = (p: FakeGitLabProject, sha: string, path: string, recursive: boolean) => {
    const dir = repoDir(p)
    const clean = path.replace(/^\/+|\/+$/g, '')
    if (clean) {
      const kind = git(['cat-file', '-t', `${sha}:${clean}`], { cwd: dir })
      if (kind.code !== 0 || kind.stdout.trim() !== 'tree') return null
    }
    const out = git(['ls-tree', '-z', ...(recursive ? ['-r', '-t'] : []), clean ? `${sha}:${clean}` : sha], { cwd: dir })
    if (out.code !== 0) return null
    return out.stdout
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        const [meta, name] = line.split('\t') as [string, string]
        const [mode, type, id] = meta.split(' ') as [string, string, string]
        const full = clean ? `${clean}/${name}` : name
        return { id, name: full.split('/').pop()!, type, path: full, mode }
      })
  }

  /** `GET /repository/compare`: the commits and the files that differ, from the merge base or (`straight`) from `from` itself. */
  function compareRoute(p: FakeGitLabProject, url: URL): Response {
    const dir = repoDir(p)
    const from = commitOf(p, url.searchParams.get('from') ?? '')
    const to = commitOf(p, url.searchParams.get('to') ?? '')
    if (!from || !to) return notFound('Ref')
    const web = `${baseUrl}/${fullPathOf(p)}/-/compare/${from}...${to}`
    const commits = git(['rev-list', '--reverse', `${from}..${to}`], { cwd: dir }).stdout.split('\n').filter(Boolean)
    const straight = url.searchParams.get('straight') === 'true'
    const base = straight ? from : git(['merge-base', from, to], { cwd: dir }).stdout.trim()
    if (!base) return notFound('Ref')
    // one pass for the modes and names, one for the texts: Git lists the files of both in the same order
    const names = git(['diff', '-M', '--raw', '-z', '--no-abbrev', base, to], { cwd: dir }).stdout.split('\0').filter(Boolean)
    const texts = git(['diff', '-M', base, to], { cwd: dir }).stdout.split(/^diff --git .*\n/m).slice(1)
    const diffs: Array<Record<string, unknown>> = []
    for (let i = 0; i < names.length; ) {
      const [oldMode, newMode, , , status] = names[i++]!.slice(1).split(' ') as [string, string, string, string, string]
      const renamed = status.startsWith('R')
      const oldPath = names[i++]!
      const newPath = renamed ? names[i++]! : oldPath
      const text = texts[diffs.length] ?? ''
      const collapsed = diffs.length >= compareCollapseAfter
      const hunks = text.indexOf('@@')
      diffs.push({
        diff: collapsed || hunks < 0 ? '' : text.slice(hunks),
        collapsed,
        too_large: false,
        old_path: oldPath,
        new_path: newPath,
        a_mode: status === 'A' ? '0' : oldMode,
        b_mode: status === 'D' ? '0' : newMode,
        new_file: status === 'A',
        renamed_file: renamed,
        deleted_file: status === 'D',
        generated_file: false,
      })
    }
    return json({
      commit: commits.length > 0 ? commitJson(p, commits[commits.length - 1]!) : null,
      commits: commitsJson(p, commits),
      diffs: diffs.slice(0, compareMaxFiles),
      compare_timeout: diffs.length > compareMaxFiles,
      compare_same_ref: from === to,
      web_url: web,
    })
  }

  /** `POST /projects` (https://docs.gitlab.com/api/projects/#create-a-project): an empty one, for a token whose role may make projects in the group. */
  async function createProjectRoute(req: Request, tok: FakeGitLabToken): Promise<Response> {
    if (!tok.scopes.includes('api')) return insufficientScope()
    const b = await readBody(req)
    const [name, path] = [b.name ?? b.path, b.path ?? b.name]
    if (typeof name !== 'string' || typeof path !== 'string' || !path) return json({ error: 'name, path are missing, at least one parameter must be provided' }, { status: 400 })
    const group = groups.get(Number(b.namespace_id))
    if (!group || tok.kind !== 'group' || !subtree(tok.targetId).includes(group.id) || creationRefused.has(group.id)) return json({ message: { namespace: ['is not valid'] } }, { status: 400 })
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(path) || /\.(?:git|atom)$/i.test(path) || /[._-]$/.test(path)) {
      return json({ message: { path: ["can only include non-accented letters, digits, '_', '-' and '.'. It must not start with '-', '_', or '.', nor end with '-', '_', '.', '.git', or '.atom'."] } }, { status: 400 })
    }
    const visibility = b.visibility ?? 'private'
    if (visibility === 'public' && privateGroups.has(group.id)) return json({ message: { visibility_level: ['public is not allowed in a private group.'] } }, { status: 400 })
    if ([...projects.values()].some((p) => p.groupId === group.id && p.path.toLowerCase() === path.toLowerCase())) return json({ message: { name: ['has already been taken'], path: ['has already been taken'] } }, { status: 400 })
    const project = fake.addProject({ id: fake.freeProjectId(), path, groupId: group.id, defaultBranch: null, visibility: visibility as FakeGitLabProject['visibility'], branches: {}, lastActivityAt: new Date().toISOString() })
    fake.emptyRepository(project.id)
    writes.push(`project ${path}`)
    return json(projectJson(project), { status: 201 })
  }

  async function createBranchRoute(req: Request, tok: FakeGitLabToken, p: FakeGitLabProject): Promise<Response> {
    if (!tok.scopes.includes('api')) return insufficientScope()
    const b = await readBody(req)
    const name = typeof b.branch === 'string' ? b.branch : ''
    const ref = typeof b.ref === 'string' ? b.ref : ''
    if (!name || !ref) return json({ error: 'branch is missing, ref is missing' }, { status: 400 })
    if (!seeded.has(p.id)) return json({ message: 'Invalid reference name' }, { status: 400 })
    if (git(['check-ref-format', `refs/heads/${name}`], { cwd: repoDir(p) }).code !== 0) return json({ message: 'Branch name is invalid' }, { status: 400 })
    if (branchHead(p, name)) return json({ message: 'Branch already exists' }, { status: 400 })
    const sha = commitOf(p, ref)
    if (!sha) return json({ message: 'Invalid reference name' }, { status: 400 })
    if (git(['update-ref', `refs/heads/${name}`, sha, ''], { cwd: repoDir(p) }).code !== 0) return json({ message: 'Branch already exists' }, { status: 400 })
    syncBranches(p)
    writes.push(`branch ${name}`)
    return json(branchJson(p, name, sha), { status: 201 })
  }

  async function repositoryRoute(req: Request, url: URL, tok: FakeGitLabToken, p: FakeGitLabProject, rest: string): Promise<Response> {
    if (rest.startsWith('branches/')) {
      if (req.method !== 'GET' && req.method !== 'DELETE') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      let name: string
      try {
        name = decodeURIComponent(rest.slice('branches/'.length))
      } catch {
        return notFound('Branch')
      }
      const sha = branchHead(p, name)
      if (req.method === 'DELETE') {
        if (!tok.scopes.includes('api')) return insufficientScope()
        if (!sha) return notFound('Branch')
        if (name === p.defaultBranch) return json({ message: 'Cannot remove HEAD branch' }, { status: 400 })
        git(['update-ref', '-d', `refs/heads/${name}`], { cwd: repoDir(p) })
        syncBranches(p)
        writes.push(`branch ${name} deleted`)
        return new Response(null, { status: 204 })
      }
      return sha ? json(branchJson(p, name, sha)) : notFound('Branch')
    }
    if (!seeded.has(p.id)) return notFound('Tree')
    const dir = repoDir(p)
    if (rest.startsWith('tags/')) {
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      let name: string
      try {
        name = decodeURIComponent(rest.slice('tags/'.length))
      } catch {
        return notFound('Tag')
      }
      const sha = revParse(dir, `refs/tags/${name}`)
      // `target` is the tag's own object, which an annotated tag has
      return sha ? json({ name, target: git(['rev-parse', `refs/tags/${name}`], { cwd: dir }).stdout.trim(), message: '', commit: commitJson(p, sha), release: null, protected: false }) : notFound('Tag')
    }
    if (rest === 'tree') {
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      const sha = commitOf(p, url.searchParams.get('ref') ?? p.defaultBranch ?? 'main')
      if (!sha) return notFound('Tree')
      const entries = treeEntries(p, sha, url.searchParams.get('path') ?? '', url.searchParams.get('recursive') === 'true')
      if (!entries) return notFound('Tree')
      if (url.searchParams.get('pagination') !== 'keyset' || !treeKeyset) return page(entries, url)
      // keyset: the next page starts after the entry the token names (opaque to the caller)
      const per = Math.min(100, Math.max(1, Number(url.searchParams.get('per_page') ?? 20)))
      const token = url.searchParams.get('page_token')
      const from = token ? entries.findIndex((e) => e.id + e.path === Buffer.from(token, 'base64url').toString('utf8')) + 1 : 0
      if (token && from === 0) return json({ message: '400 Bad request - page_token is invalid' }, { status: 400 })
      const slice = entries.slice(from, from + per)
      const headers: Record<string, string> = {}
      if (from + per < entries.length) {
        const next = new URL(`${baseUrl}/api/v4/projects/${p.id}/repository/tree`)
        for (const [k, v] of url.searchParams) if (k !== 'page_token') next.searchParams.set(k, v)
        const last = slice[slice.length - 1]!
        next.searchParams.set('page_token', Buffer.from(last.id + last.path, 'utf8').toString('base64url'))
        headers.link = `<${next.href}>; rel="next"`
      }
      return json(slice, { headers })
    }
    const blob = /^blobs\/([^/]+)\/raw$/.exec(rest)
    if (blob) {
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      const sha = blob[1]!
      if (!/^[0-9a-f]{40}$/.test(sha) || git(['cat-file', '-t', sha], { cwd: dir }).stdout.trim() !== 'blob') return notFound('Blob')
      return new Response(new Uint8Array(gitBytes(dir, ['cat-file', 'blob', sha]).stdout), { headers: { 'content-type': 'text/plain; charset=utf-8' } })
    }
    if (rest === 'compare') return req.method === 'GET' ? compareRoute(p, url) : json({ message: '405 Method Not Allowed' }, { status: 405 })
    if (rest === 'merge_base') {
      const refs = url.searchParams.getAll('refs[]')
      const shas = refs.map((ref) => commitOf(p, ref))
      const missing = shas.indexOf(null)
      if (refs.length < 2) return json({ error: 'refs is missing' }, { status: 400 })
      if (missing >= 0) return json({ message: `Could not find ref: ${refs[missing]}` }, { status: 400 })
      const base = git(['merge-base', ...(shas as string[])], { cwd: dir })
      return base.code === 0 ? json(commitJson(p, base.stdout.trim())) : notFound('Merge Base')
    }
    if (rest.startsWith('files/')) {
      if (req.method !== 'HEAD' && req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      const ref = url.searchParams.get('ref') ?? ''
      const sha = commitOf(p, ref)
      const path = decodeURIComponent(rest.slice('files/'.length))
      const spec = `${sha}:${path}`
      if (req.method === 'GET') {
        if (!ref) return json({ error: 'ref is missing, ref is empty' }, { status: 400 })
        if (!sha) return notFound('Commit')
        const blob = git(['rev-parse', '--verify', '--quiet', spec], { cwd: dir }).stdout.trim()
        if (!blob || git(['cat-file', '-t', blob], { cwd: dir }).stdout.trim() !== 'blob') return notFound('File')
        const bytes = gitBytes(dir, ['cat-file', 'blob', blob]).stdout
        return json({ file_name: path.split('/').at(-1), file_path: path, size: bytes.byteLength, encoding: 'base64', content: bytes.toString('base64'), ref, blob_id: blob, commit_id: sha })
      }
      if (!sha || git(['cat-file', '-t', spec], { cwd: dir }).stdout.trim() !== 'blob') return new Response(null, { status: 404 })
      const size = git(['cat-file', '-s', spec], { cwd: dir }).stdout.trim()
      return new Response(null, { headers: { 'x-gitlab-blob-id': git(['rev-parse', spec], { cwd: dir }).stdout.trim(), 'x-gitlab-size': size, 'x-gitlab-commit-id': sha } })
    }
    if (rest === 'commits' && req.method === 'GET') {
      const sha = commitOf(p, url.searchParams.get('ref_name') ?? p.defaultBranch ?? 'main')
      if (!sha) return notFound('Commit')
      const path = url.searchParams.get('path')
      const shas = git(['log', '--format=%H', sha, ...(path ? ['--', path] : [])], { cwd: dir }).stdout.split('\n').filter(Boolean)
      return page(shas, url, (shown) => commitsJson(p, shown))
    }
    const signed = /^commits\/([^/]+)\/signature$/.exec(rest)
    if (signed) {
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      const sha = commitOf(p, decodeURIComponent(signed[1]!))
      if (!sha) return notFound('Commit')
      const of = gitLabSignature(people.all.values(), gitBytes(dir, ['cat-file', 'commit', sha]).stdout)
      return of ? json({ signature_type: 'SSH', verification_status: of.status, key: of.key ? { id: 11, title: 'Key', key: of.key, usage_type: 'signing' } : null, commit_source: 'gitaly' }) : json({ message: '404 GPG Signature Not Found' }, { status: 404 })
    }
    const one = /^commits\/([^/]+)$/.exec(rest)
    if (one) {
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      let ref: string
      try {
        ref = decodeURIComponent(one[1]!)
      } catch {
        return notFound('Commit')
      }
      const sha = commitOf(p, ref)
      return sha ? json(commitJson(p, sha)) : notFound('Commit')
    }
    // POST /repository/commits: one commit of every action onto `branch` (a new branch from `start_sha` or `start_branch`)
    if (req.method !== 'POST') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    if (!tok.scopes.includes('api')) return insufficientScope()
    const b = await readBody(req)
    const branch = typeof b.branch === 'string' ? b.branch : ''
    const message = typeof b.commit_message === 'string' ? b.commit_message : ''
    const actions = Array.isArray(b.actions) ? (b.actions as Array<Record<string, unknown>>) : null
    if (!branch || !message || !actions) return json({ error: 'branch is missing, commit_message is missing, actions is missing' }, { status: 400 })
    if (b.start_sha !== undefined && b.start_branch !== undefined) return json({ error: 'start_branch, start_sha are mutually exclusive' }, { status: 400 })
    if (b.start_sha !== undefined && (typeof b.start_sha !== 'string' || !/^[0-9a-f]{40}$/.test(b.start_sha))) return json({ error: 'start_sha is invalid' }, { status: 400 })
    if (git(['check-ref-format', `refs/heads/${branch}`], { cwd: dir }).code !== 0) return json({ message: 'Branch name is invalid' }, { status: 400 })
    const current = branchHead(p, branch)
    const start = typeof b.start_sha === 'string' ? b.start_sha : typeof b.start_branch === 'string' ? b.start_branch : null
    // GitLab's commits service: a new branch only; an existing one is not overwritten without `force`
    if (start !== null && current && !asBool(b.force)) return json({ message: `A branch called '${branch}' already exists. Switch to that branch in order to make changes` }, { status: 400 })
    const parent = start !== null ? commitOf(p, start) : current
    // an empty repository takes a commit on any branch, which is the default one then
    const isFirst = !parent && start === null && Object.keys(p.branches).length === 0
    if (!parent && !isFirst) return json({ message: start !== null ? 'Cannot find the start commit' : 'You can only create or edit files when you are on a branch' }, { status: 400 })
    const work = mkdtempSync(join(tmpdir(), 'fake-gitlab-index-'))
    const env = gitEnv({ GIT_INDEX_FILE: join(work, 'index'), GIT_AUTHOR_NAME: 'nexgile', GIT_AUTHOR_EMAIL: 'bot@gitlab.test', GIT_COMMITTER_NAME: 'nexgile', GIT_COMMITTER_EMAIL: 'bot@gitlab.test' })
    try {
      if (gitBytes(dir, ['read-tree', parent ?? '--empty'], { env }).code !== 0) return json({ message: 'Could not read the start commit' }, { status: 500 })
      for (const a of actions) {
        const filePath = typeof a.file_path === 'string' ? a.file_path : ''
        if (!filePath || filePath.startsWith('/') || filePath.split('/').some((s) => s === '' || s === '.' || s === '..')) return json({ message: 'Your changes could not be committed, because the file path is invalid' }, { status: 400 })
        if (a.action !== 'create' && a.action !== 'update' && a.action !== 'delete') return json({ error: 'actions[action] does not have a valid value' }, { status: 400 })
        const exists = parent !== null && git(['cat-file', '-t', `${parent}:${filePath}`], { cwd: dir }).stdout.trim() === 'blob'
        if (a.action === 'create' && exists) return json({ message: 'A file with this name already exists' }, { status: 400 })
        if (a.action !== 'create' && !exists) return json({ message: "A file with this name doesn't exist" }, { status: 400 })
        if (a.action === 'delete') {
          // mode 0 takes the path out of the index (a bare repository has no work tree for `--force-remove`)
          if (gitBytes(dir, ['update-index', '--index-info'], { env, input: Buffer.from(`0 ${'0'.repeat(40)}\t${filePath}\n`) }).code !== 0) return json({ message: 'Your changes could not be committed' }, { status: 400 })
          continue
        }
        const content = typeof a.content === 'string' ? a.content : ''
        const bytes = a.encoding === 'base64' ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf8')
        const blobSha = gitBytes(dir, ['hash-object', '-w', '--stdin'], { input: bytes }).stdout.toString('utf8').trim()
        if (gitBytes(dir, ['update-index', '--add', '--cacheinfo', `100644,${blobSha},${filePath}`], { env }).code !== 0) return json({ message: 'Your changes could not be committed' }, { status: 400 })
      }
      const tree = gitBytes(dir, ['write-tree'], { env }).stdout.toString('utf8').trim()
      const made = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', '-'], { cwd: dir, env, input: message })
      if (made.code !== 0) return json({ message: 'Your changes could not be committed' }, { status: 500 })
      const sha = made.stdout.trim()
      // the branch moves from what it was when the commit started (a new one from nothing), or the commit is refused
      if (git(['update-ref', `refs/heads/${branch}`, sha, current ?? ''], { cwd: dir, env: gitEnv(movedBy(tokenUser(tok).username)) }).code !== 0) return json({ message: 'Could not update the branch: it changed meanwhile' }, { status: 400 })
      if (isFirst) p.defaultBranch = branch
      syncBranches(p)
      writes.push(`commit ${branch}`)
      return json(commitJson(p, sha), { status: 201 })
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }

  // ─── RUN-19: merge requests ───────────────────────────────────────────────

  const issues: FakeGitLabIssue[] = []
  const newsByProject = new Map<number, RepositoryNews>()
  const newsOf = (projectId: number): RepositoryNews => newsByProject.get(projectId) ?? newsByProject.set(projectId, new RepositoryNews(opts.now ?? Date.now, 600_000 + newsByProject.size * 10_000)).get(projectId)!
  const issueJson = (p: FakeGitLabProject, i: FakeGitLabIssue) => ({
    id: 5000 + i.iid, iid: i.iid, project_id: p.id, title: i.title, description: i.description, state: 'opened', confidential: i.confidential, author: user(i.author),
    web_url: `${baseUrl}/${fullPathOf(p)}/-/issues/${i.iid}`,
  })
  const mrsOf = (projectId: number) => {
    let list = mergeRequestsOf.get(projectId)
    if (!list) mergeRequestsOf.set(projectId, (list = []))
    return list
  }
  const findMr = (projectId: number, iid: number) => mrsOf(projectId).find((mr) => mr.iid === iid)
  const mrOrThrow = (projectId: number, iid: number) => {
    const mr = findMr(projectId, iid)
    if (!mr) throw new Error(`fake GitLab: project ${projectId} has no merge request !${iid}`)
    return mr
  }
  const branchHead = (p: FakeGitLabProject, branch: string): string | null =>
    seeded.has(p.id) ? revParse(repoDir(p), `refs/heads/${branch}`) : (p.branches[branch] ?? null)
  const headOf = (mr: FakeGitLabMergeRequest): string => {
    if (mr.state === 'merged') return mr.sha
    return branchHead(projects.get(mr.projectId)!, mr.sourceBranch) ?? mr.sha
  }
  /** DBR-3.2: whether a commit came in with the merge request: on its branch, and not on the target before it. */
  const broughtIn = (p: FakeGitLabProject, mr: FakeGitLabMergeRequest, sha: string): boolean => {
    if (mr.mergeCommitSha === sha) return true
    const before = mr.mergeCommitSha ? revParse(repoDir(p), `${mr.mergeCommitSha}^1`) : branchHead(p, mr.targetBranch)
    return isAncestor(repoDir(p), sha, headOf(mr)) && !(before && isAncestor(repoDir(p), sha, before))
  }
  /** Whether the source branch conflicts with the target (a seeded project's real merge). */
  const conflicts = (mr: FakeGitLabMergeRequest): boolean => {
    const p = projects.get(mr.projectId)!
    if (!seeded.has(p.id) || mr.state !== 'opened') return false
    const base = branchHead(p, mr.targetBranch)
    const head = branchHead(p, mr.sourceBranch)
    if (!base || !head) return false
    return git(['merge-tree', '--write-tree', '--no-messages', base, head], { cwd: repoDir(p) }).code === 1
  }
  const mergeStatusOf = (mr: FakeGitLabMergeRequest): string =>
    mr.mergeStatus ??
    (mr.state !== 'opened' ? 'not_open' : mr.draft ? 'draft_status' : conflicts(mr) ? 'conflict' : mr.approvedBy.length < mr.approvalsRequired ? 'not_approved' : 'mergeable')
  /** Whoever acts with a token has the number that `/user` answers. */
  const userNamed = (username: string) => {
    const own = [...tokens.values()].map(tokenUser).find((u) => u.username === username)
    return own ? { id: own.id, username, name: username, state: 'active' } : user(username)
  }
  /** Somebody as GitLab names them beside other things: that they are a bot is told at `/user` and `/users/:id` alone (`UserBasic` of its description). */
  const user = (username: string) => {
    const known = people.all.get(username)
    return { id: known?.id ?? 2000 + [...username].reduce((n, c) => n + c.charCodeAt(0), 0), username, name: known?.name ?? username, state: 'active' }
  }
  /** One of a list, which says nothing of its pipeline or the commits of its diff (`MergeRequestBasic` of GitLab's description). */
  const mrInList = (mr: FakeGitLabMergeRequest) => {
    const { head_pipeline: _, diff_refs: __, ...basic } = mrJson(mr)
    return basic
  }
  const mrJson = (mr: FakeGitLabMergeRequest) => {
    const p = projects.get(mr.projectId)!
    const head = headOf(mr)
    const base = branchHead(p, mr.targetBranch) ?? head
    const status = mergeStatusOf(mr)
    const web = `${baseUrl}/${fullPathOf(p)}`
    return {
      id: mr.projectId * 1000 + mr.iid,
      iid: mr.iid,
      project_id: mr.projectId,
      source_project_id: mr.sourceProjectId ?? mr.projectId,
      target_project_id: mr.projectId,
      title: mr.title,
      description: mr.description,
      state: mr.state,
      draft: mr.draft,
      work_in_progress: mr.draft,
      reviewers: [...mr.reviewers.keys()].map((name) => user(name)),
      source_branch: mr.sourceBranch,
      target_branch: mr.targetBranch,
      labels: mr.labels,
      author: user(mr.author),
      sha: head,
      merge_commit_sha: mr.mergeCommitSha,
      squash_commit_sha: null,
      squash: mr.squash ?? false,
      web_url: `${web}/-/merge_requests/${mr.iid}`,
      references: { short: `!${mr.iid}`, relative: `!${mr.iid}`, full: `${fullPathOf(p)}!${mr.iid}` },
      head_pipeline: mr.pipeline
        ? { id: mr.pipeline.id, iid: mr.pipeline.id, project_id: mr.projectId, sha: mr.pipeline.sha, ref: mr.sourceBranch, status: mr.pipeline.status, source: 'push', updated_at: mr.pipeline.updatedAt, web_url: `${web}/-/pipelines/${mr.pipeline.id}` }
        : null,
      detailed_merge_status: status,
      merge_status: status === 'mergeable' ? 'can_be_merged' : status === 'conflict' ? 'cannot_be_merged' : 'checking',
      has_conflicts: status === 'conflict',
      blocking_discussions_resolved: true,
      merge_when_pipeline_succeeds: false,
      diff_refs: { base_sha: base, head_sha: head, start_sha: base },
      created_at: mr.createdAt,
      updated_at: mr.updatedAt,
      merged_at: mr.state === 'merged' ? mr.updatedAt : null,
      closed_at: mr.state === 'closed' && !mr.isClosedLongAgo ? mr.updatedAt : null,
    }
  }
  /** The merge request's head and base, read once per answer: each read of a seeded project is a `git` process. */
  const shasOf = (mr: FakeGitLabMergeRequest): { head: string; base: string } => {
    const head = headOf(mr)
    return { head, base: branchHead(projects.get(mr.projectId)!, mr.targetBranch) ?? head }
  }
  /** PRQ-5: a position moves along with its line, and keeps the commit that it was written at when the line is gone. */
  const positionNow = (mr: FakeGitLabMergeRequest, position: NonNullable<FakeGitLabNote['position']>, head: string, base: string): object => {
    const p = projects.get(mr.projectId)!
    const { line, side = 'new', commit = head, path } = position
    const spot = { startLine: null, text: null, ...position, side, commit }
    const now = seeded.has(p.id) ? movedTo(new FakeGitRepository(repoDir(p)), spot, head) : spot
    const at = now.line === null ? spot : now
    const lines = (n: number | null) => ({ old_line: side === 'old' ? n : null, new_line: side === 'old' ? null : n })
    return {
      position_type: line === null ? 'file' : 'text', base_sha: base, start_sha: base, head_sha: at.commit, old_path: path, new_path: path, ...lines(at.line),
      ...(at.startLine === null ? {} : { line_range: { start: { type: side, ...lines(at.startLine) }, end: { type: side, ...lines(at.line) } } }),
    }
  }
  const noteJson = (mr: FakeGitLabMergeRequest, n: FakeGitLabNote, reply: boolean, { head, base } = shasOf(mr)) => {
    return {
      id: n.id,
      type: n.position ? 'DiffNote' : reply ? 'DiscussionNote' : null,
      body: n.body,
      author: n.authorId !== undefined ? { ...user(n.author), id: n.authorId } : user(n.author),
      created_at: n.createdAt,
      updated_at: n.createdAt,
      system: n.system === true,
      internal: n.internal === true,
      noteable_type: 'MergeRequest',
      noteable_iid: mr.iid,
      resolvable: n.system !== true,
      resolved: n.resolved === true,
      ...(n.resolvedBy ? { resolved_by: { ...user(n.resolvedBy.username), id: n.resolvedBy.id }, resolved_at: n.createdAt } : { resolved_by: null, resolved_at: null }),
      ...(n.position
        ? { position: positionNow(mr, n.position, head, base) }
        : {}),
    }
  }
  /** An answer beside a line stands at the line of its thread (`DiffDiscussion#reply_attributes` of GitLab). */
  const answering = (talk: FakeGitLabMergeRequest['discussions'][number], n: FakeGitLabNote): void => {
    const { position } = talk.notes[0] ?? {}
    talk.notes.push(position && !n.position ? { ...n, position } : n)
  }
  const touch = (mr: FakeGitLabMergeRequest) => {
    mr.updatedAt = new Date().toISOString()
  }
  const open = (p: FakeGitLabProject, o: { source: string; target: string; title: string; description: string; draft: boolean; author: string }) => {
    const list = mrsOf(p.id)
    const at = new Date().toISOString()
    const mr: FakeGitLabMergeRequest = {
      iid: list.reduce((n, x) => Math.max(n, x.iid), 0) + 1,
      projectId: p.id,
      title: o.title,
      description: o.description,
      sourceBranch: o.source,
      targetBranch: o.target,
      state: 'opened',
      draft: o.draft,
      labels: [],
      author: o.author,
      sha: branchHead(p, o.source) ?? 'e'.repeat(40),
      pipeline: null,
      mergeStatus: null,
      approvalsRequired: 0, drafts: [], messages: 0, mayNotApprove: new Set(),
      approvedBy: [],
      reviewers: new Map(),
      tooLarge: new Set(),
      discussions: [],
      versions: [],
      mergeCommitSha: null,
      squash: null,
      createdAt: at,
      updatedAt: at,
    }
    list.push(mr)
    return mr
  }
  /** A seeded project's target branch gets the merge (a merge commit, or one squashed commit); null when it conflicts. */
  const mergeInRepository = (p: FakeGitLabProject, mr: FakeGitLabMergeRequest, head: string, squash: boolean): string | null => {
    const dir = repoDir(p)
    const base = revParse(dir, `refs/heads/${mr.targetBranch}`)
    if (!base) return null
    let tree: string
    if (isAncestor(dir, base, head)) tree = git(['rev-parse', `${head}^{tree}`], { cwd: dir }).stdout.trim()
    else {
      const merged = git(['merge-tree', '--write-tree', base, head], { cwd: dir })
      if (merged.code !== 0) return null
      tree = merged.stdout.split('\n')[0]!.trim()
    }
    const env = gitEnv({ GIT_AUTHOR_NAME: 'Fake GitLab', GIT_AUTHOR_EMAIL: 'merge@gitlab.test', GIT_COMMITTER_NAME: 'Fake GitLab', GIT_COMMITTER_EMAIL: 'merge@gitlab.test' })
    const message = squash ? mr.title : `Merge branch '${mr.sourceBranch}' into '${mr.targetBranch}'\n\n${mr.title}\n\nSee merge request ${fullPathOf(p)}!${mr.iid}`
    const parents = squash ? ['-p', base] : ['-p', base, '-p', head]
    const commit = git(['commit-tree', tree, ...parents, '-F', '-'], { cwd: dir, env, input: message })
    if (commit.code !== 0) return null
    const sha = commit.stdout.trim()
    if (git(['update-ref', `refs/heads/${mr.targetBranch}`, sha, base], { cwd: dir }).code !== 0) return null
    syncBranches(p)
    return sha
  }
  const readBody = async (req: Request): Promise<Record<string, unknown>> => {
    const text = await req.text()
    if (!text) return Object.fromEntries(new URL(req.url).searchParams)
    try {
      const parsed = JSON.parse(text) as unknown
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
    } catch {
      return Object.fromEntries(new URLSearchParams(text))
    }
  }
  const asBool = (v: unknown) => v === true || v === 'true'

  // ─── PRQ-8: pipelines with jobs ───────────────────────────────────────────

  interface KeptJob extends MadeUpJob {
    id: number
    childId?: number
  }
  const pipelines = new Map<number, { projectId: number; jobs: KeptJob[]; updatedAt: string; sha?: string }>()
  let nextJobId = 9_000
  let logsRefused = false
  let noFileComments = false
  let hasOldTriggers = false
  const GITLAB_STATUS = { failed: 'failed', passed: 'success', running: 'running', waiting: 'created', manual: 'manual', cancelled: 'canceled', skipped: 'skipped' } as const

  function newPipeline(projectId: number, jobs: readonly MadeUpJob[]): number {
    const id = nextPipelineId++
    pipelines.set(id, { projectId, updatedAt: new Date().toISOString(), jobs: jobs.map((j) => ({ ...j, id: nextJobId++, ...(j.child ? { childId: newPipeline(j.child.projectId ?? projectId, j.child.jobs) } : {}) })) })
    return id
  }

  function pipelineRoute(url: URL, p: FakeGitLabProject, id: number, what: string): Response {
    const pipeline = pipelines.get(id)
    if (pipeline?.projectId !== p.id) return notFound('Pipeline')
    const web = `${baseUrl}/${fullPathOf(p)}`
    const jobJson = (j: KeptJob) => ({
      id: j.id, name: j.name, stage: j.stage ?? 'test', status: GITLAB_STATUS[j.state ?? 'passed'], allow_failure: j.allowedToFail === true, ref: 'change', tag: false, web_url: `${web}/-/jobs/${j.id}`,
      created_at: pipeline.updatedAt, started_at: ['waiting', 'manual', 'skipped'].includes(j.state ?? 'passed') ? null : pipeline.updatedAt, finished_at: null, erased_at: null, archived: false,
      ...(j.state === 'failed' ? { failure_reason: j.reason ?? 'script_failure' } : {}), pipeline: { id, project_id: p.id },
    })
    if (what === 'jobs') return page(pipeline.jobs.filter((j) => j.childId === undefined).map(jobJson), url)
    if (what === 'test_report') {
      const suites = pipeline.jobs.filter((j) => j.tests).map((j) => ({ name: j.name, total_count: j.tests!.length, failed_count: j.tests!.length, test_cases: j.tests!.map((t) => ({ status: 'failed', name: t.name, classname: j.name, execution_time: 0.1, system_output: t.message ?? null, stack_trace: null })) }))
      return json({ total_count: suites.length, test_suites: suites })
    }
    if (what === 'trigger_jobs' && hasOldTriggers) return notFound('Not')
    return page(pipeline.jobs.filter((j) => j.childId !== undefined).map((j) => {
      const child = pipelines.get(j.childId!)!
      const of = projects.get(child.projectId)!
      return { ...jobJson(j), downstream_pipeline: { id: j.childId, project_id: child.projectId, status: GITLAB_STATUS[stateOfRun(child.jobs)], web_url: `${baseUrl}/${fullPathOf(of)}/-/pipelines/${j.childId}` } }
    }), url)
  }

  function traceRoute(p: FakeGitLabProject, id: number): Response {
    const job = [...pipelines.values()].find((x) => x.projectId === p.id && x.jobs.some((j) => j.id === id))?.jobs.find((j) => j.id === id)
    if (!job) return notFound('Job')
    if (logsRefused) return json({ message: '403 Forbidden' }, { status: 403 })
    return job.log === null ? notFound('Job') : new Response(logBytes(job.log ?? ''), { headers: { 'content-type': 'text/plain' } })
  }

  function templateRoute(p: FakeGitLabProject, key: string | undefined): Response {
    const folder = '.gitlab/merge_request_templates/'
    const branch = p.defaultBranch ?? 'main'
    const own = seeded.has(p.id) ? git(['ls-tree', '--name-only', branch, folder], { cwd: repoDir(p) }).stdout.split('\n').filter((path) => path.endsWith('.md')).map((path) => path.slice(folder.length, -3)) : []
    const names = [...new Set([...own, ...Object.keys(p.groupTemplates ?? {})])]
    if (key === undefined) return json(names.sort().map((name) => ({ key: name, name })))
    if (!names.includes(key)) return notFound('Template')
    return json({ name: key, content: own.includes(key) ? git(['show', `${branch}:${folder}${key}.md`], { cwd: repoDir(p) }).stdout : p.groupTemplates![key] })
  }

  async function mergeRequestRoute(req: Request, url: URL, tok: FakeGitLabToken, p: FakeGitLabProject, iid: number | null, rest: string | null, noteId: number | null = null): Promise<Response> {
    const writes = req.method !== 'GET'
    if (writes && !tok.scopes.includes('api')) return insufficientScope()
    if (iid === null) {
      if (req.method === 'GET') {
        const source = url.searchParams.get('source_branch')
        const target = url.searchParams.get('target_branch')
        const state = url.searchParams.get('state') ?? 'all'
        const list = [...mrsOf(p.id)].reverse().filter((mr) => (!source || mr.sourceBranch === source) && (!target || mr.targetBranch === target) && (state === 'all' || mr.state === state) && !(Date.parse(mr.updatedAt) < Date.parse(url.searchParams.get('updated_after') ?? '')))
        if (url.searchParams.get('order_by') === 'updated_at') list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        return page(list.map(mrInList), url)
      }
      if (req.method !== 'POST') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      if (!mayWrite(tok, p)) return forbidden()
      const b = await readBody(req)
      for (const field of ['source_branch', 'target_branch', 'title']) {
        if (typeof b[field] !== 'string' || !(b[field] as string).trim()) return json({ error: `${field} is missing` }, { status: 400 })
      }
      const source = b.source_branch as string
      const target = b.target_branch as string
      if (seeded.has(p.id)) syncBranches(p)
      if (!(source in p.branches)) return json({ message: [`Source branch "${source}" does not exist`] }, { status: 422 })
      if (!(target in p.branches)) return json({ message: [`Target branch "${target}" does not exist`] }, { status: 422 })
      if (source === target) return json({ message: ['You can\'t use same project/branch for source and target'] }, { status: 422 })
      const existing = mrsOf(p.id).find((mr) => mr.state === 'opened' && mr.sourceBranch === source && mr.targetBranch === target)
      if (existing) return json({ message: [`Another open merge request already exists for this source branch: !${existing.iid}`] }, { status: 409 })
      const mr = open(p, { source, target, title: b.title as string, description: typeof b.description === 'string' ? b.description : '', draft: /^(draft:|\[draft\]|\(draft\))/i.test(b.title as string), author: tokenUser(tok).username })
      return json(mrJson(mr), { status: 201 })
    }
    const mr = findMr(p.id, iid)
    if (!mr) return notFound('Not')
    if (rest === null) {
      // `changes_count` is in the answer about one merge request only, as a text
      if (req.method === 'GET') return json({ ...mrJson(mr), changes_count: String(diffsOf(p, mr).length) })
      if (req.method !== 'PUT') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      const b = await readBody(req)
      if (typeof b.title === 'string') mr.title = b.title
      if (typeof b.description === 'string') mr.description = b.description
      obey(tok, p, mr, b.description)
      // PRQ-10: an open one goes into another branch
      if (typeof b.target_branch === 'string' && mr.state === 'opened') mr.targetBranch = b.target_branch
      if (b.state_event === 'close') mr.state = 'closed'
      if (b.state_event === 'reopen' && mr.state === 'closed') mr.state = 'opened'
      touch(mr)
      return json(mrJson(mr))
    }
    if (rest === 'approvals') return req.method === 'GET' ? json(approvalsJson(tok, p, mr)) : json({ message: '405 Method Not Allowed' }, { status: 405 })
    if (rest === 'discussions') {
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      // Two `git` processes for the whole answer, not two per note: a discussion of 100 notes took over 5 s on the
      // macOS and Windows runners (DSK-06, DSK-12)
      const shas = shasOf(mr)
      return page(mr.discussions.map((d) => ({ id: d.id, individual_note: d.notes.length === 1 && !d.notes[0]!.position, notes: d.notes.map((n, i) => noteJson(mr, n, i > 0, shas)) })), url)
    }
    if (rest === 'diffs') {
      if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      return page(diffsOf(p, mr), url)
    }
    if ((rest === 'commits' || rest === 'reviewers') && req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    // https://docs.gitlab.com/api/merge_requests/: its commits, the newest first, and what each reviewer did
    if (rest === 'commits') {
      // those of a merged one stay in its list
      const base = mr.mergeCommitSha && seeded.has(p.id) ? revParse(repoDir(p), `${mr.mergeCommitSha}^1`) : branchHead(p, mr.targetBranch)
      const shas = seeded.has(p.id) && base ? git(['rev-list', headOf(mr), `^${base}`], { cwd: repoDir(p) }).stdout.split('\n').filter(Boolean) : []
      return page(commitsJson(p, shas), url)
    }
    if (rest === 'reviewers') return page([...mr.reviewers].map(([name, state]) => ({ user: user(name), state, created_at: mr.createdAt })), url)
    if (rest === 'notes') return notesRoute(req, url, tok, p, mr, noteId)
    // merge
    if (req.method !== 'PUT') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    return mergeNow(p, mr, await readBody(req))
  }

  function mergeNow(p: FakeGitLabProject, mr: FakeGitLabMergeRequest, b: { sha?: unknown; squash?: unknown }): Response {
    if (mr.state !== 'opened' || mr.draft) return json({ message: '405 Method Not Allowed' }, { status: 405 })
    const head = headOf(mr)
    if (typeof b.sha === 'string' && b.sha !== head) return json({ message: `SHA does not match HEAD of source branch: ${head}` }, { status: 409 })
    const status = mergeStatusOf(mr)
    if (status === 'conflict') return json({ message: 'Branch cannot be merged' }, { status: 406 })
    if (status !== 'mergeable') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    const squash = asBool(b.squash) || p.squashOption === 'always'
    if (seeded.has(p.id)) {
      const sha = mergeInRepository(p, mr, head, squash)
      if (!sha) return json({ message: 'Branch cannot be merged' }, { status: 406 })
      mr.mergeCommitSha = sha
    } else mr.mergeCommitSha = 'f'.repeat(40)
    mr.sha = head
    mr.squash = squash
    mr.state = 'merged'
    delete mr.trainAt
    touch(mr)
    return json(mrJson(mr))
  }

  const noteOfSystem = (mr: FakeGitLabMergeRequest, body: string): void => void mr.discussions.push({ id: randomBytes(20).toString('hex'), notes: [{ id: nextNoteId++, body, author: 'a-person', system: true, createdAt: new Date().toISOString() }] })

  async function trainRoute(req: Request, p: FakeGitLabProject, mr: FakeGitLabMergeRequest): Promise<Response> {
    const car = () => ({ id: mr.iid, merge_request: { iid: mr.iid, project_id: p.id }, target_branch: mr.targetBranch, status: mr.state === 'merged' ? 'merged' : 'fresh', created_at: mr.trainAt })
    if (req.method === 'GET') return mr.trainAt ? json(car()) : notFound('Not found')
    const { sha, squash } = await readBody(req)
    if (!p.trains || mr.state !== 'opened' || mr.trainAt || mergeStatusOf(mr) !== 'mergeable') return json({ message: 'Failed to add to merge train' }, { status: 400 })
    if (typeof sha === 'string' && sha !== headOf(mr)) return json({ message: `SHA does not match HEAD of source branch: ${headOf(mr)}` }, { status: 409 })
    const before = (mergeRequestsOf.get(p.id) ?? []).filter((x) => x.trainAt && x.targetBranch === mr.targetBranch).length
    if (squash !== undefined) mr.squash = asBool(squash)
    mr.trainAt = new Date().toISOString()
    noteOfSystem(mr, before === 0 ? 'started a merge train' : `added this merge request to the merge train at position ${before + 1}`)
    touch(mr)
    return json([car()], { status: 201 })
  }

  /**
   * What GitLab does for a text that somebody writes at a merge request: a line that begins with `/merge`, `/approve` or `/close`, outside code, is done
   * with the rights of the token (https://docs.gitlab.com/user/project/quick_actions/, read 2027-01-01). When the request is made there is nothing to
   * merge yet, so the line stays in the description, and is done when that is written again.
   */
  function obey(tok: FakeGitLabToken, p: FakeGitLabProject, mr: FakeGitLabMergeRequest, text: unknown): void {
    if (typeof text !== 'string' || !mayWrite(tok, p)) return
    for (const line of text.replace(/^```[^\n]*\n[\s\S]*?^```[^\S\n]*$/gm, '').split('\n')) {
      const order = /^\s*\/(merge|approve|close)\b/i.exec(line)?.[1]?.toLowerCase()
      if (order === 'merge') mergeNow(p, mr, {})
      else if (order === 'approve' && mayApprove(tok, p, mr)) mr.approvedBy.push(tokenUser(tok).username)
      else if (order === 'close' && mr.state === 'opened') mr.state = 'closed'
    }
  }

  // ─── SYNC-6: diffs, notes and commit statuses ─────────────────────────────

  /** The files a merge request changes since its merge base (a seeded project's repository; none otherwise). */
  const diffsOf = (p: FakeGitLabProject, mr: FakeGitLabMergeRequest, at?: { head: string; start: string }) => {
    if (!seeded.has(p.id)) return []
    const head = at?.head ?? headOf(mr)
    const base = at?.start ?? branchHead(p, mr.targetBranch)
    if (!base) return []
    const r = git(['diff', '--name-status', '-z', '-M', `${base}...${head}`], { cwd: repoDir(p) })
    if (r.code !== 0) return []
    const parts = r.stdout.split('\0').filter(Boolean)
    const out: Array<Record<string, unknown>> = []
    for (let i = 0; i + 1 < parts.length; ) {
      const status = parts[i++]![0]!
      const old = parts[i++]!
      const path = status === 'R' ? parts[i++]! : old
      const isTooLarge = mr.tooLarge.has(path)
      // GitLab's `diff` starts at the first hunk (IMP-5 reads it)
      const text = git(['diff', '--no-color', '--no-ext-diff', '-M', `${base}...${head}`, '--', path, ...(status === 'R' ? [old] : [])], { cwd: repoDir(p) }).stdout
      const hunk = text.indexOf('\n@@')
      out.push({ old_path: old, new_path: path, new_file: status === 'A', renamed_file: status === 'R', deleted_file: status === 'D', generated_file: false, collapsed: false, too_large: isTooLarge, diff: hunk < 0 || isTooLarge ? '' : text.slice(hunk + 1) })
    }
    return out
  }

  // ─── PRQ-3: versions of the difference, threads beside the lines, emojis ──────────────────────────────────────────────────────
  // https://docs.gitlab.com/api/merge_requests/#get-merge-request-diff-versions, https://docs.gitlab.com/api/discussions/ and
  // https://docs.gitlab.com/api/emoji_reactions/, read 2026-12-31

  const versionsOf = (p: FakeGitLabProject, mr: FakeGitLabMergeRequest) => {
    const head = headOf(mr)
    const start = branchHead(p, mr.targetBranch)
    const base = start && seeded.has(p.id) ? git(['merge-base', start, head], { cwd: repoDir(p) }).stdout.trim() : start
    if (base && start && mr.versions.at(-1)?.head !== head) mr.versions.push({ id: mr.projectId * 10_000 + mr.iid * 100 + mr.versions.length + 1, head, base, start })
    return mr.versions
  }
  function versionsRoute(req: Request, url: URL, p: FakeGitLabProject, mr: FakeGitLabMergeRequest, id: string | undefined): Response {
    if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    const shown = (v: FakeGitLabMergeRequest['versions'][number]) => ({ id: v.id, head_commit_sha: v.head, base_commit_sha: v.base, start_commit_sha: v.start, created_at: mr.updatedAt, merge_request_id: mr.projectId * 1000 + mr.iid, state: 'collected', real_size: '1' })
    const all = versionsOf(p, mr)
    if (id === undefined) return page([...all].reverse().map(shown), url)
    const version = all.find((v) => String(v.id) === id)
    return version ? json({ ...shown(version), commits: [], diffs: diffsOf(p, mr, version) }) : notFound('Not found')
  }

  const badNote = (message: unknown) => json({ message: `400 Bad request - Note ${JSON.stringify(message)}` }, { status: 400 })
  /** The place that a position names, in the version that it names; a text: what GitLab has against it. */
  const spotOf = (p: FakeGitLabProject, mr: FakeGitLabMergeRequest, v: Record<string, any>): FakeSpot | string => {
    if (!['base_sha', 'start_sha', 'head_sha'].every((k) => typeof v[k] === 'string') || !['text', 'file', 'image'].includes(v.position_type)) return 'position is incomplete'
    const version = versionsOf(p, mr).find((x) => x.head === v.head_sha && x.base === v.base_sha && x.start === v.start_sha)
    if (!version) return 'position is invalid'
    const file = diffsOf(p, mr, version).find((d) => d.new_path === v.new_path && d.old_path === v.old_path)
    if (!file) return 'line_code can\'t be blank'
    const at = { path: String(file.new_path), commit: version.head, startLine: null }
    if (v.position_type === 'file') return noFileComments ? 'position type is invalid' : { ...at, side: 'new', line: null, text: null }
    const rows = rowsOf(String(file.diff))
    const rowOf = (l: Record<string, any>) => {
      const row = Number.isInteger(l.new_line) ? rowAt(rows, 'new', l.new_line) : Number.isInteger(l.old_line) ? rowAt(rows, 'old', l.old_line) : undefined
      // a line that stayed needs both numbers, one that came or went only its own
      const isRight = row && (row.sign === '+' ? l.old_line == null : row.sign === '-' ? l.new_line == null : l.old_line === row.old && l.new_line === row.now)
      return isRight ? row : undefined
    }
    const row = rowOf(v)
    if (!row) return 'line_code can\'t be blank'
    const spot: FakeSpot = { ...at, side: row.sign === '-' ? 'old' : 'new', line: row.sign === '-' ? row.old : row.now, text: row.text }
    if (v.line_range === undefined) return spot
    const name = createHash('sha1').update(String(file.new_path)).digest('hex')
    const [start, end] = [v.line_range?.start ?? {}, v.line_range?.end ?? {}]
    const [first, last] = [rowOf(start), rowOf(end)]
    const isCode = (l: Record<string, any>, of: typeof row | undefined) => of !== undefined && l.line_code === `${name}_${of.old}_${of.now}`
    if (!isCode(start, first) || !isCode(end, last) || last !== row) return 'line_range is invalid'
    return { ...spot, startLine: first!.sign === '-' ? first!.old : first!.now }
  }

  async function discussionRoute(req: Request, tok: FakeGitLabToken, p: FakeGitLabProject, mr: FakeGitLabMergeRequest, id: string | undefined, isReply: boolean): Promise<Response> {
    const me = tokenUser(tok)
    const found = mr.discussions.find((d) => d.id === id)
    if (id !== undefined && !found) return notFound('Discussion')
    const shown = (d: FakeGitLabMergeRequest['discussions'][number]) => ({ id: d.id, individual_note: false, notes: d.notes.map((n, i) => noteJson(mr, n, i > 0)) })
    if (req.method === 'GET' && found && !isReply) return json(shown(found))
    const b = await readBody(req)
    if (req.method === 'PUT' && found && !isReply) {
      if (typeof b.resolved !== 'boolean') return json({ error: 'resolved is missing' }, { status: 400 })
      // the Developer role, or being the author of the merge request
      if (!mayWrite(tok, p) || tok.role === 'reporter') return forbidden()
      for (const n of found.notes) {
        n.resolved = b.resolved
        n.resolvedBy = b.resolved ? { id: me.id, username: me.username } : undefined
      }
      return json(shown(found))
    }
    if (req.method !== 'POST' || (id !== undefined && !isReply)) return json({ message: '405 Method Not Allowed' }, { status: 405 })
    if (typeof b.body !== 'string' || !b.body.trim()) return json({ error: 'body is missing' }, { status: 400 })
    if (b.body.length > 1_000_000) return badNote({ note: ['is too long (maximum is 1000000 characters)'] })
    const n: FakeGitLabNote = { id: nextNoteId, body: b.body, author: me.username, authorId: me.id, bot: me.bot, createdAt: new Date().toISOString() }
    if (!found && b.position !== undefined) {
      const spot = spotOf(p, mr, (b.position ?? {}) as Record<string, any>)
      if (typeof spot === 'string') return badNote({ base: [spot] })
      n.position = spot
    }
    nextNoteId++
    obey(tok, p, mr, b.body)
    touch(mr)
    if (found) {
      answering(found, n)
      return json(noteJson(mr, n, true), { status: 201 })
    }
    const made = { id: randomBytes(20).toString('hex'), notes: [n] }
    mr.discussions.push(made)
    mr.messages++
    return json(shown(made), { status: 201 })
  }

  const mayApprove = (tok: FakeGitLabToken, p: FakeGitLabProject, mr: FakeGitLabMergeRequest): boolean => {
    const { username } = tokenUser(tok)
    return mayWrite(tok, p) && tok.role !== 'reporter' && mr.state === 'opened' && !mr.approvedBy.includes(username) && !mr.mayNotApprove.has(username) && !(mr.authorMayNotApprove && mr.author === username)
  }
  const approvalsJson = (tok: FakeGitLabToken, p: FakeGitLabProject, mr: FakeGitLabMergeRequest) => ({
    id: mr.projectId * 1000 + mr.iid,
    iid: mr.iid,
    project_id: mr.projectId,
    approved: mr.approvedBy.length >= mr.approvalsRequired,
    approvals_required: mr.approvalsRequired,
    approvals_left: Math.max(0, mr.approvalsRequired - mr.approvedBy.length),
    approved_by: mr.approvedBy.map((u) => ({ user: userNamed(u) })),
    user_has_approved: mr.approvedBy.includes(tokenUser(tok).username),
    user_can_approve: mayApprove(tok, p, mr),
  })

  /**
   * https://docs.gitlab.com/api/merge_request_approvals/, read 2026-12-31 (PRQ-5, PRQ-9): with `sha` of an older head 409; who has approved already, or may not, 401;
   * who has not approved gets 404 for taking it back. Both answer the approvals, with 201 as each POST there.
   */
  async function approveRoute(req: Request, tok: FakeGitLabToken, p: FakeGitLabProject, mr: FakeGitLabMergeRequest, isYes: boolean): Promise<Response> {
    if (req.method !== 'POST') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    const { username } = tokenUser(tok)
    const { sha } = await readBody(req)
    if (isYes && !mayApprove(tok, p, mr)) return json({ message: '401 Unauthorized' }, { status: 401 })
    if (isYes && typeof sha === 'string' && sha !== headOf(mr)) return json({ message: `SHA does not match HEAD of source branch: ${headOf(mr)}` }, { status: 409 })
    if (!isYes && !mr.approvedBy.includes(username)) return notFound('Not')
    if (isYes) mr.approvedBy.push(username)
    else mr.approvedBy = mr.approvedBy.filter((name) => name !== username)
    if (isYes && mr.reviewers.has(username)) mr.reviewers.set(username, 'approved')
    mr.messages++
    touch(mr)
    return json(approvalsJson(tok, p, mr), { status: 201 })
  }

  /** PRQ-5: comments that only their author sees until they are published, one by one or all at once with one message. */
  async function draftsRoute(req: Request, tok: FakeGitLabToken, p: FakeGitLabProject, mr: FakeGitLabMergeRequest, which: string | undefined, isPublish: boolean): Promise<Response> {
    const me = tokenUser(tok)
    const mine = mr.drafts.filter((d) => d.by === me.username)
    const shown = (d: (typeof mine)[number]) => ({ id: d.id, author_id: me.id, merge_request_id: mr.projectId * 1000 + mr.iid, resolve_discussion: false, discussion_id: d.replyTo, note: d.note.body, commit_id: null, line_code: null, position: d.position ?? { base_sha: null, start_sha: null, head_sha: null, old_path: null, new_path: null, position_type: 'text', old_line: null, new_line: null, line_range: null } })
    const publish = (d: (typeof mine)[number]) => {
      mr.drafts = mr.drafts.filter((x) => x !== d)
      const answered = d.replyTo === null ? undefined : mr.discussions.find((x) => x.id === d.replyTo)
      if (answered) answering(answered, d.note)
      else mr.discussions.push({ id: randomBytes(20).toString('hex'), notes: [d.note] })
    }
    // all of them in one answer, whichever page was asked for: this list has no pages
    if (which === undefined && req.method === 'GET') return json(mine.map(shown))
    const b = await readBody(req)
    if (which === undefined) {
      if (req.method !== 'POST') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      if (typeof b.note !== 'string' || !b.note.trim()) return json({ error: 'note is missing' }, { status: 400 })
      const replyTo = typeof b.in_reply_to_discussion_id === 'string' ? b.in_reply_to_discussion_id : null
      if (replyTo !== null && !mr.discussions.some((d) => d.id === replyTo)) return notFound('Discussion')
      const spot = b.position === undefined ? undefined : spotOf(p, mr, (b.position ?? {}) as Record<string, any>)
      // https://docs.gitlab.com/api/draft_notes/: the same words as for a note that is there at once
      if (typeof spot === 'string') return json({ message: { base: [spot] } }, { status: 400 })
      const note: FakeGitLabNote = { id: nextNoteId++, body: b.note, author: me.username, authorId: me.id, bot: me.bot, createdAt: new Date().toISOString(), ...(spot ? { position: spot } : {}) }
      const draft = { id: note.id, by: me.username, note, position: (b.position as Record<string, unknown> | undefined) ?? null, replyTo }
      mr.drafts.push(draft)
      return json(shown(draft), { status: 201 })
    }
    if (which === 'bulk_publish') {
      if (req.method !== 'POST') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      const named = fake.knowsDraftIds && Array.isArray(b.ids) ? mine.filter((d) => (b.ids as unknown[]).includes(d.id)) : mine
      for (const d of named) publish(d)
      if (b.reviewer_state !== undefined && b.reviewer_state !== 'requested_changes' && b.reviewer_state !== 'reviewed') return json({ error: 'reviewer_state does not have a valid value' }, { status: 400 })
      // whoever may not ask for changes gets `reviewed`; the author is no reviewer
      if (b.reviewer_state && mr.author !== me.username) mr.reviewers.set(me.username, b.reviewer_state === 'requested_changes' && mayWrite(tok, p) ? 'requested_changes' : 'reviewed')
      if (named.length > 0 || b.reviewer_state) mr.messages++
      touch(mr)
      return new Response(null, { status: 204 })
    }
    const draft = mine.find((d) => String(d.id) === which)
    if (!draft) return notFound()
    if (isPublish) {
      if (req.method !== 'PUT') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      publish(draft)
      mr.messages++
      touch(mr)
      return new Response(null, { status: 204 })
    }
    if (req.method === 'GET') return json(shown(draft))
    if (req.method !== 'DELETE') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    mr.drafts = mr.drafts.filter((d) => d !== draft)
    return new Response(null, { status: 204 })
  }

  async function emojiRoute(req: Request, mr: FakeGitLabMergeRequest, noteId: number): Promise<Response> {
    const n = allNotes(mr).find((x) => x.id === noteId)
    if (!n) return notFound('Note')
    if (req.method !== 'POST') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    const { name } = await readBody(req)
    if (typeof name !== 'string' || !/^[a-z0-9_+-]+$/.test(name)) return json({ error: 'name is missing' }, { status: 400 })
    if (n.emojis?.includes(name)) return notFound('Award Emoji Name has already been taken')
    ;(n.emojis ??= []).push(name)
    return json({ id: n.emojis.length, name, awardable_id: n.id, awardable_type: 'Note' }, { status: 201 })
  }

  const allNotes = (mr: FakeGitLabMergeRequest) => mr.discussions.flatMap((d) => d.notes)
  async function notesRoute(req: Request, url: URL, tok: FakeGitLabToken, p: FakeGitLabProject, mr: FakeGitLabMergeRequest, noteId: number | null): Promise<Response> {
    const me = tokenUser(tok)
    if (noteId === null) {
      if (req.method === 'GET') {
        const list = [...allNotes(mr)]
        const desc = (url.searchParams.get('sort') ?? 'desc') === 'desc'
        list.sort((a, b) => (a.createdAt === b.createdAt ? a.id - b.id : a.createdAt < b.createdAt ? -1 : 1))
        if (desc) list.reverse()
        const shas = shasOf(mr)
        return page(list.map((n) => noteJson(mr, n, false, shas)), url)
      }
      if (req.method !== 'POST') return json({ message: '405 Method Not Allowed' }, { status: 405 })
      const b = await readBody(req)
      if (typeof b.body !== 'string' || !b.body.trim()) return json({ error: 'body is missing' }, { status: 400 })
      if (b.body.length > 1_000_000) return json({ message: { note: ['is too long (maximum is 1000000 characters)'] } }, { status: 400 })
      const n: FakeGitLabNote = { id: nextNoteId++, body: b.body, author: me.username, authorId: me.id, bot: me.bot, createdAt: new Date().toISOString() }
      mr.discussions.push({ id: randomBytes(20).toString('hex'), notes: [n] })
      obey(tok, p, mr, b.body)
      touch(mr)
      return json(noteJson(mr, n, false), { status: 201 })
    }
    const n = allNotes(mr).find((x) => x.id === noteId)
    if (!n) return notFound('Note')
    if (req.method === 'GET') return json(noteJson(mr, n, false))
    if (req.method !== 'PUT') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    // only its author edits a note
    if ((n.authorId ?? user(n.author).id) !== me.id) return json({ message: '403 Forbidden' }, { status: 403 })
    const b = await readBody(req)
    if (typeof b.body !== 'string' || !b.body.trim()) return json({ error: 'body is missing' }, { status: 400 })
    n.body = b.body
    obey(tok, p, mr, b.body)
    touch(mr)
    return json(noteJson(mr, n, false))
  }

  const statusList = (projectId: number) => {
    let list = statusesOf.get(projectId)
    if (!list) statusesOf.set(projectId, (list = []))
    return list
  }
  /** A commit of the project: a seeded repository's, or a branch head of an unseeded one. */
  const knownCommit = (p: FakeGitLabProject, sha: string): string | null => {
    if (!/^[0-9a-f]{7,64}$/i.test(sha)) return null
    if (seeded.has(p.id)) return commitOf(p, sha.toLowerCase())
    const all = [...Object.values(p.branches), ...mrsOf(p.id).map((mr) => mr.sha)]
    return all.find((c) => c === sha.toLowerCase()) ?? null
  }
  /** GitLab's `ref` when none is given: the first branch that holds the commit. */
  const firstBranchOf = (p: FakeGitLabProject, sha: string): string | null => {
    if (seeded.has(p.id)) {
      const r = git(['for-each-ref', '--format=%(refname:short)', '--contains', sha, 'refs/heads/'], { cwd: repoDir(p) })
      return r.code === 0 ? (r.stdout.split('\n').map((x) => x.trim()).filter(Boolean).sort()[0] ?? null) : null
    }
    return Object.keys(p.branches).sort().find((b) => p.branches[b] === sha) ?? null
  }
  /** GitLab's state machine of an external job: the event a state asks for, and the states it may start from. */
  const TRANSITIONS: Record<string, { event: string; from: string[] }> = {
    pending: { event: 'enqueue', from: ['created', 'skipped'] },
    running: { event: 'run', from: ['pending'] },
    success: { event: 'success', from: ['created', 'pending', 'running'] },
    failed: { event: 'drop', from: ['created', 'pending', 'running'] },
    canceled: { event: 'cancel', from: ['created', 'pending', 'running'] },
    skipped: { event: 'skip', from: ['created', 'pending'] },
  }
  async function setStatusRoute(req: Request, tok: FakeGitLabToken, p: FakeGitLabProject, shaParam: string): Promise<Response> {
    if (req.method !== 'POST') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    if (!tok.scopes.includes('api')) return insufficientScope()
    // PRQ-3: a Developer's right (https://docs.gitlab.com/user/permissions/)
    if (tok.role === 'reporter') return json({ message: '403 Forbidden' }, { status: 403 })
    const b = await readBody(req)
    const sha = knownCommit(p, shaParam)
    if (!sha) return notFound('Commit')
    const state = typeof b.state === 'string' ? b.state : ''
    if (!state) return json({ message: 'State is required' }, { status: 400 })
    if (!TRANSITIONS[state]) return json({ error: 'state does not have a valid value' }, { status: 400 })
    for (const f of ['ref', 'target_url', 'description'] as const) {
      if (b[f] !== undefined && (typeof b[f] !== 'string' || (b[f] as string).length > 255)) return json({ message: { [f]: ['is too long (maximum is 255 characters)'] } }, { status: 400 })
    }
    const ref = typeof b.ref === 'string' && b.ref ? b.ref : firstBranchOf(p, sha)
    if (!ref) return notFound('References for commit')
    const name = typeof b.name === 'string' && b.name ? b.name : typeof b.context === 'string' && b.context ? b.context : 'default'
    const me = tokenUser(tok)
    const list = statusList(p.id)
    let job = list.find((s) => s.sha === sha && s.ref === ref && s.name === name && s.userId === me.id && (s.status === 'pending' || s.status === 'running'))
    const made = !job
    if (!job) job = { id: nextStatusId++, sha, ref, name, status: 'created', description: null, targetUrl: null, userId: me.id }
    let from = job.status
    // `running` enqueues first (from created) and then runs
    if (state === 'running' && (from === 'created' || from === 'skipped')) from = 'pending'
    const t = TRANSITIONS[state]!
    if (!t.from.includes(from)) return json({ message: `Cannot transition status via :${t.event} from :${job.status} (Reason(s): Status cannot transition via "${t.event}")` }, { status: 400 })
    job.status = state as FakeGitLabCommitStatus['status']
    if (typeof b.description === 'string') job.description = b.description
    if (typeof b.target_url === 'string') job.targetUrl = b.target_url
    if (made) list.push(job)
    return json({ id: job.id, sha, ref, status: job.status, name, description: job.description, target_url: job.targetUrl, author: { id: me.id, username: me.username } }, { status: made ? 201 : 200 })
  }
  function listStatusesRoute(req: Request, url: URL, p: FakeGitLabProject, shaParam: string): Response {
    if (req.method !== 'GET') return json({ message: '405 Method Not Allowed' }, { status: 405 })
    const sha = knownCommit(p, shaParam)
    if (!sha) return notFound('Commit')
    const name = url.searchParams.get('name')
    const ref = url.searchParams.get('ref')
    const all = url.searchParams.get('all') === 'true'
    let list = statusList(p.id).filter((s) => s.sha === sha && (!name || s.name === name) && (!ref || s.ref === ref))
    // the latest of each name unless `all`
    if (!all) list = list.filter((s) => !list.some((o) => o.name === s.name && o.ref === s.ref && o.id > s.id))
    // the jobs of the commit's pipelines stand there too, the newest of each name (PRQ-9)
    const jobs = new Map([...pipelines.values()].filter((x) => x.projectId === p.id && x.sha === sha).flatMap((x) => x.jobs).filter((j) => !name || j.name === name).map((j) => [j.name, j]))
    const ofJobs = [...jobs.values()].map((j) => ({ id: j.id, sha, ref: 'change', status: GITLAB_STATUS[j.state ?? 'passed'], name: j.name, description: null, target_url: null, allow_failure: j.allowedToFail === true, coverage: j.coverage ?? null, started_at: timesOf(j.minutes).from, finished_at: timesOf(j.minutes).to }))
    return page([...ofJobs, ...[...list].reverse().map((s) => ({ id: s.id, sha: s.sha, ref: s.ref, status: s.status, name: s.name, description: s.description, target_url: s.targetUrl, coverage: null, started_at: null, finished_at: null }))], url)
  }

  /** GitLab keeps `refs/merge-requests/<iid>/head` at each merge request's head (a seeded repository's, before a fetch). */
  const syncMergeRequestRefs = (p: FakeGitLabProject) => {
    if (!seeded.has(p.id)) return
    for (const mr of mrsOf(p.id)) {
      const head = headOf(mr)
      if (/^[0-9a-f]{40}$/.test(head) && commitOf(p, head)) git(['update-ref', `refs/merge-requests/${mr.iid}/head`, head], { cwd: repoDir(p) })
    }
  }

  const repoDir = (p: FakeGitLabProject) => join(gitRoot!, `${fullPathOf(p)}.git`)
  /** A seeded project's branches are its repository's (after each push). */
  const syncBranches = (p: FakeGitLabProject) => {
    if (!seeded.has(p.id)) return
    p.branches = Object.fromEntries(listBranches(repoDir(p)).map((b) => [b.name, b.sha]))
  }

  // GitLab's answers can take longer than Bun's default 10 s idle timeout in the timeout test
  const server = Bun.serve({
    // A push of a large repository with its history is one request (Bun's own limit is 128 MB)
    maxRequestBodySize: 2 * 1024 ** 3,
    port: opts.port ?? 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    fetch: writtenDown('gitlab', async (req) => {
      const response = (await opts.front?.(req)) ?? (await answer(req))
      if (req.method !== 'GET' && req.method !== 'HEAD') opts.changed?.()
      return response
    }),
    ...(opts.tls ? { tls: { cert: Bun.file(opts.tls.certFile), key: Bun.file(opts.tls.keyFile) } } : {}),
  })
  if (typeof opts.baseUrl === 'function') setBase(opts.baseUrl(server.port!))

  const fake: FakeGitLab = {
    knowsDraftIds: true,
    port: server.port!,
    get baseUrl() {
      return baseUrl
    },
    requests,
    writes,
    projects,
    groups,
    people,
    lfs,
    findings,
    emptyRepository(projectId) {
      const project = projects.get(projectId)
      if (!project) throw new Error(`fake GitLab: no project ${projectId}`)
      Object.assign(project, { defaultBranch: null, branches: {} })
      gitRoot ??= mkdtempSync(join(tmpdir(), 'fake-gitlab-git-'))
      mkdirSync(dirname(repoDir(project)), { recursive: true })
      if (git(['init', '-q', '--bare', '-b', 'main', repoDir(project)], { env: gitEnv() }).code !== 0) throw new Error('fake GitLab: git init failed')
      for (const [key, value] of [['http.receivepack', 'true'], ['uploadpack.allowFilter', 'true'], ['uploadpack.allowAnySHA1InWant', 'true']] as const) git(['config', key, value], { cwd: repoDir(project) })
      keepMoves(repoDir(project))
      seeded.add(project.id)
    },
    seedRepository(projectId, files = { 'README.md': '# A fake GitLab project\n' }) {
      const p = projects.get(projectId)
      if (!p) throw new Error(`fake GitLab: no project ${projectId}`)
      gitRoot ??= mkdtempSync(join(tmpdir(), 'fake-gitlab-git-'))
      // a kept repository (opts.gitRoot) is used as it is, with what was pushed to it
      if (opts.gitRoot && existsSync(join(repoDir(p), 'HEAD'))) {
        seeded.add(p.id)
        syncBranches(p)
        return
      }
      const branch = p.defaultBranch ?? 'main'
      const work = mkdtempSync(join(tmpdir(), 'fake-gitlab-seed-'))
      const env = gitEnv({ GIT_AUTHOR_NAME: 'Fake GitLab', GIT_AUTHOR_EMAIL: 'seed@gitlab.test', GIT_COMMITTER_NAME: 'Fake GitLab', GIT_COMMITTER_EMAIL: 'seed@gitlab.test', GIT_AUTHOR_DATE: '2026-11-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-11-01T00:00:00Z' })
      const ok = (args: string[], cwd?: string) => {
        const r = git(args, { cwd, env })
        if (r.code !== 0) throw new Error(`fake GitLab: git ${args[0]} failed: ${r.stderr.trim()}`)
      }
      try {
        for (const [name, text] of Object.entries(files)) {
          mkdirSync(dirname(join(work, name)), { recursive: true })
          writeFileSync(join(work, name), text)
        }
        ok(['init', '-q', '-b', branch], work)
        ok(['add', '-A'], work)
        ok(['-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', `Initial commit of ${p.path}`], work)
        const dest = repoDir(p)
        rmSync(dest, { recursive: true, force: true })
        mkdirSync(dirname(dest), { recursive: true })
        ok(['clone', '-q', '--bare', work, dest])
        ok(['config', 'http.receivepack', 'true'], dest)
        keepMoves(dest)
        // a partial clone (`--filter=blob:none`) asks for its blobs later, as GitLab allows
        ok(['config', 'uploadpack.allowFilter', 'true'], dest)
        ok(['config', 'uploadpack.allowAnySHA1InWant', 'true'], dest)
        ok(['remote', 'remove', 'origin'], dest)
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
      seeded.add(p.id)
      if (!p.defaultBranch) p.defaultBranch = branch
      syncBranches(p)
    },
    repositoryPath(projectId) {
      const p = projects.get(projectId)
      if (!p || !seeded.has(projectId)) throw new Error(`fake GitLab: project ${projectId} has no repository`)
      return repoDir(p)
    },
    fullPath(projectId) {
      const p = projects.get(projectId)
      if (!p) throw new Error(`fake GitLab: no project ${projectId}`)
      return fullPathOf(p)
    },
    mergeRequests(projectId) {
      return [...mrsOf(projectId)].reverse()
    },
    mergeRequest(projectId, iid) {
      return mrOrThrow(projectId, iid)
    },
    idOf: (username) => user(username).id,
    openMergeRequest(projectId, o) {
      const p = projects.get(projectId)
      if (!p) throw new Error(`fake GitLab: no project ${projectId}`)
      const mr = open(p, { source: o.source, target: o.target ?? p.defaultBranch ?? 'main', title: o.title, description: o.description ?? '', draft: o.draft ?? false, author: o.author ?? 'a-person' })
      if (o.sourceProjectId !== undefined) mr.sourceProjectId = o.sourceProjectId
      mr.labels = [...(o.labels ?? [])]
      for (const who of o.reviewers ?? []) mr.reviewers.set(who, 'unreviewed')
      if (seeded.has(p.id)) versionsOf(p, mr)
      return mr
    },
    news: newsOf,
    addIssue(projectId, o) {
      const iid = issues.filter((i) => i.projectId === projectId).length + 1
      issues.push({ projectId, iid, title: o.title, description: o.description ?? '', author: o.author ?? 'a-person', confidential: o.confidential ?? false })
      return iid
    },
    setPipeline(projectId, iid, status) {
      const mr = mrOrThrow(projectId, iid)
      const id = mr.pipeline?.id ?? newPipeline(projectId, [])
      mr.pipeline = status === null ? null : { id, sha: headOf(mr), status, updatedAt: new Date().toISOString() }
      touch(mr)
    },
    runPipeline(projectId, iid, jobs) {
      const mr = mrOrThrow(projectId, iid)
      const id = newPipeline(projectId, jobs)
      pipelines.get(id)!.sha = headOf(mr)
      mr.pipeline = { id, sha: headOf(mr), status: GITLAB_STATUS[stateOfRun(jobs)], updatedAt: new Date().toISOString() }
      newsOf(projectId).run({ id, branch: mr.sourceBranch, sha: headOf(mr), by: { id: people.all.get(mr.author)?.id ?? user(mr.author).id, login: mr.author, name: mr.author }, result: endOfRun(jobs) })
      touch(mr)
      return id
    },
    retryJob(projectId, iid, name, job) {
      const mr = mrOrThrow(projectId, iid)
      const pipeline = pipelines.get(mr.pipeline?.id ?? 0)
      if (!pipeline?.jobs.some((j) => j.name === name)) throw new Error(`no job ${name} in the pipeline of !${iid}`)
      pipeline.jobs = pipeline.jobs.map((j) => (j.name === name ? { ...j, ...job, id: nextJobId++ } : j))
      mr.pipeline = { id: mr.pipeline!.id, sha: mr.pipeline!.sha, status: GITLAB_STATUS[stateOfRun(pipeline.jobs)], updatedAt: new Date(Date.now() + pipelines.size + nextJobId).toISOString() }
      const run = newsOf(projectId).runs.find((r) => r.id === mr.pipeline!.id)
      if (run) Object.assign(run, { result: endOfRun(pipeline.jobs), at: Date.now() })
      touch(mr)
    },
    refuseLogs(refused) {
      logsRefused = refused
    },
    oldTriggers(old) {
      hasOldTriggers = old
    },
    approve(projectId, iid, username) {
      const mr = mrOrThrow(projectId, iid)
      if (!mr.approvedBy.includes(username)) mr.approvedBy.push(username)
      touch(mr)
    },
    setApprovalsRequired(projectId, iid, count) {
      mrOrThrow(projectId, iid).approvalsRequired = count
    },
    protectBranch(projectId, rule) {
      const p = projects.get(projectId)!
      p.protectedBranches = [...branchRulesOf(p), rule]
    },
    addNote(projectId, iid, note) {
      const mr = mrOrThrow(projectId, iid)
      const n: FakeGitLabNote = { ...note, id: nextNoteId++, createdAt: note.createdAt ?? new Date().toISOString() }
      mr.discussions.push({ id: randomBytes(20).toString('hex'), notes: [n] })
      touch(mr)
      return n.id
    },
    answerNote(projectId, iid, noteId, note) {
      const mr = mrOrThrow(projectId, iid)
      const talk = mr.discussions.find((d) => d.notes.some((n) => n.id === noteId))
      if (!talk) throw new Error(`fake GitLab: no note ${noteId}`)
      answering(talk, { ...note, id: nextNoteId, createdAt: new Date().toISOString() })
      touch(mr)
      return nextNoteId++
    },
    resolveNote(projectId, iid, noteId, by) {
      for (const n of mrOrThrow(projectId, iid).discussions.find((d) => d.notes.some((x) => x.id === noteId))?.notes ?? []) Object.assign(n, { resolved: by !== null, resolvedBy: by ?? undefined })
    },
    refuseFileComments(refused) {
      noFileComments = refused
    },
    setMergeStatus(projectId, iid, status) {
      mrOrThrow(projectId, iid).mergeStatus = status
    },
    leaveTrain(projectId, iid, how) {
      const mr = mrOrThrow(projectId, iid)
      if (!mr.trainAt) throw new Error(`fake GitLab: !${iid} is in no train`)
      delete mr.trainAt
      if (!('merged' in how)) {
        noteOfSystem(mr, `removed this merge request from the merge train${how.because === null ? '' : ` because ${how.because}`}`)
        return touch(mr)
      }
      const merged = mergeNow(projects.get(projectId)!, mr, { squash: mr.squash ?? false })
      if (!merged.ok) throw new Error(`fake GitLab: !${iid} does not merge (${merged.status})`)
    },
    commitOnBranch(projectId, branch, message) {
      const p = projects.get(projectId)
      if (!p || !seeded.has(projectId)) throw new Error(`fake GitLab: project ${projectId} has no repository`)
      const dir = repoDir(p)
      const parent = revParse(dir, `refs/heads/${branch}`)
      if (!parent) throw new Error(`fake GitLab: no branch ${branch}`)
      const env = gitEnv({ GIT_AUTHOR_NAME: 'Someone Else', GIT_AUTHOR_EMAIL: 'someone@gitlab.test', GIT_COMMITTER_NAME: 'Someone Else', GIT_COMMITTER_EMAIL: 'someone@gitlab.test' })
      const tree = git(['rev-parse', `${parent}^{tree}`], { cwd: dir }).stdout.trim()
      const sha = git(['commit-tree', tree, '-p', parent, '-m', message], { cwd: dir, env }).stdout.trim()
      if (git(['update-ref', `refs/heads/${branch}`, sha, parent], { cwd: dir }).code !== 0) throw new Error('fake GitLab: the branch moved')
      syncBranches(p)
      return sha
    },
    failNext(count, status, o = {}) {
      failures.push({ count, status, ...o })
    },
    clearFailures() {
      failures.length = 0
    },
    commitFiles(projectId, branch, files, message, from) {
      const p = projects.get(projectId)
      if (!p || !seeded.has(projectId)) throw new Error(`fake GitLab: project ${projectId} has no repository`)
      const dir = repoDir(p)
      const current = revParse(dir, `refs/heads/${branch}`)
      const parent = current ?? revParse(dir, `refs/heads/${from ?? p.defaultBranch ?? 'main'}`)
      if (!parent) throw new Error(`fake GitLab: no branch ${from ?? branch}`)
      const work = mkdtempSync(join(tmpdir(), 'fake-gitlab-files-'))
      const env = gitEnv({ GIT_INDEX_FILE: join(work, 'index'), GIT_AUTHOR_NAME: 'A Person', GIT_AUTHOR_EMAIL: 'person@gitlab.test', GIT_COMMITTER_NAME: 'A Person', GIT_COMMITTER_EMAIL: 'person@gitlab.test' })
      try {
        if (gitBytes(dir, ['read-tree', parent], { env }).code !== 0) throw new Error('fake GitLab: could not read the parent')
        for (const [path, text] of Object.entries(files)) {
          if (text === null) {
            // mode 0 takes the path out of the index (a bare repository has no work tree for `--force-remove`)
            if (gitBytes(dir, ['update-index', '--index-info'], { env, input: Buffer.from(`0 ${'0'.repeat(40)}\t${path}\n`) }).code !== 0) throw new Error(`fake GitLab: could not remove ${path}`)
            continue
          }
          const blob = gitBytes(dir, ['hash-object', '-w', '--stdin'], { input: Buffer.from(text as string) }).stdout.toString('utf8').trim()
          if (gitBytes(dir, ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { env }).code !== 0) throw new Error(`fake GitLab: could not add ${path}`)
        }
        const tree = gitBytes(dir, ['write-tree'], { env }).stdout.toString('utf8').trim()
        const sha = git(['commit-tree', tree, '-p', parent, '-F', '-'], { cwd: dir, env, input: message }).stdout.trim()
        if (git(['update-ref', `refs/heads/${branch}`, sha, current ?? ''], { cwd: dir }).code !== 0) throw new Error('fake GitLab: the branch moved')
        syncBranches(p)
        // each push makes a version, whether anybody asks for it or not
        for (const mr of mrsOf(p.id)) if (mr.state === 'opened' && mr.sourceBranch === branch) versionsOf(p, mr)
        return sha
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
    pushHook(projectId, ref, before, after) {
      const p = projects.get(projectId)
      if (!p || !seeded.has(projectId)) throw new Error(`fake GitLab: project ${projectId} has no repository`)
      const dir = repoDir(p)
      const none = '0'.repeat(40)
      const tag = ref.startsWith('refs/tags/')
      // as GitLab: the commits that are new since `before`; a new branch lists those the default branch does not have
      const range = after === null || tag ? [] : before === null ? [after, `^refs/heads/${p.defaultBranch}`] : [after, `^${before}`]
      const ids = range.length === 0 ? [] : git(['rev-list', ...range], { cwd: dir }).stdout.split('\n').filter(Boolean)
      const commits = ids
        .slice(0, 20)
        .reverse()
        .map((id) => {
          const lists = { added: [] as string[], modified: [] as string[], removed: [] as string[] }
          for (const line of git(['-c', 'core.quotePath=false', 'diff-tree', '--root', '--no-commit-id', '-r', '-M', '--name-status', id], { cwd: dir }).stdout.split('\n').filter(Boolean)) {
            const [status, ...paths] = line.split('\t')
            if (status!.startsWith('R') || status === 'A') lists.added.push(paths.at(-1)!)
            else if (status === 'D') lists.removed.push(paths[0]!)
            else lists.modified.push(paths[0]!)
          }
          return { id, message: git(['log', '-1', '--format=%B', id], { cwd: dir }).stdout.trim(), author: { name: 'A Person', email: '[REDACTED]' }, ...lists }
        })
      const event = tag ? 'Tag Push Hook' : 'Push Hook'
      return {
        event,
        body: {
          object_kind: tag ? 'tag_push' : 'push',
          event_name: tag ? 'tag_push' : 'push',
          before: before ?? none,
          after: after ?? none,
          ref,
          ref_protected: false,
          checkout_sha: after,
          project_id: projectId,
          project: { id: projectId, path_with_namespace: fullPathOf(p), default_branch: p.defaultBranch, web_url: `${baseUrl}/${fullPathOf(p)}` },
          commits,
          total_commits_count: ids.length,
          push_options: {},
        },
      }
    },
    resetBranch(projectId, branch, sha) {
      const p = projects.get(projectId)
      if (!p || !seeded.has(projectId) || git(['update-ref', `refs/heads/${branch}`, sha], { cwd: repoDir(p) }).code !== 0) throw new Error(`fake GitLab: ${branch} could not be moved`)
      syncBranches(p)
    },
    statuses(projectId) {
      return [...statusList(projectId)]
    },
    notes(projectId, iid) {
      return [...allNotes(mrOrThrow(projectId, iid))]
    },
    maxConcurrentApi(reset = false) {
      const max = apiMax
      if (reset) apiMax = apiNow
      return max
    },
    addToken(token, t) {
      tokens.set(token, t)
    },
    revoke(token) {
      const t = tokens.get(token)
      if (t) t.revoked = true
    },
    addGroup(g) {
      groups.set(g.id, { id: g.id, fullPath: g.fullPath, parentId: g.parentId ?? null })
    },
    addProject(p) {
      const project: FakeGitLabProject = {
        groupId: null,
        defaultBranch: 'main',
        visibility: 'private',
        archived: false,
        lastActivityAt: '2026-11-20T10:00:00.000Z',
        branches: { main: 'b'.repeat(40), develop: 'c'.repeat(40) },
        ...p,
      }
      projects.set(project.id, project)
      lastProjectId = Math.max(lastProjectId, project.id)
      return project
    },
    freeProjectId: () => lastProjectId + 1,
    makePrivate(groupId) {
      privateGroups.add(groupId)
    },
    refuseCreation(groupId, refused) {
      if (refused) creationRefused.add(groupId)
      else creationRefused.delete(groupId)
    },
    addProjects(groupId, count, firstId) {
      for (let i = 0; i < count; i++) {
        const at = new Date(Date.UTC(2026, 10, 20) - i * 60_000).toISOString()
        this.addProject({ id: firstId + i, path: `p-${String(i + 1).padStart(4, '0')}`, groupId, lastActivityAt: at, branches: { main: 'd'.repeat(40) } })
      }
    },
    set(o) {
      if (o.latencyMs !== undefined) latencyMs = o.latencyMs
      if (o.compareMaxFiles !== undefined) compareMaxFiles = o.compareMaxFiles
      if (o.compareCollapseAfter !== undefined) compareCollapseAfter = o.compareCollapseAfter
      if (o.redirectTo !== undefined) redirectTo = o.redirectTo
      if (o.selfEndpoint !== undefined) selfEndpoint = o.selfEndpoint
      if (o.treeKeyset !== undefined) treeKeyset = o.treeKeyset
      if (o.failWith !== undefined) failWith = o.failWith
    },
    stop() {
      server.stop(true)
      if (gitRoot && !opts.gitRoot) rmSync(gitRoot, { recursive: true, force: true })
    },
  }
  return fake
}

/**
 * RUN-19: the fake GitLab on 127.0.0.1 (`port` 0 picks one), its base URL `http://127.0.0.1:<port>` with `pathPrefix`
 * (`/gitlab` for a server installed under a sub-path). Plain HTTP: the runner allows it in development and test only.
 */
export function startFakeGitLab(opts: { port?: number; pathPrefix?: string } = {}): FakeGitLab {
  const prefix = opts.pathPrefix ? `/${opts.pathPrefix.replace(/^\/+|\/+$/g, '')}` : ''
  return createFakeGitLab({ port: opts.port ?? 0, baseUrl: (port) => `http://127.0.0.1:${port}${prefix}` })
}
