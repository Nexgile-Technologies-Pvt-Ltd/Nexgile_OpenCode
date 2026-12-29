/**
 * RPO-2.2: one shape for a push, whatever the host it went to. `githubPush`, `gitlabPush` and, for Azure DevOps (RPO-3.3) and
 * Bitbucket (RPO-4), `refPushes` (`ref-updates.ts`) are the only functions that read a host's push message; every subscriber of the Git
 * event bus reads `pushOf(event)`.
 *
 * What the message says is kept apart from what it cannot say:
 *
 * - `branch` or `tag`: exactly one is set.
 * - `change`: `created` (no commit before), `deleted` (none after) or `updated`.
 * - `forced`: whether the push rewrote the branch. GitHub says so. GitLab does not: only a push that left the branch at a
 *   commit it already had, with no new commit, is known to be one; else null, and a comparison of the two commits tells.
 *   Azure DevOps never does; Bitbucket Cloud says so, too.
 * - `files`: the paths the message lists. `complete` is true only when these are all paths the push changed.
 *   GitHub: each commit's `added`, `removed` and `modified` (a rename is its old and its new path); not complete for a new
 *   branch, a forced push, 20 commits or more (GitHub lists only some of a large push's commits), a commit that lists
 *   3,000 files (GitHub's limit for one) or more than 5,000 paths.
 *   GitLab: never complete. Its message has at most the newest 20 commits (`total_commits_count` is their real number), a
 *   renamed file only with its new path, and nothing of the commits a forced push dropped. The host's comparison of
 *   `before` and `after` has them all (`specs/repo-sync/push-files.ts`).
 *   Azure DevOps and Bitbucket: none, their messages have no paths.
 *
 * Commit ids are 40 or 64 lower-case hexadecimal characters; anything else is null. Pure.
 */
import { AZURE_PUSH_EVENT } from './azure-devops/events.ts'
import { BITBUCKET_PUSH_EVENTS } from './bitbucket/events.ts'
import type { GitEvent } from './event-bus.ts'

export interface GitPush {
  /** The branch, without `refs/heads/`; null for a tag. */
  branch: string | null
  /** The tag, without `refs/tags/`; null for a branch. */
  tag: string | null
  change: 'created' | 'updated' | 'deleted'
  forced: boolean | null
  /** The commit it was at; null for a new branch or tag, or when the host does not say. */
  before: string | null
  /** The commit it is at now; null for one that was deleted, or when the host does not say. */
  after: string | null
  /** The changed paths the host's message lists, each once. */
  files: string[]
  /** Whether `files` are all paths the push changed. */
  complete: boolean
  /** The default branch as the message names it, as it was at the push; null when it does not. */
  defaultBranch: string | null
  /**
   * Nobody pushed: the default branch is another one now, or the repository can be read again after a while (read-again.ts). What follows its code
   * reads it; nothing that somebody wants to happen at a push does.
   */
  again?: true
}

/** The events of the bus that are pushes. GitLab sends tags as `Tag Push Hook`, Azure DevOps everything as `git.push`, Bitbucket as `repo:push` (Cloud) and `repo:refs_changed` (Data Center). */
export const PUSH_EVENTS = ['push', 'Push Hook', 'Tag Push Hook', AZURE_PUSH_EVENT, ...BITBUCKET_PUSH_EVENTS] as const

/** A message with this many commits or more may not list them all: both hosts cut a large push's list. */
export const PUSH_COMMITS_MAX = 20
/** A commit that lists this many files may not list them all: GitHub lists at most 3,000 for one. */
export const PUSH_FILES_PER_COMMIT = 3000
/** More changed paths than this are not kept. */
export const PUSH_PATHS_MAX = 5000

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const ZEROS = /^0+$/

type Obj = Record<string, unknown>
const objectOf = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)

function commitOf(v: unknown): string | null {
  const id = typeof v === 'string' ? v.toLowerCase() : ''
  return COMMIT.test(id) && !ZEROS.test(id) ? id : null
}

const branchName = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 255 ? v : null)

/** The branch or tag of a full ref; null for any other ref (`refs/merge-requests/…`). */
function refOf(ref: unknown): Pick<GitPush, 'branch' | 'tag'> | null {
  if (typeof ref !== 'string') return null
  if (ref.startsWith('refs/heads/') && ref.length > 'refs/heads/'.length) return { branch: ref.slice('refs/heads/'.length), tag: null }
  if (ref.startsWith('refs/tags/') && ref.length > 'refs/tags/'.length) return { branch: null, tag: ref.slice('refs/tags/'.length) }
  return null
}

