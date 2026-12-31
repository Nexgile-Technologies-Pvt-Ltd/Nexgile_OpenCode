/**
 * A push service of a browser (RFC 8030) that is as strict as the real ones, for tests and for work by hand (`PLATFORM_PUSH_TEST_ORIGIN`):
 *
 * - it takes a message only with a VAPID token (RFC 8292) that is signed with the key the browser subscribed with, names this service,
 *   ends within a day and says whom to write to, else 401 or 403;
 * - it asks for `TTL`, a `Topic` of at most 32 URL-safe characters, `Content-Encoding: aes128gcm` and at most 4096 bytes;
 * - it opens every message with the browser's own keys (RFC 8291), which a real one cannot, and checks what is in it;
 * - a message with the topic of one that a device did not get yet takes its place.
 *
 * `browser()` makes a subscription; `online = false` is a device that is off.
 */
import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { PushPayload } from '@nexgile/platform-client'
import { importJWK, jwtVerify } from 'jose'
import { decryptPush } from '../../src/notifications/push/web-push.ts'

export interface PushedMessage {
  at: number
  payload: PushPayload
  ttl: number
  urgency: string
  topic: string
  bytes: number
}

export interface FakeBrowser {
  id: string
  /** What the browser hands to the page. */
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } }
  /** The private key and the secret, for a test that plays the browser elsewhere. */
  privateKey: Uint8Array
  online: boolean
  /** What arrived, the oldest first. */
  messages: PushedMessage[]
  /** What stands on the screen, by its tag: as the service worker of the app does it (apps/web/src/push/service-worker.ts). */
  screen: Map<string, Extract<PushPayload, { do: 'show' }>>
  /** Answers instead of taking the message: one status for the next requests, or null. */
  refuses: { status: number; retryAfter?: string; times?: number } | null
  comesOnline(): void
}

export interface FakePush {
  origin: string
  /** `applicationServerKey`: the key that the browser subscribes with. */
  browser(applicationServerKey: string): FakeBrowser
  /** Why requests were refused, the oldest first. A test expects none it did not ask for. */
  problems: string[]
  requests: number
  now: () => number
  close(): Promise<void>
}

const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64url')

/** Behind a server that somebody else has: `answer` is null for what is none of its addresses, which begin with `<origin>/<under>`. */
export function createFakePush(options: { origin: string; under?: string; now?: () => number }): Omit<FakePush, 'close'> & { answer(req: Request): Promise<Response> | null } {
  const under = `/${options.under ?? ''}`
  interface Kept {
    browser: FakeBrowser
    key: string
    auth: Uint8Array
    waiting: PushedMessage[]
  }
  const browsers = new Map<string, Kept>()

  function arrive(kept: Kept, m: PushedMessage): void {
    kept.browser.messages.push(m)
    const p = m.payload
    const { screen } = kept.browser
    if (p.do === 'close') {
      const there = screen.get(p.tag)
      if (there && there.at <= p.at) screen.delete(p.tag)
      return
    }
    for (const tag of p.over) screen.delete(tag)
    screen.set(p.tag, p)
  }

  async function take(req: Request, kept: Kept): Promise<Response> {
    const no = (status: number, why: string) => {
      push.problems.push(`${status} ${why}`)
      return new Response(why, { status })
    }
    const { refuses } = kept.browser
    if (refuses) {
      if (refuses.times !== undefined && --refuses.times <= 0) kept.browser.refuses = null
      return new Response('', { status: refuses.status, headers: refuses.retryAfter ? { 'retry-after': refuses.retryAfter } : {} })
    }
    const auth = /^vapid t=([^,\s]+), k=([A-Za-z0-9_-]+)$/.exec(req.headers.get('authorization') ?? '')
    if (!auth) return no(401, 'no VAPID token')
    if (auth[2] !== kept.key) return no(403, 'another key than the one of the subscription')
    const point = Buffer.from(auth[2], 'base64url')
    try {
      const { payload } = await jwtVerify(auth[1]!, await importJWK({ kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) }, 'ES256'), { audience: push.origin, currentDate: new Date(push.now()) })
      if (!payload.exp || payload.exp * 1000 > push.now() + 86_400_000) return no(403, 'the token lasts longer than a day')
      if (!/^(https:|mailto:)/.test(String(payload.sub))) return no(403, 'the token does not say whom to write to')
    } catch (err) {
      return no(403, `the token is not good: ${(err as Error).message}`)
    }
    const ttl = req.headers.get('ttl')
    if (!ttl || !/^\d+$/.test(ttl)) return no(400, 'no TTL')
    if (req.headers.get('content-encoding') !== 'aes128gcm') return no(415, 'not aes128gcm')
    const topic = req.headers.get('topic') ?? ''
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(topic)) return no(400, 'not a topic')
    const urgency = req.headers.get('urgency') ?? 'normal'
    if (!['very-low', 'low', 'normal', 'high'].includes(urgency)) return no(400, 'not an urgency')
    const body = new Uint8Array(await req.arrayBuffer())
    if (body.length > 4096) return no(413, 'too large')
    let payload: PushPayload
    try {
      payload = PushPayload.parse(JSON.parse(new TextDecoder().decode(decryptPush(body, kept.browser.privateKey, kept.auth))))
    } catch (err) {
      return no(400, `the browser cannot read it: ${(err as Error).message.slice(0, 300)}`)
    }
    const message: PushedMessage = { at: push.now(), payload, ttl: Number(ttl), urgency, topic, bytes: body.length }
    if (kept.browser.online) arrive(kept, message)
    else kept.waiting = [...kept.waiting.filter((m) => m.topic !== topic), message]
    return new Response(null, { status: 201, headers: { location: `${push.origin}/m/${randomUUID()}` } })
  }

  const push: ReturnType<typeof createFakePush> = {
    origin: options.origin,
    problems: [],
    requests: 0,
    now: options.now ?? Date.now,
    browser(applicationServerKey) {
      const pair = createECDH('prime256v1')
      pair.generateKeys()
      const auth = new Uint8Array(randomBytes(16))
      const id = randomUUID()
      const kept: Kept = {
        key: applicationServerKey,
        auth,
        waiting: [],
        browser: {
          id,
          subscription: { endpoint: `${push.origin}${under}${id}`, keys: { p256dh: b64(new Uint8Array(pair.getPublicKey())), auth: b64(auth) } },
          privateKey: new Uint8Array(Buffer.concat([Buffer.alloc(32), pair.getPrivateKey()]).subarray(-32)),
          online: true,
          messages: [],
          screen: new Map(),
          refuses: null,
          comesOnline() {
            kept.browser.online = true
            for (const m of kept.waiting.splice(0)) if (m.at + m.ttl * 1000 > push.now()) arrive(kept, m)
          },
        },
      }
      browsers.set(id, kept)
      return kept.browser
    },
    answer(req) {
      const { pathname } = new URL(req.url)
      if (!pathname.startsWith(under)) return null
      push.requests++
      if (req.method !== 'POST') return Promise.resolve(new Response('', { status: 405 }))
      const kept = browsers.get(pathname.slice(under.length))
      return kept ? take(req, kept) : Promise.resolve(new Response('', { status: 404 }))
    },
  }
  return push
}

/** On a port of its own. */
export function startFakePush(options: { now?: () => number; port?: number } = {}): FakePush {
  const server = Bun.serve({ port: options.port ?? 0, hostname: '127.0.0.1', fetch: (req) => push.answer(req)! })
  const push = createFakePush({ origin: `http://127.0.0.1:${server.port}`, ...options })
  return Object.assign(push, { close: async () => void (await server.stop(true)) })
}
