/**
 * RPO-4 (#973): what the platform reads of the webhooks of Bitbucket, which name the event in `X-Event-Key`. Bitbucket Cloud
 * ("Event payloads", read on 2026-12-23):
 *
 * - `repo:push`: `push.changes`, one for each branch and tag that moved, each with what it was (`old`) and is (`new`), and
 *   whether the push rewrote it (`forced`). It lists the newest commits and never their files, so the changed files always
 *   come from a comparison (`specs/repo-sync/push-files.ts`). The repository comes without its main branch.
 * - `pullrequest:created`, `updated`, `push`, `fulfilled` (merged) and `rejected` (declined): `pullrequest`, whose commits are
 *   named by the first 12 characters of their ids. The job asks for the whole ones.
 * - What people say about a pull request (`pullrequest:approved`, `changes_request_created`, `comment_created` and their
 *   opposites) only wakes the workspace that waits for it. A comment that asks something of us (`/nexgile fix`, PRQ-3) comes with its number.
 * - `repo:commit_status_created` and `updated` (AUT-3): a build of a commit went on. Kept is the commit, once the build is over.
 *
 * Bitbucket Data Center ("Event payload", https://confluence.atlassian.com/bitbucketserver/event-payload-938025882.html, read
 * on 2026-12-23) has events of its own for the same:
 *
 * - `repo:refs_changed`: `changes`, one for each branch and tag, with the ids before and after, whole and with zeros for none;
 *   not whether the push rewrote it, and no default branch.
 * - `pr:opened`, `pr:from_ref_updated` (new commits), `pr:modified`, `pr:merged`, `pr:declined`, `pr:deleted`: `pullRequest` with
 *   whole ids. The repository is the one that its target branch is in.
 * - `pr:reviewer:…` and `pr:comment:added`. Its page writes the key of "Changes requested" in two ways, so both are taken.
 *
 * `bitbucketEventOf` keeps the fields named here and nothing else: no message of a commit, no person, no title. Pure.
 */
import type { GitEvent } from '../event-bus.ts'
import { cloudNameOf, serverNameOf } from './names.ts'
import { askedOf, branchOfRef, commitIdOf, objectOf, refUpdates, textOf, type AskingComment, type HostEvent, type Obj } from '../ref-updates.ts'

export const BITBUCKET_PUSH_EVENT = 'repo:push'
export const BITBUCKET_SERVER_PUSH_EVENT = 'repo:refs_changed'
const SERVER_DELETED_EVENT = 'pr:deleted'
/** A pull request that is new, has new commits or another state. */
const CLOUD_PULL_REQUEST_EVENTS = ['pullrequest:created', 'pullrequest:updated', 'pullrequest:push', 'pullrequest:fulfilled', 'pullrequest:rejected'] as const
const SERVER_PULL_REQUEST_EVENTS = ['pr:opened', 'pr:from_ref_updated', 'pr:modified', 'pr:merged', 'pr:declined', SERVER_DELETED_EVENT] as const
/** Somebody wrote a comment. */
export const BITBUCKET_COMMENT_EVENTS = ['pullrequest:comment_created', 'pr:comment:added'] as const
export const BITBUCKET_PULL_REQUEST_EVENTS = [...CLOUD_PULL_REQUEST_EVENTS, ...SERVER_PULL_REQUEST_EVENTS] as const
/** What people say about one. */
const CLOUD_REVIEW_EVENTS = ['pullrequest:approved', 'pullrequest:unapproved', 'pullrequest:changes_request_created', 'pullrequest:changes_request_removed', 'pullrequest:comment_created'] as const
const SERVER_REVIEW_EVENTS = ['pr:reviewer:approved', 'pr:reviewer:unapproved', 'pr:reviewer:changes_requested', 'pr:reviewer:needs_work', 'pr:comment:added'] as const
/** The checks of a commit. Data Center tells nobody of them. */
export const BITBUCKET_STATUS_EVENTS = ['repo:commit_status_created', 'repo:commit_status_updated'] as const
/** The events the platform asks for, of each product. */
export const BITBUCKET_CLOUD_EVENTS = [BITBUCKET_PUSH_EVENT, ...CLOUD_PULL_REQUEST_EVENTS, ...CLOUD_REVIEW_EVENTS, ...BITBUCKET_STATUS_EVENTS] as const
export const BITBUCKET_SERVER_EVENTS = [BITBUCKET_SERVER_PUSH_EVENT, ...SERVER_PULL_REQUEST_EVENTS, ...SERVER_REVIEW_EVENTS] as const
/** The events of a push, of either product. */
export const BITBUCKET_PUSH_EVENTS = [BITBUCKET_PUSH_EVENT, BITBUCKET_SERVER_PUSH_EVENT] as const

