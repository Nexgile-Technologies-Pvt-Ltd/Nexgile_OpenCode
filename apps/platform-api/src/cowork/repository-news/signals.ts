/**
 * AUT-3: a message of a Git host is a sign to look now (`look.ts`), whatever it says. So nothing of its content has to be trusted or kept but which
 * repository it was about, which part of it, and the commit or the number that it named, for the hosts whose lists do not say it.
 *
 * What each host tells: docs/cloud/start-a-task.md, "Events of a Git host". A host that is not asked to tell something is looked at by the clock.
 */
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { AZURE_COMMENT_EVENT, AZURE_PULL_REQUEST_EVENTS, AZURE_PUSH_EVENT } from '../../modules/git/azure-devops/events.ts'
import { BITBUCKET_CLOUD_EVENTS, BITBUCKET_COMMENT_EVENTS, BITBUCKET_PUSH_EVENTS, BITBUCKET_SERVER_EVENTS, BITBUCKET_STATUS_EVENTS } from '../../modules/git/bitbucket/events.ts'
import { objectOf, type HostEvent, type Obj } from '../../modules/git/ref-updates.ts'
import { isOn } from '../task-starts/env.ts'
import type { TaskTriggersEnv } from '../task-triggers/env.ts'
import { planLook } from './look.ts'
import { numberOf, textOf, type NewsHints, type NewsPart } from './shape.ts'
import { heard } from './store.ts'

export const NEWS_SUBSCRIBER = 'cowork.repository_news'

const GITHUB_PARTS: Readonly<Record<string, readonly NewsPart[]>> = {
  pull_request: ['pulls'],
  pull_request_review: ['pulls'],
  pull_request_review_comment: ['comments'],
  issue_comment: ['comments'],
  check_run: ['checks'],
  check_suite: ['checks'],
  status: ['checks'],
  workflow_run: ['checks'],
  release: ['releases'],
  deployment_status: ['deployments'],
  issues: ['issues'],
}
const GITLAB_PARTS: Readonly<Record<string, readonly NewsPart[]>> = {
  'Merge Request Hook': ['pulls'],
  'Note Hook': ['comments'],
  'Pipeline Hook': ['checks'],
  'Release Hook': ['releases'],
  'Deployment Hook': ['deployments'],
  'Issue Hook': ['issues'],
  'Work Item Hook': ['issues'],
}
const AZURE_PARTS: Readonly<Record<string, readonly NewsPart[]>> = {
  ...Object.fromEntries(AZURE_PULL_REQUEST_EVENTS.map((event) => [event, ['pulls'] as const])),
  [AZURE_COMMENT_EVENT]: ['comments'],
}
const BITBUCKET_PARTS: Readonly<Record<string, readonly NewsPart[]>> = {
  ...Object.fromEntries([...BITBUCKET_CLOUD_EVENTS, ...BITBUCKET_SERVER_EVENTS].map((event) => [event, ['pulls'] as const])),
  ...Object.fromEntries(BITBUCKET_PUSH_EVENTS.map((event) => [event, [] as const])),
  ...Object.fromEntries(BITBUCKET_COMMENT_EVENTS.map((event) => [event, ['comments'] as const])),
  ...Object.fromEntries(BITBUCKET_STATUS_EVENTS.map((event) => [event, ['checks'] as const])),
}
const PARTS: Readonly<Record<GitEvent['provider'], Readonly<Record<string, readonly NewsPart[]>>>> = { github: GITHUB_PARTS, gitlab: GITLAB_PARTS, azure_devops: AZURE_PARTS, bitbucket: BITBUCKET_PARTS }
/** Checks that run, and have not ended: a look now would find nothing. */
const ENDS = new Set(['completed', 'success', 'failure', 'error', 'inactive', undefined, null])

/** What a message is about; null: nothing that a task can hear of. */
export function signOf(e: Pick<GitEvent, 'provider' | 'event' | 'action' | 'payload'>): { parts: readonly NewsPart[]; hints: NewsHints } | null {
  const parts = Object.hasOwn(PARTS[e.provider], e.event) ? PARTS[e.provider][e.event]! : []
  if (parts.length === 0) return null
  const body: Obj = objectOf(e.payload) ?? {}
  const commits: Array<string | null> = []
  const numbers: Array<number | null> = []
  if (e.provider === 'github') {
    if (parts.includes('checks')) {
      if (!ENDS.has(e.event === 'status' ? (textOf(body.state) ?? undefined) : e.action)) return null
      // GitHub's own workflows stand in their list; of another program's checks there is none
      commits.push(e.event === 'workflow_run' ? null : textOf(body.sha) ?? textOf((objectOf(body.check_run) ?? objectOf(body.check_suite))?.head_sha))
    }
  } else if (e.provider === 'gitlab') {
    const about = objectOf(body.object_attributes)
    if (e.event === 'Pipeline Hook' && !['success', 'failed', 'canceled', null].includes(textOf(about?.status))) return null
    if (e.event === 'Deployment Hook' && !['success', 'failed', 'canceled', null].includes(textOf(body.status))) return null
  } else {
    const { pullRequest, commit } = body as Partial<HostEvent>
    numbers.push(numberOf(pullRequest?.number))
    commits.push(textOf(commit))
  }
  return { parts, hints: { commits: commits.filter((c) => c !== null), numbers: numbers.filter((n) => n !== null) } }
}

/** Has the repository looked at where somebody listens to what the message is about; how many looks. */
type SignalsEnv = Pick<TaskTriggersEnv, 'db' | 'queue' | 'now' | 'flags'>
export async function onMessage(env: SignalsEnv, e: GitEvent): Promise<number> {
  const { orgId, repositoryId } = e
  const sign = repositoryId && isOn(env, orgId) ? signOf(e) : null
  if (!repositoryId || !sign) return 0
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const parts = await heard(tx, repositoryId, sign.parts, sign.hints, new Date(env.now()))
      for (const part of parts) await planLook(tx, env, { repositoryId, part }, env.now())
      return parts.length
    },
    { name: 'cowork.repository_heard' },
  )
}

const EVENTS = [...new Set(Object.values(PARTS).flatMap((of) => Object.entries(of).flatMap(([event, parts]) => (parts.length > 0 && event !== AZURE_PUSH_EVENT ? [event] : []))))]
const registered = new WeakMap<GitEventBus, () => void>()
/** Registering again on the same bus replaces the subscription before it (a test that starts platform-api twice in one process). */
export function registerSignals(bus: GitEventBus, envOf: () => SignalsEnv): () => void {
  registered.get(bus)?.()
  const off = bus.subscribe(NEWS_SUBSCRIBER, { events: EVENTS }, async (e) => {
    await onMessage(envOf(), e)
  })
  const remove = () => {
    if (registered.get(bus) !== remove) return
    registered.delete(bus)
    off()
  }
  registered.set(bus, remove)
  return remove
}
