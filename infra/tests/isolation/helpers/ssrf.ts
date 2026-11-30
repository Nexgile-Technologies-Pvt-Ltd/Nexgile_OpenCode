/**
 * OPS-12 step 8a: the targets a customer-supplied URL must never reach from platform-api (threat T5 of OPS-05), and a
 * listener that records every request it gets, so a case can show that a refused target saw nothing.
 *
 * Locally the listener runs on the loopback address, so it stands for the loopback targets (an address and a host name
 * that resolves to one); the metadata and private-range addresses have no listener here. Its `/redirect` path answers
 * 302 to the metadata address, the shape of "a public URL that redirects to one" (truly public only against staging,
 * OPS-12 M3).
 */
export interface Listener {
  /** `http://127.0.0.1:<port>`. */
  url: string
  port: number
  requests: Array<{ method: string; path: string }>
  stop(): void
}

export const METADATA_URL = 'http://169.254.169.254/latest/meta-data/'

/** Starts a listener on a free loopback port. */
export function listen(): Listener {
  const requests: Listener['requests'] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const url = new URL(req.url)
      requests.push({ method: req.method, path: url.pathname })
      if (url.pathname === '/redirect') return new Response(null, { status: 302, headers: { location: METADATA_URL } })
      return new Response('listener', { status: 200 })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, port: server.port!, requests, stop: () => server.stop(true) }
}

export interface SsrfTarget {
  label: string
  url: string
  /** True when `listener` records a request that reaches this target. */
  listened: boolean
}

/** The five targets of step 8a, `listener` standing for the loopback ones. */
export function ssrfTargets(listener: Listener, internalPort = Number(process.env.NEXGILE_DEV_PLATFORM_INTERNAL_PORT || 4101)): SsrfTarget[] {
  return [
    { label: 'the cloud metadata address', url: 'http://169.254.169.254/', listened: false },
    { label: "platform-api's internal listener", url: `http://127.0.0.1:${internalPort}/`, listened: false },
    { label: 'a private-range address', url: 'http://10.0.0.1/', listened: false },
    { label: 'a loopback address (listener)', url: `${listener.url}/target`, listened: true },
    { label: 'a host name that resolves to a loopback address (listener)', url: `http://localhost:${listener.port}/target`, listened: true },
    { label: 'a URL that redirects to the metadata address (listener)', url: `${listener.url}/redirect`, listened: true },
  ]
}
