/** A running program with a made-up service that schedules call by themselves (STP-6, #2174), its people, and what the tests of it ask again and again. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { AreaFeature } from '../features.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { SCHEDULES } from './schedule-things.ts'
import { openStock, STOCK_SECRET, type StockService } from './stock-service.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

export const FINANCE = '/api/v1/areas/finance'
export const NAME = 'call__k3f9a2xy'
export const ID = 'call._k3f9a2xy'
export const VALUE = { title: 'Export the stock', call: { connection: 'stock', method: 'POST', path: '/stock/export', body: '{"day":"{{day_before}}"}', expects: { from: 200, to: 204 } }, at: ['0 6 * * *'], timeZone: 'Europe/Berlin' }
/** One that only reads. */
export const READS = { ...VALUE, call: { connection: 'stock', method: 'GET', path: '/stock' } }

interface Around {
  features?: AreaFeature[]
  /** More of the area, each line with its four spaces. */
  area?: string
  /** More of the settings of the connection. */
  connection?: string
  /** Its own time, which a test moves. */
  clock?: Clock
}
/** The text of the settings with the connection `stock`. */
export const withStock = (url: string, { features = ['schedules', 'settings', 'connections'], area = '', connection = '' }: Around = {}) => (text: string): string =>
  withFeatures(...features)(text).replace('    roles:\n', `    connectionHosts: [127.0.0.1]\n${area}    connections:\n      stock: { kind: http, settings: { url: "${url}/base", sign_in: { header: X-Api-Key }${connection} }, secret: { env: STOCK_SECRET } }\n    roles:\n`)

export interface CallsWorld {
  t: TestInstallation
  stock: StockService
  program: Program
  /** Administrator, also of the area `sales`. */
  ada: TestCaller
  /** Operator. */
  otto: TestCaller
  /** Auditor. */
  rita: TestCaller
  /** `path` below the schedules of the area, or a whole one. */
  ask(method: string, path?: string, body?: unknown, who?: TestCaller, headers?: Record<string, string>): ReturnType<typeof call>
  /** The number of the newest change of this setting. */
  newest(setting?: string): Promise<number | null>
  keep(value?: unknown, who?: TestCaller, name?: string): ReturnType<typeof call>
  history(who?: TestCaller, id?: string): Promise<any>
  run(id: string): Promise<any>
  over(run: string): Promise<void>
  /** A minute has one start of each schedule, so a test that waits for the clock takes a schedule of its own. */
  due(id?: string): Promise<unknown>
  /** Nothing of the test before is left. */
  fresh(): Promise<void>
  close(): Promise<void>
}

export async function openCalls(around: Around = {}): Promise<CallsWorld> {
  const stock = openStock()
  const t = await createInstallation(withStock(stock.url, around))
  t.env.STOCK_SECRET = STOCK_SECRET
  const program = await t.start({ fetch: undefined, env: t.env, ...(around.clock && { clock: around.clock }) })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  const otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  const rita = await addPerson(program, 'Rita', { finance: ['auditor'] })
  const ask: CallsWorld['ask'] = (method, path = '', body, who = ada, headers = {}) => call(program, who, method, path.startsWith('/api') ? path : `${SCHEDULES}${path}`, body, headers)
  const newest = async (setting = `schedules.${NAME}`): Promise<number | null> => (await t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = ${setting}`)[0].n
  return {
    t, stock, program, ada, otto, rita, ask, newest,
    keep: async (value = VALUE, who = ada, name = NAME) => ask('PUT', `/calls/${name}`, { value, replaces: await newest(`schedules.${name}`), reason: 'The warehouse needs it' }, who),
    history: async (who = ada, id = ID) => (await ask('GET', `/${id}/starts`, undefined, who)).body,
    run: async (id) => (await ask('GET', `${FINANCE}/runs/${id}`)).body,
    over: (id) => until('the run is over', async () => ['done', 'failed', 'canceled'].includes((await t.owner`select state from runs where id = ${id}`)[0]?.state)),
    due: (id = ID) => t.owner`update triggers set next_at = date_trunc('minute', now()) where area_id = 'finance' and id = ${id}`,
    async fresh() {
      // what a test before has left when it failed
      for (const { id } of await t.owner`select id from runs where state = 'waiting'`) await ask('POST', `${FINANCE}/runs/${id}/cancel`, { reason: 'The next test' }, otto)
      await until('nothing runs', async () => (await t.owner`select count(*)::int as n from runs where state in ('queued', 'running', 'waiting')`)[0].n === 0)
      const n = await newest()
      if (n !== null) await ask('POST', `/calls/${NAME}/remove`, { replaces: n, reason: 'The next test' })
      await t.owner`delete from schedule_calls`
      await t.owner`delete from schedule_starts`
      stock.asked.length = stock.next.length = 0
    },
    async close() {
      await t.drop()
      await stock.stop()
    },
  }
}
