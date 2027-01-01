/**
 * MCH-9 (#2334): what a runner on a customer's machine asks the platform for. The runner knows one address, a name that only its own closed network has
 * (`http://platform.machine.internal:4101`); the program on the machine passes the request on through its connection, and here it is given to the same
 * application that the internal listener serves, in this process. So a runner there is checked, limited and recorded like every other one, and no port of the
 * company or of ours is opened for it.
 *
 * Only what a runner needs goes through (`WAYS`): its control channel, the platform's public keys, the Git addresses of this service, and the tools of
 * Specs. What an operator or a monitor asks the internal listener for (`/metrics`, `/internal/v1/admin/…`) does not, and no WebSocket: the one that runners have
 * leads to systems in a company's network (`relay/systems`), and what a workspace on this machine reaches is said by the list of its administrator.
 */
import type { PlatformApp } from '../../http/app.ts'
import type { Logger } from '../../observability/logger.ts'
import { markFromMachine } from './origin.ts'
import { answerThrough } from './wire/http.ts'
import { HTTP_ANSWER_HEADERS, HTTP_HEADERS, MACHINE_PLATFORM_URL, type StreamOpen } from './wire/messages.ts'
import { CLOSED, type MuxStream } from './wire/mux.ts'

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

export interface InwardApps {
  internal: Pick<PlatformApp, 'app'>
  public: Pick<PlatformApp, 'app'>
}

export function createInward(o: { apps(): InwardApps; logger: Logger }) {
  const busy = new Map<string, number>()

  return async function take(from: { machineId: string; clientIp: string }, stream: MuxStream, ask: Extract<StreamOpen, { k: 'http' }>): Promise<void> {
    const refuse = (status: number, text: string) => {
      // what it still says is read, and nobody listens
      stream.handle({})
      stream.send(JSON.stringify({ status, headers: { 'content-type': 'text/plain; charset=utf-8' } }))
      stream.send(new TextEncoder().encode(text))
      stream.end()
    }
    // the path as a server would read it: `/internal/v1/runner/../../metrics` is `/internal/metrics`
    const url = URL.parse(ask.path, MACHINE_PLATFORM_URL)
    const way = url?.origin === MACHINE_PLATFORM_URL ? WAYS.find((w) => w.path.test(decoded(url.pathname))) : undefined
    if (!url || !way) return refuse(404, 'Not found.')
    const running = busy.get(from.machineId) ?? 0
    if (running >= AT_ONCE) return refuse(503, 'Too many requests at the same time.')
    busy.set(from.machineId, running + 1)

    const headers = new Headers({ host: url.host })
    for (const name of HTTP_HEADERS) if (ask.headers[name] !== undefined) headers.set(name, ask.headers[name])
    try {
      await answerThrough(stream, {
        hasBody: ask.method !== 'GET' && ask.method !== 'HEAD',
        ask: async (body, signal) => {
          const request = new Request(url.href, { method: ask.method, headers, signal, ...(body ? { body, duplex: 'half' } : {}) } as RequestInit)
          markFromMachine(request, from.machineId)
          return o.apps()[way.to].app.fetch(request, { socketIp: from.clientIp, allowSilence: () => {} } as never)
        },
        headOf(response) {
          const out: Record<string, string> = {}
          for (const name of HTTP_ANSWER_HEADERS) {
            const value = response.headers.get(name)
            if (value !== null) out[name] = value
          }
          return JSON.stringify({ status: response.status, headers: out })
        },
      })
    } catch (err) {
      if (!stream.closed) {
        o.logger.warn('A request of a runner on a customer\'s machine failed', { event: 'machines.inward_failed', machine_id: from.machineId, error_message: err instanceof Error ? err.message.slice(0, 200) : 'error' })
        stream.close(CLOSED.failed, 'the request failed')
      }
    } finally {
      const left = (busy.get(from.machineId) ?? 1) - 1
      if (left > 0) busy.set(from.machineId, left)
      else busy.delete(from.machineId)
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
