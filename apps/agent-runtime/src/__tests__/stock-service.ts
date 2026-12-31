/** A made-up service for the tests of calls by the clock (STP-6, #2174). It takes nobody without its key, as real ones do, and counts what it did for each key of a call. */
export const STOCK_SECRET = 'made-up-stock-9f2kd83jx7'

export interface Asked {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}
export interface StockService {
  url: string
  asked: Asked[]
  /** What the next calls get, one after the other. With nothing here, 204 to whoever writes and a small JSON to whoever reads. */
  next: Array<Response | ((asked: Asked) => Response | Promise<Response>)>
  /** What it does before every other answer. */
  usual: (asked: Asked) => Promise<void> | void
  stop(): Promise<void>
}

export function openStock(): StockService {
  const service: StockService = { url: '', asked: [], next: [], usual: () => {}, stop: async () => {} }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const asked: Asked = { method: request.method, path: pathname + search, headers: Object.fromEntries(request.headers), body: await request.text() }
      service.asked.push(asked)
      if (asked.headers['x-api-key'] !== STOCK_SECRET) return Response.json({ error: 'no key' }, { status: 401 })
      const reply = service.next.shift()
      if (reply) return typeof reply === 'function' ? reply(asked) : reply
      await service.usual(asked)
      return request.method === 'GET' || request.method === 'HEAD' ? Response.json({ exported: 12 }) : new Response(null, { status: 204 })
    },
  })
  service.url = server.url.origin
  service.stop = () => server.stop(true)
  return service
}
