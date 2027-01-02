/**
 * Our sums beside the bill of the maker (#2215), in the running program: each question that went out is there, whoever asked it and whether or not somebody
 * waited for its answer, and the made-up maker writes its own bill by its own rules. Somebody who has both finds the same numbers.
 */
import type { ModelRequest } from '@nexgile/agent-runtime/contracts'
import { dayOfBill } from '@nexgile/agent-runtime/models'
import { addCostsByAccount, type CostOfAccount } from '@nexgile/agent-runtime/store'
import { goodAtTheTest, type MadeUpVendors, startVendors } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

type Loose = Record<string, any>
const PRICES = 'prices: { input: "3.00", output: "15.00", cacheRead: "0.30", cacheWrite: "3.75" }'
let vendors: MadeUpVendors
let t: TestInstallation
let program: Program
let ada: TestCaller, audra: TestCaller, mia: TestCaller, sam: TestCaller

beforeAll(async () => {
  vendors = await startVendors()
  vendors.otherwise = (request) => goodAtTheTest(request) ?? { kind: 'text' }
  const models = `models:
  connections:
    claude: { kind: anthropic, address: '${vendors.address}', key: none-of-it }
    azure: { kind: azure-openai, address: '${vendors.address}/openai/v1', key: { file: ./key } }
    google: { kind: google-gemini, address: '${vendors.address}/v1beta', key: { file: ./key } }
  areas:
    finance: { main: { connection: claude, model: made-up-main, ${PRICES} }, judge: { connection: azure, model: made-up-judge, ${PRICES} }, 'user-simulator': { connection: google, model: made-up-small, ${PRICES} } }
    sales: { main: { connection: claude, model: made-up-main, ${PRICES} } }
`.replace('key: none-of-it', 'key: { file: ./key }')
  t = await createInstallation((text) => withFeatures('models')(text) + models)
  await Bun.write(`${t.folder}/key`, 'made-up-key\n')
  program = await t.start({ parts: () => [] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  audra = await addPerson(program, 'Audra', { finance: ['auditor'] })
  mia = await addPerson(program, 'Mia', { finance: ['employee'] })
  sam = await addPerson(program, 'Sam', { sales: ['administrator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await vendors?.close()
})

const AT = '/api/v1/areas/finance/costs/by-account'
const bill = (query = '', caller = ada, area = 'finance') => call(program, caller, 'GET', `/api/v1/areas/${area}/costs/by-account${query}`)
const ask = (more: Partial<ModelRequest> = {}, signal = new AbortController().signal, watch?: Loose) =>
  program.runtime.models.call({ areaId: 'finance', releaseDigest: 'made-up', role: 'main', instructions: 'You answer in one sentence.', messages: [{ role: 'user', text: 'Say hello.' }], tools: [], maxOutputTokens: 1_000, ...more }, signal, watch as never)
const of = (body: Loose, connection: string): Loose => body.accounts.find((one: Loose) => one.connection === connection)
/** The bill of the maker for what came to this address. */
const wanted = (start: string) => {
  const lines = vendors.bill.filter(({ path }) => path.startsWith(start))
  const all = (name: 'input' | 'output' | 'cacheRead' | 'cacheWrite') => lines.reduce((count, line) => count + line[name], 0)
  return { calls: lines.length, tokensIn: all('input'), tokensFromCache: all('cacheRead'), tokensIntoCache: all('cacheWrite'), tokensOut: all('output') }
}

test('before anything was asked there is nothing, and only who sees costs may look', async () => {
  expect(await bill()).toMatchObject({ status: 200, body: { months: [], countedFrom: null, currency: 'USD', accounts: [] } })
  expect((await bill('', audra)).status).toBe(200)
  expect((await bill('', mia)).status).toBe(403)
  expect((await bill('', sam)).status).toBe(404)
  expect((await bill('?month=2026-13')).status).toBe(400)
  expect(await bill('?month=2999-01')).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'month' }] } } })
})

test('agents, a test of a model, judges, repeats and a question that Azure refused: the numbers are those of the bill', async () => {
  await ask()
  vendors.plan({ kind: 'error', status: 500 })
  await ask()
  // no agent asks this, and it costs money all the same
  expect((await call(program, ada, 'POST', '/api/v1/areas/finance/models/test', { connection: 'claude', model: 'made-up-main', prices: { input: '3.00', output: '15.00', cacheRead: '0.30', cacheWrite: '3.75' } })).status).toBe(200)
  await ask({ areaId: 'sales' })
  for (let i = 0; i < 3; i++) await ask({ role: 'judge' })
  await ask({ role: 'user-simulator' })
  expect(vendors.refused).toEqual([])
  const its = wanted('/v1/messages')
  let body: Loose = {}
  await until('all is counted', async () => ((body = (await bill()).body), of(body, 'claude')?.total.calls === its.calls - 1 && of(body, 'google') !== undefined && of(body, 'azure')?.total.calls === 3))
  // the one of the other area stands on the same bill, and here it only says that there are others
  expect(of(body, 'claude')).toMatchObject({ kind: 'anthropic', at: new URL(vendors.address).host, isShared: true, timeZone: 'UTC', isOver: false })
  expect(of(body, 'claude').total).toEqual({
    calls: its.calls - 1, callsWithoutPrice: 0, callsEstimated: 0, callsWithoutAnswer: 0, tokensIn: its.tokensIn - 600, tokensFromCache: its.tokensFromCache - 400, tokensIntoCache: 0, tokensOut: its.tokensOut - 25,
    searches: 0, pictures: 0, costUsd: expect.any(String),
  })
  const theirs = (its.calls - 1) * 0.002295
  expect(Number(of(body, 'claude').total.costUsd)).toBeCloseTo(theirs, 9)
  expect(of(body, 'azure')).toMatchObject({ isShared: false, total: wanted('/openai') })
  expect(of(body, 'google')).toMatchObject({ kind: 'google-gemini', timeZone: 'America/Los_Angeles', total: wanted('/v1beta') })
  expect((await bill('', sam, 'sales')).body.accounts).toMatchObject([{ connection: 'claude', isShared: true, total: { calls: 1 } }])
  // nobody reads the name of another area there
  expect(JSON.stringify(body)).not.toContain('sales')
})