const UUID = /^\{([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}$/i
/** The beginning of a commit's id, or the whole. */
const COMMIT = /^[0-9a-f]{12,40}$/
/** The commit of a status is in its address. */
const COMMIT_IN = /\/commit\/([0-9a-f]{12,40})(?:[/?]|$)/
const STATES = { OPEN: 'open', MERGED: 'merged', DECLINED: 'closed', SUPERSEDED: 'closed' } as const

/** A pull request as an event describes it. */
export interface BitbucketPullRequestEvent {
  number: number
  state: 'open' | 'merged' | 'closed'
  /** The source branch. */
  branch: string
  /** The newest commit of the source branch: what Bitbucket gives of its id, the beginning (Cloud) or the whole. */
  headSha: string | null
  /** The commit that the target branch holds it as, once it is merged. */
  mergeCommitSha: string | null
  /** The branch that it goes to, without `refs/heads/`. Not in an event that was kept before SCN-1. */
  target?: string | null
  /** Its source branch is one of another repository, a fork: a branch of that name here is another one. */
  isFromFork?: boolean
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
  const target = objectOf(pr.destination)
  const [from, to] = [source, target].map((side) => textOf(objectOf(side?.repository)?.uuid, 64))
  return {
    number: pr.id, state, branch, headSha: commitOf(source?.commit), mergeCommitSha: state === 'merged' ? commitOf(pr.merge_commit) : null, target: textOf(objectOf(target?.branch)?.name),
    ...(from !== to ? { isFromFork: true } : {}),
  }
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

const isOneOf = (events: readonly string[], event: string) => events.includes(event)

/** The fields the platform reads of an event's body; null for another event, or one without them. */
export function bitbucketEventOf(event: string, body: Obj): BitbucketEvent | null {
  if (isOneOf(BITBUCKET_SERVER_EVENTS, event)) return serverEventOf(event, body)
  if (!isOneOf(BITBUCKET_CLOUD_EVENTS, event)) return null
  const repository = objectOf(body.repository)
  const repositoryId = UUID.exec(textOf(repository?.uuid, 64) ?? '')?.[1]?.toLowerCase()
  if (!repositoryId) return null
  const fullName = cloudNameOf(repository?.full_name)
  const about = { repositoryId, defaultBranch: textOf(objectOf(repository?.mainbranch)?.name), ...(fullName ? { fullName } : {}) }
  if (event === BITBUCKET_PUSH_EVENT) {
    const changes = objectOf(body.push)?.changes
    const refs = refUpdates(Array.isArray(changes) ? changes.map(changeOf) : [], about.defaultBranch)
    return refs.length > 0 ? { ...about, refs } : null
  }
  if (isOneOf(BITBUCKET_STATUS_EVENTS, event)) {
    const status = objectOf(body.commit_status)
    const commit = commitOf(status?.commit) ?? COMMIT_IN.exec(textOf(objectOf(objectOf(status?.links)?.commit)?.href) ?? '')?.[1]
    return commit && status?.state !== 'INPROGRESS' ? { ...about, commit } : null
  }
  const pullRequest = pullRequestOf(body.pullrequest)
  return pullRequest ? { ...about, pullRequest, ...commentOf(event, body, (c) => objectOf(c.content)?.raw) } : null
}

/** The comment of an event, where it asks something of us. */
function commentOf(event: string, body: Obj, textIn: (comment: Obj) => unknown): { comment?: AskingComment } {
  const comment = isOneOf(BITBUCKET_COMMENT_EVENTS, event) ? objectOf(body.comment) : null
  const asks = comment && askedOf(textIn(comment))
  return asks && typeof comment.id === 'number' && Number.isSafeInteger(comment.id) && comment.id > 0 ? { comment: { id: comment.id, asks } } : {}
}

// ── Data Center ──────────────────────────────────────────────────────────────

/** The repository of an event, which names no default branch. */
function serverRepository(v: unknown): Pick<BitbucketEvent, 'repositoryId' | 'defaultBranch' | 'fullName'> | null {
  const id = objectOf(v)?.id
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) return null
  const fullName = serverNameOf(objectOf(v))
  return { repositoryId: String(id), defaultBranch: null, ...(fullName ? { fullName } : {}) }
}

function serverPullRequestOf(v: unknown, deleted: boolean): BitbucketPullRequestEvent | null {
  const pr = objectOf(v)
  const [source, target] = [objectOf(pr?.fromRef), objectOf(pr?.toRef)]
  const branch = branchOfRef(source?.id)
  const state = STATES[pr?.state as keyof typeof STATES]
  if (!pr || !branch || !state || typeof pr.id !== 'number' || !Number.isSafeInteger(pr.id) || pr.id < 1) return null
  // one that is deleted says the state that it had
  return { number: pr.id, state: deleted && state === 'open' ? 'closed' : state, branch, headSha: commitIdOf(source?.latestCommit), mergeCommitSha: state === 'merged' ? commitIdOf(objectOf(objectOf(pr.properties)?.mergeCommit)?.id) : null, target: branchOfRef(target?.id), ...(objectOf(source?.repository)?.id !== objectOf(target?.repository)?.id ? { isFromFork: true } : {}) }
}

function serverEventOf(event: string, body: Obj): BitbucketEvent | null {
  if (event === BITBUCKET_SERVER_PUSH_EVENT) {
    const repository = serverRepository(body.repository)
    const changes = Array.isArray(body.changes) ? body.changes.map(objectOf) : []
    const refs = refUpdates(changes.map((c) => ({ name: c?.refId ?? objectOf(c?.ref)?.id, before: c?.fromHash, after: c?.toHash })), null)
    return repository && refs.length > 0 ? { ...repository, refs } : null
  }
  const repository = serverRepository(objectOf(objectOf(body.pullRequest)?.toRef)?.repository)
  const pullRequest = serverPullRequestOf(body.pullRequest, event === SERVER_DELETED_EVENT)
  return repository && pullRequest ? { ...repository, pullRequest, ...commentOf(event, body, (c) => c.text) } : null
}

/** The pull request of an event of the bus; null for any other event. */
export function bitbucketPullRequestOf(e: Pick<GitEvent, 'provider' | 'event' | 'payload'>): BitbucketPullRequestEvent | null {
  if (e.provider !== 'bitbucket' || isOneOf(BITBUCKET_PUSH_EVENTS, e.event)) return null
  return (e.payload as BitbucketEvent | null)?.pullRequest ?? null
}
