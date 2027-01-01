/**
 * The same person at another address (CTL-4): every address of 127.0.0.0/8 is this machine's own, so a request can leave from one of them, and
 * platform-api, which has no proxy in front of it on the local stack, sees it come from there.
 */
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import type { Page } from '@playwright/test'
import { stack } from './stack.ts'

export interface Answered {
  status: number
  headers: IncomingHttpHeaders
  body: Buffer
}

/** One request to platform-api from `address`. A stream is answered with its head alone. */
export function askFrom(address: string, path: string, { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string | Buffer | null } = {}): Promise<Answered> {
  const { hostname, port } = new URL(stack.api)
  return new Promise((done, fail) => {
    const asked = httpRequest({ hostname, port, path, method, headers, localAddress: address }, (res) => {
      const { statusCode: status = 0, headers: heads } = res
      if (heads['content-type']?.startsWith('text/event-stream')) {
        done({ status, headers: heads, body: Buffer.alloc(0) })
        asked.destroy()
        return
      }
      const parts: Buffer[] = []
      res.on('data', (part: Buffer) => parts.push(part))
      res.on('end', () => done({ status, headers: heads, body: Buffer.concat(parts) }))
      res.on('error', fail)
    })
    asked.on('error', fail)
    asked.end(body ?? undefined)
  })
}

/** From now on the browser of this page asks platform-api from `address`; answers how it goes back to where it was. Streams that are taken stay where they are. */
export async function goTo(page: Page, address: string): Promise<() => Promise<void>> {
  const all = /\/api\/v1\//
  const context = page.context()
  await context.route(all, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    try {
      // WebKit adds the cookies only after a request went through here
      const cookie = (await context.cookies(url.href)).map(({ name, value }) => `${name}=${value}`).join('; ')
      const { status, headers, body } = await askFrom(address, `${url.pathname}${url.search}`, { method: request.method(), headers: { ...(cookie && { cookie }), ...(await request.allHeaders()) }, body: request.postDataBuffer() })
      if (headers['content-type']?.startsWith('text/event-stream')) return await route.fallback()
      const { 'content-length': _, 'transfer-encoding': __, connection: ___, ...rest } = headers
      await route.fulfill({ status, body, headers: Object.fromEntries(Object.entries(rest).flatMap(([key, value]) => (value === undefined ? [] : [[key, Array.isArray(value) ? value.join('\n') : value]]))) })
    } catch {
      // the page went away meanwhile
      await route.abort().catch(() => undefined)
    }
  })
  return () => context.unroute(all)
}
