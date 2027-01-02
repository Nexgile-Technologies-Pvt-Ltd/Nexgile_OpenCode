/**
 * The requests to Studio (STU-12), each signed with the Runtime's key. This is the only file that sends something there, always to the one
 * address of the settings, and it follows no redirect to another one.
 */
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import {
  STUDIO_LINK_HEADERS, STUDIO_LINK_LIMITS, StudioLinkCaseTaken, studioLinkSignedText, StudioLinkNews, StudioLinkNowTold, StudioLinkPaired, StudioLinkTestsTaken, StudioLinkTold, textKeysOf,
  type StudioLinkAgents, type StudioLinkAnswer, type StudioLinkAsk, type StudioLinkCase, type StudioLinkCaseSet, type StudioLinkDay, type StudioLinkNow, type StudioLinkPair, type StudioLinkProofDay, type StudioLinkSources, StudioLinkSourcesTold, type StudioLinkSourceTables, StudioLinkSourceTablesTold, type StudioLinkTestsWanted, type StudioLinkUse, type TextKeys, type OrderProgress,
} from '@nexgile/agent-spec/studio-link'
import { RULES_FILE_MOST_BYTES } from '@nexgile/agent-spec/content-rules'
import { DESIGN_FILE_MOST_BYTES } from '@nexgile/agent-spec/mail-designs'
import type { Clock } from '../contracts/index.ts'
import type { Fetch } from '../http/index.ts'
import { codeOf } from '../telemetry/post.ts'

const LINK = '/api/v1/studio-link'
const TIMEOUT_MS = 30_000
/** On top of the time for which Studio holds a question that has no answer yet. */
const WAIT_MORE_MS = 15_000
const FILE_TIMEOUT_MS = 10 * 60_000
const MOST = { short: 64 * 1024, news: 48 * 1024 * 1024, rules: RULES_FILE_MOST_BYTES, design: DESIGN_FILE_MOST_BYTES, file: 64 * 1024 * 1024 } as const
/** The clocks of two servers are never the same. Below this, nothing has to be said or corrected. */
export const CLOCK_FINE_MS = 60_000

/** Studio cannot be reached, or it cannot answer now: the same request can work later. */
export class StudioAway extends Error {
  override readonly name = 'StudioAway'
  constructor(
    /** Such as `connection`, `certificate`, `timeout`, `http_503`, or `not_studio` when something else answered. */
    readonly code: string,
    /** The number of the request, under which Studio has it in its own log when it got there. */
    readonly request: string | null = null,
  ) {
    super(`Studio did not answer: ${code}`)
  }

  /** The code, and the number for whoever looks after Studio when it got there. */
  get saidCode(): string {
    return this.request !== null && /^(timeout|http_(429|5\d\d))$/.test(this.code) ? `${this.code}, number ${this.request}` : this.code
  }
}

/** Studio does not want to hear this Runtime, or not this request. The same request will not work later by itself. */
export class StudioRefused extends Error {
  override readonly name = 'StudioRefused'
  constructor(
    /** `runtime_unknown`: the key was taken back, or the Runtime or its organisation is gone. `studio_off`, `signature_invalid`, `code_invalid`, `not_found`, or `bad_request`. */
    readonly code: string,
    readonly request: string | null = null,
  ) {
    super(`Studio refused it: ${code}`)
  }
}

export interface StudioKey {
  publicKey: string
  /** 32 bytes as base64url. A secret. */
  privateKey: string
}

export function newStudioKey(): StudioKey {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }) as { x: string; d: string }
  return { publicKey: x, privateKey: d }
}

/** The body of an answer, up to `most` bytes. */
async function bytesOf(response: Response, most: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += part.length
    // leaving the loop ends the request
    if (size > most) throw new StudioAway('answer_too_large')
    parts.push(part)
  }
  return new Uint8Array(Buffer.concat(parts))
}

const json = (bytes: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return undefined
  }
}

interface Refusal {
  code?: unknown
  details?: { reason?: unknown; time?: unknown } | Array<{ reason?: unknown }>
}

interface Sent {
  status: number
  bytes: Uint8Array
  refusal: Refusal
  /** The number that it had. */
  request: string
}

interface Sending {
  body?: string
  timeoutMs?: number
  most?: number
  signal?: AbortSignal
}

