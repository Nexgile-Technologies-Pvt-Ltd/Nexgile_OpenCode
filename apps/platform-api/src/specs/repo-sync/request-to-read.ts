/**
 * What the page that shows a pull request reads of it (PRQ-4, docs/cloud/read-pull-requests.md): who opened it, who was asked to look at
 * it and what they said, its checks one by one, its commits and its changed files with their differences. Each host's client reads its own
 * answers into these shapes (`openRequests`, `requestToRead`, `commitsToRead`, `filesToRead`); GitHub's are in `pull-requests/hosts/github.ts`. The words for
 * checks and reviews are those of `@nexgile/shared/threads/host-checks`, as for the work items that follow a pull request.
 */
import type { HostReviewDecision } from '@nexgile/shared/threads/host-checks'
import type { PrCheck } from '@nexgile/shared/threads/pr-watch'
import { THREAD_TRAILER } from '@nexgile/shared/threads/worktrees'
import type { ComparedFileStatus } from '../../modules/git/github/client.ts'
import { followedOf, type FollowedRequest } from './followed-request.ts'

/** A person, a program or a team at a Git host. `id`: the host's own, which stays when they are renamed. */
export interface HostPerson {
  id: string | null
  login: string | null
  name: string
}

export const REVIEWER_STATES = ['asked', 'approved', 'changes_requested', 'commented'] as const
export type ReviewerState = (typeof REVIEWER_STATES)[number]

export interface HostReviewer extends HostPerson {
  state: ReviewerState
  isTeam: boolean
}

export interface HostCheck {
  name: string
  state: 'passed' | 'failed' | 'pending' | 'skipped'
  url: string | null
  /** Skipped because somebody or something stopped it: nobody knows what it would have said. */
  isStopped?: true
}

/** One of the open pull requests, as a list of the host shows it. */
export interface OpenRequest {
  number: number
  title: string
  state: 'open' | 'draft'
  url: string
  headRef: string
  baseRef: string
  /** The newest commit; null where the host does not say it yet, or only the beginning of it. */
  headSha: string | null
  author: HostPerson | null
  /** A program opened it. */
  isByProgram: boolean
  openedAt: string | null
  /** Its last change; null where the host does not say it. */
  changedAt: string | null
}

/** All that is known of one pull request without its commits and files. */
export interface RequestToRead extends Omit<OpenRequest, 'state'> {
  state: FollowedRequest['state']
  body: string
  /** The commit from which its changes are counted; null where only the host knows it. */
  baseSha: string | null
  checks: HostCheck[]
  /** All of them in one word, and what the reviewers decided. */
  summary: Pick<FollowedRequest, 'checks' | 'review'>
  reviewers: HostReviewer[]
  /** How many approvals a merge still waits for; null: the host does not say a number. */
  approvalsMissing: number | null
  additions: number | null
  deletions: number | null
  files: number | null
  commits: number | null
  mergedAt: string | null
  /** When somebody closed it without a merge, as well as the host says it. */
  closedAt?: string | null
  /** The commit that the target branch holds it as, or its beginning. */
  mergeCommit?: string | null
}

export interface CommitToRead {
  sha: string
  title: string
  author: string | null
  at: string | null
  /** An agent of ours made it, as the last lines of its message say. */
  isAgents?: true
  /** The first eight letters of the thread's id, where a thread made it. */
  thread?: string
}

/** `CO_AUTHOR_TRAILER` of `@nexgile/shared/config`, whose module reads files. */
const CO_AUTHOR_LINE = 'Co-Authored-By: Nexgile Code <noreply@nexgile.com>'
/** `Nexgile-Thread: <project8>/<thread8>` at the end of a commit's message (`threadTrailer`). */
const THREAD_LINE = new RegExp(`^${THREAD_TRAILER}: [0-9a-z]{1,8}/([0-9a-z]{1,8})[ \\t]*$`, 'im')

/** Whether an agent of ours made the commit with this message, and in which thread. */
export function madeBy(message: unknown): Pick<CommitToRead, 'isAgents' | 'thread'> {
  if (typeof message !== 'string') return {}
  const thread = THREAD_LINE.exec(message)?.[1]?.toLowerCase()
  return thread ? { isAgents: true, thread } : message.toLowerCase().includes(CO_AUTHOR_LINE.toLowerCase()) ? { isAgents: true } : {}
}

/** Why a file has no difference to show. `none`: the host does not say; it may be too large, hold no text, or only have other rights. */
export type WithoutDiff = 'too_large' | 'binary' | 'none'

export interface FileToRead {
  path: string
  previousPath: string | null
  status: ComparedFileStatus
  /** Null: the host counts none, and there is no difference to count them in. */
  additions: number | null
  deletions: number | null
  patch: string | null
  without: WithoutDiff | null
  /** The host says that a program wrote it. */
  isGenerated?: true
  /** The id of its content now, where the host tells it. */
  blob?: string
}

