/**
 * The channels of the made-up Google Drive (KNW-7, #2161): "tell this address when something in this shared drive was changed". `fake-google-drive.ts` serves them.
 *
 * - https://developers.google.com/workspace/drive/api/guides/push
 * - https://developers.google.com/workspace/drive/api/reference/rest/v3/changes/watch and `…/channels/stop`
 *
 * Everything stands in headers, and nothing in the body. The first notice, `sync`, can come before the answer to the question. A channel is never renewed.
 */
import { createHash } from 'node:crypto'
import { isTakenAddress, NoticePost } from './fake-notices.ts'
import type { SourceAnswer } from './source-server.ts'

/** "The maximum for the changes resource is 604,800 seconds (1 week)", and without a wish it is an hour. */
const [LONGEST, USUAL] = [604_800_000, 3_600_000]

export interface GoogleChannel {
  id: string
  resourceId: string
  driveId: string
  account: string
  address: string
  token: string | null
  until: number
  /** Of its last notice. */
  number: number
}
export interface FakeGoogleNotices {
  readonly post: NoticePost
  all(): GoogleChannel[]
  /** Forgets one, or all, without a word. */
  remove(id?: string): void
  /** Hosts for which nobody has shown Google that they belong to the project. */
  readonly foreign: Set<string>
}

export function googleNotices({ now, error }: { now: () => number; error(status: number, reason: string, message: string, more?: object): SourceAnswer }): FakeGoogleNotices & {
  watch(driveId: string, account: string, body: unknown): SourceAnswer
  stop(account: string, body: unknown): SourceAnswer
  changed(driveId: string): void
} {
  const post = new NoticePost()
  let channels: GoogleChannel[] = []
  const foreign = new Set<string>()
  const all = () => (channels = channels.filter((one) => one.until > now()))
  const tell = (one: GoogleChannel, state: 'sync' | 'change') =>
    post.send({
      url: one.address, body: '',
      headers: {
        'x-goog-channel-id': one.id, 'x-goog-message-number': String(++one.number), 'x-goog-resource-id': one.resourceId, 'x-goog-resource-state': state, 'x-goog-resource-uri': `https://www.googleapis.com/drive/v3/changes?driveId=${one.driveId}&alt=json`,
        'x-goog-channel-expiration': new Date(one.until).toUTCString(), ...(one.token === null ? {} : { 'x-goog-channel-token': one.token }),
      },
    })
  const invalid = (reason: string, message: string) => error(400, reason, message)

  return {
    post,
    all,
    foreign,
    remove: (id) => void (channels = id === undefined ? [] : all().filter((one) => one.id !== id)),
    changed: (driveId) => all().forEach((one) => one.driveId === driveId && tell(one, 'change')),
    watch(driveId, account, body) {
      const { id, type, address, token = null, expiration } = (body ?? {}) as Record<string, unknown>
      if (typeof id !== 'string' || !/^[A-Za-z0-9\-_+/=]{1,64}$/.test(id)) return invalid('channelIdInvalid', 'Channel id not valid')
      if (type !== 'web_hook') return invalid('unknownNotificationType', 'Unknown channel type.')
      if (token !== null && (typeof token !== 'string' || token.length > 256)) return invalid('channelTokenInvalid', 'Channel token not valid')
      if (!isTakenAddress(address)) return invalid('push.webhookUrlNotHttps', 'WebHook callback must be HTTPS')
      if (foreign.has(new URL(address).hostname)) return error(401, 'push.webhookUrlUnauthorized', `Unauthorized WebHook callback channel: ${address}`)
      if (all().some((one) => one.id === id)) return invalid('channelIdNotUnique', `Channel id ${id} not unique`)
      const wish = expiration === undefined ? now() + USUAL : Number(expiration)
      if (!Number.isFinite(wish) || wish <= now()) return invalid('channelExpirationInvalid', 'Channel expiration not valid')
      const made: GoogleChannel = {
        id, driveId, account, address, token: token as string | null, until: Math.min(wish, now() + LONGEST), number: 0,
        resourceId: createHash('sha256').update(`changes:${driveId}:${account}`).digest('base64url').slice(0, 27),
      }
      channels.push(made)
      tell(made, 'sync')
      return { status: 200, body: { kind: 'api#channel', id, resourceId: made.resourceId, resourceUri: `https://www.googleapis.com/drive/v3/changes?driveId=${driveId}&alt=json`, ...(token === null ? {} : { token }), expiration: String(made.until) } }
    },
    stop(account, body) {
      const { id, resourceId } = (body ?? {}) as Record<string, unknown>
      const one = all().find((it) => it.id === id && it.resourceId === resourceId && it.account === account)
      if (!one) return error(404, 'channelUnknown', `Channel '${String(id)}' not found for project`)
      channels = channels.filter((it) => it !== one)
      return { status: 204 }
    },
  }
}