async function send(options: { fetch: Fetch; address: string }, method: 'GET' | 'POST', path: string, headers: Record<string, string>, { body, timeoutMs = TIMEOUT_MS, most = MOST.short, signal }: Sending): Promise<Sent> {
  const time = AbortSignal.timeout(timeoutMs)
  // ours and not one that Studio makes, so that there is one also when no answer comes
  const request = Bun.randomUUIDv7()
  try {
    const response = await options.fetch(`${options.address}${path}`, {
      method,
      headers: { ...headers, 'user-agent': 'nexgile-agent-runtime', 'x-request-id': request, ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body !== undefined && { body }),
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, time]) : time,
    })
    if (response.ok) return { status: response.status, bytes: await bytesOf(response, most), refusal: {}, request }
    // of a refusal the status counts, also when a long page of a proxy comes with it
    const bytes = await bytesOf(response, MOST.short).catch(() => new Uint8Array())
    const error = (json(bytes) as { error?: Refusal } | null | undefined)?.error
    return { status: response.status, bytes, refusal: typeof error === 'object' && error !== null ? error : {}, request }
  } catch (err) {
    signal?.throwIfAborted()
    throw new StudioAway(err instanceof StudioAway ? err.code : time.aborted ? 'timeout' : codeOf(err), request)
  }
}

/** What an answer that is not 2xx means. */
function problemOf({ status, refusal: { code, details }, request }: Omit<Sent, 'bytes'>): StudioAway | StudioRefused {
  const reason = Array.isArray(details) ? details[0]?.reason : details?.reason
  if (code === 'feature_disabled') return new StudioRefused('studio_off', request)
  if (code === 'unauthenticated' && (reason === 'runtime_unknown' || reason === 'signature_invalid')) return new StudioRefused(reason, request)
  if (code === 'validation_failed') return new StudioRefused(reason === 'code_invalid' ? reason : 'bad_request', request)
  if (code === 'not_found') return new StudioRefused(code, request)
  // a page of a proxy, a server that starts, too many requests: another time it can be another answer
  return new StudioAway(`http_${status}`, request)
}

/** Gives the one-time code for the public key. Nothing is signed yet, and nobody has to be signed in. */
export async function pairWithStudio(options: { fetch: Fetch; address: string }, pair: StudioLinkPair): Promise<StudioLinkPaired> {
  const sent = await send(options, 'POST', `${LINK}/pair`, {}, { body: JSON.stringify(pair) })
  if (sent.status !== 200) throw problemOf(sent)
  const paired = StudioLinkPaired.safeParse(json(sent.bytes))
  if (!paired.success) throw new StudioAway('not_studio', sent.request)
  return paired.data
}

export interface StudioClientOptions {
  address: string
  fetch: Fetch
  clock: Pick<Clock, 'now'>
  runtimeId: string
  key: StudioKey
  /** How far the clock of this server was behind Studio's when somebody looked last. */
  clockBehindMs?: number
}

export class StudioClient {
  private readonly key: KeyObject
  private behind: number

  constructor(private readonly options: StudioClientOptions) {
    this.key = createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', x: options.key.publicKey, d: options.key.privateKey }, format: 'jwk' })
    this.behind = options.clockBehindMs ?? 0
  }

  /** For the texts that Studio locks for this Runtime. */
  textKeys(): Promise<TextKeys> {
    return textKeysOf(this.options.key.privateKey)
  }

  /** How far the clock of this server is behind Studio's, as Studio's answers say; 0 when it is right. */
  get clockBehindMs(): number {
    return this.behind
  }

  /**
   * Asks what is new. With `ask.wait`, the answer comes when there is something, or after 25 seconds. How wrong the clock is stands in it as
   * it is known when it goes out, because this very question can be the one that finds out.
   */
  async ask(ask: StudioLinkAsk, signal?: AbortSignal): Promise<StudioLinkNews> {
    const bytes = await this.signed('POST', '/ask', { body: () => JSON.stringify({ ...ask, clockBehindMs: this.behind } satisfies StudioLinkAsk), most: MOST.news, timeoutMs: ask.wait ? STUDIO_LINK_LIMITS.waitMs + WAIT_MORE_MS : TIMEOUT_MS, ...(signal && { signal }) })
    const news = StudioLinkNews.safeParse(json(bytes))
    if (!news.success) throw new StudioAway('not_studio')
    return news.data
  }