export interface RequestsToRead {
  /** Those that changed last first where the host sorts so. */
  openRequests(max: number): Promise<{ items: OpenRequest[]; isMore: boolean }>
  /** Null: there is none with this number. */
  requestToRead(number: number): Promise<RequestToRead | null>
  /** In the order in which they were made. `whole`: the host is asked for each message that its list cuts, so that `isAgents` and `thread` are right. */
  commitsToRead(number: number, max: number, whole?: boolean): Promise<{ commits: CommitToRead[]; isMore: boolean }>
  filesToRead(number: number, max: number): Promise<{ files: FileToRead[]; isMore: boolean }>
}

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : typeof v === 'number' ? String(v) : null)

/** The first of `names` that says something is the name; without any there is nobody. */
export function personOf(id: unknown, login: unknown, ...names: unknown[]): HostPerson | null {
  const known = { id: text(id), login: text(login) }
  const name = names.map(text).find((n) => n !== null) ?? known.login
  return name ? { ...known, name } : null
}

/** GitHub's words for a check (`PrCheck`), which every host's are put in, in the four that the page shows. */
export function checkOf(c: PrCheck): HostCheck {
  const said = (c.__typename === 'StatusContext' ? c.state : c.conclusion)?.toUpperCase() ?? ''
  const isDone = c.__typename === 'StatusContext' || c.status?.toUpperCase() === 'COMPLETED'
  const state = !isDone || said === 'PENDING' || said === 'EXPECTED' || said === '' ? 'pending' : said === 'SUCCESS' ? 'passed' : said === 'SKIPPED' || said === 'NEUTRAL' || said === 'CANCELLED' || said === 'STALE' ? 'skipped' : 'failed'
  const url = c.detailsUrl ?? c.targetUrl ?? null
  return { name: c.name ?? c.context ?? 'check', state, url: url && /^https?:\/\//i.test(url) ? url : null, ...(state === 'skipped' && (said === 'CANCELLED' || said === 'STALE') ? { isStopped: true as const } : {}) }
}

/** The checks and the review in the words that a card of a pull request has. */
export function summaryOf(state: 'open' | 'closed' | 'merged', isDraft: boolean, checks: PrCheck[], review: HostReviewDecision | null): { state: FollowedRequest['state']; summary: RequestToRead['summary'] } {
  const said = followedOf({ number: 1, title: '', body: '', url: '', state, draft: isDraft, headRef: '', author: null, updatedAt: null, mergedAt: null, checks, review })
  return { state: said.state, summary: { checks: said.checks, review: said.review } }
}

/** Files that hold no text, by their names: a host that shows no difference does not always say why. */
export const BINARY_NAME = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|icns|tiff?|psd|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|exe|dll|so|dylib|a|o|obj|bin|dat|wasm|woff2?|ttf|otf|eot|mp[34]|m4a|mov|avi|webm|wav|ogg|flac|sqlite3?|db|parquet|xlsx?|docx?|pptx?)$/i
const BINARY = /^Binary files .* differ$/m
/** The lines that came and went in a unified diff. */
export function countLines(patch: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  let isIn = false
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) isIn = true
    else if (isIn && line.startsWith('+')) additions++
    else if (isIn && line.startsWith('-')) deletions++
  }
  return { additions, deletions }
}

/** One file of `GET …/merge_requests/:iid/diffs` (https://docs.gitlab.com/api/merge_requests/); nothing for one without a path. */
export function gitlabFileOf(v: unknown): FileToRead[] {
  const d = obj(v)
  const path = d.deleted_file === true ? text(d.old_path) : text(d.new_path)
  if (!path) return []
  const diff = typeof d.diff === 'string' ? d.diff : ''
  const status = d.new_file === true ? 'added' : d.deleted_file === true ? 'removed' : d.renamed_file === true ? 'renamed' : 'modified'
  const isTooLarge = d.too_large === true || (d.collapsed === true && diff === '')
  const isBinary = BINARY.test(diff) && !diff.includes('@@')
  const patch = diff !== '' && !isBinary && !isTooLarge ? diff : null
  const counted = patch === null ? null : countLines(patch)
  return [{
    path, status, previousPath: status === 'renamed' ? text(d.old_path) : null,
    additions: counted?.additions ?? (isTooLarge ? null : 0), deletions: counted?.deletions ?? (isTooLarge ? null : 0), patch,
    without: patch !== null || status === 'renamed' ? null : isTooLarge ? 'too_large' : isBinary || BINARY_NAME.test(path) ? 'binary' : 'none',
    ...(d.generated_file === true ? { isGenerated: true as const } : {}),
  }]
}

