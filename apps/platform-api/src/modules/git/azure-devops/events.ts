/**
 * RPO-3.3: what the platform reads of an event of Azure DevOps' service hooks ("Service hooks events", read on 2026-12-22):
 *
 *   { id, eventType, publisherId: 'tfs', resource, resourceVersion, createdDate, message, detailedMessage, … }
 *
 * - `git.push`: `resource.refUpdates` (one message may move many branches and tags), `resource.repository`. It lists the
 *   newest commits and never their files, so the changed files always come from a comparison (`specs/repo-sync/push-files.ts`).
 * - `git.pullrequest.created` and `git.pullrequest.updated`: `resource` is the pull request. An update never says what
 *   changed: it is sent for a new commit, a vote, a reviewer and a new state alike, so every subscriber compares what it
 *   knows with what is there now.
 *
 * - `ms.vss-code.git-pullrequest-comment-event` (PRQ-3): `resource.comment` and `resource.pullRequest`. Of a comment that asks something of us
 *   (`/nexgile fix`) that line is kept, of any other only that there is one (AUT-3). Its thread is in the address `_links.threads.href` alone.
 *
 * `azureEventOf` keeps the fields named here and nothing else: no message of a commit, no person, no title. Pure.
 */
import type { GitEvent } from '../event-bus.ts'
import { askedOf, branchOfRef, commitIdOf, objectOf, refUpdates, textOf, type HostEvent, type Obj } from '../ref-updates.ts'

export const AZURE_PUSH_EVENT = 'git.push'
export const AZURE_PULL_REQUEST_EVENTS = ['git.pullrequest.created', 'git.pullrequest.updated'] as const
export const AZURE_COMMENT_EVENT = 'ms.vss-code.git-pullrequest-comment-event'
/** The events the platform asks for. */
export const AZURE_EVENTS = [AZURE_PUSH_EVENT, ...AZURE_PULL_REQUEST_EVENTS, AZURE_COMMENT_EVENT] as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A pull request as an event describes it. */
export interface AzurePullRequestEvent {
  number: number
  state: 'active' | 'completed' | 'abandoned'
  /** The source branch, without `refs/heads/`. */
  branch: string
  /** The newest commit of the source branch. */
  headSha: string | null
  /** The commit that the target branch holds it as, once it is completed. */
  mergeCommitSha: string | null
  /** The branch that it goes to, without `refs/heads/`. Not in an event that was kept before SCN-1. */
  target?: string | null
  /** Its source branch is one of another repository, a fork: a branch of that name here is another one. */
  isFromFork?: boolean
}

/** What is kept of an event until its job ran. */
export interface AzureEvent extends HostEvent {
  pullRequest?: AzurePullRequestEvent
}

function pullRequestOf(resource: Obj): AzurePullRequestEvent | null {
  const number = resource.pullRequestId
  const branch = branchOfRef(resource.sourceRefName)
  const state = resource.status
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1 || !branch) return null
  if (state !== 'active' && state !== 'completed' && state !== 'abandoned') return null
  return {
    number,
    state,
    branch,
    headSha: commitIdOf(objectOf(resource.lastMergeSourceCommit)?.commitId),
    mergeCommitSha: state === 'completed' ? commitIdOf(objectOf(resource.lastMergeCommit)?.commitId) : null,
    target: branchOfRef(resource.targetRefName),
    ...(objectOf(resource.forkSource) ? { isFromFork: true } : {}),
  }
}

/** Azure DevOps says in the same event that a comment is new or changed; only its times tell which. */
function isEdited(comment: Obj): boolean {
  const [written, changed] = [comment.publishedDate, comment.lastContentUpdatedDate].map((v) => (typeof v === 'string' ? Date.parse(v) : NaN))
  return changed! - written! > 1_000
}

/** The fields the platform reads of an event's body; null for another event, or one without them (the web page's "Test" has a made-up repository). */
export function azureEventOf(eventType: string, body: Obj): AzureEvent | null {
  const resource = objectOf(body.resource)
  const repository = objectOf((eventType === AZURE_COMMENT_EVENT ? objectOf(resource?.pullRequest) : resource)?.repository)
  const repositoryId = textOf(repository?.id, 64)?.toLowerCase()
  if (!resource || !repositoryId || !UUID.test(repositoryId)) return null
  const defaultBranch = branchOfRef(repository?.defaultBranch)
  if (eventType === AZURE_PUSH_EVENT) {
    const updates = Array.isArray(resource.refUpdates) ? resource.refUpdates : []
    const refs = refUpdates(updates.map((u) => ({ name: objectOf(u)?.name, before: objectOf(u)?.oldObjectId, after: objectOf(u)?.newObjectId })), defaultBranch)
    return refs.length > 0 ? { repositoryId, defaultBranch, refs } : null
  }
  if (eventType === AZURE_COMMENT_EVENT) {
    const [comment, pullRequest] = [objectOf(resource.comment), pullRequestOf(objectOf(resource.pullRequest) ?? {})]
    const thread = Number(/\/threads\/(\d{1,12})(?:[/?]|$)/.exec(textOf(objectOf(objectOf(comment?._links)?.threads)?.href) ?? '')?.[1])
    const asks = askedOf(comment?.content)
    if (!pullRequest) return null
    return asks && thread > 0 && typeof comment?.id === 'number' && Number.isSafeInteger(comment.id) && comment.id > 0
      ? { repositoryId, defaultBranch, pullRequest, comment: { id: comment.id, thread, asks, ...(isEdited(comment) ? { edited: true as const } : {}) } }
      : { repositoryId, defaultBranch, pullRequest }
  }
  if (!(AZURE_PULL_REQUEST_EVENTS as readonly string[]).includes(eventType)) return null
  const pullRequest = pullRequestOf(resource)
  return pullRequest ? { repositoryId, defaultBranch, pullRequest } : null
}

/** The pull request of an event of the bus; null for any other event. */
export function azurePullRequestOf(e: Pick<GitEvent, 'provider' | 'event' | 'payload'>): AzurePullRequestEvent | null {
  if (e.provider !== 'azure_devops' || !(AZURE_PULL_REQUEST_EVENTS as readonly string[]).includes(e.event)) return null
  return (e.payload as AzureEvent | null)?.pullRequest ?? null
}
