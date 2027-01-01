/**
 * The company's proxy, for what does not find it by itself (CTL-10, docs/cloud/single-customer.md#the-network-of-the-company). In Bun `fetch` and the client for
 * files follow HTTPS_PROXY and NO_PROXY. A WebSocket takes a proxy only by name, and the SDK of AWS opens its connections past both, so each of them asks here.
 */
import { FetchHttpHandler } from '@smithy/fetch-http-handler'

type Env = Record<string, string | undefined>

const said = (name: string, env: Env): string => (env[name] ?? env[name.toLowerCase()] ?? '').trim()

/** NO_PROXY as `fetch` reads it: names with everything below them, `*`, and an address as it stands. */
function isDirect({ hostname, port }: URL, list: string): boolean {
  return list.split(',').map((one) => one.trim().toLowerCase()).filter(Boolean).some((one) => {
    if (one === '*') return true
    const [, name = '', at] = /^\*?\.?(.*?)(?::(\d+))?$/.exec(one) ?? []
    return (at === undefined || at === (port || '443')) && (hostname === name || hostname.endsWith(`.${name}`))
  })
}

/** What `new WebSocket` takes beside the address. An address without TLS is one of our own programs. */
export function throughProxy(address: string | URL, env: Env = process.env): { proxy?: string } {
  const url = new URL(address)
  const proxy = said('HTTPS_PROXY', env)
  return proxy && url.protocol === 'wss:' && !isDirect(url, said('NO_PROXY', env)) ? { proxy } : {}
}

/** What a client of AWS's SDK takes: where there is a proxy it asks with `fetch`, which knows by itself who is asked straight. */
export const sdkWay = (o: { requestTimeout?: number; connectionTimeout?: number } = {}, env: Env = process.env): { requestHandler?: FetchHttpHandler | typeof o } =>
  said('HTTPS_PROXY', env) ? { requestHandler: new FetchHttpHandler({ ...(o.requestTimeout !== undefined && { requestTimeout: o.requestTimeout }) }) } : Object.keys(o).length > 0 ? { requestHandler: o } : {}
