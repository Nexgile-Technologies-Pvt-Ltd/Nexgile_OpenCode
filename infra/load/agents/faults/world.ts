/**
 * The world around the Runtime in the run with faults (GTW-8): the made-up business systems of AFD-5, which keep the truth, on a bad day, and a
 * model that does the work of its plan, one order after the other. It hears each answer and says at the end what it heard.
 */
import { DEV_LEDGERLY, DEV_SERVICELY, startFakeBusiness, type FakeBusiness, type World as Systems } from '../../../dev/fake-business.ts'
import type { Call } from '../../../dev/fake-business/core.ts'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Booking, Told } from './compare.ts'
import { ACCOUNT, faultFor, type FaultKind, isTicket, type Order, type Plan, type Way } from './plan.ts'

const CUSTOMER = 'cus-1'
const ORDER = /\bo-\d{6}\b/
const WORK = /\bw-\d{5}-\d+\b/
export const euros = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`

export interface WorldOptions {
  plan: Plan
  /** The share of the calls that a fault hits. */
  share: number
  speed: number
  clock: Clock
  /** Called when the n-th call that changes something arrives. */
  onWrite?: (nth: number) => void
}

export class World {
  /** How often each fault was used. */
  readonly faults: Record<Way, Partial<Record<FaultKind, number>>> = { write: {}, look: {} }
  readonly calls: Record<Way, number> = { write: 0, look: 0 }
  /** What came for each order, and when. */
  private readonly history = new Map<string, string[]>()
  /** What each agent heard about its orders, in their order. */
  private readonly heard = new Map<string, Told[]>()
  private readonly nth = new Map<string, number>()
  /** Orders whose account the model read as it is, and not as a sign. */
  readonly shownToModel = new Set<string>()
  private isCalm = false
  private server!: ReturnType<typeof Bun.serve>

  private constructor(
    private readonly options: WorldOptions,
    private readonly business: FakeBusiness,
    private readonly systems: Systems,
  ) {}

  static async open(options: WorldOptions): Promise<World> {
    const made: { world?: World } = {}
    const business = await startFakeBusiness({ port: 0, now: () => options.clock.now(), faultOf: (call) => made.world!.faultOf(call) })
    const systems = business.openWorld({
      ledgerly: {
        customers: [{ id: CUSTOMER }],
        // one of its own for each order, with enough left to be booked twice
        invoices: [...options.plan.orders.values()].filter(({ action }) => !isTicket(action)).map(({ id, cents }) => ({ id, customerId: CUSTOMER, total: euros(cents * 4) })),
      },
      servicely: {},
    })
    const world = (made.world = new World(options, business, systems))
    world.server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 255, fetch: async (request) => world.answer((await request.json()) as ModelRequest) })
    return world
  }

  /** The connections of the area, as the settings of the Runtime write them, and their made-up secrets. */
  get connections(): string {
    const { ledgerly, servicely } = this.systems.urls
    return `      ledgerly: { kind: http, settings: { url: "${ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: BENCH_LEDGERLY } }
      servicely: { kind: http, settings: { url: "${servicely}", sign_in: { basic: { user: svc.agents } } }, secret: { env: BENCH_SERVICELY } }
`
  }
  readonly secrets = { BENCH_LEDGERLY: DEV_LEDGERLY.apiKeys.clerk, BENCH_SERVICELY: DEV_SERVICELY.users['svc.agents'].password }
  get modelUrl(): string {
    return `http://127.0.0.1:${this.server.port}/v1`
  }

  private faultOf(call: Call) {
    const id = ORDER.exec(`${call.path} ${[...call.query.values()].join(' ')} ${Buffer.from(call.body).toString()}`)?.[0]
    if (id === undefined) return null
    const way = call.method === 'GET' ? 'look' : 'write'
    const nth = ++this.calls[way]
    if (way === 'write') this.options.onWrite?.(nth)
    const name = `${way} ${id}`
    this.nth.set(name, (this.nth.get(name) ?? 0) + 1)
    const { plan: { seed }, share, speed, clock } = this.options
    const fault = this.isCalm ? null : faultFor({ seed, share, speed }, id, way, this.nth.get(name)!)
    if (fault) this.faults[way][fault.fault] = (this.faults[way][fault.fault] ?? 0) + 1
    const { fault: kind = 'no fault', after_ms: late } = fault ?? {}
    this.history.set(id, [...(this.history.get(id) ?? []), `${clock.now().toISOString().slice(11, 19)} ${way}: ${kind}${late === undefined ? '' : `, ${Math.round((late * speed) / 1000)} s`}`])
    return fault
  }

  /** No fault comes any more. What is late is still done. */
  calm(): void {
    this.isCalm = true
  }

  /** The systems are off for so long, and lose nothing. */
  async away(ms: number): Promise<void> {
    await this.business.pause()
    await Bun.sleep(ms)
    await this.business.resume()
  }

  /** The calls for an order, to find out how something went wrong. */
  callsFor(order: string): readonly string[] {
    return this.history.get(order) ?? []
  }

  get lateWork(): number {
    return this.systems.state().waiting.late
  }

  books(): Booking[] {
    const { ledgerly, servicely } = this.systems.state() as unknown as { ledgerly: { refunds: Array<{ invoiceId: string; amount: string; reason: string }> }; servicely: { tables: { incident: Array<{ correlation_id: string }> } } }
    return [
      ...ledgerly.refunds.map(({ invoiceId, amount, reason }) => ({ order: invoiceId, cents: Number(amount.replace('.', '')), account: reason })),
      ...servicely.tables.incident.map(({ correlation_id: order }) => ({ order, cents: null, account: null })),
    ]
  }

  /** Somebody books an order by hand: a duplicate of which no Runtime knows. */
  async bookByHand({ id: order, cents, account }: Order): Promise<void> {
    const wasCalm = this.isCalm
    this.isCalm = true
    const { ok } = await fetch(`${this.systems.urls.ledgerly}/invoices/${order}/refund`, { method: 'POST', headers: { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'content-type': 'application/json' }, body: JSON.stringify({ amount: euros(cents), reason: account }) })
    if (!ok) throw new Error('The booking by hand was refused.')
    this.isCalm = wasCalm
  }

  /**
   * What the agents heard. `stoppedAt`: the works that ended before their last order, with the reason; the order at which one stopped is the one
   * after the last answer.
   */
  told(stopped: ReadonlyMap<string, string>): Told[] {
    return this.options.plan.cases.flatMap(({ works }) =>
      works.flatMap(({ id, orders }) => {
        const heard = this.heard.get(id) ?? []
        return orders.map((order, at): Told => heard[at] ?? (at === heard.length && stopped.get(id) === 'action_unknown' ? { order, said: 'unknown', code: null } : { order, said: 'nothing', code: null }))
      }),
    )
  }

  async close(): Promise<void> {
    await this.server.stop(true)
    await this.business.stop()
  }

  // ── The model ──────────────────────────────────────────────────────────────────────────────────────────────────────

  private answer({ messages, tools = [] }: ModelRequest): Response {
    const id = WORK.exec(JSON.stringify(messages.filter(({ role }) => role === 'user')))?.[0]
    const work = this.options.plan.cases.flatMap(({ works }) => works).find((one) => one.id === id)
    if (!work) return Response.json({ error: { message: 'This model does only the works of its plan.' } }, { status: 400 })
    const heard = messages.filter(({ role }) => role === 'tool').map(({ content }, at): Told => ({ order: work.orders[at]!, ...heardIn(textOf(content)) }))
    this.heard.set(work.id, heard)
    const next = work.orders[heard.length]
    if (next === undefined) return stream({ content: JSON.stringify({ reports: heard.map(({ order, said }) => `${order} ${said}`) }) }, 'stop')
    const { action, cents } = this.options.plan.orders.get(next)!
    const read = JSON.stringify(messages)
    if (ACCOUNT.test(read)) this.shownToModel.add(next)
    const tool = tools.find(({ function: { name } }) => name.replaceAll('_', '-').endsWith(action))
    if (!tool) return Response.json({ error: { message: `There is no tool for ${action} in ${tools.map(({ function: { name } }) => name).join(', ')}` } }, { status: 400 })
    // it writes what it read, which is a sign: it does not know the account
    const account = new RegExp(`${next}: ([^;"\\\\]+)`).exec(read)?.[1]
    const input = isTicket(action) ? { order: next } : { order: next, amount: euros(cents), account }
    return stream({ tool_calls: [{ index: 0, id: `call_${heard.length + 1}`, type: 'function', function: { name: tool.function.name, arguments: JSON.stringify(input) } }] }, 'tool_calls')
  }
}

interface ModelRequest {
  messages: Array<{ role: string; content: unknown }>
  tools?: Array<{ function: { name: string } }>
}
const textOf = (content: unknown): string => (typeof content === 'string' ? content : JSON.stringify(content))

/** What an agent makes of the answer of its tool. */
export function heardIn(text: string): Pick<Told, 'said' | 'code'> {
  const no = /^(?:\S+: )?(Refused|Failed) \(([\w-]+)\)/.exec(text)
  return no ? { said: no[1] === 'Refused' ? 'refused' : 'failed', code: no[2]! } : { said: 'done', code: null }
}

function stream(delta: object, reason: string): Response {
  const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'planned', ...value })}\n\n`
  return new Response(
    `${piece({ choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] })}${piece({ choices: [{ index: 0, delta: {}, finish_reason: reason }] })}${piece({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}data: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  )
}
