/**
 * SRC-10 (#913): what the relay says to Nexgile (`packages/platform-client/src/schemas/relay.ts`), and nothing else goes there.
 * Each request but the pairing is signed with the relay's key, over its method, path, time, a word that is used once, and the
 * SHA-256 of its body.
 *
 * It goes out over HTTPS, through the proxy of this computer when there is one (`HTTPS_PROXY`). When the clock here is wrong,
 * the answer says what time it is, and the request is signed again with that.
 */
import { createHash, randomBytes } from 'node:crypto'
import { RELAY_HEADERS, RELAY_LIMITS, RelayOrder, RelayPartResult, relaySignedText, type RelayAnswerBody, type RelayEndBody, type RelayEventBody, type RelayPairBody, type RelayPairResult, type RelaySystemsBody, type RelayWorkBody } from '@nexgile/platform-client/schemas/relay'
import { z } from 'zod'
import { signedWith, type Identity } from './identity.ts'

const PAIR_MS = 30_000
/** A request for work stays open for 25 seconds when there is none. */
const WORK_MS = 60_000
const ANSWER_MS = 120_000
const FILE_MS = 10 * 60_000
/** A part waits up to 20 seconds for whoever reads. */
const PART_MS = 90_000
const EVENT_MS = 30_000

/**
 * This program can be a year older than Nexgile. So what an answer has besides these is left out, and an order that is not wholly
 * understood is told apart: it is not done in part, and the others are done.
 */
const Paired = z.object({ relayId: z.uuid(), name: z.string() })
const Work = z.object({ orders: z.array(z.unknown()).max(RELAY_LIMITS.tunnelsAtOnce + 100), endsAt: z.string().nullable() })
const Named = z.object({ id: z.uuid() })
const Part = z.object({ state: RelayPartResult.shape.state })

/** A yes without what Nexgile says is a page of something between, such as a proxy, and no answer of Nexgile's. */
async function readAs<T extends z.ZodType>(shape: T, res: Response): Promise<z.output<T>> {
  const read = shape.safeParse(await res.json().catch(() => null))
  if (!read.success) throw new Refused(res.status, 'unknown', null, null, null)
  return read.data
}

/** What a relay without a Git server leaves out is as it was before there were any. */
export type RelayWorkInput = z.input<typeof RelayWorkBody>

export interface GivenWork {
  orders: RelayOrder[]
  /** The ids of orders of a kind that this version does not have. */
  unknown: string[]
  endsAt: string | null
}

/** Nexgile answered with a no. `reason`: why a signed request was refused, or a code. The code `unknown`: what answered is not Nexgile. */
export class Refused extends Error {
  override readonly name = 'Refused'
  constructor(
    readonly status: number,
    readonly code: string,
    readonly reason: string | null,
    readonly retryAfterSeconds: number | null,
    /** Its clock, when ours is wrong. */
    readonly time: number | null = null,
  ) {
    super(`Nexgile answered ${status} ${code}${reason ? ` (${reason})` : ''}.`)
  }
}

export interface ServerOptions {
  proxy?: string | undefined
  ca?: string[] | undefined
  fetch?: typeof fetch
  now?: () => number
}

const digestOf = (body: string | Uint8Array) => createHash('sha256').update(body).digest('hex')

export class Server {
  /** How far the clock here is behind the one there. */
  private behindMs = 0
  private readonly origin: string

  constructor(
    address: string,
    private readonly opts: ServerOptions = {},
  ) {
    this.origin = address.replace(/\/+$/, '')
  }

  async pair(body: RelayPairBody): Promise<RelayPairResult> {
    const res = await this.send('POST', '/api/v1/relay/pair', { 'content-type': 'application/json' }, JSON.stringify(body), AbortSignal.timeout(PAIR_MS))
    return readAs(Paired, res)
  }

  async work(me: Identity, body: RelayWorkInput, signal: AbortSignal): Promise<GivenWork> {
    const text = JSON.stringify(body)
    const res = await this.signed(me, 'POST', '/api/v1/relay/work', 'application/json', text, digestOf(text), AbortSignal.any([signal, AbortSignal.timeout(WORK_MS)]))
    const { orders: given, endsAt } = await readAs(Work, res)
    const orders: RelayOrder[] = []
    const unknown: string[] = []
    for (const one of given) {
      const order = RelayOrder.safeParse(one)
      if (order.success) orders.push(order.data)
      else unknown.push(Named.parse(one).id)
    }
    return { orders, unknown, endsAt }
  }

  async answer(me: Identity, orderId: string, body: RelayAnswerBody): Promise<void> {
    const text = JSON.stringify(body)
    await this.signed(me, 'POST', `/api/v1/relay/orders/${orderId}/answer`, 'application/json', text, digestOf(text), AbortSignal.timeout(ANSWER_MS))
  }

