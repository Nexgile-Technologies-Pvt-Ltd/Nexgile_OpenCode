/**
 * An answer of 10 MB on its whole way: from the business system through the connector, the content checks, the observations and the record
 * into PostgreSQL. All of it happens on the one thread that also answers people, other runs and the health check.
 */
import { afterEach, expect, test } from 'bun:test'
import type { ActionResult, Json, ToolConnector } from '../../contracts/index.ts'
import { connected } from '../../connectors/http/__tests__/world.ts'
import { inputDigest } from '../../ledger/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { longestStop } from '../../testing/standstill.ts'
import { refundsPackage } from './package.ts'
import { gatewayWorld, type GatewayWorld } from './world.ts'

const SECRET = 'made-up-key-7Qx2pp'
/** On a quiet machine it is about 80 milliseconds: to read or write 10 MB of JSON is one piece. Before, it was the whole time of the checks: 8 seconds. */
const MOST_STOPPED = 500

let world: GatewayWorld | undefined
let server: ReturnType<typeof Bun.serve> | undefined
afterEach(async () => {
  await server?.stop(true)
  await world?.drop()
  world = undefined
})

const text = { type: 'string' } as const
/** The refunds package with a read whose answer is this one. */
async function opened(answer: Json, output: object): Promise<GatewayWorld> {
  world = await gatewayWorld()
  const pkg = refundsPackage()
  const { state, source, owner, valid } = pkg.actions['book-refund']!
  Object.assign(pkg.reads, { all: { id: 'all', title: 'All invoices', connection: 'ledgerly', call: { method: 'GET', path: '/all' }, input: { type: 'object', properties: {} }, output, state, source, owner, valid } })
  pkg.agents['refund-agent']!.tools.push('read:all')
  world.package = pkg
  await openConnections(world.people.t.store, 'finance', pkg)
  const body = JSON.stringify(answer)
  server = Bun.serve({ port: 0, fetch: ({ headers }) => (headers.get('x-api-key') === SECRET ? new Response(body, { headers: { 'content-type': 'application/json' } }) : new Response(null, { status: 401 })) })
  const { connector } = connected({ url: `http://127.0.0.1:${server.port}`, sign_in: { header: 'X-Api-Key' } }, SECRET)
  const ledger: ToolConnector = { ...connector, read: (call, signal) => connector.read({ ...call, connection: 'ledger' }, signal) }
  world.parts.connectors = { of: async () => ledger }
  world.restart()
  return world
}
const ask = async ({ gateway, newRun }: GatewayWorld, signal?: AbortSignal) => {
  const scope = await newRun()
  return { scope, answered: gateway.act({ scope, requestKey: 'agent/1', tool: { kind: 'read', id: 'all' }, input: {}, agentId: 'refund-agent', forPerson: null, observationIds: [] }, signal) }
}

const LINES = 50_000
const lines = () => Array.from({ length: LINES }, (_, i) => ({ id: `inv-${i}`, name: `Ada Muster ${i}`, amount: `${i}.50`, note: `Paid by card, sent to Main Street ${i}, ada${i}@example.test, +49 30 ${1_000_000 + i}`, internal: `not for others ${i}` }))
const LINE = { type: 'object', properties: { id: text, name: text, amount: { type: 'string', format: 'decimal', currency: 'EUR' }, note: text }, required: ['id'] }

const CARD = '4006734692523202'

test('everything else goes on while it is read, checked and written down, and nothing of it is lost', async () => {
  const given = lines()
  given[40_000]!.note = `Card ${CARD}`
  const w = await opened(given, { type: 'array', items: LINE })
  const { answered, scope } = await ask(w)
  let result: ActionResult | undefined
  const stopped = await longestStop(async () => {
    result = await answered
  })
  const { kind, output, receipt } = result as unknown as { kind: string; output: Array<Record<string, string>>; receipt: string }
  const sign = output[40_000]!.note!
  expect([kind, sign]).toEqual(['done', expect.stringMatching(/^Card \[card 1 [a-z]{5}\]$/)])
  expect(output).toEqual(given.map(({ internal: _, ...line }, i) => (i === 40_000 ? { ...line, note: sign } : line)))
  // what is kept is the same, and it says so
  const [row] = (await w.people.sql`select digest from observations where id = ${receipt}`) as Array<{ digest: string }>
  expect(row!.digest).toBe(inputDigest(output))
  const events = await w.events(scope.runId)
  expect(events.map(({ type }) => type)).toEqual(['action.asked', 'content.checked', 'action.done'])
  expect((events[2] as unknown as { output: Json }).output).toEqual(output)
  expect(JSON.stringify(events)).not.toContain(CARD)
  console.log(`An answer of ${(JSON.stringify(given).length / 1e6).toFixed(1)} MB: the longest stop was ${Math.round(stopped)} ms`)
  expect(stopped).toBeLessThan(MOST_STOPPED)
}, 60_000)

test('it ends with the run that asked for it, and not after the last line', async () => {
  const w = await opened(lines(), { type: 'array', items: LINE })
  const stop = new AbortController()
  const { answered } = await ask(w, stop.signal)
  setTimeout(() => stop.abort(new Error('the run was canceled')), 1_000)
  const begun = performance.now()
  // `expect(…).rejects` of Bun lets no timer come while it waits
  expect(await answered.catch((error: Error) => error.message)).toBe('the run was canceled')
  expect(performance.now() - begun).toBeLessThan(2_000)
}, 60_000)
