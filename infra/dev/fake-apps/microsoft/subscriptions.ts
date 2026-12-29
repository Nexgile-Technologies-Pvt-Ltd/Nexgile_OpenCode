/**
 * "Tell me when something is new": the subscriptions of the made-up Microsoft Graph (BAS-3, #1982).
 *
 * - https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions
 * - https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks
 * - https://learn.microsoft.com/en-us/graph/change-notifications-lifecycle-events
 * - https://learn.microsoft.com/en-us/graph/outlook-change-notifications-overview (what `$filter` of a resource does)
 *
 * Nothing in a notification is signed. An app knows it by `clientState` only, so the fault `wrong_signature` sends another one, and
 * `old_signature` changes nothing.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { appAddress, BadCommand, partsOf, onlyFields, textIn, type Answer, type Person } from '../core.ts'
import { DEV_ENTRA, GRAPH } from './entra.ts'
import { GraphError, ownerOf, type Area, type GraphBase, type GraphCall, type Owner } from './graph.ts'
import { filterOf } from './odata.ts'

/** Something that can be watched. */
export interface Watchable {
  /** Such as `#Microsoft.Graph.Message`. */
  type: string
  /** The addresses, with `{owner}`, and `{folder}` for a part of it. */
  resources: readonly string[]
  person: readonly string[]
  app: readonly string[]
  /** The longest time a subscription lasts, in minutes. */
  longest: number
  changes: readonly string[]
  /** The part that a name such as `inbox` means, or null when there is none. */
  part?(owner: Owner, name: string): string | null
}
/** How something looks at one moment. */
export interface Moment { part: string; item: Record<string, unknown> }
export interface Changed {
  what: string
  owner: Owner
  before: Moment | null
  after: Moment | null
  id: string
  /** The id that stays when the item is moved. */
  immutable?: string
  /** `Users/{id}/Messages/{id}`, with `{id}` for the id. */
  resource: string
}
export interface Subscriptions extends Area {
  watch(name: string, watchable: Watchable): void
  changed(change: Changed): void
}

interface Subscription {
  id: string
  what: string
  owner: Owner
  part: string | null
  filter: ((item: unknown) => boolean) | null
  resource: string
  changeType: string
  notificationUrl: string
  lifecycleNotificationUrl: string | null
  clientState: string | null
  until: number
  person: Person | null
  immutable: boolean
  /** What waits until the app says yes again: "if the access token is refreshed within 4 hours of expiration, unsent notifications are delivered". */
  held: (() => void)[] | null
}

const MINUTE = 60_000
const invalid = (message: string, status = 400) => new GraphError(status, status === 409 ? 'Conflict' : 'ValidationError', message)

