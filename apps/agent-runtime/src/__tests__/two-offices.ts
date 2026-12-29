/**
 * The made-up systems behind the packages `credit-check` and `new-offer` (packages/agent-spec/fixtures/v1): Ledgerly of the finance team and Offerly
 * of the sales team. Each booking has a key and happens once. Everybody shares one world, and each test of a package gets one of its own.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'

export interface Ledgerly {
  customers: Array<{ customerId: string; name: string; note: string }>
  payments: Array<{ number: string; customerId: string; late: boolean }>
}
export interface Offerly {
  offers: Array<{ enquiryId: string; text: string; state: string }>
}
interface World {
  ledgerly: Ledgerly
  offerly: Offerly
  keys: Set<string>
  booked: string[]
}
export interface TwoOffices {
  /** Of the world that everybody shares, for the settings of the connections. */
  urls: { ledgerly: string; offerly: string }
  /** For `test: { worlds, system: ledgerly }`. */
  worlds: string
  shared: World
  /** How many calls came, by `GET ledgerly/customers/C-1`. */
  calls: Map<string, number>
  /** What a test does after a call has done its work and before anybody hears of it. */
  before(called: string): Promise<void> | void
  stop(): Promise<void>
}

const CUSTOMERS: Ledgerly = {
  customers: [{ customerId: 'C-1', name: 'Ada Lind', note: '' }, { customerId: 'C-2', name: 'Ben Okoro', note: '' }],
  payments: [{ number: 'P-1', customerId: 'C-1', late: true }, { number: 'P-2', customerId: 'C-1', late: false }, { number: 'P-3', customerId: 'C-2', late: false }],
}

export function startTwoOffices(): TwoOffices {
  const worldWith = ({ ledgerly, offerly }: { ledgerly?: Partial<Ledgerly>; offerly?: Partial<Offerly> }): World => ({
    ledgerly: structuredClone({ customers: ledgerly?.customers ?? [], payments: ledgerly?.payments ?? [] }), offerly: structuredClone({ offers: offerly?.offers ?? [] }), keys: new Set(), booked: [],
  })
  const shared = worldWith({ ledgerly: CUSTOMERS })
  const worlds = new Map<string, World>()
  const calls = new Map<string, number>()
  const no = (status: number, error: string) => Response.json({ error }, { status })

  async function answer(world: World, request: Request, path: string): Promise<Response> {
    if (path === '/_dev/state') return Response.json({ ledgerly: world.ledgerly, offerly: world.offerly })
    if (path.startsWith('/_dev/')) return Response.json({})
    const { method } = request
    const called = `${method} ${path.slice(1)}`
    calls.set(called, (calls.get(called) ?? 0) + 1)
    const [, system, kind, name, part] = /^\/(ledgerly|offerly)\/(customers|offers)\/([^/]+)(?:\/(payments|note))?$/.exec(path) ?? []
    if (system === undefined) return no(404, 'There is no such page.')
    const id = decodeURIComponent(name!)
    const key = request.headers.get('idempotency-key')
    if (method !== 'GET' && !key) return no(400, 'A booking needs a key.')
    const isNew = key !== null && !world.keys.has(key)
    if (key) world.keys.add(key)
    if (kind === 'customers') {
      const customer = world.ledgerly.customers.find(({ customerId }) => customerId === id)
      if (!customer) return no(404, 'There is no such customer.')
      if (part === 'payments') return Response.json(world.ledgerly.payments.filter(({ customerId }) => customerId === id).map(({ number, late }) => ({ number, late })))
      if (part === 'note' && isNew) {
        customer.note = method === 'DELETE' ? '' : ((await request.json()) as { note: string }).note
        world.booked.push(`${method} note ${id}`)
      }
      return Response.json(customer)
    }
    const { offers } = world.offerly
    const offer = offers.find(({ enquiryId }) => enquiryId === id)
    if (method === 'PUT' && isNew) {
      const { text, state } = (await request.json()) as { text: string; state: string }
      world.booked.push(`PUT offer ${id}`)
      if (offer) Object.assign(offer, { text, state })
      else offers.push({ enquiryId: id, text, state })
    } else if (method === 'DELETE' && isNew && offer) {
      world.booked.push(`DELETE offer ${id}`)
      offers.splice(offers.indexOf(offer), 1)
    }
    return Response.json(offers.find(({ enquiryId }) => enquiryId === id) ?? { enquiryId: id, text: '', state: 'none' })
  }

  const urlsAt = (at: string) => ({ ledgerly: `${at}/ledgerly`, offerly: `${at}/offerly` })
  let origin = ''
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/_dev/worlds') {
        const { start = {} } = (await request.json()) as { start?: JsonObject }
        const id = crypto.randomUUID()
        worlds.set(id, worldWith(start))
        return Response.json({ id, url: `${origin}/w/${id}`, urls: urlsAt(`${origin}/w/${id}`) })
      }
      const [, id, rest] = /^\/(?:_dev\/worlds|w)\/([^/]+)(\/.*)?$/.exec(pathname) ?? []
      if (id === undefined) {
        const said = await answer(shared, request, pathname)
        await offices.before(`${request.method} ${pathname.slice(1)}`)
        return said
      }
      const world = worlds.get(id)
      if (!world) return no(404, 'There is no such world.')
      if (rest === undefined) return worlds.delete(id), Response.json({})
      return answer(world, request, rest)
    },
  })
  origin = `http://127.0.0.1:${server.port}`
  const offices: TwoOffices = { urls: urlsAt(origin), worlds: `${origin}/_dev/worlds`, shared, calls, before: () => {}, stop: () => server.stop(true) }
  return offices
}

/** The connections of both packages, as lines of the settings of an area. */
export const officesAsConnections = ({ urls, worlds }: Pick<TwoOffices, 'urls' | 'worlds'>, indent = '      '): string =>
  (['ledgerly', 'offerly'] as const).map((system) => `${indent}${system}: { kind: http, settings: { url: "${urls[system]}", sign_in: none }, test: { worlds: "${worlds}", system: ${system} } }\n`).join('')