  /** How many of the lines Studio has no room for. It does not take them later either. */
  async tell(days: readonly StudioLinkDay[], signal?: AbortSignal): Promise<number> {
    const bytes = await this.signed('POST', '/numbers', { body: JSON.stringify({ days }), ...(signal && { signal }) })
    const told = StudioLinkTold.safeParse(json(bytes))
    return told.data?.leftOut ?? 0
  }

  /** The numbers of agents and whether they answer. As `tell`. An older Studio knows no such message: `not_found`. */
  async tellAgents(agents: StudioLinkAgents, signal?: AbortSignal): Promise<number> {
    const bytes = await this.signed('POST', '/agents', { body: JSON.stringify(agents), ...(signal && { signal }) })
    const told = StudioLinkTold.safeParse(json(bytes))
    return told.data?.leftOut ?? 0
  }

  /** What waits in each area, what is left of its budget, and what the Runtime keeps back. An older Studio knows no such message: `not_found`. */
  async tellNow(now: StudioLinkNow, signal?: AbortSignal): Promise<StudioLinkNowTold> {
    return StudioLinkNowTold.safeParse(json(await this.signed('POST', '/now', { body: JSON.stringify(now), ...(signal && { signal }) }))).data ?? {}
  }

  /** What the record of each area held on some days that proves the rules of a ready set. An older Studio knows no such message: `not_found`. */
  async tellProofs(days: readonly StudioLinkProofDay[], signal?: AbortSignal): Promise<void> {
    await this.signed('POST', '/proofs', { body: JSON.stringify({ days } satisfies { days: readonly StudioLinkProofDay[] }), ...(signal && { signal }) })
  }

  /** The use of agents on whole days. An older Studio knows no such message: `not_found`. */
  async tellUse(use: StudioLinkUse, signal?: AbortSignal): Promise<void> {
    await this.signed('POST', '/use', { body: JSON.stringify(use), ...(signal && { signal }) })
  }

  /** The databases of the areas that let Studio know them. An older Studio knows no such message: `not_found`. */
  async tellSources(sources: StudioLinkSources, signal?: AbortSignal): Promise<StudioLinkSourcesTold> {
    const told = StudioLinkSourcesTold.safeParse(json(await this.signed('POST', '/sources', { body: JSON.stringify(sources), ...(signal && { signal }) })))
    // a page of a proxy that says 200 has not taken it
    if (!told.success) throw new StudioAway('not_studio')
    return told.data
  }

  /** A page of the tables of one of them. */
  async tellSourceTables(page: StudioLinkSourceTables, signal?: AbortSignal): Promise<StudioLinkSourceTablesTold> {
    const told = StudioLinkSourceTablesTold.safeParse(json(await this.signed('POST', '/source-tables', { body: JSON.stringify(page), ...(signal && { signal }) })))
    if (!told.success) throw new StudioAway('not_studio')
    return told.data
  }

  /** Gives a test out of a real case. Null: Studio has it, also when it had it before. An older Studio knows no such message: `not_found`. */
  async giveCase(one: StudioLinkCase, signal?: AbortSignal): Promise<string | null> {
    const taken = StudioLinkCaseTaken.safeParse(json(await this.signed('POST', '/cases', { body: JSON.stringify(one), ...(signal && { signal }) })))
    // a page of a proxy that says 200 has not taken it
    if (!taken.success) throw new StudioAway('not_studio')
    return taken.data.problem
  }

  /** Gives a part of a set of such tests. As with one test. */
  async giveCaseSet(part: StudioLinkCaseSet, signal?: AbortSignal): Promise<string | null> {
    const taken = StudioLinkCaseTaken.safeParse(json(await this.signed('POST', '/case-sets', { body: JSON.stringify(part), ...(signal && { signal }) })))
    if (!taken.success) throw new StudioAway('not_studio')
    return taken.data.problem
  }

