/**
 * RPO-4 (#973): what the platform reads of the webhooks of Bitbucket. Bitbucket Cloud ("Event payloads", read on
 * 2026-12-23) names the event in `X-Event-Key`:
 *
 * - `repo:push`: `push.changes`, one for each branch and tag that moved, each with what it was (`old`) and is (`new`), and
 *   whether the push rewrote it (`forced`). It lists the newest commits and never their files, so the changed files always
 *   come from a comparison (`specs/repo-sync/push-files.ts`). The repository comes without its main branch.
 * - `pullrequest:created`, `updated`, `push`, `fulfilled` (merged) and `rejected` (declined): `pullrequest`, whose commits are
 *   named by the first 12 characters of their ids. The job asks for the whole ones.
 * - What people say about a pull request (`pullrequest:approved`, `changes_request_created`, `comment_created` and their
 *   opposites) only wakes the workspace that waits for it.
 *
 * `bitbucketEventOf` keeps the fields named here and nothing else: no message of a commit, no person, no title. Pure.
 */
import type { GitEvent } from '../event-bus.ts'
import { objectOf, refUpdates, textOf, type HostEvent, type Obj } from '../ref-updates.ts'

export const BITBUCKET_PUSH_EVENT = 'repo:push'
/** A pull request that is new, has new commits or another state. */
export const BITBUCKET_PULL_REQUEST_EVENTS = ['pullrequest:created', 'pullrequest:updated', 'pullrequest:push', 'pullrequest:fulfilled', 'pullrequest:rejected'] as const
/** What people say about one. */
export const BITBUCKET_REVIEW_EVENTS = ['pullrequest:approved', 'pullrequest:unapproved', 'pullrequest:changes_request_created', 'pullrequest:changes_request_removed', 'pullrequest:comment_created'] as const
/** The events the platform asks for. */
export const BITBUCKET_EVENTS = [BITBUCKET_PUSH_EVENT, ...BITBUCKET_PULL_REQUEST_EVENTS, ...BITBUCKET_REVIEW_EVENTS] as const

const UUID = /^\{([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}$/i
/** The beginning of a commit's id, or the whole. */
const COMMIT = /^[0-9a-f]{12,40}$/
const STATES = { OPEN: 'open', MERGED: 'merged', DECLINED: 'closed', SUPERSEDED: 'closed' } as const

/** A pull request as an event describes it. */
export interface BitbucketPullRequestEvent {
  number: number
  state: 'open' | 'merged' | 'closed'
  /** The source branch. */
  branch: string
  /** The newest commit of the source branch: what Bitbucket gives of its id. */
  headSha: string | null
  /** The commit that the target branch holds it as, once it is merged. */
  mergeCommitSha: string | null
}

export interface BitbucketEvent extends HostEvent {
  pullRequest?: BitbucketPullRequestEvent
}

const commitOf = (v: unknown): string | null => {
  const hash = objectOf(v)?.hash
  return typeof hash === 'string' && COMMIT.test(hash) ? hash : null
}

function pullRequestOf(v: unknown): BitbucketPullRequestEvent | null {
  const pr = objectOf(v)
  const source = objectOf(pr?.source)
  const branch = textOf(objectOf(source?.branch)?.name)
  const state = STATES[pr?.state as keyof typeof STATES]
  if (!pr || !branch || !state || typeof pr.id !== 'number' || !Number.isSafeInteger(pr.id) || pr.id < 1) return null
  return { number: pr.id, state, branch, headSha: commitOf(source?.commit), mergeCommitSha: state === 'merged' ? commitOf(pr.merge_commit) : null }
}

/** One change of a push: the two sides name the same branch or tag. */
function changeOf(v: unknown) {
  const change = objectOf(v)
  const [before, after] = [objectOf(change?.old), objectOf(change?.new)]
  const side = after ?? before
  const name = textOf(side?.name)
  const folder = side?.type === 'branch' ? 'refs/heads/' : side?.type === 'tag' ? 'refs/tags/' : null
  return { name: name && folder && folder + name, before: objectOf(before?.target)?.hash, after: objectOf(after?.target)?.hash, forced: typeof change?.forced === 'boolean' ? change.forced : undefined }
}

/** The fields the platform reads of an event's body; null for another event, or one without them. */
export function bitbucketEventOf(event: string, body: Obj): BitbucketEvent | null {
  if (!(BITBUCKET_EVENTS as readonly string[]).includes(event)) return null
  const repository = objectOf(body.repository)
  const repositoryId = UUID.exec(textOf(repository?.uuid, 64) ?? '')?.[1]?.toLowerCase()
  if (!repositoryId) return null
  const defaultBranch = textOf(objectOf(repository?.mainbranch)?.name)
  if (event === BITBUCKET_PUSH_EVENT) {
    const changes = objectOf(body.push)?.changes
    const refs = refUpdates(Array.isArray(changes) ? changes.map(changeOf) : [], defaultBranch)
    return refs.length > 0 ? { repositoryId, defaultBranch, refs } : null
  }
  const pullRequest = pullRequestOf(body.pullrequest)
  return pullRequest ? { repositoryId, defaultBranch, pullRequest } : null
}

/** The pull request of an event of the bus; null for any other event. */
export function bitbucketPullRequestOf(e: Pick<GitEvent, 'provider' | 'event' | 'payload'>): BitbucketPullRequestEvent | null {
  if (e.provider !== 'bitbucket' || e.event === BITBUCKET_PUSH_EVENT) return null
  return (e.payload as BitbucketEvent | null)?.pullRequest ?? null
}
