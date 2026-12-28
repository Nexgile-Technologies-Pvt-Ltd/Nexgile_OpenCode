/**
 * Pub/Sub as far as Gmail needs it (BAS-3, #1982): topics, who may write to them, and subscriptions that push a message to the
 * app or keep it until the app asks.
 *
 * - https://cloud.google.com/pubsub/docs/push and https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions
 * - https://cloud.google.com/pubsub/docs/reference/rest/v1/projects.subscriptions/pull
 * - https://cloud.google.com/pubsub/docs/reference/error-codes
 */
import { randomBytes } from 'node:crypto'
import { appAddress, BadCommand, isRecord, onlyFields, textIn, type Refusal } from '../core.ts'
import { jwtOf, keys } from '../oauth.ts'
import { DEV_GOOGLE, googleId } from './accounts.ts'
import { GoogleError, invalid, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import { ACCOUNTS_HOST } from './identity.ts'
import { scopesOf } from './scopes.ts'

export const PUBSUB_HOST = 'pubsub.googleapis.com'
const DOCS = 'https://cloud.google.com/pubsub/docs'
/** The account in whose name Gmail writes to a topic. */
export const GMAIL_WRITER = 'serviceAccount:gmail-api-push@system.gserviceaccount.com'
const SCOPES = scopesOf('pubsub', 'cloud-platform')
/** "Pub/Sub … retries with exponential backoff" from 10 to 600 seconds. */
const AGAIN = [10_000, 20_000, 40_000, 80_000, 160_000, 320_000, 600_000]
const WEEK = 7 * 86_400_000

interface Topic { name: string; writers: string[] }
interface Held { id: string; data: string; attributes: Record<string, string>; at: string; ack: string | null; until: number; times: number }
interface Subscription { name: string; topic: string; push: { url: string; audience: string | null; email: string | null } | null; deadline: number; held: Held[] }

export interface PubSub extends Api {
  /** Whether Gmail may write to a topic: https://developers.google.com/workspace/gmail/api/guides/push#grant_publish_rights_on_your_topic */
  look(topic: string): 'fine' | 'no_topic' | 'no_right'
  publish(topic: string, data: Record<string, unknown>): void
}

export function createPubSub(base: Base): PubSub {
  const { around } = base
  let topics = new Map<string, Topic>()
  let subscriptions = new Map<string, Subscription>()
  let count = 0

  const missing = (name: string) => new GoogleError(404, 'notFound', `Resource not found (resource=${name.split('/').at(-1)!.slice(0, 80)}).`)
  const nameOf = (c: GoogleCall, kind: 'topics' | 'subscriptions') => `projects/${c.at.project}/${kind}/${c.at.name}`
  /** Only the service account in its own name: a person has no right in the project. */
  function mine(c: GoogleCall): void {
    if (c.at.project !== DEV_GOOGLE.project || c.account.kind !== 'service') throw new GoogleError(403, 'forbidden', 'User not authorized to perform this action.')
  }
  const topicOf = (c: GoogleCall) => {
    const found = topics.get(nameOf(c, 'topics'))
    if (!found) throw missing(nameOf(c, 'topics'))
    return found
  }
  const subscriptionOf = (c: GoogleCall) => {
    const found = subscriptions.get(nameOf(c, 'subscriptions'))
    if (!found) throw missing(nameOf(c, 'subscriptions'))
    return found
  }
  const named = (name: string) => {
    if (!/^[A-Za-z][A-Za-z0-9\-_.~+%]{2,254}$/.test(name) || name.startsWith('goog')) throw invalid(`Invalid resource name given (name=${name.slice(0, 80)}). Refer to https://cloud.google.com/pubsub/docs/pubsub-basics#resource_names for more information.`)
  }
  function pushOf(value: unknown): Subscription['push'] {
    if (value === undefined || value === null) return null
    if (!isRecord(value)) throw invalid('pushConfig is a record.')
    if (value.pushEndpoint === undefined || value.pushEndpoint === '') return null
    let url: string
    try {
      url = appAddress(value.pushEndpoint, 'pushEndpoint')
    } catch (error) {
      throw invalid(`Invalid push endpoint given (endpoint=${String(value.pushEndpoint).slice(0, 120)}). ${(error as Error).message}`)
    }
    const token = isRecord(value.oidcToken) ? value.oidcToken : null
    if (token && typeof token.serviceAccountEmail !== 'string') throw invalid('oidcToken has the address of a service account in serviceAccountEmail.')
    return { url, email: (token?.serviceAccountEmail as string | undefined) ?? null, audience: token ? (typeof token.audience === 'string' && token.audience !== '' ? token.audience : url) : null }
  }
  const shown = (s: Subscription) => ({
    name: s.name, topic: topics.has(s.topic) ? s.topic : '_deleted-topic_', pushConfig: s.push ? { pushEndpoint: s.push.url, ...(s.push.email ? { oidcToken: { serviceAccountEmail: s.push.email, audience: s.push.audience } } : {}) } : {},
    ackDeadlineSeconds: s.deadline, messageRetentionDuration: '604800s', expirationPolicy: { ttl: '2678400s' }, state: 'ACTIVE',
  })

  const wire = (m: Held) => ({ data: m.data, ...(Object.keys(m.attributes).length > 0 ? { attributes: m.attributes } : {}), messageId: m.id, publishTime: m.at })
  function push(s: Subscription, m: Held): Promise<unknown> {
    const to = s.push!
    const body = JSON.stringify({ message: { ...wire(m), message_id: m.id, publish_time: m.at }, subscription: s.name })
    return around.send({
      service: 'google', kind: 'pubsub/push', url: to.url, body, timeoutMs: Math.min(s.deadline * 1000, 10_000), again: AGAIN,
      headers(signed): Record<string, string> {
        if (!to.email) return { 'content-type': 'application/json' }
        const seconds = Math.floor(around.now().getTime() / 1000) - (signed === 'old' ? 7200 : 0)
        const claims = { aud: to.audience, azp: googleId(to.email), email: to.email, email_verified: true, iat: seconds, exp: seconds + 3600, iss: around.at(ACCOUNTS_HOST), sub: googleId(to.email) }
        return { 'content-type': 'application/json', 'authorization': `Bearer ${jwtOf(signed === 'wrong' ? keys().wrong : keys().right, claims, keys().right.kid)}` }
      },
    })
  }
  function publish(topic: string, data: string, attributes: Record<string, string>): string {
    const id = String(17_000_000_000_000 + ++count)
    for (const s of subscriptions.values()) {
      if (s.topic !== topic) continue
      const held: Held = { id, data, attributes, at: around.now().toISOString(), ack: null, until: 0, times: 0 }
      if (s.push) around.later(() => push(s, held), 0)
      else s.held.push(held)
    }
    return id
  }
  /** What waits: neither given out and still being worked on, nor older than 7 days. */
  const waiting = (s: Subscription) => {
    const now = around.now().getTime()
    s.held = s.held.filter(m => now - Date.parse(m.at) < WEEK)
    return s.held.filter(m => m.ack === null || m.until <= now)
  }
  const acks = (c: GoogleCall): string[] => {
    const ids = c.body.ackIds
    if (!Array.isArray(ids) || ids.length === 0 || ids.some(id => typeof id !== 'string')) throw invalid('No ack ids specified.')
    if (ids.length > 2500) throw invalid('Too many ack ids: at most 2500.')
    return ids as string[]
  }

  const T = '/v1/projects/{project}/topics/{*name}'
  const S = '/v1/projects/{project}/subscriptions/{*name}'
  const ONE = { scopes: SCOPES }
  const routes: Route[] = [
    {
      on: `PUT ${T}`, ...ONE,
      run(c) {
        mine(c)
        named(c.at.name!)
        const name = nameOf(c, 'topics')
        if (topics.has(name)) throw new GoogleError(409, 'alreadyExists', `Resource already exists in the project (resource=${c.at.name}).`)
        topics.set(name, { name, writers: [] })
        return { status: 200, body: { name } }
      },
    },
    { on: `GET ${T}`, ...ONE, run: c => (mine(c), { status: 200, body: { name: topicOf(c).name } }) },
    { on: `DELETE ${T}`, ...ONE, run: c => (mine(c), topics.delete(topicOf(c).name), { status: 200, body: {} }) },
    { on: `GET ${T}:getIamPolicy`, ...ONE, run: c => (mine(c), { status: 200, body: { version: 1, etag: 'BwXhqDEKs1s=', bindings: [{ role: 'roles/pubsub.publisher', members: topicOf(c).writers }] } }) },
    {
      on: `POST ${T}:setIamPolicy`, ...ONE, body: ['policy', 'updateMask'],
      run(c) {
        mine(c)
        const topic = topicOf(c)
        const bindings = isRecord(c.body.policy) && Array.isArray(c.body.policy.bindings) ? c.body.policy.bindings.filter(isRecord) : null
        if (!bindings) throw invalid('policy has bindings: [{ role, members }].')
        topic.writers = bindings.filter(b => b.role === 'roles/pubsub.publisher').flatMap(b => (Array.isArray(b.members) ? b.members.map(String) : []))
        return { status: 200, body: { version: 1, etag: 'BwXhqDEKs1s=', bindings } }
      },
    },
    {
      on: `POST ${T}:publish`, ...ONE, body: ['messages'],
      run(c) {
        mine(c)
        const topic = topicOf(c)
        const messages = Array.isArray(c.body.messages) ? c.body.messages.filter(isRecord) : []
        if (messages.length === 0) throw invalid('The value for message_count is too small. You passed 0 in the request, but the minimum value is 1.')
        if (messages.some(m => !m.data && !m.attributes)) throw invalid('One or more messages in the publish request is empty. Each message must contain either non-empty data, or at least one attribute.')
        return { status: 200, body: { messageIds: messages.map(m => publish(topic.name, typeof m.data === 'string' ? m.data : '', isRecord(m.attributes) ? (m.attributes as Record<string, string>) : {})) } }
      },
    },
    {
      on: `PUT ${S}`, ...ONE, body: ['name', 'topic', 'pushConfig', 'ackDeadlineSeconds', 'messageRetentionDuration', 'expirationPolicy', 'retryPolicy', 'labels'],
      run(c) {
        mine(c)
        named(c.at.name!)
        const name = nameOf(c, 'subscriptions')
        if (subscriptions.has(name)) throw new GoogleError(409, 'alreadyExists', `Resource already exists in the project (resource=${c.at.name}).`)
        if (typeof c.body.topic !== 'string') throw invalid('topic is required.')
        if (!topics.has(c.body.topic)) throw missing(c.body.topic)
        const deadline = c.body.ackDeadlineSeconds ?? 10
        if (typeof deadline !== 'number' || !Number.isInteger(deadline) || (deadline !== 0 && (deadline < 10 || deadline > 600))) throw invalid('Invalid ack deadline given (seconds): it is between 10 and 600.')
        const made: Subscription = { name, topic: c.body.topic, push: pushOf(c.body.pushConfig), deadline: deadline || 10, held: [] }
        subscriptions.set(name, made)
        return { status: 200, body: shown(made) }
      },
    },
    { on: `GET ${S}`, ...ONE, run: c => (mine(c), { status: 200, body: shown(subscriptionOf(c)) }) },
    { on: `DELETE ${S}`, ...ONE, run: c => (mine(c), subscriptions.delete(subscriptionOf(c).name), { status: 200, body: {} }) },
    {
      on: `POST ${S}:modifyPushConfig`, ...ONE, body: ['pushConfig'],
      run(c) {
        mine(c)
        subscriptionOf(c).push = pushOf(c.body.pushConfig)
        return { status: 200, body: {} }
      },
    },
    {
      on: `POST ${S}:pull`, ...ONE, body: ['maxMessages', 'returnImmediately'],
      run(c) {
        mine(c)
        const s = subscriptionOf(c)
        if (s.push) throw new GoogleError(400, 'failedPrecondition', 'This method is not supported for this subscription type (push).', { state: 'FAILED_PRECONDITION' })
        const most = c.body.maxMessages
        if (typeof most !== 'number' || !Number.isInteger(most) || most < 1) throw invalid('The value for max_messages is too small. You passed 0 in the request, but the minimum value is 1.')
        const given = waiting(s).slice(0, Math.min(most, c.call.pageSize ?? 1000))
        for (const m of given) {
          m.ack = `made-up-ack-${randomBytes(18).toString('base64url')}`
          m.until = around.now().getTime() + s.deadline * 1000
          m.times++
        }
        return { status: 200, body: given.length > 0 ? { receivedMessages: given.map(m => ({ ackId: m.ack, message: wire(m) })) } : {} }
      },
    },
    {
      // "An ack id that ran out … the request may succeed, but the message may be delivered again"
      on: `POST ${S}:acknowledge`, ...ONE, body: ['ackIds'],
      run(c) {
        mine(c)
        const s = subscriptionOf(c)
        const ids = acks(c)
        const now = around.now().getTime()
        s.held = s.held.filter(m => !(m.ack !== null && ids.includes(m.ack) && m.until > now))
        return { status: 200, body: {} }
      },
    },
    {
      on: `POST ${S}:modifyAckDeadline`, ...ONE, body: ['ackIds', 'ackDeadlineSeconds'],
      run(c) {
        mine(c)
        const s = subscriptionOf(c)
        const ids = acks(c)
        const more = c.body.ackDeadlineSeconds
        if (typeof more !== 'number' || !Number.isInteger(more) || more < 0 || more > 600) throw invalid('Invalid ack deadline given (seconds): it is between 0 and 600.')
        for (const m of s.held) if (m.ack !== null && ids.includes(m.ack)) m.until = around.now().getTime() + more * 1000
        return { status: 200, body: {} }
      },
    },
  ]

  return {
    name: 'pubsub',
    hosts: [PUBSUB_HOST],
    errors: 'state',
    routes,
    look: name => (!topics.has(name) ? 'no_topic' : topics.get(name)!.writers.includes(GMAIL_WRITER) ? 'fine' : 'no_right'),
    publish: (topic, data) => void publish(topic, Buffer.from(JSON.stringify(data)).toString('base64'), {}),
    commands: {
      topic: {
        takes: '{ "name": "mail", "gmail_may_write"?: false, "push_to"?: "http://127.0.0.1:4150/…", "audience"?: "…", "unsigned"?: true }: a topic to which Gmail may write, with a subscription of the same name. With `push_to` it sends each message there with a signed token, without it the messages wait until the app asks (pull)',
        run(input) {
          onlyFields(input, 'name', 'gmail_may_write', 'push_to', 'audience', 'unsigned')
          const name = textIn(input, 'name')
          if (!/^[A-Za-z][\w\-.~+%]{2,254}$/.test(name)) throw new BadCommand('name has 3 to 255 letters, digits and -_.~+%, and begins with a letter')
          const topic = `projects/${DEV_GOOGLE.project}/topics/${name}`
          const subscription = `projects/${DEV_GOOGLE.project}/subscriptions/${name}`
          topics.set(topic, { name: topic, writers: input.gmail_may_write === false ? [] : [GMAIL_WRITER] })
          const url = input.push_to === undefined ? null : appAddress(input.push_to, 'push_to')
          subscriptions.set(subscription, { name: subscription, topic, deadline: 10, held: [], push: url === null ? null : { url, email: input.unsigned === true ? null : DEV_GOOGLE.pushAccount, audience: input.unsigned === true ? null : textIn(input, 'audience', url) } })
          return { topic, subscription, pushed_to: url, signed_by: url === null || input.unsigned === true ? null : DEV_GOOGLE.pushAccount }
        },
      },
    },
    state: () => ({
      topics: [...topics.values()].map(t => ({ name: t.name, gmail_may_write: t.writers.includes(GMAIL_WRITER) })),
      subscriptions: [...subscriptions.values()].map(s => ({ name: s.name, topic: s.topic, push_to: s.push?.url ?? null, waiting: s.held.map(m => ({ id: m.id, times_given: m.times, data: Buffer.from(m.data, 'base64').toString() })) })),
    }),
    reset() {
      topics = new Map()
      subscriptions = new Map()
      count = 0
    },
  }
}
export const PUBSUB_FOLLOWS = [`${DOCS}/push`, `${DOCS}/authenticate-push-subscriptions`, `${DOCS}/pull`, `${DOCS}/reference/error-codes`]
export const PUBSUB_REFUSALS: readonly Refusal[] = [
  { what: 'A person, or the service account for somebody, at Pub/Sub', answer: '403 PERMISSION_DENIED', document: `${DOCS}/access-control` },
  { what: 'A topic or a subscription that is not there, and one that is there already', answer: '404 NOT_FOUND and 409 ALREADY_EXISTS', document: `${DOCS}/reference/error-codes` },
  { what: 'Asking a subscription that pushes', answer: '400 FAILED_PRECONDITION', document: `${DOCS}/reference/error-codes` },
  { what: 'A message that the app did not acknowledge', answer: 'it comes again: pushed after 10 seconds and then ever later, asked for after its deadline', document: `${DOCS}/push#receive_push` },
]
