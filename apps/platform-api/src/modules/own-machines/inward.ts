/**
 * MCH-9 (#2334): what a runner on a customer's machine asks the platform for. The runner knows one address, a name that only its own closed network has
 * (`http://platform.machine.internal:4101`); the program on the machine passes the request on through its connection, and here it is given to the same
 * application that the internal listener serves, in this process. So a runner there is checked, limited and recorded like every other one, and no port of the
 * company or of ours is opened for it.
 *
 * Only what a runner needs goes through (`WAYS`): its control channel, the platform's public keys, the Git addresses of this service, and the tools of
 * Specs. What an operator or a monitor asks the internal listener for (`/metrics`, `/internal/v1/admin/…`) does not.
 */
import type { PlatformApp } from '../../http/app.ts'
import type { Logger } from '../../observability/logger.ts'
import { markFromMachine } from './origin.ts'
import { HTTP_ANSWER_HEADERS, HTTP_HEADERS, MACHINE_PLATFORM_URL, type StreamOpen } from './wire/messages.ts'
import { CLOSED, PART_BYTES, type MuxStream } from './wire/mux.ts'

type Listener = 'internal' | 'public'
const WAYS: ReadonlyArray<{ path: RegExp; to: Listener }> = [
  { path: /^\/internal\/v1\/runner\/[^?#]*$/, to: 'internal' },
  { path: /^\/internal\/v1\/jwks\.json$/, to: 'internal' },
  { path: /^\/api\/v1\/git\/[^?#]*$/, to: 'public' },
  { path: /^\/api\/v1\/git-(?:relay|person)\/[^?#]*$/, to: 'public' },
  { path: /^\/mcp(?:\/[^?#]*)?$/, to: 'public' },
]
/** Requests of one machine that are answered at the same time. */
const AT_ONCE = 1_024
/** A body of which nobody takes anything. */
const QUEUE_PARTS = 16

export interface InwardApps {
  internal: Pick<PlatformApp, 'app'>
  public: Pick<PlatformApp, 'app'>
}

export function createInward(o: { apps(): InwardApps; logger: Logger }) {
  const busy = new Map<string, number>()

  return async function take(from: { machineId: string; clientIp: string }, stream: MuxStream, ask: Extract<StreamOpen, { k: 'http' }>): Promise<void> {
    const answer = (status: number, text: string) => {
      stream.send(JSON.stringify({ status, headers: { 'content-type': 'text/plain; charset=utf-8' } }))
      stream.send(new TextEncoder().encode(text))
      stream.end()
    }
    // the path as a server would read it: `/internal/v1/runner/../../metrics` is `/internal/metrics`
    const url = URL.canParse(ask.path, MACHINE_PLATFORM_URL) ? new URL(ask.path, MACHINE_PLATFORM_URL) : null
    const way = url && url.origin === MACHINE_PLATFORM_URL ? WAYS.find((w) => w.path.test(decoded(url.pathname))) : undefined
    if (!url || !way) return answer(404, 'Not found.')
    const running = busy.get(from.machineId) ?? 0
    if (running >= AT_ONCE) return answer(503, 'Too many requests at the same time.')
    busy.set(from.machineId, running + 1)

    const headers = new Headers()
    for (const name of HTTP_HEADERS) if (ask.headers[name] !== undefined) headers.set(name, ask.headers[name])
    headers.set('host', url.host)
    const stop = new AbortController()
    const hasBody = ask.method !== 'GET' && ask.method !== 'HEAD'
    let body: ReadableStream<Uint8Array> | undefined
    let isOver = false
    const over = () => {
      if (isOver) return
      isOver = true
      const left = (busy.get(from.machineId) ?? 1) - 1
      if (left > 0) busy.set(from.machineId, left)
      else busy.delete(from.machineId)
    }
    if (hasBody) {
      let taken: (() => void) | null = null
      let controller!: ReadableStreamDefaultController<Uint8Array>
      let ended = false
      body = new ReadableStream<Uint8Array>(
        {
          start: (c) => void (controller = c),
          pull: () => (taken?.(), void (taken = null)),
          cancel: () => ((ended = true), taken?.(), void (taken = null)),
        },
        { highWaterMark: QUEUE_PARTS },
      )
      stream.handle({
        async onMessage(part) {
          if (ended || typeof part === 'string' || part.byteLength === 0) return
          controller.enqueue(part)
          if ((controller.desiredSize ?? 0) <= 0) await new Promise<void>((resolve) => (taken = resolve))
        },
        onEnd() {
          if (!ended) controller.close()
          ended = true
        },
        onClose() {
          if (!ended) controller.error(new Error('the machine closed the request'))
          ended = true
          stop.abort()
        },
      })
    } else stream.handle({ onClose: () => stop.abort() })

    try {
      const request = new Request(url.href, { method: ask.method, headers, signal: stop.signal, ...(body ? { body, duplex: 'half' } : {}) } as RequestInit)
      markFromMachine(request, from.machineId)
      const { app } = o.apps()[way.to]
      const response = await app.fetch(request, { socketIp: from.clientIp, allowSilence: () => {} } as never)
      const out: Record<string, string> = {}
      for (const name of HTTP_ANSWER_HEADERS) {
        const value = response.headers.get(name)
        if (value !== null) out[name] = value
      }
      stream.send(JSON.stringify({ status: response.status, headers: out }))
      if (response.body) {
        const reader = response.body.getReader()
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
          if (stream.closed) {
            await reader.cancel().catch(() => {})
            break
          }
          for (let at = 0; at < part.value.byteLength; at += PART_BYTES * 4) stream.send(part.value.subarray(at, at + PART_BYTES * 4))
          await stream.ready()
        }
      }
      stream.end()
    } catch (err) {
      if (!stream.closed) {
        o.logger.warn('A request of a runner on a customer\'s machine failed', { event: 'machines.inward_failed', machine_id: from.machineId, error_message: err instanceof Error ? err.message.slice(0, 200) : 'error' })
        stream.close(CLOSED.failed, 'the request failed')
      }
    } finally {
      over()
    }
  }
}

function decoded(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return ''
  }
}
