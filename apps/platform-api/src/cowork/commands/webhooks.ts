/**
 * DOR-9: the commands' subscriber of the Git event bus (worker role, where the jobs of the webhooks run). A new comment whose first line is a command to us
 * enqueues `cowork.comment_command`, with ids and a hash of what it says: that job reads the comment again and decides, and begins nothing when it says something
 * else by then. A comment that is changed later starts nothing, at no host.
 * A pull request that is closed or merged ends what commands started on it: nobody needs the work any more.
 */
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { AZURE_COMMENT_EVENT } from '../../modules/git/azure-devops/events.ts'
import { BITBUCKET_COMMENT_EVENTS } from '../../modules/git/bitbucket/events.ts'
import { askingNoteOf, GITLAB_NOTE_EVENT } from '../../modules/git/gitlab-note.ts'
import { HOST_PULL_REQUEST_EVENTS, hostPullRequestOf } from '../../modules/git/host-pull-requests.ts'
import { askedOf, objectOf, type HostEvent } from '../../modules/git/ref-updates.ts'
import { azureCommentId } from '../../review/hosts/azure-devops.ts'
import { stopAtDoor } from '../threads/service.ts'
import { hasEnded, readThreadRow } from '../threads/store.ts'
import type { CommandsEnv } from './job.ts'
import { saidThen } from './read.ts'
import { enqueueCommand, threadsAtWork, type CommentPlace } from './store.ts'

export const COMMANDS_SUBSCRIBER = 'dor-9.comment_commands'
const GITLAB_EVENT = 'Merge Request Hook'
const EVENTS = ['issue_comment', 'pull_request_review_comment', 'pull_request_review', 'pull_request', GITLAB_NOTE_EVENT, GITLAB_EVENT, AZURE_COMMENT_EVENT, ...BITBUCKET_COMMENT_EVENTS, ...HOST_PULL_REQUEST_EVENTS] as const

type Env = Pick<CommandsEnv, 'db' | 'enabled' | 'logger'>
interface Said {
  number: number
  place: CommentPlace
  id: number
  /** What it says now, where somebody else may change it (`saidThen`). */
  said?: string | undefined
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0

/** The comment of an event that asks something of us (exported for tests). */
export function saidIn(e: Pick<GitEvent, 'provider' | 'event' | 'action' | 'payload'>): Said | null {
  if (e.provider === 'github') return gitHubSaid(e)
  if (e.provider === 'gitlab') {
    const note = askingNoteOf(e.event, e.payload)
    if (!note || note.edited) return null
    const sent = objectOf(objectOf(e.payload)?.object_attributes)
    // a relay passes on no more than the first line, and not who wrote it
    return { number: note.mergeRequest, place: 'talk', id: note.id, said: saidThen(String(sent?.note), sent?.author_id !== undefined) }
  }
  if (e.event !== AZURE_COMMENT_EVENT && !(BITBUCKET_COMMENT_EVENTS as readonly string[]).includes(e.event)) return null
  const { pullRequest, comment } = (e.payload ?? {}) as Partial<HostEvent>
  if (!pullRequest || !comment || comment.edited || (e.provider === 'azure_devops' && comment.thread === undefined)) return null
  return { number: pullRequest.number, place: 'talk', id: comment.thread === undefined ? comment.id : azureCommentId(comment.thread, comment.id) }
}

const GITHUB_KINDS: Readonly<Record<string, { action: string; field: 'comment' | 'review'; place: CommentPlace }>> = {
  issue_comment: { action: 'created', field: 'comment', place: 'talk' },
  pull_request_review_comment: { action: 'created', field: 'comment', place: 'line' },
  pull_request_review: { action: 'submitted', field: 'review', place: 'review' },
}

function gitHubSaid(e: Pick<GitEvent, 'event' | 'action' | 'payload'>): Said | null {
  const kind = Object.hasOwn(GITHUB_KINDS, e.event) ? GITHUB_KINDS[e.event]! : null
  const body = objectOf(e.payload)
  if (!kind || e.action !== kind.action || !body) return null
  const [comment, issue, pr] = [objectOf(body[kind.field]), objectOf(body.issue), objectOf(body.pull_request)]
  const number = kind.place === 'talk' ? (issue?.pull_request ? issue.number : null) : pr?.number
  if (!comment || !isNumber(comment.id) || !isNumber(number) || objectOf(comment.user)?.type !== 'User') return null
  return askedOf(comment.body) ? { number, place: kind.place, id: comment.id, said: saidThen(String(comment.body), true) } : null
}

/** The number of a pull request that an event says is closed or merged (exported for tests). */
export function closedIn(e: Pick<GitEvent, 'provider' | 'event' | 'action' | 'payload'>): number | null {
  const body = objectOf(e.payload)
  if (e.provider === 'github') {
    const number = e.event === 'pull_request' && e.action === 'closed' ? objectOf(body?.pull_request)?.number : null
    return isNumber(number) ? number : null
  }
  if (e.provider === 'gitlab') {
    const about = e.event === GITLAB_EVENT ? objectOf(body?.object_attributes) : null
    return about && (about.state === 'closed' || about.state === 'merged') && isNumber(about.iid) ? about.iid : null
  }
  const pr = hostPullRequestOf(e as GitEvent)
  return pr && pr.state !== 'open' ? pr.number : null
}

/** The work for one delivery (exported for tests): how much it enqueued or stopped. */
export async function handleCommandDelivery(env: Env, e: GitEvent): Promise<number> {
  const { orgId, repositoryId } = e
  if (!repositoryId) return 0
  const said = saidIn(e)
  if (said) {
    if (!env.enabled(orgId)) return 0
    await enqueueCommand(env, orgId, { repositoryId, prNumber: said.number, place: said.place, commentId: said.id, ...(said.said ? { said: said.said } : {}) })
    return 1
  }
  // also with the switch off: what was started before ends all the same
  const closed = closedIn(e)
  return closed === null ? 0 : endWork(env, orgId, repositoryId, closed, e.deliveryId)
}

async function endWork(env: Env, orgId: string, repositoryId: string, prNumber: number, deliveryId: string): Promise<number> {
  return env.db.withOrg(orgId, async (tx) => {
    let n = 0
    for (const id of await threadsAtWork(tx, { repositoryId, prNumber, conversation: null })) {
      const thread = await readThreadRow(tx, id, { lock: true })
      if (!thread || hasEnded(thread)) continue
      await stopAtDoor(tx, thread, { webhook: deliveryId }, 'The pull request was closed while it worked.')
      n++
    }
    return n
  }, { name: 'comment_commands.closed' })
}

/** Subscribes to the bus (worker role). Returns the function that removes the subscription. */
export function subscribeCommandDeliveries(bus: GitEventBus, env: () => Env): () => void {
  return bus.subscribe(COMMANDS_SUBSCRIBER, { events: [...EVENTS] }, async (e) => {
    await handleCommandDelivery(env(), e)
  })
}
