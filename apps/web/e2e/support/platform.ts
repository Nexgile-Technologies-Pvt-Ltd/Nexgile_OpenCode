/**
 * `@nexgile/platform-client` over a Playwright request context (WEB-11 step 3): the fixtures create
 * organisations, invitations and members through the same typed client the web app uses, in cookie
 * mode, with the cookies of the signed-in person's context (a page's `page.request`, or a context
 * of its own). The client adds the CSRF token from `GET /api/v1/me` on unsafe methods, and this
 * adapter the web origin as `Origin`, as the browser does.
 */
import { request as playwrightRequest, type APIRequestContext } from '@playwright/test'
import { createPlatformClient, type PlatformClient } from '@nexgile/platform-client'
import { noteGoneOrg } from './gone-orgs.ts'
import { stack } from './stack.ts'

/** A `fetch` that sends through `context`, so its cookies go with every call and come back from it. */
export function requestContextFetch(context: APIRequestContext, timeoutMs = 30_000): typeof fetch {
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const headers: Record<string, string> = {}
    new Headers(init.headers).forEach((value, name) => { headers[name] = value })
    // A browser sends its origin with every POST, PUT, PATCH and DELETE, and platform-api refuses a
    // cookie request without one (its cross-site check); a request context sends none of its own
    const method = (init.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD' && !('origin' in headers)) headers.origin = new URL(stack.web).origin
    // JSON as text, or a route's raw bytes (SAG-03's skill bundle, `call(id, input, { rawBody: { bytes } })`)
    const body = init.body
    if (body !== undefined && body !== null && typeof body !== 'string' && !(body instanceof Uint8Array)) throw new TypeError('requestContextFetch sends text or bytes only (the platform client sends JSON or a raw body)')
    noteGoneOrg(method, url)
    const response = await context.fetch(url, {
      method,
      headers,
      ...(typeof body === 'string' ? { data: body } : body instanceof Uint8Array ? { data: Buffer.from(body.buffer, body.byteOffset, body.byteLength) } : {}),
      failOnStatusCode: false,
      maxRedirects: 0,
      timeout: timeoutMs,
    })
    const status = response.status()
    const noBody = status === 204 || status === 205 || status === 304 || method === 'HEAD'
    const out = new Headers()
    for (const { name, value } of response.headersArray()) out.append(name, value)
    return new Response(noBody ? null : new Uint8Array(await response.body()), { status, statusText: response.statusText(), headers: out })
  }) as typeof fetch
}

/** The platform client in cookie mode over `context`, on the web origin (which proxies `/api`). `timeoutMs`: more for an answer that takes long by purpose. */
export function platformClient(context: APIRequestContext, timeoutMs = 30_000): PlatformClient {
  return createPlatformClient({ baseUrl: stack.web, auth: { type: 'cookie' }, fetch: requestContextFetch(context, timeoutMs), timeoutMs })
}

/** A request context of its own on the web origin (a person signed in apart from any page). */
export function newRequestContext(): Promise<APIRequestContext> {
  return playwrightRequest.newContext({ baseURL: stack.web })
}
