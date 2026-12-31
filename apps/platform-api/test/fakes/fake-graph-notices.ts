/**
 * The subscriptions of the made-up Microsoft Graph (KNW-7, #2161): "tell me when something in this library, or this list, was changed". `fake-graph.ts` serves them.
 *
 * - https://learn.microsoft.com/graph/api/subscription-post-subscriptions, `…-get`, `…-update`, `…-delete`, `…-list`
 * - https://learn.microsoft.com/graph/change-notifications-delivery-webhooks
 * - https://learn.microsoft.com/graph/change-notifications-lifecycle-events
 * - https://learn.microsoft.com/graph/api/resources/subscription: how long each lasts, and "one subscription per app for a resource and change type"
 *
 * A notice names the library and never what was changed in it.
 */
import { randomUUID } from 'node:crypto'
import { isTakenAddress, NoticePost } from './fake-notices.ts'
import type { SourceAnswer, SourceRequest } from './source-server.ts'

const MINUTE = 60_000
/** Of a `driveItem` and of a `list`. */
const LONGEST = 42_300

export interface GraphSubscription {
  id: string
  /** The app that asked for it. */
  clientId: string
  resource: string
  changeType: string
  notificationUrl: string
  lifecycleNotificationUrl: string | null
  clientState: string | null
  /** Told of rights, too: `Prefer: includesecuritywebhooks`. */
  tellsRights: boolean
  until: number
}
export interface FakeGraphNotices {
  readonly post: NoticePost
  /** Those that have not ended. */
  all(): GraphSubscription[]
  /** Ends one, or all, as Microsoft does when something is wrong with it: with a word to the address, or without one. */
  remove(id?: string, options?: { tells?: boolean }): void
  /** A word about a subscription, such as `reauthorizationRequired` or `missed`. */
  lifecycle(event: string): void
}
interface Around {
  now: () => number
  tenantId: string
  error(status: number, code: string, message: string): SourceAnswer
  /** Null: the app may watch it. */
  refusal(clientId: string, resource: string): SourceAnswer | null
}

