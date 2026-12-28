/**
 * A Runtime for tests (STU-12): it signs as `packages/agent-runtime/src/studio-link` does, written a second time from the words of the
 * protocol, so that a mistake in one of the two is found. `send` can be told to do it wrongly.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import type { StudioLinkAgent, StudioLinkAgentDay, StudioLinkDay, StudioLinkOrder, StudioLinkReleases, TryProgress, TryResult, TrySaid, TryStep } from '@nexgile/agent-spec/studio-link'

/** The app of a test, or a server: apps/web/e2e/studio/runtimes.e2e.ts uses this too. */
interface App {
  fetch(url: string, init: RequestInit): Response | Promise<Response>
}

export interface Sent {
  status: number
  body: any
  bytes: Uint8Array
  headers: Headers
}
/** What is wrong about a request. */
export interface Wrong {
  time?: number
  nonce?: string
  key?: KeyObject
  id?: string
  /** Signed for another path, method or body than the one that is sent. */
  signed?: { path?: string; method?: string; body?: string }
  headers?: Record<string, string | null>
}
export interface News {
  orders: StudioLinkOrder[]
  stopped: string[]
  said?: Array<{ order: string; number: number; what: TrySaid }>
  releases: StudioLinkReleases | null
}

const LINK = '/api/v1/studio-link'
export const TEST_AREA = { id: 'try-out', isTest: true, open: 0, active: [], models: [{ role: 'main', model: 'careful-1' }] }
export const REAL_AREA = { id: 'finance', isTest: false, open: 3, active: [{ package: 'refunds', version: '1.4.0', digest: 'a'.repeat(64) }] }

export class MadeUpRuntime {
  readonly keys = generateKeyPairSync('ed25519')
  readonly publicKey = (this.keys.publicKey.export({ format: 'jwk' }) as { x: string }).x
  id = ''
  version = '1.2.0'
  /** The version of the protocol that it speaks. */
  link = 1
  takes: string[] = ['releases', 'try', 'tests']
  /** With which key a text is locked for it (SAF-2). An older one says none. */
  textKey: string | undefined = undefined
  areas: object[] = [REAL_AREA, TEST_AREA]

  constructor(
    private app: App,
    private readonly clock: { now: number },
  ) {}

  /** The same Runtime, but its requests go to another app. */
  at(app: App): this {
    this.app = app
    return this
  }