test('what nobody waited for, and what a filter stopped, stands there too', async () => {
  const before = of((await bill()).body, 'claude').total
  vendors.plan({ kind: 'text', text: ['One ', 'two ', 'three ', 'four '], pauseMs: 300 })
  const cut = new AbortController()
  await ask({}, cut.signal, { text: () => cut.abort(), enough: new AbortController().signal }).catch(() => null)
  vendors.plan({ kind: 'refused', category: null }, { kind: 'error', status: 400, code: 'content_filter', message: 'The response was filtered due to the content management policy.' })
  await ask()
  await ask({ role: 'judge' })
  let body: Loose = {}
  await until('all is counted', async () => ((body = (await bill()).body), of(body, 'azure').total.calls === 4))
  // the one without an answer costs nothing at Claude, and the one that was broken off does
  expect(of(body, 'claude').total).toMatchObject({ calls: before.calls + 1, callsEstimated: 1 })
  expect(of(body, 'azure').total).toMatchObject({ callsEstimated: 1, tokensOut: wanted('/openai').tokensOut })
  expect(Number(of(body, 'azure').total.costUsd)).toBeGreaterThan(3 * 0.002295)
})

describe('a month that is over', () => {
  const line = (more: Partial<CostOfAccount>): CostOfAccount => ({
    day: '2026-11-04', connection: 'claude', kind: 'anthropic', model: 'made-up-main', calls: 10, callsWithoutPrice: 0, callsEstimated: 0, callsUnsure: 0,
    tokensIn: 1000, tokensCached: 200, tokensKept: 30, tokensOut: 50, searches: 0, pictures: 0, costUsd: '0.5', ...more,
  })
  beforeAll(async () => {
    const lines = [
      line({}), line({ day: '2026-11-30' }), line({ model: 'made-up-small', costUsd: '0.0000004' }), line({ day: '2026-12-01', costUsd: '99' }),
      line({ connection: 'of before', kind: 'openai-compatible', model: '=cmd|" /C calc"', callsUnsure: 2, callsWithoutPrice: 10, costUsd: '0' }), line({ connection: 'claude', kind: 'amazon-bedrock', model: 'rerank, large', searches: 4, costUsd: '0.008' }),
    ]
    await program.runtime.store.inArea('finance', (tx) => addCostsByAccount(tx, lines, 24))
  })

  test('has its days and its models, and a connection that is gone or is another one now has no address', async () => {
    const { body } = await bill('?month=2026-11')
    expect(body).toMatchObject({ month: '2026-11', countedFrom: '2026-11-04' })
    expect(body.months[0]).toBe(dayOfBill('', new Date()).slice(0, 7))
    expect(body.months.at(-1)).toBe('2026-11')
    expect(body.accounts.map(({ connection, kind, at, isShared, isOver }: Loose) => [connection, kind, at === null, isShared, isOver])).toEqual([
      ['claude', 'amazon-bedrock', true, false, true], ['claude', 'anthropic', false, true, true], ['of before', 'openai-compatible', true, false, true],
    ])
    const [, claude] = body.accounts
    expect(claude.total).toMatchObject({ calls: 30, tokensIn: 3000, costUsd: '1.0000004' })
    expect(claude.models.map(({ model, calls, costUsd }: Loose) => [model, calls, costUsd])).toEqual([['made-up-main', 20, '1'], ['made-up-small', 10, '0.0000004']])
    expect(claude.days.map(({ day, calls }: Loose) => [day, calls])).toEqual([['2026-11-04', 20], ['2026-11-30', 10]])
  })

  test('is a file for a program, and one for people that a spreadsheet opens without doing what stands in it', async () => {
    const file = async (query: string) => {
      const answer = await fetch(`${program.url}${AT}?month=2026-11&format=csv${query}`, { headers: ada.headers })
      return { type: answer.headers.get('content-type'), name: answer.headers.get('content-disposition'), lines: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await answer.arrayBuffer()).split('\r\n') }
    }
    const plain = await file('')
    expect(plain).toMatchObject({ type: 'text/csv; charset=utf-8; header=present', name: 'attachment; filename="bill-finance-2026-11.csv"' })
    expect(plain.lines).toEqual([
      'day,connection,kind,model,calls,calls_without_price,calls_estimated,calls_without_answer,tokens_in,tokens_from_cache,tokens_into_cache,tokens_out,searches,pictures,cost_usd',
      '2026-11-04,claude,amazon-bedrock,"rerank, large",10,0,0,0,1000,200,30,50,4,0,0.008',
      '2026-11-04,claude,anthropic,made-up-main,10,0,0,0,1000,200,30,50,0,0,0.5',
      '2026-11-30,claude,anthropic,made-up-main,10,0,0,0,1000,200,30,50,0,0,0.5',
      '2026-11-04,claude,anthropic,made-up-small,10,0,0,0,1000,200,30,50,0,0,0.0000004',
      `2026-11-04,of before,openai-compatible,"'=cmd|"" /C calc""",10,10,0,2,1000,200,30,50,0,0,0`,
      '',
    ])
    const german = await file('&language=de')
    expect(german.lines[0]).toStartWith('\ufeffTag der Rechnung;Verbindung;Art;Modell;Aufrufe;')
    expect(german.lines[3]).toEndWith(';0,5')
  })
})
