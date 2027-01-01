/** What a Git host tells of the home of a map (USE-9): a push to its branch, or to the branch of the pull request, and that somebody merged or closed it. Both only ask for a look, which reads the repository itself. */
import type { Db, JobQueue } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../../../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS } from '../../../modules/git/host-pull-requests.ts'
import { PUSH_EVENTS, pushOf } from '../../../modules/git/push.ts'
import { closedPullRequest } from '../../../specs/repo-sync/webhook.ts'
import { lookSoon } from './jobs.ts'

export interface HomePushOptions {
  bus: GitEventBus
  db: Pick<Db, 'withOrg'>
  queue: JobQueue
  now: () => number
  isOn: (orgId: string) => boolean
}

export async function noticeAtHome(o: Omit<HomePushOptions, 'bus'>, event: GitEvent): Promise<boolean> {
  const { orgId, repositoryId } = event
  if (!repositoryId || !o.isOn(orgId)) return false
  const closed = closedPullRequest(event)
  const push = closed ? null : pushOf(event)
  // a push without a branch: the host says only that there was one
  if (!closed && !push) return false
  return o.db.withOrg(orgId, (tx) => lookSoon(o, tx, { repositoryId, branch: closed ? closed.branch : push!.branch }), { name: 'company_map_home.noticed' })
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus; again on the same bus it takes the place of the first. Returns the function that ends it. */
export function registerHomePushes(o: HomePushOptions): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe('company_map.home', { events: [...PUSH_EVENTS, 'pull_request', 'Merge Request Hook', ...HOST_PULL_REQUEST_EVENTS] }, async (event) => void (await noticeAtHome(o, event)))
  const remove = () => {
    if (registered.get(o.bus) !== remove) return
    registered.delete(o.bus)
    off()
  }
  registered.set(o.bus, remove)
  return remove
}