  async file(me: Identity, orderId: string, file: { body: Blob; digest: string }): Promise<void> {
    await this.signed(me, 'PUT', `/api/v1/relay/orders/${orderId}/file`, 'application/octet-stream', file.body, file.digest, AbortSignal.timeout(FILE_MS))
  }

  /** RPO-9: what a request to a Git server sends along, when that is long. */
  async gitBody(me: Identity, orderId: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const res = await this.signed(me, 'GET', `/api/v1/relay/orders/${orderId}/body`, 'application/octet-stream', null, digestOf(''), AbortSignal.any([signal, AbortSignal.timeout(FILE_MS)]))
    return res.body ?? new Blob([]).stream()
  }

  /** RPO-9: a part of a Git server's long answer. */
  async gitPart(me: Identity, orderId: string, part: number, bytes: Uint8Array, signal: AbortSignal): Promise<RelayPartResult['state']> {
    const res = await this.signed(me, 'PUT', `/api/v1/relay/orders/${orderId}/parts/${part}`, 'application/octet-stream', bytes, digestOf(bytes), AbortSignal.any([signal, AbortSignal.timeout(PART_MS)]))
    return (await readAs(Part, res)).state
  }

  async gitEnd(me: Identity, orderId: string, body: RelayEndBody): Promise<void> {
    const text = JSON.stringify(body)
    await this.signed(me, 'POST', `/api/v1/relay/orders/${orderId}/end`, 'application/json', text, digestOf(text), AbortSignal.timeout(EVENT_MS))
  }

  /** RPO-9: what a Git server's webhook said. */
  async event(me: Identity, body: RelayEventBody): Promise<void> {
    const text = JSON.stringify(body)
    await this.signed(me, 'POST', '/api/v1/relay/events', 'application/json', text, digestOf(text), AbortSignal.timeout(EVENT_MS))
  }

  /** MCH-12: what programs in a workspace may reach through this relay. */
  async systems(me: Identity, body: RelaySystemsBody): Promise<void> {
    const text = JSON.stringify(body)
    await this.signed(me, 'PUT', '/api/v1/relay/systems', 'application/json', text, digestOf(text), AbortSignal.timeout(EVENT_MS))
  }

  /** MCH-12: the line of a program's connection to a system. Its way out is that of every request. */
  tunnel(me: Identity, orderId: string): WebSocket {
    const path = `/api/v1/relay/tunnels/${orderId}`
    const { proxy, ca } = this.opts
    return new WebSocket(`${this.origin.replace(/^http/, 'ws')}${path}`, { headers: this.signatureOf(me, 'GET', path, digestOf('')), ...(proxy ? { proxy } : {}), ...(ca ? { tls: { ca } } : {}) } as never)
  }

  private signatureOf(me: Identity, method: string, path: string, digest: string): Record<string, string> {
    const time = String((this.opts.now ?? Date.now)() + this.behindMs)
    const nonce = randomBytes(18).toString('base64url')
    const signature = signedWith(me.key, relaySignedText({ method, path, time, nonce, digest }))
    return { [RELAY_HEADERS.relay]: me.relayId, [RELAY_HEADERS.time]: time, [RELAY_HEADERS.nonce]: nonce, [RELAY_HEADERS.digest]: digest, [RELAY_HEADERS.signature]: signature }
  }

  private async signed(me: Identity, method: string, path: string, contentType: string, body: string | Blob | Uint8Array | null, digest: string, signal: AbortSignal): Promise<Response> {
    const once = () => this.send(method, path, { 'content-type': contentType, ...this.signatureOf(me, method, path, digest) }, body, signal)
    try {
      return await once()
    } catch (err) {
      if (!(err instanceof Refused) || err.time === null) throw err
      this.behindMs = err.time - (this.opts.now ?? Date.now)()
      return once()
    }
  }

  private async send(method: string, path: string, headers: Record<string, string>, body: string | Blob | Uint8Array | null, signal: AbortSignal): Promise<Response> {
    const { proxy, ca } = this.opts
    // a redirect is no answer of Nexgile's: a sign-in page of the network, or the wrong address
    const res = await (this.opts.fetch ?? fetch)(`${this.origin}${path}`, { method, headers, body, signal, redirect: 'manual', ...(proxy ? { proxy } : {}), ...(ca ? { tls: { ca } } : {}) } as RequestInit)
    if (res.status === 200 || res.status === 201) return res
    const told = await res.json().catch(() => null)
    const error = (told as { error?: { code?: unknown; details?: { reason?: unknown; time?: unknown } } } | null)?.error
    const word = (value: unknown) => (typeof value === 'string' && /^[a-z][a-z0-9_]{0,59}$/.test(value) ? value : null)
    const time = error?.details?.time
    const retryAfter = Number(res.headers.get('retry-after'))
    throw new Refused(res.status, word(error?.code) ?? 'unknown', word(error?.details?.reason), retryAfter > 0 ? Math.min(retryAfter, 3600) : null, word(error?.details?.reason) === 'clock' && typeof time === 'number' ? time : null)
  }
}