  async pair(code: string, over: object = {}, from = '10.0.0.1'): Promise<Sent> {
    const res = await this.app.fetch(`http://api.test${LINK}/pair`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-ip': from }, body: JSON.stringify({ code, publicKey: this.publicKey, version: this.version, ...over }) })
    const sent = await answerOf(res)
    if (res.status === 200) this.id = sent.body.runtimeId
    return sent
  }

  async send(method: 'GET' | 'POST', path: string, body = '', wrong: Wrong = {}, signal?: AbortSignal): Promise<Sent> {
    const time = String(wrong.time ?? this.clock.now)
    const nonce = wrong.nonce ?? randomBytes(16).toString('base64url')
    const digest = createHash('sha256').update(wrong.signed?.body ?? body).digest('hex')
    const text = ['nexgile-studio-link-1', wrong.signed?.method ?? method, `${LINK}${wrong.signed?.path ?? path}`, time, nonce, digest].join('\n')
    const headers = new Headers({
      'x-nexgile-runtime': wrong.id ?? this.id, 'x-nexgile-time': time, 'x-nexgile-nonce': nonce, 'x-nexgile-digest': digest, 'x-nexgile-signature': sign(null, Buffer.from(text), wrong.key ?? this.keys.privateKey).toString('base64url'),
      ...(method === 'POST' && { 'content-type': 'application/json' }),
    })
    for (const [name, value] of Object.entries(wrong.headers ?? {})) value === null ? headers.delete(name) : headers.set(name, value)
    return answerOf(await this.app.fetch(`http://api.test${LINK}${path}`, { method, headers, ...(method === 'POST' && { body }), ...(signal && { signal }) }))
  }

  askBody(over: object = {}): string {
    return JSON.stringify({ link: this.link, version: this.version, takes: this.takes, health: { ready: true, parts: [], troubles: [] }, areas: this.areas, releases: null, clockBehindMs: 0, busy: [], free: 4, wait: false, ...(this.textKey && { textKey: this.textKey }), ...over })
  }
  ask(over: object = {}, wrong: Wrong = {}, signal?: AbortSignal): Promise<Sent> {
    return this.send('POST', '/ask', this.askBody(over), wrong, signal)
  }
  async news(over: object = {}, signal?: AbortSignal): Promise<News> {
    const sent = await this.ask(over, {}, signal)
    if (sent.status !== 200) throw new Error(`answered ${sent.status} ${JSON.stringify(sent.body)}`)
    return sent.body as News
  }
  numbers(...days: Array<Partial<StudioLinkDay>>): Promise<Sent> {
    const line = { day: new Date(this.clock.now).toISOString().slice(0, 10), area: 'finance', package: 'refunds', started: 0, done: 0, failed: 0, canceled: 0, overdue: 0, costUsd: '0' }
    return this.send('POST', '/numbers', JSON.stringify({ days: days.map((day) => ({ ...line, ...day })) }))
  }
  /** What it tells of its agents: parts of the lines are enough. */
  agents({ days = [], areas = {} }: { days?: Array<Partial<StudioLinkAgentDay>>; areas?: Record<string, Array<Partial<StudioLinkAgent>>> }): Promise<Sent> {
    const name = { package: 'refunds', agent: 'reader' }
    const line = { ...name, day: new Date(this.clock.now).toISOString().slice(0, 10), area: 'finance', runs: 0, failed: 0, costUsd: '0' }
    return this.send('POST', '/agents', JSON.stringify({
      days: days.map((day) => ({ ...line, ...day })),
      areas: Object.entries(areas).map(([id, agents]) => ({ id, agents: agents.map((agent) => ({ ...name, lastUsedAt: null, asked: null, problem: null, ...agent })) })),
    }))
  }
  answer(orderId: string, body: object): Promise<Sent> {
    return this.send('POST', `/orders/${orderId}/answer`, JSON.stringify(body))
  }
  /** What it tells of a try: parts of steps are enough. */
  progress(orderId: string, { steps = [], said = [], costUsd = '0' }: { steps?: Array<Partial<TryStep> & { key: string }>; said?: TryProgress['said']; costUsd?: string }): Promise<Sent> {
    return this.send('POST', `/orders/${orderId}/progress`, JSON.stringify({ steps: steps.map(madeUpStep), said, costUsd } satisfies TryProgress))
  }
  package(orderId: string): Promise<Sent> {
    return this.send('GET', `/orders/${orderId}/package`)
  }
  file(orderId: string, fileId: string, wrong: Wrong = {}): Promise<Sent> {
    return this.send('GET', `/orders/${orderId}/files/${fileId}`, '', wrong)
  }
}

export const madeUpStep = ({ key, ...over }: Partial<TryStep> & { key: string }): TryStep => ({
  key, id: key, kind: 'read', state: 'running', startedAt: '2026-12-25T10:00:00.000Z', endedAt: null, input: null, output: null, problem: null, costUsd: '0', rules: [], models: [], tools: [], asks: [], leftOut: 0, waits: null, ...over,
})
export const madeUpResult = (over: Partial<TryResult> = {}): TryResult => ({ state: 'done', output: { value: { booked: true } }, problem: null, costUsd: '0.0123', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:09.000Z', ...over })

async function answerOf(res: Response): Promise<Sent> {
  const bytes = new Uint8Array(await res.arrayBuffer())
  let body: unknown = null
  try {
    body = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    // a file
  }
  return { status: res.status, body, bytes, headers: res.headers }
}
