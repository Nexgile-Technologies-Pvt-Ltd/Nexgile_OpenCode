/**
 * SRC-10 (#913): every request of the relay to a system in the network. The host is looked up in the customer's list before a
 * connection is made, for each step of a redirect again, and a credential goes to the origin it is for and to no other.
 *
 * The proxy of this computer (`HTTPS_PROXY`) is for the way out to Nexgile only (server.ts): main.ts takes it out of the
 * environment, because Bun would send these requests there, too.
 */
import type { SafeResponse } from '../../platform-api/src/http/safe-fetch.ts'
import { HostNotListed, isListed, type HostEntry } from './hosts.ts'

/** Bytes of an answer that is read whole. */
const ANSWER_MAX_BYTES = 32 * 1024 * 1024
const ANSWER_MS = 30_000
const CREDENTIALS = new Set(['authorization', 'private-token'])

export interface NetworkRequest {
  method?: string
  headers?: Record<string, string>
  body?: string | Uint8Array | Blob
  signal?: AbortSignal | undefined
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  /** The answer's bytes as they come, for a 2xx. */
  stream?: boolean
}

/** Nobody answered, or not as HTTP. `word`: of `KNOWLEDGE_CONNECTION_PROBLEMS`. */
export class NoAnswer extends Error {
  override readonly name = 'NoAnswer'
  constructor(readonly word: 'address_unknown' | 'unreachable') {
    super(word === 'address_unknown' ? 'The name of the host is not known here.' : 'The host did not answer.')
  }
}

export interface Network {
  request(address: string, init?: NetworkRequest): Promise<SafeResponse>
}

/** `ca`: what to trust besides the well-known certificates. */
export function networkOf(hosts: readonly HostEntry[], opts: { ca?: string[]; fetch?: typeof fetch } = {}): Network {
  const send = opts.fetch ?? fetch
  return {
    async request(address, init = {}) {
      const { timeoutMs = ANSWER_MS, maxBytes = ANSWER_MAX_BYTES, maxRedirects = 0, stream = false } = init
      // a download goes on as long as whoever asked waits; an answer has its time
      const began = new AbortController()
      const timer = setTimeout(() => began.abort(new NoAnswer('unreachable')), timeoutMs)
      const signal = init.signal ? AbortSignal.any([init.signal, began.signal]) : began.signal
      try {
        let url = new URL(address)
        let headers = { ...init.headers }
        for (let step = 0; ; step++) {
          if (!isListed(hosts, url)) throw new HostNotListed()
          const res = await send(url.href, { method: init.method ?? 'GET', headers, body: init.body ?? null, redirect: 'manual', signal, ...(opts.ca ? { tls: { ca: opts.ca } } : {}) } as RequestInit)
          const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
          if (next !== null && step < maxRedirects) {
            await res.body?.cancel()
            const to = URL.parse(next, url.href)
            if (!to) throw new NoAnswer('unreachable')
            if (to.origin !== url.origin) headers = Object.fromEntries(Object.entries(headers).filter(([name]) => !CREDENTIALS.has(name.toLowerCase())))
            url = to
            continue
          }
          if (stream && res.ok && res.body) {
            clearTimeout(timer)
            return answerOf(res, new Uint8Array(), res.body)
          }
          return answerOf(res, await bytesOf(res, maxBytes))
        }
      } catch (err) {
        if (err instanceof HostNotListed || err instanceof NoAnswer) throw err
        init.signal?.throwIfAborted()
        throw new NoAnswer(/ENOTFOUND|EAI_AGAIN|DNS/i.test(`${(err as { code?: unknown }).code ?? ''}`) ? 'address_unknown' : 'unreachable')
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

async function bytesOf(res: Response, max: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength
    if (size > max) throw new NoAnswer('unreachable')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function answerOf(res: Response, body: Uint8Array, stream?: ReadableStream<Uint8Array>): SafeResponse {
  const text = () => new TextDecoder().decode(body)
  return { status: res.status, headers: res.headers, body, ...(stream ? { stream } : {}), text, json: () => JSON.parse(text()) as unknown }
}