  /** Asks for the tests of a package. The same one twice orders them once. An older Studio knows no such message: `not_found`. */
  async askTests(wanted: StudioLinkTestsWanted, signal?: AbortSignal): Promise<StudioLinkTestsTaken> {
    const taken = StudioLinkTestsTaken.safeParse(json(await this.signed('POST', '/tests', { body: JSON.stringify(wanted), ...(signal && { signal }) })))
    if (!taken.success) throw new StudioAway('not_studio')
    return taken.data
  }

  /** The file of a release that stands in Studio's list. The caller checks its bytes and its signature. */
  release(digest: string, signal?: AbortSignal): Promise<Uint8Array> {
    return this.signed('GET', `/releases/${digest}`, { most: MOST.file, timeoutMs: FILE_TIMEOUT_MS, ...(signal && { signal }) })
  }

  /** The signed file of a version of the organisation's content rules. The caller checks its signature. */
  contentRules(digest: string, signal?: AbortSignal): Promise<Uint8Array> {
    return this.signed('GET', `/content-rules/${digest}`, { most: MOST.rules, ...(signal && { signal }) })
  }

  /** The signed file of the version of a design for emails that is in use. The caller checks its signature. */
  mailDesign(digest: string, signal?: AbortSignal): Promise<Uint8Array> {
    return this.signed('GET', `/mail-designs/${digest}`, { most: MOST.design, ...(signal && { signal }) })
  }

  /** The draft of an order. */
  package(orderId: string, signal?: AbortSignal): Promise<Uint8Array> {
    return this.signed('GET', `/orders/${orderId}/package`, { most: MOST.file, timeoutMs: FILE_TIMEOUT_MS, ...(signal && { signal }) })
  }

  /** A file with which somebody tries the draft of an order. */
  file(orderId: string, fileId: string, signal?: AbortSignal): Promise<Uint8Array> {
    return this.signed('GET', `/orders/${orderId}/files/${fileId}`, { most: MOST.file, timeoutMs: FILE_TIMEOUT_MS, ...(signal && { signal }) })
  }

  /** How far a try or a round is. What Studio has already is only written again. */
  async progress(orderId: string, progress: OrderProgress, signal?: AbortSignal): Promise<void> {
    await this.signed('POST', `/orders/${orderId}/progress`, { body: JSON.stringify(progress), ...(signal && { signal }) })
  }

  async answer(orderId: string, answer: StudioLinkAnswer, signal?: AbortSignal): Promise<void> {
    await this.signed('POST', `/orders/${orderId}/answer`, { body: JSON.stringify(answer), timeoutMs: FILE_TIMEOUT_MS, ...(signal && { signal }) })
  }

  private async signed(method: 'GET' | 'POST', path: string, { body: made, ...rest }: Omit<Sending, 'body'> & { body?: string | (() => string) }): Promise<Uint8Array> {
    const { clock, runtimeId } = this.options
    const H = STUDIO_LINK_HEADERS
    for (let again = false; ; again = true) {
      const at = clock.now().getTime()
      const body = typeof made === 'function' ? made() : made
      const signed = { method, path: `${LINK}${path}`, time: String(at + this.behind), nonce: randomBytes(16).toString('base64url'), digest: createHash('sha256').update(body ?? '').digest('hex') }
      const sent = await send(this.options, method, signed.path, {
        [H.id]: runtimeId, [H.time]: signed.time, [H.nonce]: signed.nonce, [H.digest]: signed.digest, [H.signature]: sign(null, Buffer.from(studioLinkSignedText(signed)), this.key).toString('base64url'),
      }, { ...rest, ...(body !== undefined && { body }) })
      const { status, bytes, refusal } = sent
      if (status >= 200 && status < 300) return bytes
      const details = Array.isArray(refusal.details) ? undefined : refusal.details
      if (!again && refusal.code === 'unauthenticated') {
        // this server's clock is wrong, or it was wrong and somebody put it right: Studio says what time it is, and the request goes again
        if (details?.reason === 'clock' && typeof details.time === 'number' && Number.isFinite(details.time)) {
          const behind = Math.round(details.time - clock.now().getTime())
          this.behind = Math.abs(behind) < CLOCK_FINE_MS ? 0 : behind
          continue
        }
        // something on the way sent it twice, and the second one was answered
        if (details?.reason === 'replayed') continue
      }
      throw problemOf(sent)
    }
  }
}