/** `state` of `GET …/merge_requests/:iid/reviewers`: also `unreviewed`, `unapproved` and `review_started`, which wait for the person. */
const GITLAB_REVIEWERS: Readonly<Record<string, ReviewerState>> = { approved: 'approved', requested_changes: 'changes_requested', reviewed: 'commented' }

const gitlabPerson = (v: unknown): HostPerson | null => personOf(obj(v).id, obj(v).username, obj(v).name)

/** Those who were asked, and those who approved without being asked. `list`: null where the server has no such address (before GitLab 15.0). */
export function gitlabReviewersOf(asked: unknown, list: unknown, approvedBy: unknown): HostReviewer[] {
  const found = new Map<string, HostReviewer>()
  const put = (person: HostPerson | null, state: ReviewerState) => {
    if (person) found.set(person.id ?? person.name, { ...person, state, isTeam: false })
  }
  for (const one of Array.isArray(asked) ? asked : []) put(gitlabPerson(one), 'asked')
  for (const one of Array.isArray(list) ? list : []) put(gitlabPerson(obj(one).user), GITLAB_REVIEWERS[String(obj(one).state)] ?? 'asked')
  for (const one of Array.isArray(approvedBy) ? approvedBy : []) put(gitlabPerson(obj(one).user), 'approved')
  return [...found.values()]
}

/** `reviewers` of a pull request of Azure DevOps with their votes: 10 and 5 approve, -5 waits for the author, -10 rejects. */
export function azureReviewersOf(v: unknown): HostReviewer[] {
  return (Array.isArray(v) ? v : []).flatMap((one) => {
    const r = obj(one)
    const person = personOf(r.id, r.uniqueName, r.displayName)
    const vote = typeof r.vote === 'number' ? r.vote : 0
    return person ? [{ ...person, state: vote > 0 ? ('approved' as const) : vote < 0 ? ('changes_requested' as const) : ('asked' as const), isTeam: r.isContainer === true }] : []
  })
}

const bitbucketPerson = (v: unknown): HostPerson | null => personOf(obj(v).uuid, obj(v).nickname, obj(v).display_name)

/** `reviewers` and `participants` of a pull request of Bitbucket Cloud: who was asked, and what each one said. */
export function bitbucketReviewersOf(pr: Record<string, unknown>): HostReviewer[] {
  const found = new Map<string, HostReviewer>()
  for (const one of Array.isArray(pr.reviewers) ? pr.reviewers : []) {
    const person = bitbucketPerson(one)
    if (person) found.set(person.id ?? person.name, { ...person, state: 'asked', isTeam: false })
  }
  for (const one of Array.isArray(pr.participants) ? pr.participants : []) {
    const p = obj(one)
    const person = bitbucketPerson(p.user)
    if (!person) continue
    const state = p.state === 'changes_requested' ? 'changes_requested' : p.approved === true ? 'approved' : p.role === 'REVIEWER' ? 'asked' : null
    if (state) found.set(person.id ?? person.name, { ...person, state, isTeam: false })
  }
  return [...found.values()]
}

/** `reviewers` of a pull request of Bitbucket Data Center, and those of its `participants` who said something without being asked. */
export function bitbucketServerReviewersOf(pr: Record<string, unknown>): HostReviewer[] {
  const others = (Array.isArray(pr.participants) ? pr.participants : []).filter((one) => obj(one).status === 'APPROVED' || obj(one).status === 'NEEDS_WORK')
  return [...(Array.isArray(pr.reviewers) ? pr.reviewers : []), ...others].flatMap((one) => {
    const r = obj(one)
    const user = obj(r.user)
    const person = personOf(user.id, user.name, user.displayName)
    return person ? [{ ...person, state: r.status === 'APPROVED' ? ('approved' as const) : r.status === 'NEEDS_WORK' ? ('changes_requested' as const) : ('asked' as const), isTeam: false }] : []
  })
}

/** A changed file of a host that gives `ComparedFileChanges`. `counts`: whether its numbers are the host's, also without a difference. */
export function fileOf(f: { path: string; previousPath: string | null; status: ComparedFileStatus; additions: number; deletions: number; patch: string | null; edited?: true }, counts: boolean): FileToRead {
  const hasLines = f.additions + f.deletions > 0
  // a difference without lines: only the right to run it, or only its name
  const patch = f.patch !== null && f.patch.includes('@@') ? f.patch : null
  const isOnlyRenamed = f.status === 'renamed' && !hasLines && f.edited !== true
  const without = patch !== null || isOnlyRenamed ? null : hasLines ? 'too_large' : BINARY_NAME.test(f.path) ? 'binary' : 'none'
  return {
    path: f.path, previousPath: f.status === 'renamed' || f.status === 'copied' ? f.previousPath : null, status: f.status,
    additions: counts || patch !== null || isOnlyRenamed ? f.additions : null, deletions: counts || patch !== null || isOnlyRenamed ? f.deletions : null, patch, without,
  }
}
