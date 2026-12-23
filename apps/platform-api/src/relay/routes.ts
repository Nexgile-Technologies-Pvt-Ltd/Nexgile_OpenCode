/**
 * SRC-10 (#913): the routes that a customer's relay calls (`packages/platform-client/src/schemas/relay.ts`). Nobody is signed
 * in: the first takes a one-time code, and each of the others is signed with the relay's own key, which `RelayService.signedIn`
 * checks before a body is read. What a relay may do ends at its own connection: it hears of its own orders only.
 *
 * How often one may call is counted for its address before the signature is looked at, and for the relay after it.
 */
import { RelayAnswerBody, RelayEndBody, RelayEventBody, RelayWorkBody, type RELAY_ROUTES } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { receiveRelayEvent } from '../modules/git/relay-events.ts'
import type { SignedIn } from './service.ts'
import { isBody } from './signatures.ts'

/** Codes tried from one address, and from all together. A code has 80 bits and lives 15 minutes, so this is about noise. */
export const RELAY_PAIRS_PER_ADDRESS_MINUTE = 10
export const RELAY_PAIRS_PER_MINUTE = 300
/** An original is three requests: one for work, its bytes and its answer. */
export const RELAY_REQUESTS_PER_ADDRESS_MINUTE = 12_000
export const RELAY_REQUESTS_PER_MINUTE = 6_000

const OWN_ROWS = 'relay/service.ts writes specs.knowledge.relay_paired and relay_refused in the transaction of the change'
const GIT = 'what a workspace or a sync asks of a Git server is its own; the server keeps who pushed, and writes its log'
const NOTHING = 'the relay says what it reads and gets its orders; what is copied has the audit rows of the sync'

export function relayHandlers(deps: AppDeps): Handlers<typeof RELAY_ROUTES> {
  const { relays } = deps
  const perAddress = { key: 'ip', limit: RELAY_REQUESTS_PER_ADDRESS_MINUTE, windowSeconds: 60 } as const

  async function signedIn(headers: Headers, method: string, path: string): Promise<SignedIn> {
    const me = await relays.signedIn(headers, method, path)
    const hit = await deps.rateLimitStore.hit(`relay.requests:${me.relayId}`, RELAY_REQUESTS_PER_MINUTE, 60)
    if (hit.allowed) return me
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: 'relay' })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  /** The body, once it is the one that was signed. */
  async function bytesOf(me: SignedIn, stream: ReadableStream<Uint8Array> | undefined): Promise<Uint8Array> {
    const bytes = new Uint8Array(await new Response(stream ?? null).arrayBuffer())
    if (!isBody(bytes, me.digest)) throw relays.wrongBody()
    return bytes
  }

  /** The signed body, read whole and of this shape. */
  async function bodyOf<T>(me: SignedIn, stream: ReadableStream<Uint8Array> | undefined, shape: z.ZodType<T>): Promise<T> {
    const bytes = await bytesOf(me, stream)
    let value: unknown
    try {
      value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    } catch {
      throw new ApiError('bad_request', 'The body is not JSON.')
    }
    const read = shape.safeParse(value)
    // which field, and never what was in it: an answer holds names of documents
    if (!read.success) throw new ApiError('validation_failed', undefined, { details: read.error.issues.slice(0, 5).map((i) => ({ path: i.path.join('.').slice(0, 200), message: i.code })) })
    return read.data
  }

  return {
    'relay.pair': {
      authz: { public: 'the program in the customer\'s network has no account: the one-time code that an Owner or Admin made is its right' },
      rateLimit: [
        { key: 'ip', limit: RELAY_PAIRS_PER_ADDRESS_MINUTE, windowSeconds: 60 },
        { key: 'global', limit: RELAY_PAIRS_PER_MINUTE, windowSeconds: 60 },
      ],
      audit: { none: OWN_ROWS },
      handle: (ctx, { body }) => relays.pair(body, ctx.clientIp),
    },

    'relay.work': {
      authz: async () => 'allow',
      rateLimit: perAddress,
      audit: { none: NOTHING },
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx.headers, 'POST', '/api/v1/relay/work')
        return relays.work(me, await bodyOf(me, bodyStream, RelayWorkBody), ctx.signal)
      },
    },

    'relay.answer': {
      authz: async () => 'allow',
      rateLimit: perAddress,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, bodyStream }) {
        const me = await signedIn(ctx.headers, 'POST', `/api/v1/relay/orders/${params.orderId}/answer`)
        await relays.answer(me, params.orderId, await bodyOf(me, bodyStream, RelayAnswerBody))
        return {}
      },
    },

    'relay.file': {
      authz: async () => 'allow',
      rateLimit: perAddress,
      audit: { none: NOTHING },
      async handle(ctx, { params, bodyStream }) {
        const me = await signedIn(ctx.headers, 'PUT', `/api/v1/relay/orders/${params.orderId}/file`)
        if (!bodyStream) throw new ApiError('bad_request', 'The body is empty.')
        await relays.file(me, params.orderId, bodyStream)
        return {}
      },
    },

    'relay.body': {
      authz: async () => 'allow',
      rateLimit: perAddress,
      audit: { none: GIT },
      async handle(ctx, { params }) {
        const me = await signedIn(ctx.headers, 'GET', `/api/v1/relay/orders/${params.orderId}/body`)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { body: await relays.gitBody(me, params.orderId), contentType: 'application/octet-stream' }
      },
    },

    'relay.part': {
      authz: async () => 'allow',
      rateLimit: perAddress,
      audit: { none: GIT },
      async handle(ctx, { params, bodyStream }) {
        const me = await signedIn(ctx.headers, 'PUT', `/api/v1/relay/orders/${params.orderId}/parts/${params.part}`)
        return relays.gitPart(me, params.orderId, params.part, await bytesOf(me, bodyStream), ctx.signal)
      },
    },

    'relay.end': {
      authz: async () => 'allow',
      rateLimit: perAddress,
      audit: { none: GIT },
      async handle(ctx, { params, bodyStream }) {
        const me = await signedIn(ctx.headers, 'POST', `/api/v1/relay/orders/${params.orderId}/end`)
        const { parts, failed } = await bodyOf(me, bodyStream, RelayEndBody)
        await relays.gitPart(me, params.orderId, parts, { ended: failed }, ctx.signal)
        return {}
      },
    },

    'relay.event': {
      authz: async () => 'allow',
      rateLimit: perAddress,
      audit: { none: 'the job of the webhook publishes what it accepts, as for a server that calls here itself' },
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx.headers, 'POST', '/api/v1/relay/events')
        const body = await bodyOf(me, bodyStream, RelayEventBody)
        relays.requireGit(me.orgId)
        await receiveRelayEvent({
          deps: deps.gitTokens,
          queue: deps.git.queue,
          orgId: me.orgId,
          connectionId: me.connectionId,
          body,
          log: ctx.log,
          overLimit: async (provider, id, perSecond) => !(await deps.rateLimitStore.hit(`webhooks.${provider}:${id}`, perSecond, 1)).allowed,
        })
        return {}
      },
    },
  }
}
