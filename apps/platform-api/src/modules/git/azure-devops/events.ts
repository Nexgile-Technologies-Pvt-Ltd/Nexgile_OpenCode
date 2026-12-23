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
 * `azureEventOf` keeps the fields named here and nothing else: no message of a commit, no person, no title. Pure.
 */
import type { GitEvent } from '../event-bus.ts'
import type { GitPush } from '../push.ts'

export const AZURE_PUSH_EVENT = 'git.push'
export const AZURE_PULL_REQUEST_EVENTS = ['git.pullrequest.created', 'git.pullrequest.updated'] as const
/** The events the platform asks for. */
export const AZURE_EVENTS = [AZURE_PUSH_EVENT, ...AZURE_PULL_REQUEST_EVENTS] as const
/** Branches and tags of one push that are read, the default branch first: a mirrored repository moves thousands at once. */
export const AZURE_REFS_MAX = 50

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMMIT = /^[0-9a-f]{40}$/
const HEADS = 'refs/heads/'
const TAGS = 'refs/tags/'

type Obj = Record<string, unknown>
const objectOf = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const textOf = (v: unknown, max = 1024): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)
const branchOf = (ref: unknown): string | null => {
  const r = textOf(ref)
  return r?.startsWith(HEADS) && r.length > HEADS.length ? r.slice(HEADS.length) : null
}

/** A commit id in lower case; `null` for the zeros that stand for "no commit" and for anything else. */
function commitOf(v: unknown): string | null {
  const id = typeof v === 'string' ? v.toLowerCase() : ''
  return COMMIT.test(id) && !/^0+$/.test(id) ? id : null
}

export interface AzureRefUpdate {
  name: string
  before: string | null
  after: string | null
}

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
}

/** What is kept of an event until its job ran. */
export interface AzureEvent {
  /** The repository's id at Azure DevOps. */
  repositoryId: string
  /** The repository's default branch as the event names it. */
  defaultBranch: string | null
  refs?: AzureRefUpdate[]
  pullRequest?: AzurePullRequestEvent
}

function refsOf(resource: Obj, defaultBranch: string | null): AzureRefUpdate[] {
  const out: AzureRefUpdate[] = []
  for (const u of Array.isArray(resource.refUpdates) ? resource.refUpdates : []) {
    const o = objectOf(u)
    const name = textOf(o?.name)
    if (!o || !name || !(name.startsWith(HEADS) || name.startsWith(TAGS))) continue
    const before = commitOf(o.oldObjectId)
    const after = commitOf(o.newObjectId)
    if (before === null && after === null) continue
    const update = { name, before, after }
    if (name === HEADS + defaultBranch) out.unshift(update)
    else out.push(update)
  }
  return out.slice(0, AZURE_REFS_MAX)
}

function pullRequestOf(resource: Obj): AzurePullRequestEvent | null {
  const number = resource.pullRequestId
  const branch = branchOf(resource.sourceRefName)
  const state = resource.status
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1 || !branch) return null
  if (state !== 'active' && state !== 'completed' && state !== 'abandoned') return null
  return {
    number,
    state,
    branch,
    headSha: commitOf(objectOf(resource.lastMergeSourceCommit)?.commitId),
    mergeCommitSha: state === 'completed' ? commitOf(objectOf(resource.lastMergeCommit)?.commitId) : null,
  }
}

/** The fields the platform reads of an event's body; null for another event, or one without them (the web page's "Test" has a made-up repository). */
export function azureEventOf(eventType: string, body: Obj): AzureEvent | null {
  const resource = objectOf(body.resource)
  const repository = objectOf(resource?.repository)
  const repositoryId = textOf(repository?.id, 64)?.toLowerCase()
  if (!resource || !repositoryId || !UUID.test(repositoryId)) return null
  const defaultBranch = branchOf(repository?.defaultBranch)
  if (eventType === AZURE_PUSH_EVENT) {
    const refs = refsOf(resource, defaultBranch)
    return refs.length > 0 ? { repositoryId, defaultBranch, refs } : null
  }
  if (!(AZURE_PULL_REQUEST_EVENTS as readonly string[]).includes(eventType)) return null
  const pullRequest = pullRequestOf(resource)
  return pullRequest ? { repositoryId, defaultBranch, pullRequest } : null
}

/** One push for each branch and tag an event moved, in the shape every subscriber reads (`push.ts`). */
export function azurePushes(event: Pick<AzureEvent, 'refs' | 'defaultBranch'>): GitPush[] {
  return (event.refs ?? []).map(({ name, before, after }) => ({
    branch: name.startsWith(HEADS) ? name.slice(HEADS.length) : null,
    tag: name.startsWith(TAGS) ? name.slice(TAGS.length) : null,
    change: after === null ? 'deleted' : before === null ? 'created' : 'updated',
    // Azure DevOps does not say it: a comparison of the two commits tells
    forced: before !== null && after !== null ? null : false,
    before,
    after,
    files: [],
    complete: false,
    defaultBranch: event.defaultBranch,
  }))
}

/** The pull request of an event of the bus; null for any other event. */
export function azurePullRequestOf(e: Pick<GitEvent, 'provider' | 'event' | 'payload'>): AzurePullRequestEvent | null {
  if (e.provider !== 'azure_devops' || !(AZURE_PULL_REQUEST_EVENTS as readonly string[]).includes(e.event)) return null
  return (e.payload as AzureEvent | null)?.pullRequest ?? null
}
