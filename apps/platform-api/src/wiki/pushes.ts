/**
 * What a Git host tells of a repository with a wiki (docs/cloud/repository-wiki.md): a push to its default branch sets the time at
 * which the pages are looked at again, as soon as their setting allows it; and the pull request with the Markdown files was merged or closed.
 */
import type { Db } from '@nexgile/db'
import type { WikiPace } from '@nexgile/platform-client'
import type { GitEvent, GitEventBus } from '../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS } from '../modules/git/host-pull-requests.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushOf } from '../modules/git/push.ts'
import { closedPullRequest } from '../specs/repo-sync/webhook.ts'
import { lastRun, lookAgain, pullRequestEnded, repositoryById, wikiById } from './store.ts'

export const WIKI_GIT_SUBSCRIBER = 'wiki.git'

const HOUR_MS = 3_600_000
/** So long there is at least between two looks. */
export const PACE_MS: Readonly<Record<WikiPace, number>> = { push: 0, hour: HOUR_MS, day: 24 * HOUR_MS, week: 7 * 24 * HOUR_MS }

export interface WikiPushOptions {
  bus: GitEventBus
  db: Pick<Db, 'withOrg'>
  now: () => number
  isOn: (orgId: string) => boolean
}

export async function followGit(o: Omit<WikiPushOptions, 'bus'>, event: GitEvent): Promise<void> {
  const { orgId, repositoryId } = event
  if (!repositoryId || !o.isOn(orgId)) return
  const closed = closedPullRequest(event)
  if (closed) return o.db.withOrg(orgId, (tx) => pullRequestEnded(tx, repositoryId, closed.number, closed.merged ? 'merged' : 'closed'), { name: 'wiki.pull_request' })
  const push = pushOf(event)
  if (!push || push.branch === null) return
  await o.db.withOrg(orgId, async (tx) => {
    const wiki = await wikiById(tx, repositoryId)
    if (!wiki?.isOn) return
    const commit = defaultBranchCommit(push, (await repositoryById(tx, repositoryId))?.defaultBranch ?? null)
    if (!commit) return
    // the pages are at this commit already, and no run is about to put them at another
    if (commit === wiki.commit && (await lastRun(tx, repositoryId))?.endedAt) return
    const now = o.now()
    await lookAgain(tx, repositoryId, new Date(Math.max(now, (wiki.checkedAt?.getTime() ?? 0) + PACE_MS[wiki.pace])), true)
  }, { name: 'wiki.push' })
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus; again on the same bus it takes the place of the first. Returns the function that ends it. */
export function registerWikiGit(o: WikiPushOptions): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(WIKI_GIT_SUBSCRIBER, { events: [...PUSH_EVENTS, 'pull_request', 'Merge Request Hook', ...HOST_PULL_REQUEST_EVENTS] }, (event) => followGit(o, event))
  const remove = () => {
    if (registered.get(o.bus) !== remove) return
    off()
    registered.delete(o.bus)
  }
  registered.set(o.bus, remove)
  return remove
}
