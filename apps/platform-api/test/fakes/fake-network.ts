/**
 * The network of the Git host fakes (PLT-06): a resolver that maps test host names to the addresses a test chooses
 * (public ones, `10.0.0.5`, …), and a fetch that delivers `https://<host>/…` to the local fake serving that host over
 * plain HTTP. `safeFetch` checks the URL and the resolved addresses before it calls this fetch, exactly as in
 * production; only the TLS hop is left out. A host without a server fails like an unreachable one.
 */
export interface FakeRoute {
  /** What the host name resolves to. */
  addresses: readonly string[]
  /** The local port of the fake that answers for it; none: the connection fails. */
  port?: number
}

export interface FakeNetwork {
  route(host: string, route: FakeRoute): void
  /** Where a host is delivered to now, to put it back after it was away. */
  portOf(host: string): number | undefined
  resolve(host: string): Promise<readonly string[]>
  fetch(input: string, init: RequestInit): Promise<Response>
  /** Every URL fetched, in order (the token never: it is in a header). */
  readonly calls: string[]
}

export function createFakeNetwork(): FakeNetwork {
  const routes = new Map<string, FakeRoute>()
  const calls: string[] = []
  return {
    calls,
    route(host, route) {
      routes.set(host.toLowerCase(), route)
    },
    portOf: (host) => routes.get(host.toLowerCase())?.port,
    async resolve(host) {
      const r = routes.get(host.toLowerCase())
      if (!r) throw new Error(`getaddrinfo ENOTFOUND ${host}`)
      return r.addresses
    },
    async fetch(input, init) {
      const url = new URL(input)
      calls.push(url.href)
      const r = routes.get(url.host.toLowerCase()) ?? routes.get(url.hostname.toLowerCase())
      if (!r?.port) throw new TypeError(`connect ECONNREFUSED ${url.host}`)
      const headers = new Headers(init.headers)
      headers.set('x-fake-host', url.host)
      return fetch(`http://127.0.0.1:${r.port}${url.pathname}${url.search}`, { ...init, headers })
    },
  }
}
