/** A read whose system is away, and that the package lets try again: the record says how each of its tries went (#2048), with the real gateway. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import { KEYS, RunsWorld } from '../../runs/__tests__/world.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../../teams/index.ts'
import { attemptEvents, Gateway, StoredFacts } from '../index.ts'

let w: RunsWorld
/** What the system answers, one after the other. When there is nothing more, it answers rightly. */
const away: string[] = []

beforeAll(async () => {
  w = await RunsWorld.open()
  const { store } = w.t
  const system: ToolConnector = {
    kind: 'http',
    async read({ input }): Promise<ToolOutcome> {
      const code = away.shift()
      return code === undefined ? { kind: 'done', output: { invoiceId: input.invoiceId!, amount: '40.00', status: 'paid' }, at: w.clock.now().toISOString(), version: null, more: false, notes: [] } : { kind: 'not_sent', code, message: `The system answers ${code}.` }
    },
    write: () => Promise.reject(new Error('Nothing is written here.')),
  }
  const gateway = new Gateway({
    packages: { load: async (_area, digest) => w.packages.get(digest)!.pkg, active: async () => null },
    facts: new StoredFacts(store),
    policy: { decide: async () => ({ allowed: true, decidedBy: [], errors: [] }) },
    ledger: new PostgresLedger({ store, now: () => w.clock.now(), onChange: attemptEvents(w.record, store) }),
    observations: new StoredObservations({ store, keys: KEYS }),
    connectors: { of: async () => system },
    rights: new StoredRights({ store, clock: w.clock }),
    content: { check: w.services.content.check, reveal: w.services.content.reveal } as never,
    stops: { covering: async () => null },
    approvals: w.approvals,
    record: w.record,
    clock: w.clock,
    log: { warn: () => {} },
  })
  w.outside.gateway = { act: (request, signal) => gateway.act(request, signal) }
}, 30_000)
afterAll(() => w?.drop())

/** The run to its end, with what the record says about its calls. */
async function ran(attempts: number, codes: string[]): Promise<{ said: string[]; result: string; runId: string }> {
  away.splice(0, away.length, ...codes)
  const pkg = flow(`- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: R-1 }, retry: { attempts: ${attempts}, wait: 1s } }`)
  await openConnections(w.t.store, 'finance', pkg)
  const runId = await w.start(pkg)
  await w.until(async () => {
    w.clock.forward(5_000)
    return (await w.engine.result(runId)) !== null
  })
  const events = (await w.record.read({ areaId: 'finance', runId, after: 0, limit: 500 })).map(({ event }) => event)
  return { runId, result: (await w.row(runId)).state, said: events.flatMap((event) => (event.type === 'action.failed' ? [`failed ${event.problem.code}`] : event.type === 'action.asked' ? ['asked'] : event.type === 'action.done' ? ['done'] : [])) }
}

test('each try that failed stands there, then the one that went well, and the numbers count all of them', async () => {
  const { said, result, runId } = await ran(3, ['http_503', 'http_429'])
  expect([result, ...said]).toEqual(['done', 'asked', 'failed http_503', 'failed http_429', 'done'])
  expect([...(await w.sql`select name, times, errors from run_uses where run_id = ${runId} and kind = 'read'`)]).toEqual([{ name: 'get-invoice', times: 3, errors: 2 }])
})

test('when none goes well, there are as many as the package allows', async () => {
  const { said, result } = await ran(3, ['http_503', 'http_503', 'http_503', 'http_503'])
  expect([result, ...said]).toEqual(['failed', 'asked', 'failed http_503', 'failed http_503', 'failed http_503'])
})

test('a step without a retry says it once, as before', async () => {
  expect((await ran(1, ['http_503'])).said).toEqual(['asked', 'failed http_503'])
})
