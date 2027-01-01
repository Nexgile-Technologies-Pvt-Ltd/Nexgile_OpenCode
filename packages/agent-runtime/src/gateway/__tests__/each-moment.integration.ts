/**
 * One request with everything that a change can have (what was read, a yes, a limit), and at each single moment of its way something goes wrong:
 * the part does not answer, its answer is lost, or the process is gone. The same request is then asked again, by a new process. Whatever the
 * moment was, the refund is booked once, the limit holds it once, and nobody hears "no" about a refund that is booked.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ActionRequest, RunScope } from '../../contracts/index.ts'
import { sweepArea } from '../../ledger/index.ts'
import { StoreError } from '../../store/index.ts'
import { Gateway, type GatewayParts } from '../index.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

let w: GatewayWorld
beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('ada', 'finance-lead')
})
afterAll(() => w.drop())

/** What goes wrong at the call with this number. */
const WAYS = ['does not answer', 'answers, and nobody hears it', 'answers, and the process is gone'] as const
/** The same from the database: it says itself that it is away, for one question or for as long as another machine takes its place. */
const AWAY = { 'has no database for a moment': 1, 'has no database for two minutes': 16 } as const
type Way = (typeof WAYS)[number] | keyof typeof AWAY
const ALL_WAYS: readonly Way[] = [...WAYS, ...(Object.keys(AWAY) as Array<keyof typeof AWAY>)]

/** The parts of one process. Its calls are counted from 0. */
function processOf(at: number, way: Way | null): { gateway: Gateway; calls: string[]; gone: Promise<'gone'> } {
  const calls: string[] = []
  const away = way !== null && way in AWAY ? AWAY[way as keyof typeof AWAY] : 0
  const gone = Promise.withResolvers<'gone'>()
  let isGone = false
  const never = new Promise<never>(() => {})
  const wrap = <T extends object>(name: string, part: T): T =>
    new Proxy(part, {
      get(target, method) {
        const value = Reflect.get(target, method, target) as unknown
        if (typeof value !== 'function' || typeof method !== 'string') return value
        return async (...args: unknown[]) => {
          if (isGone) return never
          const number = calls.push(`${name}.${method}`) - 1
          const isIt = number === at
          // the system of the customer has its own database
          if (name !== 'system' && number >= at && number < at + away) throw new StoreError('unreachable', 'The database does not answer (test).')
          if (isIt && way === 'does not answer') throw new Error('It does not answer')
          const answer = await (value as (...given: unknown[]) => unknown).apply(target, args)
          if (isIt && way === 'answers, and nobody hears it') throw new Error('Its answer is lost')
          if (isIt && way === 'answers, and the process is gone') {
            isGone = true
            gone.resolve('gone')
          }
          return isGone ? never : answer
        }
      },
    })
  const { connectors, clock, log, isTest: _, ...rest } = w.parts
  const parts = Object.fromEntries(Object.entries(rest).map(([name, part]) => [name, wrap(name, part as object)])) as Omit<GatewayParts, 'acrossWithinMs' | 'connectors' | 'clock' | 'log' | 'isTest'>
  const systems: GatewayParts['connectors'] = { of: async (...args) => { const system = await connectors.of(...args); return system && wrap('system', system) } }
  return { gateway: new Gateway({ ...parts, clock, log, connectors: systems }), calls, gone: gone.promise }
}

async function allowed(): Promise<{ request: ActionRequest; scope: RunScope }> {
  // each request has its own day, and so its own limit
  w.people.clock.forward(24 * 3_600_000)
  w.finance.next = []
  const scope = await w.newRun()
  const request = book(scope, { amount: '600.00' })
  const { invoiceId } = request.input as { invoiceId: string }
  w.finance.invoices.set(invoiceId, { invoiceId, amount: '600.00' })
  const seen = await w.gateway.act({ scope, requestKey: 'read/1', tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
  if (seen.kind !== 'done') throw new Error(JSON.stringify(seen))
  request.observationIds = [seen.receipt]
  const asked = await w.gateway.act(request)
  if (asked.kind !== 'waiting') throw new Error(JSON.stringify(asked))
  expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: asked.approvalId, person: 'ben', answer: 'yes', reason: null })).kind).toBe('taken')
  return { request: { ...request, approvalId: asked.approvalId }, scope }
}