export function createSubscriptions(base: GraphBase): Subscriptions {
  const { around } = base
  const watched = new Map<string, Watchable>()
  let all: Subscription[] = []
  /** So many notifications get lost, as when the service had a disturbance. */
  let lost = 0

  const alive = () => {
    const now = around.now().getTime()
    // "Once this time passes, Microsoft Graph deletes the subscription"
    all = all.filter(s => s.until > now)
    return all
  }
  const shown = (s: Subscription) => ({
    '@odata.context': `${GRAPH}/v1.0/$metadata#subscriptions/$entity`,
    id: s.id, resource: s.resource, applicationId: DEV_ENTRA.connections.clientId, changeType: s.changeType, clientState: null, notificationUrl: s.notificationUrl, notificationQueryOptions: null, lifecycleNotificationUrl: s.lifecycleNotificationUrl,
    expirationDateTime: new Date(s.until).toISOString(), creatorId: s.person ? ownerOf(s.person.key)!.id : DEV_ENTRA.connections.clientId, includeResourceData: null, latestSupportedTlsVersion: 'v1_2', encryptionCertificate: null, encryptionCertificateId: null, notificationUrlAppId: null,
  })
  const mine = (c: GraphCall) => alive().filter(s => s.person?.key === c.person?.key)
  const found = (c: GraphCall): Subscription => {
    const one = mine(c).find(s => s.id === c.at.id)
    if (!one) throw new GraphError(404, 'ResourceNotFound', 'The object was not found.')
    return one
  }

  /** What a resource means, for the one who asks. */
  function read(c: GraphCall, resource: string): Pick<Subscription, 'what' | 'owner' | 'part' | 'filter'> {
    const [path, query] = resource.replace(/^\//, '').replace(/\('([^']*)'\)/g, '/$1').split('?') as [string, string | undefined]
    for (const [what, thing] of watched) {
      for (const pattern of thing.resources) {
        const at = partsOf(path, pattern.replace(/^~/, 'me'), true) ?? partsOf(path, pattern.replace(/^~/, 'users/{owner}'), true)
        if (!at) continue
        if (/^me\//i.test(path) && !c.person) throw invalid('/me request is only valid with delegated authentication flow.')
        const owner = pattern.startsWith('~') ? ownerOf(at.owner ?? c.person?.key) : ownerOf('olivia')
        if (!owner) throw new GraphError(404, 'ResourceNotFound', 'The mailbox was not found.')
        const needs = c.person ? thing.person : thing.app
        // "you can't use the delegated permission Calendars.Read to subscribe to events in another user's mailbox"
        if (!needs.some(p => c.permissions.includes(p)) || (c.person && pattern.startsWith('~') && owner.person?.key !== c.person.key)) throw new GraphError(403, 'ExtensionError', 'Operation: Create; Exception: [Status Code: Forbidden; Reason: Access is denied. Check credentials and try again.]')
        const part = at.folder === undefined ? null : (thing.part?.(owner, at.folder) ?? undefined)
        if (part === undefined) throw new GraphError(404, 'ResourceNotFound', 'The folder was not found.')
        const filter = new URLSearchParams(query ?? '').get('$filter')
        return { what, owner, part, filter: filter ? filterOf(filter) : null }
      }
    }
    throw invalid(`Resource '${resource.slice(0, 200)}' is not supported.`)
  }
  function untilOf(value: unknown, longest: number): number {
    const asked = typeof value === 'string' ? Date.parse(value) : Number.NaN
    if (Number.isNaN(asked)) throw invalid('expirationDateTime is required, and is a time in UTC.')
    const now = around.now().getTime()
    if (asked > now + longest * MINUTE) throw invalid(`Subscription expiration can only be ${longest} minutes in the future.`)
    // "Any value under 45 minutes after the time of the request is automatically set to 45 minutes after the request time"
    return Math.max(asked, now + 45 * MINUTE)
  }
  function addressOf(value: unknown, field: string): string {
    try {
      return appAddress(value, field)
    } catch (error) {
      if (error instanceof BadCommand) throw invalid(`${field} is not valid: ${error.message}`)
      throw error
    }
  }
  /** "Your endpoint must respond within 10 seconds" with the token as plain text. */
  async function validate(url: string): Promise<void> {
    const token = `Validation: Testing client application reachability for subscription Request-Id: ${randomUUID()} +/&=`
    const to = new URL(url)
    to.searchParams.set('validationToken', token)
    const answer = await around.send({ service: 'microsoft', kind: 'subscription/validation', url: to.href, body: '', headers: () => ({ 'content-type': 'text/plain; charset=utf-8' }), timeoutMs: 10_000 })
    if (answer.status === 200 && answer.body === token && (answer.headers['content-type'] ?? '').startsWith('text/plain')) return
    throw invalid(answer.problem === 'timeout' ? 'Subscription validation request timed out.' : answer.problem ? 'Subscription validation request failed. Notification endpoint is not reachable.' : `Subscription validation request failed. Response must exactly match validationToken query parameter, as text/plain with the code 200. HTTP status code is '${answer.status}'.`)
  }

  /** The fault `wrong_signature` puts another clientState in. */
  const deliver = (kind: string, url: string, value: Record<string, unknown>) => {
    const id = randomUUID()
    return around.send({
      service: 'microsoft', kind, url, body: '', timeoutMs: 3000,
      bodyOf: signed => JSON.stringify({ value: [signed === 'wrong' ? { ...value, clientState: 'somebody-else' } : value] }),
      headers: () => ({ 'content-type': 'application/json; charset=utf-8', 'client-request-id': id }),
      again: [10_000, 30_000, 60_000, 5 * MINUTE, 15 * MINUTE, 60 * MINUTE, 160 * MINUTE],
    })
  }
  const lifecycle = (s: Subscription, event: string) => {
    if (s.lifecycleNotificationUrl === null) return false
    const body = { subscriptionId: s.id, subscriptionExpirationDateTime: new Date(s.until).toISOString(), tenantId: DEV_ENTRA.tenantId, clientState: s.clientState, lifecycleEvent: event }
    around.later(() => deliver(`lifecycle/${event}`, s.lifecycleNotificationUrl!, body), 0)
    return true
  }

  const release = (s: Subscription) => {
    const held = s.held ?? []
    s.held = null
    for (const tell of held) tell()
  }

  const WATCHES = ['Mail.ReadBasic', 'Mail.Read', 'Mail.ReadWrite', 'Mail.ReadBasic.All', 'Calendars.Read', 'Calendars.ReadWrite', 'Files.Read', 'Files.Read.All', 'Files.ReadWrite', 'Files.ReadWrite.All', 'Sites.Read.All', 'Sites.ReadWrite.All']
  return {
    speaks: 'outlook',
    watch: (name, watchable) => void watched.set(name, watchable),
    changed(change) {
      const thing = watched.get(change.what)!
      for (const s of alive()) {
        if (s.what !== change.what || s.owner !== change.owner) continue
        const holds = (moment: Moment | null) => moment !== null && (s.part === null || s.part === moment.part) && (s.filter === null || s.filter(moment.item))
        const [was, is] = [holds(change.before), holds(change.after)]
        const kind = was && is ? 'updated' : is ? 'created' : was ? 'deleted' : null
        if (kind === null || !s.changeType.split(',').includes(kind)) continue
        if (lost > 0) {
          lost--
          lifecycle(s, 'missed')
          continue
        }
        const id = s.immutable && change.immutable ? change.immutable : change.id
        const etag = (change.after ?? change.before)!.item['@odata.etag']
        const resource = change.resource.replace('{id}', id)
        const body = {
          id: randomBytes(12).toString('base64url'), subscriptionId: s.id, subscriptionExpirationDateTime: new Date(s.until).toISOString(), clientState: s.clientState, changeType: kind, resource, tenantId: DEV_ENTRA.tenantId,
          resourceData: { '@odata.type': thing.type, '@odata.id': resource, ...(etag === undefined ? {} : { '@odata.etag': etag }), id },
        }
        const tell = () => around.later(() => deliver(`${change.what}/${kind}`, s.notificationUrl, body), 0)
        if (s.held) s.held.push(tell)
        else tell()
      }
    },
    routes: [
      { on: 'GET /subscriptions', person: WATCHES, app: WATCHES, run: c => base.list(c, mine(c).map(shown), { context: 'subscriptions' }) },
      {
        on: 'POST /subscriptions',
        person: WATCHES,
        app: WATCHES,
        async run(c): Promise<Answer> {
          const { changeType, resource, clientState = null, includeResourceData } = c.body
          if (typeof resource !== 'string' || typeof changeType !== 'string') throw invalid('changeType and resource are required.')
          if (includeResourceData === true) throw invalid('The made-up service sends no resource data in a notification: leave includeResourceData out.')
          if (clientState !== null && (typeof clientState !== 'string' || clientState.length > 128)) throw invalid('clientState is a text of at most 128 characters.')
          const what = read(c, resource)
          const thing = watched.get(what.what)!
          const kinds = changeType.split(',').map(kind => kind.trim())
          if (kinds.some(kind => !thing.changes.includes(kind))) throw invalid(`changeType is one or more of ${thing.changes.join(', ')} for this resource.`)
          const until = untilOf(c.body.expirationDateTime, thing.longest)
          const notificationUrl = addressOf(c.body.notificationUrl, 'notificationUrl')
          const lifecycleNotificationUrl = c.body.lifecycleNotificationUrl === undefined || c.body.lifecycleNotificationUrl === null ? null : addressOf(c.body.lifecycleNotificationUrl, 'lifecycleNotificationUrl')
          const once = () => {
            const same = mine(c).find(s => s.resource === resource && s.changeType === kinds.join(','))
            if (same) throw invalid(`Subscription Id ${same.id} already exists for the requested combination`, 409)
          }
          once()
          if (alive().filter(s => s.owner === what.owner && s.what === what.what).length >= 1000) throw new GraphError(403, 'ExtensionError', 'The mailbox has 1,000 subscriptions already.')
          await validate(notificationUrl)
          if (lifecycleNotificationUrl !== null && lifecycleNotificationUrl !== notificationUrl) await validate(lifecycleNotificationUrl)
          // somebody else can have asked for the same while the address was asked
          once()
          const made: Subscription = { ...what, id: randomUUID(), resource, changeType: kinds.join(','), notificationUrl, lifecycleNotificationUrl, clientState, until, person: c.person, immutable: wantsImmutable(c), held: null }
          all.push(made)
          return { status: 201, body: { ...shown(made), clientState } }
        },
      },
      { on: 'GET /subscriptions/{id}', person: WATCHES, app: WATCHES, run: c => base.one(c, shown(found(c))) },
      {
        on: 'PATCH /subscriptions/{id}',
        person: WATCHES,
        app: WATCHES,
        async run(c) {
          const one = found(c)
          const until = c.body.expirationDateTime === undefined ? one.until : untilOf(c.body.expirationDateTime, watched.get(one.what)!.longest)
          if (c.body.notificationUrl !== undefined) {
            const url = addressOf(c.body.notificationUrl, 'notificationUrl')
            await validate(url)
            one.notificationUrl = url
          }
          one.until = until
          // "When you renew your subscription, your access token is also refreshed"
          release(one)
          return base.one(c, shown(one))
        },
      },
      {
        on: 'DELETE /subscriptions/{id}',
        person: WATCHES,
        app: WATCHES,
        run(c) {
          const one = found(c)
          all = all.filter(s => s !== one)
          return { status: 204 }
        },
      },
      {
        on: 'POST /subscriptions/{id}/reauthorize',
        person: WATCHES,
        app: WATCHES,
        run(c) {
          release(found(c))
          return { status: 202 }
        },
      },
    ],
    commands: {
      miss: {
        takes: '`{ "times"?: 1 }` the next notifications of a subscription get lost; an app that gave a lifecycleNotificationUrl hears `missed`',
        run(input) {
          onlyFields(input, 'times')
          const times = input.times ?? 1
          if (typeof times !== 'number' || !Number.isInteger(times) || times < 0) throw new BadCommand('times is a whole number')
          lost = times
          return { lost }
        },
      },
      lifecycle: {
        takes: '`{ "event": "reauthorizationRequired" | "subscriptionRemoved", "id"?: "…" }` of one subscription or of all: it brings nothing until the app says yes again, or it is gone',
        run(input) {
          onlyFields(input, 'event', 'id')
          const event = textIn(input, 'event')
          if (event !== 'reauthorizationRequired' && event !== 'subscriptionRemoved') throw new BadCommand('event is reauthorizationRequired or subscriptionRemoved')
          const which = alive().filter(s => input.id === undefined || s.id === input.id)
          if (which.length === 0) throw new BadCommand('there is no such subscription')
          const told = which.filter(s => lifecycle(s, event)).map(s => s.id)
          if (event === 'subscriptionRemoved') all = all.filter(s => !which.includes(s))
          else for (const s of which) s.held ??= []
          return { subscriptions: which.map(s => s.id), told }
        },
      },
    },
    state: () => ({ subscriptions: alive().map(s => ({ id: s.id, resource: s.resource, change_type: s.changeType, goes_to: s.notificationUrl, until: new Date(s.until).toISOString(), person: s.person?.key ?? null, waits_for_a_yes: s.held?.length ?? null })) }),
    reset() {
      all = []
      lost = 0
    },
  }
}

/** Whether the call wants ids that stay when an item is moved: https://learn.microsoft.com/en-us/graph/outlook-immutable-id */
export const wantsImmutable = (c: Pick<GraphCall, 'call'>): boolean => preferences(c.call.headers.prefer).idtype === 'immutableid'
/** The header `Prefer`: `outlook.timezone="W. Europe Standard Time", IdType="ImmutableId"`. Names and values in small letters. */
export function preferences(header: string | undefined): Record<string, string> {
  return Object.fromEntries([...(header ?? '').matchAll(/([\w.-]+)\s*(?:=\s*(?:"([^"]*)"|([^\s,;]+)))?/g)].map(([, name, quoted, plain]) => [name!.toLowerCase(), (quoted ?? plain ?? '').toLowerCase()]))
}
