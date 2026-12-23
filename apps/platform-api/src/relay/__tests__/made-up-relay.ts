/**
 * A relay for tests (SRC-10): it signs as apps/relay does, written a second time from the words of the protocol, so that a mistake in
 * one of the two is found. `send` can be told to do it wrongly.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import type { RelayAnswerBody, RelayOrder, RelaySource, RelayWorkResult } from '@nexgile/platform-client'
import type { WorldApp } from '../../../test/helpers/two-orgs.ts'

export interface Sent {
  status: number
  body: any
  headers: Headers
}
/** What is wrong about a request. */
export interface Wrong {
  time?: number
  nonce?: string
  key?: KeyObject
  relayId?: string
  /** Signed for another path, method or body than the one that is sent. */
  signed?: { path?: string; method?: string; body?: string }
  /** The header with the SHA-256 of the body. */
  digest?: string
  headers?: Record<string, string>
}

export const SPACE: RelaySource = { ref: 'wiki', kind: 'confluence', name: 'Wiki of the plant', problem: null, readers: 'all' }

export class MadeUpRelay {
  readonly keys = generateKeyPairSync('ed25519')
  readonly publicKey = (this.keys.publicKey.export({ format: 'jwk' }) as { x: string }).x
  relayId = ''
  sources: RelaySource[] = [SPACE]
  version = '1.0.0'

  constructor(
    private readonly app: Pick<WorldApp, 'fetch'>,
    private readonly clock: { now: number },
  ) {}

  async pair(code: string, over: object = {}, from?: string): Promise<Sent> {
    const res = await this.app.fetch('http://api.test/api/v1/relay/pair', { method: 'POST', headers: { 'content-type': 'application/json', ...(from ? { 'x-test-ip': from } : {}) }, body: JSON.stringify({ code, publicKey: this.publicKey, version: this.version, ...over }) })
    const sent = { status: res.status, body: await res.json(), headers: res.headers }
    if (res.status === 200) this.relayId = (sent.body as { relayId: string }).relayId
    return sent
  }

  async send(method: string, path: string, body: string | Uint8Array, wrong: Wrong = {}, contentType = 'application/json', signal?: AbortSignal): Promise<Sent> {
    const sha = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex')
    const time = String(wrong.time ?? this.clock.now)
    const nonce = wrong.nonce ?? randomBytes(16).toString('hex')
    const digest = wrong.digest ?? sha(wrong.signed?.body ?? body)
    const text = `nexgile-relay-1\n${wrong.signed?.method ?? method}\n${wrong.signed?.path ?? path}\n${time}\n${nonce}\n${digest}`
    const signature = sign(null, Buffer.from(text), wrong.key ?? this.keys.privateKey).toString('base64url')
    const headers = { 'content-type': contentType, 'x-relay-id': wrong.relayId ?? this.relayId, 'x-relay-time': time, 'x-relay-nonce': nonce, 'x-relay-digest': digest, 'x-relay-signature': signature, ...wrong.headers }
    const res = await this.app.fetch(`http://api.test${path}`, { method, headers, body: body as NonNullable<RequestInit['body']>, ...(signal ? { signal } : {}) })
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers }
  }

  workBody(over: object = {}): string {
    return JSON.stringify({ version: this.version, sources: this.sources, busy: [], free: 8, ...over })
  }
  /** `free: 0` answers at once. */
  work(over: object = {}, wrong: Wrong = {}, signal?: AbortSignal): Promise<Sent> {
    return this.send('POST', '/api/v1/relay/work', this.workBody(over), wrong, 'application/json', signal)
  }
  async orders(over: object = {}): Promise<RelayOrder[]> {
    const sent = await this.work(over)
    if (sent.status !== 200) throw new Error(`answered ${sent.status} ${JSON.stringify(sent.body)}`)
    return (sent.body as RelayWorkResult).orders
  }
  answer(orderId: string, body: RelayAnswerBody | object, wrong: Wrong = {}): Promise<Sent> {
    return this.send('POST', `/api/v1/relay/orders/${orderId}/answer`, JSON.stringify(body), wrong)
  }
  file(orderId: string, bytes: Uint8Array, wrong: Wrong = {}): Promise<Sent> {
    return this.send('PUT', `/api/v1/relay/orders/${orderId}/file`, bytes, wrong, 'application/octet-stream')
  }

  /** Does what it is asked until `stop`, with an answer for each order. */
  serve(does: (order: RelayOrder) => Promise<RelayAnswerBody | { bytes: Uint8Array; read?: object }>): { stop(): Promise<void>; seen: RelayOrder[] } {
    const ends = new AbortController()
    const seen: RelayOrder[] = []
    const working = (async () => {
      while (!ends.signal.aborted) {
        const sent = await this.work({}, {}, ends.signal).catch(() => null)
        for (const order of (sent?.body as RelayWorkResult | undefined)?.orders ?? []) {
          seen.push(order)
          const answer = await does(order)
          if ('bytes' in answer) {
            await this.file(order.id, answer.bytes)
            await this.answer(order.id, { read: answer.read ?? {} })
          } else await this.answer(order.id, answer)
        }
      }
    })()
    return { seen, stop: async () => (ends.abort(), await working) }
  }
}