/** Asks until there is an end, each time as a new process. `wrong` is what goes wrong in the first ones. */
async function askedAgain(wrong: Array<{ at: number; way: Way }>): Promise<{ heard: string[]; calls: string[]; bad: string[] }> {
  const { request, scope } = await allowed()
  const { invoiceId } = request.input as { invoiceId: string }
  const booked = () => w.finance.writes.filter(({ input }) => input.invoiceId === invoiceId).length
  const heard: string[] = []
  const calls: string[] = []
  const bad: string[] = []
  for (let tries = 0; !['done', 'unknown'].includes(heard.at(-1)!); tries++) {
    if (tries === wrong.length + 3) {
      bad.push('there is no end')
      break
    }
    const process = processOf(wrong[tries]?.at ?? -1, wrong[tries]?.way ?? null)
    const said = await Promise.race([process.gateway.act(request), process.gone])
    heard.push(said === 'gone' ? said : codeOf(said))
    calls.push(process.calls[wrong[tries]?.at ?? -1] ?? '')
    // `unavailable` is no answer about what an earlier try did: whoever hears it asks again
    if (said !== 'gone' && (said.kind === 'failed' || (said.kind === 'refused' && (tries === 0 || said.code !== 'unavailable'))) && booked() > 0) bad.push('it says no, and the refund is booked')
  }
  // what nobody asked about any more is found by the sweep
  if (heard.at(-1) === 'unknown') {
    w.people.clock.forward(10 * 60_000)
    await sweepArea(w.ledger, 'finance', (attempt) => w.gateway.toolsOf(attempt), { clock: w.parts.clock, signal: new AbortController().signal, answerWithinMs: 1_000 })
  }
  const states = (await w.attempts(scope)).map(({ state }) => state)
  const [{ held }] = (await w.people.sql`select coalesce(sum(r.amount), 0)::float8 as held from limit_reservations r join action_attempts a on a.id = r.attempt_id where a.run_id = ${scope.runId} and r.state <> 'released'`) as [{ held: number }]
  // whoever hears that nobody knows does not ask again. Then it is right too that the refund was never booked
  const times = heard.at(-1) === 'done' ? 1 : booked()
  const sum = [booked(), states.filter((state) => state === 'done').length, states.filter((state) => state !== 'done' && state !== 'failed').length, held]
  if (times > 1 || !Bun.deepEquals(sum, [times, times, 0, 600 * times])) bad.push(`booked ${sum[0]} times, the ledger says ${states.join(', ')}, the limit holds ${held}`)
  return { heard, calls, bad }
}

const nothingWrong = async (plans: ReadonlyArray<Parameters<typeof askedAgain>[0]>) => {
  const wrong: string[] = []
  for (const plan of plans) {
    const { heard, calls, bad } = await askedAgain(plan)
    if (bad.length > 0) wrong.push(`${plan.map(({ at, way }, tries) => `${calls[tries]} (${at}) ${way}`).join(', then ')}: ${heard.join(', ')}. ${bad.join('. ')}`)
  }
  expect(wrong).toEqual([])
}

/** Every part that is asked for one refund, in its order. */
let moments: string[]
beforeAll(async () => {
  const { request } = await allowed()
  const { gateway, calls } = processOf(-1, null)
  expect((await gateway.act(request)).kind).toBe('done')
  expect(calls).toEqual(expect.arrayContaining(['policy.decide', 'observations.compare', 'approvals.use', 'ledger.claim', 'ledger.send', 'system.write', 'ledger.saw']))
  moments = calls
})

for (const way of WAYS) test(`a part ${way}`, () => nothingWrong(moments.map((_, at) => [{ at, way }])), 60_000)

for (const way of Object.keys(AWAY) as Array<keyof typeof AWAY>) test(`the program ${way}: whoever asked hears "not now" at most, and then that it is done`, async () => {
  const wrong: string[] = []
  for (const at of moments.keys()) {
    const { heard, calls, bad } = await askedAgain([{ at, way }])
    if (bad.length > 0 || !/^(refused unavailable, )?done$/.test(heard.join(', '))) wrong.push(`${calls[0]} (${at}): ${heard.join(', ')}. ${bad.join('. ')}`)
  }
  expect(wrong).toEqual([])
}, 60_000)

test('two or three things go wrong, one after the other', async () => {
  // always the same ones. `MOMENTS=2000` tries more of them
  const chance = (...of: number[]) => Bun.hash.wyhash(of.join('/')) % 1_000n
  const pick = (of: number, ...what: number[]) => Number(chance(...what)) % of
  await nothingWrong(Array.from({ length: Number(process.env.MOMENTS ?? 100) }, (_, n) => Array.from({ length: 2 + pick(2, n) }, (_, tries) => ({ at: pick(moments.length, n, tries, 1), way: ALL_WAYS[pick(ALL_WAYS.length, n, tries, 2)]! }))))
}, 600_000)
