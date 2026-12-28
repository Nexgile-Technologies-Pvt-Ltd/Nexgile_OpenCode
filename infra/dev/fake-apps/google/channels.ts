/**
 * Notification channels of the made-up Calendar and Drive (BAS-3, #1982): "something changed here", without saying what.
 *
 * - https://developers.google.com/workspace/calendar/api/guides/push
 * - https://developers.google.com/workspace/drive/api/guides/push
 */
import { createHash } from 'node:crypto'
import { appAddress, type Refusal } from '../core.ts'
import type { Account } from './accounts.ts'
import { GOOGLE_DOCS, GoogleError, invalid, type Base, type GoogleCall } from './base.ts'

interface Channel { api: string; id: string; resource: string; resourceId: string; uri: string; address: string; token: string | null; until: number; by: Account; service: boolean; count: number }
export interface Channels {
  /** The body of a `watch`. `longest`: how long a channel lives at most, `usual`: when the app says nothing. */
  open(c: GoogleCall, resource: string, uri: string, lasts: { usual: number; longest: number }): Record<string, unknown>
  /** Tells every channel on this resource. */
  tell(resource: string, state: string, more?: Record<string, string>): void
  stop(c: GoogleCall): void
  state(): unknown
  reset(): void
}
/** The names of a body of `watch` and `channels.stop`. */
export const CHANNEL_BODY = ['id', 'type', 'address', 'token', 'expiration', 'params', 'payload', 'kind', 'resourceId', 'resourceUri']
/** "returns 500, 502, 503, or 504, … retries with exponential backoff" */
const AGAIN = [10_000, 30_000, 60_000, 5 * 60_000, 15 * 60_000]

export function createChannels(base: Base, api: string): Channels {
  const { around } = base
  let all: Channel[] = []
  const alive = () => (all = all.filter(channel => channel.until > around.now().getTime()))

  function send(channel: Channel, state: string, more: Record<string, string> = {}): void {
    // "Each subsequent notification for this channel has a larger number, but the numbers aren't sequential"
    channel.count += state === 'sync' ? 1 : 1 + (around.next() % 3)
    const number = String(channel.count)
    around.later(() => around.send({
      service: 'google', kind: `${api}/${state}`, url: channel.address, body: '', timeoutMs: 10_000, again: AGAIN,
      stops: answer => answer.status !== 0 && ![500, 502, 503, 504].includes(answer.status),
      headers: signed => ({
        'content-type': 'application/json; utf-8', 'x-goog-channel-id': channel.id, 'x-goog-message-number': number, 'x-goog-resource-id': channel.resourceId, 'x-goog-resource-state': state, 'x-goog-resource-uri': channel.uri,
        'x-goog-channel-expiration': new Date(channel.until).toUTCString(), ...(channel.token === null ? {} : { 'x-goog-channel-token': signed === 'wrong' ? 'somebody-else' : channel.token }), ...more,
      }),
    }), 0)
  }

  return {
    open(c, resource, uri, { usual, longest }) {
      const { id, type, address, token = null, expiration, params } = c.body
      if (typeof id !== 'string' || !/^[A-Za-z0-9\-_+/=]{1,64}$/.test(id)) throw invalid('Channel id is required and has at most 64 characters of A-Z, a-z, 0-9 and -_+/=', { domain: 'global' })
      if (type !== 'web_hook' && type !== 'webhook') throw new GoogleError(400, 'invalidArgument', 'Unknown channel type: it is web_hook.')
      if (token !== null && (typeof token !== 'string' || token.length > 256)) throw invalid('Channel token has at most 256 characters.')
      let url: string
      try {
        url = appAddress(address, 'address')
      } catch (error) {
        throw new GoogleError(400, 'push.webhookUrlNotHttps', `WebHook callback must be HTTPS: ${String(address).slice(0, 200)} (${(error as Error).message})`)
      }
      if (alive().some(channel => channel.id === id)) throw new GoogleError(400, 'channelIdNotUnique', `Channel id ${id} not unique`)
      const now = around.now().getTime()
      const ttl = typeof params === 'object' && params !== null && 'ttl' in params ? Number(params.ttl) * 1000 : Number.NaN
      const wanted = expiration !== undefined ? Number(expiration) - now : Number.isNaN(ttl) ? usual : ttl
      if (Number.isNaN(wanted) || wanted <= 0) throw invalid('expiration is a time to come, in milliseconds since 1970.')
      const channel: Channel = { api, id, resource, resourceId: createHash('sha256').update(`${api}/${resource}`).digest('base64url').slice(0, 27), uri, address: url, token: token as string | null, until: now + Math.min(wanted, longest), by: c.account, service: c.service, count: 0 }
      all.push(channel)
      send(channel, 'sync')
      return { kind: 'api#channel', id, resourceId: channel.resourceId, resourceUri: uri, ...(channel.token === null ? {} : { token: channel.token }), expiration: String(channel.until) }
    },
    tell(resource, state, more) {
      for (const channel of alive()) if (channel.resource === resource) send(channel, state, more)
    },
    stop(c) {
      const found = alive().find(channel => channel.id === c.body.id && channel.resourceId === c.body.resourceId)
      if (!found) throw new GoogleError(404, 'notFound', `Channel '${String(c.body.id).slice(0, 64)}' not found for project`)
      // "Only the user who created the channel can stop it"
      if (found.by !== c.account || found.service !== c.service) throw new GoogleError(403, 'forbidden', 'Only the account that made the channel can stop it.')
      all = all.filter(channel => channel !== found)
    },
    state: () => alive().map(channel => ({ id: channel.id, watches: channel.resource, goes_to: channel.address, until: new Date(channel.until).toISOString(), messages: channel.count })),
    reset() {
      all = []
    },
  }
}
const DOCS = `${GOOGLE_DOCS}/calendar/api/guides/push`
export const CHANNEL_REFUSALS: readonly Refusal[] = [
  { what: 'A channel with an id that another one has, of another type, or whose address is no address of this machine', answer: '400 channelIdNotUnique, invalidArgument, push.webhookUrlNotHttps', document: `${DOCS}#create-notification-channels` },
  { what: 'Stopping a channel that somebody else made, or that is not there', answer: '403 forbidden and 404 notFound', document: `${DOCS}#stop-notifications` },
]