export function graphNotices({ now, tenantId, error, refusal }: Around): FakeGraphNotices & { answer(request: SourceRequest, clientId: string, path: string): Promise<SourceAnswer>; changed(resource: string, what?: { rights?: boolean }): void } {
  const post = new NoticePost()
  let subscriptions: GraphSubscription[] = []
  // "Once this time passes, Microsoft Graph deletes the subscription"
  const all = () => (subscriptions = subscriptions.filter((one) => one.until > now()))
  const shown = (one: GraphSubscription) => ({
    '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#subscriptions/$entity', id: one.id, resource: one.resource, applicationId: one.clientId, changeType: one.changeType, clientState: null, notificationUrl: one.notificationUrl,
    lifecycleNotificationUrl: one.lifecycleNotificationUrl, expirationDateTime: new Date(one.until).toISOString(), creatorId: one.clientId, latestSupportedTlsVersion: 'v1_2',
  })
  const invalid = (message: string, status = 400) => error(status, status === 409 ? 'Conflict' : 'ValidationError', message)
  const tell = (url: string, value: object) => post.send({ url, headers: { 'content-type': 'application/json; charset=utf-8', 'client-request-id': randomUUID() }, body: JSON.stringify({ value: [value] }) })
  const about = (one: GraphSubscription) => ({ subscriptionId: one.id, clientState: one.clientState, subscriptionExpirationDateTime: new Date(one.until).toISOString(), tenantId })
  const word = (one: GraphSubscription, lifecycleEvent: string) => void (one.lifecycleNotificationUrl !== null && tell(one.lifecycleNotificationUrl, { ...about(one), lifecycleEvent }))

  function untilOf(value: unknown): number | SourceAnswer {
    const until = typeof value === 'string' ? Date.parse(value) : Number.NaN
    if (Number.isNaN(until)) return invalid('Subscription expiration date is invalid.')
    if (until > now() + LONGEST * MINUTE) return invalid(`Subscription expiration can only be ${LONGEST} minutes in the future.`)
    // "Any value under 45 minutes after the time of the request is automatically set to 45 minutes after the request time"
    return Math.max(until, now() + 45 * MINUTE)
  }
  /** "Your endpoint must respond within 10 seconds … with the decoded validation token as plain text." */
  async function reaches(url: string): Promise<SourceAnswer | null> {
    const token = `Validation: Testing client application reachability for subscription Request-Id: ${randomUUID()} +/&=ä`
    const to = new URL(url)
    to.searchParams.set('validationToken', token)
    const answer = await post.ask({ url: to.href, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: '' })
    if (answer?.status === 200 && answer.body === token && answer.type.startsWith('text/plain')) return null
    return invalid(answer === null ? 'Subscription validation request failed. Notification endpoint is not reachable.' : `Subscription validation request failed. Response must exactly match validationToken query parameter. (${answer.status})`)
  }

  return {
    post,
    all,
    remove(id, { tells = true } = {}) {
      for (const one of all().filter((it) => id === undefined || it.id === id)) {
        if (tells) word(one, 'subscriptionRemoved')
        subscriptions = subscriptions.filter((it) => it !== one)
      }
    },
    lifecycle: (event) => all().forEach((one) => word(one, event)),
    changed(resource, { rights = false } = {}) {
      for (const one of all()) {
        if (one.resource !== resource || (rights && !one.tellsRights)) continue
        tell(one.notificationUrl, { ...about(one), changeType: 'updated', resource: one.resource.slice(1), resourceData: null, id: randomUUID() })
      }
    },
    async answer(request, clientId, path) {
      const mine = all().filter((one) => one.clientId === clientId)
      if (path === '' && request.method === 'GET') return { status: 200, body: { '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#subscriptions', value: mine.map(shown) } }
      const body = (request.body.byteLength > 0 ? JSON.parse(new TextDecoder().decode(request.body)) : {}) as Record<string, unknown>
      if (path === '' && request.method === 'POST') {
        const { changeType, resource, notificationUrl, lifecycleNotificationUrl = null, clientState = null } = body
        if (typeof resource !== 'string' || typeof changeType !== 'string') return invalid('changeType and resource are required.')
        if (changeType !== 'updated') return invalid('Only the change type updated is supported for this resource.')
        if (clientState !== null && (typeof clientState !== 'string' || clientState.length > 128)) return invalid('clientState exceeds the maximum length of 128 characters.')
        if (!isTakenAddress(notificationUrl) || (lifecycleNotificationUrl !== null && !isTakenAddress(lifecycleNotificationUrl))) return invalid('Notification URL must use HTTPS.')
        const until = untilOf(body.expirationDateTime)
        if (typeof until !== 'number') return until
        const refused = refusal(clientId, resource)
        if (refused) return refused
        const taken = () => all().find((one) => one.clientId === clientId && one.resource === resource && one.changeType === changeType)
        const conflict = (one: GraphSubscription) => invalid(`Subscription Id ${one.id} already exists for the requested combination`, 409)
        const before = taken()
        if (before) return conflict(before)
        const problem = await reaches(notificationUrl)
        if (problem) return problem
        const meanwhile = taken()
        if (meanwhile) return conflict(meanwhile)
        const made: GraphSubscription = {
          id: randomUUID(), clientId, resource, changeType, notificationUrl, lifecycleNotificationUrl: lifecycleNotificationUrl as string | null, clientState: clientState as string | null, until,
          tellsRights: (request.headers.prefer ?? '').toLowerCase().includes('includesecuritywebhooks'),
        }
        subscriptions.push(made)
        return { status: 201, body: { ...shown(made), clientState } }
      }
      const one = mine.find(({ id }) => path === `/${id}`)
      if (!one) return error(404, 'ResourceNotFound', 'The object was not found.')
      if (request.method === 'GET') return { status: 200, body: shown(one) }
      if (request.method === 'DELETE') {
        subscriptions = subscriptions.filter((it) => it !== one)
        return { status: 204 }
      }
      if (request.method !== 'PATCH') return error(405, 'invalidRequest', 'The HTTP method is not allowed on this resource.')
      const until = untilOf(body.expirationDateTime)
      if (typeof until !== 'number') return until
      one.until = until
      return { status: 200, body: shown(one) }
    },
  }
}
