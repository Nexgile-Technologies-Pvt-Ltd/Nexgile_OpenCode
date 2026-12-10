/**
 * Resolve method/body/headers from fetch(input, init), including Request inputs.
 */
export async function resolveRequestContext(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<{ bodyStr?: string; normalizedInit: RequestInit }> {
  // Prefer explicit init body (already detached from Request stream)
  if (typeof init?.body === 'string') {
    return { bodyStr: init.body, normalizedInit: init };
  }

  // Fallback: parse Request body when caller used fetch(new Request(...))
  if (input instanceof Request) {
    try {
      const bodyStr = await input.clone().text();
      const normalizedInit: RequestInit = {
        method: init?.method ?? input.method,
        headers: init?.headers ?? input.headers,
        body: init?.body ?? bodyStr,
      };
      return { bodyStr, normalizedInit };
    } catch {
      // Ignore body read errors — interception will be skipped
    }
  }

  return { bodyStr: undefined, normalizedInit: init ?? {} };
}

/**
 * RUN-20: the URL a request to `url` goes to through the cloud runner's key proxy, when `url`'s host is one of
 * `hosts`; null otherwise (the request goes where it was going). `proxyUrl` is the grant's address
 * (`http://127.0.0.1:<port>/k/<route>`): `https://api.deepseek.com/chat/completions` becomes
 * `<proxyUrl>/api.deepseek.com/chat/completions`.
 */
export function keyProxyUrlFor(url: string, proxyUrl: string, hosts: ReadonlySet<string>): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  if (parsed.username || parsed.password) return null
  const host = parsed.host.toLowerCase()
  if (!hosts.has(host)) return null
  return `${proxyUrl.replace(/\/+$/, '')}/${host}${parsed.pathname}${parsed.search}`
}

type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/**
 * RUN-20: `fetch` with every request to one of the key proxy's hosts sent to the proxy instead (`NEXGILE_KEY_PROXY_URL`,
 * `NEXGILE_KEY_PROXY_HOSTS`, set by the cloud runner for the Pi subprocess), never through an HTTP proxy; `fetch` as it
 * is without them (the desktop). The agent process holds a token, which the proxy swaps for the key.
 */
export function withKeyProxy(fetchFn: FetchFn, env: Record<string, string | undefined> = process.env): FetchFn {
  const proxyUrl = env.NEXGILE_KEY_PROXY_URL?.trim()
  const hosts = new Set((env.NEXGILE_KEY_PROXY_HOSTS ?? '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean))
  if (!proxyUrl || hosts.size === 0) return fetchFn
  return (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const target = keyProxyUrlFor(url, proxyUrl, hosts)
    if (!target) return fetchFn(input, init)
    // Bun's `proxy` option: loopback is never sent through the HTTP proxy the original host would have used
    const { proxy: _proxy, ...rest } = (init ?? {}) as RequestInit & { proxy?: string }
    if (input instanceof Request) return fetchFn(new Request(target, input), rest)
    return fetchFn(target, rest)
  }
}
