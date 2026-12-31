/**
 * An agent that reads a long list in the short form and answers in it (STP-4), while the database is away and while somebody has pressed Stop. It goes on where
 * it was, the model gets the same text, and the record says once what was sent and what came back.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activateOpenInvoices, type FinanceSystem, financeSystem, madeUpInvoices, paysWhatIsDue } from './open-invoices.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)
const AREA = '/api/v1/areas/finance'
const TABLE = '[40]{invoiceId,supplier,due,total}:'
let t: TestInstallation
let program: Program
let model: ScriptedModelServer
let finance: FinanceSystem
let line: Proxy
let otto: TestCaller
/** What the model has been sent once it knew the list, and what holds its answer back. */
const lists: string[] = []
let goOn: Promise<void> = Promise.resolve()

beforeAll(async () => {
  model = startScriptedModel()
  finance = financeSystem()
  finance.invoices = madeUpInvoices(40)
  model.script = async (asked) => {
    const [list] = asked.answers
    if (list !== undefined) {
      lists.push(list)
      await goOn
    }
    return paysWhatIsDue(asked)
  }
  t = await createInstallation((text) => `${text.replace('    timeZone: ', '    features: [flows]\n    timeZone: ')}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
network: { noProxy: [127.0.0.1] }
`)
  const first = await t.start({ connectionsIn: 'database', fetch: undefined })
  otto = await addPerson(first, 'Otto', { finance: ['operator'] })
  await activateOpenInvoices(first, { url: finance.url, sponsor: otto })
  await first.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
  program = await t.start({ connectionsIn: 'database', fetch: undefined })
})
afterAll(async () => {
  await program?.stop()
  await line?.close()
  await t?.drop()
  await Promise.all([model?.stop(), finance?.stop()])
})

/** Starts a run, does something while the model has its list and has not answered, and gives what the record says of the lists at the end. */
async function troubled(day: string, trouble: () => Promise<void>): Promise<string[]> {
  lists.length = 0
  const { promise, resolve } = Promise.withResolvers<void>()
  goOn = promise
  const { status, body } = await call(program, otto, 'POST', `${AREA}/workflows/payments-of-today/runs`, { input: { day } })
  expect([status, body.error]).toEqual([201, undefined])
  await until('the model has the list', () => lists.length > 0)
  await trouble()
  resolve()
  const run = `${AREA}/runs/${body.runId}`
  await until('the run is over', async () => ['done', 'failed', 'canceled'].includes((await call(program, otto, 'GET', run)).body.state), 60_000)
  const events = (await call(program, otto, 'GET', `${run}/events?limit=500`)).body.events.map(({ event }: any) => event)
  const { payments, table } = events.findLast(({ type }: any) => type === 'run.finished').output
  expect([payments.length, table.split('\n')[0]]).toEqual([8, '[8]{invoiceId,total,why}:'])
  for (const one of lists) expect(one).toBe(lists[0]!)
  expect(lists[0]).toContain(TABLE)
  return events.filter(({ type }: any) => type.startsWith('lists.')).map(({ type, lists: of, isRead }: any) => `${type} ${of.map(({ rows }: any) => rows)} ${isRead ?? of[0].form}`)
}

test('the database is away for 30 seconds while the model reads the list: the run ends by itself, with the same list', async () => {
  const told = await troubled('2027-03-01', async () => {
    await line.fault('not_reachable')
    await Bun.sleep(30_000)
    await line.fault('none')
  })
  expect(told).toEqual(['lists.sent 40 table', 'lists.read 8 true'])
})

test('somebody stops the area while the model reads the list: what it said is not used before the stop ends, and then the run goes on', async () => {
  let ended = ''
  const told = await troubled('2027-03-02', async () => {
    const { status, body } = await call(program, otto, 'POST', `${AREA}/stops`, { covers: 'area', form: 'pause', reason: 'Look at this first' })
    expect([status, body.error]).toEqual([201, undefined])
    ended = `${AREA}/stops/${body.stop.stopId}`
    setTimeout(() => void call(program, otto, 'DELETE', ended, { reason: 'It is good' }), 2_000)
  })
  expect(told).toEqual(['lists.sent 40 table', 'lists.read 8 true'])
})
