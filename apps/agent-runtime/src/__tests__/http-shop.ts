/** The shop of `worker-shop.ts` over HTTP: it takes one key at a time, as a business system whose key runs out. */
import { FILES } from './worker-shop.ts'

export interface HttpShop {
  /** The key that it takes now. */
  key: string
  url: string
  /** The number of each refund, by its order. */
  refunds: Map<string, string>
  /** The orders for which it has booked one, as often as it was asked to. */
  booked: string[]
  /** How often somebody came with another key. */
  refused: number
  /** What its log has of each call: `POST /refunds`, and the number that came with it. */
  log: Array<{ call: string; correlation: string | null }>
  /** How it answers about an order. An update of the shop can change that, and it can say no. */
  order: (order: string, amount: string) => Record<string, unknown> | Response
  stop(): Promise<void>
}

export function startHttpShop(key: string): HttpShop {
  const shop: HttpShop = { key, url: '', refunds: new Map(), booked: [], refused: 0, log: [], order: (order, amount) => ({ order, amount }), stop: () => server.stop(true) }
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      const [, what, id = ''] = pathname.split('/')
      shop.log.push({ call: `${request.method} ${pathname}`, correlation: request.headers.get('x-correlation-id') })
      if (request.headers.get('authorization') !== `Bearer ${shop.key}`) {
        if (request.headers.has('authorization')) shop.refused++
        return new Response('No.', { status: 401 })
      }
      if (what === 'me') return Response.json({ name: 'agents' })
      if (what === 'orders') {
        const answer = shop.order(id, `${/\d+/.exec(id)![0]}.00`)
        return answer instanceof Response ? answer : Response.json(answer)
      }
      if (request.method === 'GET') return Response.json({ state: shop.refunds.has(id) ? 'booked' : 'none' })
      const { order } = (await request.json()) as { order: string }
      shop.booked.push(order)
      shop.refunds.set(order, `R-${order}`)
      return Response.json({ refundId: `R-${order}` })
    },
  })
  shop.url = server.url.origin
  return shop
}

const over = (path: string, call: string): string => FILES[path]!.replace(/^call: .*$/m, `call: ${call}`)
export const HTTP_FILES: Record<string, string> = {
  ...FILES,
  'connections.yaml': 'connections:\n  shop: { kind: http, access: itself }\n',
  'ontology/reads/get-order.yaml': over('ontology/reads/get-order.yaml', '{ method: GET, path: "/orders/{order}" }'),
  'ontology/reads/get-refund.yaml': over('ontology/reads/get-refund.yaml', '{ method: GET, path: "/refunds/{order}" }'),
  'ontology/actions/book-refund.yaml': over('ontology/actions/book-refund.yaml', '{ method: POST, path: /refunds }'),
}
