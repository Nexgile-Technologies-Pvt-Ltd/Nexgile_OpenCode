/**
 * The made-up sales system behind the example `offer`: offers to customers, and the report of a month. Each booking has a key and happens once.
 * It makes a system of its own for each test of a package (docs/agents/tests.md), and has one that everybody shares under `/sales`.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'

export interface Sales {
  offers: JsonObject[]
  reports: JsonObject[]
}
export interface SalesSystem {
  /** Of the one that everybody shares: for the settings of a connection. */
  url: string
  /** For `test: { worlds, system: sales }`. */
  worlds: string
  /** What the shared one holds now. */
  sales: Sales
  /** What was booked in the shared one: `accepted 4711`. */
  booked: string[]
  stop(): Promise<void>
}

export const OFFER: JsonObject = { number: '4711', contact: 'j.weber@partner.test', contact_name: 'Jonas Weber', language: 'de', first_count: 10, first_day: '2027-01-05', second_count: 2, second_day: '2027-01-19', total: '8400.00', state: 'sent' }

export function startSales(shared: Partial<Sales> = {}): SalesSystem {
  interface World extends Sales {
    keys: Set<string>
    booked: string[]
  }
  const worldWith = ({ offers = [], reports = [] }: Partial<Sales>): World => ({ offers: structuredClone(offers), reports: structuredClone(reports), keys: new Set(), booked: [] })
  const everybodys = worldWith({ offers: [OFFER], ...shared })
  const worlds = new Map<string, World>()
  const no = (status: number, error: string) => Response.json({ error }, { status })

  async function answer(world: World, method: string, path: string, request: Request): Promise<Response> {
    if (path === '/_dev/state') return Response.json({ sales: { offers: world.offers, reports: world.reports } })
    if (path.startsWith('/_dev/')) return Response.json({})
    const [, kind, name, deed] = /^\/sales\/(offers|reports)\/([^/]+)(?:\/(acceptance|publication))?$/.exec(path) ?? []
    const [row, state] = kind === 'offers' ? [world.offers.find(({ number }) => number === decodeURIComponent(name!)), 'accepted'] : [world.reports.find(({ month }) => month === name), 'published']
    if (!row) return no(404, 'There is no such thing.')
    if (method === 'GET' && !deed) return Response.json(row)
    if (method !== 'POST' || !deed) return no(405, 'Nobody does that here.')
    const key = request.headers.get('idempotency-key')
    if (!key) return no(400, 'A booking needs a key.')
    if (!world.keys.has(key)) {
      world.keys.add(key)
      world.booked.push(`${state} ${decodeURIComponent(name!)}`)
      Object.assign(row, { state })
    }
    return Response.json(row)
  }

  let origin = ''
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/_dev/worlds') {
        const { start = {} } = (await request.json()) as { start?: { sales?: Partial<Sales> } }
        const id = crypto.randomUUID()
        worlds.set(id, worldWith(start.sales ?? {}))
        return Response.json({ id, url: `${origin}/w/${id}`, urls: { sales: `${origin}/w/${id}/sales` } })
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
  return { url: `${origin}/sales`, worlds: `${origin}/_dev/worlds`, sales: everybodys, booked: everybodys.booked, stop: () => server.stop(true) }
}
