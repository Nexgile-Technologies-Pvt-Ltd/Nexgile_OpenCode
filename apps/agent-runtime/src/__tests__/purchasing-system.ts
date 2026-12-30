/**
 * The made-up purchasing system behind the example `price-check`: orders, their prices and their drawings. Each booking has a key and happens once.
 * It makes a system of its own for each test of a package (docs/agents/tests.md), and has one that everybody shares under `/purchasing`.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'

export interface PurchasingSystem {
  /** Of the one that everybody shares: for the settings of a connection. */
  url: string
  /** For `test: { worlds, system: purchasing }`. */
  worlds: string
  /** What the shared one holds now. */
  orders: JsonObject[]
  /** What was booked in the shared one: `priced PO-2291`. */
  booked: string[]
  stop(): Promise<void>
}

export const ORDER: JsonObject = { number: 'PO-2291', part: 'Pump housing', price: '4200.00', state: 'open' }
const DEEDS: Record<string, string> = { 'POST price': 'priced', 'DELETE price': 'open', 'POST release': 'released' }

export function startPurchasing(shared: JsonObject[] = [ORDER]): PurchasingSystem {
  interface World {
    orders: JsonObject[]
    keys: Set<string>
    booked: string[]
  }
  const worldWith = (orders: JsonObject[]): World => ({ orders: structuredClone(orders), keys: new Set(), booked: [] })
  const everybodys = worldWith(shared)
  const worlds = new Map<string, World>()
  const no = (status: number, error: string) => Response.json({ error }, { status })

  async function answer(world: World, method: string, path: string, request: Request): Promise<Response> {
    if (path === '/_dev/state') return Response.json({ purchasing: { orders: world.orders } })
    if (path.startsWith('/_dev/')) return Response.json({})
    const [, number, deed] = /^\/purchasing\/orders\/([^/]+)(?:\/(price|release))?$/.exec(path) ?? []
    const order = world.orders.find((one) => one.number === decodeURIComponent(number ?? ''))
    if (!order) return no(404, 'There is no such order.')
    if (method === 'GET' && !deed) return Response.json(order)
    const state = DEEDS[`${method} ${deed}`]
    if (state === undefined) return no(405, 'Nobody does that here.')
    const key = request.headers.get('idempotency-key')
    if (!key) return no(400, 'A booking needs a key.')
    if (!world.keys.has(key)) {
      const { price } = state === 'priced' ? ((await request.json()) as JsonObject) : order
      if (typeof price !== 'string') return no(400, 'A price is missing.')
      world.keys.add(key)
      world.booked.push(`${state} ${order.number as string}`)
      Object.assign(order, { state, price })
    }
    return Response.json(order)
  }

  let origin = ''
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/_dev/worlds') {
        const { start = {} } = (await request.json()) as { start?: { purchasing?: { orders?: JsonObject[] } } }
        const id = crypto.randomUUID()
        worlds.set(id, worldWith(start.purchasing?.orders ?? []))
        return Response.json({ id, url: `${origin}/w/${id}`, urls: { purchasing: `${origin}/w/${id}/purchasing` } })
      }
      const [, id, rest] = /^\/(?:_dev\/worlds|w)\/([^/]+)(\/.*)?$/.exec(pathname) ?? []
      if (id === undefined) return answer(everybodys, request.method, pathname, request)
      const world = worlds.get(id)
      if (!world) return no(404, 'There is no such world.')
      if (rest === undefined) return worlds.delete(id), Response.json({})
      return answer(world, request.method, rest, request)
    },
  })
  origin = `http://127.0.0.1:${server.port}`
  return { url: `${origin}/purchasing`, worlds: `${origin}/_dev/worlds`, orders: everybodys.orders, booked: everybodys.booked, stop: () => server.stop(true) }
}
