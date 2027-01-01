/**
 * What a Git host tells of pull requests (PRQ-4): a new one, new commits, a review, a check. It is only noted, for repositories whose open ones were read before;
 * the next one who looks at the list or at the page has it read again.
 */
import type { Db } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS } from '../modules/git/host-pull-requests.ts'
import { PR_SYNC_EVENTS, pullRequestNumbersOf, statusBranchesOf } from '../specs/github/pr-sync.ts'
import { changedAtHost } from './store.ts'

const SUBSCRIBER = 'pull_requests.changes'
const EVENTS = [...PR_SYNC_EVENTS.filter((e) => !e.startsWith('installation')), 'Merge Request Hook', ...HOST_PULL_REQUEST_EVENTS] as const

export interface PullRequestEventsOptions {
  bus: GitEventBus
  db: Pick<Db, 'withOrg'>
  now: () => number
  isOn: (orgId: string) => boolean
}

/** Every action of GitHub's `pull_request` counts: also that somebody was asked to look, which the work items that follow one leave out. */
function numbersOf(event: GitEvent): number[] {
  if (event.provider !== 'github' || event.event !== 'pull_request') return pullRequestNumbersOf(event)
  const number = (event.payload as { pull_request?: { number?: unknown } } | null)?.pull_request?.number
  return typeof number === 'number' && Number.isInteger(number) && number > 0 ? [number] : []
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus; again on the same bus it takes the place of the first. Returns the function that ends it. */
export function registerPullRequestEvents(o: PullRequestEventsOptions): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(SUBSCRIBER, { events: EVENTS }, async (event: GitEvent) => {
    const { orgId, repositoryId } = event
    if (!repositoryId || !o.isOn(orgId)) return
    const numbers = numbersOf(event)
    // `status` names the branches of a commit
    const branches = event.event === 'status' ? statusBranchesOf(event.payload) : []
    if (numbers.length + branches.length === 0) return
    await o.db.withOrg(orgId, (tx) => changedAtHost(tx, repositoryId, { numbers, branches }, new Date(o.now())), { name: 'pull_requests.changed' })
  })
  const remove = () => {
    if (registered.get(o.bus) !== remove) return
    off()
    registered.delete(o.bus)
  }
  registered.set(o.bus, remove)
  return remove
}