/** The paths the commits of a message list, and whether each commit has its lists and none reached a limit. */
function listedFiles(commits: unknown): { files: string[]; whole: boolean } {
  if (!Array.isArray(commits)) return { files: [], whole: false }
  const paths = new Set<string>()
  let whole = true
  for (const c of commits) {
    const o = objectOf(c)
    const lists = o ? [o.added, o.removed, o.modified] : []
    if (lists.length === 0 || !lists.every(Array.isArray)) {
      whole = false
      continue
    }
    const files = (lists as unknown[][]).flat()
    if (files.length >= PUSH_FILES_PER_COMMIT) whole = false
    for (const f of files) {
      if (typeof f !== 'string' || f.length === 0 || paths.has(f)) continue
      if (paths.size >= PUSH_PATHS_MAX) return { files: [...paths], whole: false }
      paths.add(f)
    }
  }
  return { files: [...paths], whole }
}

/** GitHub's `push` message; null when it is not one. */
export function githubPush(payload: unknown): GitPush | null {
  const p = objectOf(payload)
  const ref = p ? refOf(p.ref) : null
  if (!p || !ref) return null
  const before = commitOf(p.before)
  const after = commitOf(p.after)
  const deleted = p.deleted === true || (typeof p.after === 'string' && ZEROS.test(p.after))
  const created = !deleted && (p.created === true || (typeof p.before === 'string' && ZEROS.test(p.before)))
  const listed = listedFiles(p.commits)
  const count = Array.isArray(p.commits) ? p.commits.length : 0
  const complete =
    !created && !deleted && p.forced !== true && before !== null && after !== null && listed.whole && count < PUSH_COMMITS_MAX && (count > 0 || before === after)
  return {
    ...ref,
    change: deleted ? 'deleted' : created ? 'created' : 'updated',
    forced: p.forced === true,
    before,
    after: deleted ? null : after,
    files: listed.files,
    complete,
    defaultBranch: branchName(objectOf(p.repository)?.default_branch),
  }
}

/** GitLab's `Push Hook` or `Tag Push Hook` message; null when it is not one. */
export function gitlabPush(payload: unknown): GitPush | null {
  const p = objectOf(payload)
  const ref = p && (p.object_kind === 'push' || p.object_kind === 'tag_push') ? refOf(p.ref) : null
  if (!p || !ref) return null
  const before = commitOf(p.before)
  const after = commitOf(p.after)
  const change = typeof p.after === 'string' && ZEROS.test(p.after) ? 'deleted' : typeof p.before === 'string' && ZEROS.test(p.before) ? 'created' : 'updated'
  // moved without a new commit: it went back to one it had
  const wentBack = change === 'updated' && before !== null && after !== null && before !== after && p.total_commits_count === 0
  return {
    ...ref,
    change,
    forced: change !== 'updated' ? false : wentBack ? true : null,
    before,
    after,
    files: listedFiles(p.commits).files,
    complete: false,
    defaultBranch: branchName(objectOf(p.project)?.default_branch),
  }
}

/**
 * The push of an event of the bus; null for any other event. One the platform found by itself carries its own, and so does
 * each of Azure DevOps and Bitbucket, where one message may move many branches.
 */
export function pushOf(e: Pick<GitEvent, 'provider' | 'event' | 'payload' | 'push'>): GitPush | null {
  if (!(PUSH_EVENTS as readonly string[]).includes(e.event)) return null
  if (e.push) return e.push
  return e.provider === 'github' ? githubPush(e.payload) : e.provider === 'gitlab' ? gitlabPush(e.payload) : null
}

/** The commit a push left the default branch at; null for another branch, a tag and a branch that was deleted. */
export function defaultBranchCommit(push: GitPush, known: string | null): string | null {
  // the message names the default branch as it was at the push; the synced one is the fallback
  const defaultBranch = push.defaultBranch ?? known
  return defaultBranch !== null && push.branch === defaultBranch && push.change !== 'deleted' ? push.after : null
}

/**
 * Names a push in the dedupe keys of the jobs it starts. The commit alone does not: a forced push can take a branch back to a
 * commit it had before, and what a job found for that commit then does not hold any more. A delivery that is sent or tried
 * again has the same id, and a push that two of them report is published once (repository-heads.ts).
 */
export const pushKey = (commit: string, deliveryId: string) => `${commit}:${deliveryId}`
